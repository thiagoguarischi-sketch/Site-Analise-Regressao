// Comparador de modelos: placar por erro em linhas fora do ajuste. O cálculo é do servidor (tipo "compare").
import { analyze } from '../services/computeService.js';
import { downloadCSV } from '../services/exportService.js';
import { C, axis } from '../charts/baseChart.js';
import { esc, fmt, L, reveal, dec } from '../core/utils.js';
import { plainCard } from './conclusao.js';
import { showToast } from './notifications.js';
import { put } from './base.js';

const $ = id => document.getElementById(id);
let last = null, chart = null;
export const compareNote = () => last?.note || '';

export function modelName(m, names) {
  const x = names[m.x];
  return { mean: L('Só a média', 'Mean only'), linear: `${L('Linear', 'Linear')}: ${x}`, poly: `${L('Polinomial grau', 'Polynomial degree')} ${m.degree}: ${x}`, median: `${L('Mediana', 'Median')}: ${x}`, multiple: L('Múltipla', 'Multiple'),
    ridge: `Ridge (λ = ${dec(m.lambda)})`, lasso: `Lasso (λ = ${dec(m.lambda)})` }[m.id];
}

export async function runCompare({ Xs, Y, names, yName, note }) {
  try { last = { ...await analyze('compare', {}, { Xs, Y }), Xs, Y, names, yName, note }; } catch (e) { showToast(window.t('toast-server-err') + e.message, 'err'); return; }
  $('cmp-empty').style.display = 'none'; $('cmp-results').style.display = 'block';
  render(); reveal('cmp-results');
  showToast(L('Comparação pronta.', 'Comparison ready.'), 'ok');
}

// Tira o placar da tela. Devolve como trazê-lo de volta
export function hideCompare() {
  const old = last, show = on => { $('cmp-empty').style.display = on ? 'none' : ''; $('cmp-results').style.display = on ? 'block' : 'none'; };
  last = null; show(false);
  return () => { if (old) { last = old; show(true); render(); } };
}

function render() {
  const { models, names } = last, ok = models.filter(m => !m.failed), off = models.filter(m => m.failed), v = (x, d) => (x == null ? '—' : fmt(x, d));
  plainCard('comparar', last, 'cmp-results');
  $('cmp-tbl').innerHTML = `<table class="data-table"><thead><tr>${[L('Modelo', 'Model'), L('Erro típico', 'Typical error'), 'MAE', L('Ganho', 'Gain'), L('Coeficientes', 'Coefficients'), L('R² ajustado', 'Adjusted R²'), 'AIC', 'BIC', ''].map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>
    ${ok.map((m, i) => `<tr><td><b>${esc(modelName(m, names))}</b>${m.pick ? `<span class="cmp-tag pick">${L('Indicado', 'Suggested')}</span>` : ''}${m.best ? `<span class="cmp-tag">${L('Menor erro', 'Lowest error')}</span>` : m.tie && !m.pick ? `<span class="cmp-tag">${L('Empate', 'Tie')}</span>` : ''}</td>
      <td>${v(m.rmse)}</td><td>${v(m.mae)}</td><td>${m.id === 'mean' ? '—' : dec((m.gain * 100).toFixed(1)) + '%'}</td><td>${m.p}</td><td>${m.id === 'mean' ? '—' : v(m.r2adj)}</td><td>${v(m.aic, 1)}</td><td>${v(m.bic, 1)}</td>
      <td>${m.id === 'mean' ? '' : `<button class="btn-ghost" style="font-size:12px;padding:5px 10px" data-i="${i}">${L('Abrir', 'Open')}</button>`}</td></tr>`).join('')}</tbody></table>
    ${off.length ? `<p class="cmp-note">${L('Sem solução nestes dados', 'No solution with this data')}: ${off.map(m => esc(modelName({ ...m, lambda: '—' }, names))).join(', ')}.</p>` : ''}`;
  $('cmp-tbl').onclick = e => { const b = e.target.closest('[data-i]'); if (b) open(ok[b.dataset.i]); };
  $('cmp-chart-wrap').style.height = `${Math.max(220, ok.length * 30 + 60)}px`;
  chart?.destroy();
  const X = axis(`${L('Erro típico em', 'Typical error in')} ${last.yName}`), Yx = axis('');
  chart = new Chart($('cmp-chart'), { type: 'bar', data: { labels: ok.map(m => modelName(m, names)), datasets: [{ data: ok.map(m => m.rmse), backgroundColor: ok.map(m => (m.pick ? C.y : m.tie ? 'rgba(124,131,253,.75)' : 'rgba(150,150,175,.45)')), borderRadius: 4, maxBarThickness: 20 }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ...X, beginAtZero: true }, y: { ...Yx, title: { display: false }, grid: { display: false }, ticks: { ...Yx.ticks, autoSkip: false, callback(value) { const t = this.getLabelForValue(value); return t.length > 30 ? t.slice(0, 29) + '…' : t; } } } } } });
}

// Abre o modelo na aba dele, com as mesmas linhas da comparação, e já calcula
async function open(m) {
  const { Xs, Y, names, yName, note } = last, all = ['multiple', 'ridge', 'lasso'].includes(m.id), use = all ? names.map((_, j) => j) : [m.x];
  const panel = { linear: 'nova', poly: 'polinomial', median: 'quantilica', multiple: 'multipla', ridge: 'regularizada', lasso: 'regularizada' }[m.id];
  window.switchTab(panel, document.querySelector(`#models-subbar .tab-btn[onclick*="'${panel}'"]`));
  put(panel, use.map(j => names[j]), yName, Y.map((y, i) => [...use.map(j => Xs[j][i]), y]), note);
  if (m.id === 'poly') window.poSetDegree(m.degree, document.querySelectorAll('#po-degree-btns .degree-btn')[m.degree - 1]);
  if (panel === 'regularizada') { window.rrSetType(m.id); $('rr-lambda').value = m.lambda; }
  if (m.id === 'median') document.querySelector('#qr-chips .quantile-chip[data-q="0.5"]')?.classList.add('active');
  await { nova: window.runRegression, polinomial: window.runPolynomial, quantilica: window.runQuantile, multipla: window.runMultiple, regularizada: window.runRegularized }[panel]();
}

export function cmpExportCSV() {
  if (!last) return;
  downloadCSV('comparacao_modelos.csv', ['Modelo', 'RMSE_fora_da_amostra', 'MAE_fora_da_amostra', 'Ganho_sobre_a_media', 'Coeficientes', 'R2_ajustado', 'AIC', 'BIC', 'Situacao'],
    last.models.filter(m => !m.failed).map(m => [modelName(m, last.names), m.rmse, m.mae, m.gain, m.p, m.id === 'mean' ? '' : m.r2adj ?? '', m.aic ?? '', m.bic ?? '', m.pick ? 'Indicado' : m.best ? 'Menor erro' : m.tie ? 'Empate' : '']));
}
window.compareRerender = () => { if (last) render(); };
