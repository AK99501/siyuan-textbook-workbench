export const STORAGE_NAME = 'workbench-config.json';

export type AutoRecognizeMode = 'prompt' | 'auto_open' | 'off';

export interface PluginSettings {
  backendUrl: string;
  launcherScriptPath: string;
  autoStartBackend: boolean;
  autoRecognizeMode: AutoRecognizeMode;
  minPagesThreshold: number;
  notebookKeywords: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  backendUrl: 'http://127.0.0.1:8765',
  // 留空表示不自动拉起；请在插件设置中填入本机 scripts\start-backend.cmd (Windows) 或 scripts/start-prod.sh (macOS/Linux) 的完整路径
  launcherScriptPath: '',
  autoStartBackend: true,
  autoRecognizeMode: 'prompt',
  minPagesThreshold: 50,
  notebookKeywords: '',
};

export interface ParsedPdfTarget {
  pdf: string;
  page?: number;
}

/**
 * 从思源链接 href / data-href / 资源路径中提取标准 PDF 相对路径（assets/... 或 samples/...）
 */
export function parsePdfTargetFromHref(rawHref: string | null | undefined): ParsedPdfTarget | null {
  if (!rawHref) return null;
  let cleaned = rawHref.trim();
  if (!cleaned) return null;

  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // 保留原串
  }

  let page: number | undefined;
  const pageMatch = cleaned.match(/[?#&]page=(\d+)/i);
  if (pageMatch) {
    const p = parseInt(pageMatch[1], 10);
    if (!Number.isNaN(p) && p >= 1) page = p;
  }

  // 剥离 query 与 hash，以及思源 PDF 标注引用尾部 "/2026..."
  let pathPart = cleaned.split(/[?#]/)[0].replace(/\\/g, '/');
  const pdfAnnotationMatch = pathPart.match(/^(.+?\.pdf)\/[0-9]{14}-[a-z0-9]{7}$/i);
  if (pdfAnnotationMatch) {
    pathPart = pdfAnnotationMatch[1];
  }

  if (!pathPart.toLowerCase().endsWith('.pdf')) {
    return null;
  }

  // 处理 file:/// 本地链接映射回安全相对路径
  if (pathPart.toLowerCase().startsWith('file://')) {
    const lower = pathPart.toLowerCase();
    const assetsIdx = lower.lastIndexOf('/assets/');
    if (assetsIdx !== -1) {
      return { pdf: pathPart.slice(assetsIdx + 1), page };
    }
    const samplesIdx = lower.lastIndexOf('/samples/');
    if (samplesIdx !== -1) {
      return { pdf: pathPart.slice(samplesIdx + 1), page };
    }
    return null;
  }

  pathPart = pathPart.replace(/^\.\//, '').replace(/^\/+/, '');
  if (pathPart.startsWith('assets/') || pathPart.startsWith('samples/')) {
    return { pdf: pathPart, page };
  }

  // 兼容直接指向思源 data 子路径的相对 .pdf
  if (!pathPart.includes('://') && !pathPart.includes('..')) {
    return { pdf: pathPart, page };
  }

  return null;
}
