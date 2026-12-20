import React, { useEffect, useRef, useState } from 'react';
import type { NormalizedBBox } from '../../types/workbench';

interface BoxSelectLayerProps {
  pageNumber: number;
  boxSelectMode: boolean;
  onBoxSelected: (pageNumber: number, bbox: NormalizedBBox) => void;
}

function clamp01(val: number): number {
  return Math.min(1, Math.max(0, Number(val.toFixed(4))));
}

/**
 * Phase 4: 手动框选建卡图层（适配无 hyperref 教材、扫描版 PDF 及任意推导段落截取）
 * 支持两种触发方式：
 * 1) 顶栏开启「框选建卡」工具模式后直接拖拽；
 * 2) 普通阅读模式下按住 Alt 键 + 鼠标左键直接拖拽。
 */
export const BoxSelectLayer: React.FC<BoxSelectLayerProps> = ({
  pageNumber,
  boxSelectMode,
  onBoxSelected,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [altPressed, setAltPressed] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null
  );
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(
    null
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey) setAltPressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.altKey) setAltPressed(false);
    };
    const onBlur = () => setAltPressed(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const interactive = boxSelectMode || altPressed || dragStart !== null;

  const toRelativePos = (clientX: number, clientY: number) => {
    const el = layerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: clamp01((clientX - rect.left) / Math.max(1, rect.width)),
      y: clamp01((clientY - rect.top) / Math.max(1, rect.height)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (!boxSelectMode && !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = toRelativePos(e.clientX, e.clientY);
    setDragStart(pos);
    setDragCurrent(pos);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragStart) return;
    e.preventDefault();
    setDragCurrent(toRelativePos(e.clientX, e.clientY));
  };

  const finishDrag = (e: React.MouseEvent) => {
    if (!dragStart || !dragCurrent) return;
    e.preventDefault();
    e.stopPropagation();

    const endPos = toRelativePos(e.clientX, e.clientY);
    const x0 = clamp01(Math.min(dragStart.x, endPos.x));
    const y0 = clamp01(Math.min(dragStart.y, endPos.y));
    const x1 = clamp01(Math.max(dragStart.x, endPos.x));
    const y1 = clamp01(Math.max(dragStart.y, endPos.y));

    setDragStart(null);
    setDragCurrent(null);

    if (x1 - x0 >= 0.02 && y1 - y0 >= 0.015) {
      onBoxSelected(pageNumber, [x0, y0, x1, y1]);
    }
  };

  let selectionRect: NormalizedBBox | null = null;
  if (dragStart && dragCurrent) {
    selectionRect = [
      Math.min(dragStart.x, dragCurrent.x),
      Math.min(dragStart.y, dragCurrent.y),
      Math.max(dragStart.x, dragCurrent.x),
      Math.max(dragStart.y, dragCurrent.y),
    ];
  }

  return (
    <div
      ref={layerRef}
      className={`box-select-layer ${interactive ? 'active' : ''}`}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={finishDrag}
      onMouseLeave={(e) => {
        if (dragStart) finishDrag(e);
      }}
    >
      {selectionRect && (
        <div
          className="box-select-marquee"
          style={{
            left: `${selectionRect[0] * 100}%`,
            top: `${selectionRect[1] * 100}%`,
            width: `${(selectionRect[2] - selectionRect[0]) * 100}%`,
            height: `${(selectionRect[3] - selectionRect[1]) * 100}%`,
          }}
        >
          <span className="box-select-tip">松开生成 300 DPI 切片卡</span>
        </div>
      )}
    </div>
  );
};
