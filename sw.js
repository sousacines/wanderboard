// Service worker: guarda a app em cache para funcionar offline.
const CACHE = 'wanderboard-v33';
const FILES = ['./', 'index.html', 'manifest.json', 'icon.svg', 'style.css', 'extra.css', 'theme.js', 'config.js', 'capture.js', 'preview.js', 'trash.js', 'app.js', 'mobile.js', 'sync.js', 'guide.js', 'share.js', 'boardmap.js', 'booking.js', 'trip-core.js', 'tripfile.js', 'trips.js', 'lib/leaflet.js', 'lib/leaflet.css',
  'lib/images/layers.png', 'lib/images/layers-2x.png', 'lib/images/marker-icon.png', 'lib/images/marker-icon-2x.png', 'lib/images/marker-shadow.png'];
// fotografias dos pins usadas nas viagens: ficam guardadas para o roteiro as mostrar sem rede (as 800 mais recentes)
const PINS = 'wanderboard-pins';
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).hostname !== 'i.pinimg.com') return;
  e.respondWith((async () => {
    const c = await caches.open(PINS), hit = await c.match(e.request.url); if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok || r.type === 'opaque') e.waitUntil(c.put(e.request.url, r.clone()).then(async () => { const ks = await c.keys(); await Promise.all(ks.slice(0, Math.max(0, ks.length - 800)).map(k => c.delete(k))); }).catch(() => {}));
    return r;
  })());
});
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== PINS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Partilhar para a app (Android): guarda o que chegou e abre a app, que o põe na Caixa de entrada.
function shareDB() {
  return new Promise((res, rej) => { const r = indexedDB.open('wanderboard-share', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('q', { autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'POST' || u.origin !== location.origin || !u.pathname.endsWith('/share')) return;
  e.respondWith((async () => {
    try {
      const f = await e.request.formData();
      const entry = { title: f.get('title') || '', text: f.get('text') || '', url: f.get('url') || '', files: f.getAll('files').filter(x => x && x.size), at: Date.now() };
      const db = await shareDB();
      await new Promise((res, rej) => { const tx = db.transaction('q', 'readwrite'); tx.objectStore('q').add(entry); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    } catch (err) { console.warn('share', err); }
    return Response.redirect('./?shared=1', 303);
  })());
});
// Cópia local primeiro: a app abre logo, sem rede ou com rede fraca.
// As versões novas chegam todas juntas numa cache nova: em cada publicação é preciso mudar o número de CACHE.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
