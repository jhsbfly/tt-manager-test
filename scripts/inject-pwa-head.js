// scripts/inject-pwa-head.js
// expo export -p web 빌드 직후 생성되는 dist/index.html에 PWA·iOS 메타 태그를 자동 주입하고
// public/ 내 PWA 정적 파일(manifest.webmanifest, sw.js, icons/*) 존재 여부를 보장합니다.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const PUBLIC_DIR = path.join(ROOT, 'public');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');

const PWA_HEAD_TAGS = [
  '  <!-- TT-Manager PWA & iOS Home Screen Meta Tags -->',
  '  <meta name="theme-color" content="#0F172A" />',
  '  <meta name="mobile-web-app-capable" content="yes" />',
  '  <meta name="apple-mobile-web-app-capable" content="yes" />',
  '  <meta name="apple-mobile-web-app-status-bar-style" content="default" />',
  '  <meta name="apple-mobile-web-app-title" content="탁구대진표" />',
  '  <link rel="manifest" href="/manifest.webmanifest" />',
  '  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />',
  '  <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />',
].join('\n');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

if (!fs.existsSync(INDEX_HTML)) {
  console.error('[inject-pwa-head] dist/index.html not found. Skipping.');
  process.exit(0);
}

let html = fs.readFileSync(INDEX_HTML, 'utf8');
if (!html.includes('manifest.webmanifest')) {
  if (html.includes('</head>')) {
    html = html.replace('</head>', `${PWA_HEAD_TAGS}\n</head>`);
    fs.writeFileSync(INDEX_HTML, html, 'utf8');
    console.log('[inject-pwa-head] Injected PWA meta tags into dist/index.html');
  } else {
    console.warn('[inject-pwa-head] </head> tag not found in dist/index.html');
  }
} else {
  console.log('[inject-pwa-head] PWA tags already present in dist/index.html');
}

// Ensure manifest, sw.js, and icons are copied to dist/ even if Expo skips hidden/custom files
['manifest.webmanifest', 'sw.js', 'icons'].forEach((rel) => {
  const srcPath = path.join(PUBLIC_DIR, rel);
  const destPath = path.join(DIST_DIR, rel);
  if (fs.existsSync(srcPath)) {
    copyRecursive(srcPath, destPath);
  }
});
console.log('[inject-pwa-head] Verified PWA assets in dist/');
