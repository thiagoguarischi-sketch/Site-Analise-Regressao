// "Relatar problema": texto da pessoa e, se ela quiser, detalhes técnicos. Os dados da análise nunca vão.
import { API_BASE, APP_VERSION } from '../config/constants.js';
import { authHeaders, reach } from '../services/supabaseService.js';
import { recursos } from '../services/recursosService.js';
import { closeSheet, folha, guard } from './folha.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

let lastError = '', on = false;
const note = (msg, src, line) => { lastError = `${String(msg || '').slice(0, 300)}${src ? ` (${String(src).split(/[?#]/)[0].replace(/^.*\/(src|vendor)\//, '$1/')}:${line || 0})` : ''}`; };
window.addEventListener('error', e => { if (e.message) note(e.message, e.filename, e.lineno); });
window.addEventListener('unhandledrejection', e => note(e.reason?.message || e.reason));
const screen = () => (/^#(ver|share)=/.test(location.hash) ? 'link' : location.hash.slice(1, 61) || 'inicio'); // o código de um link nunca vai

export const canReport = () => on;
export function openRelatar() {
  const d = { screen: screen(), version: APP_VERSION, browser: navigator.userAgent.slice(0, 300), last_error: lastError };
  const rows = [[L('Tela', 'Screen'), d.screen], [L('Versão', 'Version'), d.version], [L('Navegador', 'Browser'), d.browser], [L('Último erro', 'Last error'), d.last_error || L('nenhum', 'none')]];
  const box = folha(`<form><p class="hist-count">${L('Conte o que aconteceu e o que você esperava. Não escreva senhas nem dados de clientes.', 'Tell us what happened and what you expected. Do not write passwords or customer data.')}</p>
    <textarea class="cel-find" rows="5" maxlength="2000" required aria-label="${L('Descrição do problema', 'Problem description')}"></textarea>
    <label class="rl-tec"><input type="checkbox" checked> ${L('Enviar também os detalhes técnicos abaixo', 'Also send the technical details below')}</label>
    <dl class="rl-det">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p class="hist-count">${L('Os dados da sua análise não são enviados. Com a conta aberta, o relato fica ligado a ela.', 'Your analysis data is not sent. If you are logged in, the report is linked to your account.')}</p>
    <button type="submit" class="btn-primary">${L('Enviar relato', 'Send report')}</button></form>`, L('Relatar problema', 'Report a problem'));
  const f = box.querySelector('form'), t = f.querySelector('textarea'), c = f.querySelector('[type=checkbox]'), b = f.querySelector('[type=submit]'); t.focus();
  c.addEventListener('change', () => { f.querySelector('.rl-det').style.display = c.checked ? '' : 'none'; });
  f.addEventListener('submit', e => {
    e.preventDefault(); const message = t.value.trim(); if (!message) return; b.disabled = true;
    guard(async () => {
      let r; try { r = await reach(`${API_BASE}/relatos`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...await authHeaders() }, body: JSON.stringify({ message, ...(c.checked ? d : {}) }) }); } catch { throw new Error(L('O servidor não respondeu. Tente de novo.', 'The server did not respond. Try again.')); }
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      closeSheet(); showToast(L('Relato enviado. Obrigado!', 'Report sent. Thank you!'), 'ok');
    }).finally(() => { b.disabled = false; });
  });
}
export async function initRelatar() { on = (await recursos()).relatos; for (const id of ['btn-relatar', 'about-relatar']) document.getElementById(id).style.display = on ? '' : 'none'; }
