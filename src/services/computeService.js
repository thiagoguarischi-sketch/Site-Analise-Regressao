// Thin client: delegates all statistical computation to the backend.
// Keeps proprietary algorithms server-side and out of browser DevTools.

import { authHeaders, LOCAL, net, reach } from './supabaseService.js';
import { API_BASE } from '../config/constants.js';
import { L } from '../core/utils.js';

// Como seguir sem conta, para quem fecha a tela de entrada
const HINT = {
  linhas: () => L('sem conta, use até 500 linhas.', 'without an account, use up to 500 rows.'),
  recurso: () => L('sem conta, use o ARIMA com ordens manuais. O teste de previsão exige conta.', 'without an account, use ARIMA with manual orders. Forecast testing requires an account.'),
  cota: () => L('limite sem conta atingido. Espere até 15 minutos.', 'limit without an account reached. Wait up to 15 minutes.'),
};

/**
 * Run a statistical analysis on the server.
 * @param {string} tipo   - Analysis type ('linear', 'multiple', 'logistic', 'polynomial',
 *                          'quantile', 'ridge', 'lasso', 'regularized',
 *                          'serie', 'arima', 'garch', 'var')
 * @param {object} params - Model hyperparameters (degree, lambda, p, d, q, etc.)
 * @param {object} dados  - Input data arrays (xs, ys, Xs, Y, values, matrix, etc.)
 * @returns {Promise<object>} The result object (same shape as the former local compute functions)
 */
let link = ''; // leitura de um link público: o servidor confere o código e refaz a conta sem pedir conta
export const setLink = t => { link = t; };

export async function analyze(tipo, params, dados) {
  let res; if (net.off && !LOCAL) throw new Error(L('sem conexão com o servidor.', 'no connection to the server.'));
  try {
    res = await reach(`${API_BASE}/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(link ? { 'X-Slope-Link': link } : await authHeaders()) }, body: JSON.stringify({ tipo, params, dados }) });
  } catch (_) { throw new Error(L('o servidor não respondeu.', 'the server did not respond.')); }
  const json = await res.json().catch(() => ({}));
  if (res.ok) return json.result;
  if (json.code !== 'login') throw new Error(json.error || `HTTP ${res.status}`);
  // Trava do modo demo: abre a entrada e, depois do login, refaz este mesmo cálculo
  return new Promise((ok, no) => window.dispatchEvent(new CustomEvent('slope:login', { detail: {
    reason: json.reason, resume: () => analyze(tipo, params, dados).then(ok, no),
    cancel: () => no(new Error(HINT[json.reason]?.() || L('entre com sua conta para continuar.', 'log in to continue.'))),
  } })));
}
