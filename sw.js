// Leitura sem internet: guarda os arquivos do site. Com conexão, a rede vem sempre primeiro — ninguém fica numa versão antiga.
// Dados da conta não passam por aqui (ver src/services/guardado.js).
const CACHE = 'slope-v1', ESPERA = 5000;
const guarda = async (c, url) => { try { const r = await fetch(url, { cache: 'no-cache' }); if (r.ok) await c.put(url, r); } catch { /* fica para a próxima visita */ } };

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), pagina = await fetch('index.html', { cache: 'no-cache' });
  if (!pagina.ok) throw new Error('index.html');
  const html = await pagina.clone().text(); await c.put('index.html', pagina);
  const lista = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="(?!https?:|data:)([^"#]+)"/g)].map(m => m[1]);
  const depois = /<!-- depois: ([^>]*?) -->/.exec(html)?.[1].split(' ') || [];
  await Promise.all([...new Set([...lista, ...depois, 'landing.html'])].map(u => guarda(c, u)));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('slope-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== 'GET' || u.origin !== location.origin || /^\/(api\/|health$)/.test(u.pathname) || q.headers.has('range')) return;
  const chave = u.origin + u.pathname; // ?x=1 e #ver=... são a mesma página
  e.respondWith((async () => {
    const c = await caches.open(CACHE), rede = fetch(q).then(r => { if (r.ok && r.type === 'basic' && !r.redirected) e.waitUntil(c.put(chave, r.clone())); return r; });
    const copia = await c.match(chave);
    if (!copia) return rede.catch(async err => { if (q.mode === 'navigate') { const p = await c.match(u.pathname === '/' ? 'landing.html' : 'index.html'); if (p) return p; } throw err; });
    rede.catch(() => {}); // rede lenta demais conta como sem rede
    return Promise.race([rede, new Promise((_, no) => setTimeout(no, ESPERA))]).catch(() => copia);
  })());
});
