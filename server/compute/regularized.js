'use strict';

function rrStd(arr) {
  const m = arr.reduce((s, v) => s + v, 0) / arr.length;
  const s = Math.sqrt(arr.reduce((ss, v) => ss + (v - m) ** 2, 0) / arr.length) || 1;
  return { norm: arr.map(v => (v - m) / s), mean: m, std: s };
}

function computeRidge(xs, ys, lambda) {
  const { norm: xN, mean: xm, std: xs_std } = rrStd(xs);
  const { norm: yN, mean: ym, std: ys_std } = rrStd(ys);

  const sxy = xN.reduce((s, x, i) => s + x * yN[i], 0);
  const sxx = xN.reduce((s, x) => s + x * x, 0);
  const b1N = sxx + lambda > 0 ? sxy / (sxx + lambda) : 0;

  const b1 = b1N * ys_std / xs_std;
  const b0 = ym - b1 * xm;

  const yhat = xs.map(x => b0 + b1 * x);
  const resid = ys.map((y, i) => y - yhat[i]);
  const sse = resid.reduce((s, r) => s + r ** 2, 0);
  const sst = ys.reduce((s, y) => s + (y - ym) ** 2, 0);
  const r2 = sst > 0 ? Math.max(0, 1 - sse / sst) : 0;

  return { b0, b1, yhat, resid, r2, sse, lambda, method: 'Ridge' };
}

// Minimiza (1/n)·SQR + λ|β| em variáveis padronizadas. Com um preditor a solução é o limiar suave.
function computeLasso(xs, ys, lambda) {
  const n = xs.length;
  const { norm: xN, mean: xm, std: xs_std } = rrStd(xs);
  const { norm: yN, mean: ym, std: ys_std } = rrStd(ys);

  const raw = xN.reduce((t, x, i) => t + x * yN[i], 0) / (xN.reduce((t, x) => t + x * x, 0) || 1);
  const b1 = Math.sign(raw) * Math.max(0, Math.abs(raw) - lambda / 2);

  const b1_orig = b1 * ys_std / xs_std;
  const b0_orig = ym - b1_orig * xm;

  const yhat = xs.map(x => b0_orig + b1_orig * x);
  const resid = ys.map((y, i) => y - yhat[i]);
  const sse = resid.reduce((s, r) => s + r ** 2, 0);
  const ym2 = ys.reduce((s, v) => s + v, 0) / n;
  const sst = ys.reduce((s, y) => s + (y - ym2) ** 2, 0), r2 = sst > 0 ? Math.max(0, 1 - sse / sst) : 0;

  return { b0: b0_orig, b1: b1_orig, yhat, resid, r2, sse, lambda, method: 'Lasso' };
}

function computeOLS_rr(xs, ys) {
  const n = xs.length;
  const xm = xs.reduce((s, v) => s + v, 0) / n;
  const ym = ys.reduce((s, v) => s + v, 0) / n;
  const Sxx = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
  const Sxy = xs.reduce((s, x, i) => s + (x - xm) * (ys[i] - ym), 0);
  const b1 = Sxx > 0 ? Sxy / Sxx : 0, b0 = ym - b1 * xm;
  const yhat = xs.map(x => b0 + b1 * x);
  const sse = ys.reduce((s, y, i) => s + (y - yhat[i]) ** 2, 0);
  const sst = ys.reduce((s, y) => s + (y - ym) ** 2, 0);
  return { b0, b1, yhat, r2: 1 - sse / sst, method: 'OLS (baseline)' };
}

// Erro fora da amostra por validação cruzada: uma linha por vez (até 200) ou 10 blocos.
// Dentro da amostra o MQO tem sempre o maior R², então R² não serve para escolher o modelo.
function crossValidate(xs, ys, lambda) {
  const n = xs.length, K = n <= 200 ? n : 10, sse = { ols: 0, ridge: 0, lasso: 0 };
  const fit = { ols: computeOLS_rr, ridge: (x, y) => computeRidge(x, y, lambda), lasso: (x, y) => computeLasso(x, y, lambda) };
  for (let f = 0; f < K; f++) {
    const x = xs.filter((_, i) => i % K !== f), y = ys.filter((_, i) => i % K !== f);
    for (const m in fit) {
      const { b0, b1 } = fit[m](x, y);
      for (let i = f; i < n; i += K) sse[m] += (ys[i] - b0 - b1 * xs[i]) ** 2;
    }
  }
  return Object.fromEntries(Object.keys(sse).map(m => [m, Math.sqrt(sse[m] / n)]));
}

const GRID = [0.001, 0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 20, 50, 100];

// λ da grade com menor erro fora da amostra; null quando nenhum reduz o erro do MQO em 1% ou mais
function suggestLambda(xs, ys) {
  const all = GRID.map(lambda => ({ lambda, ...crossValidate(xs, ys, lambda) }));
  const pick = m => { const b = all.reduce((a, r) => (r[m] < a[m] ? r : a)); return b[m] < b.ols * 0.99 ? { lambda: b.lambda, rmse: b[m] } : null; };
  return { ridge: pick('ridge'), lasso: pick('lasso') };
}

function rrLambdaSweep(xs, ys, type) {
  return GRID.map(lam => {
    const res = type === 'lasso'
      ? computeLasso(xs, ys, lam)
      : computeRidge(xs, ys, lam);
    return { lambda: lam, b1: res.b1, r2: res.r2 };
  });
}

// ── Vários X ──
// Mesma convenção do caso com um X: tudo padronizado; Ridge: SQR + λ·Σβ²; Lasso: SQR/n + λ·Σ|β|.
const { olsFit, constant, DataError } = require('./linear');
const { matInv } = require('./matrix');

function standardize(Xs, Y) {
  const x = Xs.map(rrStd), y = rrStd(Y), n = Y.length;
  const dot = (a, b) => { let t = 0; for (let i = 0; i < n; i++) t += a[i] * b[i]; return t / n; };
  const G = x.map(() => new Array(x.length));
  for (let a = 0; a < x.length; a++) for (let b = 0; b <= a; b++) G[a][b] = G[b][a] = dot(x[a].norm, x[b].norm);
  return { x, y, n, G, g: x.map(c => dot(c.norm, y.norm)) };
}
function ridgeStd(Z, lambda) {
  const inv = matInv(Z.G.map((r, i) => r.map((v, j) => v + (i === j ? lambda / Z.n : 0))));
  return inv && inv.map(r => r.reduce((t, v, j) => t + v * Z.g[j], 0));
}
// Descida por coordenadas; parte de b (o λ anterior do caminho) e para quando nada mais muda
function lassoStd(Z, lambda, b = Z.g.map(() => 0), tol = 1e-11, max = 20000) {
  const { G, g } = Z, k = g.length, beta = b.slice(), c = G.map(r => r.reduce((t, v, j) => t + v * beta[j], 0));
  for (let it = 0; it < max; it++) {
    let moved = 0;
    for (let j = 0; j < k; j++) {
      if (!(G[j][j] > 0)) continue;
      const r = g[j] - c[j] + G[j][j] * beta[j], v = Math.sign(r) * Math.max(0, Math.abs(r) - lambda / 2) / G[j][j], d = v - beta[j];
      if (!d) continue;
      beta[j] = v; for (let i = 0; i < k; i++) c[i] += G[i][j] * d;
      moved = Math.max(moved, Math.abs(d));
    }
    if (moved < tol) break;
  }
  return beta;
}
const toRaw = (Z, b) => { const betas = b.map((v, j) => v * Z.y.std / Z.x[j].std); return { betas, b0: Z.y.mean - betas.reduce((t, v, j) => t + v * Z.x[j].mean, 0) }; };
const predict = (f, Xs, i) => f.betas.reduce((t, b, j) => t + b * Xs[j][i], f.b0);
const nice = v => Number(v.toPrecision(2));
function multiGrids(Z) {
  const top = 2 * Math.max(...Z.g.map(Math.abs)) || 1, uniq = a => [...new Set(a.map(nice))];
  return { ridge: uniq(Array.from({ length: 25 }, (_, i) => Z.n * 10 ** (-4 + i * 0.25))), lasso: uniq(Array.from({ length: 25 }, (_, i) => top * 10 ** (-3 + i * 0.125))) };
}
// RMSE fora da amostra de cada λ e do MQO, com a padronização refeita em cada bloco. Até 50 linhas: uma por vez; acima, 10 blocos
function multiCV(Xs, Y, lams) {
  const n = Y.length, K = n <= 50 ? n : 10, out = { ols: 0, ridge: lams.ridge.map(() => 0), lasso: lams.lasso.map(() => 0) };
  const order = lams.lasso.map((l, i) => i).sort((a, b) => lams.lasso[b] - lams.lasso[a]);
  for (let f = 0; f < K; f++) {
    const tr = v => v.filter((_, i) => i % K !== f), X = Xs.map(tr), y = tr(Y), Z = standardize(X, y), test = m => { let t = 0; for (let i = f; i < n; i += K) t += (Y[i] - predict(m, Xs, i)) ** 2; return t; };
    const o = out.ols === null || y.length < X.length + 2 ? null : olsFit(X, y);
    out.ols = o ? out.ols + test({ b0: o.beta[0], betas: o.beta.slice(1) }) : null;
    lams.ridge.forEach((l, i) => { const b = ridgeStd(Z, l); out.ridge[i] += b ? test(toRaw(Z, b)) : Infinity; });
    let b; for (const i of order) { b = lassoStd(Z, lams.lasso[i], b, 1e-8, 3000); out.lasso[i] += test(toRaw(Z, b)); }
  }
  const r = v => (v === null || !Number.isFinite(v) ? null : Math.sqrt(v / n));
  return { ols: r(out.ols), ridge: out.ridge.map(r), lasso: out.lasso.map(r), folds: K };
}
const lowest = (lams, err) => lams.reduce((b, lambda, i) => (err[i] !== null && (!b || err[i] < b.rmse) ? { lambda, rmse: err[i] } : b), null);

function computeRegularizedMulti(Xs, Y, lambda) {
  const n = Y.length, bad = Xs.findIndex(constant);
  if (bad >= 0) throw new DataError(`X${bad + 1} tem o mesmo valor em todas as linhas. Tire essa variável.`);
  if (constant(Y)) throw new DataError('Y tem o mesmo valor em todas as linhas. Não há variação a explicar.');
  const Z = standardize(Xs, Y), grids = multiGrids(Z), fit = n >= Xs.length + 2 ? olsFit(Xs, Y) : null;
  const pack = (method, b) => {
    const f = toRaw(Z, b), yhat = Y.map((_, i) => predict(f, Xs, i)), resid = Y.map((y, i) => y - yhat[i]), sse = resid.reduce((t, e) => t + e * e, 0);
    return { method, ...f, std: b, yhat, resid, sse, r2: 1 - sse / (n * Z.y.std ** 2), nonzero: b.filter(v => v !== 0).length };
  };
  const rb = ridgeStd(Z, lambda);
  if (!rb) throw new DataError('Com λ = 0 e variáveis repetidas não há solução única. Use λ maior que zero.');
  const ridge = pack('Ridge', rb), lasso = pack('Lasso', lassoStd(Z, lambda));
  let ols = null;
  if (fit) { ols = pack('OLS (baseline)', fit.beta.slice(1).map((v, j) => v * Z.x[j].std / Z.y.std)); ols.b0 = fit.beta[0]; ols.betas = fit.beta.slice(1); ols.vif = fit.vif; }
  const at = multiCV(Xs, Y, { ridge: [lambda, ...grids.ridge], lasso: [lambda, ...grids.lasso] });
  const pick = m => { const b = lowest(grids[m], at[m].slice(1)); return b && (at.ols === null || b.rmse < at.ols * 0.99) ? b : null; };
  const path = (m, f) => grids[m].map((l, i) => ({ lambda: l, std: f(l), rmse: at[m][i + 1] }));
  let warm; const lp = grids.lasso.slice().reverse().map(l => (warm = lassoStd(Z, l, warm))).reverse();
  return { ridge, lasso, ols, cv: { ols: at.ols, ridge: at.ridge[0], lasso: at.lasso[0], folds: at.folds }, best: { ridge: pick('ridge'), lasso: pick('lasso') },
    sweepRidge: path('ridge', l => ridgeStd(Z, l)), sweepLasso: grids.lasso.map((l, i) => ({ lambda: l, std: lp[i], rmse: at.lasso[i + 1] })) };
}

module.exports = { computeRegularizedMulti, standardize, ridgeStd, lassoStd, toRaw, predict, multiGrids, multiCV, lowest, rrStd, computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep, crossValidate, suggestLambda };
