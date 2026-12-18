// 앱 껍데기만 저장해 두는 서비스 워커. 지도·데이터 요청은 늘 네트워크로 간다.
const CACHE = 'map3d-shell-v12';
const SHELL = ['./', './index.html', './css/style.css', './manifest.webmanifest', './icons/icon.svg',
  './js/main.js', './js/geo.js', './js/terrain.js', './js/ground.js', './js/vector.js', './js/categories.js', './js/data.js',
  './js/sun.js', './js/assets.js', './js/types.js', './js/chat.js', './js/overlay.js', './js/pois.js', './js/route.js',
  './js/memos.js', './js/pdf.js', './js/i18n.js', './js/subway.js', './js/busroute.js', './js/streetview.js', './js/flight.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // 네트워크 먼저(새 버전 즉시 반영), 안 되면 저장본
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match('./index.html'))));
});
