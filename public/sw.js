// public/sw.js — TT-Manager v14.4 PWA Service Worker
// - HTML/페이지 탐색은 네트워크 우선(배포 즉시 최신 버전 반영)
// - 동일 출처 정적 리소스(아이콘·JS/CSS 번들)는 Stale-While-Revalidate 캐시
// - Firebase/Firestore 등 외부 API 통신은 일체 가로채지 않아 실시간 동기화 100% 보장

const CACHE_NAME = 'tt-manager-pwa-v14-4-0';
const CORE_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          CORE_SHELL.map((url) =>
            cache.add(url).catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('tt-manager-pwa-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // 외부 출처(Firebase, CDN 등) 및 서비스 워커 자체는 브라우저 기본 처리
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  // 1) HTML 탐색 요청 & /manual.html: 네트워크 우선 (최신 배포 즉시 반영)
  const acceptHeader = req.headers.get('accept') || '';
  if (req.mode === 'navigate' || acceptHeader.includes('text/html') || url.pathname === '/manual.html') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && url.pathname !== '/manual.html') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/')))
    );
    return;
  }

  // 2) 동일 출처 정적 자산 (/_expo/static/, /icons/, /manifest.webmanifest 등): Stale-While-Revalidate
  const isStaticAsset =
    url.pathname.startsWith('/_expo/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    /\.(?:js|css|png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const networkPromise = fetch(req)
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkPromise;
        })
      )
    );
  }
});
