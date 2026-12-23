// Ridge e Lasso com vários X: cartões, tabela de coeficientes, observado × previsto, caminho dos coeficientes e exportação.
import { fmt, L, esc, dec } from '../core/utils.js';
import { C, axis, legendStyle } from '../charts/baseChart.js';
import { S, cell, zebra, buildWS, mergeRange, buildRawSheet, buildKPISheet, downloadCSV } from '../services/exportService.js';

const COLOR = { ols: 'rgba(170,170,190,.9)', ridge: '#7B6FFF', lasso: '#FFB347' }, NAME = { ols: 'OLS', ridge: 'Ridge', lasso: 'Lasso' };
const PATH = ['#7B6FFF', '#00D4A0', '#FFB347', '#FF6B6B', '#64C8FF', '#C864FF', '#C9B458', '#4FBF8B', '#E58FB1', '#8FA3BF'];
let main = null, path = null;

export const shown = r => ['ols', ...(r.type === 'both' ? ['ridge', 'lasso'] : [r.type])].filter(k => r[k]);
// Menor erro fora da amostra entre os modelos na tela; empate fica com o primeiro (MQO)
export const winner = r => shown(r).filter(k => r.cv[k] != null).reduce((b, k) => (b && r.cv[k] >= r.cv[b] * (1 - 1e-9) ? b : k), null);
const num = v => (v === 0 ? '0' : fmt(v));

export function renderMulti(r, tip) {
  const ks = shown(r), win = winner(r), $ = id => document.getElementById(id);
  $('rr-coef-cards').innerHTML = ks.map(k => `<div style="background:var(--bg3);border:1px solid var(--brd);border-radius:10px;padding:14px;border-top:3px solid ${COLOR[k]}">
      <div style="font-size:12px;font-weight:700;color:var(--txt);margin-bottom:10px">${NAME[k]}${k === win ? ' ✓' : ''}</div>
      <div class="metrics-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        ${[[fmt(r[k].r2), 'R²'], [fmt(r.cv[k]), L('Erro fora da amostra', 'Out-of-sample error')], [`${r[k].nonzero}/${r.names.length}`, L('Variáveis', 'Variables')]].map(([v, t]) => `<div class="metric" style="padding:8px 4px"><div class="metric-val" style="font-size:15px">${v}</div><div class="metric-lab">${t}</div></div>`).join('')}
      </div></div>`).join('');
  $('rr-global-tests').innerHTML = r.ols ? '' : `<div class="alert alert-warn">${L('Sem OLS para comparar: há variáveis demais para as linhas, ou variáveis repetidas. Ridge e Lasso funcionam assim mesmo.', 'No OLS to compare: too many variables for the rows, or repeated variables. Ridge and Lasso still work.')}</div>`;

  const ys = r.Y, all = [...ys, ...ks.flatMap(k => r[k].yhat)], lo = all.reduce((a, b) => Math.min(a, b)), hi = all.reduce((a, b) => Math.max(a, b)), main2 = ks.filter(k => k !== 'ols');
  main?.destroy();
  main = new Chart($('rr-chart-main'), {
    data: { datasets: [
      ...main2.map(k => ({ type: 'scatter', label: `${NAME[k]} (λ=${dec(r.lambda)})`, data: ys.map((y, i) => ({ x: r[k].yhat[i], y })), backgroundColor: COLOR[k], pointRadius: 4, pointStyle: k === 'lasso' ? 'triangle' : 'circle' })),
      { type: 'line', label: L('Previsão perfeita', 'Perfect prediction'), data: [{ x: lo, y: lo }, { x: hi, y: hi }], borderColor: C.diag, borderWidth: 1.5, borderDash: [4, 4], pointRadius: 0 },
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: legendStyle(11) }, scales: { x: { type: 'linear', ...axis(L('Previsto', 'Predicted')) }, y: { type: 'linear', ...axis(r.ly, C.y) } } },
  });
  $('rr-legend').innerHTML = '';

  const big = Math.max(...ks.flatMap(k => r[k].std.map(Math.abs)), 1e-12), rank = main2[main2.length - 1], order = r.names.map((_, i) => i).sort((a, b) => Math.abs(r[rank].std[b]) - Math.abs(r[rank].std[a]));
  $('rr-coef-tbl').innerHTML = `<table class="data-table"><thead><tr><th>${L('Variável', 'Variable')}</th>${ks.map(k => `<th>${NAME[k]}</th>`).join('')}<th>${L('Peso', 'Weight')} (${NAME[rank]})</th></tr></thead><tbody>
      ${order.map(i => `<tr><td>${esc(r.names[i])}</td>${ks.map(k => `<td${r[k].betas[i] === 0 ? ' style="color:var(--txt3)"' : ''}>${num(r[k].betas[i])}</td>`).join('')}<td><span style="display:inline-block;height:8px;border-radius:4px;background:${COLOR[rank]};width:${Math.round(Math.abs(r[rank].std[i]) / big * 70)}px"></span> ${num(r[rank].std[i])}</td></tr>`).join('')}
      <tr><td>${L('Intercepto', 'Intercept')}</td>${ks.map(k => `<td>${fmt(r[k].b0)}</td>`).join('')}<td>—</td></tr></tbody></table>
    <p style="font-size:11px;color:var(--txt3);margin-top:6px;padding:0 4px">${L('Peso: coeficiente com tudo na mesma escala (desvios-padrão). Serve para comparar variáveis.', 'Weight: coefficient with everything on the same scale (standard deviations). Use it to compare variables.')} ${L(`Erro fora da amostra: RMSE por validação cruzada (${r.cv.folds === r.Y.length ? 'uma linha por vez' : r.cv.folds + ' blocos'}).`, `Out-of-sample error: cross-validated RMSE (${r.cv.folds === r.Y.length ? 'one row at a time' : r.cv.folds + ' folds'}).`)}</p>
    <div style="font-size:12px;color:var(--txt2);margin-top:8px;padding:0 4px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">${tip}</div>`;

  const kind = r.type === 'ridge' ? 'ridge' : 'lasso', sw = kind === 'ridge' ? r.sweepRidge : r.sweepLasso, vals = sw.flatMap(s => s.std), lim = [Math.min(...vals, 0), Math.max(...vals, 0)];
  $('rr-lambda-hint').innerHTML = `<b>${NAME[kind]}, λ = ${dec(r.lambda)}</b>: ${window.t('rr-penalty-hint')}`;
  path?.destroy();
  path = new Chart($('rr-chart-lambda'), {
    data: { datasets: [
      ...r.names.map((n, i) => ({ type: 'line', label: n, data: sw.map(s => ({ x: Math.log10(s.lambda), y: s.std[i] })), borderColor: PATH[i % PATH.length], borderDash: i >= PATH.length ? [6, 3] : [], borderWidth: 2, pointRadius: 0, fill: false })),
      ...(r.lambda > 0 ? [{ type: 'line', label: L('λ usado', 'λ in use'), data: lim.map(y => ({ x: Math.log10(r.lambda), y })), borderColor: C.diag, borderWidth: 1.5, borderDash: [4, 4], pointRadius: 0 }] : []),
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: legendStyle(10) }, scales: { x: { type: 'linear', ...axis('log₁₀(λ)') }, y: axis(L('Peso', 'Weight')) } },
  });
}
export function clearMulti() { main?.destroy(); path?.destroy(); main = path = null; }

export function multiExcel(r, name) {
  const wb = XLSX.utils.book_new(), add = (ws, t) => XLSX.utils.book_append_sheet(wb, ws, t), ks = ['ols', 'ridge', 'lasso'].filter(k => r[k]);
  const sheet = (title, head, rows, w) => { const ws = buildWS([[cell(title, S.title)], head.map(h => cell(h, S.hBlue)), ...rows.map((x, i) => x.map(v => cell(v, zebra(i) ? S.even : S.odd)))], w); mergeRange(ws, 0, 0, 0, head.length - 1); return ws; };
  add(buildRawSheet('ID', r.names, r.ly, r.Y.map((y, i) => [i + 1, ...r.Xs.map(x => x[i]), y, 'Regularizada', name]), name), 'RAW_DATA');
  add(sheet(`COEFICIENTES — ${name}`, ['Variável', ...ks.map(k => NAME[k]), ...ks.map(k => `${NAME[k]} (padronizado)`)], [['Intercepto', ...ks.map(k => r[k].b0), ...ks.map(() => '')], ...r.names.map((n, i) => [n, ...ks.map(k => r[k].betas[i]), ...ks.map(k => r[k].std[i])])], [24, ...ks.flatMap(() => [16, 18])]), 'COEFICIENTES');
  add(sheet(`PREVISÕES — ${name}`, ['ID', r.ly, ...ks.map(k => `Previsto ${NAME[k]}`)], r.Y.map((y, i) => [i + 1, y, ...ks.map(k => r[k].yhat[i])]), [8, 14, 16, 16, 16]), 'PREVISOES');
  for (const [k, sw] of [['RIDGE', r.sweepRidge], ['LASSO', r.sweepLasso]]) add(sheet(`CAMINHO DO λ, ${k} — ${name}`, ['λ', 'RMSE fora da amostra', ...r.names], sw.map(s => [s.lambda, s.rmse, ...s.std]), [12, 20, ...r.names.map(() => 14)]), `LAMBDA_${k}`);
  add(buildKPISheet([{ section: '📌 MODELO' }, { label: 'Nome', value: name }, { label: 'λ', value: r.lambda }, { label: 'Linhas', value: r.Y.length }, { label: 'Variáveis X', value: r.names.length },
    ...ks.flatMap(k => [{ section: NAME[k] }, { label: 'R²', value: fmt(r[k].r2) }, { label: 'RMSE fora da amostra', value: fmt(r.cv[k]) }, { label: 'Variáveis usadas', value: r[k].nonzero }]),
    ...['ridge', 'lasso'].filter(k => r.best[k]).map(k => ({ label: `λ sugerido, ${NAME[k]}`, value: r.best[k].lambda }))].map(x => (x.section && !x.label ? { ...x, label: x.section } : x)), name), 'MODEL_KPIs');
  XLSX.writeFile(wb, name.replace(/[^a-zA-Z0-9_-]/g, '_') + '_BI.xlsx');
}
export function multiCSV(r, name) {
  const ks = ['ols', 'ridge', 'lasso'].filter(k => r[k]);
  downloadCSV(`${name}.csv`, [...r.names, r.ly, ...ks.map(k => `Yhat_${NAME[k]}`)], r.Y.map((y, i) => [...r.Xs.map(x => x[i]), y, ...ks.map(k => r[k].yhat[i])]));
}
