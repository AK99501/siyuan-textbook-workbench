import React from 'react';
import {
  ArrowLeft,
  BookOpen,
  Crop,
  ExternalLink,
  Eye,
  EyeOff,
  FolderClock,
  Network,
  PanelLeft,
  PanelRight,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useReaderStore } from '../store/useReaderStore';
import { useStackStore } from '../store/useStackStore';
import { useCardsStore } from '../store/useCardsStore';
import {
  getAssociatedDocId,
  isEmbeddedInSiyuan,
  navigateToSiyuanBlock,
  openExternalFullscreenUrl,
} from '../utils/hostBridge';
import { SessionModal } from './SessionModal';
import { DependencyGraphModal } from './DependencyGraphModal';
import type { JumpStackNode } from '../types/workbench';

export const TopJumpBar: React.FC = () => {
  const {
    currentPdf,
    meta,
    currentPage,
    zoom,
    leftDrawerOpen,
    rightPanelOpen,
    showHotspots,
    boxSelectMode,
    setZoom,
    toggleLeftDrawer,
    toggleRightPanel,
    toggleHotspots,
    toggleBoxSelectMode,
    requestScrollTo,
    triggerFlash,
  } = useReaderStore();

  const { nodes, activeNodeId, jumpToNode, popLatestOrigin, clearStack } =
    useStackStore();
  const { cards, setActiveCard } = useCardsStore();
  const [sessionOpen, setSessionOpen] = React.useState(false);
  const [graphOpen, setGraphOpen] = React.useState(false);

  const isEmbedded = isEmbeddedInSiyuan();
  const assocDocId = getAssociatedDocId();

  const applyJumpBack = (node: JumpStackNode, forceMainScroll = false) => {
    // 若点击的是无卡片的“主视图锚点”或强制回跳原处，则主视图精确滚回原坐标并高亮引用热区
    if (!node.targetCardId || forceMainScroll) {
      requestScrollTo({
        page: node.originPage,
        exactScrollTop: node.originScrollTop,
      });
      if (node.originHighlightBBox) {
        triggerFlash(node.originPage, node.originHighlightBBox);
      }
      return;
    }

    // 若点击的是某张关联卡片节点：聚焦右侧对应卡片，同时如果当前主视图已经偏离原处，也支持一键回到触发处
    const targetCard = cards.find((c) => c.cardId === node.targetCardId);
    if (targetCard) {
      setActiveCard(targetCard.cardId);
      const el = document.getElementById(`wb-card-${targetCard.cardId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    requestScrollTo({
      page: node.originPage,
      exactScrollTop: node.originScrollTop,
    });
    if (node.originHighlightBBox) {
      triggerFlash(node.originPage, node.originHighlightBBox);
    }
  };

  const handlePopBack = () => {
    const node = popLatestOrigin();
    if (node) {
      applyJumpBack(node, true);
    }
  };

  const handleOpenExternal = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    if (currentPdf) {
      url.searchParams.set('pdf', currentPdf);
    }
    url.searchParams.set('page', String(currentPage));
    openExternalFullscreenUrl(url.toString());
  };

  return (
    <header className="top-jump-bar">
      <div className="top-bar-left">
        <button
          className={`icon-btn ${leftDrawerOpen ? 'active' : ''}`}
          onClick={toggleLeftDrawer}
          title="折叠/展开左侧目录抽屉"
        >
          <PanelLeft size={16} />
        </button>

        <div className="brand-badge" title={currentPdf || ''}>
          <BookOpen size={15} />
          <span className="book-title-short">
            {meta ? meta.title : '教材阅读工作台'}
          </span>
        </div>

        <div className="divider-v" />

        <button
          className="back-origin-btn"
          disabled={nodes.length === 0}
          onClick={handlePopBack}
          title="一键回跳到上一个阅读位置并高亮原引用处"
        >
          <ArrowLeft size={14} />
          <span>回跳原处</span>
        </button>
      </div>

      <nav className="jump-stack-track" aria-label="逻辑跳转回跳栈">
        {nodes.length === 0 ? (
          <span className="stack-placeholder">
            点击正文蓝色引用热区（如公式/定理编号）：主视图保持不动，右侧弹出高清光学切片，此处记录逻辑回跳链条
          </span>
        ) : (
          <>
            {nodes.map((node, index) => {
              const isOriginAnchor = !node.targetCardId;
              const isActive = node.nodeId === activeNodeId;
              return (
                <React.Fragment key={node.nodeId}>
                  {index > 0 && <span className="stack-arrow">›</span>}
                  <button
                    className={`stack-chip ${isOriginAnchor ? 'origin' : ''} ${
                      isActive ? 'active' : ''
                    }`}
                    onClick={() => {
                      const found = jumpToNode(node.nodeId);
                      if (found) applyJumpBack(found, isOriginAnchor);
                    }}
                    title={
                      isOriginAnchor
                        ? `点击滚回主视图原阅读位置 (第 ${node.originPage} 页)`
                        : `点击聚焦右侧卡片并回跳触发页 (来自第 ${node.originPage} 页)`
                    }
                  >
                    {isOriginAnchor ? '📍 ' : ''}
                    {node.title}
                  </button>
                </React.Fragment>
              );
            })}
            <button
              className="stack-clear-btn"
              onClick={clearStack}
              title="清空当前回跳轨迹"
            >
              <RotateCcw size={13} />
            </button>
          </>
        )}
      </nav>

      <div className="top-bar-right">
        <button
          className={`back-origin-btn ${boxSelectMode ? 'box-mode-on' : ''}`}
          onClick={toggleBoxSelectMode}
          title="手动框选建卡（无 hyperref / 扫描版 PDF 专用；也可直接按住 Alt + 鼠标左键拖拽）"
        >
          <Crop size={14} />
          <span>{boxSelectMode ? '退出框选' : '框选建卡'}</span>
        </button>

        <button
          className="back-origin-btn"
          onClick={() => setGraphOpen(true)}
          title="打开公式/定理依赖有向图谱视图（含跨书依赖边）"
        >
          <Network size={14} />
          <span>依赖图谱</span>
        </button>

        <button
          className="back-origin-btn"
          onClick={() => setSessionOpen(true)}
          title="保存或恢复当前非线性阅读会话现场"
        >
          <FolderClock size={14} />
          <span>会话</span>
        </button>

        <button
          className={`icon-btn ${showHotspots ? 'active' : ''}`}
          onClick={toggleHotspots}
          title={showHotspots ? '隐藏引用热区高亮边框' : '显示引用热区高亮边框'}
        >
          {showHotspots ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>

        <div className="zoom-controls">
          <button
            className="icon-btn"
            onClick={() => setZoom(zoom - 0.15)}
            title="缩小主视图"
          >
            <ZoomOut size={15} />
          </button>
          <span className="zoom-label" onClick={() => setZoom(1.2)} title="点击重置缩放">
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="icon-btn"
            onClick={() => setZoom(zoom + 0.15)}
            title="放大主视图"
          >
            <ZoomIn size={15} />
          </button>
        </div>

        {assocDocId && (
          <button
            className="back-origin-btn"
            onClick={() => navigateToSiyuanBlock(assocDocId)}
            title={`跳转回打开本教材的关联思源文档 (${assocDocId})`}
          >
            <span>关联文档</span>
          </button>
        )}

        <button
          className={isEmbedded ? 'back-origin-btn' : 'icon-btn'}
          onClick={handleOpenExternal}
          title="在外部系统浏览器全屏打开当前阅读页（方便多栏宽屏阅读）"
        >
          <ExternalLink size={14} />
          {isEmbedded && <span>外部浏览器全屏</span>}
        </button>

        <button
          className={`icon-btn ${rightPanelOpen ? 'active' : ''}`}
          onClick={toggleRightPanel}
          title="折叠/展开右侧多上下文工作台"
        >
          <PanelRight size={16} />
        </button>
      </div>

      {sessionOpen && <SessionModal onClose={() => setSessionOpen(false)} />}
      {graphOpen && <DependencyGraphModal onClose={() => setGraphOpen(false)} />}
    </header>
  );
};
