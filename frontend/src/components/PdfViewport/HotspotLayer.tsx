import React from 'react';
import type { InternalLinkItem, NormalizedBBox } from '../../types/workbench';

interface HotspotLayerProps {
  links: InternalLinkItem[];
  showHotspots: boolean;
  flashBBox: NormalizedBBox | null;
  onActivateLink: (link: InternalLinkItem) => void;
}

export const HotspotLayer: React.FC<HotspotLayerProps> = ({
  links,
  showHotspots,
  flashBBox,
  onActivateLink,
}) => {
  return (
    <div className="hotspot-overlay-layer">
      {links.map((link) => {
        const [x0, y0, x1, y1] = link.source_bbox;
        const widthPct = Math.max(0.8, (x1 - x0) * 100);
        const heightPct = Math.max(0.8, (y1 - y0) * 100);

        return (
          <button
            key={link.link_id}
            type="button"
            className={`pdf-hotspot-btn ${showHotspots ? 'visible' : 'stealth'}`}
            style={{
              left: `${x0 * 100}%`,
              top: `${y0 * 100}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            onClick={(e) => {
              // 核心拦截：严禁触发默认 PDF 页内跳转，主阅读视图保持原地不动
              e.preventDefault();
              e.stopPropagation();
              onActivateLink(link);
            }}
            title={`${link.hint_label} → 第 ${link.target_page} 页\n${
              link.target_preview ? `预览: ${link.target_preview}\n` : ''
            }（点击在右侧工作台弹出高清切片，主视图保持不动）`}
          />
        );
      })}

      {flashBBox && (
        <div
          className="origin-flash-ring"
          style={{
            left: `${Math.max(0, flashBBox[0] - 0.01) * 100}%`,
            top: `${Math.max(0, flashBBox[1] - 0.008) * 100}%`,
            width: `${Math.min(1, flashBBox[2] - flashBBox[0] + 0.02) * 100}%`,
            height: `${Math.min(1, flashBBox[3] - flashBBox[1] + 0.016) * 100}%`,
          }}
        />
      )}
    </div>
  );
};
