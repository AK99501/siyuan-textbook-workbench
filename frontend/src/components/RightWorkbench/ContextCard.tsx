import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Compass,
  Maximize2,
  Pin,
  X,
} from 'lucide-react';
import { getPdfSliceUrl } from '../../api/client';
import { useCardsStore } from '../../store/useCardsStore';
import { useReaderStore } from '../../store/useReaderStore';
import { useStackStore } from '../../store/useStackStore';
import type { ContextCardItem, InternalLinkItem } from '../../types/workbench';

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
  } = useCardsStore();
  const {
    linksByPage,
    currentPage,
    currentScrollTop,
    requestScrollTo,
  } = useReaderStore();
  const { pushJump } = useStackStore();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [imgLoading, setImgLoading] = useState(true);

  const sliceUrl = useMemo(
    () => getPdfSliceUrl(card.pdf, card.targetPage, card.bbox, 300),
    [card.pdf, card.targetPage, card.bbox]
  );

  // 计算落在该光学切片区域内的二级 hyperref 热区（支持在右侧卡片内直接点击依赖的定义/前置公式链式展开！）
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

  const handleLocateInMainView = () => {
    // 主视图跳转前先将当前阅读位置记入回跳栈，确保随时一键回原处
    pushJump({
      originTitle: `阅读点 p.${currentPage}`,
      targetTitle: `主视图定位: ${card.label} (p.${card.targetPage})`,
      originPage: currentPage,
      originScrollTop: currentScrollTop,
      targetCardId: card.cardId,
      targetPage: card.targetPage,
      chainedFromCard: false,
    });
    requestScrollTo({
      page: card.targetPage,
      destY: card.bbox[1],
    });
  };

  return (
    <article
      id={`wb-card-${card.cardId}`}
      className={`wb-card ${isActive ? 'active' : ''} ${
        card.pinned ? 'pinned' : ''
      }`}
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
            title={card.pinned ? '取消固定' : '固定卡片（清空临时卡时保留）'}
          >
            <Pin size={13} />
          </button>
          <span className="wb-card-label" title={card.label}>
            {card.label}
          </span>
          <span className="wb-card-page-tag">p.{card.targetPage}</span>
        </div>

        <div className="wb-card-actions">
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
            title="关闭此卡片"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {!card.collapsed && (
        <div className="wb-card-body">
          <div className="optical-slice-wrapper">
            {imgLoading && <div className="slice-skeleton">正在渲染 300 DPI 高清切片...</div>}
            <div className="slice-image-stage">
              <img
                src={sliceUrl}
                alt={`${card.label} (p.${card.targetPage})`}
                className="optical-slice-img"
                onLoad={() => setImgLoading(false)}
                onDoubleClick={() => setLightboxOpen(true)}
              />
              {nestedHotspots.map(({ link, relLeft, relTop, relWidth, relHeight }) => (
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
              ))}
            </div>

            <div className="slice-crop-toolbar">
              <div className="crop-group">
                <span className="crop-hint">上界:</span>
                <button
                  type="button"
                  onClick={() => {
                    setImgLoading(true);
                    adjustSliceBBox(card.cardId, 'top', -0.04);
                  }}
                  title="向上扩展切片上边界"
                >
                  ▲ 扩展
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImgLoading(true);
                    adjustSliceBBox(card.cardId, 'top', 0.03);
                  }}
                  title="向下收紧切片上边界"
                >
                  ▼ 收紧
                </button>
              </div>

              <div className="crop-group">
                <span className="crop-hint">下界:</span>
                <button
                  type="button"
                  onClick={() => {
                    setImgLoading(true);
                    adjustSliceBBox(card.cardId, 'bottom', 0.05);
                  }}
                  title="向下扩展切片下边界（查看完整多行公式或证明）"
                >
                  ▼ 扩展
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImgLoading(true);
                    adjustSliceBBox(card.cardId, 'bottom', -0.035);
                  }}
                  title="向上收紧切片下边界"
                >
                  ▲ 收紧
                </button>
              </div>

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

          <div className="wb-card-footer-meta">
            {card.sourcePage ? (
              <span>触发自第 {card.sourcePage} 页</span>
            ) : (
              <span>来自索引面板</span>
            )}
            {nestedHotspots.length > 0 && (
              <span className="nested-badge">
                含 {nestedHotspots.length} 个可点击前置引用
              </span>
            )}
            <span className="phase2-slot-tag" title="Phase 2 接入思源转正块与 KaTeX 双向快记">
              思源笔记槽位 (Phase 2 启用)
            </span>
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
