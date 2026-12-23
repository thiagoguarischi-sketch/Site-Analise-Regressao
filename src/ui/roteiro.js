// Primeiro uso em três passos: dados, resultado, salvar. Aparece só para quem ainda não tem análise salva.
import { fetchAnalyses } from '../services/analysisService.js';
import { isAuthenticated, net } from '../services/supabaseService.js';
import { PANEL } from './recalculo.js';
import { RUN } from './celular.js';
import { SAVE } from './salvar.js';
import { TABLES } from './rascunho.js';
import { hasBase } from './base.js';
import { showToast } from './notifications.js';
import { L } from '../core/utils.js';

const $ = id => document.getElementById(id), KEY = 'slope-roteiro', NAMES = Object.fromEntries(Object.entries(SAVE).map(([t, f]) => [PANEL[t], f]));
const ended = () => { try { return localStorage.getItem(KEY) === 'fim'; } catch { return false; } };
let on = false, step = 1, pill, timer = 0; // passo que falta fazer
const STEPS = () => [
  [L('Coloque seus dados', 'Add your data'), L('Uma planilha, dados colados ou o Banco Central. Ou um exemplo pronto.', 'A spreadsheet, pasted data or the Central Bank. Or a ready example.')],
  [L('Gere a análise', 'Run the analysis'), L('O Slope faz as contas e desenha os gráficos.', 'Slope does the math and draws the charts.')],
  [L('Leia e salve', 'Read and save'), L('A conclusão vem em linguagem simples. Salve para reabrir em qualquer aparelho.', 'The conclusion is in plain language. Save it to reopen on any device.')],
];
const inner = () => (on ? `<section class="rot" aria-label="${L('Primeiros passos', 'First steps')}"><div class="rot-t"><h2>${L('Sua primeira análise em três passos', 'Your first analysis in three steps')}</h2><button type="button" data-rot="end">${L('Pular', 'Skip')}</button></div><ol>${STEPS().map(([t, s], i) => `<li class="${i + 1 < step ? 'ok' : i + 1 === step ? 'now' : ''}"><i aria-hidden="true">${i + 1 < step ? '✓' : i + 1}</i><div><b>${t}</b>${i + 1 < step ? `<span class="rot-sr">${L('feito', 'done')}</span>` : ''}<p>${s}</p>${i + 1 !== step ? '' : step === 1 ? `<div class="base-row"><button type="button" class="btn-primary" data-rot="ex">${L('Usar um exemplo', 'Use an example')}</button><button type="button" class="btn-ghost" data-rot="data">${L('Colocar meus dados', 'Add my data')}</button></div>` : `<div class="base-row"><button type="button" class="btn-primary" data-rot="go">${L('Continuar', 'Continue')}</button></div>`}</div></li>`).join('')}</ol></section>` : '');
export const roteiroHTML = () => `<div class="roteiro">${inner()}</div>`;

const now = () => document.querySelector('.panel.active')?.id.slice(6);
const home = p => ['guia', 'analises'].includes(p);
const seen = e => !!e && e.offsetParent !== null;
const filled = p => (TABLES[p] || []).some(([id]) => [...($(id)?.children || [])].filter(r => [...r.querySelectorAll('input')].some(i => i.value.trim())).length >= 3);
const resIn = p => (RUN[p] ? $(`panel-${p}`).classList.contains('has-res') : p === 'econometria' && !!$('eco-regout')?.childElementCount);
let where = ''; // aba em que a pessoa está fazendo o roteiro
const target = () => { const p = where; if (!RUN[p]) return null; const f = step === 2 ? RUN[p] : NAMES[p]; return [...document.querySelectorAll(`#panel-${p} [onclick="${f}()"]`)].find(seen); };
function check() {
  if (!on) return;
  const p = now(), old = `${step}${where}`;
  if (RUN[p] || (p === 'econometria' && resIn(p))) where = p;
  if (step === 1 && (hasBase() || filled(p))) step = 2;
  if (step === 2 && where && resIn(where)) step = 3;
  if (step === 3 && RUN[p] && !resIn(p)) step = filled(p) || hasBase() ? 2 : 1;
  if (`${step}${where}` !== old) draw();
  drawPill(p);
}
function draw() { document.querySelectorAll('.roteiro').forEach(e => { e.innerHTML = inner(); }); }
// O aviso só aparece onde o passo pode ser feito; "Leia a conclusão", só com um resultado na aba
const builder = p => p === 'econometria' && !$('seg-antitruste')?.classList.contains('on');
const fits = p => (RUN[p] || p === 'importar' || builder(p)) && (step < 3 || resIn(p));
function drawPill(p = now()) {
  const t = !on || !fits(p) ? '' : step === 1 ? L('Coloque os dados na tabela ou toque em "Exemplo"', 'Fill in the table or tap "Example"') : step === 2 ? (RUN[p] ? L('Toque em "Gerar análise"', 'Tap "Run analysis"') : L('Escolha um modelo e gere a análise', 'Choose a model and run the analysis')) : L('Leia a conclusão e toque em "Salvar"', 'Read the conclusion and tap "Save"');
  const html = t && `<b>${L(`Passo ${step} de 3`, `Step ${step} of 3`)}</b><span>${t}</span>${RUN[p] && step > 1 ? `<button type="button" data-rot="show">${L('Mostrar', 'Show me')}</button>` : step === 2 ? `<button type="button" data-rot="model">${L('Modelos', 'Models')}</button>` : ''}<button type="button" data-rot="end" aria-label="${L('Encerrar o roteiro', 'End the guide')}">✕</button>`;
  if (pill.dataset.h === html) return; pill.dataset.h = html; pill.innerHTML = html; pill.classList.toggle('on', !!html);
}
function start() { on = true; clearInterval(timer); timer = setInterval(check, 700); draw(); check(); }
function end(done) { on = false; clearInterval(timer); if (done) try { localStorage.setItem(KEY, 'fim'); } catch { /* vale só agora */ } draw(); drawPill(); }
// Conta nova ou visita: mostra. Quem já salvou algo não precisa
let asked = 0;
async function decide() {
  if (on || ended() || net.off) return;
  const n = ++asked;
  try { const has = await isAuthenticated() && (await fetchAnalyses()).length > 0; if (n === asked && !has) start(); } catch { /* sem a lista, não atrapalha */ }
}
const model = p => window.switchTab(p, document.querySelector(`#models-subbar .tab-btn[onclick*="'${p}'"]`));
function onClick(e) {
  const k = e.target.closest('[data-rot]')?.dataset.rot; if (!k) return;
  if (k === 'end') end(true);
  else if (k === 'ex') { model('nova'); window.loadExample(); scrollTo(0, 0); check(); }
  else if (k === 'data') window.openMeusDados();
  else if (k === 'model') { window.switchTab('guia', $('btn-guia')); setTimeout(() => $('goals').scrollIntoView({ block: 'start' }), 60); }
  else { if (where === 'econometria') { window.segGo('econometria'); return; } if (RUN[where]) model(where); else { model('nova'); return; } setTimeout(() => { const b = target(); if (!b) return; b.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); b.classList.add('rot-aqui'); b.focus({ preventScroll: true }); setTimeout(() => b.classList.remove('rot-aqui'), 3500); }, 80); }
}
export function initRoteiro() {
  const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
  const box = document.createElement('div'); box.className = 'roteiro'; $('panel-guia').prepend(box);
  pill = document.createElement('div'); pill.id = 'rot-pill'; pill.setAttribute('role', 'status'); document.body.appendChild(pill);
  document.addEventListener('click', onClick);
  document.addEventListener('slope:tab', e => { if (home(e.detail)) decide(); if (on) check(); });
  document.addEventListener('slope:saved', ({ detail: d }) => { if (!on || d.tipo === 'base') return; end(true); setTimeout(() => showToast(L('Pronto! Sua primeira análise está salva. Ela fica no Início e no Histórico.', 'Done! Your first analysis is saved. Find it on Home and in History.'), 'ok'), 1200); });
  window.addEventListener('slope:lang', () => { draw(); if (on) drawPill(); });
}
const STYLE = `.rot{background:var(--bg2);border:1px solid var(--x);border-radius:var(--r-card);padding:20px 22px;margin:0 20px 26px 0;box-shadow:var(--shadow-card)}.rot-t{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.rot h2{margin:0;font-size:20px;line-height:1.25;color:var(--txt)}.rot-t button{background:none;border:0;color:var(--txt2);font:13px inherit;font-family:inherit;text-decoration:underline;cursor:pointer;padding:8px}
.rot ol{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.rot li{display:flex;gap:12px;opacity:.6}.rot li.now,.rot li.ok{opacity:1}.rot i{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-weight:700;font-size:14px;background:var(--bg3);border:1px solid var(--brd2);color:var(--txt)}.rot .now i{background:var(--x);border-color:var(--x);color:#fff}.rot .ok i{background:var(--y);border-color:var(--y);color:#06261d}
.rot b{font-size:14.5px;color:var(--txt)}.rot p{margin:4px 0 0!important;font-size:13px!important;line-height:1.45;color:var(--txt2)}.rot .base-row{margin-top:12px}.rot-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#rot-pill{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:90;display:none;align-items:center;gap:12px;width:max-content;max-width:calc(100vw - 24px);background:var(--bg2);border:1px solid var(--x);border-radius:24px;padding:8px 10px 8px 18px;font-size:13.5px;color:var(--txt);box-shadow:0 8px 28px rgba(0,0,0,.35)}#rot-pill.on{display:flex}.sem-rede #rot-pill{display:none}#rot-pill b{color:var(--x);white-space:nowrap}#rot-pill button{flex:none;background:none;border:0;color:var(--x);font:inherit;font-weight:700;padding:8px;cursor:pointer}#rot-pill button[data-rot=end]{color:var(--txt2);font-weight:400}
.rot-aqui{outline:3px solid var(--y)!important;outline-offset:4px}@media(max-width:900px){.rot ol{grid-template-columns:1fr;gap:14px}}@media(max-width:640px){.rot{margin:0 0 18px;padding:16px}#panel-guia .rot{margin:0 14px 18px}#rot-pill{bottom:calc(84px + env(safe-area-inset-bottom));width:calc(100vw - 24px);border-radius:14px;gap:8px;padding:8px 6px 8px 14px;font-size:13px}#rot-pill span{flex:1;min-width:0}}`;
