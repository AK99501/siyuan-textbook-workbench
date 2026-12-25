import { create } from 'zustand';
import {
  apiGetSiyuanStatus,
  apiListObjects,
  apiPromoteObject,
  apiUpdateObject,
  type PromoteObjectPayload,
  type UpdateObjectPayload,
} from '../api/client';
import type {
  NormalizedBBox,
  PromotedObjectItem,
  SiyuanStatusResponse,
  TbObjectType,
} from '../types/workbench';

export function inferClientObjectType(label: string): TbObjectType {
  const low = label.toLowerCase();
  if (label.includes('定义') || low.includes('def')) return 'definition';
  if (
    ['定理', '引理', '命题', '推论'].some((k) => label.includes(k)) ||
    ['theorem', 'thm', 'lemma', 'proposition', 'corollary'].some((k) =>
      low.includes(k)
    )
  ) {
    return 'theorem';
  }
  if (label.includes('图') || low.includes('fig')) return 'figure';
  if (
    label.includes('公式') ||
    label.includes('式') ||
    label.includes('(') ||
    low.includes('eq')
  ) {
    return 'formula';
  }
  return 'excerpt';
}

interface ObjectsState {
  siyuanStatus: SiyuanStatusResponse | null;
  selectedNotebookId: string | null;
  indexDocId: string | null;
  indexDocHpath: string | null;
  objects: PromotedObjectItem[];
  objectsById: Record<string, PromotedObjectItem>;
  objectsTruncated: boolean;
  objectsWarning: string | null;
  syncingIds: Record<string, boolean>;
  lastError: string | null;

  refreshSiyuanStatus: () => Promise<void>;
  setSelectedNotebookId: (notebookId: string) => void;
  loadObjectsForPdf: (pdf: string) => Promise<PromotedObjectItem[]>;
  registerExternalObjects: (items: PromotedObjectItem[]) => void;
  findMatchingPromoted: (
    pdf: string,
    page: number,
    bbox: NormalizedBBox
  ) => PromotedObjectItem | undefined;
  promoteOrSaveObject: (
    payload: Omit<PromoteObjectPayload, 'notebook_id'>
  ) => Promise<PromotedObjectItem>;
  patchPromotedObject: (
    blockId: string,
    payload: UpdateObjectPayload
  ) => Promise<PromotedObjectItem>;
}

function buildMap(items: PromotedObjectItem[]): Record<string, PromotedObjectItem> {
  const map: Record<string, PromotedObjectItem> = {};
  for (const item of items) {
    map[item.block_id] = item;
  }
  return map;
}

export const useObjectsStore = create<ObjectsState>((set, get) => ({
  siyuanStatus: null,
  selectedNotebookId: null,
  indexDocId: null,
  indexDocHpath: null,
  objects: [],
  objectsById: {},
  objectsTruncated: false,
  objectsWarning: null,
  syncingIds: {},
  lastError: null,

  refreshSiyuanStatus: async () => {
    try {
      const status = await apiGetSiyuanStatus();
      set((s) => ({
        siyuanStatus: status,
        selectedNotebookId: s.selectedNotebookId || status.default_notebook_id,
        lastError: status.error,
      }));
    } catch (err) {
      set({
        lastError: err instanceof Error ? err.message : '探测思源状态失败',
      });
    }
  },

  setSelectedNotebookId: (notebookId) => set({ selectedNotebookId: notebookId }),

  loadObjectsForPdf: async (pdf) => {
    try {
      const res = await apiListObjects(pdf);
      const sorted = [...res.objects].sort(
        (a, b) => a.page - b.page || a.bbox[1] - b.bbox[1]
      );
      const extObjs = res.external_dep_objects || [];
      set((s) => ({
        indexDocId: res.index_doc_id,
        indexDocHpath: res.index_doc_hpath,
        selectedNotebookId: res.notebook_id || s.selectedNotebookId,
        objects: sorted,
        objectsById: {
          ...buildMap(extObjs),
          ...buildMap(sorted),
        },
        objectsTruncated: Boolean(res.truncated),
        objectsWarning: res.warning ?? null,
        lastError: null,
      }));
      return [...sorted, ...extObjs];
    } catch (err) {
      // 若思源未开启，不阻塞 PDF 纯阅读体验，仅记录状态提示
      set({
        objects: [],
        objectsById: {},
        objectsTruncated: false,
        objectsWarning: null,
        indexDocId: null,
        indexDocHpath: null,
        lastError: err instanceof Error ? err.message : null,
      });
      return [];
    }
  },

  registerExternalObjects: (items) =>
    set((s) => ({
      objectsById: {
        ...buildMap(items),
        ...s.objectsById,
      },
    })),

  findMatchingPromoted: (pdf, page, bbox) => {
    return get().objects.find(
      (o) =>
        o.pdf === pdf &&
        o.page === page &&
        Math.abs(o.bbox[1] - bbox[1]) < 0.025 &&
        Math.abs(o.bbox[3] - bbox[3]) < 0.04
    );
  },

  promoteOrSaveObject: async (payload) => {
    const tempKey = `${payload.pdf}:${payload.page}:${payload.bbox[1]}`;
    set((s) => ({
      syncingIds: { ...s.syncingIds, [tempKey]: true },
      lastError: null,
    }));
    try {
      const created = await apiPromoteObject({
        ...payload,
        notebook_id: get().selectedNotebookId,
      });
      set((s) => {
        const filtered = s.objects.filter((o) => o.block_id !== created.block_id);
        const nextList = [...filtered, created].sort(
          (a, b) => a.page - b.page || a.bbox[1] - b.bbox[1]
        );
        const nextSync = { ...s.syncingIds };
        delete nextSync[tempKey];
        return {
          indexDocId: created.index_doc_id || s.indexDocId,
          objects: nextList,
          objectsById: buildMap(nextList),
          syncingIds: nextSync,
        };
      });
      return created;
    } catch (err) {
      set((s) => {
        const nextSync = { ...s.syncingIds };
        delete nextSync[tempKey];
        return {
          syncingIds: nextSync,
          lastError: err instanceof Error ? err.message : '转正写入思源失败',
        };
      });
      throw err;
    }
  },

  patchPromotedObject: async (blockId, payload) => {
    set((s) => ({
      syncingIds: { ...s.syncingIds, [blockId]: true },
      lastError: null,
    }));
    try {
      const updated = await apiUpdateObject(blockId, payload);
      set((s) => {
        const nextList = s.objects
          .map((o) => (o.block_id === blockId ? updated : o))
          .sort((a, b) => a.page - b.page || a.bbox[1] - b.bbox[1]);
        const nextSync = { ...s.syncingIds };
        delete nextSync[blockId];
        return {
          objects: nextList,
          objectsById: buildMap(nextList),
          syncingIds: nextSync,
        };
      });
      return updated;
    } catch (err) {
      set((s) => {
        const nextSync = { ...s.syncingIds };
        delete nextSync[blockId];
        return {
          syncingIds: nextSync,
          lastError: err instanceof Error ? err.message : '更新思源块失败',
        };
      });
      throw err;
    }
  },
}));
