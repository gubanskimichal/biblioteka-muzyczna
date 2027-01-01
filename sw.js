/* Biblioteka muzyczna – service worker (praca offline). Przy każdej zmianie plików podbij CACHE. */
const CACHE = 'biblioteka-v3.3.0';
const COVERS = 'biblioteka-okladki';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'karty.js', 'widoki.js', 'narzedzia.js', 'szukanie.js', 'zxing.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== COVERS).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // okładki zostają w urządzeniu, widać je bez internetu
  if (u.hostname.endsWith('.dzcdn.net') || u.hostname === 'coverartarchive.org' && /front|\.jpg|\.png/.test(u.pathname) || u.hostname.endsWith('archive.org') && /\.(jpg|png)$/.test(u.pathname)) {
    if (e.request.destination !== 'image') return;
    e.respondWith(caches.open(COVERS).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; }))));
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // API idzie zawsze do sieci
  // no-cache: zawsze pytaj serwer o nową wersję (GitHub pozwala przeglądarce trzymać pliki 10 minut)
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
