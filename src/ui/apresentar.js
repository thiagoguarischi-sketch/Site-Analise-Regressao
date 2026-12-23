// Modo apresentação: uma ideia por vez em tela cheia. Capa com a conclusão, um gráfico por tela e, no fim, os cuidados.
import { ecoView, fresh, KPI, linesOf, result, RUN } from './celular.js';
import { chartsOf } from './recalculo.js';
import { lastOf } from './conclusao.js';
import { kindName } from './modals.js';
import { closeSheet } from './folha.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id), eco = {}; // último modelo do Construtor e de crédito
let box, slides = [], at = 0, chart = null, back = null;
export const presenting = () => !!box?.classList.contains('open');

const FIRST = 3; // frases na capa
function deck({ a, x }) {
  const l = linesOf({ a, x }); let k = []; try { k = x ? KPI[x.kind](x.res, x) : []; } catch (e) { console.warn('números:', e); }
  const li = v => `<ul>${v.map(t => `<li>${t}</li>`).join('')}</ul>`;
  const cover = `<div class="ap-text"><small>${kindName(a)}</small><h1 class="history-title">${esc(a.nome)}</h1>${k.length ? `<div class="ap-kpi">${k.map(([t, v]) => `<div><b>${esc(v)}</b><span>${esc(t)}</span></div>`).join('')}</div>` : ''}${l.length ? li(l.slice(0, FIRST)) : ''}</div>`;
  return [{ html: cover }, ...(x ? chartsOf(x) : []), ...(l.length > FIRST ? [{ html: `<div class="ap-text"><h2>${L('Mais pontos e cuidados', 'More points and caveats')}</h2>${li(l.slice(FIRST))}</div>` }] : [])];
}
// Letras do gráfico proporcionais à tela
function enlarge(ch, h) {
  const k = Math.min(2, Math.max(1.2, h / 420)), o = ch.options, up = (f, d) => ({ ...(f || {}), size: Math.round((f?.size || d) * k) });
  for (const s of Object.values(o.scales || {})) { if (s.ticks) s.ticks.font = up(s.ticks.font, 11); if (s.title) s.title.font = up(s.title.font, 12); }
  const g = o.plugins?.legend; if (g?.labels) g.labels.font = up(g.labels.font, 11);
  if (o.plugins?.tooltip) { o.plugins.tooltip.bodyFont = { size: Math.round(13 * k) }; o.plugins.tooltip.titleFont = { size: Math.round(13 * k), weight: 'bold' }; }
  for (const d of ch.data.datasets) if (d.clip === undefined) d.clip = 8 * k; // ponto na borda aparece inteiro
  for (const d of ch.data.datasets) for (const p of ['pointRadius', 'borderWidth']) if (typeof d[p] === 'number') d[p] *= k;
  ch.update('none');
}
function show(i) {
  at = Math.max(0, Math.min(slides.length - 1, i)); const s = slides[at], stage = box.querySelector('.ap-stage');
  chart?.destroy(); chart = null;
  stage.innerHTML = s.html || `<h2>${esc(s.t)}</h2><div class="ap-cv"><canvas id="ap-cv" data-lens="1"></canvas></div>${s.cap ? `<p>${esc(s.cap)}</p>` : ''}`;
  if (s.go) try { chart = s.go('ap-cv'); enlarge(chart, stage.querySelector('.ap-cv').clientHeight); } catch (e) { console.warn('gráfico:', s.t, e); slides.splice(at, 1); show(at); return; }
  box.querySelector('[data-p=prev]').disabled = at === 0; box.querySelector('[data-p=next]').disabled = at === slides.length - 1;
  box.querySelector('[role=status]').textContent = `${at + 1} ${L('de', 'of')} ${slides.length}`;
}
let stay = false; // sair da tela cheia pelo botão mantém a apresentação na janela; pelo Esc, fecha
const full = () => { if (document.fullscreenElement) { stay = true; document.exitFullscreen(); } else box.requestFullscreen?.().catch(() => {}); }; // sem permissão, a apresentação ocupa a janela
function close() {
  if (!presenting()) return;
  box.classList.remove('open'); document.documentElement.classList.remove('cel-lock'); chart?.destroy(); chart = null; box.querySelector('.ap-stage').innerHTML = '';
  if (document.fullscreenElement) document.exitFullscreen(); back?.focus?.({ preventScroll: true });
}
const KEYS = { ArrowRight: () => show(at + 1), ArrowDown: () => show(at + 1), PageDown: () => show(at + 1), ' ': () => show(at + 1), ArrowLeft: () => show(at - 1), ArrowUp: () => show(at - 1), PageUp: () => show(at - 1), Home: () => show(0), End: () => show(slides.length - 1), Escape: close, f: full, F: full };
function build() {
  const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
  box = document.createElement('div'); box.id = 'apres'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.tabIndex = -1; document.body.appendChild(box);
  box.addEventListener('click', e => { const k = e.target.closest('[data-p]')?.dataset.p; if (k) { ({ prev: () => show(at - 1), next: () => show(at + 1), full, close })[k](); if (presenting()) box.focus(); } });
  document.addEventListener('keydown', e => {
    if (!presenting() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Tab') { const b = [...box.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement); e.preventDefault(); e.stopImmediatePropagation(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); return; }
    if (e.key === ' ' && document.activeElement?.matches('#apres button')) return;
    if (KEYS[e.key]) { e.preventDefault(); e.stopImmediatePropagation(); KEYS[e.key](); }
  }, true);
  let was = false; document.addEventListener('fullscreenchange', () => { const on = document.fullscreenElement === box; if (was && !on && !stay) close(); stay = false; was = on; });
}
export function present(v) {
  if (!box) build();
  slides = deck(v); closeSheet(); back = document.activeElement;
  const b = (k, t, s) => `<button type="button" data-p="${k}" aria-label="${t}" title="${t}">${s}</button>`;
  box.setAttribute('aria-label', v.a.nome);
  box.innerHTML = `<div class="ap-stage"></div><div class="ap-bar"><b class="history-title">${esc(v.a.nome)}</b>${b('prev', L('Anterior (←)', 'Previous (←)'), '‹')}<span role="status"></span>${b('next', L('Próximo (→)', 'Next (→)'), '›')}${b('full', L('Tela cheia (F)', 'Full screen (F)'), '⛶')}${b('close', L('Fechar (Esc)', 'Close (Esc)'), '✕')}</div>`;
  box.classList.add('open'); document.documentElement.classList.add('cel-lock');
  if (!document.fullscreenElement) full();
  show(0); box.focus();
}
// O que está na aba aberta: regressão, Construtor ou crédito
export function presentTab() {
  const p = document.querySelector('.panel.active'), k = p?.id.slice(6), kind = { econometria: 'reg', credito: 'credito' }[k];
  if (RUN[k] && p.classList.contains('has-res') && lastOf[k]) { present({ a: fresh(k), x: { kind: k, res: lastOf[k] } }); return; }
  if (kind && eco[kind] && p.querySelector('.eco-plain [data-apres]')) { present(ecoView(kind, eco[kind])); return; }
  showToast(L('Gere uma análise para apresentar.', 'Run an analysis to present it.'), 'info');
}
export async function presentSaved(id) { present(await result(id, true)); }

export function initApresentar() {
  document.addEventListener('slope:eco', ({ detail: { kind, res } }) => { eco[kind] = res; });
  document.addEventListener('click', e => { if (e.target.closest('[data-apres]')) presentTab(); });
}
const STYLE = `#apres{position:fixed;inset:0;z-index:950;background:var(--bg);color:var(--txt);display:none;flex-direction:column;outline:0}#apres.open{display:flex}
.ap-stage{flex:1;min-height:0;display:flex;flex-direction:column;padding:4vh 5vw 2vh;overflow:auto}.ap-stage h2{margin:0 0 2vh;font-size:clamp(22px,3.4vh,42px);line-height:1.2;color:var(--txt);overflow-wrap:anywhere}.ap-stage>p{margin:2vh 0 0;font-size:clamp(15px,2.2vh,26px);line-height:1.4;color:var(--txt2);text-align:center}.ap-cv{flex:1;min-height:0;position:relative}
.ap-text{margin:auto;width:100%;max-width:1200px}.ap-text small{font-size:clamp(14px,2vh,24px);color:var(--x)}.ap-text h1{margin:1vh 0 4vh;font-size:clamp(30px,6vh,72px);line-height:1.12;overflow-wrap:anywhere}.ap-text ul{margin:0;padding-left:1.2em;font-size:clamp(17px,2.9vh,34px);line-height:1.45}.ap-text li{margin-bottom:1.6vh}.ap-text li::marker{color:var(--y)}
.ap-kpi{display:flex;flex-wrap:wrap;gap:2vh 5vw;margin-bottom:4vh}.ap-kpi b{display:block;font-size:clamp(26px,5vh,60px);line-height:1.1;color:var(--y)}.ap-kpi span{font-size:clamp(13px,1.9vh,22px);color:var(--txt2)}
.ap-bar{display:flex;align-items:center;gap:8px;padding:8px 16px;border-top:1px solid var(--brd);font-size:14px;color:var(--txt2)}.ap-bar .history-title{flex:1;min-width:0;margin:0;font-size:14px;color:var(--txt2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ap-bar button{width:44px;height:38px;border:1px solid var(--brd2);border-radius:10px;background:var(--bg3);color:var(--txt);font-size:18px;cursor:pointer}.ap-bar button:hover:not(:disabled){border-color:var(--x)}.ap-bar button:disabled{opacity:.35}`;
