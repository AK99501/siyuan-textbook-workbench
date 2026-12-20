import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pdfjsDistDir = path.resolve(__dirname, 'node_modules', 'pdfjs-dist');

/**
 * 为 pdfjs-dist 本地离线提供 cmaps/*.bcmap 与 standard_fonts/*（支持 XeLaTeX / Adobe-GB1 CID 中文字体）
 * 开发态直接按需映射 node_modules/pdfjs-dist，构建态自动拷贝至 dist/pdfjs/，零外部 CDN 且不污染源码仓库。
 */
function pdfjsOfflineAssetsPlugin(): Plugin {
  const subDirs = ['cmaps', 'standard_fonts'] as const;

  return {
    name: 'pdfjs-offline-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const rawUrl = (req.url || '').split('?')[0].replace(/^\/+/, '');
        const normalized = path.posix.normalize(rawUrl);
        if (
          normalized.startsWith('..') ||
          !subDirs.some((d) => normalized.startsWith(`${d}/`))
        ) {
          next();
          return;
        }
        const filePath = path.join(pdfjsDistDir, normalized);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const outPdfjsDir = path.resolve(__dirname, 'dist', 'pdfjs');
      for (const sub of subDirs) {
        const srcDir = path.join(pdfjsDistDir, sub);
        const dstDir = path.join(outPdfjsDir, sub);
        if (fs.existsSync(srcDir)) {
          fs.mkdirSync(dstDir, { recursive: true });
          fs.cpSync(srcDir, dstDir, { recursive: true });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsOfflineAssetsPlugin()],
  cacheDir: '../.cache/vite',
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
});
