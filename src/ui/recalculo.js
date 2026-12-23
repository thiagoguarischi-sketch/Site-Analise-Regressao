// Refaz a conta de uma análise salva sem mexer nas abas: serve à comparação lado a lado e ao relatório do projeto.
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
export function coefsOf({ kind, res: r }) {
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
export function chartsOf(x) {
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
