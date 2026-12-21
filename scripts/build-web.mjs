import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'www');

const COPY_ITEMS = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'assets',
  'styles',
  'src'
];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const item of COPY_ITEMS) {
  const src = path.join(rootDir, item);
  const dst = path.join(outDir, item);
  if (!fs.existsSync(src)) {
    console.warn(`[build:web] Skipping missing path: ${item}`);
    continue;
  }
  fs.cpSync(src, dst, { recursive: true });
}

console.log(`[build:web] Bundled web app into ${outDir}`);
