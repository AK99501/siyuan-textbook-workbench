import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { apiInspectPdfRegion, getPdfRawUrl } from '../../api/client';
import { useReaderStore } from '../../store/useReaderStore';
import { useCardsStore } from '../../store/useCardsStore';
import { useObjectsStore } from '../../store/useObjectsStore';
import { useStackStore } from '../../store/useStackStore';
import { HotspotLayer } from './HotspotLayer';
import { BoxSelectLayer } from './BoxSelectLayer';
import type {
  InternalLinkItem,
  NormalizedBBox,
  PageSizeItem,
  PromotedObjectItem,
} from '../../types/workbench';

// 使用本地打包的 PDF.js Worker、CMap 与标准字体库，零外部 CDN 依赖，完整支持 XeLaTeX/xdvipdfmx CIDFont (Adobe-GB1)
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const PDFJS_CMAP_URL = `${window.location.origin}/pdfjs/cmaps/`;
const PDFJS_STANDARD_FONT_URL = `${window.location.origin}/pdfjs/standard_fonts/`;

const PAGE_GAP_PX = 18;

interface SinglePageCanvasProps {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  size: PageSizeItem;
  zoom: number;
  isRendered: boolean;
  links: InternalLinkItem[];
  promotedObjects: PromotedObjectItem[];
  showHotspots: boolean;
  boxSelectMode: boolean;
  flashBBox: [number, number, number, number] | null;
  onActivateLink: (link: InternalLinkItem) => void;
  onActivatePromoted: (obj: PromotedObjectItem) => void;
  onBoxSelected: (pageNumber: number, bbox: NormalizedBBox) => void;
}

const SinglePageSlot: React.FC<SinglePageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    size,
    zoom,
    isRendered,
    links,
    promotedObjects,
    showHotspots,
    boxSelectMode,
    flashBBox,
    onActivateLink,
    onActivatePromoted,
    onBoxSelected,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const renderTaskRef = useRef<RenderTask | null>(null);
    const [renderedDone, setRenderedDone] = useState(false);

    const cssWidth = Math.round(size.width_pt * zoom);
    const cssHeight = Math.round(size.height_pt * zoom);

    useEffect(() => {
      if (!isRendered || !pdfDoc || !canvasRef.current) {
        setRenderedDone(false);
        return;
      }

      let cancelled = false;

      const renderPage = async () => {
        try {
          if (renderTaskRef.current) {
            renderTaskRef.current.cancel();
            renderTaskRef.current = null;
          }

          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled || !canvasRef.current) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
          const viewport = page.getViewport({ scale: zoom * dpr });
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) return;

          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;

          const task = page.render({
            canvasContext: ctx,
            viewport,
          });
          renderTaskRef.current = task;
          await task.promise;
          if (!cancelled) {
            setRenderedDone(true);
          }
        } catch (err: unknown) {
          const errName = (err as { name?: string })?.name;
          if (errName !== 'RenderingCancelledException' && !cancelled) {
            console.warn(`渲染第 ${pageNumber} 页异常:`, err);
          }
        }
      };

      void renderPage();

      return () => {
        cancelled = true;
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }
      };
    }, [isRendered, pdfDoc, pageNumber, zoom, cssWidth, cssHeight]);

    return (
      <div
        className="pdf-page-slot"
        data-page={pageNumber}
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      >
        {isRendered ? (
          <>
            <canvas ref={canvasRef} className="pdf-page-canvas" />
            {!renderedDone && (
              <div className="page-loading-mask">加载第 {pageNumber} 页...</div>
            )}
            <HotspotLayer
              links={links}
              promotedObjects={promotedObjects}
              showHotspots={showHotspots}
              flashBBox={flashBBox}
              onActivateLink={onActivateLink}
              onActivatePromoted={onActivatePromoted}
            />
            <BoxSelectLayer
              pageNumber={pageNumber}
              boxSelectMode={boxSelectMode}
              onBoxSelected={onBoxSelected}
            />
          </>
        ) : (
          <div className="page-placeholder">p. {pageNumber}</div>
        )}
        <span className="page-corner-badge">{pageNumber}</span>
      </div>
    );
  }
);

export const PdfViewer: React.FC = () => {
  const {
    currentPdf,
    meta,
    linksByPage,
    zoom,
    showHotspots,
    boxSelectMode,
    loading,
    error,
    scrollRequest,
    flashHighlight,
    rightPanelOpen,
    toggleRightPanel,
    setBoxSelectMode,
    setCurrentViewportPos,
  } = useReaderStore();

  const { openOrFocusCard, openPromotedObjectCard } = useCardsStore();
  const { objects } = useObjectsStore();
  const { pushJump } = useStackStore();

  const promotedByPage = useMemo(() => {
    const grouped: Record<number, PromotedObjectItem[]> = {};
    for (const obj of objects) {
      if (!grouped[obj.page]) grouped[obj.page] = [];
      grouped[obj.page].push(obj);
    }
    return grouped;
  }, [objects]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [visibleRange, setVisibleRange] = useState<[number, number]>([1, 5]);
  const [activeFlash, setActiveFlash] = useState<{
    page: number;
    bbox: [number, number, number, number];
  } | null>(null);

  // 预计算每页在滚动容器中的精确纵向偏移表（无抖动懒加载与精准跳页）
  const pageMetrics = useMemo(() => {
    if (!meta) return [];
    let accTop = 20; // 顶部内边距
    return meta.page_sizes.map((ps) => {
      const h = Math.round(ps.height_pt * zoom);
      const item = {
        page: ps.page,
        top: accTop,
        height: h,
        bottom: accTop + h,
        size: ps,
      };
      accTop += h + PAGE_GAP_PX;
      return item;
    });
  }, [meta, zoom]);

  // 加载 PDF.js 文档实例
  useEffect(() => {
    if (!currentPdf) {
      setPdfDoc(null);
      return;
    }

    let cancelled = false;
    setDocError(null);

    const loadingTask = pdfjsLib.getDocument({
      url: getPdfRawUrl(currentPdf),
      cMapUrl: PDFJS_CMAP_URL,
      cMapPacked: true,
      standardFontDataUrl: PDFJS_STANDARD_FONT_URL,
      rangeChunkSize: 65536 * 4,
      isEvalSupported: false,
    });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setVisibleRange([1, Math.min(doc.numPages, 5)]);
      })
      .catch((err) => {
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : 'PDF.js 打开失败');
        }
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy();
    };
  }, [currentPdf]);

  // 计算当前可视区页码范围（上下各预渲染 2 页缓冲）
  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el || pageMetrics.length === 0) return;

    const scrollTop = el.scrollTop;
    const viewHeight = el.clientHeight;
    const viewMid = scrollTop + viewHeight * 0.32;

    let startPage = 1;
    let endPage = pageMetrics.length;
    let activePage = 1;

    for (let i = 0; i < pageMetrics.length; i++) {
      const m = pageMetrics[i];
      if (m.bottom >= scrollTop - viewHeight) {
        startPage = Math.max(1, m.page - 2);
        break;
      }
    }

    for (let i = startPage - 1; i < pageMetrics.length; i++) {
      const m = pageMetrics[i];
      if (m.top <= viewMid && m.bottom >= viewMid) {
        activePage = m.page;
      }
      if (m.top > scrollTop + viewHeight * 1.8) {
        endPage = Math.min(pageMetrics.length, m.page + 1);
        break;
      }
    }

    setVisibleRange((prev) =>
      prev[0] === startPage && prev[1] === endPage ? prev : [startPage, endPage]
    );
    setCurrentViewportPos(activePage, scrollTop);
  }, [pageMetrics, setCurrentViewportPos]);

  // 响应目录跳页、页码跳转与顶部回跳栈精准复位
  useEffect(() => {
    if (!scrollRequest || !containerRef.current || pageMetrics.length === 0) {
      return;
    }
    const el = containerRef.current;
    if (typeof scrollRequest.exactScrollTop === 'number') {
      el.scrollTo({ top: scrollRequest.exactScrollTop, behavior: 'smooth' });
      return;
    }

    const targetMetric = pageMetrics[scrollRequest.page - 1];
    if (!targetMetric) return;
    const yOffset = (scrollRequest.destY ?? 0) * targetMetric.height;
    el.scrollTo({
      top: Math.max(0, targetMetric.top + yOffset - 16),
      behavior: 'smooth',
    });
  }, [scrollRequest, pageMetrics]);

  // 回跳原处时闪烁高亮热区 2.4 秒
  useEffect(() => {
    if (!flashHighlight) return;
    setActiveFlash({ page: flashHighlight.page, bbox: flashHighlight.bbox });
    const timer = window.setTimeout(() => {
      setActiveFlash(null);
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [flashHighlight]);

  const handleActivateLink = useCallback(
    (link: InternalLinkItem) => {
      if (!currentPdf) return;
      const scrollTop = containerRef.current?.scrollTop ?? 0;

      if (!rightPanelOpen) {
        toggleRightPanel();
      }

      const card = openOrFocusCard({
        pdf: currentPdf,
        label: link.hint_label,
        targetPage: link.target_page,
        bbox: link.target_bbox,
        sourcePage: link.source_page,
        sourceBBox: link.source_bbox,
        previewText: link.target_preview,
      });

      pushJump({
        originTitle: `阅读点 p.${link.source_page}`,
        targetTitle: `${link.hint_label} · p.${link.target_page}`,
        originPage: link.source_page,
        originScrollTop: scrollTop,
        originHighlightBBox: link.source_bbox,
        targetCardId: card.cardId,
        targetPage: link.target_page,
        chainedFromCard: false,
      });
    },
    [currentPdf, rightPanelOpen, toggleRightPanel, openOrFocusCard, pushJump]
  );

  const handleActivatePromoted = useCallback(
    (obj: PromotedObjectItem) => {
      if (!rightPanelOpen) {
        toggleRightPanel();
      }
      openPromotedObjectCard(obj);
    },
    [rightPanelOpen, toggleRightPanel, openPromotedObjectCard]
  );

  const handleBoxSelected = useCallback(
    async (pageNumber: number, bbox: NormalizedBBox) => {
      if (!currentPdf) return;
      const scrollTop = containerRef.current?.scrollTop ?? 0;
      if (!rightPanelOpen) {
        toggleRightPanel();
      }
      // 单次框选完成后自动恢复普通阅读指针（若按住 Alt 仍可随时继续框选）
      setBoxSelectMode(false);

      let label = `p.${pageNumber} 框选切片`;
      let objType: 'formula' | 'definition' | 'theorem' | 'figure' | 'excerpt' =
        'excerpt';
      let previewText = '';

      try {
        const info = await apiInspectPdfRegion(currentPdf, pageNumber, bbox);
        label = info.suggested_label;
        objType = info.suggested_type;
        previewText = info.extracted_text;
      } catch {
        // 扫描版或解析失败时优雅降级使用默认框选标签
      }

      const card = openOrFocusCard({
        pdf: currentPdf,
        label,
        objType,
        targetPage: pageNumber,
        bbox,
        sourcePage: pageNumber,
        sourceBBox: bbox,
        previewText,
      });

      pushJump({
        originTitle: `框选点 p.${pageNumber}`,
        targetTitle: `${label} · p.${pageNumber}`,
        originPage: pageNumber,
        originScrollTop: scrollTop,
        originHighlightBBox: bbox,
        targetCardId: card.cardId,
        targetPage: pageNumber,
        chainedFromCard: false,
      });
    },
    [
      currentPdf,
      rightPanelOpen,
      toggleRightPanel,
      setBoxSelectMode,
      openOrFocusCard,
      pushJump,
    ]
  );

  // 支持按 Esc 退出框选模式
  useEffect(() => {
    if (!boxSelectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBoxSelectMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boxSelectMode, setBoxSelectMode]);

  if (loading && !meta) {
    return (
      <main className="pdf-main-viewport center-state">
        <div className="spinner" />
        <p>正在解析教材目录与内部 hyperref 锚点映射...</p>
      </main>
    );
  }

  if (error || docError) {
    return (
      <main className="pdf-main-viewport center-state error">
        <p>加载教材出错：{error || docError}</p>
      </main>
    );
  }

  if (!meta || !currentPdf) {
    return (
      <main className="pdf-main-viewport center-state">
        <p>未检测到 PDF 教材文件，请将 PDF 放入思源 assets/ 或项目 data/samples/ 目录。</p>
      </main>
    );
  }

  return (
    <main
      ref={containerRef}
      className="pdf-main-viewport"
      onScroll={handleScroll}
    >
      <div className="pdf-pages-column">
        {pageMetrics.map((m) => {
          const isRendered =
            m.page >= visibleRange[0] && m.page <= visibleRange[1];
          const pageLinks = linksByPage[m.page] || [];
          const pagePromoted = promotedByPage[m.page] || [];
          const flashBBox =
            activeFlash && activeFlash.page === m.page
              ? activeFlash.bbox
              : null;

          return (
            <SinglePageSlot
              key={m.page}
              pdfDoc={pdfDoc}
              pageNumber={m.page}
              size={m.size}
              zoom={zoom}
              isRendered={isRendered}
              links={pageLinks}
              promotedObjects={pagePromoted}
              showHotspots={showHotspots}
              boxSelectMode={boxSelectMode}
              flashBBox={flashBBox}
              onActivateLink={handleActivateLink}
              onActivatePromoted={handleActivatePromoted}
              onBoxSelected={(p, bb) => void handleBoxSelected(p, bb)}
            />
          );
        })}
      </div>
    </main>
  );
};
