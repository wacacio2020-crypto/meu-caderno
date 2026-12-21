/* Meu Caderno — funciona offline como aplicativo.
   Página principal e version.json: rede primeiro (o aviso de nova
   versão continua funcionando). Arquivos do aplicativo: cache
   primeiro, atualizando em segundo plano. */
const CACHE = 'meu-caderno-2026-12-21-5';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './firebase-config.js', './firebase-adapter.js', './cloud-ui.js', './ponte.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Preserva as cópias offline do Drive e o leitor de PDF (PDF.js):
      // atualizar o aplicativo não pode apagar anexo já baixado neste aparelho.
      .then((keys) => Promise.all(keys
        .filter((k) => k !== CACHE && k !== 'meu-caderno-drive-v1' && k !== 'meu-caderno-pdfjs-v1')
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Leitor de PDF (PDF.js no CDN): cache primeiro, para abrir PDF
  // offline depois da primeira vez. Só esse CDN; Firebase/Google
  // continuam direto na rede.
  if (url.origin === 'https://cdn.jsdelivr.net' && url.pathname.includes('/pdfjs-dist@')) {
    event.respondWith(
      caches.open('meu-caderno-pdfjs-v1').then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) {
          try { await cache.put(req, res.clone()); } catch (_) {}
        }
        return res;
      })
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // Firebase/Google: direto na rede

  const networkFirst = req.mode === 'navigate' ||
    url.pathname.endsWith('/') || url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/version.json') || url.pathname.endsWith('/sw.js');

  if (networkFirst) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      const refresh = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || refresh;
    })
  );
});
