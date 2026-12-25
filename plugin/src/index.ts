import {
  confirm,
  getActiveEditor,
  Menu,
  openAssetPicker,
  openTab,
  Plugin,
  Setting,
  showMessage,
  type Custom,
  type IMenuBaseDetail,
} from 'siyuan';
import {
  fetchAvailableBooks,
  fetchPdfPageCount,
  getPlatformScriptHints,
  openUrlInSystemBrowser,
  probeBackendHealth,
} from './healthProbe';
import {
  DEFAULT_SETTINGS,
  parsePdfTargetFromHref,
  STORAGE_NAME,
  type AutoRecognizeMode,
  type PluginSettings,
} from './settings';
import {
  buildWorkbenchUrls,
  mountWorkbenchTab,
  type WorkbenchTabData,
} from './WorkbenchTab';

const TAB_TYPE = 'workbench_tab';
const ICON_ID = 'iconTextbookWorkbench';

const ICON_SVG = `<symbol id="${ICON_ID}" viewBox="0 0 24 24">
  <path fill="currentColor" d="M4 4.5A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v17.5a1.5 1.5 0 0 1-1.5 1.5h-12A2.5 2.5 0 0 1 4 19.5v-15Zm2.5-.5a.5.5 0 0 0-.5.5v12.17c.16-.06.33-.11.5-.14L6.8 16.5H18V4H6.5ZM6 19.5c0 .28.22.5.5.5H18v-1.5H6.5a.5.5 0 0 0-.5.5Zm3.2-11.3h5.6v1.5H9.2V8.2Zm0 3.2h3.8v1.5H9.2v-1.5Z"/>
</symbol>`;

export default class TextbookWorkbenchPlugin extends Plugin {
  private settings: PluginSettings = { ...DEFAULT_SETTINGS };
  private pageCountCache = new Map<string, number>();
  private tabCleanups = new WeakMap<Custom, () => void>();

  private boundOnMenuLink = (e: CustomEvent<IMenuBaseDetail>) =>
    this.handleMenuLink(e);
  private boundOnOpenAsset = (
    e: CustomEvent<{ path: string; action: unknown; event?: MouseEvent }>
  ) => this.handleOpenAsset(e);

  async onload(): Promise<void> {
    // 1. 必须在任何 await 前同步注册图标与 addTab，确保思源重启恢复历史已开页签时能命中模型工厂
    this.addIcons(ICON_SVG);
    const self = this;

    this.addTab({
      type: TAB_TYPE,
      init() {
        const cleanup = mountWorkbenchTab(this, {
          app: self.app,
          getSettings: () => self.settings,
          openSettingsDialog: () => self.openSetting(),
        });
        self.tabCleanups.set(this, cleanup);
      },
      destroy() {
        const cleanup = self.tabCleanups.get(this);
        cleanup?.();
        self.tabCleanups.delete(this);
      },
    });

    // 2. 加载持久化配置并初始化设置面板
    await this.loadPluginSettings();
    this.initSettingPanel();

    // 3. 注册顶栏快捷入口与命令面板快捷键
    const topBarEl = this.addTopBar({
      icon: ICON_ID,
      title: this.i18n.topBarTooltip || '非线性数学教材阅读工作台',
      position: 'right',
      callback: (event) => {
        void this.openTopBarQuickMenu(event);
      },
    });
    if (topBarEl) {
      topBarEl.dataset.testid = 'tb-workbench-topbar';
    }

    this.addCommand({
      langKey: 'openEmptyWorkbench',
      langText: '打开非线性数学教材阅读工作台',
      hotkey: '⌥⇧W',
      callback: () => {
        this.openWorkbenchTab({});
      },
    });

    // 4. 监听思源链接右键菜单、PDF 标注引用右键菜单与资源打开自动识别事件（绝不侵入内置 PDF.js DOM）
    this.eventBus.on('open-menu-link', this.boundOnMenuLink);
    this.eventBus.on('open-menu-fileannotationref', this.boundOnMenuLink);
    this.eventBus.on('open-asset', this.boundOnOpenAsset);
  }

  onLayoutReady(): void {
    // 轻量预热后端教材页数缓存，支撑点击 .pdf 时的同步页数阈值判定
    void this.prewarmBookMetaCache();
  }

  onunload(): void {
    this.eventBus.off('open-menu-link', this.boundOnMenuLink);
    this.eventBus.off('open-menu-fileannotationref', this.boundOnMenuLink);
    this.eventBus.off('open-asset', this.boundOnOpenAsset);
  }

  private async loadPluginSettings(): Promise<void> {
    try {
      const saved = (await this.loadData(STORAGE_NAME)) as Partial<PluginSettings> | null;
      if (saved && typeof saved === 'object') {
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...saved,
        };
      }
    } catch {
      this.settings = { ...DEFAULT_SETTINGS };
    }
  }

  private async savePluginSettings(): Promise<void> {
    await this.saveData(STORAGE_NAME, this.settings);
  }

  private async prewarmBookMetaCache(): Promise<void> {
    const health = await probeBackendHealth(this.settings.backendUrl, 1200);
    if (!health.ok) return;
    const books = await fetchAvailableBooks(this.settings.backendUrl);
    for (const b of books.slice(0, 15)) {
      const count = await fetchPdfPageCount(this.settings.backendUrl, b.pdf);
      if (typeof count === 'number') {
        this.pageCountCache.set(b.pdf, count);
      }
    }
  }

  public openWorkbenchTab(data: WorkbenchTabData): void {
    const fileName = data.pdf
      ? data.pdf.split('/').pop()?.replace(/\.pdf$/i, '') || '教材工作台'
      : '教材阅读工作台';

    openTab({
      app: this.app,
      custom: {
        id: this.name + TAB_TYPE,
        icon: ICON_ID,
        title: `📖 ${fileName}`,
        data,
      },
      openNewTab: false,
    });
  }

  /**
   * 右键 .pdf 链接或 PDF 标注引用时注入「在教材工作台打开」菜单项
   */
  private handleMenuLink(event: CustomEvent<IMenuBaseDetail>): void {
    const detail = event.detail;
    if (!detail?.element || !detail?.menu) return;

    const rawHref =
      detail.element.getAttribute('data-href') ||
      detail.element.getAttribute('href') ||
      detail.element.getAttribute('data-id') ||
      '';
    const parsed = parsePdfTargetFromHref(rawHref);
    if (!parsed) return;

    const docId = detail.protyle?.block?.rootID || undefined;

    detail.menu.addItem({
      icon: ICON_ID,
      label: this.i18n.openInWorkbench || '在教材工作台打开',
      click: () => {
        this.openWorkbenchTab({
          pdf: parsed.pdf,
          page: parsed.page,
          docId,
        });
      },
    });

    detail.menu.addItem({
      icon: 'iconGlobal',
      label: '在外部浏览器全屏打开教材工作台',
      click: () => {
        const { externalUrl } = buildWorkbenchUrls(this.settings.backendUrl, {
          pdf: parsed.pdf,
          page: parsed.page,
          docId,
        });
        openUrlInSystemBrowser(externalUrl);
      },
    });
  }

  /**
   * 自动识别规则：当点击位于指定教材笔记本下，或页数 >= 阈值 (默认 50 页) 的 PDF 资源时自动提示/打开
   * 注：按住 Shift 点击可临时跳过此规则，使用思源默认方式打开
   */
  private handleOpenAsset(
    event: CustomEvent<{ path: string; action: unknown; event?: MouseEvent }>
  ): void {
    if (this.settings.autoRecognizeMode === 'off') return;
    if (event.detail?.event?.shiftKey) return;

    const parsed = parsePdfTargetFromHref(event.detail?.path);
    if (!parsed) return;

    const activeEditor = getActiveEditor(false);
    const docId = activeEditor?.protyle?.block?.rootID || undefined;
    const notebookId = activeEditor?.protyle?.notebookId || '';

    const matchedByNotebook = this.matchesTextbookNotebook(notebookId);
    const cachedPages = this.pageCountCache.get(parsed.pdf);
    const threshold = Math.max(1, this.settings.minPagesThreshold || 50);
    const matchedByCachedPages =
      typeof cachedPages === 'number' && cachedPages >= threshold;

    if (matchedByNotebook || matchedByCachedPages) {
      if (this.settings.autoRecognizeMode === 'auto_open') {
        event.preventDefault();
        this.openWorkbenchTab({
          pdf: parsed.pdf,
          page: parsed.page,
          docId,
        });
        return;
      }

      // prompt 模式：不强行劫持，弹出轻量确认框一键切入工作台
      const reason = matchedByNotebook
        ? '位于已配置的教材笔记本下'
        : `共 ${cachedPages} 页（≥ ${threshold} 页阈值）`;
      confirm(
        '检测到数理教材 PDF',
        `文件「${parsed.pdf}」${reason}，是否在「非线性数学教材阅读工作台」中打开以获得光学切片与回跳栈体验？`,
        () => {
          this.openWorkbenchTab({
            pdf: parsed.pdf,
            page: parsed.page,
            docId,
          });
        }
      );
      return;
    }

    // 若尚未缓存页数，后台异步探测一次页数并缓存，命中阈值时友好提示
    if (typeof cachedPages !== 'number') {
      void fetchPdfPageCount(this.settings.backendUrl, parsed.pdf).then(
        (pages) => {
          if (typeof pages !== 'number') return;
          this.pageCountCache.set(parsed.pdf, pages);
          if (pages >= threshold) {
            // 注：异步探测回调阶段同步 event.preventDefault() 已过时机，首次未命中缓存时可能已同时触发宿主默认打开；
            // 页数现已写入 pageCountCache，下次点击即可在同步阶段直接拦截。此处按用户配置对齐 auto_open 与 prompt 行为：
            if (this.settings.autoRecognizeMode === 'auto_open') {
              this.openWorkbenchTab({
                pdf: parsed.pdf,
                page: parsed.page,
                docId,
              });
              return;
            }
            confirm(
              `检测到长篇教材 PDF (${pages} 页)`,
              `「${parsed.pdf}」超过 ${threshold} 页阈值，是否切换到「非线性数学教材阅读工作台」标签页打开？`,
              () => {
                this.openWorkbenchTab({
                  pdf: parsed.pdf,
                  page: parsed.page,
                  docId,
                });
              }
            );
          }
        }
      );
    }
  }

  private matchesTextbookNotebook(notebookId: string): boolean {
    const rawKeywords = (this.settings.notebookKeywords || '').trim();
    if (!rawKeywords || !notebookId) return false;
    const keywords = rawKeywords
      .split(/[,，;；]/)
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length === 0) return false;

    const notebooks = window.siyuan?.notebooks || [];
    const nb = notebooks.find((n: { id: string; name: string }) => n.id === notebookId);
    const nbName = (nb?.name || '').toLowerCase();
    const nbIdLow = notebookId.toLowerCase();

    return keywords.some((kw) => nbIdLow.includes(kw) || nbName.includes(kw));
  }

  /**
   * 顶栏按钮快捷菜单：扫描当前文档 PDF 链接 + 列出可用教材库 + 资源选择器 + 插件设置
   */
  private async openTopBarQuickMenu(event: MouseEvent): Promise<void> {
    const activeEditor = getActiveEditor(false);
    const docId = activeEditor?.protyle?.block?.rootID || undefined;

    // 扫描当前可见文档中的 .pdf 链接（仅读取当前文档链接属性，绝不触碰内置 PDF.js DOM）
    const docPdfs = new Map<string, { pdf: string; page?: number; text: string }>();
    const wysiwygEl = activeEditor?.protyle?.wysiwyg?.element;
    if (wysiwygEl) {
      wysiwygEl
        .querySelectorAll<HTMLElement>('[data-type~="a"], [data-type~="file-annotation-ref"]')
        .forEach((el) => {
          const href =
            el.getAttribute('data-href') || el.getAttribute('data-id') || '';
          const parsed = parsePdfTargetFromHref(href);
          if (parsed && !docPdfs.has(parsed.pdf)) {
            docPdfs.set(parsed.pdf, {
              ...parsed,
              text: (el.textContent || '').trim() || parsed.pdf,
            });
          }
        });
    }

    const health = await probeBackendHealth(this.settings.backendUrl, 1200);
    const libraryBooks = health.ok
      ? await fetchAvailableBooks(this.settings.backendUrl)
      : [];

    const menu = new Menu('tb-workbench-topbar-menu');

    menu.addItem({
      icon: ICON_ID,
      label: '打开教材阅读工作台页签',
      click: () => {
        this.openWorkbenchTab({ docId });
      },
    });

    menu.addItem({
      icon: 'iconFolder',
      label: '从思源资源库选择 PDF 打开...',
      click: async () => {
        const picked = await openAssetPicker({ exts: ['pdf'] });
        if (picked?.path) {
          this.openWorkbenchTab({ pdf: picked.path, docId });
        }
      },
    });

    if (docPdfs.size > 0) {
      menu.addSeparator({});
      for (const item of docPdfs.values()) {
        menu.addItem({
          icon: 'iconPDF',
          label: `当前文档: ${item.text}`,
          click: () => {
            this.openWorkbenchTab({
              pdf: item.pdf,
              page: item.page,
              docId,
            });
          },
        });
      }
    }

    if (libraryBooks.length > 0) {
      menu.addSeparator({});
      for (const book of libraryBooks.slice(0, 10)) {
        const tag = book.source === 'assets' ? '思源' : '样本';
        menu.addItem({
          icon: 'iconBook',
          label: `[${tag}] ${book.name} (${book.size_mb}MB)`,
          click: () => {
            this.openWorkbenchTab({ pdf: book.pdf, docId });
          },
        });
      }
    }

    menu.addSeparator({});
    menu.addItem({
      icon: 'iconGlobal',
      label: '在外部浏览器全屏打开工作台',
      click: () => {
        const { externalUrl } = buildWorkbenchUrls(this.settings.backendUrl, {
          docId,
        });
        openUrlInSystemBrowser(externalUrl);
      },
    });

    menu.addItem({
      icon: 'iconSettings',
      label: `工作台插件设置 (${health.ok ? '服务在线' : '服务未启动'})`,
      click: () => {
        this.openSetting();
      },
    });

    const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    menu.open({
      x: rect ? rect.right : event.clientX,
      y: rect ? rect.bottom : event.clientY,
      isLeft: true,
    });
  }

  private initSettingPanel(): void {
    this.setting = new Setting({
      confirmCallback: () => {
        void this.savePluginSettings().then(() => {
          showMessage('教材工作台插件配置已保存', 2500, 'info');
        });
      },
    });

    this.setting.addItem({
      title: '本地工作台服务地址',
      description: '默认 http://127.0.0.1:8765（FastAPI 单进程托管 API 与前端）',
      createActionElement: () => {
        const input = document.createElement('input');
        input.className = 'b3-text-field fn__size200';
        input.value = this.settings.backendUrl;
        input.addEventListener('change', () => {
          this.settings.backendUrl =
            input.value.trim() || DEFAULT_SETTINGS.backendUrl;
        });
        return input;
      },
    });

    this.setting.addItem({
      title: '服务未启动时自动后台拉起',
      description: '打开工作台页签前探测 /health，未运行时通过下方脚本静默启动',
      createActionElement: () => {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'b3-switch fn__flex-center';
        checkbox.checked = this.settings.autoStartBackend;
        checkbox.addEventListener('change', () => {
          this.settings.autoStartBackend = checkbox.checked;
        });
        return checkbox;
      },
    });

    const scriptHints = getPlatformScriptHints();
    this.setting.addItem({
      title: '后台静默启动脚本路径',
      description: scriptHints.settingDescription,
      createActionElement: () => {
        const input = document.createElement('input');
        input.className = 'b3-text-field fn__size200';
        input.placeholder = scriptHints.settingPlaceholder;
        input.value = this.settings.launcherScriptPath;
        input.addEventListener('change', () => {
          this.settings.launcherScriptPath =
            input.value.trim() || DEFAULT_SETTINGS.launcherScriptPath;
        });
        return input;
      },
    });

    this.setting.addItem({
      title: '长篇教材 PDF 自动识别模式',
      description: '满足页数阈值或位于指定教材笔记本时触发（按住 Shift 点击可临时跳过）',
      createActionElement: () => {
        const select = document.createElement('select');
        select.className = 'b3-select fn__size200';
        select.innerHTML = `
          <option value="prompt">弹窗提示是否在工作台打开 (推荐)</option>
          <option value="auto_open">直接在教材工作台页签打开</option>
          <option value="off">关闭自动识别（仅右键菜单/顶栏打开）</option>
        `;
        select.value = this.settings.autoRecognizeMode;
        select.addEventListener('change', () => {
          this.settings.autoRecognizeMode = select.value as AutoRecognizeMode;
        });
        return select;
      },
    });

    this.setting.addItem({
      title: '自动识别页数阈值',
      description: '当 PDF 页数大于等于该值时判定为教材（默认 50 页）',
      createActionElement: () => {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.className = 'b3-text-field fn__size200';
        input.value = String(this.settings.minPagesThreshold);
        input.addEventListener('change', () => {
          const val = parseInt(input.value, 10);
          this.settings.minPagesThreshold =
            !Number.isNaN(val) && val >= 1 ? val : 50;
        });
        return input;
      },
    });

    this.setting.addItem({
      title: '指定教材笔记本关键词（可选）',
      description: '逗号分隔的笔记本名称或 ID（如：期末复习,数学），命中时优先识别为教材',
      createActionElement: () => {
        const input = document.createElement('input');
        input.className = 'b3-text-field fn__size200';
        input.placeholder = '例如：期末复习,数学教材';
        input.value = this.settings.notebookKeywords;
        input.addEventListener('change', () => {
          this.settings.notebookKeywords = input.value.trim();
        });
        return input;
      },
    });
  }
}
