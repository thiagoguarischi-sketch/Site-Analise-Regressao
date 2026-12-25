// Regressão linear simples e múltipla — cálculos OLS, render, diagnóstico,
// previsão, save/load Supabase e exportações Excel BI / CSV.

import { plainCard } from '../ui/conclusao.js';
import { coefPlot, sd } from '../charts/coeficientes.js';
import { fixBtn, fixResult, normTip, robustBox } from '../ui/corrigir.js';
import { mean, fmt, colFmt, term, L, hideEl, fmtP, esc, rmse, mae, mape, qualLabel, sigStars, reveal, timeOrdered, dwBox, dec, fmtDot } from '../core/utils.js';
import { tQ } from '../core/statistics.js';
import { showToast, showCloudSaving } from '../ui/notifications.js';
import { askLogin } from '../services/supabaseService.js';
import { saveAnalysisRequest } from '../services/analysisService.js';
import { analyze } from '../services/computeService.js';
import { callAI, aiLoadingHTML, aiResultHTML, aiFallbackHTML } from '../services/authService.js';
import {
  XC, S, cell, zebra, buildWS, autoFilter, mergeRange, downloadCSV,
  buildRawSheet, buildPredSheet, buildResidSheet, buildKPISheet, buildCompSheet,
  buildDashSheet, buildInsightsSheet,
} from '../services/exportService.js';
import { switchTab } from '../ui/dashboard.js';
import { setRows, getData, initRows, updateCount } from '../ui/forms.js';
import { createScatterWithLine, createObsVsFitChart } from '../charts/scatterPlot.js';
import {
  createResidualsVsFitted, createHistogram, createQQPlot, createCookDistance,
} from '../charts/residualPlot.js';
import { C, axis } from '../charts/baseChart.js';
import { createPartialEffect } from '../charts/dashboardCharts.js';

// ── Estado ──
let lastResult = null;
let viewMode = 'padrao';
let chartPadrao = null, chartAvancado = null;
let chartResfit = null, chartHist = null, chartQQ = null, chartCook = null;

let mVars = [];
let mLastResult = null;
const MC = {};

// Erros robustos: o seletor vale para o próximo cálculo; trocar com um resultado na tela refaz a conta
const seOf = id => document.getElementById(id)?.value || 'classic';
const seName = t => (t === 'hc1' ? L('robustos (HC1)', 'robust (HC1)') : t === 'hc3' ? L('robustos (HC3)', 'robust (HC3)') : L('clássicos', 'classical'));
const seNote = res => (res.seType ? `<div class="alert alert-ok" style="margin-top:8px"><b>${L('Erros-padrão', 'Standard errors')} ${seName(res.seType)}.</b> ${L('Valem mesmo com variância desigual. Os coeficientes e o R² não mudam.', 'Valid even with unequal variance. Coefficients and R² do not change.')}</div>${robustBox(res.varNames ? 'multipla' : 'nova', res)}` : '');
// Variância desigual com erros clássicos: oferece a correção no próprio aviso
const seTip = (res, id) => (!res.seType && !res.perfect && res.bp?.p <= 0.05 ? `<div style="margin-top:8px"><button class="btn-ghost" style="font-size:12px;padding:6px 12px" onclick="useRobust('${id}')">${L('Usar erros robustos', 'Use robust errors')}</button></div>` : '');
export function seChanged(id) { if (id === 'reg-se' ? lastResult : mLastResult) (id === 'reg-se' ? runRegression : runMultiple)(); }
export function useRobust(id) {
  const n = (id === 'reg-se' ? lastResult : mLastResult)?.n || 0;
  document.getElementById(id).value = n < 250 ? 'hc3' : 'hc1'; // Long e Ervin (2000): HC3 abaixo de 250 linhas
  seChanged(id);
}
// Erro-padrão da média prevista em x
const seMean = (res, x) => (res.V ? Math.sqrt(res.V[0][0] + 2 * (x - res.xm) * res.V[0][1] + (x - res.xm) ** 2 * res.V[1][1]) : res.se * Math.sqrt(1 / res.n + (x - res.xm) ** 2 / res.Sxx));

export function getLastResult()   { return lastResult; }
export function getMLastResult()  { return mLastResult; }

// ── REGRESSÃO LINEAR SIMPLES ──

export async function compute(xs, ys) {
  return analyze('linear', {}, { xs, ys });
}

export async function runRegression() {
  const { xs, ys } = getData();
  if (xs.length < 3) { showToast(window.t('toast-min3-pairs'), 'err'); return; }

  try {
    lastResult = await analyze('linear', { se: seOf('reg-se') }, { xs, ys });
  } catch (e) { showToast(window.t('toast-server-err') + e.message, 'err'); return; }
  hideEl('pred-result');
  lastResult.labelX = document.getElementById('label-x').value || 'X';
  lastResult.labelY = document.getElementById('label-y').value || 'Y';

  if (viewMode === 'padrao') renderPadrao(lastResult);
  else renderAvancado(lastResult);

  buildDiagnostic(lastResult);

  document.getElementById('btn-save').style.display = 'inline-flex';
  document.getElementById('export-section').style.display = 'block';
  document.getElementById('cloud-saving').style.display = 'none';

  reveal(viewMode === 'padrao' ? 'view-padrao' : 'view-avancado');
  showToast(window.t('toast-done-linear'), 'ok');
}

function renderPadrao(res) {
  plainCard('nova', res, 'view-padrao');
  document.getElementById('view-padrao').style.display = 'block';
  document.getElementById('chart-padrao').closest('.card').after(document.getElementById('pred-x').closest('.card')); // a previsão aparece nos dois modos
  document.getElementById('view-avancado').style.display = 'none';

  document.getElementById('metrics-padrao').innerHTML = `
    <div class="metric"><div class="metric-val metric-x">${fmt(res.b1)}</div><div class="metric-lab">β₁ ${window.t('reg-slope')}</div></div>
    <div class="metric"><div class="metric-val metric-x">${fmt(res.b0)}</div><div class="metric-lab">β₀ ${window.t('reg-intercept')}</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r2)}</div><div class="metric-lab">R²</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r)}</div><div class="metric-lab">r (Pearson)</div></div>
    <div class="metric"><div class="metric-val metric-g">${fmt(res.se)}</div><div class="metric-lab">${window.t('reg-std-error')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${res.n}</div><div class="metric-lab">${window.t('reg-n-obs')}</div></div>
  `;

  const xMin = Math.min(...res.xs), xMax = Math.max(...res.xs);
  const lineX = [xMin, xMax];
  const lineY = lineX.map(x => res.b0 + res.b1 * x);

  if (chartPadrao) chartPadrao.destroy();
  chartPadrao = createScatterWithLine('chart-padrao', res.xs, res.ys, lineX, lineY, res.labelX, res.labelY);

  const dirKey = res.b1 >= 0 ? 'corr-positive' : 'corr-negative';
  const strengthKey = Math.abs(res.r) > 0.8 ? 'corr-strong' : Math.abs(res.r) > 0.5 ? 'corr-moderate' : 'corr-weak';
  document.getElementById('interp-padrao').innerHTML = `
    <div class="interp-box">
      ${window.t('corr-equation-lbl')} <b>Ŷ = ${fmt(res.b0)}${term(res.b1)}·X</b><br>
      ${window.t('corr-prefix')} ${window.t(strengthKey)} ${window.t('corr-and')} ${window.t(dirKey)} (r = ${fmt(res.r)}).
      ${window.t('corr-explains')} <b>${dec((res.r2 * 100).toFixed(1))}%</b> ${window.t('corr-variance')} ${esc(res.labelY)}.
    </div>
    ${curveBox(res)}
  `;

  const fx = colFmt(res.xs), fy = colFmt(res.ys), fr = colFmt(res.resid);
  const rows = res.xs.map((x, i) => `
    <tr>
      <td>${i + 1}</td><td>${fx(x)}</td><td>${fy(res.ys[i])}</td>
      <td>${fy(res.yhat[i])}</td><td>${fr(res.resid[i])}</td>
    </tr>`).join('');
  document.getElementById('resid-tbl-padrao').innerHTML = `
    <table class="data-table">
      <thead><tr><th>#</th><th>${esc(res.labelX)}</th><th>${esc(res.labelY)}</th><th>Ŷ</th><th>${window.t('tbl-residual')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderAvancado(res) {
  plainCard('nova', res, 'view-avancado');
  document.getElementById('view-padrao').style.display = 'none';
  document.getElementById('view-avancado').style.display = 'block';
  document.getElementById('anova-tbl').closest('.card').after(document.getElementById('pred-x').closest('.card')); // a previsão aparece nos dois modos

  const _rmseA = rmse(res.resid);
  const _maeA  = mae(res.resid);
  document.getElementById('metrics-avancado').innerHTML = `
    <div class="metric"><div class="metric-val metric-x">${fmt(res.b1)}</div><div class="metric-lab">β₁</div></div>
    <div class="metric"><div class="metric-val metric-x">${fmt(res.b0)}</div><div class="metric-lab">β₀</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r2)}</div><div class="metric-lab">R²</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(res.r2adj)}</div><div class="metric-lab">${window.t('reg-r2adj-lbl')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc2)">${fmt(res.se)}</div><div class="metric-lab">${window.t('reg-std-error')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc2)">${fmt(res.Fstat)}</div><div class="metric-lab">F-stat</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${fmt(_rmseA)}</div><div class="metric-lab">RMSE</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${fmt(_maeA)}</div><div class="metric-lab">MAE</div></div>
  `;

  const xMin = Math.min(...res.xs), xMax = Math.max(...res.xs);
  const range = (xMax - xMin) * 0.1;
  const pts = 40;
  const lineXs = Array.from({ length: pts }, (_, i) => xMin - range + i * (xMax - xMin + 2 * range) / (pts - 1));

  const icUp = [], icLo = [], ipUp = [], ipLo = [];
  lineXs.forEach(x => {
    const yh = res.b0 + res.b1 * x;
    const seIC = seMean(res, x), seIP = Math.hypot(res.se, seIC);
    icUp.push({ x, y: yh + res.t95 * seIC });
    icLo.push({ x, y: yh - res.t95 * seIC });
    ipUp.push({ x, y: yh + res.t95 * seIP });
    ipLo.push({ x, y: yh - res.t95 * seIP });
  });

  if (chartAvancado) chartAvancado.destroy();
  chartAvancado = new Chart(document.getElementById('chart-avancado'), {
    data: { datasets: [
      { type: 'line', label: 'IP 95%', data: ipUp, borderColor: 'rgba(255,107,107,.3)', borderWidth: 1, borderDash: [4, 4], pointRadius: 0, fill: false },
      { type: 'line', label: 'IP 95% (inf)', data: ipLo, borderColor: 'rgba(255,107,107,.3)', borderWidth: 1, borderDash: [4, 4], pointRadius: 0, fill: '-1', backgroundColor: 'rgba(255,107,107,.04)' },
      { type: 'line', label: 'IC 95%', data: icUp, borderColor: 'rgba(0,212,160,.3)', borderWidth: 1, borderDash: [3, 3], pointRadius: 0, fill: false },
      { type: 'line', label: 'IC 95% (inf)', data: icLo, borderColor: 'rgba(0,212,160,.3)', borderWidth: 1, borderDash: [3, 3], pointRadius: 0, fill: '-1', backgroundColor: 'rgba(0,212,160,.06)' },
      { type: 'line', label: 'Regressão', data: lineXs.map(x => ({ x, y: res.b0 + res.b1 * x })), borderColor: '#00D4A0', borderWidth: 2, pointRadius: 0, fill: false },
      { type: 'scatter', label: L('Dados', 'Observations'), data: res.xs.map((x, i) => ({ x, y: res.ys[i] })), backgroundColor: 'rgba(123,111,255,.7)', pointRadius: 5 },
    ]},
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#9B9AB8', font: { size: 10 } } } },
      scales: {
        x: { type: 'linear', ...axis(res.labelX, C.x) },
        y: { type: 'linear', ...axis(res.labelY, C.y) },
      },
    },
  });

  const ciB1Lo = res.b1 - res.t95 * res.se_b1, ciB1Hi = res.b1 + res.t95 * res.se_b1;
  const ciB0Lo = res.b0 - res.t95 * res.se_b0, ciB0Hi = res.b0 + res.t95 * res.se_b0;
  document.getElementById('tests-avancado').innerHTML = res.perfect ? `<div class="alert alert-warn" style="margin-top:12px">${L('Ajuste exato: todos os pontos estão na linha. Testes t, F e de resíduos não se aplicam.', 'Exact fit: every point is on the line. t, F and residual tests do not apply.')}</div>` : `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px">
      <div class="alert ${res.p_b1 < 0.05 ? 'alert-ok' : 'alert-warn'}">
        <b>β₁:</b> t=${fmt(res.t_b1)}, p=${fmtP(res.p_b1)} ${res.p_b1 < 0.05 ? window.t('stat-sig') : window.t('stat-not-sig')}<br>
        ${window.t('tbl-ci95')}: [${fmt(ciB1Lo)}; ${fmt(ciB1Hi)}]
      </div>
      <div class="alert ${res.p_b0 < 0.05 ? 'alert-ok' : 'alert-warn'}">
        <b>β₀:</b> t=${fmt(res.t_b0)}, p=${fmtP(res.p_b0)} ${res.p_b0 < 0.05 ? window.t('stat-sig') : window.t('stat-not-sig')}<br>
        ${window.t('tbl-ci95')}: [${fmt(ciB0Lo)}; ${fmt(ciB0Hi)}]
      </div>
    </div>
    <div class="alert ${res.pF < 0.05 ? 'alert-ok' : 'alert-err'}" style="margin-top:8px">
      <b>${window.t('test-f-global')}:</b> F(1,${res.n - 2})=${fmt(res.Fstat)}, p=${fmtP(res.pF)}
      — ${window.t('anova-regression')} ${res.pF < 0.05 ? window.t('stat-sig') : window.t('stat-not-sig')}
    </div>${seNote(res)}
  `;

  document.getElementById('anova-tbl').innerHTML = `
    <table class="anova-table">
      <thead><tr><th>${window.t('anova-source')}</th><th>${window.t('anova-ss')}</th><th>${window.t('anova-df')}</th><th>${window.t('anova-ms')}</th><th>F</th><th>${window.t('tbl-pvalue')}</th></tr></thead>
      <tbody>
        <tr><td>${window.t('anova-regression')}</td><td>${fmt(res.SSR)}</td><td>1</td><td>${fmt(res.MSR)}</td><td>${fmt((res.classic || res).Fstat)}</td><td>${fmtP((res.classic || res).pF)}</td></tr>
        <tr><td>${window.t('anova-residual')}</td><td>${fmt(res.SSE)}</td><td>${res.n - 2}</td><td>${fmt(res.MSE)}</td><td>—</td><td>—</td></tr>
        <tr><td><b>Total</b></td><td>${fmt(res.SST)}</td><td>${res.n - 1}</td><td>—</td><td>—</td><td>—</td></tr>
      </tbody>
    </table>`;

  generateAIInsight(res);
}

async function generateAIInsight(res) {
  const box = document.getElementById('ai-insight-box');
  box.innerHTML = aiLoadingHTML();

  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const stats = `X: ${res.labelX}, Y: ${res.labelY}, n=${res.n}\nβ₀=${res.b0.toFixed(4)}, β₁=${res.b1.toFixed(4)}, R²=${res.r2.toFixed(4)}, R²adj=${res.r2adj.toFixed(4)}\nr=${res.r.toFixed(4)}, SE=${res.se.toFixed(4)}, F=${fmtDot(res.Fstat)}, p(F)=${res.pF.toFixed(6)}\nt(β₁)=${fmtDot(res.t_b1)}, p=${res.p_b1.toFixed(6)} | t(β₀)=${fmtDot(res.t_b0)}, p=${res.p_b0.toFixed(6)}`;
  const prompt = isEn
    ? `You are a statistics expert. Analyze these simple linear regression results and provide a clear, objective interpretation in English (3-4 short paragraphs):\n\n${stats}\n\nInclude: 1) practical meaning of the equation 2) fit quality (R²) in plain language 3) statistical significance and its implications 4) one important limitation or caveat.\n\nBe direct and use accessible language.`
    : `Você é um especialista em estatística. Analise estes resultados de regressão linear simples e forneça uma interpretação clara e objetiva em português (3-4 parágrafos curtos):\n\n${stats}\n\nInclua: 1) o que a equação significa praticamente 2) qualidade do ajuste (R²) em linguagem simples 3) significância estatística e o que isso implica 4) uma limitação ou ressalva importante.\n\nSeja direto e use linguagem acessível.`;

  try {
    const text = await callAI(prompt);
    if (lastResult !== res) return;
    box.innerHTML = aiResultHTML(text);
  } catch (e) {
    if (lastResult !== res) return;
    console.warn('generateAIInsight error:', e.message);
    const corrStr = Math.abs(res.r) > 0.8 ? window.t('corr-strong') : Math.abs(res.r) > 0.5 ? window.t('corr-moderate') : window.t('corr-weak');
    box.innerHTML = aiFallbackHTML(
      isEn
        ? `Automatic interpretation unavailable.<br>R² = ${dec((res.r2 * 100).toFixed(1))}% of variance explained. ${corrStr} correlation (r=${dec(res.r.toFixed(4))}). Model ${res.pF < 0.05 ? 'statistically significant (p<0.05)' : 'not significant (p≥0.05)'}.`
        : `Interpretação automática indisponível no momento.<br>R² = ${dec((res.r2 * 100).toFixed(1))}% da variância explicada. Correlação ${corrStr} (r=${dec(res.r.toFixed(4))}). Modelo ${res.pF < 0.05 ? 'estatisticamente significativo (p<0,05)' : 'não significativo (p≥0,05)'}.`
    );
  }
}

const ipNote = () => `<br><span style="font-size:11px">${L('O intervalo individual ainda supõe variância igual em todas as linhas.', 'The individual interval still assumes equal variance across rows.')}</span>`;
export function runPrediction() {
  if (!lastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  const xNew = parseFloat(document.getElementById('pred-x').value);
  const conf = parseFloat(document.getElementById('pred-conf').value);
  if (isNaN(xNew)) { showToast(window.t('toast-enter-x'), 'err'); return; }

  const res = lastResult;
  const alpha = 1 - conf;
  const tVal = tQ(1 - alpha / 2, res.n - 2);
  const yhat = res.b0 + res.b1 * xNew;
  const seIC = seMean(res, xNew), seIP = Math.hypot(res.se, seIC);
  const icLo = yhat - tVal * seIC, icHi = yhat + tVal * seIC;
  const ipLo = yhat - tVal * seIP, ipHi = yhat + tVal * seIP;

  const box = document.getElementById('pred-result');
  box.style.display = 'block';
  box.innerHTML = `
    <div class="pred-result">
      <div style="font-size:13px;color:var(--txt2);margin-bottom:4px">${window.t('lbl-forecast-for')} ${esc(res.labelX)} = ${dec(xNew)}</div>
      <div class="pred-val">${esc(res.labelY)} ≈ ${fmt(yhat)}</div>
      <div class="pred-interval">
        ${window.t('lbl-ic')} ${dec((conf * 100).toFixed(0))}% ${window.t('lbl-mean-interval')}: [${fmt(icLo)}; ${fmt(icHi)}]<br>
        ${window.t('lbl-ip')} ${dec((conf * 100).toFixed(0))}% ${window.t('lbl-ind-interval')}: [${fmt(ipLo)}; ${fmt(ipHi)}]${res.seType ? ipNote() : ''}
      </div>
    </div>`;
}

// A curva precisa ser clara (p < 5%) e relevante (explica 10% ou mais do que a reta deixou de fora)
function curveBox(res) {
  const c = res.curve;
  if (!c || !(c.p < 0.05 && c.partial >= 0.1)) return '';
  return `<div class="alert alert-warn" style="margin:12px 0">
    <b>${L('A relação parece curva.', 'The relationship looks curved.')}</b>
    ${L(`Uma parábola explica ${dec((c.partial * 100).toFixed(0))}% do que a reta deixou de fora`, `A parabola explains ${dec((c.partial * 100).toFixed(0))}% of what the line leaves out`)} (p ${c.p < 0.0001 ? dec('< 0.0001') : '= ' + fmtP(c.p)}).
    <div style="margin-top:8px"><button class="btn-ghost" style="font-size:12px;padding:6px 12px" onclick="tryCurve()">${L('Testar polinomial de grau 2', 'Try a degree 2 polynomial')}</button></div>
  </div>`;
}
export async function tryCurve() {
  if (!lastResult?.xs) return;
  const { loadPolynomialAnalysis } = await import('./polynomialRegression.js');
  await loadPolynomialAnalysis({ nome: document.getElementById('analysis-name').value, dados: { xs: lastResult.xs, ys: lastResult.ys, labelX: lastResult.labelX, labelY: lastResult.labelY, degree: 2 } });
}

function buildDiagnostic(res) {
  document.getElementById('diag-inline-section').style.display = 'block';

  const { sw, bp, dw } = res;
  fixResult('nova', () => lastResult);

  document.getElementById('diag-tests').innerHTML = (viewMode === 'avancado' ? curveBox(res) : '') + (res.perfect ? `<div class="alert alert-warn">${L('Ajuste exato: todos os pontos estão na linha. Testes t, F e de resíduos não se aplicam.', 'Exact fit: every point is on the line. t, F and residual tests do not apply.')}</div>` : `
    <div class="diag-grid">
      <div class="alert ${sw.p > 0.05 ? 'alert-ok' : 'alert-err'}">
        <b>Shapiro-Wilk:</b> W=${dec(sw.W.toFixed(4))}, p=${fmtP(sw.p)}<br>
        ${sw.p > 0.05 ? window.t('diag-sw-ok') : window.t('diag-sw-fail') + normTip(res.n)}
      </div>
      <div class="alert ${bp.p > 0.05 ? 'alert-ok' : 'alert-warn'}">
        <b>Breusch-Pagan:</b> LM=${dec(bp.stat.toFixed(4))}, p=${fmtP(bp.p)}<br>
        ${bp.p > 0.05 ? window.t('diag-bp-ok') : window.t('diag-bp-fail')}${seTip(res, 'reg-se')}
      </div>
      ${dwBox(dw, timeOrdered([res.labelX], [res.xs]), fixBtn.nw('nova'))}
      <div class="alert alert-ok">
        <b>${window.t('diag-influential-pts')}:</b> ${res.cooks_d.filter(c => c > 4 / res.n).length} ${window.t('lbl-cook-pts')}<br>
        Leverage: ${res.hi.filter(h => h > 2 * 2 / res.n).length} ${window.t('diag-leverage-high')}${res.cooks_d.some(c => c > 4 / res.n) ? fixBtn.infl('nova') : ''}
      </div>
    </div>`);

  if (chartResfit) chartResfit.destroy();
  chartResfit = createResidualsVsFitted('chart-resfit', res.yhat, res.resid);

  if (chartHist) chartHist.destroy();
  chartHist = createHistogram('chart-hist', res.resid, res.n, { nBins: 8 });

  if (chartQQ) chartQQ.destroy();
  chartQQ = createQQPlot('chart-qq', res.resid_std, res.n);

  if (chartCook) chartCook.destroy();
  chartCook = createCookDistance('chart-cook', res.cooks_d, res.n);

  const fx = colFmt(res.xs), fy = colFmt(res.ys);
  const rows = res.xs.map((x, i) => {
    const isOut = Math.abs(res.resid_std[i]) > 2.5;
    const isInfl = res.cooks_d[i] > 4 / res.n;
    return `<tr>
      <td>${i + 1}</td><td>${fx(x)}</td><td>${fy(res.ys[i])}</td>
      <td>${dec(res.hi[i].toFixed(4))}</td>
      <td style="color:${isOut ? 'var(--acc)' : 'inherit'}">${dec(res.resid_std[i].toFixed(3))}</td>
      <td style="color:${isInfl ? 'var(--acc)' : 'inherit'}">${dec(res.cooks_d[i].toFixed(4))}</td>
      <td>${isOut ? `<span style="color:var(--acc)">${window.t('lbl-outlier')}</span>` : ''}${isInfl ? ` <span style="color:var(--acc2)">${window.t('lbl-influential')}</span>` : ''}</td>
    </tr>`;
  }).join('');
  document.getElementById('influential-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>#</th><th>X</th><th>Y</th><th>Leverage</th><th>${window.t('tbl-resid-std')}</th><th>Cook's D</th><th>${window.t('tbl-status')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function hideResults() {
  document.getElementById('view-padrao').style.display = 'none';
  document.getElementById('view-avancado').style.display = 'none';
  document.getElementById('export-section').style.display = 'none';
  document.getElementById('btn-save').style.display = 'none';
  document.getElementById('diag-inline-section').style.display = 'none';
  lastResult = null;
}

export function setViewMode(mode) {
  viewMode = mode;
  document.getElementById('vt-padrao').classList.toggle('active', mode === 'padrao');
  document.getElementById('vt-avancado').classList.toggle('active', mode === 'avancado');
  document.getElementById('mode-hint').textContent = mode === 'padrao'
    ? window.t('hint-padrao')
    : window.t('hint-avancado');
  if (lastResult) {
    if (mode === 'padrao') renderPadrao(lastResult);
    else renderAvancado(lastResult);
  }
}

// ── Save / Load (linear simples) ──

export async function saveAnalysis() {
  if (!lastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  if (await askLogin(saveAnalysis)) return;
  showCloudSaving(true);
  try {
    const name = document.getElementById('analysis-name').value || 'Análise sem nome';
    const lx   = document.getElementById('label-x').value || 'X';
    const ly   = document.getElementById('label-y').value || 'Y';
    await saveAnalysisRequest({
      nome: name, tipo: 'simples',
      label_x: lx, label_y: ly,
      dados: lastResult,
    });
    showToast(window.t('toast-saved-linear'), 'ok');
  } catch (err) {
    console.error('ERRO SALVAR:', err);
    showToast(window.t('toast-save-err-linear'), 'err');
  } finally {
    showCloudSaving(false);
  }
}

export async function loadSimpleAnalysis(a) {
  try {
    const d = a.dados || {};
    const tabBtn = document.querySelector('.tab-btn[onclick*="nova"]');
    switchTab('nova', tabBtn);
    await new Promise(r => setTimeout(r, 120));

    document.getElementById('analysis-name').value = a.nome || '';
    document.getElementById('label-x').value = a.label_x || d.labelX || 'X';
    document.getElementById('label-y').value = a.label_y || d.labelY || 'Y';

    // Com os dados salvos o modelo é recalculado; sem eles, mostra o que foi salvo
    document.getElementById('reg-se').value = d.seType || 'classic';
    if (d.xs && d.ys && d.xs.length > 0) { setRows(d.xs, d.ys); await runRegression(); }
    else initRows();

    if (!d.xs?.length && d.b0 !== undefined) {
      lastResult = d;
      lastResult.labelX = a.label_x || d.labelX || 'X';
      lastResult.labelY = a.label_y || d.labelY || 'Y';
      document.getElementById('btn-save').style.display = 'inline-flex';
      document.getElementById('export-section').style.display = 'block';
      if (viewMode === 'padrao') renderPadrao(lastResult);
      else renderAvancado(lastResult);
      buildDiagnostic(lastResult);
    }

    showToast(window.t('toast-loaded-linear'), 'info');
  } catch (err) {
    console.error('loadSimpleAnalysis error:', err);
    showToast(window.t('toast-load-err-linear'), 'err');
  }
}

// ── Export Excel + CSV (linear simples) ──

export function exportExcel() {
  if (!lastResult) return;
  const res = lastResult;
  const name = document.getElementById('analysis-name').value || 'Regressão Linear';
  const wb = XLSX.utils.book_new();
  const _rmse = rmse(res.resid);
  const _mae  = mae(res.resid);
  const _mape = mape(res.ys, res.yhat);
  const nOutliers   = res.resid_std.filter(r => Math.abs(r) > 2).length;
  const nInfluentes = res.cooks_d ? res.cooks_d.filter(c => c > 4 / res.n).length : 0;
  const isSignif    = res.pF < 0.05;

  const rawRows = res.xs.map((x, i) => [i + 1, x, res.ys[i], 'Linear Simples', name]);
  XLSX.utils.book_append_sheet(wb, buildRawSheet('ID', [res.labelX], res.labelY, rawRows, name), 'RAW_DATA');

  const predRows = res.xs.map((x, i) => {
    const e = res.resid[i];
    const pct = res.ys[i] !== 0 ? Math.abs(e / res.ys[i]) * 100 : '';
    return [i + 1, res.ys[i], res.yhat[i], e, e * e, Math.abs(e), pct, Math.abs(res.resid_std[i]) > 2 ? 'SIM' : 'não', 'Linear Simples'];
  });
  XLSX.utils.book_append_sheet(wb, buildPredSheet(predRows, name), 'PREDICTION_ANALYSIS');

  const residRows = res.xs.map((x, i) => {
    const flags = [];
    if (Math.abs(res.resid_std[i]) > 2) flags.push('OUTLIER');
    if (res.cooks_d && res.cooks_d[i] > 4 / res.n) flags.push('INFLUENTE');
    return [i + 1, res.resid[i], res.resid_std[i], res.resid[i] ** 2, res.hi ? res.hi[i] : '', res.cooks_d ? res.cooks_d[i] : '', flags.join(' | ') || 'OK'];
  });
  XLSX.utils.book_append_sheet(wb, buildResidSheet(residRows, name), 'RESIDUALS');

  XLSX.utils.book_append_sheet(wb, buildKPISheet([
    { section: '📌 MODELO' },
    { label: '🏷️ Nome', value: name },
    { label: '🤖 Tipo', value: 'Regressão Linear Simples' },
    { section: '📊 QUALIDADE DO AJUSTE' },
    { label: '📈 R²', value: dec(res.r2.toFixed(6)), note: 'Variância explicada (0–1)', good: res.r2 >= 0.7 ? true : res.r2 < 0.4 ? false : null },
    { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(6)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 ? true : res.r2adj < 0.4 ? false : null },
    { label: '🔗 r de Pearson', value: dec(res.r.toFixed(4)), note: Math.abs(res.r) >= 0.8 ? '💪 Correlação forte' : Math.abs(res.r) >= 0.5 ? '📊 Correlação moderada' : '⚠️ Correlação fraca' },
    { section: '📏 ERROS' },
    { label: '📐 MAE', value: dec(_mae.toFixed(6)), note: 'Erro médio absoluto' },
    { label: '📐 RMSE', value: dec(_rmse.toFixed(6)), note: 'Raiz do erro quadrático médio' },
    { label: '📊 MAPE (%)', value: _mape != null ? dec(_mape.toFixed(2)) + '%' : 'N/A', note: 'Erro percentual médio' },
    { label: '🔧 Erro Padrão', value: dec(res.se.toFixed(6)) },
    { section: '⚗️ SIGNIFICÂNCIA' },
    { label: '📊 F-estatístico', value: fmt(res.Fstat) },
    { label: '🎯 p-valor F', value: res.pF < 0.0001 ? dec('<0.0001') : dec(res.pF.toFixed(4)), note: dec('p < 0.05 = significativo'), good: isSignif },
    { label: '✅ Significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
    { section: '📐 COEFICIENTES' },
    { label: '📏 Erros-padrão', value: seName(res.seType) },
    { label: '🔢 β₀ (Intercepto)', value: fmt(res.b0, 6), note: `EP ${fmt(res.se_b0, 6)}` },
    { label: '📏 EP de β₁', value: fmt(res.se_b1, 6), note: `p ${fmtP(res.p_b1)}` },
    { label: '📈 β₁ (Inclinação)', value: fmt(res.b1, 6), note: res.b1 >= 0 ? '↑ Relação positiva' : '↓ Relação negativa' },
    { section: '🔍 AMOSTRA' },
    { label: '🔢 n (observações)', value: res.n },
    { label: '🚨 Outliers (|std|>2)', value: nOutliers, good: nOutliers === 0 ? true : null },
    { label: '🍳 Influentes (Cook>4/n)', value: nInfluentes, good: nInfluentes === 0 ? true : null },
  ], name), 'MODEL_KPIs');

  XLSX.utils.book_append_sheet(wb, buildCompSheet([
    [name, 'Linear Simples', '📈 R²', res.r2],
    [name, 'Linear Simples', '📉 R² Ajustado', res.r2adj],
    [name, 'Linear Simples', '📐 MAE', _mae],
    [name, 'Linear Simples', '📐 RMSE', _rmse],
    [name, 'Linear Simples', '📊 MAPE %', _mape ?? ''],
    [name, 'Linear Simples', '🔧 Erro Padrão', res.se],
    [name, 'Linear Simples', '📊 F-stat', res.Fstat],
    [name, 'Linear Simples', '🎯 p-valor F', res.pF],
    [name, 'Linear Simples', '🔢 n', res.n],
    [name, 'Linear Simples', '📈 β₀', res.b0],
    [name, 'Linear Simples', '📈 β₁', res.b1],
  ], name), 'MODEL_COMPARISON');

  const wsAnova = buildWS([
    [cell('📊 ANOVA — ' + name, S.title)],
    [cell('📋 Fonte', S.hBlue), cell('∑ SQ', S.hOrange), cell('GL', S.hGray), cell('MQ', S.hOrange), cell('F', S.hTeal), cell('p-valor', S.hRed)],
    [cell('Regressão', S.kpiLabel), cell(res.SSR, S.num4), cell(1, S.even), cell(res.MSR, S.num4), cell((res.classic || res).Fstat, S.num4), cell((res.classic || res).pF < 0.0001 ? dec('<0.0001') : dec((res.classic || res).pF.toFixed(4)), (res.classic || res).pF < 0.05 ? S.good : S.crit)],
    [cell('Resíduo',   S.kpiLabel), cell(res.SSE, S.num4Odd), cell(res.n - 2, S.odd), cell(res.MSE, S.num4Odd), cell('', S.odd), cell('', S.odd)],
    [cell('Total',     { ...S.kpiLabel, font: { bold: true, sz: 11 } }), cell(res.SST, S.num4), cell(res.n - 1, S.even), cell('', S.even), cell('', S.even), cell('', S.even)],
  ], [16, 14, 6, 14, 12, 10]);
  mergeRange(wsAnova, 0, 0, 0, 5);
  XLSX.utils.book_append_sheet(wb, wsAnova, 'ANOVA');

  XLSX.utils.book_append_sheet(wb, buildDashSheet(
    [
      { label: '📈 R²', value: dec(res.r2.toFixed(4)), note: qualLabel(res.r2adj), good: res.r2 >= 0.7 },
      { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(4)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 },
      { label: '📐 MAE', value: dec(_mae.toFixed(4)), note: 'Quanto menor, melhor' },
      { label: '📐 RMSE', value: dec(_rmse.toFixed(4)), note: 'Quanto menor, melhor' },
      { label: '📊 MAPE', value: _mape != null ? dec(_mape.toFixed(2)) + '%' : 'N/A', note: 'Erro percentual médio' },
      { label: '✅ Significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
      { label: '🚨 Outliers', value: nOutliers, good: nOutliers === 0 },
    ],
    name, 'Linear Simples',
    [['📐 Equação', `Ŷ = ${fmt(res.b0)}${term(res.b1)} × ${res.labelX}`]],
    [
      '→ PREDICTION_ANALYSIS: selecione Real + Previsto → Inserir → Gráfico de Dispersão',
      '→ MODEL_COMPARISON: Inserir → Tabela Dinâmica → Métrica por Modelo',
      '→ RESIDUALS: filtrar coluna 🚦 Flag = OUTLIER para análise de pontos extremos',
      '→ Adicionar Slicer em MODEL_COMPARISON por "Tipo" para comparar modelos',
    ]
  ), 'DASHBOARD');

  XLSX.utils.book_append_sheet(wb, buildInsightsSheet([
    { section: '🏆 QUALIDADE GERAL' },
    { label: 'Ajuste global', value: qualLabel(res.r2adj), note: `R²adj = ${dec((res.r2adj * 100).toFixed(1))}%`, good: res.r2adj >= 0.7 },
    { label: 'Modelo significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
    { section: '📈 IMPACTO DA VARIÁVEL' },
    { label: `Efeito de ${res.labelX}`, value: `Para cada +1 unidade → ${res.labelY} ${res.b1 >= 0 ? 'aumenta' : 'diminui'} ${fmt(Math.abs(res.b1))}` },
    { label: 'Força da correlação', value: Math.abs(res.r) >= 0.8 ? '💪 Forte' : Math.abs(res.r) >= 0.5 ? '📊 Moderada' : '⚠️ Fraca', note: `r = ${dec(res.r.toFixed(4))}` },
    { section: '🚨 OUTLIERS & INFLUÊNCIA' },
    { label: 'Outliers detectados', value: nOutliers, good: nOutliers === 0, note: '|resíduo std| > 2' },
    { label: 'Observações influentes', value: nInfluentes, good: nInfluentes === 0, note: "Cook's D > 4/n" },
    { section: '📏 ERROS' },
    { label: 'MAE', value: dec(_mae.toFixed(4)) },
    { label: 'RMSE', value: dec(_rmse.toFixed(4)) },
    { label: 'MAPE', value: _mape != null ? dec(_mape.toFixed(2)) + '%' : 'N/A' },
    { section: '💡 RECOMENDAÇÃO' },
    { label: 'Próximo passo', value: res.r2adj < 0.5 ? '⚠️ Considerar variáveis adicionais ou modelo não-linear' : nOutliers > 2 ? '🔍 Investigar outliers antes de usar o modelo' : '✅ Modelo adequado para uso' },
  ], name), 'INSIGHTS');

  XLSX.writeFile(wb, name.replace(/[^a-zA-Z0-9_-]/g, '_') + '_BI.xlsx');
}

export function exportCSV() {
  if (!lastResult) return;
  const res = lastResult;
  const header = [res.labelX, res.labelY, 'Yhat', 'Residuo', 'Residuo_Std'];
  const rows = res.xs.map((x, i) => [x, res.ys[i], res.yhat[i], res.resid[i], res.resid_std[i]]);
  downloadCSV((document.getElementById('analysis-name').value || 'analise') + '.csv', header, rows);
}

// ────────────────────────────────────────────────────────────────────────────
//  REGRESSÃO LINEAR MÚLTIPLA
// ────────────────────────────────────────────────────────────────────────────

export function mInitState() {
  mVars = [];
  mRenderVarChips();
  mRenderTableHeader();
  mInitRows();
}

export function mAddVar() {
  const inp = document.getElementById('m-new-var-name');
  const name = inp.value.trim();
  if (!name) { showToast(window.t('toast-var-name-req'), 'err'); return; }
  if (mVars.find(v => v.name === name)) { showToast(window.t('toast-var-exists'), 'err'); return; }
  if (mVars.length >= 8) { showToast(window.t('toast-var-max'), 'err'); return; }
  mVars.push({ name });
  inp.value = '';
  mRenderVarChips();
  mRenderTableHeader();
  mInitRows();
}

export function mRemoveVar(idx) {
  // Recebe índice (não o nome) — evita XSS por nome de variável no onclick.
  mVars = mVars.filter((_, i) => i !== idx);
  mRenderVarChips();
  mRenderTableHeader();
  mInitRows();
}

function mRenderVarChips() {
  const el = document.getElementById('m-var-list');
  if (!mVars.length) {
    el.innerHTML = `<span style="font-size:12px;color:var(--txt3)">${window.t('chip-no-vars')}</span>`;
    return;
  }
  el.innerHTML = mVars.map((v, i) => `
    <span class="var-chip">
      X${i + 1}: ${esc(v.name)}
      <button class="var-chip-rm" onclick="mRemoveVar(${i})" title="Remover">×</button>
    </span>`).join('');
}

function mRenderTableHeader() {
  const el = document.getElementById('m-table-header');
  const ly = document.getElementById('m-label-y').value || 'Y';
  if (!mVars.length) {
    el.innerHTML = `<div style="font-size:12px;color:var(--txt3);padding:8px 0">${window.t('chip-add-vars-first')}</div>`;
    return;
  }
  const cols = ['#', ...mVars.map((v, i) => `X${i + 1}: ${v.name}`), ly];
  el.innerHTML = `<div style="display:grid;grid-template-columns:36px ${mVars.map(() => '1fr').join(' ')} 1fr;gap:6px;margin-bottom:4px">
    ${cols.map((c, i) => `<div class="data-header-label ${i === 0 ? '' : i === cols.length - 1 ? 'data-header-y' : 'data-header-x'}" style="${i === 0 ? '' : ''}font-size:11px;padding:4px 6px;border-radius:5px;text-align:center;${i === 0 ? 'background:transparent;color:var(--txt3)' : ''}">${esc(c)}</div>`).join('')}
  </div>`;
}

function mInitRows(n = 8) {
  document.getElementById('m-data-rows').innerHTML = '';
  for (let i = 0; i < n; i++) mAddRow();
  mUpdateCount();
}

export function mAddRow() {
  if (!mVars.length) return;
  const container = document.getElementById('m-data-rows');
  const i = container.children.length + 1;
  const row = document.createElement('div');
  row.style.cssText = `display:grid;grid-template-columns:36px ${mVars.map(() => '1fr').join(' ')} 1fr;gap:6px;margin-bottom:6px;align-items:center`;
  row.innerHTML = `<span class="data-row-n">${i}</span>` +
    mVars.map(() => `<input class="data-input" type="number" placeholder="x" oninput="mUpdateCount()" step="any">`).join('') +
    `<input class="data-input" type="number" placeholder="y" oninput="mUpdateCount()" step="any">`;
  container.appendChild(row);
}

export function mAddRowTop() {
  if (!mVars.length) return;
  const container = document.getElementById('m-data-rows');
  const row = document.createElement('div');
  row.style.cssText = `display:grid;grid-template-columns:36px ${mVars.map(() => '1fr').join(' ')} 1fr;gap:6px;margin-bottom:6px;align-items:center`;
  row.innerHTML = `<span class="data-row-n">1</span>` +
    mVars.map(() => `<input class="data-input" type="number" placeholder="x" oninput="mUpdateCount()" step="any">`).join('') +
    `<input class="data-input" type="number" placeholder="y" oninput="mUpdateCount()" step="any">`;
  container.prepend(row);
  Array.from(container.children).forEach((r, i) => {
    const span = r.querySelector('.data-row-n');
    if (span) span.textContent = i + 1;
  });
  row.querySelector('input').focus();
}

export function mClearRows() {
  document.getElementById('m-data-rows').innerHTML = '';
  mInitRows();
  document.getElementById('m-results').style.display = 'none';
  document.getElementById('m-btn-save').style.display = 'none';
  mLastResult = null;
}

function mGetData() {
  const rows = document.getElementById('m-data-rows').children;
  const k = mVars.length;
  const Xs = Array.from({ length: k }, () => []);
  const Y = [];
  for (const row of rows) {
    const inputs = row.querySelectorAll('input');
    const vals = Array.from(inputs).map(inp => parseFloat(inp.value));
    if (vals.some(isNaN)) continue;
    vals.slice(0, k).forEach((v, j) => Xs[j].push(v));
    Y.push(vals[k]);
  }
  return { Xs, Y, k };
}

export function mUpdateCount() {
  const { Y } = mGetData();
  document.getElementById('m-data-count').textContent = `${Y.length} ${window.t(Y.length !== 1 ? 'obs-plural' : 'obs-single')}`;
}

export function mLoadExample() {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const examples = [
    {
      name: isEn ? 'House Prices'       : 'Preço de Imóveis',
      ly:   isEn ? 'Price ($k)'         : 'Preço (R$k)',
      vars: isEn ? ['Area (m²)', 'Bedrooms', 'Age (years)'] : ['Área (m²)', 'Quartos', 'Idade (anos)'],
      data: [
        [80, 2, 5, 320], [95, 3, 3, 410], [120, 3, 8, 480], [60, 1, 15, 210],
        [150, 4, 2, 620], [85, 2, 10, 350], [110, 3, 6, 450], [70, 2, 20, 270],
        [130, 4, 4, 550], [90, 3, 7, 390], [100, 2, 1, 420], [140, 4, 12, 510],
        [75, 2, 18, 295], [165, 5, 3, 700], [55, 1, 25, 185],
      ],
    },
    {
      name: isEn ? 'Sales Performance'  : 'Desempenho Vendas',
      ly:   isEn ? 'Sales ($k)'         : 'Vendas (R$k)',
      vars: isEn ? ['Team (people)', 'Investment ($k)', 'Months of operation'] : ['Equipe (pessoas)', 'Investimento (R$k)', 'Meses de operação'],
      data: [
        [5, 10, 6, 80], [8, 15, 12, 140], [3, 5, 3, 45], [10, 20, 24, 210],
        [6, 12, 9, 105], [12, 25, 18, 270], [4, 8, 6, 70], [7, 14, 15, 155],
        [9, 18, 20, 195], [11, 22, 30, 250], [2, 4, 2, 30], [15, 30, 36, 320],
        [6, 10, 10, 115], [8, 16, 14, 165], [13, 26, 28, 285],
      ],
    },
  ];
  const ex = examples[Math.floor(Math.random() * examples.length)];
  document.getElementById('m-analysis-name').value = ex.name;
  document.getElementById('m-label-y').value = ex.ly;
  mVars = ex.vars.map(name => ({ name }));
  mRenderVarChips();
  mRenderTableHeader();
  document.getElementById('m-data-rows').innerHTML = '';
  ex.data.forEach(row => {
    mAddRow();
    const rows = document.getElementById('m-data-rows').children;
    const last = rows[rows.length - 1];
    const inputs = last.querySelectorAll('input');
    row.forEach((v, j) => { inputs[j].value = v; });
  });
  for (let i = ex.data.length; i < 8; i++) mAddRow();
  mUpdateCount();
}

async function computeMultiple(Xs, Y) {
  return analyze('multiple', {}, { Xs, Y });
}

export async function runMultiple() {
  const { Xs, Y, k } = mGetData();
  if (k === 0) { showToast(window.t('toast-add-vars'), 'err'); return; }
  if (Y.length < k + 2) { showToast(`${window.t('lbl-enter-at-least')} ${k + 2} ${window.t('obs-plural')}.`, 'err'); return; }

  const ly = document.getElementById('m-label-y').value || 'Y';
  let res;
  try {
    res = await analyze('multiple', { se: seOf('m-se') }, { Xs, Y });
  } catch (e) {
    showToast(e.message.includes('singular') ? window.t('toast-singular') : window.t('toast-server-err') + e.message, 'err');
    return;
  }
  res.varNames = mVars.map(v => v.name);
  res.labelY = ly;
  res.Xs = Xs;
  res.Y = Y;
  mLastResult = res;
  hideEl('m-pred-result');

  renderMultipleResults(res);
  document.getElementById('m-results').style.display = 'block';
  document.getElementById('m-btn-save').style.display = 'inline-flex';
  buildMultiplePredInputs(res);
  mGenerateAI(res);
  reveal('m-results');
  showToast(window.t('toast-done-mult'), 'ok');
}

function renderMultipleResults(res) {
  plainCard('multipla', res, 'm-results');
  const { beta, varNames, labelY, r2, r2adj, se, n, k, Fstat, pF, SSR, SSE, SST, MSR, MSE, df_resid } = res;

  let eq = `Ŷ = ${fmt(beta[0])}`;
  varNames.forEach((name, i) => { eq += `${term(beta[i + 1])}·X${i + 1}(${name})`; });
  document.getElementById('m-equation').innerHTML = `<b>${esc(eq)}</b>`;

  const _rmseM = rmse(res.resid);
  const _maeM  = mae(res.resid);
  document.getElementById('m-metrics').innerHTML = `
    <div class="metric"><div class="metric-val metric-y">${fmt(r2)}</div><div class="metric-lab">R²</div></div>
    <div class="metric"><div class="metric-val metric-y">${fmt(r2adj)}</div><div class="metric-lab">${window.t('reg-r2adj-lbl')}</div></div>
    <div class="metric"><div class="metric-val metric-g">${fmt(se)}</div><div class="metric-lab">${window.t('reg-std-error')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc2)">${fmt(Fstat)}</div><div class="metric-lab">F-stat</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${fmt(_rmseM)}</div><div class="metric-lab">RMSE</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${fmt(_maeM)}</div><div class="metric-lab">MAE</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${n}</div><div class="metric-lab">n</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${k}</div><div class="metric-lab">${window.t('reg-predictors')}</div></div>
  `;

  document.getElementById('m-global-tests').innerHTML = res.perfect ? `<div class="alert alert-warn">${L('Ajuste exato: todos os pontos estão na linha. Testes t, F e de resíduos não se aplicam.', 'Exact fit: every point is on the line. t, F and residual tests do not apply.')}</div>` : `
    <div class="alert ${pF < 0.05 ? 'alert-ok' : 'alert-err'}">
      <b>${window.t('test-f-global')}:</b> F(${k}, ${df_resid})=${fmt(Fstat)}, p=${fmtP(pF)}
      — ${window.t('anova-regression')} ${pF < 0.05 ? window.t('stat-sig') : window.t('stat-not-sig')}
    </div>${seNote(res)}`;

  const pSig = p => p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : p < 0.1 ? '†' : '';
  const pClass = p => p < 0.05 ? 'sig-high' : p < 0.1 ? 'sig-med' : 'sig-none';
  const coefRows = beta.map((b, j) => {
    const name = j === 0 ? `β₀ (${L('Intercepto', 'Intercept')})` : `β${j} (${esc(varNames[j - 1])})`;
    return `<tr>
      <td>${name}</td>
      <td>${fmt(b)}</td>
      <td>${fmt(res.se_beta[j])}</td>
      <td>${fmt(res.t_beta[j])}</td>
      <td class="${pClass(res.p_beta[j])}">${fmtP(res.p_beta[j])} ${pSig(res.p_beta[j])}</td>
      <td>[${fmt(res.ci_lo[j])}; ${fmt(res.ci_hi[j])}]</td>
    </tr>`;
  }).join('');
  document.getElementById('m-coef-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>${window.t('tbl-coef')}</th><th>${window.t('tbl-estimate')}</th><th>${window.t('tbl-se')}</th><th>t</th><th>${window.t('tbl-pvalue')}</th><th>${window.t('tbl-ci95')}</th></tr></thead>
      <tbody>${coefRows}</tbody>
    </table>
    <p style="font-size:11px;color:var(--txt3);margin-top:6px;padding:0 4px">${dec('* p<0.05 &nbsp;** p<0.01 &nbsp;*** p<0.001 &nbsp;† p<0.1')}</p>`;

  coefPlot(document.getElementById('m-coef-tbl'), 'm', res.perfect ? [] : varNames.map((name, j) => ({ name, b: beta[j + 1], lo: res.ci_lo[j + 1], hi: res.ci_hi[j + 1], sd: sd(res.Xs[j]) })), { y: labelY });

  const maxVIF = Math.max(...res.vif);
  const vifRows = res.vif.map((v, i) => {
    const pct = Math.min(100, (v / 10) * 100);
    const color = v < 5 ? 'var(--y)' : v < 10 ? 'var(--acc2)' : 'var(--acc)';
    const status = v < 5 ? '✓ OK' : v < 10 ? window.t('vif-moderate-lbl') : window.t('vif-high-lbl');
    return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
      <div style="min-width:130px;font-size:12px;color:var(--txt2)">X${i + 1}: ${esc(varNames[i])}</div>
      <div style="min-width:60px;font-size:13px;font-weight:600;color:${color}">${v >= 9999 ? '>999' : dec(v.toFixed(2))}</div>
      <div class="vif-bar-wrap"><div class="vif-bar" style="width:${pct}%;background:${color}"></div></div>
      <div style="font-size:11px;color:${color};min-width:80px">${status}</div>
    </div>`;
  }).join('');
  document.getElementById('m-vif-section').innerHTML = vifRows +
    `<div class="interp-box ${maxVIF < 5 ? 'green' : maxVIF < 10 ? 'amber' : ''}" style="margin-top:8px">
      ${window.t('vif-note')}
    </div>`;

  document.getElementById('m-anova-tbl').innerHTML = `
    <table class="anova-table">
      <thead><tr><th>${window.t('anova-source')}</th><th>${window.t('anova-ss')}</th><th>${window.t('anova-df')}</th><th>${window.t('anova-ms')}</th><th>F</th><th>${window.t('tbl-pvalue')}</th></tr></thead>
      <tbody>
        <tr><td>${window.t('anova-regression')}</td><td>${fmt(SSR)}</td><td>${k}</td><td>${fmt(MSR)}</td><td>${fmt((res.classic || res).Fstat)}</td><td>${fmtP((res.classic || res).pF)}</td></tr>
        <tr><td>${window.t('anova-residual')}</td><td>${fmt(SSE)}</td><td>${df_resid}</td><td>${fmt(MSE)}</td><td>—</td><td>—</td></tr>
        <tr><td><b>Total</b></td><td>${fmt(SST)}</td><td>${n - 1}</td><td>—</td><td>—</td><td>—</td></tr>
      </tbody>
    </table>`;

  renderMultipleCharts(res);
  buildMultipleDiagnostic(res);
}

function destroyMC(id) { if (MC[id]) { MC[id].destroy(); delete MC[id]; } }

function buildMultipleDiagnostic(res) {
  if (!res.sw || !res.bp || res.dw === undefined) return;
  const { sw, bp, dw, hi, resid_std, n, k, varNames, Y, yhat } = res;
  const cooks_d = (res.cooks_d || []).map(v => v ?? 0);
  fixResult('multipla', () => mLastResult);

  // alertas automáticos
  const alerts = [];
  if (sw.p <= 0.05) alerts.push({ type: 'alert-err', msg: L('✗ Normalidade dos resíduos rejeitada', '✗ Residual normality rejected') + ' (Shapiro-Wilk p=' + fmtP(sw.p) + ')' });
  if (bp.p <= 0.05) alerts.push({ type: 'alert-warn', msg: L('⚠ Possível heterocedasticidade', '⚠ Possible heteroskedasticity') + ' (Breusch-Pagan p=' + fmtP(bp.p) + ')' });
  const ordered = res.Xs?.length ? timeOrdered(varNames, res.Xs) : false;
  if (ordered && (dw <= 1.5 || dw >= 2.5)) alerts.push({ type: 'alert-warn', msg: L('⚠ Possível autocorrelação nos resíduos', '⚠ Possible residual autocorrelation') + ' (DW=' + dec(dw.toFixed(3)) + ')' });
  const nOutliers = resid_std.filter(r => Math.abs(r) > 2.5).length;
  if (nOutliers > 0) alerts.push({ type: 'alert-warn', msg: L(`⚠ ${nOutliers} outlier(s) detectado(s) (|resíduo std| > 2,5)`, `⚠ ${nOutliers} outlier(s) found (|std residual| > 2.5)`) });
  const highVIF = res.vif.filter(v => v > 10).length;
  if (highVIF > 0) alerts.push({ type: 'alert-err', msg: L(`✗ ${highVIF} variável(is) com VIF > 10 (multicolinearidade severa)`, `✗ ${highVIF} variable(s) with VIF > 10 (severe multicollinearity)`) + fixBtn.vif('multipla') });
  const alertsEl = document.getElementById('m-diag-alerts');
  if (res.perfect) {
    alertsEl.innerHTML = '';
  } else if (alerts.length === 0) {
    alertsEl.innerHTML = `<div class="alert alert-ok">${window.t('diag-no-violations')}</div>`;
  } else {
    alertsEl.innerHTML = alerts.map(a => `<div class="alert ${a.type}" style="margin-bottom:6px">${a.msg}</div>`).join('');
  }

  // testes formais
  document.getElementById('m-diag-tests').innerHTML = res.perfect ? '' : `
    <div class="diag-grid">
      <div class="alert ${sw.p > 0.05 ? 'alert-ok' : 'alert-err'}">
        <b>Shapiro-Wilk:</b> W=${dec(sw.W.toFixed(4))}, p=${fmtP(sw.p)}<br>
        ${sw.p > 0.05 ? window.t('diag-sw-ok') : window.t('diag-sw-fail') + normTip(n)}
      </div>
      <div class="alert ${bp.p > 0.05 ? 'alert-ok' : 'alert-warn'}">
        <b>Breusch-Pagan:</b> LM=${dec(bp.stat.toFixed(4))}, p=${fmtP(bp.p)}<br>
        ${bp.p > 0.05 ? window.t('diag-bp-ok') : window.t('diag-bp-fail')}${seTip(res, 'm-se')}
      </div>
      ${dwBox(dw, ordered, fixBtn.nw('multipla'))}
      <div class="alert alert-ok">
        <b>${window.t('diag-influential-pts')}:</b> ${cooks_d.filter(c => c > 4 / n).length} ${window.t('lbl-cook-pts')}<br>
        Leverage: ${hi.filter(h => h > 2 * (k + 1) / n).length} ${window.t('diag-leverage-high')}${cooks_d.some(c => c > 4 / n) ? fixBtn.infl('multipla') : ''}
      </div>
    </div>`;

  // tabela de outliers/influência
  if (!Y || !Y.length) return;
  const fy = colFmt(Y);
  const rows = Y.map((y, i) => {
    const isOut = Math.abs(resid_std[i]) > 2.5;
    const isInfl = cooks_d[i] > 4 / n;
    return `<tr>
      <td>${i + 1}</td><td>${fy(y)}</td><td>${fy(yhat[i])}</td>
      <td>${dec(hi[i].toFixed(4))}</td>
      <td style="color:${isOut ? 'var(--acc)' : 'inherit'}">${dec(resid_std[i].toFixed(3))}</td>
      <td style="color:${isInfl ? 'var(--acc)' : 'inherit'}">${dec(cooks_d[i].toFixed(4))}</td>
      <td>${isOut ? `<span style="color:var(--acc)">${window.t('lbl-outlier')}</span>` : ''}${isInfl ? ` <span style="color:var(--acc2)">${window.t('lbl-influential')}</span>` : ''}</td>
    </tr>`;
  }).join('');
  document.getElementById('m-influential-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>#</th><th>Y</th><th>Ŷ</th><th>Leverage</th><th>${window.t('tbl-resid-std')}</th><th>Cook's D</th><th>${window.t('tbl-status')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderMultipleCharts(res) {
  const { yhat, resid, resid_std, Y, n, Xs, varNames, labelY, cooks_d } = res;

  destroyMC('obsFit');
  MC['obsFit'] = createObsVsFitChart('m-chart-obs-fit', Y, yhat, labelY);

  destroyMC('resFit');
  MC['resFit'] = createResidualsVsFitted('m-chart-resfit', yhat, resid, 'rgba(0,212,160,.6)');

  destroyMC('hist');
  MC['hist'] = createHistogram('m-chart-hist', resid, n, { bg: 'rgba(255,179,71,.5)', border: '#FFB347' });

  destroyMC('qq');
  MC['qq'] = createQQPlot('m-chart-qq', resid_std, n, { bg: 'rgba(255,107,107,.6)' });

  if (Array.isArray(cooks_d) && cooks_d.length > 0) {
    destroyMC('cook');
    MC['cook'] = createCookDistance('m-chart-cook', cooks_d.map(v => v ?? 0), n);
  }

  const container = document.getElementById('m-partial-charts');
  container.innerHTML = '';
  Object.keys(MC).filter(k => k.startsWith('partial')).forEach(k => destroyMC(k));

  Xs.forEach((xi, idx) => {
    const div = document.createElement('div');
    div.className = 'diag-card';
    div.innerHTML = `<div class="diag-title">Y vs X${idx + 1}: ${esc(varNames[idx])}</div><div class="diag-chart-wrap"><canvas id="m-partial-${idx}"></canvas></div>`;
    container.appendChild(div);
    MC[`partial${idx}`] = createPartialEffect(`m-partial-${idx}`, xi, Y, res.beta, idx, Xs, mean, varNames, labelY);
  });
}

function buildMultiplePredInputs(res) {
  const el = document.getElementById('m-pred-inputs');
  el.innerHTML = res.varNames.map((name, i) => `
    <div class="field-group">
      <label class="field-label">X${i + 1}: ${esc(name)}</label>
      <input class="data-input" type="number" id="m-px-${i}" placeholder="${L('valor', 'value')}" step="any" style="width:100%">
    </div>`).join('');
}

export async function runMultiplePrediction() {
  if (!mLastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  const res = mLastResult;
  const xVals = res.varNames.map((_, i) => parseFloat(document.getElementById(`m-px-${i}`).value));
  if (xVals.some(isNaN)) { showToast(window.t('toast-fill-vals'), 'err'); return; }

  const conf = parseFloat(document.getElementById('m-pred-conf').value);
  let pred;
  try {
    pred = await analyze('multiple_pred', { xVals, conf, beta: res.beta, se: res.se, df_resid: res.df_resid, XtXinv: res.XtXinv, V: res.V, means: res.means }, {});
  } catch (e) { showToast(window.t('toast-pred-err') + e.message, 'err'); return; }

  const box = document.getElementById('m-pred-result');
  box.style.display = 'block';
  box.innerHTML = `
    <div class="pred-result">
      <div style="font-size:13px;color:var(--txt2);margin-bottom:4px">
        ${window.t('lbl-forecast-for')}: ${res.varNames.map((n, i) => `${esc(n)}=${dec(xVals[i])}`).join(', ')}
      </div>
      <div class="pred-val">${esc(res.labelY)} ≈ ${fmt(pred.yhat)}</div>
      <div class="pred-interval">
        ${window.t('lbl-ic')} ${dec((conf * 100).toFixed(0))}% ${window.t('lbl-mean-interval')}: [${fmt(pred.icLo)}; ${fmt(pred.icHi)}]<br>
        ${window.t('lbl-ip')} ${dec((conf * 100).toFixed(0))}% ${window.t('lbl-ind-interval')}: [${fmt(pred.ipLo)}; ${fmt(pred.ipHi)}]${res.seType ? ipNote() : ''}
      </div>
    </div>`;
}

async function mGenerateAI(res) {
  const box = document.getElementById('m-ai-box');
  box.innerHTML = aiLoadingHTML();

  const isEnM = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const coefSummaryM = res.beta.map((b, j) => j === 0 ? `β₀=${b.toFixed(4)}` : `β${j}(${res.varNames[j - 1]})=${b.toFixed(4)}, t=${fmtDot(res.t_beta[j])}, p=${res.p_beta[j].toFixed(4)}`).join('\n');
  const statsM = `Y: ${res.labelY} | X: ${res.varNames.map((n, i) => `X${i + 1}=${n}`).join(', ')} | n=${res.n}, k=${res.k}\n${coefSummaryM}\nR²=${res.r2.toFixed(4)}, R²adj=${res.r2adj.toFixed(4)}, F=${fmtDot(res.Fstat)}, p=${res.pF.toFixed(6)}, SE=${res.se.toFixed(4)}\nVIF: ${res.vif.map((v, i) => `${res.varNames[i]}=${v >= 9999 ? '>999' : v.toFixed(2)}`).join(', ')}`;
  const prompt = isEnM
    ? `You are a statistics expert. Analyze this multiple linear regression in English (4 short paragraphs):\n\n${statsM}\n\nInclude: 1) practical interpretation of the equation 2) which predictors are significant 3) fit quality 4) multicollinearity and caveats.`
    : `Você é especialista em estatística. Analise esta regressão linear múltipla em português (4 parágrafos curtos):\n\n${statsM}\n\nInclua: 1) equação na prática 2) quais preditores são significativos 3) qualidade do ajuste 4) multicolinearidade e ressalvas.`;

  try {
    const text = await callAI(prompt);
    if (mLastResult !== res) return;
    box.innerHTML = aiResultHTML(text);
  } catch (e) {
    if (mLastResult !== res) return;
    console.warn('mGenerateAI error:', e.message);
    box.innerHTML = aiFallbackHTML(`R²adj=${dec((res.r2adj * 100).toFixed(1))}% explicado. F=${fmt(res.Fstat)}, p=${fmtP(res.pF)}.`);
  }
}

export async function mSaveAnalysis() {
  if (!mLastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  if (await askLogin(mSaveAnalysis)) return;
  document.getElementById('m-cloud-saving').style.display = 'flex';
  try {
    const res = mLastResult;
    await saveAnalysisRequest({
      nome: document.getElementById('m-analysis-name').value || 'Regressão Múltipla',
      tipo: 'multipla',
      dados: {
        labelY: res.labelY, varNames: res.varNames,
        r2: res.r2, r2adj: res.r2adj, n: res.n, k: res.k,
        Fstat: res.Fstat, pF: res.pF, beta: res.beta,
        se: res.se, seType: res.seType, Xs: res.Xs, Y: res.Y,
      },
    });
    showToast(window.t('toast-saved-mult'), 'ok');
  } catch (err) {
    console.error('ERRO MULTIPLA:', err);
    showToast(window.t('toast-save-err-mult'), 'err');
  } finally {
    document.getElementById('m-cloud-saving').style.display = 'none';
  }
}

export async function loadMultipleAnalysis(a) {
  try {
    const d = a.dados || {};
    mLastResult = null;
    document.getElementById('m-results').style.display = 'none';
    const tabBtn = document.querySelector('.tab-btn[onclick*="multipla"]');
    switchTab('multipla', tabBtn);
    await new Promise(r => setTimeout(r, 120));

    document.getElementById('m-analysis-name').value = a.nome || '';
    document.getElementById('m-label-y').value = d.labelY || 'Y';
    document.getElementById('m-se').value = d.seType || 'classic';

    if (d.varNames && d.varNames.length > 0) {
      mVars = d.varNames.map(name => ({ name }));
      mRenderVarChips();
      mRenderTableHeader();

      if (d.Xs && d.Y && d.Y.length > 0) {
        document.getElementById('m-data-rows').innerHTML = '';
        d.Y.forEach((y, i) => {
          mAddRow();
          const rows = document.getElementById('m-data-rows').children;
          const last = rows[rows.length - 1];
          const inputs = last.querySelectorAll('input');
          d.Xs.forEach((xi, j) => { if (inputs[j]) inputs[j].value = xi[i]; });
          if (inputs[d.Xs.length]) inputs[d.Xs.length].value = y;
        });
        for (let i = d.Y.length; i < 8; i++) mAddRow();
        mUpdateCount();
        await runMultiple();
      }
    }
    showToast(window.t('toast-loaded-mult'), 'info');
  } catch (err) {
    console.error('loadMultipleAnalysis error:', err);
    showToast(window.t('toast-load-err-mult'), 'err');
  }
}

export function mExportExcel() {
  if (!mLastResult) return;
  const res = mLastResult;
  const name = document.getElementById('m-analysis-name').value || 'Regressão Múltipla';
  const wb = XLSX.utils.book_new();
  const _rmse    = rmse(res.resid);
  const _mae     = mae(res.resid);
  const _mape    = mape(res.Y, res.yhat);
  const isSignif = res.pF < 0.05;
  const nOutliers = res.resid_std.filter(r => Math.abs(r) > 2).length;
  const sigVars   = res.varNames.filter((_, j) => res.p_beta[j + 1] < 0.05);
  const highVIF   = res.vif.filter(v => v > 10).length;
  const modVIF    = res.vif.filter(v => v > 5).length;

  const rawRows = res.Y.map((y, i) => [i + 1, ...res.Xs.map(x => x[i]), y, 'Múltipla', name]);
  XLSX.utils.book_append_sheet(wb, buildRawSheet('ID', res.varNames, res.labelY, rawRows, name), 'RAW_DATA');

  const predRows = res.Y.map((y, i) => {
    const e = res.resid[i];
    const pct = y !== 0 ? Math.abs(e / y) * 100 : '';
    return [i + 1, y, res.yhat[i], e, e * e, Math.abs(e), pct, Math.abs(res.resid_std[i]) > 2 ? 'SIM' : 'não', 'Múltipla'];
  });
  XLSX.utils.book_append_sheet(wb, buildPredSheet(predRows, name), 'PREDICTION_ANALYSIS');

  const residRows = res.resid.map((r, i) => {
    const flags = [];
    if (Math.abs(res.resid_std[i]) > 2) flags.push('OUTLIER');
    if (res.cooks_d && res.cooks_d[i] > 4 / res.n) flags.push('INFLUENTE');
    return [i + 1, r, res.resid_std[i], r * r, res.hi ? res.hi[i] : '', res.cooks_d ? res.cooks_d[i] : '', flags.join(' | ') || 'OK'];
  });
  XLSX.utils.book_append_sheet(wb, buildResidSheet(residRows, name), 'RESIDUALS');

  XLSX.utils.book_append_sheet(wb, buildKPISheet([
    { section: '📌 MODELO' },
    { label: '🏷️ Nome', value: name }, { label: '🤖 Tipo', value: 'Regressão Múltipla' },
    { label: '🔢 n', value: res.n }, { label: '🔢 k (preditores)', value: res.k },
    { section: '📊 QUALIDADE' },
    { label: '📈 R²', value: dec(res.r2.toFixed(6)), note: 'Variância explicada', good: res.r2 >= 0.7 },
    { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(6)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 },
    { label: '📐 MAE', value: dec(_mae.toFixed(6)) }, { label: '📐 RMSE', value: dec(_rmse.toFixed(6)) },
    { label: '📊 MAPE %', value: _mape != null ? dec(_mape.toFixed(2)) + '%' : 'N/A' },
    { section: '⚗️ SIGNIFICÂNCIA' },
    { label: '📏 Erros-padrão', value: seName(res.seType) },
    { label: '📊 F-stat', value: fmt(res.Fstat) },
    { label: '🎯 p-valor F', value: res.pF < 0.0001 ? dec('<0.0001') : dec(res.pF.toFixed(4)), good: isSignif },
    { label: '✅ Significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
    { label: '📋 Vars significativas', value: sigVars.join(', ') || 'nenhuma', good: sigVars.length > 0 },
    { section: '⚠️ MULTICOLINEARIDADE' },
    { label: '🔴 VIF > 10 (crítico)', value: highVIF, good: highVIF === 0, note: highVIF > 0 ? 'Verificar COEFICIENTES' : 'OK' },
    { label: '🟡 VIF > 5 (moderado)', value: modVIF, good: modVIF === 0 },
    { section: '🚨 OUTLIERS' },
    { label: '🚨 Outliers (|std|>2)', value: nOutliers, good: nOutliers === 0 },
  ], name), 'MODEL_KPIs');

  const coefRows = [
    [cell('📋 Coeficiente', S.hPurple), cell('📈 Estimativa', S.hTeal), cell('🔧 Erro Padrão', S.hGray), cell('📊 t', S.hBlue), cell('🎯 p-valor', S.hRed), cell('📉 IC Lo 95%', S.hGray), cell('📈 IC Hi 95%', S.hGray), cell('🔬 VIF', S.hOrange), cell('⭐ Signif', S.hGreen)],
    ...res.beta.map((b, j) => {
      const pv = res.p_beta[j];
      const vif = j === 0 ? '' : (res.vif[j - 1] >= 9999 ? '>999' : dec(res.vif[j - 1].toFixed(2)));
      const vifHigh = j > 0 && res.vif[j - 1] > 10;
      const z = zebra(j);
      const base = z ? S.even : S.odd;
      const sigS = pv < 0.05 ? S.good : S.warn;
      const vifS = vifHigh ? S.crit : base;
      return [
        cell(j === 0 ? '🔢 β₀ (Intercepto)' : `📈 β${j} (${res.varNames[j - 1]})`, z ? S.kpiLabel : { ...S.kpiLabel, fill: { fgColor: { rgb: XC.ROW_BASE }, patternType: 'solid' } }),
        cell(b, base), cell(res.se_beta[j], base),
        cell(res.t_beta[j], base), cell(pv < 0.0001 ? dec('<0.0001') : dec(pv.toFixed(4)), sigS),
        cell(res.ci_lo[j], base), cell(res.ci_hi[j], base),
        cell(vif, vifS), cell(sigStars(pv), sigS),
      ];
    }),
  ];
  const wsCoef = buildWS([[cell(`📋 COEFICIENTES — ${name}`, S.title)], ...coefRows], [22, 14, 12, 12, 12, 14, 14, 10, 8]);
  mergeRange(wsCoef, 0, 0, 0, 8);
  XLSX.utils.book_append_sheet(wb, wsCoef, 'COEFICIENTES');

  const compRows = [];
  [['📈 R²', res.r2], ['📉 R²_Adj', res.r2adj], ['📐 MAE', _mae], ['📐 RMSE', _rmse],
   ['📊 F_stat', res.Fstat], ['🎯 p_F', res.pF], ['🔢 n', res.n], ['🔢 k', res.k],
  ].forEach(([m, v]) => compRows.push([name, 'Múltipla', m, v]));
  XLSX.utils.book_append_sheet(wb, buildCompSheet(compRows, name), 'MODEL_COMPARISON');

  const wsAnova = buildWS([
    [cell('📊 ANOVA — ' + name, S.title)],
    [cell('📋 Fonte', S.hBlue), cell('∑ SQ', S.hOrange), cell('GL', S.hGray), cell('MQ', S.hOrange), cell('F', S.hTeal), cell('p-valor', S.hRed)],
    [cell('Regressão', S.kpiLabel), cell(res.SSR, S.num4), cell(res.k, S.even), cell(res.MSR, S.num4), cell((res.classic || res).Fstat, S.num4), cell((res.classic || res).pF < 0.0001 ? dec('<0.0001') : dec((res.classic || res).pF.toFixed(4)), (res.classic || res).pF < 0.05 ? S.good : S.crit)],
    [cell('Resíduo',   S.kpiLabel), cell(res.SSE, S.num4Odd), cell(res.df_resid, S.odd), cell(res.MSE, S.num4Odd), cell('', S.odd), cell('', S.odd)],
    [cell('Total',     S.kpiLabel), cell(res.SST, S.num4), cell(res.n - 1, S.even), cell('', S.even), cell('', S.even), cell('', S.even)],
  ], [16, 14, 6, 14, 12, 10]);
  mergeRange(wsAnova, 0, 0, 0, 5);
  XLSX.utils.book_append_sheet(wb, wsAnova, 'ANOVA');

  XLSX.utils.book_append_sheet(wb, buildDashSheet(
    [
      { label: '📈 R²', value: dec(res.r2.toFixed(4)), note: qualLabel(res.r2adj), good: res.r2 >= 0.7 },
      { label: '📉 R² Ajustado', value: dec(res.r2adj.toFixed(4)), note: qualLabel(res.r2adj), good: res.r2adj >= 0.7 },
      { label: '📐 MAE', value: dec(_mae.toFixed(4)) }, { label: '📐 RMSE', value: dec(_rmse.toFixed(4)) },
      { label: '✅ Significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
      { label: '📋 Vars signif.', value: sigVars.join(', ') || 'nenhuma', good: sigVars.length > 0 },
      { label: '⚠️ VIF crítico (>10)', value: highVIF, good: highVIF === 0 },
      { label: '🚨 Outliers', value: nOutliers, good: nOutliers === 0 },
    ],
    name, 'Regressão Múltipla', null,
    ['→ PREDICTION_ANALYSIS: Real vs Previsto → Dispersão', '→ COEFICIENTES: ordenar p-valor para variáveis-chave', '→ MODEL_COMPARISON: Tabela Dinâmica Métrica por Modelo', '→ Slicer em VIF para identificar multicolinearidade']
  ), 'DASHBOARD');

  // β cru depende da unidade de X; a comparação usa β × desvio padrão de X
  const majorVar = (() => { let mx = 0, nm = ''; res.varNames.forEach((n, i) => { const m = mean(res.Xs[i]), v = Math.abs(res.beta[i + 1]) * Math.sqrt(mean(res.Xs[i].map(x => (x - m) ** 2))); if (v > mx) { mx = v; nm = n; } }); return nm; })();
  XLSX.utils.book_append_sheet(wb, buildInsightsSheet([
    { section: '🏆 QUALIDADE GERAL' },
    { label: 'Ajuste', value: qualLabel(res.r2adj), good: res.r2adj >= 0.7, note: `R²adj = ${dec((res.r2adj * 100).toFixed(1))}%` },
    { label: 'Modelo significativo?', value: isSignif ? '✅ SIM' : '❌ NÃO', good: isSignif },
    { section: '📈 VARIÁVEIS' },
    { label: 'Vars significativas', value: sigVars.join(', ') || 'nenhuma', good: sigVars.length > 0 },
    { label: 'Maior impacto (β padronizado)', value: majorVar },
    { section: '⚠️ DIAGNÓSTICO' },
    { label: 'Multicolinearidade', value: highVIF > 0 ? '❌ VIF crítico em ' + highVIF + ' var(s)' : '✅ VIF OK', good: highVIF === 0 },
    { label: 'Outliers', value: nOutliers, good: nOutliers === 0 },
    { section: '💡 RECOMENDAÇÃO' },
    { label: 'Próximo passo', value: highVIF > 0 ? '⚠️ Remover/combinar vars com VIF > 10' : res.r2adj < 0.5 ? '⚠️ Adicionar mais preditores ou checar não-linearidade' : '✅ Modelo adequado' },
  ], name), 'INSIGHTS');

  XLSX.writeFile(wb, name.replace(/[^a-zA-Z0-9_-]/g, '_') + '_BI.xlsx');
}

export function mExportCSV() {
  if (!mLastResult) return;
  const res = mLastResult;
  const header = [...res.varNames, res.labelY, 'Yhat', 'Residuo', 'Residuo_Std'];
  const rows = res.Y.map((y, i) => [...res.Xs.map(x => x[i]), y, res.yhat[i], res.resid[i], res.resid_std[i]]);
  downloadCSV((document.getElementById('m-analysis-name').value || 'multipla') + '.csv', header, rows);
}

// ── Re-render hooks (called by applyLang when language changes) ──

window.linearSimpleRerender = () => {
  if (!lastResult) return;
  if (viewMode === 'padrao') renderPadrao(lastResult);
  else renderAvancado(lastResult);
  buildDiagnostic(lastResult);
};

window.linearMultipleRerender = () => {
  if (mLastResult) renderMultipleResults(mLastResult);
};
