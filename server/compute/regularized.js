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

module.exports = { rrStd, computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep, crossValidate, suggestLambda };
