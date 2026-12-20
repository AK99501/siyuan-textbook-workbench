import { create } from 'zustand';
import type {
  ContextCardItem,
  NormalizedBBox,
  PromotedObjectItem,
  TbObjectType,
} from '../types/workbench';
import {
  inferClientObjectType,
  useObjectsStore,
} from './useObjectsStore';

interface OpenCardInput {
  pdf: string;
  label: string;
  targetPage: number;
  bbox: NormalizedBBox;
  objType?: TbObjectType;
  sourcePage?: number;
  sourceBBox?: NormalizedBBox;
  previewText?: string;
  promoted?: PromotedObjectItem;
}

interface CardsState {
  cards: ContextCardItem[];
  activeCardId: string | null;

  openOrFocusCard: (input: OpenCardInput) => ContextCardItem;
  openPromotedObjectCard: (obj: PromotedObjectItem) => ContextCardItem;
  bindPromotedToCard: (cardId: string, obj: PromotedObjectItem) => void;
  syncAllCardsWithObjects: (objects: PromotedObjectItem[]) => void;
  setActiveCard: (cardId: string | null) => void;
  togglePin: (cardId: string) => void;
  toggleCollapse: (cardId: string) => void;
  removeCard: (cardId: string) => void;
  clearUnpinned: () => void;
  moveCard: (cardId: string, direction: 'up' | 'down') => void;
  adjustSliceBBox: (
    cardId: string,
    edge: 'top' | 'bottom',
    delta: number
  ) => NormalizedBBox | null;
  updateCardMetaLocal: (
    cardId: string,
    patch: Partial<Pick<ContextCardItem, 'label' | 'objType' | 'noteMd' | 'deps'>>
  ) => void;
  restoreCardsSnapshot: (cards: ContextCardItem[]) => void;
  resetForBook: () => void;
}

function clamp01(val: number): number {
  return Math.min(1, Math.max(0, Number(val.toFixed(4))));
}

export const useCardsStore = create<CardsState>((set, get) => ({
  cards: [],
  activeCardId: null,

  openOrFocusCard: (input) => {
    const matchedPromoted =
      input.promoted ||
      useObjectsStore
        .getState()
        .findMatchingPromoted(input.pdf, input.targetPage, input.bbox);

    const existing = get().cards.find(
      (c) =>
        (matchedPromoted && c.blockId === matchedPromoted.block_id) ||
        (c.pdf === input.pdf &&
          c.targetPage === input.targetPage &&
          Math.abs(c.bbox[1] - input.bbox[1]) < 0.025 &&
          Math.abs(c.bbox[3] - input.bbox[3]) < 0.04)
    );

    if (existing) {
      set((s) => ({
        activeCardId: existing.cardId,
        cards: s.cards.map((c) =>
          c.cardId === existing.cardId
            ? {
                ...c,
                collapsed: false,
                ...(matchedPromoted
                  ? {
                      blockId: matchedPromoted.block_id,
                      siyuanUri: matchedPromoted.siyuan_uri,
                      objType: matchedPromoted.type,
                      label: matchedPromoted.label,
                      bbox: matchedPromoted.bbox,
                      deps: matchedPromoted.deps,
                      noteMd: matchedPromoted.note_md,
                    }
                  : {}),
              }
            : c
        ),
      }));
      return get().cards.find((c) => c.cardId === existing.cardId) || existing;
    }

    const newCard: ContextCardItem = {
      cardId: `card-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      pdf: input.pdf,
      objType:
        matchedPromoted?.type ||
        input.objType ||
        inferClientObjectType(input.label),
      label: matchedPromoted?.label || input.label,
      targetPage: matchedPromoted?.page || input.targetPage,
      bbox: matchedPromoted?.bbox || input.bbox,
      sourcePage: input.sourcePage,
      sourceBBox: input.sourceBBox,
      previewText: input.previewText || '',
      pinned: Boolean(matchedPromoted),
      collapsed: false,
      blockId: matchedPromoted?.block_id,
      siyuanUri: matchedPromoted?.siyuan_uri,
      deps: matchedPromoted?.deps || [],
      noteMd: matchedPromoted?.note_md || '',
      createdAt: Date.now(),
    };

    set((s) => ({
      cards: [newCard, ...s.cards],
      activeCardId: newCard.cardId,
    }));
    return newCard;
  },

  openPromotedObjectCard: (obj) => {
    return get().openOrFocusCard({
      pdf: obj.pdf,
      label: obj.label,
      targetPage: obj.page,
      bbox: obj.bbox,
      objType: obj.type,
      promoted: obj,
    });
  },

  bindPromotedToCard: (cardId, obj) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.cardId === cardId
          ? {
              ...c,
              blockId: obj.block_id,
              siyuanUri: obj.siyuan_uri,
              objType: obj.type,
              label: obj.label,
              targetPage: obj.page,
              bbox: obj.bbox,
              deps: obj.deps,
              noteMd: obj.note_md,
              pinned: true,
            }
          : c
      ),
    })),

  syncAllCardsWithObjects: (objects) =>
    set((s) => ({
      cards: s.cards.map((c) => {
        const matched = objects.find(
          (o) =>
            (c.blockId && o.block_id === c.blockId) ||
            (o.pdf === c.pdf &&
              o.page === c.targetPage &&
              Math.abs(o.bbox[1] - c.bbox[1]) < 0.025)
        );
        if (!matched) return c;
        return {
          ...c,
          blockId: matched.block_id,
          siyuanUri: matched.siyuan_uri,
          objType: matched.type,
          label: matched.label,
          bbox: matched.bbox,
          deps: matched.deps,
          noteMd: matched.note_md,
        };
      }),
    })),

  setActiveCard: (cardId) => set({ activeCardId: cardId }),

  togglePin: (cardId) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.cardId === cardId ? { ...c, pinned: !c.pinned } : c
      ),
    })),

  toggleCollapse: (cardId) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.cardId === cardId ? { ...c, collapsed: !c.collapsed } : c
      ),
    })),

  removeCard: (cardId) =>
    set((s) => ({
      cards: s.cards.filter((c) => c.cardId !== cardId),
      activeCardId: s.activeCardId === cardId ? null : s.activeCardId,
    })),

  clearUnpinned: () =>
    set((s) => ({
      cards: s.cards.filter((c) => c.pinned),
    })),

  moveCard: (cardId, direction) =>
    set((s) => {
      const idx = s.cards.findIndex((c) => c.cardId === cardId);
      if (idx === -1) return s;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= s.cards.length) return s;
      const copy = [...s.cards];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return { cards: copy };
    }),

  adjustSliceBBox: (cardId, edge, delta) => {
    let updatedBBox: NormalizedBBox | null = null;
    set((s) => ({
      cards: s.cards.map((c) => {
        if (c.cardId !== cardId) return c;
        const [x0, y0, x1, y1] = c.bbox;
        if (edge === 'top') {
          const nextY0 = clamp01(Math.min(y1 - 0.05, y0 + delta));
          updatedBBox = [x0, nextY0, x1, y1];
          return { ...c, bbox: updatedBBox };
        }
        const nextY1 = clamp01(Math.max(y0 + 0.05, y1 + delta));
        updatedBBox = [x0, y0, x1, nextY1];
        return { ...c, bbox: updatedBBox };
      }),
    }));
    return updatedBBox;
  },

  updateCardMetaLocal: (cardId, patch) =>
    set((s) => ({
      cards: s.cards.map((c) => (c.cardId === cardId ? { ...c, ...patch } : c)),
    })),

  restoreCardsSnapshot: (cards) =>
    set({
      cards,
      activeCardId: cards[0]?.cardId ?? null,
    }),

  resetForBook: () => set({ cards: [], activeCardId: null }),
}));
