// Tradução para o inglês dos textos que não passam por window.t: módulos de econometria, antitruste e
// crédito, mensagens do servidor, gráficos, relatórios e planilhas. O português é a fonte; a versão em
// inglês é aplicada na saída (tela, canvas, arquivo), sem tocar na lógica dos módulos.

let dict = null, tpl = [], cache = new Map(), observer = null;

export const isEn = () => localStorage.getItem('slope-lang') === 'en';
const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function load() {
  if (dict) return;
  const { D, T } = await import('./en-dict.js');
  dict = new Map(Object.entries(D));
  // Modelos mais específicos primeiro; o maior trecho fixo serve de filtro rápido
  tpl = T.map(([pt, out]) => {
    const parts = pt.split(/\{\d+\}/), key = parts.reduce((a, b) => (b.length > a.length ? b : a), '');
    return { re: new RegExp('^' + parts.map(rx).join('([\\s\\S]*?)') + '$'), key, out, w: parts.join('').length, loose: parts.join('').replace(/[^\p{L}]/gu, '').length < 4 };
  }).filter(t => t.key.trim()).sort((a, b) => b.w - a.w);
}

// Só números: vírgula decimal vira ponto. "1,234" é milhar, que já vem no formato do idioma
const NUM = /^[\s<>≤≥=~±(−-]*(?:0,\d+|\d+,(?:\d{1,2}|\d{4,}))(?:%|×)?[\s)]*$/;
const RANGE = /^([−-]?[\d.,]+%?) a ([−-]?[\d.,]+%?)$/;

// Nomes de coluna dados pelo usuário nunca são traduzidos, nem em eixos e frases
let names = new Set(), namesAt = -1e9;
function isName(s) {
  const now = performance.now();
  if (now - namesAt > 400) {
    namesAt = now;
    names = new Set([...(window.slopeEco?.S?.cols || []), ...Object.values(window.slopeEco?.S?.labels || {})]);
    document.querySelectorAll('.data-header-label').forEach(e => names.add(e.textContent.trim()));
    document.querySelectorAll('#cr-config option:not([value])').forEach(e => names.add(e.value));
    names.delete('Período'); names.delete('Valor');
  }
  return names.has(s);
}

function find(s) {
  if (isName(s)) return null;
  if (dict.has(s)) return dict.get(s);
  const g = s.match(RANGE);
  if (g) return `${en(g[1])} to ${en(g[2])}`;
  for (const t of tpl) {
    if (!s.includes(t.key)) continue;
    const m = s.match(t.re);
    if (m && !(t.loose && m.slice(1).some(x => x && !/\d/.test(x)))) return t.out.replace(/\{(\d+)\}/g, (_, i) => en(m[+i + 1] ?? ''));
  }
  const tail = s.match(/^(.*?[^\s:.;,*…])([\s:.;,*…]+)$/); // pontuação final
  if (tail && dict.has(tail[1])) return dict.get(tail[1]) + tail[2];
  const head = s.match(/^([^\p{L}\d(|"]+)(.+)$/su); // emoji, marcador ou travessão inicial
  if (head) { const r = find(head[2]); if (r !== null) return head[1] + r; }
  for (const sep of [/((?<=[.!?;])\s+)/, /(\s+·\s+)/, /(\s+—\s+)/, /(:\s+)/, /(\s+\|\s+)/, /(,\s+)/]) {
    const p = s.split(sep);
    if (p.length < 3) continue;
    let hit = false;
    const r = p.map((x, i) => { if (i % 2 || !x) return x; const y = find(x); if (y !== null) hit = true; return y ?? x; });
    if (hit) return r.join('');
  }
  return null;
}

// Devolve o texto em inglês, ou o próprio texto quando não há tradução
export function en(text) {
  if (!dict || typeof text !== 'string' || text.length < 2 || text.length > 5000 || isName(text.trim())) return text;
  if (cache.has(text)) return cache.get(text);
  let out = text;
  if (NUM.test(text)) out = text.replace(',', '.');
  else if (/\p{L}/u.test(text)) {
    const s = text.replace(/\s+/g, ' ').trim(), r = s ? find(s) : null;
    if (r !== null) out = text.match(/^\s*/)[0] + r + text.match(/\s*$/)[0];
  }
  out = out.replace(/(?<![\d.,(])0,(?=\d{2,}(?![\d,]))/g, '0.'); // decimais escritos à mão, como "p <0,001"
  if (cache.size > 20000) cache = new Map();
  cache.set(text, out);
  return out;
}

/* ── Tela ── */
const done = new WeakMap(), attrs = new WeakMap(), vals = new WeakMap();
const ATTRS = ['title', 'placeholder', 'aria-label'];
// Fora da tradução: textos com chave própria, código, conteúdo do curso e nomes dados pelo usuário
const SKIP = 'script,style,textarea,code,pre,[data-i18n],[data-i18n-html],#curso-content,#curso-toc-list,.history-title,.modal-title,.chat-bubble,#chat-messages,.var-chip,.data-header-label,.eb-var .nm,.eb-chip .tm,.base-bar,.plain-card,.rx-top,.rx-card h4,.rx-map th';
const COLUMN = 'option,th,.eco-chip,.mono,td'; // onde uma palavra solta minúscula costuma ser nome de coluna

const UI = /^(sim|não|referência|estimação|teste|nenhum|nenhuma)$/;

// Módulos que mostram números no formato do idioma. O que já estava na tela é convertido na troca,
// senão "1,050" (um inteiro e cinquenta milésimos) seria lido como mil e cinquenta.
const LOCAL = '#eco-root,#credito-root,#eco-anti-root,#eco-dem-root,#eco-mkt-root,#eco-geo-root,#eco-ent-root,#eco-car-root,#eco-mod-root';
const swap = s => s.replace(/[.,]/g, c => (c === '.' ? ',' : '.'));
const ptToEn = s => s.replace(/(?<![\d.,/])(?:[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?|\d+,\d+)(?![\d/])/g, swap);
const enToPt = s => s.replace(/(?<![\d.,/])(?:[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+)(?![\d/]|\.\d)/g, swap);
let switching = false, before = new WeakSet(); // before: textos que vieram da tela em português

function textNode(n) {
  const p = n.parentElement, now = n.nodeValue;
  if (!p || !now.trim() || done.get(n)?.out === now || (p.closest(SKIP) && !/^st-dh-/.test(p.id))) return;
  if (/^[\p{Ll}_\d]+$/u.test(now.trim()) && p.closest(COLUMN) && !(p.tagName === 'OPTION' && p.getAttribute('value') === '') && (p.closest('#cr-info') || !UI.test(now.trim()))) return;
  let out = en(now);
  if (switching && p.closest(LOCAL) && !dict.has(now.trim())) {
    const local = ptToEn(now);
    if (local !== now) { const r = en(local); out = r !== local || out === now ? r : ptToEn(out); }
  }
  if (out === now) return;
  if (p.tagName === 'OPTION' && !p.hasAttribute('value')) p.setAttribute('value', p.value); // o valor continua o original
  done.set(n, { src: now, out });
  n.nodeValue = out;
}

function element(e) {
  for (const a of ATTRS) {
    const now = e.getAttribute(a);
    if (!now || e.hasAttribute('data-i18n-' + a) || attrs.get(e)?.[a]?.out === now) continue;
    const out = en(now);
    if (out !== now) { attrs.set(e, { ...attrs.get(e), [a]: { src: now, out } }); e.setAttribute(a, out); }
  }
  // Nome sugerido em campo que o usuário não mexeu
  if (e.tagName === 'INPUT' && e.type === 'text' && e.value && e.value === e.defaultValue && !vals.has(e)) {
    const m = e.value.match(/^(.*?)( \d+)?$/), out = dict.has(m[1]) ? dict.get(m[1]) + (m[2] || '') : e.value;
    if (out !== e.value && /\p{Lu}/u.test(e.value)) { vals.set(e, { src: e.value, out }); e.value = out; }
  }
}

function walk(root) {
  if (root.nodeType === 3) { textNode(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.currentNode; n; n = w.nextNode()) if (n.nodeType === 3) { if (switching) before.add(n); textNode(n); } else if (n.nodeType === 1) element(n);
}

function restore(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.currentNode; n; n = w.nextNode()) {
    if (n.nodeType === 3) { const d = done.get(n); if (d && n.nodeValue === d.out) n.nodeValue = d.src;
      if (!before.has(n) && /\d/.test(n.nodeValue) && n.parentElement?.closest(LOCAL) && !n.parentElement.closest('#eco-val-root') && !n.parentElement.closest('script,style,textarea,code,pre')) n.nodeValue = enToPt(n.nodeValue);
      done.delete(n); continue;
    }
    const a = attrs.get(n), v = vals.get(n);
    if (a) for (const k in a) if (n.getAttribute(k) === a[k].out) n.setAttribute(k, a[k].src);
    if (v && n.value === v.out) n.value = v.src;
    attrs.delete(n); vals.delete(n);
  }
}

// Texto original de um elemento, para a lógica que reconhece títulos em português
export function ptText(el) {
  let s = '';
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, d = done.get(n); s += d && d.out === n.nodeValue ? d.src : n.nodeValue; }
  return s;
}

/* ── Documentos montados como texto (relatórios) ── */
export function enHtml(html) {
  if (!isEn() || !dict) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html'), w = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) if (!/^(STYLE|SCRIPT)$/.test(w.currentNode.parentElement?.tagName)) w.currentNode.nodeValue = en(w.currentNode.nodeValue);
  doc.documentElement.lang = 'en';
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}
export const enLines = s => (!isEn() || !dict ? s : s.split('\n').map(en).join('\n'));
// CSV em inglês: vírgula separa, ponto é decimal e o cabeçalho é traduzido (nomes de coluna do usuário ficam)
export function enCsv(s) {
  if (!isEn() || !dict || typeof s !== 'string') return s;
  const bom = s[0] === '\ufeff' ? '\ufeff' : '';
  if (!s.split(/\r?\n/, 1)[0].includes(';')) return s;
  const rows = [[]];
  for (const m of s.slice(bom.length).matchAll(/("(?:[^"]|"")*"|[^;\r\n]*)(;|\r?\n|$)/g)) {
    if (!m[0]) break;
    const v = m[1][0] === '"' ? m[1].slice(1, -1).replace(/""/g, '"') : m[1];
    rows.at(-1).push(rows.length === 1 ? en(v) : /^\(?-?\d+,\d+(e[+-]?\d+)?\)?\**$/i.test(v) ? v.replace(',', '.') : v);
    if (m[2] !== ';' && m[2]) rows.push([]);
  }
  if (!rows.at(-1).length) rows.pop();
  return bom + rows.map(r => r.map(v => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\r\n');
}
export const enDeep = o => (!isEn() || !dict ? o : typeof o === 'string' ? en(o) : Array.isArray(o) ? o.map(enDeep)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enDeep(v)])) : o);

/* ── Gráficos (inclui dicas ao passar o mouse) e planilhas ── */
let patched = false;
function patch() {
  if (patched) return;
  patched = true;
  const C = CanvasRenderingContext2D.prototype;
  for (const f of ['fillText', 'strokeText', 'measureText']) {
    const orig = C[f];
    C[f] = function (t, ...r) { return orig.call(this, isEn() ? en(String(t)) : t, ...r); };
  }
  for (const f of ['alert', 'confirm', 'prompt']) {
    const orig = window[f];
    window[f] = (m, ...r) => orig.call(window, isEn() ? en(String(m)) : m, ...r);
  }
  const X = window.XLSX;
  if (X?.writeFile) {
    const orig = X.writeFile;
    X.writeFile = (wb, ...r) => {
      if (isEn()) for (const s of Object.values(wb.Sheets)) for (const k in s) if (k[0] !== '!' && s[k].t === 's') s[k].v = en(s[k].v);
      if (isEn()) {
        const to = wb.SheetNames.map(n => en(n));
        if (new Set(to).size === to.length && to.every(n => n.length <= 31 && !/[\\/?*[\]:]/.test(n))) {
          wb.Sheets = Object.fromEntries(wb.SheetNames.map((n, i) => [to[i], wb.Sheets[n]]));
          wb.SheetNames = to;
        }
      }
      return orig(wb, ...r);
    };
  }
}

// Chamado ao abrir a página e a cada troca de idioma
let current = null;
export async function applyEnglish() {
  const was = current; current = isEn() ? 'en' : 'pt';
  observer?.disconnect(); observer = null;
  if (!isEn()) {
    if (was === 'en') { restore(document.body); before = new WeakSet(); window.dispatchEvent(new Event('slope:lang')); }
    return;
  }
  await load();
  if (!isEn()) return; // trocou de volta durante o carregamento
  patch();
  switching = was === 'pt';
  walk(document.body);
  switching = false;
  window.dispatchEvent(new Event('slope:lang'));
  observer = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') textNode(m.target);
      else element(m.target);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
