import { create } from 'zustand';
import type { JumpStackNode, NormalizedBBox } from '../types/workbench';

interface PushJumpInput {
  originTitle: string;
  targetTitle: string;
  originPage: number;
  originScrollTop: number;
  originHighlightBBox?: NormalizedBBox;
  targetCardId?: string;
  targetPage?: number;
  /** 是否是由右侧切片卡片内部二级引用触发的链式展开 */
  chainedFromCard?: boolean;
}

interface StackState {
  nodes: JumpStackNode[];
  activeNodeId: string | null;

  pushJump: (input: PushJumpInput) => void;
  jumpToNode: (nodeId: string) => JumpStackNode | null;
  popLatestOrigin: () => JumpStackNode | null;
  restoreStackSnapshot: (nodes: JumpStackNode[]) => void;
  clearStack: () => void;
}

export const useStackStore = create<StackState>((set, get) => ({
  nodes: [],
  activeNodeId: null,

  pushJump: (input) => {
    set((s) => {
      const nextNodes = [...s.nodes];

      // 若栈为空或并非从右侧卡片链式点击，且当前主视图位置与栈底/上一个阅读锚点不同，先锚定“主视图原处”节点
      const lastNode = nextNodes[nextNodes.length - 1];
      const needAnchor =
        nextNodes.length === 0 ||
        (!input.chainedFromCard &&
          lastNode &&
          lastNode.originPage !== input.originPage &&
          Math.abs(lastNode.originScrollTop - input.originScrollTop) > 120);

      if (needAnchor) {
        nextNodes.push({
          nodeId: `anchor-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: input.originTitle,
          originPage: input.originPage,
          originScrollTop: input.originScrollTop,
          originHighlightBBox: input.originHighlightBBox,
          timestamp: Date.now(),
        });
      } else if (nextNodes.length > 0 && !input.chainedFromCard) {
        // 更新第一个锚点或最近原处的高亮坐标，确保“回原处”精确指向最新点击的正文公式处
        const firstAnchor = nextNodes[0];
        if (firstAnchor && !firstAnchor.targetCardId) {
          nextNodes[0] = {
            ...firstAnchor,
            title: input.originTitle,
            originPage: input.originPage,
            originScrollTop: input.originScrollTop,
            originHighlightBBox: input.originHighlightBBox,
          };
        }
      }

      // 避免连续点击同一个卡片重复入栈
      const existingIdx = input.targetCardId
        ? nextNodes.findIndex((n) => n.targetCardId === input.targetCardId)
        : -1;

      if (existingIdx !== -1) {
        return {
          nodes: nextNodes,
          activeNodeId: nextNodes[existingIdx].nodeId,
        };
      }

      const targetNode: JumpStackNode = {
        nodeId: `jump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: input.targetTitle,
        originPage: input.originPage,
        originScrollTop: input.originScrollTop,
        originHighlightBBox: input.originHighlightBBox,
        targetCardId: input.targetCardId,
        targetPage: input.targetPage,
        timestamp: Date.now(),
      };

      nextNodes.push(targetNode);
      return {
        nodes: nextNodes.slice(-12), // 最多保留最近 12 步深度逻辑链条，防止顶栏溢出
        activeNodeId: targetNode.nodeId,
      };
    });
  },

  jumpToNode: (nodeId) => {
    const idx = get().nodes.findIndex((n) => n.nodeId === nodeId);
    if (idx === -1) return null;
    const target = get().nodes[idx];
    set({ activeNodeId: target.nodeId });
    return target;
  },

  popLatestOrigin: () => {
    const { nodes } = get();
    if (nodes.length === 0) return null;
    // 若只有阅读锚点或回到栈首锚点
    if (nodes.length <= 2) {
      const origin = nodes[0];
      set({ nodes: [], activeNodeId: null });
      return origin;
    }
    const popped = nodes[nodes.length - 1];
    const remaining = nodes.slice(0, -1);
    set({
      nodes: remaining,
      activeNodeId: remaining[remaining.length - 1]?.nodeId ?? null,
    });
    return popped;
  },

  restoreStackSnapshot: (nodes) =>
    set({
      nodes,
      activeNodeId: nodes[nodes.length - 1]?.nodeId ?? null,
    }),

  clearStack: () => set({ nodes: [], activeNodeId: null }),
}));
