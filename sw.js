// Garde l'appli disponible sans réseau. Changer le numéro à chaque mise en ligne.
const CACHE = 'vivadex-v13';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
// Carte et polices : gardées dès la première ouverture (les mêmes adresses que dans index.html).
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
const LIBS = [CDN + 'leaflet.min.css', CDN + 'leaflet.min.js'];
const FONTS = 'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Lilita+One&family=Nunito:wght@400;600;800&display=swap';

async function extras(c) {
  await Promise.all(LIBS.map(u => c.add(u).catch(() => {})));
  try {
    const r = await fetch(FONTS), css = await r.clone().text();
    await c.put(FONTS, r);
    // Seulement l'alphabet latin, pour ne pas télécharger toutes les langues.
    const f = new Set([...css.matchAll(/\/\* latin \*\/[^}]*?url\((https:[^)]+)\)/g)].map(m => m[1]));
    await Promise.all([...f].map(u => c.add(u).catch(() => {})));
  } catch {}
}
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
    await extras(c);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('vivadex-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const keep = (req, r) => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); } return r; };
// Fichiers de l'appli : réseau d'abord pour avoir les mises à jour, mais pas plus de 3 s (réseau faible en forêt).
async function own(req, u) {
  const saved = await caches.match(req, { ignoreSearch: true, ignoreVary: true }) || (req.mode === 'navigate' ? await caches.match('index.html') : null);
  const net = fetch(req.url, { cache: 'no-cache' }).then(r => u.search ? r : keep(req, r));
  if (!saved) return net;
  net.catch(() => {});
  return Promise.race([net.then(r => r.ok ? r : saved), new Promise(r => setTimeout(() => r(saved), 3000))]).catch(() => saved);
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !/^https?:$/.test(u.protocol)) return;
  // Jamais de cache pour l'IA, Wikipédia et les tuiles de carte.
  if (/googleapis\.com$|wikipedia\.org$|tile\.openstreetmap\.org$/.test(u.hostname) && !u.hostname.startsWith('fonts.')) return;
  if (u.origin === location.origin) {
    if (u.pathname.includes('/tests/')) return;
    e.respondWith(own(e.request, u));
  } else e.respondWith(caches.match(e.request, { ignoreVary: true }).then(hit => hit || fetch(e.request).then(r => keep(e.request, r))));
});
