import React, { useMemo, useState } from 'react';
import { GitBranch, Plus, X } from 'lucide-react';
import { useCardsStore } from '../../store/useCardsStore';
import { useObjectsStore } from '../../store/useObjectsStore';
import { useReaderStore } from '../../store/useReaderStore';
import { useStackStore } from '../../store/useStackStore';
import { TB_OBJECT_TYPE_META, type ContextCardItem } from '../../types/workbench';

interface DependencyBarProps {
  card: ContextCardItem;
  onEnsureCardPromoted: (targetCard: ContextCardItem) => Promise<string>;
}

export const DependencyBar: React.FC<DependencyBarProps> = ({
  card,
  onEnsureCardPromoted,
}) => {
  const { cards, openPromotedObjectCard, bindPromotedToCard } = useCardsStore();
  const { objects, objectsById, patchPromotedObject } = useObjectsStore();
  const { currentPage, currentScrollTop } = useReaderStore();
  const { pushJump } = useStackStore();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // 当前工作台中打开的其他卡片（可一键关联，即使对方尚未转正也会自动链式转正！）
  const otherOpenCards = useMemo(
    () =>
      cards.filter(
        (c) =>
          c.cardId !== card.cardId &&
          (!c.blockId || !card.deps.includes(c.blockId))
      ),
    [cards, card.cardId, card.deps]
  );

  // 本书已转正但尚未关联到本卡的其他思源对象
  const otherPromotedObjects = useMemo(() => {
    const openBlockIds = new Set(
      otherOpenCards.map((c) => c.blockId).filter(Boolean)
    );
    return objects.filter(
      (o) =>
        o.block_id !== card.blockId &&
        !card.deps.includes(o.block_id) &&
        !openBlockIds.has(o.block_id)
    );
  }, [objects, otherOpenCards, card.blockId, card.deps]);

  const handleOpenDepCard = (depBlockId: string) => {
    const depObj = objectsById[depBlockId];
    if (!depObj) return;
    const opened = openPromotedObjectCard(depObj);
    pushJump({
      originTitle: `阅读点 p.${currentPage}`,
      targetTitle: `${depObj.label} · p.${depObj.page}`,
      originPage: currentPage,
      originScrollTop: currentScrollTop,
      targetCardId: opened.cardId,
      targetPage: depObj.page,
      chainedFromCard: true,
    });
    const el = document.getElementById(`wb-card-${opened.cardId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleAddDepByBlockId = async (depBlockId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const selfBlockId = await onEnsureCardPromoted(card);
      if (selfBlockId === depBlockId) return;
      const nextDeps = Array.from(new Set([...card.deps, depBlockId]));
      const updated = await patchPromotedObject(selfBlockId, {
        deps: nextDeps,
      });
      bindPromotedToCard(card.cardId, updated);
      setPickerOpen(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : '添加前置依赖失败');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDepFromOpenCard = async (targetCard: ContextCardItem) => {
    if (busy) return;
    setBusy(true);
    try {
      // 若前置卡片尚未转正，先自动将其转正写入思源，再建立依赖边
      const depBlockId = await onEnsureCardPromoted(targetCard);
      const selfBlockId = await onEnsureCardPromoted(card);
      if (selfBlockId === depBlockId) return;
      const nextDeps = Array.from(new Set([...card.deps, depBlockId]));
      const updated = await patchPromotedObject(selfBlockId, {
        deps: nextDeps,
      });
      bindPromotedToCard(card.cardId, updated);
      setPickerOpen(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : '关联工作台卡片依赖失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDep = async (depBlockId: string) => {
    if (!card.blockId || busy) return;
    setBusy(true);
    try {
      const nextDeps = card.deps.filter((d) => d !== depBlockId);
      const updated = await patchPromotedObject(card.blockId, {
        deps: nextDeps,
      });
      bindPromotedToCard(card.cardId, updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : '移除前置依赖失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="dep-bar-section">
      <div className="dep-bar-header">
        <span className="dep-bar-title">
          <GitBranch size={12} />
          <span>前置依赖 ({card.deps.length})</span>
        </span>
        <button
          type="button"
          className="dep-add-btn"
          disabled={busy}
          onClick={() => setPickerOpen((v) => !v)}
          title="手动关联前置定义/公式卡片（自动写入思源 custom-tb-deps 与双向引用）"
        >
          <Plus size={12} />
          <span>关联前置</span>
        </button>
      </div>

      {card.deps.length > 0 && (
        <div className="dep-chips-wrap">
          {card.deps.map((depId) => {
            const depObj = objectsById[depId];
            const typeMeta = depObj
              ? TB_OBJECT_TYPE_META[depObj.type]
              : TB_OBJECT_TYPE_META.formula;
            return (
              <span key={depId} className="dep-chip">
                <button
                  type="button"
                  className="dep-chip-main"
                  onClick={() => handleOpenDepCard(depId)}
                  title={
                    depObj
                      ? `点击在工作台展开前置卡片: ${depObj.label} (第 ${depObj.page} 页)`
                      : `思源块 ID: ${depId}`
                  }
                >
                  <span
                    className="dep-dot"
                    style={{ background: typeMeta.color }}
                  />
                  <span>
                    {depObj ? `${depObj.label} · p.${depObj.page}` : depId.slice(0, 12)}
                  </span>
                </button>
                <button
                  type="button"
                  className="dep-chip-remove"
                  onClick={() => void handleRemoveDep(depId)}
                  title="解除该前置依赖"
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {pickerOpen && (
        <div className="dep-picker-dropdown">
          {otherOpenCards.length === 0 && otherPromotedObjects.length === 0 ? (
            <div className="dep-picker-empty">
              暂无可关联的其他卡片。请先在正文点击打开另一张定义/公式切片卡片，即可在此一键建立依赖。
            </div>
          ) : (
            <>
              {otherOpenCards.length > 0 && (
                <div className="dep-picker-group">
                  <div className="dep-group-title">当前工作台并置卡片</div>
                  {otherOpenCards.map((oc) => (
                    <button
                      key={oc.cardId}
                      type="button"
                      className="dep-picker-option"
                      disabled={busy}
                      onClick={() => void handleAddDepFromOpenCard(oc)}
                    >
                      <span>
                        [{TB_OBJECT_TYPE_META[oc.objType].label}] {oc.label}
                      </span>
                      <span className="dep-opt-meta">
                        p.{oc.targetPage} {oc.blockId ? '· 已转正' : '· 自动转正'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {otherPromotedObjects.length > 0 && (
                <div className="dep-picker-group">
                  <div className="dep-group-title">本书已转正思源对象</div>
                  {otherPromotedObjects.map((po) => (
                    <button
                      key={po.block_id}
                      type="button"
                      className="dep-picker-option"
                      disabled={busy}
                      onClick={() => void handleAddDepByBlockId(po.block_id)}
                    >
                      <span>
                        [{TB_OBJECT_TYPE_META[po.type].label}] {po.label}
                      </span>
                      <span className="dep-opt-meta">p.{po.page}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
