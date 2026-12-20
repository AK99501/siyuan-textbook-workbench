import React from 'react';
import {
  TB_OBJECT_TYPE_META,
  type InternalLinkItem,
  type NormalizedBBox,
  type PromotedObjectItem,
} from '../../types/workbench';

interface HotspotLayerProps {
  links: InternalLinkItem[];
  promotedObjects: PromotedObjectItem[];
  showHotspots: boolean;
  flashBBox: NormalizedBBox | null;
  onActivateLink: (link: InternalLinkItem) => void;
  onActivatePromoted: (obj: PromotedObjectItem) => void;
}

export const HotspotLayer: React.FC<HotspotLayerProps> = ({
  links,
  promotedObjects,
  showHotspots,
  flashBBox,
  onActivateLink,
  onActivatePromoted,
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

      {/* Phase 2: 本页已转正思源对象的页边锚点徽标 */}
      {promotedObjects.map((obj) => {
        const tMeta = TB_OBJECT_TYPE_META[obj.type];
        return (
          <button
            key={obj.block_id}
            type="button"
            className="promoted-page-badge"
            style={{
              top: `${Math.min(95, Math.max(1, obj.bbox[1] * 100))}%`,
              borderColor: tMeta.color,
              color: tMeta.color,
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onActivatePromoted(obj);
            }}
            title={`已转正思源对象: [${tMeta.label}] ${obj.label}\n${
              obj.note_md ? `笔记: ${obj.note_md.slice(0, 80)}\n` : ''
            }（点击在右侧工作台呼出切片与思源笔记）`}
          >
            <span>📌 {obj.label}</span>
          </button>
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
