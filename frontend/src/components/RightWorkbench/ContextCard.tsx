import React, { useCallback, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  Maximize2,
  Pencil,
  Pin,
  ScanText,
  Sparkles,
  X,
} from 'lucide-react';
import {
  apiAssistDerivation,
  apiOcrSlice,
  getPdfSliceUrl,
} from '../../api/client';
import { useCardsStore } from '../../store/useCardsStore';
import { useObjectsStore } from '../../store/useObjectsStore';
import { useReaderStore } from '../../store/useReaderStore';
import { useStackStore } from '../../store/useStackStore';
import {
  TB_OBJECT_TYPE_META,
  type ContextCardItem,
  type InternalLinkItem,
  type TbObjectType,
} from '../../types/workbench';
import { DependencyBar } from './DependencyBar';
import { NoteQuickEdit } from './NoteQuickEdit';
import {
  isEmbeddedInSiyuan,
  navigateToSiyuanBlock,
} from '../../utils/hostBridge';

interface ContextCardProps {
  card: ContextCardItem;
  index: number;
  total: number;
  isActive: boolean;
}

export const ContextCard: React.FC<ContextCardProps> = ({
  card,
  index,
  total,
  isActive,
}) => {
  const {
    togglePin,
    toggleCollapse,
    removeCard,
    moveCard,
    adjustSliceBBox,
    setActiveCard,
    openOrFocusCard,
    bindPromotedToCard,
    updateCardMetaLocal,
  } = useCardsStore();
  const {
    objectsById,
    promoteOrSaveObject,
    patchPromotedObject,
  } = useObjectsStore();
  const {
    currentPdf,
    linksByPage,
    currentPage,
    currentScrollTop,
    loadBook,
    requestScrollTo,
  } = useReaderStore();
  const { pushJump } = useStackStore();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [imgLoading, setImgLoading] = useState(true);
  const [promoting, setPromoting] = useState(false);
  const [extBusy, setExtBusy] = useState(false);
  const [injectedDraft, setInjectedDraft] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [labelDraft, setLabelDraft] = useState(card.label);

  const sliceUrl = useMemo(
    () => getPdfSliceUrl(card.pdf, card.targetPage, card.bbox, 300),
    [card.pdf, card.targetPage, card.bbox]
  );

  // 二级 hyperref 热区：支持在右侧光学切片内部继续点击上游引用链式展开
  const nestedHotspots = useMemo(() => {
    const pageLinks = linksByPage[card.targetPage] || [];
    const [bx0, by0, bx1, by1] = card.bbox;
    const bw = bx1 - bx0;
    const bh = by1 - by0;
    if (bw <= 0.01 || bh <= 0.01) return [];

    return pageLinks
      .filter((l) => {
        const [lx0, ly0, lx1, ly1] = l.source_bbox;
        const cx = (lx0 + lx1) / 2;
        const cy = (ly0 + ly1) / 2;
        return cx >= bx0 && cx <= bx1 && cy >= by0 && cy <= by1;
      })
      .map((l) => {
        const [lx0, ly0, lx1, ly1] = l.source_bbox;
        return {
          link: l,
          relLeft: Math.max(0, (lx0 - bx0) / bw) * 100,
          relTop: Math.max(0, (ly0 - by0) / bh) * 100,
          relWidth: Math.min(1, (lx1 - lx0) / bw) * 100,
          relHeight: Math.min(1, (ly1 - ly0) / bh) * 100,
        };
      });
  }, [linksByPage, card.targetPage, card.bbox]);

  const ensureCardPromoted = useCallback(
    async (targetCard: ContextCardItem): Promise<string> => {
      if (targetCard.blockId) return targetCard.blockId;
      const promoted = await promoteOrSaveObject({
        pdf: targetCard.pdf,
        type: targetCard.objType,
        label: targetCard.label,
        page: targetCard.targetPage,
        bbox: targetCard.bbox,
        deps: targetCard.deps,
        note_md: targetCard.noteMd,
      });
      bindPromotedToCard(targetCard.cardId, promoted);
      return promoted.block_id;
    },
    [promoteOrSaveObject, bindPromotedToCard]
  );

  const handlePromoteClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (promoting || card.blockId) return;
    setPromoting(true);
    try {
      await ensureCardPromoted(card);
    } catch (err) {
      alert(err instanceof Error ? err.message : '转正写入思源失败');
    } finally {
      setPromoting(false);
    }
  };

  const handleTypeChange = async (nextType: TbObjectType) => {
    updateCardMetaLocal(card.cardId, { objType: nextType });
    if (card.blockId) {
      try {
        const updated = await patchPromotedObject(card.blockId, {
          type: nextType,
        });
        bindPromotedToCard(card.cardId, updated);
      } catch (err) {
        alert(err instanceof Error ? err.message : '同步类型至思源失败');
      }
    }
  };

  const handleCommitRename = async () => {
    setRenaming(false);
    const trimmed = labelDraft.trim();
    if (!trimmed || trimmed === card.label) {
      setLabelDraft(card.label);
      return;
    }
    updateCardMetaLocal(card.cardId, { label: trimmed });
    if (card.blockId) {
      try {
        const updated = await patchPromotedObject(card.blockId, {
          label: trimmed,
        });
        bindPromotedToCard(card.cardId, updated);
      } catch (err) {
        alert(err instanceof Error ? err.message : '同步标题至思源失败');
      }
    }
  };

  const handleAdjustCrop = async (
    edge: 'top' | 'bottom',
    delta: number
  ) => {
    setImgLoading(true);
    const nextBBox = adjustSliceBBox(card.cardId, edge, delta);
    if (card.blockId && nextBBox) {
      try {
        const updated = await patchPromotedObject(card.blockId, {
          bbox: nextBBox,
        });
        bindPromotedToCard(card.cardId, updated);
      } catch {
        // 静默容忍快速连续微调，下次保存同步
      }
    }
  };

  const handleSaveNote = async (noteMd: string) => {
    if (card.blockId) {
      const updated = await patchPromotedObject(card.blockId, {
        note_md: noteMd,
      });
      bindPromotedToCard(card.cardId, updated);
    } else {
      const promoted = await promoteOrSaveObject({
        pdf: card.pdf,
        type: card.objType,
        label: card.label,
        page: card.targetPage,
        bbox: card.bbox,
        deps: card.deps,
        note_md: noteMd,
      });
      bindPromotedToCard(card.cardId, promoted);
    }
  };

  const handleNestedClick = (link: InternalLinkItem) => {
    const nextCard = openOrFocusCard({
      pdf: card.pdf,
      label: link.hint_label,
      targetPage: link.target_page,
      bbox: link.target_bbox,
      sourcePage: link.source_page,
      sourceBBox: link.source_bbox,
      previewText: link.target_preview,
    });

    pushJump({
      originTitle: `阅读点 p.${currentPage}`,
      targetTitle: `${link.hint_label} · p.${link.target_page}`,
      originPage: currentPage,
      originScrollTop: currentScrollTop,
      targetCardId: nextCard.cardId,
      targetPage: link.target_page,
      chainedFromCard: true,
    });
  };

  const handleLocateInMainView = async () => {
    pushJump({
      originTitle: `阅读点 p.${currentPage}`,
      targetTitle: `主视图定位: ${card.label} (p.${card.targetPage})`,
      originPage: currentPage,
      originScrollTop: currentScrollTop,
      targetCardId: card.cardId,
      targetPage: card.targetPage,
      chainedFromCard: false,
    });
    if (currentPdf && card.pdf !== currentPdf) {
      await loadBook(card.pdf);
      window.setTimeout(() => {
        requestScrollTo({ page: card.targetPage, destY: card.bbox[1] });
      }, 180);
      return;
    }
    requestScrollTo({
      page: card.targetPage,
      destY: card.bbox[1],
    });
  };

  // Phase 4 扩展点调用：OCR 切片提取 & 推导骨架生成（注入笔记草稿供审阅保存）
  const handleRunOcrExtract = async () => {
    if (extBusy) return;
    setExtBusy(true);
    try {
      const res = await apiOcrSlice(card.pdf, card.targetPage, card.bbox);
      setInjectedDraft({ text: res.latex_or_markdown, nonce: Date.now() });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'OCR 提取扩展调用失败');
    } finally {
      setExtBusy(false);
    }
  };

  const handleRunAssistDerivation = async () => {
    if (extBusy) return;
    setExtBusy(true);
    try {
      const upstreamContext = card.deps
        .map((id) => objectsById[id])
        .filter(Boolean)
        .map((o) => ({
          label: o.label,
          pdf: o.pdf,
          note_md: o.note_md,
        }));
      const res = await apiAssistDerivation({
        pdf: card.pdf,
        page: card.targetPage,
        bbox: card.bbox,
        label: card.label,
        note_md: card.noteMd,
        upstream_context: upstreamContext,
      });
      setInjectedDraft({ text: res.markdown_suggestion, nonce: Date.now() });
    } catch (err) {
      alert(err instanceof Error ? err.message : '推导辅助扩展调用失败');
    } finally {
      setExtBusy(false);
    }
  };

  const isCrossBookCard = Boolean(currentPdf && card.pdf !== currentPdf);
  const crossBookTitle = isCrossBookCard
    ? (card.pdf.split('/').pop() || card.pdf).replace(/\.pdf$/i, '').slice(0, 12)
    : '';

  const typeColor = TB_OBJECT_TYPE_META[card.objType]?.color || '#2563eb';

  return (
    <article
      id={`wb-card-${card.cardId}`}
      className={`wb-card ${isActive ? 'active' : ''} ${
        card.pinned ? 'pinned' : ''
      } ${card.blockId ? 'promoted' : ''}`}
      onClick={() => setActiveCard(card.cardId)}
    >
      <header className="wb-card-header">
        <div className="wb-card-title-group">
          <button
            className={`card-icon-btn pin-btn ${card.pinned ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              togglePin(card.cardId);
            }}
            title={card.pinned ? '取消固定' : '固定卡片'}
          >
            <Pin size={13} />
          </button>

          <select
            className="card-type-select"
            style={{ borderColor: typeColor, color: typeColor }}
            value={card.objType}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => void handleTypeChange(e.target.value as TbObjectType)}
            title="设置对象类型 (custom-tb-type)"
          >
            {Object.entries(TB_OBJECT_TYPE_META).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>

          {renaming ? (
            <input
              className="card-rename-input"
              value={labelDraft}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setLabelDraft(e.target.value)}
              onBlur={() => void handleCommitRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCommitRename();
                if (e.key === 'Escape') {
                  setLabelDraft(card.label);
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <span
              className="wb-card-label"
              title={`${card.label}（双击重命名）`}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setLabelDraft(card.label);
                setRenaming(true);
              }}
            >
              {card.label}
            </span>
          )}

          <button
            className="card-icon-btn tiny"
            onClick={(e) => {
              e.stopPropagation();
              setLabelDraft(card.label);
              setRenaming(true);
            }}
            title="编辑对象编号/标题 (custom-tb-label)"
          >
            <Pencil size={11} />
          </button>

          <span className="wb-card-page-tag">
            {isCrossBookCard ? `《${crossBookTitle}》p.${card.targetPage}` : `p.${card.targetPage}`}
          </span>
        </div>

        <div className="wb-card-actions">
          {card.blockId ? (
            <a
              className="open-siyuan-link-btn"
              href={card.siyuanUri || `siyuan://blocks/${card.blockId}`}
              onClick={(e) => {
                e.stopPropagation();
                if (isEmbeddedInSiyuan() && card.blockId) {
                  e.preventDefault();
                  navigateToSiyuanBlock(card.blockId);
                }
              }}
              title={`已在思源转正 (${card.blockId})\n点击在思源本体中直接定位打开该块`}
            >
              <BookmarkCheck size={12} />
              <span>在思源打开</span>
              <ExternalLink size={11} />
            </a>
          ) : (
            <button
              type="button"
              className="promote-siyuan-btn"
              disabled={promoting}
              onClick={(e) => void handlePromoteClick(e)}
              title="按需转正：在思源教材结构索引文档中创建原生块并写入 custom-tb-* 属性"
            >
              <BookmarkPlus size={12} />
              <span>{promoting ? '转正中...' : '转正思源'}</span>
            </button>
          )}

          <button
            className="card-icon-btn"
            disabled={index === 0}
            onClick={(e) => {
              e.stopPropagation();
              moveCard(card.cardId, 'up');
            }}
            title="上移卡片"
          >
            <ArrowUp size={13} />
          </button>
          <button
            className="card-icon-btn"
            disabled={index === total - 1}
            onClick={(e) => {
              e.stopPropagation();
              moveCard(card.cardId, 'down');
            }}
            title="下移卡片"
          >
            <ArrowDown size={13} />
          </button>
          <button
            className="card-icon-btn"
            onClick={(e) => {
              e.stopPropagation();
              handleLocateInMainView();
            }}
            title="在中间主阅读区定位到此页（原位置自动存入顶部回跳栈）"
          >
            <Compass size={13} />
          </button>
          <button
            className="card-icon-btn"
            onClick={(e) => {
              e.stopPropagation();
              toggleCollapse(card.cardId);
            }}
            title={card.collapsed ? '展开卡片' : '折叠卡片'}
          >
            {card.collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
          <button
            className="card-icon-btn danger"
            onClick={(e) => {
              e.stopPropagation();
              removeCard(card.cardId);
            }}
            title="从当前右侧工作台收起卡片（不影响已转正的思源块）"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {!card.collapsed && (
        <div className="wb-card-body">
          {/* 1. 高清 PDF 局部光学切片区 */}
          <div className="optical-slice-wrapper">
            {imgLoading && (
              <div className="slice-skeleton">正在渲染 300 DPI 高清切片...</div>
            )}
            <div className="slice-image-stage">
              <img
                src={sliceUrl}
                alt={`${card.label} (p.${card.targetPage})`}
                className="optical-slice-img"
                onLoad={() => setImgLoading(false)}
                onDoubleClick={() => setLightboxOpen(true)}
              />
              {nestedHotspots.map(
                ({ link, relLeft, relTop, relWidth, relHeight }) => (
                  <button
                    key={link.link_id}
                    type="button"
                    className="nested-slice-hotspot"
                    style={{
                      left: `${relLeft}%`,
                      top: `${relTop}%`,
                      width: `${Math.max(1.2, relWidth)}%`,
                      height: `${Math.max(4, relHeight)}%`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNestedClick(link);
                    }}
                    title={`链式展开依赖: ${link.hint_label} (第 ${link.target_page} 页)`}
                  />
                )
              )}
            </div>

            <div className="slice-crop-toolbar">
              <div className="crop-group">
                <span className="crop-hint">上界:</span>
                <button
                  type="button"
                  onClick={() => void handleAdjustCrop('top', -0.04)}
                  title="向上扩展切片上边界"
                >
                  ▲ 扩展
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdjustCrop('top', 0.03)}
                  title="向下收紧切片上边界"
                >
                  ▼ 收紧
                </button>
              </div>

              <div className="crop-group">
                <span className="crop-hint">下界:</span>
                <button
                  type="button"
                  onClick={() => void handleAdjustCrop('bottom', 0.05)}
                  title="向下扩展切片下边界"
                >
                  ▼ 扩展
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdjustCrop('bottom', -0.035)}
                  title="向上收紧切片下边界"
                >
                  ▲ 收紧
                </button>
              </div>

              <button
                type="button"
                className="slice-zoom-btn"
                disabled={extBusy}
                onClick={() => void handleRunOcrExtract()}
                title="调用本地 OCR/矢量文本提取扩展点，将切片文字/公式填入下方笔记草稿"
              >
                <ScanText size={12} />
                <span>提取文本</span>
              </button>

              <button
                type="button"
                className="slice-zoom-btn"
                disabled={extBusy}
                onClick={() => void handleRunAssistDerivation()}
                title="调用本地推导助教扩展点（结合前置依赖生成推导核验骨架）"
              >
                <Sparkles size={12} />
                <span>推导辅助</span>
              </button>

              <button
                type="button"
                className="slice-zoom-btn"
                onClick={() => setLightboxOpen(true)}
                title="大图灯箱查看高清公式细节"
              >
                <Maximize2 size={12} />
                <span>放大</span>
              </button>
            </div>
          </div>

          {/* 2. 前置依赖关系区 */}
          <DependencyBar
            card={card}
            onEnsureCardPromoted={ensureCardPromoted}
          />

          {/* 3. 个人思源双向笔记区 (Markdown + KaTeX) */}
          <NoteQuickEdit
            card={card}
            injectedDraft={injectedDraft}
            onSaveNote={handleSaveNote}
          />

          <div className="wb-card-footer-meta">
            <span>
              {card.sourcePage
                ? `触发自第 ${card.sourcePage} 页`
                : '来自结构索引'}
            </span>
            {nestedHotspots.length > 0 && (
              <span className="nested-badge">
                切片含 {nestedHotspots.length} 个可点击引用
              </span>
            )}
            {card.blockId ? (
              <span className="promoted-id-tag" title={`思源块 ID: ${card.blockId}`}>
                思源块 {card.blockId.slice(-7)}
              </span>
            ) : (
              <span>未转正（仅本地缓存）</span>
            )}
          </div>
        </div>
      )}

      {lightboxOpen && (
        <div
          className="slice-lightbox-backdrop"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="slice-lightbox-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lightbox-header">
              <strong>
                {card.label} · 第 {card.targetPage} 页（300 DPI 无损切片）
              </strong>
              <button
                className="card-icon-btn"
                onClick={() => setLightboxOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <img src={sliceUrl} alt={card.label} className="lightbox-img" />
          </div>
        </div>
      )}
    </article>
  );
};
