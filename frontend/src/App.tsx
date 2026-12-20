import React, { useEffect } from 'react';
import { TopJumpBar } from './components/TopJumpBar';
import { LeftDrawer } from './components/LeftDrawer';
import { PdfViewer } from './components/PdfViewport/PdfViewer';
import { WorkbenchPanel } from './components/RightWorkbench/WorkbenchPanel';
import { useReaderStore } from './store/useReaderStore';
import {
  isEmbeddedInSiyuan,
  navigateToSiyuanBlock,
} from './utils/hostBridge';

export const App: React.FC = () => {
  const { initLibrary, requestScrollTo } = useReaderStore();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pdfParam = params.get('pdf');
    const pageParam = params.get('page');

    void initLibrary(pdfParam).then(() => {
      if (pageParam) {
        const p = parseInt(pageParam, 10);
        if (!Number.isNaN(p) && p >= 1) {
          window.setTimeout(() => {
            requestScrollTo({ page: p, destY: 0 });
          }, 150);
        }
      }
    });
  }, [initLibrary, requestScrollTo]);

  // Phase 3: 内嵌于思源标签页时，隔离键盘快捷键事件防止冒泡冲突，并接管思源双链点击
  useEffect(() => {
    const embedded = isEmbeddedInSiyuan();

    const stopKeyLeak = (e: KeyboardEvent) => {
      if (!embedded) return;
      // 阻止事件向父窗口穿透，避免触发思源全局快捷键
      e.stopPropagation();
    };

    const handleRefLinkClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement | null)?.closest(
        'a.md-siyuan-ref'
      ) as HTMLAnchorElement | null;
      if (!target) return;
      const blockId = target.getAttribute('data-block-id');
      if (blockId && embedded) {
        e.preventDefault();
        e.stopPropagation();
        navigateToSiyuanBlock(blockId);
      }
    };

    window.addEventListener('keydown', stopKeyLeak, false);
    window.addEventListener('keyup', stopKeyLeak, false);
    document.addEventListener('click', handleRefLinkClick);

    return () => {
      window.removeEventListener('keydown', stopKeyLeak, false);
      window.removeEventListener('keyup', stopKeyLeak, false);
      document.removeEventListener('click', handleRefLinkClick);
    };
  }, []);

  return (
    <div className="workbench-shell">
      <TopJumpBar />
      <div className="workbench-main-columns">
        <LeftDrawer />
        <PdfViewer />
        <WorkbenchPanel />
      </div>
    </div>
  );
};

export default App;
