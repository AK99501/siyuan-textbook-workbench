import type {
  NormalizedBBox,
  PdfLinksResponse,
  PdfListItem,
  PdfMetaResponse,
} from '../types/workbench';

const API_BASE = '/api/v1';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`请求失败 (${res.status}): ${errText}`);
  }
  return (await res.json()) as T;
}

export async function apiListPdfs(): Promise<PdfListItem[]> {
  const data = await fetchJson<{ items: PdfListItem[] }>(`${API_BASE}/pdf/list`);
  return data.items;
}

export function getPdfRawUrl(pdf: string): string {
  return `${API_BASE}/pdf/raw?pdf=${encodeURIComponent(pdf)}`;
}

export async function apiGetPdfMeta(pdf: string): Promise<PdfMetaResponse> {
  return fetchJson<PdfMetaResponse>(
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
  return fetchJson<PdfLinksResponse>(`${API_BASE}/pdf/links?${params.toString()}`);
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
