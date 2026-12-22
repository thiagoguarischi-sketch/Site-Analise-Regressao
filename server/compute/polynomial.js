'use strict';

const { mean, sum } = require('./utils');
const { tQ, tP2, fSF } = require('./statistics');
const { matMul, matT, matInv } = require('./matrix');
const { constant, DataError, exactFit, exactStats } = require('./linear');

const binom = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r; };

function vandermonde(xs, degree) {
  return xs.map(x => Array.from({ length: degree + 1 }, (_, j) => Math.pow(x, j)));
}

// Ajuste em u = (x - m)/s, com u em [-1, 1]; os coeficientes voltam para as potências de x
// pela expansão binomial. Potências de x bruto perdem precisão (ex.: x = ano).
function computePolynomial(xs, ys, degree) {
  const n = xs.length;
  if (constant(ys)) throw new DataError('Y tem o mesmo valor em todas as linhas. Não há variação a explicar.');
  if (new Set(xs).size <= degree) throw new DataError(`O grau ${degree} exige ao menos ${degree + 1} valores diferentes de X.`);
  const lo = Math.min(...xs), up = Math.max(...xs);
  const center = (lo + up) / 2, scale = (up - lo) / 2;
  const Xmat = vandermonde(xs.map(x => (x - center) / scale), degree);
  const Xt = matT(Xmat);
  const Uinv = matInv(matMul(Xt, Xmat));
  if (!Uinv) return null;
  const betaU = matMul(Uinv, matMul(Xt, ys.map(y => [y]))).map(r => r[0]);
  const A = Array.from({ length: degree + 1 }, (_, k) => Array.from({ length: degree + 1 }, (_, j) =>
    (j < k ? 0 : binom(j, k) * Math.pow(-center, j - k) / Math.pow(scale, j))));
  const beta = A.map(r => r.reduce((t, v, j) => t + v * betaU[j], 0));
  const XtXinv = matMul(matMul(A, Uinv), matT(A));

  const yhat = Xmat.map(row => row.reduce((t, v, j) => t + v * betaU[j], 0));
  let resid = ys.map((y, i) => y - yhat[i]);
  const perfect = exactFit(resid, ys, 1e-12), exact = perfect ? exactStats(betaU, ys, n) : null;
  if (perfect) resid = exact.zero;
  const ym = mean(ys);

  const SSE = sum(resid.map(r => r ** 2));
  const SST = sum(ys.map(y => (y - ym) ** 2));
  const SSR = SST - SSE;
  const r2 = Math.max(0, Math.min(1, SSR / SST));
  const df_resid = n - degree - 1;
  const df_reg = degree;
  const r2adj = 1 - (1 - r2) * (n - 1) / Math.max(1, df_resid);
  const MSE = SSE / Math.max(1, df_resid);
  const MSR = SSR / df_reg;
  const Fstat = perfect ? null : MSR / MSE;
  const pF = perfect ? 0 : fSF(Fstat, df_reg, df_resid);
  const se = Math.sqrt(MSE);

  const se_beta = beta.map((_, j) => se * Math.sqrt(Math.max(0, XtXinv[j][j])));
  const t_beta  = beta.map((b, j) => (perfect ? null : b / se_beta[j]));
  const p_beta  = perfect ? exact.p : t_beta.map(t => tP2(t, df_resid));
  const t_crit  = tQ(0.975, df_resid);
  const ci_lo   = beta.map((b, j) => b - t_crit * se_beta[j]);
  const ci_hi   = beta.map((b, j) => b + t_crit * se_beta[j]);

  const hi = Xmat.map(row => {
    const rv = [row];
    const M  = matMul(matMul(rv, Uinv), matT(rv));
    return Math.min(M[0][0], 0.9999);
  });
  const resid_std = perfect ? exact.zero : resid.map((r, i) => r / (se * Math.sqrt(Math.max(1e-10, 1 - hi[i]))));

  return {
    n, degree, beta, se_beta, t_beta, p_beta, ci_lo, ci_hi,
    r2, r2adj, se, SSR, SSE, SST, MSR, MSE, Fstat, pF,
    yhat, resid, resid_std, hi, df_resid, df_reg, t_crit, ym, XtXinv, center, scale, betaU, Uinv, perfect,
  };
}

module.exports = { computePolynomial };
