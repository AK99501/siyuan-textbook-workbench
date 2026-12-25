import type { PluginSettings } from './settings';

export interface HealthCheckResult {
  ok: boolean;
  version?: string;
  siyuanReachable?: boolean;
  error?: string;
}

export interface PdfBookSummary {
  pdf: string;
  source: 'assets' | 'samples';
  name: string;
  size_mb: number;
}

type NodeRequireFn = (mod: string) => any;

function getElectronRequire(): NodeRequireFn | null {
  const win = window as unknown as { require?: NodeRequireFn };
  return typeof win.require === 'function' ? win.require : null;
}

export function canAutoLaunchLocalProcess(): boolean {
  const req = getElectronRequire();
  if (!req) return false;
  try {
    const cp = req('child_process');
    return Boolean(cp && typeof cp.spawn === 'function');
  } catch {
    return false;
  }
}

export async function probeBackendHealth(
  backendUrl: string,
  timeoutMs = 1800
): Promise<HealthCheckResult> {
  const base = backendUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      status?: string;
      version?: string;
      siyuan_reachable?: boolean;
    };
    return {
      ok: data.status === 'ok',
      version: data.version,
      siyuanReachable: data.siyuan_reachable,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '无法连接本地 8765 服务',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export interface PlatformScriptHints {
  isWindows: boolean;
  scriptRelPath: string;
  logRelPath: string;
  settingDescription: string;
  settingPlaceholder: string;
}

export function getPlatformScriptHints(userAgent?: string): PlatformScriptHints {
  const ua = (
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  ).toLowerCase();
  const isWindows = ua.includes('windows');
  if (isWindows) {
    return {
      isWindows: true,
      scriptRelPath: 'scripts\\start-backend.cmd',
      logRelPath: '.cache\\backend.log',
      settingDescription: 'Windows 本地 scripts\\start-backend.cmd 完整路径',
      settingPlaceholder:
        '例如：D:\\siyuan-textbook-workbench\\scripts\\start-backend.cmd',
    };
  }
  return {
    isWindows: false,
    scriptRelPath: 'scripts/start-prod.sh',
    logRelPath: '.cache/backend.log',
    settingDescription:
      'macOS / Linux 本地 scripts/start-prod.sh 完整路径（实验性・待实机验证）',
    settingPlaceholder:
      '例如：/home/user/siyuan-textbook-workbench/scripts/start-prod.sh',
  };
}

export function silentStartBackendProcess(scriptPath: string): {
  started: boolean;
  error?: string;
} {
  const hints = getPlatformScriptHints();
  const req = getElectronRequire();
  if (!req) {
    return {
      started: false,
      error: '当前运行在纯浏览器环境，无法直接拉起本地进程，请手动执行启动命令',
    };
  }
  if (!scriptPath.trim()) {
    return {
      started: false,
      error: `尚未配置后台启动脚本路径，请在插件设置中填写 ${hints.scriptRelPath} 的完整路径`,
    };
  }

  try {
    const fs = req('fs');
    const cp = req('child_process');
    if (fs && typeof fs.existsSync === 'function' && !fs.existsSync(scriptPath)) {
      return {
        started: false,
        error: `启动脚本不存在: ${scriptPath}`,
      };
    }

    const child = hints.isWindows
      ? cp.spawn('cmd.exe', ['/c', scriptPath], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        })
      : cp.spawn('/bin/sh', [scriptPath], {
          detached: true,
          stdio: 'ignore',
        });
    if (child && typeof child.unref === 'function') {
      child.unref();
    }
    return { started: true };
  } catch (err) {
    return {
      started: false,
      error: err instanceof Error ? err.message : '拉起后台进程失败',
    };
  }
}

export async function ensureBackendReady(
  settings: PluginSettings,
  onProgress?: (msg: string) => void
): Promise<HealthCheckResult> {
  const first = await probeBackendHealth(settings.backendUrl);
  if (first.ok) return first;

  if (!settings.autoStartBackend || !canAutoLaunchLocalProcess()) {
    return first;
  }

  onProgress?.('检测到本地解析服务未运行，正在后台静默拉起 FastAPI 服务...');
  const launched = silentStartBackendProcess(settings.launcherScriptPath);
  if (!launched.started) {
    return { ok: false, error: launched.error || first.error };
  }

  for (let attempt = 1; attempt <= 20; attempt++) {
    await new Promise((r) => window.setTimeout(r, 600));
    onProgress?.(`正在等待本地服务就绪 (${attempt}/20)...`);
    const check = await probeBackendHealth(settings.backendUrl, 1500);
    if (check.ok) {
      return check;
    }
  }

  const hints = getPlatformScriptHints();
  return {
    ok: false,
    error: `后台启动超时（12s），请检查项目目录下 ${hints.logRelPath}`,
  };
}

export async function fetchAvailableBooks(
  backendUrl: string
): Promise<PdfBookSummary[]> {
  const base = backendUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/v1/pdf/list`, { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as { items?: PdfBookSummary[] };
  return data.items || [];
}

export async function fetchPdfPageCount(
  backendUrl: string,
  pdf: string
): Promise<number | null> {
  const base = backendUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(
      `${base}/api/v1/pdf/meta?pdf=${encodeURIComponent(pdf)}`,
      { cache: 'no-store' }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { page_count?: number };
    return typeof data.page_count === 'number' ? data.page_count : null;
  } catch {
    return null;
  }
}

export function openUrlInSystemBrowser(url: string): void {
  const req = getElectronRequire();
  if (req) {
    try {
      const electron = req('electron');
      if (electron?.shell?.openExternal) {
        void electron.shell.openExternal(url);
        return;
      }
    } catch {
      // 回退到 window.open
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
