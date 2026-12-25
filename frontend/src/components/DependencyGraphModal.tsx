import React, { useEffect, useMemo, useState } from 'react';
import { Network, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { apiGetDependencyGraph } from '../api/client';
import { useReaderStore } from '../store/useReaderStore';
import { useCardsStore } from '../store/useCardsStore';
import { useObjectsStore } from '../store/useObjectsStore';
import {
  TB_OBJECT_TYPE_META,
  type DependencyGraphResponse,
  type GraphNodeItem,
} from '../types/workbench';

interface DependencyGraphModalProps {
  onClose: () => void;
}

const NODE_W = 196;
const NODE_H = 58;
const COL_GAP = 270;
const ROW_GAP = 82;

export const DependencyGraphModal: React.FC<DependencyGraphModalProps> = ({
  onClose,
}) => {
  const { currentPdf, rightPanelOpen, toggleRightPanel } = useReaderStore();
  const { openOrFocusCard, openPromotedObjectCard } = useCardsStore();
  const { objectsById } = useObjectsStore();

  const [includeCrossBook, setIncludeCrossBook] = useState(true);
  const [graph, setGraph] = useState<DependencyGraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);

  const loadGraph = async () => {
    if (!currentPdf) return;
    setLoading(true);
    try {
      const data = await apiGetDependencyGraph(currentPdf, includeCrossBook);
      setGraph(data);
    } catch {
      setGraph({ pdf: currentPdf, nodes: [], edges: [] });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGraph();
  }, [currentPdf, includeCrossBook]);

  // 按拓扑层级 (layer 0 -> layer K) 自动排布有向无环图坐标
  const layout = useMemo(() => {
    if (!graph || graph.nodes.length === 0) {
      return { positioned: [], svgWidth: 700, svgHeight: 360 };
    }
    const byLayer = new Map<number, GraphNodeItem[]>();
    let maxLayer = 0;
    for (const node of graph.nodes) {
      maxLayer = Math.max(maxLayer, node.layer);
      const arr = byLayer.get(node.layer) || [];
      arr.push(node);
      byLayer.set(node.layer, arr);
    }

    let maxRows = 1;
    byLayer.forEach((arr) => {
      maxRows = Math.max(maxRows, arr.length);
    });

    const svgWidth = Math.max(720, (maxLayer + 1) * COL_GAP + 100);
    const svgHeight = Math.max(380, maxRows * ROW_GAP + 100);

    const posMap = new Map<
      string,
      { node: GraphNodeItem; x: number; y: number }
    >();

    byLayer.forEach((arr, layer) => {
      const colHeight = arr.length * ROW_GAP;
      const startY = Math.max(44, (svgHeight - colHeight) / 2 + 12);
      arr.forEach((node, rowIdx) => {
        posMap.set(node.id, {
          node,
          x: 48 + layer * COL_GAP,
          y: startY + rowIdx * ROW_GAP,
        });
      });
    });

    return {
      positioned: Array.from(posMap.values()),
      posMap,
      svgWidth,
      svgHeight,
    };
  }, [graph]);

  const handleSelectNode = (node: GraphNodeItem) => {
    if (!rightPanelOpen) {
      toggleRightPanel();
    }
    const fullObj = objectsById[node.id];
    if (fullObj) {
      openPromotedObjectCard(fullObj);
    } else {
      openOrFocusCard({
        pdf: node.pdf,
        label: node.label,
        objType: node.type,
        targetPage: node.page,
        bbox: node.bbox,
      });
    }
    onClose();
  };

  return (
    <div className="slice-lightbox-backdrop" onClick={onClose}>
      <div
        className="graph-modal-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lightbox-header">
          <div className="graph-title-bar">
            <Network size={16} />
            <strong>公式 / 定理逻辑依赖图谱（Headless Knowledge Graph）</strong>
          </div>

          <div className="graph-toolbar">
            <label className="session-filter-toggle">
              <input
                type="checkbox"
                checked={includeCrossBook}
                onChange={(e) => setIncludeCrossBook(e.target.checked)}
              />
              <span>包含跨教材引用节点</span>
            </label>

            <button
              className="card-icon-btn"
              onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
              title="缩小图谱"
            >
              <ZoomOut size={15} />
            </button>
            <span className="zoom-label">{Math.round(scale * 100)}%</span>
            <button
              className="card-icon-btn"
              onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.15).toFixed(2))))}
              title="放大图谱"
            >
              <ZoomIn size={15} />
            </button>
            <button
              className="card-icon-btn"
              onClick={() => void loadGraph()}
              title="刷新图谱"
            >
              <RefreshCw size={14} />
            </button>
            <button className="card-icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="graph-legend-bar">
          <span>左 → 右代表逻辑推导方向（基础定义 → 引理/定理 → 结论公式）；虚线框代表跨教材前置节点；点击任意节点立即推入右侧工作台。</span>
          {graph?.warning && (
            <div className="query-limit-banner inline" role="status">
              {graph.warning}
            </div>
          )}
        </div>

        <div className="graph-canvas-scroll">
          {loading ? (
            <div className="empty-hint">正在从思源底座构建拓扑依赖图谱...</div>
          ) : !graph || graph.nodes.length === 0 ? (
            <div className="empty-hint">
              当前教材尚无已转正对象。在右侧卡片点击「转正思源」并「关联前置」后，此处将自动生成公式/定理逻辑依赖有向图。
            </div>
          ) : (
            <svg
              width={layout.svgWidth * scale}
              height={layout.svgHeight * scale}
              viewBox={`0 0 ${layout.svgWidth} ${layout.svgHeight}`}
              className="dep-graph-svg"
            >
              <defs>
                <marker
                  id="dep-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                </marker>
                <marker
                  id="dep-arrow-active"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb" />
                </marker>
              </defs>

              {graph.edges.map((edge, idx) => {
                const src = layout.posMap?.get(edge.source);
                const tgt = layout.posMap?.get(edge.target);
                if (!src || !tgt) return null;
                const x1 = src.x + NODE_W;
                const y1 = src.y + NODE_H / 2;
                const x2 = tgt.x;
                const y2 = tgt.y + NODE_H / 2;
                const dx = Math.max(55, Math.abs(x2 - x1) * 0.45);
                const highlighted =
                  hoveredId === edge.source || hoveredId === edge.target;

                return (
                  <path
                    key={`${edge.source}-${edge.target}-${idx}`}
                    d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={highlighted ? '#2563eb' : '#94a3b8'}
                    strokeWidth={highlighted ? 2.4 : 1.6}
                    markerEnd={
                      highlighted
                        ? 'url(#dep-arrow-active)'
                        : 'url(#dep-arrow)'
                    }
                  />
                );
              })}

              {layout.positioned.map(({ node, x, y }) => {
                const tMeta = TB_OBJECT_TYPE_META[node.type];
                const isHover = hoveredId === node.id;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${x}, ${y})`}
                    className="graph-node-group"
                    onMouseEnter={() => setHoveredId(node.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => handleSelectNode(node)}
                  >
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx={8}
                      fill={node.is_external ? '#fffbeb' : '#ffffff'}
                      stroke={isHover ? '#2563eb' : tMeta.color}
                      strokeWidth={isHover ? 2.4 : 1.5}
                      strokeDasharray={node.is_external ? '5,3' : undefined}
                    />
                    <text
                      x={10}
                      y={20}
                      fontSize={11}
                      fontWeight={700}
                      fill={tMeta.color}
                    >
                      [{tMeta.label}] p.{node.page}
                      {node.is_external ? ` · 《${node.book_name.slice(0, 8)}》` : ''}
                    </text>
                    <text
                      x={10}
                      y={40}
                      fontSize={12}
                      fontWeight={600}
                      fill="#1e293b"
                    >
                      {node.label.length > 16
                        ? `${node.label.slice(0, 16)}…`
                        : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
};
