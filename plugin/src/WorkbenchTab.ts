import { openTab, showMessage, type App, type Custom } from 'siyuan';
import {
  canAutoLaunchLocalProcess,
  ensureBackendReady,
  openUrlInSystemBrowser,
  probeBackendHealth,
  silentStartBackendProcess,
} from './healthProbe';
import type { PluginSettings } from './settings';

export interface WorkbenchTabData {
  pdf?: string;
  docId?: string;
  page?: number;
}

export interface WorkbenchTabHostDeps {
  app: App;
  getSettings: () => PluginSettings;
  openSettingsDialog: () => void;
}

const SIYUAN_BLOCK_ID_RE = /^[0-9]{14}-[a-z0-9]{7}$/i;

function resolveValidHttpOrigin(rawUrlOrOrigin: string | undefined): string | null {
  if (!rawUrlOrOrigin || rawUrlOrOrigin === 'null') return null;
  try {
    const parsed = new URL(rawUrlOrOrigin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function isAllowedExternalHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getPlatformManualStartCommand(userAgent?: string): string {
  const ua = (
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  ).toLowerCase();
  return ua.includes('windows')
    ? 'powershell -ExecutionPolicy Bypass -File "<项目目录>\\scripts\\start-prod.ps1"'
    : 'sh "<项目目录>/scripts/start-prod.sh"';
}

export function buildWorkbenchUrls(
  backendUrl: string,
  data: WorkbenchTabData
): { embeddedUrl: string; externalUrl: string } {
  const base = backendUrl.replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (data.pdf) params.set('pdf', data.pdf);
  if (data.docId) params.set('docId', data.docId);
  if (typeof data.page === 'number' && data.page >= 1) {
    params.set('page', String(data.page));
  }

  const externalQuery = params.toString();
  const externalUrl = `${base}/${externalQuery ? `?${externalQuery}` : ''}`;

  params.set('mode', 'embedded');
  if (typeof window !== 'undefined' && window.location?.origin) {
    const hostOrigin = resolveValidHttpOrigin(window.location.origin);
    if (hostOrigin) {
      params.set('parentOrigin', hostOrigin);
    }
  }
  const embeddedUrl = `${base}/?${params.toString()}`;
  return { embeddedUrl, externalUrl };
}

export function buildOfflineCardElement(options: {
  backendUrl: string;
  errorMsg: string;
  canSpawn: boolean;
  manualCmd: string;
  onSpawn?: () => void;
  onRetry: () => void;
  onCopy: () => void;
}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'tb-status-card-wrap';

  const card = document.createElement('div');
  card.className = 'tb-status-card';

  const titleEl = document.createElement('h3');
  titleEl.textContent = '本地教材解析服务尚未启动';

  const probeP = document.createElement('p');
  probeP.append(document.createTextNode('探测地址：'));
  const probeCode = document.createElement('code');
  probeCode.textContent = `${options.backendUrl}/health`;
  probeP.appendChild(probeCode);

  const errP = document.createElement('p');
  errP.textContent = `状态详情：${options.errorMsg}`;

  const guideP = document.createElement('p');
  guideP.textContent =
    '你可点击下方按钮后台拉起服务，或在终端运行以下单进程启动命令：';

  const cmdBox = document.createElement('div');
  cmdBox.className = 'tb-cmd-box';
  cmdBox.textContent = options.manualCmd;

  const actionsBox = document.createElement('div');
  actionsBox.className = 'tb-status-actions';

  if (options.canSpawn && options.onSpawn) {
    const spawnBtn = document.createElement('button');
    spawnBtn.type = 'button';
    spawnBtn.className = 'tb-host-btn primary';
    spawnBtn.textContent = '一键后台启动本地服务';
    spawnBtn.addEventListener('click', options.onSpawn);
    actionsBox.appendChild(spawnBtn);
  }

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'tb-host-btn';
  retryBtn.textContent = '重新检测连接';
  retryBtn.addEventListener('click', options.onRetry);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'tb-host-btn';
  copyBtn.textContent = '复制启动命令';
  copyBtn.addEventListener('click', options.onCopy);

  actionsBox.append(retryBtn, copyBtn);
  card.append(titleEl, probeP, errP, guideP, cmdBox, actionsBox);
  wrap.appendChild(card);
  return wrap;
}

export function mountWorkbenchTab(
  custom: Custom,
  deps: WorkbenchTabHostDeps
): () => void {
  const tabData: WorkbenchTabData = (custom.data as WorkbenchTabData) || {};
  const rootEl = document.createElement('div');
  rootEl.className = 'tb-plugin-tab-root';
  rootEl.tabIndex = -1;

  const hostBar = document.createElement('div');
  hostBar.className = 'tb-plugin-host-bar';

  const leftBox = document.createElement('div');
  leftBox.className = 'tb-host-bar-left';

  const healthDot = document.createElement('span');
  healthDot.className = 'tb-health-dot offline';

  const pdfLabel = document.createElement('span');
  pdfLabel.className = 'tb-host-pdf-path';
  pdfLabel.textContent = tabData.pdf
    ? `教材: ${tabData.pdf}`
    : '非线性数学教材阅读工作台';

  leftBox.append(healthDot, pdfLabel);

  const rightBox = document.createElement('div');
  rightBox.className = 'tb-host-bar-right';

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.className = 'tb-host-btn';
  reloadBtn.textContent = '刷新';

  const externalBtn = document.createElement('button');
  externalBtn.type = 'button';
  externalBtn.className = 'tb-host-btn';
  externalBtn.textContent = '外部浏览器全屏打开';

  const settingBtn = document.createElement('button');
  settingBtn.type = 'button';
  settingBtn.className = 'tb-host-btn';
  settingBtn.textContent = '设置';

  rightBox.append(reloadBtn, externalBtn, settingBtn);
  hostBar.append(leftBox, rightBox);

  const stageEl = document.createElement('div');
  stageEl.className = 'tb-plugin-stage';

  rootEl.append(hostBar, stageEl);
  custom.element.replaceChildren(rootEl);

  let iframeEl: HTMLIFrameElement | null = null;
  let disposed = false;

  // 键盘事件隔离：焦点位于自定义标签页容器内时，阻止快捷键冒泡至思源全局快捷键层
  const stopKeyConflict = (e: KeyboardEvent) => {
    e.stopPropagation();
  };
  rootEl.addEventListener('keydown', stopKeyConflict);
  rootEl.addEventListener('keyup', stopKeyConflict);

  const renderOfflineCard = (errorMsg: string) => {
    if (disposed) return;
    healthDot.classList.add('offline');
    iframeEl = null;
    const settings = deps.getSettings();
    const canSpawn = canAutoLaunchLocalProcess();
    const manualCmd = getPlatformManualStartCommand();

    const cardNode = buildOfflineCardElement({
      backendUrl: settings.backendUrl,
      errorMsg,
      canSpawn,
      manualCmd,
      onSpawn: () => {
        void (async () => {
          const res = silentStartBackendProcess(settings.launcherScriptPath);
          if (!res.started) {
            showMessage(res.error || '启动失败', 5000, 'error');
            return;
          }
          showMessage('已触发后台启动，正在等待服务就绪...', 3000, 'info');
          await connectAndMount(true);
        })();
      },
      onRetry: () => {
        void connectAndMount(false);
      },
      onCopy: () => {
        void navigator.clipboard.writeText(manualCmd);
        showMessage('启动命令已复制到剪贴板', 2500, 'info');
      },
    });

    stageEl.replaceChildren(cardNode);
  };

  const renderIframe = () => {
    if (disposed) return;
    healthDot.classList.remove('offline');
    const settings = deps.getSettings();
    const { embeddedUrl } = buildWorkbenchUrls(settings.backendUrl, tabData);

    const frame = document.createElement('iframe');
    frame.className = 'tb-plugin-iframe';
    frame.src = embeddedUrl;
    frame.allow = 'clipboard-read; clipboard-write';
    frame.addEventListener('load', () => {
      frame.contentWindow?.focus();
    });
    stageEl.replaceChildren(frame);
    iframeEl = frame;
  };

  const connectAndMount = async (forceWaitPoll: boolean) => {
    if (disposed) return;
    const settings = deps.getSettings();

    const wrap = document.createElement('div');
    wrap.className = 'tb-status-card-wrap';
    const card = document.createElement('div');
    card.className = 'tb-status-card';
    const heading = document.createElement('h3');
    heading.textContent = '正在连接教材阅读工作台...';
    const progressEl = document.createElement('p');
    progressEl.textContent = `正在探测 ${settings.backendUrl}/health ...`;
    card.append(heading, progressEl);
    wrap.appendChild(card);
    stageEl.replaceChildren(wrap);

    if (forceWaitPoll) {
      for (let i = 1; i <= 20; i++) {
        await new Promise((r) => window.setTimeout(r, 600));
        progressEl.textContent = `等待本地服务响应 (${i}/20)...`;
        const check = await probeBackendHealth(settings.backendUrl, 1500);
        if (check.ok) {
          renderIframe();
          return;
        }
      }
      renderOfflineCard('等待服务启动超时，请检查日志或手动运行启动脚本');
      return;
    }

    const health = await ensureBackendReady(settings, (msg) => {
      progressEl.textContent = msg;
    });

    if (health.ok) {
      renderIframe();
    } else {
      renderOfflineCard(health.error || '连接被拒绝');
    }
  };

  // 接收 iframe 内部发来的跨窗口宿主指令（严格校验 source、origin、协议与块 ID 格式）
  const handleWindowMessage = (event: MessageEvent) => {
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;
    const expectedOrigin = resolveValidHttpOrigin(deps.getSettings().backendUrl);
    if (!expectedOrigin || event.origin !== expectedOrigin) return;

    const payload = event.data as {
      type?: string;
      url?: string;
      blockId?: string;
    };
    if (!payload || typeof payload.type !== 'string') return;

    if (payload.type === 'TB_OPEN_EXTERNAL') {
      if (!isAllowedExternalHttpUrl(payload.url)) return;
      openUrlInSystemBrowser(payload.url);
    } else if (payload.type === 'TB_OPEN_SIYUAN_BLOCK') {
      if (
        typeof payload.blockId !== 'string' ||
        !SIYUAN_BLOCK_ID_RE.test(payload.blockId)
      ) {
        return;
      }
      openTab({
        app: deps.app,
        doc: { id: payload.blockId },
        position: 'right',
      });
    }
  };

  window.addEventListener('message', handleWindowMessage);

  reloadBtn.addEventListener('click', () => {
    void connectAndMount(false);
  });

  externalBtn.addEventListener('click', () => {
    const settings = deps.getSettings();
    const { externalUrl } = buildWorkbenchUrls(settings.backendUrl, tabData);
    if (isAllowedExternalHttpUrl(externalUrl)) {
      openUrlInSystemBrowser(externalUrl);
    }
  });

  settingBtn.addEventListener('click', () => {
    deps.openSettingsDialog();
  });

  void connectAndMount(false);

  return () => {
    disposed = true;
    window.removeEventListener('message', handleWindowMessage);
    rootEl.removeEventListener('keydown', stopKeyConflict);
    rootEl.removeEventListener('keyup', stopKeyConflict);
  };
}
