/** 左上角原点归一化包围盒 [x0, y0, x1, y1]，取值范围 [0, 1] */
export type NormalizedBBox = [number, number, number, number];
export type NormalizedPoint = [number, number];

export interface PdfListItem {
  pdf: string;
  source: 'assets' | 'samples';
  name: string;
  size_mb: number;
  mtime: number;
}

export interface PageSizeItem {
  page: number; // 1-based
  width_pt: number;
  height_pt: number;
}

export interface TocNode {
  title: string;
  level: number;
  page: number; // 1-based
  dest_y: number; // [0..1]
  children: TocNode[];
}

export interface PdfMetaResponse {
  pdf: string;
  pdf_hash: string;
  title: string;
  page_count: number;
  total_internal_links: number;
  page_sizes: PageSizeItem[];
  toc: TocNode[];
}

export interface InternalLinkItem {
  link_id: string;
  source_page: number; // 1-based
  source_bbox: NormalizedBBox;
  target_page: number; // 1-based
  target_point: NormalizedPoint;
  target_bbox: NormalizedBBox;
  hint_label: string;
  target_preview: string;
}

export interface PdfLinksResponse {
  pdf: string;
  pdf_hash: string;
  page: number | null;
  total_count: number;
  links: InternalLinkItem[];
}

/** 右侧多上下文工作台卡片 */
export interface ContextCardItem {
  cardId: string;
  pdf: string;
  label: string;
  targetPage: number; // 1-based
  bbox: NormalizedBBox;
  sourcePage?: number;
  sourceBBox?: NormalizedBBox;
  previewText: string;
  pinned: boolean;
  collapsed: boolean;
  createdAt: number;
}

/** 顶部回跳栈轨迹节点 */
export interface JumpStackNode {
  nodeId: string;
  /** 节点展示标题，如 "p.84 → 公式 (3.4)" */
  title: string;
  /** 触发该跳转时主视图所在的页码 (1-based) */
  originPage: number;
  /** 触发该跳转时主视图容器的纵向滚动偏移量 (px) */
  originScrollTop: number;
  /** 触发处热区坐标（用于回跳后高亮闪烁提示原阅读位置） */
  originHighlightBBox?: NormalizedBBox;
  /** 关联打开的右侧工作台卡片 ID */
  targetCardId?: string;
  targetPage?: number;
  timestamp: number;
}
