/* Meu Caderno — funciona offline como aplicativo.
   Atualização (2026-12-29-4): página, version.json e os arquivos do
   aplicativo (js/css/json) são REDE PRIMEIRO, sem usar cache HTTP —
   versão nova publicada entra ao fechar/abrir, sem ficar presa na
   cópia velha guardada no aparelho. Sem internet, cai para a cópia
   guardada (offline continua). Ícones: cache primeiro. */
const CACHE = 'meu-caderno-2026-12-29-4';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './store.js?v=20261229-1', './firebase-config.js?v=20261228-1', './firebase-adapter.js?v=20261228-6',
  './cloud-ui.js?v=20261228-6', './ponte.js?v=20261229-1'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // cache:'reload' ignora o cache HTTP do navegador (ponte.js e
      // cia. têm max-age no servidor): a cópia guardada é a nova de
      // verdade, nunca a velha. Um arquivo falhar não cancela os outros.
      .then((cache) => Promise.all(CORE.map((u) =>
        cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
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
  // Rotas reservadas do Firebase Hosting/Auth (/__/auth/handler e
  // afins) NUNCA passam pelo service worker: se a página de login do
  // Google falhar ao carregar, o navegador mostra o erro de verdade
  // em vez de receber uma cópia do próprio caderno no lugar dela
  // (era isso que fazia a tela do PIN aparecer dentro da janela do
  // Google e o login nunca concluir).
  if (url.pathname.startsWith('/__/')) return;

  // Rede primeiro para tudo que é o aplicativo (página e arquivos):
  // com internet, é sempre a versão publicada; sem internet, a cópia
  // guardada abre o caderno do mesmo jeito.
  const networkFirst = req.mode === 'navigate' ||
    /\.(html|js|css|json|webmanifest)$/.test(url.pathname) ||
    url.pathname.endsWith('/');

  if (networkFirst) {
    event.respondWith(
      fetch(req.mode === 'navigate' ? req : new Request(req, { cache: 'no-store' }))
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          // Offline: cópia exata; se o ?v= mudou, a cópia anterior do
          // mesmo arquivo serve para abrir (nunca tela em branco).
          const hit = await caches.match(req) ||
            await caches.match(req, { ignoreSearch: true });
          if (hit) return hit;
          // Cópia do app só para a própria página do caderno: qualquer
          // outra navegação offline mostra o erro do navegador, nunca
          // o caderno disfarçado de outra página.
          if (req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
            const shell = await caches.match('./index.html', { ignoreSearch: true });
            if (shell) return shell;
          }
          throw new Error('offline sem cópia guardada');
        })
    );
    return;
  }

  // Ícones e demais arquivos parados: cache primeiro, atualizando atrás.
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
