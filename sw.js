// Pellicule : l'appli s'ouvre même sans réseau, les affiches déjà vues restent en cache.
const SHELL = 'pellicule-shell-v4';
const IMGS = 'pellicule-img-v1';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'apple-touch-icon.png', 'favicon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== IMGS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trimImages() {
  const c = await caches.open(IMGS);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - 600))) await c.delete(k);
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Appli : réseau d'abord (pour recevoir les mises à jour), cache si hors ligne.
  if (url.origin === location.origin) {
    // « no-cache » : on redemande toujours au site s'il y a du neuf (sinon le navigateur garde l'ancienne version 10 min).
    e.respondWith(fetch(url.href, { cache: 'no-cache' }).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
    return;
  }
  // Affiches et polices : cache d'abord.
  if (url.hostname === 'image.tmdb.org' || url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') {
    e.respondWith(caches.open(IMGS).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); trimImages(); }
      return r;
    }));
  }
});
