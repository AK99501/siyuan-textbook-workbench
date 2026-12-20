import React, { useEffect, useState } from 'react';
import { Clock, FolderInput, Save, Trash2, X } from 'lucide-react';
import {
  apiDeleteSession,
  apiListSessions,
  apiSaveSession,
} from '../api/client';
import { useReaderStore } from '../store/useReaderStore';
import { useCardsStore } from '../store/useCardsStore';
import { useStackStore } from '../store/useStackStore';
import type { ReadingSessionItem } from '../types/workbench';

interface SessionModalProps {
  onClose: () => void;
}

export const SessionModal: React.FC<SessionModalProps> = ({ onClose }) => {
  const {
    currentPdf,
    meta,
    currentPage,
    currentScrollTop,
    zoom,
    loadBook,
    setZoom,
    requestScrollTo,
  } = useReaderStore();
  const { cards, restoreCardsSnapshot } = useCardsStore();
  const { nodes, restoreStackSnapshot } = useStackStore();

  const defaultName = `${meta?.title || '阅读现场'} · 第${currentPage}页 (${
    cards.length
  }张卡)`;
  const [sessionName, setSessionName] = useState(defaultName);
  const [showAllBooks, setShowAllBooks] = useState(false);
  const [sessions, setSessions] = useState<ReadingSessionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchList = async () => {
    setLoading(true);
    try {
      const list = await apiListSessions(
        showAllBooks ? undefined : currentPdf || undefined
      );
      setSessions(list);
    } catch {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchList();
  }, [showAllBooks, currentPdf]);

  const handleSaveCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPdf || saving) return;
    setSaving(true);
    try {
      await apiSaveSession({
        name: sessionName.trim() || defaultName,
        pdf: currentPdf,
        main_page: currentPage,
        scroll_top: currentScrollTop,
        zoom,
        jump_stack: nodes,
        cards,
      });
      await fetchList();
    } catch (err) {
      alert(err instanceof Error ? err.message : '保存阅读会话失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (sess: ReadingSessionItem) => {
    onClose();
    if (sess.pdf !== currentPdf) {
      await loadBook(sess.pdf);
    }
    setZoom(sess.zoom || 1.2);
    restoreCardsSnapshot(sess.cards || []);
    restoreStackSnapshot(sess.jump_stack || []);

    window.setTimeout(() => {
      if (sess.scroll_top > 0) {
        requestScrollTo({
          page: sess.main_page,
          exactScrollTop: sess.scroll_top,
        });
      } else {
        requestScrollTo({ page: sess.main_page, destY: 0 });
      }
    }, 180);
  };

  const handleDelete = async (sessionId: string) => {
    try {
      await apiDeleteSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.session_id !== sessionId));
    } catch (err) {
      alert(err instanceof Error ? err.message : '删除会话快照失败');
    }
  };

  return (
    <div className="slice-lightbox-backdrop" onClick={onClose}>
      <div
        className="session-modal-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lightbox-header">
          <strong>阅读会话快照（保存与恢复多上下文推导现场）</strong>
          <button className="card-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form className="session-save-form" onSubmit={handleSaveCurrent}>
          <input
            type="text"
            value={sessionName}
            onChange={(e) => setSessionName(e.target.value)}
            placeholder="输入当前推导会话名称..."
          />
          <button type="submit" disabled={!currentPdf || saving}>
            <Save size={14} />
            <span>{saving ? '保存中...' : '保存当前现场'}</span>
          </button>
        </form>

        <div className="session-filter-row">
          <span>已存会话 ({sessions.length})</span>
          <label className="session-filter-toggle">
            <input
              type="checkbox"
              checked={showAllBooks}
              onChange={(e) => setShowAllBooks(e.target.checked)}
            />
            <span>显示全部教材的会话</span>
          </label>
        </div>

        <div className="session-list-box">
          {loading ? (
            <div className="empty-hint">正在读取会话快照...</div>
          ) : sessions.length === 0 ? (
            <div className="empty-hint">
              暂无保存的阅读会话。点击上方「保存当前现场」可一键冻结当前主视图位置、回跳栈与右侧全部并置卡片。
            </div>
          ) : (
            sessions.map((sess) => {
              const timeStr = new Date(sess.saved_at * 1000).toLocaleString();
              return (
                <div key={sess.session_id} className="session-item-card">
                  <div className="session-item-info">
                    <div className="session-item-title">{sess.name}</div>
                    <div className="session-item-meta">
                      <span>{sess.pdf.split('/').pop()}</span>
                      <span>· 第 {sess.main_page} 页</span>
                      <span>· {sess.cards.length} 张工作台卡片</span>
                      <span>· {sess.jump_stack.length} 步回跳栈</span>
                    </div>
                    <div className="session-item-time">
                      <Clock size={11} />
                      <span>{timeStr}</span>
                    </div>
                  </div>

                  <div className="session-item-actions">
                    <button
                      type="button"
                      className="session-restore-btn"
                      onClick={() => void handleRestore(sess)}
                    >
                      <FolderInput size={13} />
                      <span>恢复现场</span>
                    </button>
                    <button
                      type="button"
                      className="card-icon-btn danger"
                      onClick={() => void handleDelete(sess.session_id)}
                      title="删除此会话快照（不影响已转正的思源笔记块）"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
