// Atalhos de teclado (computador) e busca rápida: gerar, salvar, buscar, apresentar e dados ao lado.
import { SAVE } from './salvar.js';
import { PANEL } from './recalculo.js';
import { RUN } from './celular.js';
import { closeSheet, folha, guard, sheet } from './folha.js';
import { kindName } from './modals.js';
import { presentTab, presenting } from './apresentar.js';
import { showToast } from './notifications.js';
import { fetchAnalyses } from '../services/analysisService.js';
import { isAuthenticated } from '../services/supabaseService.js';
import { esc, L } from '../core/utils.js';

const $ = (s, r = document) => r.querySelector(s), vis = e => !!e && e.offsetParent !== null;
const MAC = /Mac|iP(hone|ad)/.test(navigator.platform), C = MAC ? '⌘' : 'Ctrl', ALT = MAC ? '⌥' : 'Alt';
const tabNow = () => $('.panel.active'), key = () => tabNow()?.id.slice(6);
const press = (s, r) => { const b = [...(r || tabNow()).querySelectorAll(s)].find(vis); if (b && !b.disabled) b.click(); return !!b; };
const SAVES = Object.fromEntries(Object.entries(SAVE).map(([t, f]) => [PANEL[t], f]));

function run() {
  const k = key(), ok = RUN[k] ? press(`[onclick="${RUN[k]}()"]`) : k === 'comparar' ? press('[data-b=use]') : press('[data-act=estimate],[data-act=run]');
  if (!ok) showToast(L('Abra um modelo para gerar a análise.', 'Open a model to run an analysis.'), 'info');
}
function save() {
  const k = key(), up = $('#eco-regout [data-act=acc-update]');
  if (k === 'econometria' && vis(up)) { sheet(L('Salvar análise', 'Save analysis'), [['🔄', L('Atualizar o modelo salvo', 'Update the saved model'), () => up.click()], ['➕', L('Salvar como nova', 'Save as new'), () => $('#eco-regout [data-act=acc-save]').click()]]); return; }
  const ok = SAVES[k] ? press(`[onclick="${SAVES[k]}()"]`) : press('#eco-regout [data-act=acc-save],#credito-root [data-act=save]');
  if (!ok) showToast(L('Gere uma análise antes de salvar.', 'Run an analysis before saving.'), 'info');
}

/* ───────── busca rápida ───────── */
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function places() {
  const name = e => (e.querySelector('.sb-lab') || e).textContent.replace(/\s+/g, ' ').trim();
  return [...document.querySelectorAll('#models-subbar .tab-btn,#seg-econometria,#seg-antitruste,#seg-credito,#sidebar .sidebar-btn:not(.cel-nav)')].map(e => ({ i: '→', t: name(e), s: L('Ir para', 'Go to'), go: () => { e.click(); scrollTo(0, 0); } }));
}
async function find() {
  const box = folha(`<input type="search" class="cel-find" role="combobox" aria-expanded="true" aria-controls="qk-l" autocomplete="off" placeholder="${L('Análise, modelo ou tela', 'Analysis, model or screen')}" aria-label="${L('Buscar', 'Search')}"><div id="qk-l" role="listbox"></div>`, L('Buscar no Slope', 'Search Slope'));
  const inp = $('input', box), out = $('#qk-l', box), go = places(); let mine = [], hits = [], on = 0;
  const mark = () => { [...out.querySelectorAll('[role=option]')].forEach((e, i) => { e.setAttribute('aria-selected', i === on); if (i === on) { e.scrollIntoView({ block: 'nearest' }); inp.setAttribute('aria-activedescendant', e.id); } }); };
  const draw = () => {
    const w = plain(inp.value).split(/\s+/).filter(Boolean), ok = v => w.every(t => plain(v).includes(t));
    hits = [...mine.filter(a => ok(a.hay)).slice(0, w.length ? 8 : 4), ...go.filter(p => ok(p.t))]; on = 0;
    out.innerHTML = hits.map((h, i) => `<div role="option" id="qk-${i}" class="cs-i" data-q="${i}"><span aria-hidden="true">${h.i}</span><span class="history-title cs-n">${esc(h.t)}</span><small>${esc(h.s)}</small></div>`).join('') || `<p class="hist-count">${L('Nada encontrado.', 'Nothing found.')}</p>`; mark();
  };
  const open = i => { const h = hits[i]; if (h) { closeSheet(); guard(h.go); } };
  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { on = (on + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; mark(); } } else if (e.key === 'Enter') { e.preventDefault(); open(on); } });
  out.addEventListener('click', e => { const o = e.target.closest('[data-q]'); if (o) open(+o.dataset.q); });
  draw(); inp.focus();
  try {
    if (!await isAuthenticated()) return;
    mine = (await fetchAnalyses()).map(a => ({ i: '📊', t: a.nome, s: kindName(a).replace(/&amp;/g, '&'), hay: [a.nome, a.label_x, a.label_y, a.dados?.labelX, a.dados?.labelY, a.dados?.projeto, kindName(a)].join(' '), go: async () => { await window.editAnalysis(a.id); scrollTo(0, 0); } }));
    if (inp.isConnected) draw();
  } catch (e) { console.warn('busca:', e); }
}

const LIST = () => [[`${C} + Enter`, L('Gerar a análise', 'Run the analysis')], [`${C} + S`, L('Salvar na conta', 'Save to your account')], [`${C} + K`, L('Buscar análise, modelo ou tela', 'Search analysis, model or screen')], [`${ALT} + L`, L('Dados e resultado lado a lado', 'Data and result side by side')], [`${ALT} + P`, L('Apresentar em tela cheia', 'Present full screen')], ['?', L('Ver esta lista', 'See this list')]];
const help = () => folha(`<dl class="qk-h">${LIST().map(([k, t]) => `<div><dt>${t}</dt><dd><kbd>${k}</kbd></dd></div>`).join('')}</dl>`, L('Atalhos de teclado', 'Keyboard shortcuts')).querySelector('[data-x]').focus();

const busy = () => presenting() || !!document.querySelector('#cel-sheet.open,#lens.open,#mr-overlay.open,#visor.open,#modal-overlay.open,#friend-pick-overlay.open') || !$('#app-container')?.classList.contains('visible') || !$('#auth-overlay')?.classList.contains('hidden');
function onKey(e) {
  if (e.repeat || e.isComposing) return;
  const mod = e.ctrlKey !== e.metaKey && !e.altKey && !e.shiftKey, alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
  const f = mod ? { Enter: run, s: save, S: save, k: find, K: find }[e.key] : alt ? { KeyP: presentTab, KeyL: () => { if (!press('[data-lado]')) showToast(L('Gere uma análise em um dos modelos. A tela precisa ser larga.', 'Run an analysis in one of the models. The screen must be wide.'), 'info'); } }[e.code] : e.key === '?' && !e.ctrlKey && !e.metaKey && !e.target.closest?.('input,textarea,select,[contenteditable]') ? help : null;
  if (!f) return;
  if (busy()) { if (mod && e.key !== 'Enter') e.preventDefault(); return; } // o navegador não abre "salvar página" por cima
  e.preventDefault(); e.stopPropagation(); f();
}
function words() {
  const b = $('#qk-open'); b.innerHTML = `<span aria-hidden="true">🔍</span> ${L('Buscar', 'Search')} <kbd>${C} K</kbd>`; b.title = L('Buscar análise, modelo ou tela. Tecle ? para ver os atalhos.', 'Search analysis, model or screen. Press ? to see the shortcuts.');
  for (const [m, k] of [[RUN, 'Enter'], [SAVES, 'S']]) for (const fn of Object.values(m)) document.querySelectorAll(`[onclick="${fn}()"]`).forEach(e => { e.title = `${C} + ${k}`; });
}
export function initAtalhos() {
  const b = document.createElement('button'); b.type = 'button'; b.id = 'qk-open'; b.addEventListener('click', find); $('.user-area').prepend(b); words();
  document.addEventListener('keydown', onKey, true); window.addEventListener('slope:lang', words);
  const st = document.createElement('style');
  st.textContent = `#qk-open{display:none;align-items:center;gap:6px;background:var(--bg3);border:1px solid var(--brd2);border-radius:18px;color:var(--txt2);font:13px inherit;font-family:inherit;padding:6px 12px;cursor:pointer;white-space:nowrap}#qk-open:hover{border-color:var(--x);color:var(--txt)}@media(min-width:1100px) and (hover:hover){#qk-open{display:flex}}kbd{font-family:var(--font-mono);font-size:11px;background:var(--bg);border:1px solid var(--brd2);border-radius:5px;padding:2px 6px;color:var(--txt2)}
#qk-l{max-height:50vh;overflow-y:auto}#qk-l .cs-i{min-height:42px}#qk-l small{margin-left:auto;font-size:12px;color:var(--txt2);white-space:nowrap}#qk-l [aria-selected=true]{background:var(--bg3);outline:1px solid var(--x);outline-offset:-1px}.qk-h{margin:0}.qk-h>div{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:9px 4px;border-bottom:1px solid var(--brd);font-size:14px}.qk-h dd{margin:0}.qk-h kbd{font-size:12.5px;color:var(--txt)}`;
  document.head.appendChild(st);
}
