import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  FileText,
  Hash,
  ListTree,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useReaderStore } from '../store/useReaderStore';
import { useCardsStore } from '../store/useCardsStore';
import { useObjectsStore } from '../store/useObjectsStore';
import { useStackStore } from '../store/useStackStore';
import {
  TB_OBJECT_TYPE_META,
  type TbObjectType,
  type TocNode,
} from '../types/workbench';
import {
  isEmbeddedInSiyuan,
  navigateToSiyuanBlock,
} from '../utils/hostBridge';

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
  const {
    resetForBook,
    openOrFocusCard,
    openPromotedObjectCard,
    syncAllCardsWithObjects,
  } = useCardsStore();
  const {
    siyuanStatus,
    selectedNotebookId,
    indexDocId,
    indexDocHpath,
    objects,
    objectsWarning,
    setSelectedNotebookId,
    refreshSiyuanStatus,
    loadObjectsForPdf,
  } = useObjectsStore();
  const { clearStack } = useStackStore();

  const [activeTab, setActiveTab] = useState<'toc' | 'objects' | 'refs'>('toc');
  const [pageInput, setPageInput] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [objTypeFilter, setObjTypeFilter] = useState<'all' | TbObjectType>('all');

  const allUniqueTargets = useMemo(() => {
    const map = new Map<
      string,
      {
        label: string;
        targetPage: number;
        bbox: [number, number, number, number];
        preview: string;
        count: number;
      }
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

  const filteredPromoted = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return objects.filter((o) => {
      if (objTypeFilter !== 'all' && o.type !== objTypeFilter) return false;
      if (!q) return true;
      return (
        o.label.toLowerCase().includes(q) ||
        o.note_md.toLowerCase().includes(q) ||
        String(o.page) === q
      );
    });
  }, [objects, objTypeFilter, filterQuery]);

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

  const handleRefreshSiyuan = async () => {
    await refreshSiyuanStatus();
    if (currentPdf) {
      const latest = await loadObjectsForPdf(currentPdf);
      syncAllCardsWithObjects(latest);
    }
  };

  const openNotebooks = (siyuanStatus?.notebooks || []).filter((n) => !n.closed);
  const syConnected = Boolean(siyuanStatus?.connected && siyuanStatus?.auth_ok);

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
              [{item.source === 'assets' ? '思源' : '样本'}] {item.name} (
              {item.size_mb}MB)
            </option>
          ))}
        </select>

        {/* Phase 2: 思源连接状态与目标索引笔记本选择 */}
        <div className="siyuan-status-strip">
          <div className="sy-status-left">
            <span className={`sy-dot ${syConnected ? 'ok' : 'off'}`} />
            <Database size={12} />
            <span className="sy-status-text">
              {syConnected
                ? `思源 v${siyuanStatus?.version}`
                : siyuanStatus?.error || '思源未连接'}
            </span>
          </div>
          <div className="sy-status-right">
            {syConnected && openNotebooks.length > 0 && (
              <select
                className="sy-nb-select"
                value={selectedNotebookId || ''}
                onChange={(e) => setSelectedNotebookId(e.target.value)}
                title="选择保存教材结构索引文档的思源笔记本"
              >
                {openNotebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="sy-refresh-btn"
              onClick={() => void handleRefreshSiyuan()}
              title="从思源重新同步最新笔记与转正块"
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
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
          <ListTree size={13} />
          <span>目录</span>
        </button>
        <button
          className={`drawer-tab ${activeTab === 'objects' ? 'active' : ''}`}
          onClick={() => setActiveTab('objects')}
        >
          <BookmarkCheck size={13} />
          <span>思源对象 ({objects.length})</span>
        </button>
        <button
          className={`drawer-tab ${activeTab === 'refs' ? 'active' : ''}`}
          onClick={() => setActiveTab('refs')}
        >
          <Hash size={13} />
          <span>热区 ({allUniqueTargets.length})</span>
        </button>
      </div>

      <div className="drawer-body">
        {activeTab === 'toc' &&
          (meta && meta.toc.length > 0 ? (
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
              该 PDF 未内嵌书签目录，可使用上方页码跳转或切换至「思源对象 / 热区」。
            </div>
          ))}

        {activeTab === 'objects' && (
          <div className="refs-index-pane">
            {indexDocId && (
              <div className="index-doc-banner">
                <span title={indexDocHpath || ''}>
                  索引文档：{indexDocHpath || '已创建'}
                </span>
                <a
                  href={`siyuan://blocks/${indexDocId}`}
                  onClick={(e) => {
                    if (isEmbeddedInSiyuan()) {
                      e.preventDefault();
                      navigateToSiyuanBlock(indexDocId);
                    }
                  }}
                  title="在思源中打开本书的结构索引总文档"
                >
                  打开 <ExternalLink size={11} />
                </a>
              </div>
            )}

            {objectsWarning && (
              <div className="query-limit-banner" role="status">
                {objectsWarning}
              </div>
            )}

            <div className="type-filter-pills">
              {(['all', 'formula', 'definition', 'theorem', 'figure', 'excerpt'] as const).map(
                (t) => (
                  <button
                    key={t}
                    type="button"
                    className={`type-pill ${objTypeFilter === t ? 'active' : ''}`}
                    onClick={() => setObjTypeFilter(t)}
                  >
                    {t === 'all' ? '全部' : TB_OBJECT_TYPE_META[t].label}
                  </button>
                )
              )}
            </div>

            <div className="search-input-box">
              <Search size={13} />
              <input
                type="text"
                placeholder="检索已转正标题或思源笔记内容..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
            </div>

            <div className="refs-list">
              {filteredPromoted.length === 0 ? (
                <div className="empty-hint">
                  本书暂无已转正思源对象。
                  <br />
                  在右侧切片卡片点击「转正思源」或直接写笔记保存后，将在此集中管理并自动回显。
                </div>
              ) : (
                filteredPromoted.map((obj) => {
                  const tMeta = TB_OBJECT_TYPE_META[obj.type];
                  return (
                    <div
                      key={obj.block_id}
                      className="ref-index-item promoted-item"
                      onClick={() => openPromotedObjectCard(obj)}
                      title="点击推送至右侧工作台查看切片与思源笔记"
                    >
                      <div className="ref-index-top">
                        <span
                          className="ref-label"
                          style={{ color: tMeta.color }}
                        >
                          [{tMeta.label}] {obj.label}
                        </span>
                        <span className="ref-meta">
                          p.{obj.page}
                          {obj.deps.length > 0 ? ` · 依赖 ${obj.deps.length}` : ''}
                        </span>
                      </div>
                      {obj.note_md && (
                        <div className="ref-preview">{obj.note_md}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {activeTab === 'refs' && (
          <div className="refs-index-pane">
            <div className="search-input-box">
              <Search size={13} />
              <input
                type="text"
                placeholder="检索自动提取的公式/定理热区..."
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
                    title="点击直接推送至右侧工作台（未转正前不写思源）"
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
