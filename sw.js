// Service worker: guarda a app em cache para funcionar offline.
const CACHE = 'wanderboard-v20';
const FILES = ['./', 'index.html', 'manifest.json', 'icon.svg', 'style.css', 'config.js', 'app.js', 'sync.js', 'guide.js', 'life.js', 'boardmap.js', 'booking.js', 'importer.js', 'lib/leaflet.js', 'lib/leaflet.css'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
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
// Rede primeiro (para receber atualizações), cache se estiver offline.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
