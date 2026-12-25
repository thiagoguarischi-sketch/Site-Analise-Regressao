// Regressão polinomial — Vandermonde + OLS, comparação de graus, diagnóstico residual.

import { plainCard } from '../ui/conclusao.js';
import { fmt, colFmt, term, L, hideEl, fmtP, esc, rmse, mae, mape, qualLabel, reveal, dec, fmtDot } from '../core/utils.js';
import { showToast } from '../ui/notifications.js';
import { askLogin } from '../services/supabaseService.js';
import { saveAnalysisRequest } from '../services/analysisService.js';
import { analyze } from '../services/computeService.js';
import { callAI, aiLoadingHTML, aiResultHTML, aiFallbackHTML } from '../services/authService.js';
import {
  S, cell, zebra, buildWS, mergeRange, downloadCSV,
  buildRawSheet, buildPredSheet, buildResidSheet, buildKPISheet, buildCompSheet,
  buildDashSheet, buildInsightsSheet,
} from '../services/exportService.js';
import { switchTab } from '../ui/dashboard.js';
import { loadHistory, updateProfileStats } from '../ui/tables.js';
import {
  createResidualsVsFitted, createHistogram, createQQPlot,
} from '../charts/residualPlot.js';
import { createPolynomialCurve } from '../charts/dashboardCharts.js';

let poLastResult = null;
export const getPoLastResult = () => poLastResult;
let poDegree = 1;
const POC = {};

const poHints = d => ({
  1: L('Grau 1 = regressão linear simples', 'Degree 1 = simple linear regression'),
  2: L('Grau 2 = parábola (U ou arco)', 'Degree 2 = parabola (U or arch)'),
  3: L('Grau 3 = curva cúbica (inflexão)', 'Degree 3 = cubic curve (inflection)'),
  4: L('Grau 4 = dois vales/picos', 'Degree 4 = two valleys/peaks'),
  5: L('Grau 5 = curva muito flexível', 'Degree 5 = very flexible curve'),
  6: L('Grau 6 = ajuste muito alto (risco de overfitting)', 'Degree 6 = very tight fit (overfitting risk)'),
}[d] || '');

export function poSetDegree(d, btn) {
  poDegree = d;
  document.querySelectorAll('#po-degree-btns .degree-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  document.getElementById('po-degree-hint').textContent = poHints(d);
}

async function computePolynomial(xs, ys, degree) {
  return analyze('polynomial', { degree }, { xs, ys });
}

// Avalia na variável padronizada: potências de x bruto (ex.: ano) perdem precisão
function poEval(res, x) {
  const u = (x - res.center) / res.scale;
  return res.betaU.reduceRight((s, b) => s * u + b, 0);
}

export async function poAutoSelectDegree() {
  const { xs, ys } = poGetData();
  if (xs.length < 4) { showToast(window.t('toast-min4-pairs'), 'err'); return; }
  let bestDeg = 1, bestR2adj = -Infinity;
  for (let d = 1; d <= Math.min(6, xs.length - 2); d++) {
    try {
      const r = await computePolynomial(xs, ys, d);
      if (r && r.r2adj > bestR2adj) { bestR2adj = r.r2adj; bestDeg = d; }
    } catch (_) {}
  }
  poDegree = bestDeg;
  document.querySelectorAll('#po-degree-btns .degree-btn').forEach((b, i) => {
    b.classList.toggle('active', i + 1 === bestDeg);
  });
  document.getElementById('po-degree-hint').textContent = `${window.t('poly-best-degree')}${bestDeg} (R²adj = ${dec(bestR2adj.toFixed(4))})`;
  showToast(`${window.t('toast-poly-best-degree')}${bestDeg}`, 'ok');
}

export function poInitRows(n = 8) {
  document.getElementById('po-data-rows').innerHTML = '';
  for (let i = 0; i < n; i++) poAddRow();
  poUpdateCount();
}

export function poAddRow() {
  const container = document.getElementById('po-data-rows');
  const i = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">${i}</span>
    <input class="data-input" type="number" placeholder="x" oninput="poUpdateCount()" step="any">
    <input class="data-input" type="number" placeholder="y" oninput="poUpdateCount()" step="any">`;
  container.appendChild(row);
  poUpdateCount();
}

export function poAddRowTop() {
  const container = document.getElementById('po-data-rows');
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">1</span>
    <input class="data-input" type="number" placeholder="x" oninput="poUpdateCount()" step="any">
    <input class="data-input" type="number" placeholder="y" oninput="poUpdateCount()" step="any">`;
  container.prepend(row);
  Array.from(container.children).forEach((r, i) => {
    const span = r.querySelector('.data-row-n');
    if (span) span.textContent = i + 1;
  });
  poUpdateCount();
  row.querySelector('input').focus();
}

export function poClearRows() {
  document.getElementById('po-data-rows').innerHTML = '';
  poInitRows();
  document.getElementById('po-results').style.display = 'none';
  poLastResult = null;
  document.getElementById('po-btn-save').style.display = 'none';
}

function poGetData() {
  const rows = document.getElementById('po-data-rows').children;
  const xs = [], ys = [];
  for (const row of rows) {
    const inputs = row.querySelectorAll('input');
    const x = parseFloat(inputs[0].value), y = parseFloat(inputs[1].value);
    if (!isNaN(x) && !isNaN(y)) { xs.push(x); ys.push(y); }
  }
  return { xs, ys };
}

export function poUpdateCount() {
  const { xs } = poGetData();
  document.getElementById('po-data-count').textContent = `${xs.length} ${window.t(xs.length !== 1 ? 'par-plural' : 'par-single')}`;
  document.getElementById('po-dh-x').textContent = document.getElementById('po-label-x').value || 'X';
  document.getElementById('po-dh-y').textContent = document.getElementById('po-label-y').value || 'Y';
}

export function poLoadExample() {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const examples = [
    { name: isEn ? 'Plant Growth'        : 'Crescimento Planta',
      lx:   isEn ? 'Weeks'              : 'Semanas',
      ly:   isEn ? 'Height (cm)'        : 'Altura (cm)',
      xs: [1,2,3,4,5,6,7,8,9,10], ys: [2.1,5.8,11.2,18.5,24.1,28.3,30.9,32.1,32.8,33.0] },
    { name: isEn ? 'Fuel Consumption'    : 'Consumo de Combustível',
      lx:   isEn ? 'Speed (km/h)'       : 'Velocidade (km/h)',
      ly:   isEn ? 'Consumption (L/100km)' : 'Consumo (L/100km)',
      xs: [40,50,60,70,80,90,100,110,120,130], ys: [9.2,7.5,6.4,5.8,5.5,5.8,6.5,7.8,9.6,12.0] },
    { name: isEn ? 'Profit vs Price'     : 'Lucro vs Preço',
      lx:   isEn ? 'Price (R$)'         : 'Preço (R$)',
      ly:   isEn ? 'Profit ($k)'        : 'Lucro (R$k)',
      xs: [10,15,20,25,30,35,40,45,50,55], ys: [5,18,35,52,68,75,72,60,40,15] },
  ];
  const ex = examples[Math.floor(Math.random() * examples.length)];
  document.getElementById('po-analysis-name').value = ex.name;
  document.getElementById('po-label-x').value = ex.lx;
  document.getElementById('po-label-y').value = ex.ly;
  document.getElementById('po-data-rows').innerHTML = '';
  ex.xs.forEach((x, i) => {
    poAddRow();
    const rows = document.getElementById('po-data-rows').children;
    const last = rows[rows.length - 1];
    last.querySelectorAll('input')[0].value = x;
    last.querySelectorAll('input')[1].value = ex.ys[i];
  });
  for (let i = ex.xs.length; i < 8; i++) poAddRow();
  poUpdateCount();
}

export async function runPolynomial() {
  const { xs, ys } = poGetData();
  if (xs.length < poDegree + 2) { showToast(`${window.t('lbl-enter-at-least')} ${poDegree + 2} ${window.t('par-plural')} (${window.t('lbl-degree')} ${poDegree}).`, 'err'); return; }

  const lx = document.getElementById('po-label-x').value || 'X';
  const ly = document.getElementById('po-label-y').value || 'Y';
  let res;
  try {
    res = await computePolynomial(xs, ys, poDegree);
  } catch (e) { showToast(window.t('toast-server-err') + e.message, 'err'); return; }
  if (!res) { showToast(window.t('toast-calc-err-poly'), 'err'); return; }
  res.xs = xs; res.ys = ys; res.labelX = lx; res.labelY = ly;
  poLastResult = res;
  hideEl('po-pred-result');

  renderPolynomialResults(res, xs, ys, lx, ly);
  document.getElementById('po-results').style.display = 'block';
  document.getElementById('po-btn-save').style.display = 'inline-flex';
  poGenerateAI(res);
  reveal('po-results');
  showToast(window.t('toast-done-poly'), 'ok');
}

async function renderPolynomialResults(res, xs, ys, lx, ly) {
  plainCard('polinomial', res, 'po-results');
  const compareEl = document.getElementById('po-degree-compare');
  let bestDeg = 1, bestR2adj = -Infinity;
  const maxDeg = Math.min(6, xs.length - 2);
  const degResults = [];
  for (let d = 1; d <= maxDeg; d++) {
    try {
      const r = await computePolynomial(xs, ys, d);
      degResults.push({ d, r });
      if (r && r.r2adj > bestR2adj) { bestR2adj = r.r2adj; bestDeg = d; }
    } catch (_) {}
  }
  if (poLastResult !== res) return; // outro cálculo começou enquanto os graus eram comparados
  compareEl.innerHTML = '';
  for (const { d, r } of degResults) {
    if (!r) continue;
    const isBest = d === bestDeg;
    const card = document.createElement('div');
    card.className = 'degree-compare-card' + (isBest ? ' best' : '');
    card.onclick = () => {
      poSetDegree(d, null);
      document.querySelectorAll('#po-degree-btns .degree-btn').forEach((b, i) => b.classList.toggle('active', i + 1 === d));
      runPolynomial();
    };
    card.innerHTML = `<div class="dc-degree">${window.t('reg-degree-lbl')} ${d}${isBest ? ' ★' : ''}</div><div class="dc-r2">${dec(r.r2.toFixed(3))}</div><div class="dc-r2adj">R²adj ${dec(r.r2adj.toFixed(3))}</div>`;
    compareEl.appendChild(card);
  }
  document.getElementById('po-best-degree-alert').innerHTML =
    `<div class="alert alert-ok">${window.t('poly-best-lbl')}: <b>${window.t('reg-degree-lbl')} ${bestDeg}</b> (R²adj = ${dec(bestR2adj.toFixed(4))})${bestDeg !== res.degree ? ` — ${window.t('reg-degree-lbl')} ${res.degree}` : ''}. Clique em um card para mudar.</div>`;

  const superscript = ['', '', '²', '³', '⁴', '⁵', '⁶'];
  const eqParts = res.beta.map((b, j) => {
    if (j === 0) return fmt(b);
    return `${term(b)}·X${superscript[j] ?? '^' + j}`;
  });
  document.getElementById('po-equation').innerHTML = `<b>Ŷ = ${eqParts.join('')}</b>`;

  document.getElementById('po-metrics').innerHTML = `
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r2)}</div><div class="metric-lab">R²</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r2adj)}</div><div class="metric-lab">${window.t('reg-r2adj-lbl')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc2)">${fmt(res.se)}</div><div class="metric-lab">${window.t('reg-std-error')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc2)">${fmt(res.Fstat)}</div><div class="metric-lab">F-stat</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${res.n}</div><div class="metric-lab">n</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--x)">${res.degree}</div><div class="metric-lab">${window.t('reg-degree-lbl')}</div></div>`;

  document.getElementById('po-global-tests').innerHTML = res.perfect ? `<div class="alert alert-warn">${L('Ajuste exato: todos os pontos estão na curva. Testes t, F e de resíduos não se aplicam.', 'Exact fit: every point is on the curve. t, F and residual tests do not apply.')}</div>` : `
    <div class="alert ${res.pF < 0.05 ? 'alert-ok' : 'alert-err'}">
      <b>${window.t('test-f-global')}:</b> F(${res.df_reg},${res.df_resid})=${fmt(res.Fstat)}, p=${fmtP(res.pF)}
      — ${window.t('anova-regression')} ${res.pF < 0.05 ? window.t('stat-sig') : window.t('stat-not-sig')}
    </div>`;

  const superFull = ['β₀', 'β₁·X', 'β₂·X²', 'β₃·X³', 'β₄·X⁴', 'β₅·X⁵', 'β₆·X⁶'];
  const pClass = p => p < 0.05 ? 'sig-high' : p < 0.1 ? 'sig-med' : 'sig-none';
  const pSig = p => p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : p < 0.1 ? '†' : '';
  const rows = res.beta.map((b, j) => `<tr>
    <td>${superFull[j] || 'β' + j}</td>
    <td>${fmt(b)}</td><td>${fmt(res.se_beta[j])}</td>
    <td>${fmt(res.t_beta[j])}</td>
    <td class="${pClass(res.p_beta[j])}">${fmtP(res.p_beta[j])} ${pSig(res.p_beta[j])}</td>
    <td>[${fmt(res.ci_lo[j])}; ${fmt(res.ci_hi[j])}]</td>
  </tr>`).join('');
  document.getElementById('po-coef-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>${window.t('tbl-term')}</th><th>${window.t('tbl-estimate')}</th><th>${window.t('tbl-se')}</th><th>t</th><th>${window.t('tbl-pvalue')}</th><th>${window.t('tbl-ci95')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="font-size:11px;color:var(--txt3);margin-top:6px;padding:0 4px">${dec('* p<0.05 ** p<0.01 *** p<0.001 † p<0.1')}</p>`;

  document.getElementById('po-anova-tbl').innerHTML = `
    <table class="anova-table">
      <thead><tr><th>${window.t('anova-source')}</th><th>${window.t('anova-ss')}</th><th>${window.t('anova-df')}</th><th>${window.t('anova-ms')}</th><th>F</th><th>${window.t('tbl-pvalue')}</th></tr></thead>
      <tbody>
        <tr><td>${window.t('anova-regression')} (${window.t('reg-degree-lbl')} ${res.degree})</td><td>${fmt(res.SSR)}</td><td>${res.df_reg}</td><td>${fmt(res.MSR)}</td><td>${fmt(res.Fstat)}</td><td>${fmtP(res.pF)}</td></tr>
        <tr><td>${window.t('anova-residual')}</td><td>${fmt(res.SSE)}</td><td>${res.df_resid}</td><td>${fmt(res.MSE)}</td><td>—</td><td>—</td></tr>
        <tr><td><b>Total</b></td><td>${fmt(res.SST)}</td><td>${res.n - 1}</td><td>—</td><td>—</td><td>—</td></tr>
      </tbody>
    </table>`;

  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const nPts = 120;
  const step = (xMax - xMin) / nPts;
  const lineXs = Array.from({ length: nPts + 1 }, (_, i) => xMin + i * step);
  const lineYs = lineXs.map(x => poEval(res, x));

  Object.keys(POC).forEach(k => { if (POC[k]) { POC[k].destroy(); delete POC[k]; } });

  POC.main   = createPolynomialCurve('po-chart-main', xs, ys, lineXs, lineYs, res.degree, lx, ly);
  POC.resfit = createResidualsVsFitted('po-chart-resfit', res.yhat, res.resid, 'rgba(255,179,71,.6)');
  POC.hist   = createHistogram('po-chart-hist', res.resid, res.n, { bg: 'rgba(255,179,71,.5)', border: '#FFB347' });
  POC.qq     = createQQPlot('po-chart-qq', res.resid_std, res.n, { bg: 'rgba(255,179,71,.6)', lineColor: 'rgba(255,255,255,.2)' });

  const fx = colFmt(xs), fy = colFmt(ys), fr = colFmt(res.resid);
  const rRows = xs.map((x, i) => `<tr>
    <td style="padding:4px 8px;border-bottom:1px solid var(--brd);font-size:11px">${i + 1}</td>
    <td style="padding:4px 8px;border-bottom:1px solid var(--brd);font-size:11px">${fx(x)}</td>
    <td style="padding:4px 8px;border-bottom:1px solid var(--brd);font-size:11px">${fy(ys[i])}</td>
    <td style="padding:4px 8px;border-bottom:1px solid var(--brd);font-size:11px">${fy(res.yhat[i])}</td>
    <td style="padding:4px 8px;border-bottom:1px solid var(--brd);font-size:11px;color:${Math.abs(res.resid_std[i]) > 2 ? 'var(--acc)' : 'inherit'}">${fr(res.resid[i])}</td>
  </tr>`).join('');
  document.getElementById('po-resid-mini').innerHTML = `
    <table style="width:100%;border-collapse:collapse">
      <thead><tr>
        <th style="background:var(--bg3);padding:5px 8px;font-size:10px;color:var(--x);text-align:left">#</th>
        <th style="background:var(--bg3);padding:5px 8px;font-size:10px;color:var(--x);text-align:left">${esc(lx)}</th>
        <th style="background:var(--bg3);padding:5px 8px;font-size:10px;color:var(--x);text-align:left">${esc(ly)}</th>
        <th style="background:var(--bg3);padding:5px 8px;font-size:10px;color:var(--x);text-align:left">Ŷ</th>
        <th style="background:var(--bg3);padding:5px 8px;font-size:10px;color:var(--x);text-align:left">${window.t('tbl-residual')}</th>
      </tr></thead>
      <tbody>${rRows}</tbody>
    </table>`;
}

export async function poRunPrediction() {
  if (!poLastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  const xNew = parseFloat(document.getElementById('po-pred-x').value);
  if (isNaN(xNew)) { showToast(window.t('toast-enter-x'), 'err'); return; }
  const res = poLastResult;
  let pred;
  try {
    pred = await analyze('poly_pred', { xNew, beta: res.betaU, se: res.se, df_resid: res.df_resid, degree: res.degree, XtXinv: res.Uinv, center: res.center, scale: res.scale }, {});
  } catch (e) { showToast(window.t('toast-pred-err') + e.message, 'err'); return; }

  const box = document.getElementById('po-pred-result');
  box.style.display = 'block';
  box.innerHTML = `
    <div class="pred-result">
      <div style="font-size:13px;color:var(--txt2);margin-bottom:4px">${window.t('lbl-forecast-for')} ${esc(res.labelX)} = ${dec(xNew)}</div>
      <div class="pred-val">${esc(res.labelY)} ≈ ${fmt(pred.yhat)}</div>
      <div class="pred-interval">
        ${window.t('lbl-ip')} 95% ${window.t('lbl-ind-interval')}: [${fmt(pred.ipLo)}; ${fmt(pred.ipHi)}]<br>
        ${window.t('lbl-degree')} ${res.degree} | R²adj = ${dec(res.r2adj.toFixed(4))}
      </div>
    </div>`;
}

async function poGenerateAI(res) {
  const box = document.getElementById('po-ai-box');
  box.innerHTML = aiLoadingHTML();
  const superFull = ['β₀', 'β₁·X', 'β₂·X²', 'β₃·X³', 'β₄·X⁴', 'β₅·X⁵', 'β₆·X⁶'];
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const coefSummary = res.beta.map((b, j) => `${superFull[j] || 'β' + j} = ${fmtDot(b, 6)}, t=${fmtDot(res.t_beta[j])}, p=${res.p_beta[j].toFixed(4)}`).join('\n');
  const stats = `X: ${res.labelX}, Y: ${res.labelY}, degree=${res.degree}, n=${res.n}\n${coefSummary}\nR²=${res.r2.toFixed(4)}, R²adj=${res.r2adj.toFixed(4)}, F(${res.df_reg},${res.df_resid})=${fmtDot(res.Fstat)}, p=${res.pF.toFixed(6)}, SE=${res.se.toFixed(4)}`;
  const prompt = isEn
    ? `You are a statistics expert. Analyze this polynomial regression in English (3-4 short paragraphs):\n\n${stats}\n\nInclude: 1) curve interpretation 2) fit quality 3) significance 4) overfitting risk if degree > 3.`
    : `Você é especialista em estatística. Analise esta regressão polinomial em português (3-4 parágrafos curtos):\n\n${stats}\n\nInclua: 1) interpretação da curva 2) qualidade do ajuste 3) significância 4) risco de overfitting se grau > 3.`;
  try {
    const text = await callAI(prompt);
    if (poLastResult !== res) return;
    box.innerHTML = aiResultHTML(text);
  } catch (e) {
    if (poLastResult !== res) return;
    box.innerHTML = aiFallbackHTML(`R²=${dec((res.r2 * 100).toFixed(1))}%, R²adj=${dec((res.r2adj * 100).toFixed(1))}%. F=${fmt(res.Fstat)}, p=${fmtP(res.pF)}. Grau ${res.degree}.`);
  }
}

export async function poSaveAnalysis() {
  if (!poLastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  if (await askLogin(poSaveAnalysis)) return;
  document.getElementById('po-cloud-saving').style.display = 'flex';
  try {
    const res = poLastResult;
    await saveAnalysisRequest({
      nome: document.getElementById('po-analysis-name').value || 'Regressão Polinomial',
      tipo: 'polinomial',
      dados: {
        labelX: res.labelX, labelY: res.labelY,
        degree: res.degree, n: res.n,
        r2: res.r2, r2adj: res.r2adj,
        se: res.se, Fstat: res.Fstat, pF: res.pF,
        beta: res.beta,
        SSR: res.SSR, SSE: res.SSE, SST: res.SST,
        xs: res.xs, ys: res.ys,
      },
    });
    showToast(window.t('toast-saved-poly'), 'ok');
    await loadHistory();
    await updateProfileStats();
  } catch (err) {
    showToast(window.t('toast-save-err') + (err.message || err), 'err');
  } finally {
    document.getElementById('po-cloud-saving').style.display = 'none';
  }
}

export async function loadPolynomialAnalysis(a) {
  const d = a.dados || {};
  poLastResult = null;
  document.getElementById('po-results').style.display = 'none';
  switchTab('polinomial', document.querySelector('.tab-btn[onclick*="polinomial"]'));
  await new Promise(r => setTimeout(r, 100));
  document.getElementById('po-analysis-name').value = a.nome || '';
  document.getElementById('po-label-x').value = d.labelX || 'X';
  document.getElementById('po-label-y').value = d.labelY || 'Y';
  if (d.degree) {
    poDegree = d.degree;
    document.querySelectorAll('#po-degree-btns .degree-btn').forEach((b, i) => b.classList.toggle('active', i + 1 === d.degree));
  }
  if (d.xs && d.ys) {
    document.getElementById('po-data-rows').innerHTML = '';
    d.xs.forEach((x, i) => {
      poAddRow();
      const rows = document.getElementById('po-data-rows').children;
      const last = rows[rows.length - 1];
      last.querySelectorAll('input')[0].value = x;
      last.querySelectorAll('input')[1].value = d.ys[i];
    });
    for (let i = d.xs.length; i < 8; i++) poAddRow();
    poUpdateCount();
    await runPolynomial();
  }
  showToast(window.t('toast-loaded-poly'), 'info');
}

export async function poExportExcel() {
  if (!poLastResult) return;
  const res = poLastResult;
  const name = document.getElementById('po-analysis-name').value || 'Polinomial';
  const wb = XLSX.utils.book_new();
  const _rmse    = rmse(res.resid);
  const _mae     = mae(res.resid);
  const _mape    = mape(res.ys, res.yhat);
  const isSignif = res.pF < 0.05;
  const nOutliers = res.resid_std.filter(r => Math.abs(r) > 2).length;
  const tipo = `Polinomial Grau ${res.degree}`;

  XLSX.utils.book_append_sheet(wb, buildRawSheet('ID', [res.labelX], res.labelY,
    res.xs.map((x, i) => [i + 1, x, res.ys[i], tipo, name]), name), 'RAW_DATA');

  const predRows = res.xs.map((x, i) => {
    const e = res.resid[i];
    const pct = res.ys[i] !== 0 ? Math.abs(e / res.ys[i]) * 100 : '';
    return [i + 1, res.ys[i], res.yhat[i], e, e * e, Math.abs(e), pct, Math.abs(res.resid_std[i]) > 2 ? 'SIM' : 'não', tipo];
  });
  XLSX.utils.book_append_sheet(wb, buildPredSheet(predRows, name), 'PREDICTION_ANALYSIS');

  const residRows = res.resid.map((r, i) => [i + 1, r, res.resid_std[i], r * r, res.hi ? res.hi[i] : '', '', Math.abs(res.resid_std[i]) > 2 ? 'OUTLIER' : 'OK']);
  XLSX.utils.book_append_sheet(wb, buildResidSheet(residRows, name), 'RESIDUALS');

  XLSX.utils.book_append_sheet(wb, buildKPISheet([
    { section: '📌 MODELO' },
    { label: '🏷️ Nome', value: name }, { label: '🤖 Tipo', value: tipo },
    { label: '🔢 Grau', value: res.degree, note: res.degree >= 5 ? '⚠️ Risco de overfitting' : '✅ OK' },
    { section: '📊 QUALIDADE' },
    { label: '📈 R²', value: dec(res.r2.toFixed(6)), good: res.r2 >= 0.7 },
    { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(6)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 },
    { label: '📐 MAE', value: dec(_mae.toFixed(6)) }, { label: '📐 RMSE', value: dec(_rmse.toFixed(6)) },
    { label: '📊 MAPE %', value: _mape != null ? dec(_mape.toFixed(2)) + '%' : 'N/A' },
    { section: '⚗️ SIGNIFICÂNCIA' },
    { label: '📊 F-stat', value: fmt(res.Fstat) },
    { label: '🎯 p-valor F', value: res.pF < 0.0001 ? dec('<0.0001') : dec(res.pF.toFixed(4)), good: isSignif },
    { section: '⚠️ OVERFITTING' },
    { label: '⚠️ Risco', value: res.degree >= 5 ? '🔴 ALTO' : res.degree >= 4 ? '🟡 MODERADO' : '🟢 BAIXO', good: res.degree < 4, note: `Grau ${res.degree}` },
  ], name), 'MODEL_KPIs');

  const degRows = [[cell('📊 COMPARAÇÃO DE GRAUS — ' + name, S.title)], [cell('📐 Grau', S.hPurple), cell('📈 R²', S.hTeal), cell('📉 R² Ajustado', S.hTeal), cell('🏆 Melhor?', S.hGreen)]];
  let bestR2adj = -Infinity, bestDeg = 1;
  const degData = [];
  for (let d = 1; d <= Math.min(6, res.xs.length - 2); d++) {
    let r = null;
    try { r = await computePolynomial(res.xs, res.ys, d); } catch (_) { continue; } // grau acima do que os valores de X permitem
    if (r && r.r2adj > bestR2adj) { bestR2adj = r.r2adj; bestDeg = d; }
    if (r) degData.push([d, r.r2, r.r2adj]);
  }
  degData.forEach(([d, r2, r2adj], i) => {
    const isBest = d === bestDeg;
    degRows.push([cell(d, isBest ? S.good : (zebra(i) ? S.even : S.odd)), cell(r2, isBest ? S.good : (zebra(i) ? S.num4 : S.num4Odd)), cell(r2adj, isBest ? S.good : (zebra(i) ? S.num4 : S.num4Odd)), cell(isBest ? '🏆 SIM' : '', isBest ? S.good : (zebra(i) ? S.even : S.odd))]);
  });
  const wsDeg = buildWS(degRows, [10, 14, 16, 12]);
  mergeRange(wsDeg, 0, 0, 0, 3);
  XLSX.utils.book_append_sheet(wb, wsDeg, 'DEGREE_COMPARISON');

  const compRows = [
    [name, tipo, '📈 R²', res.r2], [name, tipo, '📉 R²_Adj', res.r2adj],
    [name, tipo, '📐 MAE', _mae], [name, tipo, '📐 RMSE', _rmse], [name, tipo, '🔢 Grau', res.degree], [name, tipo, '🔢 n', res.n],
  ];
  XLSX.utils.book_append_sheet(wb, buildCompSheet(compRows, name), 'MODEL_COMPARISON');

  XLSX.utils.book_append_sheet(wb, buildDashSheet(
    [
      { label: '🔢 Grau', value: res.degree, note: res.degree === bestDeg ? '🏆 Grau ótimo' : `⚠️ Ótimo seria grau ${bestDeg}` },
      { label: '📈 R²', value: dec(res.r2.toFixed(4)), good: res.r2 >= 0.7 },
      { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(4)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 },
      { label: '📐 MAE', value: dec(_mae.toFixed(4)) }, { label: '📐 RMSE', value: dec(_rmse.toFixed(4)) },
      { label: '⚠️ Overfitting', value: res.degree >= 5 ? '🔴 ALTO' : res.degree >= 4 ? '🟡 MODERADO' : '🟢 BAIXO', good: res.degree < 4 },
    ],
    name, tipo,
    [['📐 Equação', res.beta.map((b, j) => j === 0 ? fmt(b) : `${term(b)}·X^${j}`).join('')]],
    ['→ DEGREE_COMPARISON: R²adj por grau → escolher o melhor grau', '→ PREDICTION_ANALYSIS: Real vs Previsto → gráfico de linha', '→ MODEL_COMPARISON: Slicer por Grau para comparar']
  ), 'DASHBOARD');

  XLSX.utils.book_append_sheet(wb, buildInsightsSheet([
    { section: '🏆 QUALIDADE' },
    { label: 'Ajuste', value: qualLabel(res.r2adj), good: res.r2adj >= 0.7, note: `R²adj = ${dec((res.r2adj * 100).toFixed(1))}%` },
    { section: '📐 GRAU' },
    { label: 'Grau selecionado', value: res.degree },
    { label: 'Grau ótimo (R²adj)', value: bestDeg },
    { label: 'Alinhado?', value: res.degree === bestDeg ? '✅ SIM' : `❌ NÃO — recomendado grau ${bestDeg}`, good: res.degree === bestDeg },
    { label: 'Risco overfitting', value: res.degree >= 5 ? '🔴 ALTO' : res.degree >= 4 ? '🟡 MODERADO' : '🟢 BAIXO', good: res.degree < 4 },
    { section: '🚨 OUTLIERS' },
    { label: 'Outliers', value: nOutliers, good: nOutliers === 0 },
    { section: '💡 RECOMENDAÇÃO' },
    { label: 'Próximo passo', value: res.degree !== bestDeg ? `⚠️ Testar grau ${bestDeg}` : res.degree >= 5 ? '⚠️ Validar com cross-validation' : '✅ Modelo adequado' },
  ], name), 'INSIGHTS');

  XLSX.writeFile(wb, name.replace(/[^a-zA-Z0-9_-]/g, '_') + '_BI.xlsx');
}

export function poExportCSV() {
  if (!poLastResult) return;
  const res = poLastResult;
  const header = [res.labelX, res.labelY, 'Yhat', 'Residuo', 'Residuo_Std'];
  const rows = res.xs.map((x, i) => [x, res.ys[i], res.yhat[i], res.resid[i], res.resid_std[i]]);
  downloadCSV((document.getElementById('po-analysis-name').value || 'polinomial') + '.csv', header, rows);
}

window.polynomialRerender = () => {
  if (poLastResult) renderPolynomialResults(poLastResult, poLastResult.xs, poLastResult.ys, poLastResult.labelX, poLastResult.labelY);
};
