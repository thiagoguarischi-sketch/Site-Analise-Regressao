// Início no computador: as últimas análises da conta, com miniatura. No celular a lista já é a porta de entrada.
import { cardHTML, io } from './celular.js';
import { fetchAnalyses } from '../services/analysisService.js';
import { isAuthenticated } from '../services/supabaseService.js';
import { avisoHTML } from './avisos.js';
import { L } from '../core/utils.js';

const $ = id => document.getElementById(id), MAX = 4; let seq = 0, list = null;
function draw() {
  const box = $('home-recent'); if (!box) return;
  if (!list?.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="hr-top"><h2>${L('Suas últimas análises', 'Your latest analyses')}</h2><button type="button" class="btn-ghost" data-r="all">${L(`Ver todas (${list.length})`, `See all (${list.length})`)}</button></div><div class="hr-grid">${list.slice(0, MAX).map(a => cardHTML(a, true)).join('')}</div>`;
  box.querySelectorAll('.cel-card').forEach(c => io.observe(c));
}
async function load() {
  if (matchMedia('(max-width:640px)').matches) return;
  const n = ++seq;
  try { const l = await isAuthenticated() ? (await fetchAnalyses()).filter(a => a.tipo !== 'base') : null; if (n === seq) { list = l; draw(); } }
  catch (e) { console.warn('últimas análises:', e); if (n === seq) { list = null; draw(); } } // sem a lista, o resto do início continua útil
}
export function initInicio() {
  const box = document.createElement('div'); box.id = 'home-recent'; box.className = 'pc-only'; $('goals').before(box); box.insertAdjacentHTML('beforebegin', avisoHTML());
  box.addEventListener('click', async e => {
    if (e.target.closest('[data-r=all]')) { window.switchTab('historico', $('btn-historico')); return; }
    const c = e.target.closest('.cel-card'); if (!c || c.disabled) return;
    c.disabled = true; try { await window.editAnalysis(c.dataset.id); scrollTo(0, 0); } finally { c.disabled = false; }
  });
  document.addEventListener('slope:tab', e => { if (e.detail === 'guia') load(); });
  window.addEventListener('slope:lang', draw);
  const st = document.createElement('style');
  st.textContent = `#home-recent:not(:empty){margin-bottom:28px;padding-right:20px}.hr-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}.hr-top h2{font-size:22px;margin:0;color:var(--txt)}.hr-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.hr-grid .cel-card{margin:0;align-self:stretch;display:flex;flex-direction:column;justify-content:flex-start;transition:border-color .15s}.hr-grid .cel-card:is(:hover,:focus-visible){border-color:var(--x)}.hr-grid .cel-card>.history-title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hr-grid .cel-card>small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}@media(max-width:1180px){.hr-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}`;
  document.head.appendChild(st);
}
