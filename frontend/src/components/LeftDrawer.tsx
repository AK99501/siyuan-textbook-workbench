import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Hash, ListTree, Search } from 'lucide-react';
import { useReaderStore } from '../store/useReaderStore';
import { useCardsStore } from '../store/useCardsStore';
import { useStackStore } from '../store/useStackStore';
import type { TocNode } from '../types/workbench';

const TocTreeItem: React.FC<{
  node: TocNode;
  currentPage: number;
  onJump: (page: number, destY: number) => void;
}> = ({ node, currentPage, onJump }) => {
  const [expanded, setExpanded] = useState(node.level <= 1);
  const hasChildren = node.children && node.children.length > 0;
  const isNearCurrent = currentPage === node.page;

  return (
    <div className="toc-node">
      <div
        className={`toc-row ${isNearCurrent ? 'active' : ''}`}
        style={{ paddingLeft: `${(node.level - 1) * 14 + 8}px` }}
      >
        {hasChildren ? (
          <button
            className="toc-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : (
          <span className="toc-spacer" />
        )}
        <button
          className="toc-title-btn"
          onClick={() => onJump(node.page, node.dest_y)}
          title={`${node.title} (第 ${node.page} 页)`}
        >
          <span className="toc-title-text">{node.title}</span>
          <span className="toc-page-num">{node.page}</span>
        </button>
      </div>
      {hasChildren && expanded && (
        <div className="toc-children">
          {node.children.map((child, idx) => (
            <TocTreeItem
              key={`${child.page}-${child.title}-${idx}`}
              node={child}
              currentPage={currentPage}
              onJump={onJump}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const LeftDrawer: React.FC = () => {
  const {
    pdfList,
    currentPdf,
    meta,
    linksByPage,
    currentPage,
    leftDrawerOpen,
    loadBook,
    requestScrollTo,
  } = useReaderStore();
  const { resetForBook, openOrFocusCard } = useCardsStore();
  const { clearStack } = useStackStore();

  const [activeTab, setActiveTab] = useState<'toc' | 'refs'>('toc');
  const [pageInput, setPageInput] = useState('');
  const [filterQuery, setFilterQuery] = useState('');

  const allUniqueTargets = useMemo(() => {
    const map = new Map<
      string,
      { label: string; targetPage: number; bbox: [number, number, number, number]; preview: string; count: number }
    >();
    Object.values(linksByPage).forEach((pageLinks) => {
      for (const link of pageLinks) {
        const key = `${link.target_page}:${link.target_bbox[1].toFixed(2)}`;
        const existing = map.get(key);
        if (existing) {
          existing.count += 1;
          if (
            existing.label.startsWith('引用') &&
            !link.hint_label.startsWith('引用')
          ) {
            existing.label = link.hint_label;
          }
        } else {
          map.set(key, {
            label: link.hint_label,
            targetPage: link.target_page,
            bbox: link.target_bbox,
            preview: link.target_preview,
            count: 1,
          });
        }
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => a.targetPage - b.targetPage || a.bbox[1] - b.bbox[1]
    );
  }, [linksByPage]);

  const filteredTargets = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return allUniqueTargets.slice(0, 120);
    return allUniqueTargets
      .filter(
        (x) =>
          x.label.toLowerCase().includes(q) ||
          x.preview.toLowerCase().includes(q) ||
          String(x.targetPage) === q
      )
      .slice(0, 120);
  }, [allUniqueTargets, filterQuery]);

  if (!leftDrawerOpen) return null;

  const handleBookSwitch = (nextPdf: string) => {
    if (nextPdf && nextPdf !== currentPdf) {
      resetForBook();
      clearStack();
      void loadBook(nextPdf);
    }
  };

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!meta) return;
    const p = parseInt(pageInput, 10);
    if (!Number.isNaN(p) && p >= 1 && p <= meta.page_count) {
      requestScrollTo({ page: p, destY: 0 });
      setPageInput('');
    }
  };

  return (
    <aside className="left-drawer">
      <div className="drawer-section book-picker-box">
        <label className="section-caption">
          <FileText size={13} />
          <span>当前教材 ({pdfList.length} 本可用)</span>
        </label>
        <select
          className="book-select"
          value={currentPdf || ''}
          onChange={(e) => handleBookSwitch(e.target.value)}
        >
          {pdfList.map((item) => (
            <option key={item.pdf} value={item.pdf}>
              [{item.source === 'assets' ? '思源' : '样本'}] {item.name} ({item.size_mb}MB)
            </option>
          ))}
        </select>
      </div>

      <form className="page-jump-bar" onSubmit={handlePageSubmit}>
        <span className="page-status">
          第 <strong>{currentPage}</strong> / {meta?.page_count ?? '-'} 页
        </span>
        <div className="page-jump-input-group">
          <input
            type="number"
            min={1}
            max={meta?.page_count ?? 1}
            placeholder="跳页..."
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
          />
          <button type="submit">Go</button>
        </div>
      </form>

      <div className="drawer-tabs">
        <button
          className={`drawer-tab ${activeTab === 'toc' ? 'active' : ''}`}
          onClick={() => setActiveTab('toc')}
        >
          <ListTree size={14} />
          <span>目录 ({meta?.toc.length ?? 0})</span>
        </button>
        <button
          className={`drawer-tab ${activeTab === 'refs' ? 'active' : ''}`}
          onClick={() => setActiveTab('refs')}
        >
          <Hash size={14} />
          <span>锚点索引 ({allUniqueTargets.length})</span>
        </button>
      </div>

      <div className="drawer-body">
        {activeTab === 'toc' ? (
          meta && meta.toc.length > 0 ? (
            <div className="toc-tree">
              {meta.toc.map((node, idx) => (
                <TocTreeItem
                  key={`${node.page}-${node.title}-${idx}`}
                  node={node}
                  currentPage={currentPage}
                  onJump={(page, destY) => requestScrollTo({ page, destY })}
                />
              ))}
            </div>
          ) : (
            <div className="empty-hint">
              该 PDF 未内嵌书签目录，可使用上方页码跳转或切换至「锚点索引」。
            </div>
          )
        ) : (
          <div className="refs-index-pane">
            <div className="search-input-box">
              <Search size={13} />
              <input
                type="text"
                placeholder="检索公式/定理编号或关键词..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
            </div>
            <div className="refs-list">
              {filteredTargets.length === 0 ? (
                <div className="empty-hint">未找到匹配的内部锚点对象</div>
              ) : (
                filteredTargets.map((item, idx) => (
                  <div
                    key={`${item.targetPage}-${idx}`}
                    className="ref-index-item"
                    onClick={() => {
                      if (!currentPdf) return;
                      openOrFocusCard({
                        pdf: currentPdf,
                        label: item.label,
                        targetPage: item.targetPage,
                        bbox: item.bbox,
                        previewText: item.preview,
                      });
                    }}
                    title="点击直接推送至右侧工作台（主视图不动）"
                  >
                    <div className="ref-index-top">
                      <span className="ref-label">{item.label}</span>
                      <span className="ref-meta">
                        p.{item.targetPage} · 被引 {item.count} 次
                      </span>
                    </div>
                    {item.preview && (
                      <div className="ref-preview">{item.preview}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
