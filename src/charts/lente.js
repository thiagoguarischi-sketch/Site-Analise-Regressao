// Todo gráfico do site ganha: ampliar (com zoom e arraste), baixar imagem com título e o valor ao tocar no ponto.
import { chartImage } from '../ui/relatorio.js';
import { esc, fmt, L } from '../core/utils.js';

const text = e => { const c = e.cloneNode(true); c.querySelectorAll('button,select,input').forEach(b => b.remove()); return c.textContent.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+/u, ''); };
const xy = cv => { const s = Chart.getChart(cv).options.scales || {}; return [s.y, s.x].map(a => a?.title?.text).filter(Boolean).join(' × '); };
function titleOf(cv) {
  for (let p = cv.parentElement; p && !p.matches('.panel, body'); p = p.parentElement) {
    const t = p.querySelector(':scope > .diag-title') || p.querySelector(':scope > .card-title, :scope > h4');
    if (t && text(t)) return /^(Resultado|Result) —/.test(text(t)) ? xy(cv) : text(t);
    if (p.matches('.card')) break;
  }
  return L('Gráfico', 'Chart');
}
const nameOf = cv => cv.closest('.panel')?.querySelector('input[id$="analysis-name"]')?.value.trim() || '';

/* ───────── valor ao tocar no ponto ───────── */
const axisName = (c, k) => c.options.scales?.[k]?.title?.text || k.toUpperCase();
const base = Chart.defaults.plugins.tooltip.callbacks, label0 = base.label, title0 = base.title;
base.label = function (c) {
  const p = c.parsed;
  if (!p || c.chart.scales.x?.type !== 'linear' || typeof p.x !== 'number' || typeof p.y !== 'number' || c.chart.options.indexAxis === 'y') return label0.call(this, c);
  const y = `${axisName(c.chart, 'y')}: ${fmt(p.y)}`;
  return [`${axisName(c.chart, 'x')}: ${fmt(p.x)}`, !c.dataset.rows && c.dataset.label ? `${c.dataset.label}: ${fmt(p.y)}` : y];
};
base.title = function (items) { const c = items[0]; return c?.dataset.rows ? `${L('Linha de dados', 'Data row')} ${c.dataIndex + 1}` : title0.call(this, items); };

/* ───────── cópia do gráfico ───────── */
function copy(ch, extra) {
  const c = ch.config._config, o = c.options || {};
  return { type: c.type, plugins: c.plugins, data: { ...c.data, datasets: c.data.datasets.map((d, i) => ({ ...d, hidden: !ch.isDatasetVisible(i) })) },
    options: { ...o, animation: false, maintainAspectRatio: false, ...extra, scales: Object.fromEntries(Object.entries(o.scales || {}).map(([k, s]) => [k, { ...s }])) } };
}

async function save(ch, title, name) {
  const cv = document.createElement('canvas'), W = 1000, H = Math.round(Math.min(700, Math.max(420, W * ch.height / ch.width)));
  cv.width = W; cv.height = H; cv.dataset.lens = '1';
  const tmp = new Chart(cv, copy(ch, { responsive: false, devicePixelRatio: 2 }));
  const img = new Image(); img.src = chartImage(cv); await img.decode(); tmp.destroy();
  const out = document.createElement('canvas'), g = out.getContext('2d'), k = 2, pad = 28, top = name ? 82 : 60;
  out.width = (W + pad * 2) * k; out.height = (H + top + 44) * k; g.scale(k, k);
  g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
  const fit = (t, y, font, color) => { g.font = font; g.fillStyle = color; g.fillText(t, pad, y, W); };
  fit(title, 40, '700 22px Inter, sans-serif', '#15151f');
  if (name) fit(name, 64, '15px Inter, sans-serif', '#55556a');
  g.drawImage(img, pad, top, W, H);
  g.textAlign = 'right'; g.font = '12px Inter, sans-serif'; g.fillStyle = '#77778a'; g.fillText(`Slope · ${new Date().toLocaleDateString(document.documentElement.lang)}`, W + pad, H + top + 26);
  const a = document.createElement('a'); a.href = await new Promise(r => out.toBlob(b => r(URL.createObjectURL(b)), 'image/png'));
  a.download = `${[name, title].filter(Boolean).join('_').replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 70)}.png`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ───────── tela ampliada ───────── */
let box, big = null, full = null, back = null, head = ['', ''];
const isLog = s => s.type === 'logarithmic', f = (s, v) => (isLog(s) ? Math.log10(v) : v), inv = (s, v) => (isLog(s) ? 10 ** v : v);
// Eixo de categorias só na horizontal; nele, o vertical fica como está
const axes = () => { const all = Object.values(big.scales).filter(s => s.isHorizontal() || s.type !== 'category'); return all.some(s => s.type === 'category' || s.type === 'time') ? all.filter(s => s.type === 'category') : all.filter(s => ['linear', 'logarithmic'].includes(s.type)); };
function set(s, lo, hi) {
  const [a, b] = full[s.id], min = (b - a) / (s.type === 'category' ? Math.max(1, b - a) : 500);
  if (hi - lo < min) return;
  if (hi - lo >= b - a) { lo = a; hi = b; } else if (lo < a) { hi += a - lo; lo = a; } else if (hi > b) { lo -= hi - b; hi = b; }
  if (s.type === 'category') { lo = Math.max(a, Math.round(lo)); hi = Math.min(b, Math.max(Math.round(hi), lo + 1)); }
  const o = (big.options.scales[s.id] ??= {}); o.min = inv(s, lo); o.max = inv(s, hi);
}
function zoom(k, px, py) {
  if (!big) return;
  const a = big.chartArea; px ??= (a.left + a.right) / 2; py ??= (a.top + a.bottom) / 2;
  for (const s of axes()) { const v = f(s, s.getValueForPixel(s.isHorizontal() ? px : py)), lo = f(s, s.min), hi = f(s, s.max); set(s, v - (v - lo) * k, v + (hi - v) * k); }
  big.update('none');
}
function pan(from, dx, dy) {
  for (const s of axes()) { const [lo, hi] = from[s.id], h = s.isHorizontal(), d = h ? -dx / s.width * (hi - lo) : dy / s.height * (hi - lo); if (hi - lo < full[s.id][1] - full[s.id][0]) set(s, lo + d, hi + d); }
  big.update('none');
}
const range = () => Object.fromEntries(Object.values(big.scales).map(s => [s.id, [f(s, s.min), f(s, s.max)]]));
function draw(src) {
  const area = box.querySelector('.lens-area'); big?.destroy();
  area.innerHTML = '<canvas data-lens="1"></canvas>';
  const cv = area.firstChild; big = new Chart(cv, copy(src, { responsive: true })); full = range();
  const at = new Map(); let from = null, start = null, gap = 0;
  const mark = () => { const p = [...at.values()]; from = range(); start = p[0]; gap = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; };
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener('pointerdown', e => { at.set(e.pointerId, pos(e)); mark(); });
  cv.addEventListener('pointermove', e => {
    if (!at.has(e.pointerId)) return;
    at.set(e.pointerId, pos(e)); const p = [...at.values()];
    if (p.length > 1) { const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); if (gap > 10 && Math.abs(d - gap) > 6) { zoom(gap / d, (p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2); gap = d; from = null; } }
    else if (from && Math.hypot(p[0].x - start.x, p[0].y - start.y) > 4) { cv.setPointerCapture(e.pointerId); pan(from, p[0].x - start.x, p[0].y - start.y); }
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) cv.addEventListener(ev, e => { if (at.delete(e.pointerId) && at.size) mark(); });
  cv.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e); zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, p.x, p.y); }, { passive: false });
  cv.addEventListener('dblclick', reset);
}
const reset = () => { if (back) draw(back.chart); };
function open(ch) {
  if (!box) {
    box = document.createElement('div'); box.id = 'lens'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box) { close(); return; } const k = e.target.closest('[data-z]')?.dataset.z; if (k) ({ in: () => zoom(1 / 1.5), out: () => zoom(1.5), all: () => draw(back.chart), png: () => save(big, ...head), x: close })[k](); });
    document.addEventListener('keydown', e => {
      if (!big) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'Tab') { const b = [...box.querySelectorAll('button')], i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); }
    });
  }
  head = [titleOf(ch.canvas), nameOf(ch.canvas)]; back = { chart: ch, focus: document.activeElement };
  box.setAttribute('aria-label', head[0]);
  const b = (k, t, s) => `<button type="button" data-z="${k}" aria-label="${t}" title="${t}">${s}</button>`;
  box.innerHTML = `<div class="lens-box"><div class="lens-top"><b>${esc(head[0])}</b>${b('in', L('Aproximar', 'Zoom in'), '+')}${b('out', L('Afastar', 'Zoom out'), '−')}${b('all', L('Ver tudo', 'See all'), L('Ver tudo', 'See all'))}${b('png', L('Baixar imagem', 'Download image'), L('Baixar imagem', 'Download image'))}${b('x', L('Fechar', 'Close'), '×')}</div>
    <div class="lens-area"></div><div class="lens-tip">${L('Role ou use dois dedos para aproximar. Arraste para mover. Toque em um ponto para ver o valor.', 'Scroll or pinch to zoom. Drag to move. Tap a point to see its value.')}</div></div>`;
  box.classList.add('open'); draw(ch); box.querySelector('[data-z=x]').focus();
}
function close() { big?.destroy(); big = null; box.classList.remove('open'); box.querySelector('.lens-area').innerHTML = ''; back?.focus?.focus?.(); back = null; }

/* ───────── botões junto de cada gráfico ───────── */
const bars = new WeakMap();
const words = bar => { const [a, b] = bar.children; a.title = L('Ampliar', 'Enlarge'); b.title = L('Baixar imagem', 'Download image'); [a, b].forEach(x => x.setAttribute('aria-label', x.title)); };
function attach(ch) {
  const cv = ch.canvas;
  if (!cv || cv.dataset.lens || !cv.isConnected || ch.config._config.options?.responsive === false) return;
  let bar = bars.get(cv);
  if (!bar?.isConnected) {
    bar = document.createElement('div'); bar.className = 'lens-bar';
    bar.innerHTML = '<button type="button">⤢</button><button type="button">⤓</button>'; words(bar);
    bar.children[0].addEventListener('click', () => { const c = Chart.getChart(cv); if (c) open(c); });
    bar.children[1].addEventListener('click', () => { const c = Chart.getChart(cv); if (c) save(c, titleOf(cv), nameOf(cv)); });
    const p = cv.parentElement; (p.children.length === 1 && !p.matches('.card') ? p : cv).before(bar);
    bars.set(cv, bar);
  }
  bar.style.display = '';
}
Chart.register({ id: 'lente', afterInit: attach, beforeDestroy: ch => { const b = bars.get(ch.canvas); if (b) b.style.display = 'none'; } });
window.lensRerender = () => document.querySelectorAll('.lens-bar').forEach(words);
