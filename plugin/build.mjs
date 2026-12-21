import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');

fs.mkdirSync(path.join(distDir, 'i18n'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'index.ts')],
  bundle: true,
  outfile: path.join(distDir, 'index.js'),
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  external: ['siyuan', 'electron', 'child_process', 'fs', 'path'],
  sourcemap: false,
  minify: false,
});

for (const file of [
  'plugin.json',
  'README.md',
  'README_en_US.md',
  'icon.png',
  'preview.png',
]) {
  const srcFile = path.join(__dirname, file);
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(distDir, file));
  }
}

fs.copyFileSync(
  path.join(__dirname, 'src', 'index.css'),
  path.join(distDir, 'index.css')
);

for (const langFile of fs.readdirSync(path.join(__dirname, 'i18n'))) {
  fs.copyFileSync(
    path.join(__dirname, 'i18n', langFile),
    path.join(distDir, 'i18n', langFile)
  );
}

console.log('[plugin build] Successfully built dist/ ->', distDir);
