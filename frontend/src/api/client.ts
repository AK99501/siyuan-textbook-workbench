import type {
  NormalizedBBox,
  ObjectDetailResponse,
  ObjectListResponse,
  PdfLinksResponse,
  PdfListItem,
  PdfMetaResponse,
  PromotedObjectItem,
  SiyuanStatusResponse,
  TbObjectType,
} from '../types/workbench';

const API_BASE = '/api/v1';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body?.detail) detail = body.detail;
    } catch {
      detail = await res.text().catch(() => res.statusText);
    }
    throw new Error(detail || `请求失败 (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function apiListPdfs(): Promise<PdfListItem[]> {
  const data = await requestJson<{ items: PdfListItem[] }>(`${API_BASE}/pdf/list`);
  return data.items;
}

export function getPdfRawUrl(pdf: string): string {
  return `${API_BASE}/pdf/raw?pdf=${encodeURIComponent(pdf)}`;
}

export async function apiGetPdfMeta(pdf: string): Promise<PdfMetaResponse> {
  return requestJson<PdfMetaResponse>(
    `${API_BASE}/pdf/meta?pdf=${encodeURIComponent(pdf)}`
  );
}

export async function apiGetPdfLinks(
  pdf: string,
  page?: number
): Promise<PdfLinksResponse> {
  const params = new URLSearchParams({ pdf });
  if (typeof page === 'number') {
    params.set('page', String(page));
  }
  return requestJson<PdfLinksResponse>(`${API_BASE}/pdf/links?${params.toString()}`);
}

export function getPdfSliceUrl(
  pdf: string,
  page: number,
  bbox: NormalizedBBox,
  dpi = 300
): string {
  const bboxStr = bbox.map((v) => v.toFixed(4)).join(',');
  const params = new URLSearchParams({
    pdf,
    page: String(page),
    bbox: bboxStr,
    dpi: String(dpi),
  });
  return `${API_BASE}/pdf/slice?${params.toString()}`;
}

/* ==================== Phase 2: 思源持久化接口 ==================== */

export async function apiGetSiyuanStatus(): Promise<SiyuanStatusResponse> {
  return requestJson<SiyuanStatusResponse>(`${API_BASE}/siyuan/status`);
}

export async function apiListObjects(pdf: string): Promise<ObjectListResponse> {
  return requestJson<ObjectListResponse>(
    `${API_BASE}/objects?pdf=${encodeURIComponent(pdf)}`
  );
}

export interface PromoteObjectPayload {
  pdf: string;
  type?: TbObjectType;
  label: string;
  page: number;
  bbox: NormalizedBBox;
  deps?: string[];
  note_md?: string;
  notebook_id?: string | null;
}

export async function apiPromoteObject(
  payload: PromoteObjectPayload
): Promise<PromotedObjectItem> {
  return requestJson<PromotedObjectItem>(`${API_BASE}/objects/promote`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface UpdateObjectPayload {
  type?: TbObjectType;
  label?: string;
  page?: number;
  bbox?: NormalizedBBox;
  deps?: string[];
  note_md?: string;
}

export async function apiUpdateObject(
  blockId: string,
  payload: UpdateObjectPayload
): Promise<PromotedObjectItem> {
  return requestJson<PromotedObjectItem>(
    `${API_BASE}/objects/${encodeURIComponent(blockId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export async function apiGetObjectDetail(
  blockId: string
): Promise<ObjectDetailResponse> {
  return requestJson<ObjectDetailResponse>(
    `${API_BASE}/objects/${encodeURIComponent(blockId)}`
  );
}
