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
  const b1N = sxy / (sxx + lambda);

  const b1 = b1N * ys_std / xs_std;
  const b0 = ym - b1 * xm;

  const yhat = xs.map(x => b0 + b1 * x);
  const resid = ys.map((y, i) => y - yhat[i]);
  const sse = resid.reduce((s, r) => s + r ** 2, 0);
  const sst = ys.reduce((s, y) => s + (y - ym) ** 2, 0);
  const r2 = Math.max(0, 1 - sse / sst);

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
  const r2 = Math.max(0, 1 - sse / (ys.reduce((s, y) => s + (y - ym2) ** 2, 0)));

  return { b0: b0_orig, b1: b1_orig, yhat, resid, r2, sse, lambda, method: 'Lasso' };
}

function computeOLS_rr(xs, ys) {
  const n = xs.length;
  const xm = xs.reduce((s, v) => s + v, 0) / n;
  const ym = ys.reduce((s, v) => s + v, 0) / n;
  const Sxx = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
  const Sxy = xs.reduce((s, x, i) => s + (x - xm) * (ys[i] - ym), 0);
  const b1 = Sxy / Sxx, b0 = ym - b1 * xm;
  const yhat = xs.map(x => b0 + b1 * x);
  const sse = ys.reduce((s, y, i) => s + (y - yhat[i]) ** 2, 0);
  const sst = ys.reduce((s, y) => s + (y - ym) ** 2, 0);
  return { b0, b1, yhat, r2: 1 - sse / sst, method: 'OLS (baseline)' };
}

function rrLambdaSweep(xs, ys, type) {
  const lambdas = [0.001, 0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 20, 50, 100];
  return lambdas.map(lam => {
    const res = type === 'lasso'
      ? computeLasso(xs, ys, lam)
      : computeRidge(xs, ys, lam);
    return { lambda: lam, b1: res.b1, r2: res.r2 };
  });
}

module.exports = { rrStd, computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep };
