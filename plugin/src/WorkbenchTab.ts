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
  const embeddedUrl = `${base}/?${params.toString()}`;
  return { embeddedUrl, externalUrl };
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
  custom.element.innerHTML = '';
  custom.element.appendChild(rootEl);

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
    const manualCmd =
      'powershell -ExecutionPolicy Bypass -File "D:\\Projects\\siyuan-textbook-workbench\\scripts\\start-prod.ps1"';

    stageEl.innerHTML = `
      <div class="tb-status-card-wrap">
        <div class="tb-status-card">
          <h3>本地教材解析服务尚未启动</h3>
          <p>探测地址：<code>${settings.backendUrl}/health</code></p>
          <p>状态详情：${errorMsg}</p>
          <p>你可点击下方按钮后台拉起服务，或在终端运行以下单进程启动命令：</p>
          <div class="tb-cmd-box">${manualCmd}</div>
          <div class="tb-status-actions">
            ${
              canSpawn
                ? '<button type="button" class="tb-host-btn primary" data-action="spawn">一键后台启动本地服务</button>'
                : ''
            }
            <button type="button" class="tb-host-btn" data-action="retry">重新检测连接</button>
            <button type="button" class="tb-host-btn" data-action="copy">复制启动命令</button>
          </div>
        </div>
      </div>
    `;

    stageEl
      .querySelector('[data-action="spawn"]')
      ?.addEventListener('click', async () => {
        const res = silentStartBackendProcess(settings.launcherScriptPath);
        if (!res.started) {
          showMessage(res.error || '启动失败', 5000, 'error');
          return;
        }
        showMessage('已触发后台启动，正在等待服务就绪...', 3000, 'info');
        await connectAndMount(true);
      });

    stageEl
      .querySelector('[data-action="retry"]')
      ?.addEventListener('click', () => {
        void connectAndMount(false);
      });

    stageEl
      .querySelector('[data-action="copy"]')
      ?.addEventListener('click', () => {
        void navigator.clipboard.writeText(manualCmd);
        showMessage('启动命令已复制到剪贴板', 2500, 'info');
      });
  };

  const renderIframe = () => {
    if (disposed) return;
    healthDot.classList.remove('offline');
    const settings = deps.getSettings();
    const { embeddedUrl } = buildWorkbenchUrls(settings.backendUrl, tabData);

    stageEl.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.className = 'tb-plugin-iframe';
    frame.src = embeddedUrl;
    frame.allow = 'clipboard-read; clipboard-write';
    frame.addEventListener('load', () => {
      frame.contentWindow?.focus();
    });
    stageEl.appendChild(frame);
    iframeEl = frame;
  };

  const connectAndMount = async (forceWaitPoll: boolean) => {
    if (disposed) return;
    const settings = deps.getSettings();
    stageEl.innerHTML = `
      <div class="tb-status-card-wrap">
        <div class="tb-status-card">
          <h3>正在连接教材阅读工作台...</h3>
          <p id="tb-boot-progress">正在探测 ${settings.backendUrl}/health ...</p>
        </div>
      </div>
    `;
    const progressEl = stageEl.querySelector('#tb-boot-progress');

    if (forceWaitPoll) {
      for (let i = 1; i <= 20; i++) {
        await new Promise((r) => window.setTimeout(r, 600));
        if (progressEl) {
          progressEl.textContent = `等待本地服务响应 (${i}/20)...`;
        }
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
      if (progressEl) progressEl.textContent = msg;
    });

    if (health.ok) {
      renderIframe();
    } else {
      renderOfflineCard(health.error || '连接被拒绝');
    }
  };

  // 接收 iframe 内部发来的跨窗口宿主指令（外部系统浏览器全屏打开 & 原生定位思源笔记块）
  const handleWindowMessage = (event: MessageEvent) => {
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;
    const payload = event.data as {
      type?: string;
      url?: string;
      blockId?: string;
    };
    if (!payload || typeof payload.type !== 'string') return;

    if (payload.type === 'TB_OPEN_EXTERNAL' && payload.url) {
      openUrlInSystemBrowser(payload.url);
    } else if (payload.type === 'TB_OPEN_SIYUAN_BLOCK' && payload.blockId) {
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
    openUrlInSystemBrowser(externalUrl);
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
