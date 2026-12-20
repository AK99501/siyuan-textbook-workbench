import { create } from 'zustand';
import { apiGetPdfLinks, apiGetPdfMeta, apiListPdfs } from '../api/client';
import { useObjectsStore } from './useObjectsStore';
import { useCardsStore } from './useCardsStore';
import type {
  InternalLinkItem,
  NormalizedBBox,
  PdfListItem,
  PdfMetaResponse,
} from '../types/workbench';

export interface ScrollRequest {
  page: number;
  destY?: number;
  exactScrollTop?: number;
  nonce: number;
}

export interface FlashHighlight {
  page: number;
  bbox: NormalizedBBox;
  nonce: number;
}

interface ReaderState {
  pdfList: PdfListItem[];
  currentPdf: string | null;
  meta: PdfMetaResponse | null;
  linksByPage: Record<number, InternalLinkItem[]>;
  currentPage: number;
  currentScrollTop: number;
  zoom: number;
  leftDrawerOpen: boolean;
  rightPanelOpen: boolean;
  showHotspots: boolean;
  boxSelectMode: boolean;
  loading: boolean;
  error: string | null;
  scrollRequest: ScrollRequest | null;
  flashHighlight: FlashHighlight | null;

  initLibrary: (initialPdfFromUrl?: string | null) => Promise<void>;
  loadBook: (pdf: string) => Promise<void>;
  setCurrentViewportPos: (page: number, scrollTop: number) => void;
  setZoom: (zoom: number) => void;
  toggleLeftDrawer: () => void;
  toggleRightPanel: () => void;
  toggleHotspots: () => void;
  toggleBoxSelectMode: () => void;
  setBoxSelectMode: (active: boolean) => void;
  requestScrollTo: (req: Omit<ScrollRequest, 'nonce'>) => void;
  triggerFlash: (page: number, bbox: NormalizedBBox) => void;
}

export const useReaderStore = create<ReaderState>((set, get) => ({
  pdfList: [],
  currentPdf: null,
  meta: null,
  linksByPage: {},
  currentPage: 1,
  currentScrollTop: 0,
  zoom: 1.2,
  leftDrawerOpen: true,
  rightPanelOpen: true,
  showHotspots: true,
  boxSelectMode: false,
  loading: false,
  error: null,
  scrollRequest: null,
  flashHighlight: null,

  initLibrary: async (initialPdfFromUrl) => {
    set({ loading: true, error: null });
    try {
      void useObjectsStore.getState().refreshSiyuanStatus();
      const items = await apiListPdfs();
      set({ pdfList: items });
      const target =
        initialPdfFromUrl && items.some((x) => x.pdf === initialPdfFromUrl)
          ? initialPdfFromUrl
          : initialPdfFromUrl || (items.length > 0 ? items[0].pdf : null);

      if (target) {
        await get().loadBook(target);
      } else {
        set({ loading: false });
      }
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : '加载教材列表失败',
      });
    }
  },

  loadBook: async (pdf: string) => {
    set({
      loading: true,
      error: null,
      currentPdf: pdf,
      meta: null,
      linksByPage: {},
      currentPage: 1,
      currentScrollTop: 0,
    });
    try {
      const [meta, linksRes, promotedObjs] = await Promise.all([
        apiGetPdfMeta(pdf),
        apiGetPdfLinks(pdf),
        useObjectsStore.getState().loadObjectsForPdf(pdf),
      ]);
      useCardsStore.getState().syncAllCardsWithObjects(promotedObjs);
      const grouped: Record<number, InternalLinkItem[]> = {};
      for (const item of linksRes.links) {
        if (!grouped[item.source_page]) {
          grouped[item.source_page] = [];
        }
        grouped[item.source_page].push(item);
      }
      set({
        meta,
        linksByPage: grouped,
        loading: false,
        currentPage: 1,
      });

      // 同步 URL query 便于刷新保持或分享给外部浏览器全屏打开
      const url = new URL(window.location.href);
      url.searchParams.set('pdf', pdf);
      window.history.replaceState({}, '', url.toString());
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : '解析 PDF 失败',
      });
    }
  },

  setCurrentViewportPos: (page, scrollTop) =>
    set({ currentPage: page, currentScrollTop: scrollTop }),

  setZoom: (zoom) => {
    const clamped = Math.min(2.4, Math.max(0.6, Number(zoom.toFixed(2))));
    set({ zoom: clamped });
  },

  toggleLeftDrawer: () => set((s) => ({ leftDrawerOpen: !s.leftDrawerOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  toggleHotspots: () => set((s) => ({ showHotspots: !s.showHotspots })),
  toggleBoxSelectMode: () =>
    set((s) => ({ boxSelectMode: !s.boxSelectMode })),
  setBoxSelectMode: (active) => set({ boxSelectMode: active }),

  requestScrollTo: (req) =>
    set({
      scrollRequest: { ...req, nonce: Date.now() + Math.random() },
    }),

  triggerFlash: (page, bbox) =>
    set({
      flashHighlight: { page, bbox, nonce: Date.now() + Math.random() },
    }),
}));
