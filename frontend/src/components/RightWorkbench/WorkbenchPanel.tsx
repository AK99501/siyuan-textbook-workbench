import React from 'react';
import { Layers, Trash2 } from 'lucide-react';
import { useCardsStore } from '../../store/useCardsStore';
import { useReaderStore } from '../../store/useReaderStore';
import { ContextCard } from './ContextCard';

export const WorkbenchPanel: React.FC = () => {
  const { rightPanelOpen } = useReaderStore();
  const { cards, activeCardId, clearUnpinned } = useCardsStore();

  if (!rightPanelOpen) return null;

  const pinnedCount = cards.filter((c) => c.pinned).length;
  const unpinnedCount = cards.length - pinnedCount;

  return (
    <aside className="right-workbench">
      <div className="workbench-header">
        <div className="workbench-title">
          <Layers size={15} />
          <span>多上下文工作台</span>
          <span className="card-count-pill">{cards.length}</span>
        </div>
        {unpinnedCount > 0 && (
          <button
            className="clear-unpinned-btn"
            onClick={clearUnpinned}
            title="关闭所有未固定的临时切片卡片"
          >
            <Trash2 size={13} />
            <span>清理临时卡 ({unpinnedCount})</span>
          </button>
        )}
      </div>

      <div className="workbench-cards-scroll">
        {cards.length === 0 ? (
          <div className="workbench-empty-guide">
            <h4>保持主视图不动 · 并置对照前置公式</h4>
            <ol>
              <li>
                点击中间正文里的<strong>蓝色虚线引用热区</strong>（如公式编号、定理引用）；
              </li>
              <li>
                主阅读区<strong>不会翻页跳走</strong>，目标公式/定义将以{' '}
                <strong>300 DPI 高清光学切片</strong>在此弹出；
              </li>
              <li>
                若切片内还引用了更上游的定义，可<strong>直接在切片图像上继续点击</strong>链式展开；
              </li>
              <li>
                支持多卡并置、图钉固定、上下排序、`▲/▼` 切片边界微调，以及通过<strong>顶部回跳栈</strong>一键回到原处。
              </li>
            </ol>
          </div>
        ) : (
          cards.map((card, idx) => (
            <ContextCard
              key={card.cardId}
              card={card}
              index={idx}
              total={cards.length}
              isActive={card.cardId === activeCardId}
            />
          ))
        )}
      </div>
    </aside>
  );
};
