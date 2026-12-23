// Aviso de dado novo do Banco Central nas análises salvas que vieram dele. Confere no máximo a cada 6 horas.
import { fetchAnalyses, fetchAnalysis } from '../services/analysisService.js';
import { apiRequest, isAuthenticated, net } from '../services/supabaseService.js';
import { refreshSaved } from './reusar.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

const KEY = 'slope-bcb', EVERY = 6 * 36e5, SHOW = 3;
const store = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const keep = o => { try { localStorage.setItem(KEY, JSON.stringify({ ...store(), ...o })); } catch { /* sem armazenamento: confere de novo na próxima */ } };
const ISO = /^\d{4}-\d\d-\d\d$/;
// Período de uma data na frequência da base: só é novidade quando começa um período novo
const period = (d, f) => (f === 'a' ? d.slice(0, 4) : f === 't' ? `${d.slice(0, 4)}-${Math.ceil(+d.slice(5, 7) / 3)}` : f === 'm' ? d.slice(0, 7) : d);
const codesOf = a => (Array.isArray(a.dados?.fonte?.codes) ? a.dados.fonte.codes.map(String).filter(c => /^\d{1,6}$/.test(c)) : []);
let fresh = new Map(), last = 0; // id → { nome, ate }

function news(a, max) {
  const f = a.dados.fonte, dates = codesOf(a).map(c => max[c]); if (!dates.length || !dates.every(d => ISO.test(d || ''))) return null;
  const to = dates.sort()[0], known = ISO.test(f.end || ''), end = known ? f.end : String(a.created_at).slice(0, 10), q = known && ['a', 't', 'm', 's', 'd'].includes(f.freq) ? f.freq : 'm'; // salva antes deste aviso: só vale o mês seguinte ao salvamento
  const ok = q === 's' || q === 'd' ? Date.parse(to) - Date.parse(end) >= 7 * 864e5 : period(to, q) > period(end, q);
  return ok ? to : null;
}
export async function checkNews() {
  if (net.off || Date.now() - last < 6e4 || !await isAuthenticated()) return;
  last = Date.now();
  try {
    const list = (await fetchAnalyses()).filter(a => codesOf(a).length), codes = [...new Set(list.flatMap(codesOf))].slice(0, 20), s = store();
    if (!codes.length) { fresh = new Map(); return tell(); }
    let max = s.max || {};
    if (!(Date.now() - s.at < EVERY) || !codes.every(c => c in max)) {
      ({ ultimos: max } = await apiRequest(`/bcb/ultimos?codigos=${codes.join(',')}`)); for (const c of codes) max[c] ??= ''; keep({ at: Date.now(), max });
    }
    fresh = new Map(list.map(a => [String(a.id), { nome: a.nome, ate: news(a, max) }]).filter(([, v]) => v.ate)); tell();
  } catch (e) { console.warn('aviso do Banco Central:', e.message); }
}
const tell = () => { document.querySelectorAll('.aviso-bc').forEach(e => { e.innerHTML = inner(); }); document.dispatchEvent(new CustomEvent('slope:aviso')); };
const day = d => new Date(`${d}T12:00`).toLocaleDateString(document.documentElement.lang);
export const isFresh = id => fresh.get(String(id))?.ate || '';
const seenKey = v => `${v[0]}:${v[1].ate}`;
function inner() {
  const hid = new Set(store().hid || []), l = [...fresh].filter(v => !hid.has(seenKey(v))); if (!l.length) return '';
  return `<div class="ab"><span class="ab-i" aria-hidden="true">🔔</span><div><b>${L('Saiu dado novo do Banco Central', 'New Central Bank data is out')}</b><p>${l.length > 1 ? L(`${l.length} análises suas podem ser atualizadas.`, `${l.length} of your analyses can be updated.`) : L('Uma análise sua pode ser atualizada.', 'One of your analyses can be updated.')}</p>
    <div class="base-row">${l.slice(0, SHOW).map(([id, v]) => `<button type="button" class="btn-ghost" data-ab="${esc(id)}">🔄 <span class="history-title ab-n">${esc(v.nome)}</span> · ${L('até', 'up to')} ${day(v.ate)}</button>`).join('')}${l.length > SHOW ? `<button type="button" class="btn-ghost" data-ab="*">${L(`Mais ${l.length - SHOW}`, `${l.length - SHOW} more`)}</button>` : ''}</div></div><button type="button" class="ab-x" data-ab="x" aria-label="${L('Dispensar aviso', 'Dismiss notice')}">✕</button></div>`;
}
export const avisoHTML = () => `<div class="aviso-bc">${inner()}</div>`;

export function initAvisos() {
  const st = document.createElement('style');
  st.textContent = `.ab{display:flex;gap:14px;align-items:flex-start;background:rgba(255,179,71,.08);border:1px solid var(--acc2);border-radius:var(--r-card);padding:14px 16px;margin-bottom:20px;color:var(--txt)}.ab>div{flex:1;min-width:0}.ab-i{font-size:20px}.ab b{font-size:14.5px}.ab p{margin:3px 0 10px!important;font-size:13px!important;color:var(--txt2)}.ab .base-row{margin:0}.ab .btn-ghost{font-size:13px;padding:8px 14px;max-width:100%;overflow-wrap:anywhere}.ab-n{font:inherit!important;color:inherit!important;display:inline;margin:0!important}.ab-x{width:36px;height:36px;border:0;background:none;color:var(--txt2);font-size:15px;cursor:pointer;flex:none}#panel-guia .ab{margin-right:20px}@media(max-width:640px){#panel-guia .ab{margin:0 14px 16px}}`;
  document.head.appendChild(st);
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-ab]'); if (!b) return; const id = b.dataset.ab;
    if (id === 'x') { keep({ hid: [...fresh].map(seenKey) }); tell(); return; }
    if (id === '*') { window.switchTab('historico', document.getElementById('btn-historico')); return; }
    b.disabled = true; try { await refreshSaved(await fetchAnalysis(id)); } catch (err) { showToast(err.message, 'err'); } finally { b.disabled = false; }
  });
  document.addEventListener('slope:tab', e => { if (['guia', 'analises', 'historico'].includes(e.detail)) setTimeout(checkNews, 1500); });
  document.addEventListener('slope:saved', () => { last = 0; }); document.addEventListener('slope:deleted', ({ detail: id }) => { if (fresh.delete(String(id))) tell(); });
  window.addEventListener('slope:lang', tell);
}
