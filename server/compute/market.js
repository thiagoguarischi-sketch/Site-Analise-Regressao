'use strict';
/**
 * Mercado relevante: correlação de preços (níveis e variações), raiz unitária (ADF, MacKinnon),
 * cointegração de Engle-Granger e razão de preços (lei do preço único).
 * Convenções iguais a statsmodels (adfuller com autolag AIC; coint com tendência "c").
 */
const P = require('./panel');
const { PanelError, buildDataset } = P;
const { qrDecompose, invUpperFromCols, dot, tPvalue, chi2Pvalue } = P._internals;

const TAU_C = {
  small: [[2.1659, 1.4412, 0.038269], [2.92, 1.5012, 0.039796]],
  large: [[1.7339, 0.93202, -0.12745, -0.010368], [2.1945, 0.64695, -0.29198, -0.042377]],
  star: [-1.61, -2.62], min: [-18.83, -18.86], max: [2.74, 0.92],
};
const TAU_N = { small: [[0.6344, 1.2378, 0.032496]], large: [[0.4797, 0.93557, -0.06999, 0.033066]], star: [-1.04], min: [-19.04], max: [Infinity] };
const CRIT_C = [
  [[-3.43035, -6.5393, -16.786, -79.433], [-2.86154, -2.8903, -4.234, -40.04], [-2.56677, -1.5384, -2.809, 0]],
  [[-3.89644, -10.9519, -33.527, 0], [-3.33613, -6.1101, -6.823, 0], [-3.04445, -4.2412, -2.72, 0]],
];
const CRIT_N = [[[-2.56574, -2.2358, -3.627, 0], [-1.94100, -0.2686, -3.365, 31.223], [-1.61682, 0.2656, -2.714, 25.364]]];

const polyval = (c, x) => c.reduce((s, ci, i) => s + ci * Math.pow(x, i), 0);
function normCdf(z) { const q = 0.5 * chi2Pvalue(z * z, 1); return z >= 0 ? 1 - q : q; }

function mackinnonp(stat, reg, N) {
  const T = reg === 'c' ? TAU_C : TAU_N; const i = N - 1;
  if (!T.min[i] && T.min[i] !== 0) return NaN;
  if (stat > T.max[i]) return 1;
  if (stat < T.min[i]) return 0;
  const coef = stat <= T.star[i] ? T.small[i] : T.large[i];
  return normCdf(polyval(coef, stat));
}
function mackinnoncrit(reg, N, nobs) {
  const t = (reg === 'c' ? CRIT_C : CRIT_N)[N - 1];
  return t.map((c) => c[0] + c[1] / nobs + c[2] / (nobs * nobs) + c[3] / (nobs * nobs * nobs));
}

// OLS simples via QR: retorna rss, b, se
function ols(y, cols) {
  const n = y.length;
  const qr = qrDecompose(cols);
  if (qr.dropped.length) throw new PanelError('Regressão ADF singular (série constante ou colinear).');
  const p = qr.Q.length;
  const qty = qr.Q.map((q) => dot(q, y));
  const { inv } = invUpperFromCols(qr.Rcols);
  const b = new Float64Array(p);
  for (let i = 0; i < p; i++) { let s = 0; for (let j = i; j < p; j++) s += inv[i][j] * qty[j]; b[i] = s; }
  let rss = 0; for (let i = 0; i < n; i++) { let f = 0; for (let k = 0; k < p; k++) f += cols[k][i] * b[k]; rss += (y[i] - f) ** 2; }
  const s2 = rss / (n - p);
  const se = Float64Array.from({ length: p }, (_, i) => { let v = 0; for (let k = i; k < p; k++) v += inv[i][k] * inv[i][k]; return Math.sqrt(v * s2); });
  return { b, se, rss, n, p };
}

function adfDesign(x, lags, reg) {
  const n = x.length;
  const dx = Float64Array.from({ length: n - 1 }, (_, i) => x[i + 1] - x[i]);
  const m = dx.length - lags;                 // observações usadas
  const y = Float64Array.from({ length: m }, (_, i) => dx[lags + i]);
  const cols = [];
  if (reg === 'c') cols.push(new Float64Array(m).fill(1));
  cols.push(Float64Array.from({ length: m }, (_, i) => x[lags + i]));       // nível defasado
  for (let l = 1; l <= lags; l++) cols.push(Float64Array.from({ length: m }, (_, i) => dx[lags + i - l]));
  return { y, cols, m };
}

function adf(x, { reg = 'c', maxlag = null } = {}) {
  const n = x.length; const ntrend = reg === 'c' ? 1 : 0;
  if (n < 12) throw new PanelError('Séries muito curtas para ADF (mínimo 12 observações).');
  let ml = Math.ceil(12 * Math.pow(n / 100, 0.25));
  ml = Math.min(Math.floor(n / 2) - ntrend - 1, ml);
  if (maxlag !== null) ml = Math.min(ml, maxlag);
  if (ml < 0) throw new PanelError('Série curta demais para o ADF.');
  // seleção por AIC na amostra comum (trim = ml)
  let best = 0, bestAic = Infinity;
  const base = adfDesign(x, ml, reg);
  for (let L = 0; L <= ml; L++) {
    const k = ntrend + 1 + L;
    const r = ols(base.y, base.cols.slice(0, k));
    const aic = base.m * Math.log(r.rss / base.m) + 2 * k;
    if (aic < bestAic - 1e-12) { bestAic = aic; best = L; }
  }
  const d = adfDesign(x, best, reg);
  const r = ols(d.y, d.cols);
  const stat = r.b[ntrend] / r.se[ntrend];
  return { stat, p: mackinnonp(stat, reg, 1), lags: best, nobs: d.m, crit: mackinnoncrit(reg, 1, d.m) };
}

function engleGranger(y0, y1) {
  const n = y0.length;
  const one = new Float64Array(n).fill(1);
  const r = ols(y0, [y1, one]);
  const resid = Float64Array.from({ length: n }, (_, i) => y0[i] - (r.b[0] * y1[i] + r.b[1] * one[i]));
  const a = adf(resid, { reg: 'n' });
  return { stat: a.stat, p: mackinnonp(a.stat, 'c', 2), lags: a.lags, crit: mackinnoncrit('c', 2, n - 1), beta: r.b[0] };
}

function corr(a, b) {
  const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  const r = sab / Math.sqrt(saa * sbb);
  const t = r * Math.sqrt((n - 2) / Math.max(1e-300, 1 - r * r));
  return { r, p: tPvalue(t, n - 2), n };
}

function analyzeMarket(dados, params = {}) {
  const ds = buildDataset(dados && dados.columns);
  const names = (params.series || []).filter(Boolean);
  if (names.length < 2) throw new PanelError('Escolha ao menos 2 séries de preço.');
  if (names.length > 30) throw new PanelError('Máximo de 30 séries.');
  const cols = names.map((nm) => { const c = ds.cols[nm]; if (!c || !c.num) throw new PanelError(`"${nm}" não é uma coluna numérica.`); return c.v; });
  // linhas completas
  const keep = []; for (let i = 0; i < ds.n; i++) if (cols.every((c) => Number.isFinite(c[i]))) keep.push(i);
  if (keep.length < 20) throw new PanelError('São necessárias ao menos 20 observações completas (em ordem cronológica).');
  const S = cols.map((c) => Float64Array.from(keep, (i) => c[i]));
  const allPos = S.every((s) => s.every((v) => v > 0));
  const useLog = params.log !== false && allPos;
  const L = useLog ? S.map((s) => s.map(Math.log)) : S;
  const D = L.map((s) => Float64Array.from({ length: s.length - 1 }, (_, i) => s[i + 1] - s[i]));
  const k = names.length;
  const mat = (fn) => names.map((_, i) => names.map((__, j) => (i === j ? { r: 1, p: 0, n: 0 } : fn(i, j))));
  const corrLevels = mat((i, j) => corr(S[i], S[j]));
  const corrDiffs = mat((i, j) => corr(D[i], D[j]));
  const adfSeries = names.map((nm, i) => { const a = adf(L[i]); const ad = adf(D[i]); return { name: nm, level: a, diff: ad }; });
  const pairs = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
    const eg = engleGranger(L[i], L[j]);
    const ratio = Float64Array.from(L[i], (v, t) => v - L[j][t]);
    let ar = null; try { ar = adf(ratio); } catch (_) { ar = null; }
    pairs.push({ a: names[i], b: names[j], corr_level: corrLevels[i][j].r, corr_diff: corrDiffs[i][j].r, corr_diff_p: corrDiffs[i][j].p, eg, ratio_adf: ar, mean_log_ratio: ratio.reduce((s, v) => s + v, 0) / ratio.length });
  }
  return { n: keep.length, series: names, log: useLog, corr_levels: corrLevels, corr_diffs: corrDiffs, adf: adfSeries, pairs,
    note: useLog ? 'Séries em logaritmo natural (variações = variações percentuais).' : 'Séries em nível (há valores ≤ 0 ou log desativado).' };
}

module.exports = { analyzeMarket, _internals: { adf, engleGranger, mackinnonp, mackinnoncrit } };
