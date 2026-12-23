// Refaz a conta de uma análise salva sem mexer nas abas: serve à comparação lado a lado e ao relatório do projeto.
import { axis, C, gridColor, legendStyle, tickColor } from '../charts/baseChart.js';
import { analyze } from '../services/computeService.js';
import { plainLines } from './conclusao.js';
import { savedBlock } from './conclusaoEco.js';
import { chartImage } from './relatorio.js';
import { createObsVsFitChart, createScatterWithLine } from '../charts/scatterPlot.js';
import { createPolynomialCurve, createQuantileBand, createROC } from '../charts/dashboardCharts.js';
import { createARIMAMainChart, createGARCHMainChart, createTimeSeriesMain, createVARMainChart } from '../charts/forecastChart.js';
import { createCalibration, createPartialEffect, createPredictedProbsScatter } from '../charts/dashboardCharts.js';
import { createACFChart, createGARCHVarChart, createSeasonChart, createTrendChart, createVolatilityChart } from '../charts/forecastChart.js';
import { createHistogram, createResidualsVsFitted } from '../charts/residualPlot.js';
import { arimaName, mean, dec, esc, fmt, fmtP, L } from '../core/utils.js';

export const PANEL = { simples: 'nova', multipla: 'multipla', logistica: 'logistica', polinomial: 'polinomial', serie: 'serie', quantilica: 'quantilica', regularizada: 'regularizada' };
// Construtor e Risco de Crédito não guardam as linhas: a leitura usa os resultados salvos
export function savedX(a) {
  const d = a.dados || {}, models = a.tipo === 'construtor' && Array.isArray(d.models) ? d.models.filter(m => Array.isArray(m?.coefs) && m.coefs.length) : [];
  if (models.length) return { kind: 'eco', models };
  return a.tipo === 'risco_credito' && d.train && Array.isArray(d.coef) ? { kind: 'credito', res: d } : null;
}
export const canRecalc = a => a.tipo in PANEL;

// { a, kind, res }; res é o mesmo objeto que a aba do modelo usa
export async function recalc(a) {
  const d = a.dados || {}, kind = PANEL[a.tipo], xs = d.xs, ys = d.ys, Xs = d.Xs, Y = d.Y, labelX = a.label_x || d.labelX || 'X', labelY = a.label_y || d.labelY || 'Y';
  const need = v => { if (!v?.length) throw new Error(L(`"${a.nome}" foi salva sem os dados. Abra e salve de novo.`, `"${a.nome}" was saved without its data. Open it and save again.`)); };
  let res;
  if (kind === 'nova') { need(xs); res = { ...await analyze('linear', { se: d.seType || 'classic' }, { xs, ys }), labelX, labelY }; }
  else if (kind === 'multipla') { need(Y); res = { ...await analyze('multiple', { se: d.seType || 'classic' }, { Xs, Y }), varNames: d.varNames, labelY, Xs, Y }; }
  else if (kind === 'logistica') { need(Y); res = { ...await analyze('logistic', {}, { Xs, Y }), varNames: d.varNames, labelY, Xs, Y }; }
  else if (kind === 'polinomial') { need(xs); res = { ...await analyze('polynomial', { degree: d.degree }, { xs, ys }), xs, ys, labelX, labelY }; }
  else if (kind === 'quantilica') { need(xs); res = { xs, ys, taus: d.taus, lx: labelX, ly: labelY, quantileResults: await analyze('quantile', { taus: d.taus }, { xs, ys }) }; }
  else if (kind === 'regularizada') {
    const base = { lambda: d.lambda, type: d.type, lx: labelX, ly: labelY };
    if (d.varNames) { need(Y); res = { ...await analyze('regularized', { lambda: d.lambda }, { Xs, Y }), ...base, names: d.varNames, Xs, Y }; }
    else { need(xs); res = { ...await analyze('regularized', { lambda: d.lambda, type: d.type }, { xs, ys }), ...base, xs, ys }; }
  } else {
    const m = d.modelo || 'classic', futureN = d.futureN || 6;
    if (m === 'var') { need(d.matrix); res = { ...await analyze('var', { p: d.p, futureN: d.futureN || d.forecast?.length || 6, varNames: d.varNames }, { matrix: d.matrix, labelsList: d.labelsList }) }; }
    else {
      need(d.values); const dados = { values: d.values, labels: d.labels };
      res = m === 'arima' ? await analyze('arima', { p: d.p, d: d.d, q: d.q, P: d.P, D: d.D, Q: d.Q, s: d.s || 1, drift: !!d.drift, log: !!d.log, auto: false, futureN }, dados)
        : m === 'garch' ? await analyze('garch', { futureN }, dados) : await analyze('serie', { windowSize: d.windowSize || 3, futureN }, dados);
      res = { ...res, labels: d.labels, values: d.values };
    }
    Object.assign(res, { labelX, labelY });
  }
  return { a, kind, res };
}

/* ───────── coeficientes: [{ name, b, se, p }] ───────── */
const ONE = () => L('Intercepto', 'Intercept');
const ecoCoefs = m => m.coefs.map(c => ({ name: c.name, b: c.coef, se: c.se, p: c.p }));
export function coefsOf({ kind, res: r, models }) {
  if (kind === 'eco') return ecoCoefs(models[0]);
  if (kind === 'credito') return r.coef.map(c => ({ name: c.label, b: c.b, se: c.se, p: c.p }));
  if (kind === 'nova') return [{ name: ONE(), b: r.b0, se: r.se_b0, p: r.p_b0 }, { name: r.labelX, b: r.b1, se: r.se_b1, p: r.p_b1 }];
  if (kind === 'multipla') return r.beta.map((b, i) => ({ name: i ? r.varNames[i - 1] : ONE(), b, se: r.se_beta?.[i], p: r.p_beta?.[i] }));
  if (kind === 'logistica') return r.beta.map((b, i) => ({ name: i ? r.varNames[i - 1] : ONE(), b, se: r.seBeta?.[i], p: r.pZ?.[i] }));
  if (kind === 'polinomial') return r.beta.map((b, i) => ({ name: i ? `${r.labelX}${i > 1 ? '^' + i : ''}` : ONE(), b, se: r.se_beta?.[i], p: r.p_beta?.[i] }));
  if (kind === 'quantilica') return r.taus.map(t => ({ name: `${r.lx} (τ = ${dec(t)})`, b: r.quantileResults[t].b1 }));
  if (kind === 'regularizada') return (r.type === 'both' ? ['ridge', 'lasso'] : [r.type]).flatMap(k => { const m = r[k], t = k === 'ridge' ? 'Ridge' : 'Lasso', tag = r.type === 'both' ? ` (${t})` : ''; return [{ name: ONE() + tag, b: m.b0 }, ...(r.names || [r.lx]).map((n, i) => ({ name: n + tag, b: m.betas ? m.betas[i] : m.b1 }))]; });
  return [];
}
export const modelOf = ({ kind, res: r }) => ({ nova: () => L('Linear', 'Linear'), multipla: () => L('Múltipla', 'Multiple'), logistica: () => L('Logística', 'Logistic'), polinomial: () => L(`Polinomial, grau ${r.degree}`, `Polynomial, degree ${r.degree}`), quantilica: () => L('Quantílica', 'Quantile'),
  regularizada: () => `${{ ridge: 'Ridge', lasso: 'Lasso', both: 'Ridge + Lasso' }[r.type]} (λ = ${dec(r.lambda)})`, serie: () => ({ var: () => `VAR(${r.p})`, garch: () => 'GARCH(1,1)', arima: () => arimaName(r), classic: () => L('Decomposição clássica', 'Classical decomposition') })[r.model]() })[kind]();

/* ───────── gráfico principal como imagem ───────── */
function draw(id, { kind, res: r }) {
  const future = n => Array.from({ length: n }, (_, i) => `+${i + 1}`);
  if (kind === 'nova') { const lo = Math.min(...r.xs), hi = Math.max(...r.xs); return createScatterWithLine(id, r.xs, r.ys, [lo, hi], [r.b0 + r.b1 * lo, r.b0 + r.b1 * hi], r.labelX, r.labelY); }
  if (kind === 'multipla') return createObsVsFitChart(id, r.Y, r.yhat, r.labelY);
  if (kind === 'logistica') return createROC(id, r.Y, r.probs, r.auc);
  if (kind === 'polinomial') { const lo = Math.min(...r.xs), hi = Math.max(...r.xs), x = Array.from({ length: 101 }, (_, i) => lo + (hi - lo) * i / 100), at = v => r.betaU.reduceRight((s, b) => s * ((v - r.center) / r.scale) + b, 0); return createPolynomialCurve(id, r.xs, r.ys, x, x.map(at), r.degree, r.labelX, r.labelY); }
  if (kind === 'quantilica') return createQuantileBand(id, r.xs, r.ys, r.taus, r.quantileResults, r.lx, r.ly);
  if (kind === 'regularizada') { const k = r.type === 'ridge' ? 'ridge' : 'lasso', y = r.Y || r.ys, hat = r[k].yhat; return createObsVsFitChart(id, y, hat, r.ly); }
  if (r.model === 'var') return createVARMainChart(id, r.matrix, r.labelsList, r.forecast, r.forecast.length, r.varNames);
  return { arima: createARIMAMainChart, garch: createGARCHMainChart, classic: createTimeSeriesMain }[r.model](id, r, [...r.labels, ...future(r.futureN)]);
}
// Todos os gráficos de uma análise recalculada, na ordem de leitura: [{ t: título, go: id => gráfico, cap: legenda }]
const short = s => (String(s).length > 18 ? `${String(s).slice(0, 17)}…` : String(s));
const ONLY = /^\(?intercept\w*\)?$/i;
export const effectsOf = (coefs, max = 12) => coefs.filter(c => !ONLY.test(c.name) && Number.isFinite(c.b)).sort((a, b) => (a.p ?? 1) - (b.p ?? 1)).slice(0, max);
// Efeito de cada variável com a margem de 95%
function createEffects(id, coefs) {
  const l = effectsOf(coefs), half = c => (Number.isFinite(c.se) ? 1.96 * c.se : 0), col = c => (c.p < 0.05 ? C.y : C.txt3);
  return new Chart(document.getElementById(id), { data: { labels: l.map(c => short(c.name)), datasets: [
    { type: 'line', label: L('Efeito', 'Effect'), data: l.map((c, i) => ({ x: c.b, y: i })), showLine: false, pointRadius: 5, pointBackgroundColor: l.map(col), borderColor: C.y },
    { type: 'bar', label: L('Margem de 95%', '95% margin'), data: l.map(c => [c.b - half(c), c.b + half(c)]), backgroundColor: l.map(col), barThickness: 3 }] },
  options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
    scales: { x: { ...axis(''), ticks: { color: tickColor(), maxTicksLimit: 6 }, grid: { color: g => (g.tick?.value === 0 ? tickColor() : gridColor()) } }, y: { type: 'category', labels: l.map(c => short(c.name)), offset: true, ticks: { color: tickColor(), autoSkip: false }, grid: { display: false } } } } });
}
function createCreditROC(id, r) {
  const e = r.test || r.train, line = (label, data, color, dash) => ({ type: 'line', label, data, borderColor: color, borderWidth: 2, borderDash: dash, pointRadius: 0, fill: false });
  return new Chart(document.getElementById(id), { data: { datasets: [line(`AUC = ${fmt(e.auc, 3)}`, e.curve.map(p => ({ x: p.good, y: p.bad })), C.x), line(L('Sorteio', 'Coin toss'), [{ x: 0, y: 0 }, { x: 1, y: 1 }], C.diag, [4, 4])] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: legendStyle(10) }, scales: { x: { ...axis(L('Bons classificados como maus', 'Good flagged as bad')), type: 'linear', min: 0, max: 1 }, y: { ...axis(L('Maus identificados', 'Bad identified')), min: 0, max: 1 } } } });
}
function createCreditBands(id, r) {
  const b = (r.test || r.train).bands, pc = v => 100 * v;
  return new Chart(document.getElementById(id), { data: { labels: b.map(q => String(q.band)), datasets: [
    { type: 'line', label: L('Previsto (%)', 'Predicted (%)'), data: b.map(q => pc(q.pdMean)), borderColor: C.x, backgroundColor: C.x, borderWidth: 2, pointRadius: 3 }, { type: 'bar', label: L('Ocorreu (%)', 'Observed (%)'), data: b.map(q => pc(q.rate)), backgroundColor: 'rgba(0,212,160,.45)', borderRadius: 4 }] },
  options: { responsive: true, maintainAspectRatio: false, plugins: { legend: legendStyle(10) }, scales: { x: { ...axis(L('Faixa (1 = maior risco)', 'Band (1 = highest risk)')), type: 'category' }, y: { ...axis('%'), beginAtZero: true } } } });
}
function savedCharts({ kind, res: r, models }) {
  const cap = L('Verde: efeito claro. Se a linha cruza o zero, o efeito é incerto.', 'Green: clear effect. If the line crosses zero, the effect is uncertain.');
  if (kind === 'eco') return models.slice(0, 6).filter(m => effectsOf(ecoCoefs(m)).length).map(m => ({ t: models.length > 1 ? `${L('Efeitos', 'Effects')}: ${m.name || m.depvar}` : L('Efeito de cada variável', 'Effect of each variable'), go: id => createEffects(id, ecoCoefs(m)), cap }));
  const e = r.test || r.train, l = [];
  if (Array.isArray(e.curve)) l.push({ t: L('Separa bons de maus?', 'Does it separate good from bad?'), go: id => createCreditROC(id, r), cap: L('Quanto mais longe da diagonal, melhor.', 'The farther from the diagonal, the better.') });
  if (Array.isArray(e.bands)) l.push({ t: L('Previsto e ocorrido', 'Predicted and observed'), go: id => createCreditBands(id, r), cap: L('A linha deve acompanhar as barras.', 'The line should follow the bars.') });
  l.push({ t: L('O que muda o risco', 'What changes the risk'), go: id => createEffects(id, coefsOf({ kind, res: r })), cap: L('À direita do zero, aumenta o risco. À esquerda, reduz.', 'Right of zero raises the risk. Left lowers it.') });
  return l;
}
export function chartsOf(x) {
  if (x.kind === 'eco' || x.kind === 'credito') return savedCharts(x);
  const { kind, res: r } = x, l = [{ t: kind === 'serie' ? L('Série e previsão', 'Series and forecast') : kind === 'multipla' || kind === 'regularizada' ? L('Observado e ajustado', 'Observed and fitted') : kind === 'logistica' ? L('Curva ROC', 'ROC curve') : L('Dados e modelo', 'Data and model'), go: id => draw(id, x), cap: CAP[kind]?.() }];
  const add = (ok, t, go, cap) => { if (ok) l.push({ t, go, cap }); }, band = n => 1.96 / Math.sqrt(n || 1);
  if (kind === 'multipla') r.Xs.slice(0, 4).forEach((xi, i) => add(true, `${r.varNames[i]}`, id => createPartialEffect(id, xi, r.Y, r.beta, i, r.Xs, mean, r.varNames, r.labelY), L('Efeito desta variável com as outras na média.', 'Effect of this variable with the others at their mean.')));
  if (kind === 'logistica') {
    add(r.probs, L('Chance prevista', 'Predicted chance'), id => createPredictedProbsScatter(id, r.probs, r.Y), L('Cada ponto é uma linha dos dados.', 'Each point is one row of the data.'));
    add(r.probs, L('Calibração', 'Calibration'), id => createCalibration(id, r.probs, r.Y), L('Perto da diagonal, a chance prevista bate com o que ocorreu.', 'Near the diagonal, the predicted chance matches what happened.'));
  }
  if (r.yhat && r.resid && kind !== 'serie') {
    add(true, L('Erros', 'Errors'), id => createResidualsVsFitted(id, r.yhat, r.resid), L('O ideal é uma nuvem sem desenho em volta do zero.', 'Ideally, a shapeless cloud around zero.'));
    add(true, L('Distribuição dos erros', 'Error distribution'), id => createHistogram(id, r.resid, r.n), L('O ideal é um formato de sino.', 'Ideally, a bell shape.'));
  }
  if (r.model === 'classic') {
    add(r.trend, L('Tendência', 'Trend'), id => createTrendChart(id, r.labels, r.trend));
    add(r.seasonal, L('Sazonalidade', 'Seasonality'), id => createSeasonChart(id, r.labels, r.seasonal), L('O que se repete em cada ciclo.', 'What repeats in each cycle.'));
    add(r.volatility, L('Oscilação', 'Volatility'), id => createVolatilityChart(id, r.labels, r.volatility));
  }
  if (r.model === 'arima') add(r.acfResid, L('Sobra de padrão nos erros', 'Pattern left in the errors'), id => createACFChart(id, r.acfResid, band(r.resid?.length)), L('Barras dentro das linhas: o modelo captou o padrão.', 'Bars within the lines: the model captured the pattern.'));
  if (r.model === 'garch') add(r.h, L('Risco ao longo do tempo', 'Risk over time'), id => createGARCHVarChart(id, r.labels, r.h));
  return l;
}
const CAP = { multipla: () => L('Observado × ajustado. Quanto mais perto da linha, melhor.', 'Observed × fitted. The closer to the line, the better.'), regularizada: () => L('Observado × ajustado. Quanto mais perto da linha, melhor.', 'Observed × fitted. The closer to the line, the better.'), logistica: () => L('Curva ROC. Quanto mais longe da diagonal, melhor.', 'ROC curve. The farther from the diagonal, the better.') };
function picture(x) {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-9999px;top:0;width:640px;height:320px';
  box.innerHTML = '<canvas id="rc-cv" data-lens="1"></canvas>'; document.body.appendChild(box);
  const was = Chart.defaults.animation; Chart.defaults.animation = false;
  let ch;
  try { ch = draw('rc-cv', x); ch.resize(640, 320); ch.update('none'); return `<p><img src="${chartImage(ch.canvas)}" data-w="640" style="width:640px;max-width:100%"></p>${CAP[x.kind] ? `<p class="note">${CAP[x.kind]()}</p>` : ''}`; }
  finally { Chart.defaults.animation = was; ch?.destroy(); box.remove(); }
}

export function coefTable(x) {
  if (x.models?.length > 1) return x.models.map(m => `<h4>${esc(m.name || m.depvar)}</h4>${coefTable({ kind: 'eco', models: [m] })}`).join('');
  const c = coefsOf(x), se = c.some(r => r.se != null);
  return c.length ? `<table><thead><tr><th>${L('Variável', 'Variable')}</th><th>${L('Coeficiente', 'Coefficient')}</th>${se ? `<th>${L('Erro-padrão', 'Standard error')}</th><th>${L('p-valor', 'p-value')}</th>` : ''}</tr></thead><tbody>${c.map(r => `<tr><td>${esc(r.name)}</td><td>${fmt(r.b)}</td>${se ? `<td>${r.se != null ? fmt(r.se) : '—'}</td><td>${r.p != null ? fmtP(r.p) : '—'}</td>` : ''}</tr>`).join('')}</tbody></table>` : '';
}
// Parte de uma análise no relatório do projeto: conclusão, gráfico e coeficientes. Uma falha não derruba o relatório
export async function sectionHTML(a, x) {
  if (!canRecalc(a)) return savedBlock(a);
  try { x ||= await recalc(a); } catch (e) { return `<p class="note">${esc(e.message)}</p>`; }
  const lines = plainLines(x.kind, x.res);
  let img = ''; try { img = picture(x); } catch (e) { console.warn('gráfico do relatório:', e); }
  return `${lines.length ? `<h4>${L('Em poucas palavras', 'In a few words')}</h4><ul>${lines.map(t => `<li>${t}</li>`).join('')}</ul>` : ''}${img}
    ${coefTable(x)}`;
}
