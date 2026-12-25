import React, { useEffect, useMemo, useState } from 'react';
import { BookMarked, GitBranch, Plus, Search, X } from 'lucide-react';
import { apiSearchCrossBookObjects } from '../../api/client';
import { useCardsStore } from '../../store/useCardsStore';
import { useObjectsStore } from '../../store/useObjectsStore';
import { useReaderStore } from '../../store/useReaderStore';
import { useStackStore } from '../../store/useStackStore';
import {
  TB_OBJECT_TYPE_META,
  type ContextCardItem,
  type PromotedObjectItem,
} from '../../types/workbench';

interface DependencyBarProps {
  card: ContextCardItem;
  onEnsureCardPromoted: (targetCard: ContextCardItem) => Promise<string>;
}

function shortBookName(pdfPath: string): string {
  const file = pdfPath.split('/').pop() || pdfPath;
  return file.replace(/\.pdf$/i, '').slice(0, 14);
}

export const DependencyBar: React.FC<DependencyBarProps> = ({
  card,
  onEnsureCardPromoted,
}) => {
  const { cards, openPromotedObjectCard, bindPromotedToCard } = useCardsStore();
  const {
    objects,
    objectsById,
    patchPromotedObject,
    registerExternalObjects,
  } = useObjectsStore();
  const { currentPage, currentScrollTop } = useReaderStore();
  const { pushJump } = useStackStore();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [crossQuery, setCrossQuery] = useState('');
  const [crossResults, setCrossResults] = useState<PromotedObjectItem[]>([]);
  const [crossWarning, setCrossWarning] = useState<string | null>(null);
  const [crossLoading, setCrossLoading] = useState(false);

  // 打开选择器时自动拉取其他教材已转正的对象，支持跨书前置依赖关联
  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    setCrossLoading(true);
    apiSearchCrossBookObjects(crossQuery, card.pdf)
      .then((res) => {
        if (cancelled) return;
        const items = res.objects || [];
        registerExternalObjects(items);
        setCrossWarning(res.warning ?? null);
        setCrossResults(
          items.filter(
            (o) => o.block_id !== card.blockId && !card.deps.includes(o.block_id)
          )
        );
      })
      .catch(() => {
        if (!cancelled) {
          setCrossResults([]);
          setCrossWarning(null);
        }
      })
      .finally(() => {
        if (!cancelled) setCrossLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pickerOpen, crossQuery, card.pdf, card.blockId, card.deps, registerExternalObjects]);

  const otherOpenCards = useMemo(
    () =>
      cards.filter(
        (c) =>
          c.cardId !== card.cardId &&
          (!c.blockId || !card.deps.includes(c.blockId))
      ),
    [cards, card.cardId, card.deps]
  );

  const otherPromotedObjects = useMemo(() => {
    const openBlockIds = new Set(
      otherOpenCards.map((c) => c.blockId).filter(Boolean)
    );
    return objects.filter(
      (o) =>
        o.pdf === card.pdf &&
        o.block_id !== card.blockId &&
        !card.deps.includes(o.block_id) &&
        !openBlockIds.has(o.block_id)
    );
  }, [objects, otherOpenCards, card.pdf, card.blockId, card.deps]);

  const handleOpenDepCard = (depBlockId: string) => {
    const depObj = objectsById[depBlockId];
    if (!depObj) return;
    const opened = openPromotedObjectCard(depObj);
    const crossPrefix =
      depObj.pdf !== card.pdf ? `[${shortBookName(depObj.pdf)}] ` : '';
    pushJump({
      originTitle: `阅读点 p.${currentPage}`,
      targetTitle: `${crossPrefix}${depObj.label} · p.${depObj.page}`,
      originPage: currentPage,
      originScrollTop: currentScrollTop,
      targetCardId: opened.cardId,
      targetPage: depObj.page,
      chainedFromCard: true,
    });
    const el = document.getElementById(`wb-card-${opened.cardId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleAddDepByObject = async (depObj: PromotedObjectItem) => {
    if (busy) return;
    setBusy(true);
    try {
      registerExternalObjects([depObj]);
      const selfBlockId = await onEnsureCardPromoted(card);
      if (selfBlockId === depObj.block_id) return;
      const nextDeps = Array.from(new Set([...card.deps, depObj.block_id]));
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
          title="关联本教材或跨教材的前置定义/定理（写入 custom-tb-deps 与思源双链）"
        >
          <Plus size={12} />
          <span>关联前置 / 跨书</span>
        </button>
      </div>

      {card.deps.length > 0 && (
        <div className="dep-chips-wrap">
          {card.deps.map((depId) => {
            const depObj = objectsById[depId];
            const isCrossBook = Boolean(depObj && depObj.pdf !== card.pdf);
            const typeMeta = depObj
              ? TB_OBJECT_TYPE_META[depObj.type]
              : TB_OBJECT_TYPE_META.formula;
            return (
              <span
                key={depId}
                className={`dep-chip ${isCrossBook ? 'cross-book' : ''}`}
              >
                <button
                  type="button"
                  className="dep-chip-main"
                  onClick={() => handleOpenDepCard(depId)}
                  title={
                    depObj
                      ? `${isCrossBook ? `[跨书: ${depObj.pdf}] ` : ''}点击在右侧展开前置卡片: ${depObj.label} (第 ${depObj.page} 页)`
                      : `思源块 ID: ${depId}`
                  }
                >
                  <span
                    className="dep-dot"
                    style={{ background: typeMeta.color }}
                  />
                  {isCrossBook && depObj && (
                    <span className="cross-book-pill">
                      <BookMarked size={10} />
                      {shortBookName(depObj.pdf)}
                    </span>
                  )}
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
                    {oc.pdf !== card.pdf ? `[${shortBookName(oc.pdf)}] ` : ''}[
                    {TB_OBJECT_TYPE_META[oc.objType].label}] {oc.label}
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
              <div className="dep-group-title">本教材已转正思源对象</div>
              {otherPromotedObjects.map((po) => (
                <button
                  key={po.block_id}
                  type="button"
                  className="dep-picker-option"
                  disabled={busy}
                  onClick={() => void handleAddDepByObject(po)}
                >
                  <span>
                    [{TB_OBJECT_TYPE_META[po.type].label}] {po.label}
                  </span>
                  <span className="dep-opt-meta">p.{po.page}</span>
                </button>
              ))}
            </div>
          )}

          <div className="dep-picker-group">
            <div className="dep-group-title">跨教材检索其他书已转正对象</div>
            <div className="dep-cross-search">
              <Search size={11} />
              <input
                type="text"
                placeholder="输入其他教材名、定理名或公式关键词..."
                value={crossQuery}
                onChange={(e) => setCrossQuery(e.target.value)}
              />
            </div>
            {crossWarning && (
              <div className="query-limit-banner inline" role="status">
                {crossWarning}
              </div>
            )}
            {crossLoading ? (
              <div className="dep-picker-empty">正在检索跨教材思源对象...</div>
            ) : crossResults.length === 0 ? (
              <div className="dep-picker-empty">
                未找到其他教材的已转正对象（先在另一本教材转正任意定义/定理即可在此跨书引用）。
              </div>
            ) : (
              crossResults.map((co) => (
                <button
                  key={co.block_id}
                  type="button"
                  className="dep-picker-option"
                  disabled={busy}
                  onClick={() => void handleAddDepByObject(co)}
                >
                  <span>
                    <strong>《{shortBookName(co.pdf)}》</strong> [
                    {TB_OBJECT_TYPE_META[co.type].label}] {co.label}
                  </span>
                  <span className="dep-opt-meta">p.{co.page}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
};
