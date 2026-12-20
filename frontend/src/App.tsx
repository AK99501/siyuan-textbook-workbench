import React, { useEffect } from 'react';
import { TopJumpBar } from './components/TopJumpBar';
import { LeftDrawer } from './components/LeftDrawer';
import { PdfViewer } from './components/PdfViewport/PdfViewer';
import { WorkbenchPanel } from './components/RightWorkbench/WorkbenchPanel';
import { useReaderStore } from './store/useReaderStore';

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
