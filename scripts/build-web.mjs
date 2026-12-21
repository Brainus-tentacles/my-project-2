import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const platformArg = args.find((a) => a.startsWith('--platform='))?.split('=')[1] || 'web';
const outArg = args.find((a) => a.startsWith('--out='))?.split('=')[1] || '';

const PLATFORM_MANIFESTS = {
  desktop: path.join(rootDir, 'desktop', 'platform.json'),
  android: path.join(rootDir, 'android-app', 'platform.json'),
  ios: path.join(rootDir, 'ios-app', 'platform.json')
};

const validPlatforms = new Set(['web', 'desktop', 'android', 'ios']);
const platform = validPlatforms.has(platformArg) ? platformArg : 'web';

const outDir = outArg
  ? path.resolve(rootDir, outArg)
  : platform === 'web'
    ? path.join(rootDir, 'www')
    : path.join(rootDir, 'dist', platform);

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

// Inject independent platform identity manifest into bundle
let platformMeta = {
  platform: 'web',
  appName: 'JSI FieldOps Web',
  appId: 'com.johnstonssurveying.fieldops.web',
  version: '1.0.0',
  syncGroupId: 'jsi-fieldops-sync-v1',
  syncProtocolVersion: 2,
  runtime: 'pwa'
};
const manifestPath = PLATFORM_MANIFESTS[platform];
if (manifestPath && fs.existsSync(manifestPath)) {
  platformMeta = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}
platformMeta.builtAt = new Date().toISOString();
fs.writeFileSync(path.join(outDir, 'platform-config.json'), JSON.stringify(platformMeta, null, 2));

console.log(`[build:${platform}] Bundled independent ${platform} app (${platformMeta.appId}) into ${outDir}`);
