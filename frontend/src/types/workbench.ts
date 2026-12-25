/** 左上角原点归一化包围盒 [x0, y0, x1, y1]，取值范围 [0, 1] */
export type NormalizedBBox = [number, number, number, number];
export type NormalizedPoint = [number, number];

export type TbObjectType =
  | 'formula'
  | 'definition'
  | 'theorem'
  | 'figure'
  | 'excerpt';

export const TB_OBJECT_TYPE_META: Record<
  TbObjectType,
  { label: string; color: string }
> = {
  formula: { label: '公式', color: '#2563eb' },
  definition: { label: '定义', color: '#059669' },
  theorem: { label: '定理', color: '#7c3aed' },
  figure: { label: '插图', color: '#d97706' },
  excerpt: { label: '摘录', color: '#475569' },
};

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

/** 思源连通性与笔记本状态 */
export interface SiyuanNotebookItem {
  id: string;
  name: string;
  closed: boolean;
}

export interface SiyuanStatusResponse {
  connected: boolean;
  auth_ok: boolean;
  version: string;
  api_url: string;
  notebooks: SiyuanNotebookItem[];
  default_notebook_id: string | null;
  error: string | null;
}

/** 已转正持久化的思源教材对象块 */
export interface PromotedObjectItem {
  block_id: string;
  index_doc_id: string;
  siyuan_uri: string;
  type: TbObjectType;
  label: string;
  pdf: string;
  anchor: string;
  page: number;
  bbox: NormalizedBBox;
  deps: string[];
  note_md: string;
  attrs: Record<string, string>;
  updated_at: string;
}

export interface ObjectListResponse {
  pdf: string;
  index_doc_id: string | null;
  index_doc_hpath: string | null;
  notebook_id: string | null;
  objects: PromotedObjectItem[];
  external_dep_objects?: PromotedObjectItem[];
  total_count?: number;
  limit?: number;
  truncated?: boolean;
  near_limit?: boolean;
  warning?: string | null;
}

export interface GlobalObjectSearchResponse {
  total: number;
  objects: PromotedObjectItem[];
  limit?: number;
  truncated?: boolean;
  warning?: string | null;
}

export interface PdfRegionInfoResponse {
  pdf: string;
  page: number;
  bbox: NormalizedBBox;
  extracted_text: string;
  suggested_label: string;
  suggested_type: TbObjectType;
  is_scanned_or_empty_text: boolean;
}

export interface GraphNodeItem {
  id: string;
  label: string;
  type: TbObjectType;
  pdf: string;
  book_name: string;
  page: number;
  bbox: NormalizedBBox;
  has_note: boolean;
  is_external: boolean;
  layer: number;
}

export interface GraphEdgeItem {
  source: string;
  target: string;
}

export interface DependencyGraphResponse {
  pdf: string;
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  truncated?: boolean;
  warning?: string | null;
}

export interface ReadingSessionItem {
  session_id: string;
  name: string;
  pdf: string;
  main_page: number;
  scroll_top: number;
  zoom: number;
  jump_stack: JumpStackNode[];
  cards: ContextCardItem[];
  saved_at: number;
}

export interface OcrSliceResponse {
  provider_used: string;
  is_scanned_region: boolean;
  raw_text: string;
  latex_or_markdown: string;
  hint: string;
}

export interface AssistDerivationResponse {
  provider_used: string;
  markdown_suggestion: string;
}

export interface BacklinkItem {
  block_id: string;
  doc_hpath: string;
  content_preview: string;
}

export interface ObjectDetailResponse {
  object: PromotedObjectItem;
  upstream_deps: PromotedObjectItem[];
  dependents: PromotedObjectItem[];
  backlinks: BacklinkItem[];
  dependents_limit?: number;
  dependents_truncated?: boolean;
  backlinks_total?: number;
  backlinks_limit?: number;
  backlinks_truncated?: boolean;
  warning?: string | null;
}

/** 右侧多上下文工作台卡片 */
export interface ContextCardItem {
  cardId: string;
  pdf: string;
  objType: TbObjectType;
  label: string;
  targetPage: number; // 1-based
  bbox: NormalizedBBox;
  sourcePage?: number;
  sourceBBox?: NormalizedBBox;
  previewText: string;
  pinned: boolean;
  collapsed: boolean;
  /** Phase 2: 绑定的思源已转正块 ID 及持久化状态 */
  blockId?: string;
  siyuanUri?: string;
  deps: string[];
  noteMd: string;
  createdAt: number;
}

/** 顶部回跳栈轨迹节点 */
export interface JumpStackNode {
  nodeId: string;
  title: string;
  originPage: number;
  originScrollTop: number;
  originHighlightBBox?: NormalizedBBox;
  targetCardId?: string;
  targetPage?: number;
  timestamp: number;
}
