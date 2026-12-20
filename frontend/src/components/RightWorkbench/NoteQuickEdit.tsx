import React, { useEffect, useMemo, useState } from 'react';
import { Check, Edit3, Eye, Save } from 'lucide-react';
import { renderMathMarkdownHtml } from '../../utils/mathMarkdown';
import type { ContextCardItem } from '../../types/workbench';

interface NoteQuickEditProps {
  card: ContextCardItem;
  injectedDraft?: { text: string; nonce: number } | null;
  onSaveNote: (noteMd: string) => Promise<void>;
}

export const NoteQuickEdit: React.FC<NoteQuickEditProps> = ({
  card,
  injectedDraft,
  onSaveNote,
}) => {
  const [draft, setDraft] = useState(card.noteMd || '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    setDraft(card.noteMd || '');
  }, [card.noteMd, card.blockId]);

  useEffect(() => {
    if (!injectedDraft || !injectedDraft.text) return;
    setDraft((prev) =>
      prev.trim() ? `${prev.trim()}\n\n${injectedDraft.text}` : injectedDraft.text
    );
    setEditing(true);
  }, [injectedDraft]);

  const isDirty = draft.trim() !== (card.noteMd || '').trim();

  const previewHtml = useMemo(() => renderMathMarkdownHtml(draft), [draft]);

  const handleCommitSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveNote(draft);
      setJustSaved(true);
      if (draft.trim()) {
        setEditing(false);
      }
      window.setTimeout(() => setJustSaved(false), 2000);
    } catch (err) {
      alert(err instanceof Error ? err.message : '保存笔记至思源失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="note-quick-section">
      <div className="note-bar-header">
        <span className="note-bar-title">
          思源个人笔记{' '}
          <small className="note-syntax-hint">(支持 Markdown &amp; $KaTeX$)</small>
        </span>

        <div className="note-bar-actions">
          {justSaved && (
            <span className="note-saved-pill">
              <Check size={11} /> 已同步思源
            </span>
          )}
          {card.noteMd && !isDirty && (
            <button
              type="button"
              className="note-mode-btn"
              onClick={() => setEditing((v) => !v)}
              title={editing ? '收起编辑框仅看渲染结果' : '展开编辑 Markdown/KaTeX'}
            >
              {editing ? <Eye size={12} /> : <Edit3 size={12} />}
              <span>{editing ? '预览' : '编辑'}</span>
            </button>
          )}
          {(editing || isDirty || !card.noteMd) && (
            <button
              type="button"
              className="note-save-btn"
              disabled={saving || (!isDirty && Boolean(card.blockId))}
              onClick={() => void handleCommitSave()}
              title="保存笔记并同步至思源原生块 (快捷键 Ctrl+Enter / Ctrl+S)"
            >
              <Save size={12} />
              <span>
                {saving
                  ? '同步中...'
                  : card.blockId
                  ? '保存笔记'
                  : '转正并存笔记'}
              </span>
            </button>
          )}
        </div>
      </div>

      {(editing || !card.noteMd || isDirty) && (
        <textarea
          className="note-textarea"
          rows={3}
          placeholder="记录推导要点或疑问（支持行内 $E=n\hbar\omega$ 与块级 $$...$$ 公式，Ctrl+Enter 同步至思源）..."
          value={draft}
          onFocus={() => setEditing(true)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key === 's' || e.key === 'S')) {
              e.preventDefault();
              void handleCommitSave();
            }
          }}
        />
      )}

      {previewHtml ? (
        <div
          className="note-katex-preview"
          onDoubleClick={() => setEditing(true)}
          title={editing ? '实时 KaTeX 渲染预览' : '双击可重新编辑笔记'}
          dangerouslySetInnerHTML={{ __html: previewHtml }}
        />
      ) : null}
    </section>
  );
};
