'use strict';

const { mean, sum, durbinWatson } = require('./utils');
const { tQ, tP2, fSF, shapiroWilk, breuschPagan, chiCDF } = require('./statistics');
const { matInv } = require('./matrix');

// Ajuste exato: o resíduo que sobra é só arredondamento. t e F tendem a infinito e os testes
// sobre os resíduos não têm sentido; o resíduo vai a zero e a tela avisa.
const exactFit = (resid, ys, tol = 1e-13) => Math.max(...resid.map(Math.abs)) <= tol * Math.max(...ys.map(Math.abs));
function exactStats(beta, ys, n) {
  const nil = 1e-9 * Math.max(...ys.map(Math.abs)), zero = new Array(n).fill(0);
  return { perfect: true, p: beta.map(b => (Math.abs(b) <= nil * 1e-3 ? 1 : 0)), t: beta.map(() => null), zero,
    tests: { sw: { W: 1, p: 1 }, bp: { stat: 0, p: 1 }, dw: 2 } };
}

// Erro de dados que o usuário pode corrigir: a rota devolve a mensagem (HTTP 422).
class DataError extends Error {}
const constant = v => { const lo = Math.min(...v), hi = Math.max(...v); return hi - lo <= 1e-12 * Math.max(Math.abs(lo), Math.abs(hi)); };

// MQO com intercepto, resolvido com as colunas centradas e padronizadas (estável em qualquer unidade).
// Devolve coeficientes e (X'X)^-1 já na escala original; null se houver colinearidade perfeita.
function olsFit(Xs, Y) {
  const n = Y.length, k = Xs.length;
  const m = Xs.map(mean), ym = mean(Y);
  const s = Xs.map((x, j) => Math.sqrt(sum(x.map(v => (v - m[j]) ** 2))));
  if (Xs.some(constant)) return null;
  const Z = Xs.map((x, j) => x.map(v => (v - m[j]) / s[j]));
  const C = Z.map(a => Z.map(b => { let t = 0; for (let i = 0; i < n; i++) t += a[i] * b[i]; return t; }));
  // tolerância: 1 - R² de uma variável contra as demais
  const Cinv = matInv(C);
  if (!Cinv || Cinv.some((r, j) => !(r[j] > 0) || r[j] > 1e9)) return null;
  const zy = Z.map(z => { let t = 0; for (let i = 0; i < n; i++) t += z[i] * (Y[i] - ym); return t; });
  const g = Cinv.map(r => r.reduce((a, v, j) => a + v * zy[j], 0));
  // Refinamento: reestima sobre o resíduo e soma a correção (recupera casas com X quase colineares)
  for (let it = 0; it < 3; it++) {
    const e = Y.map((y, i) => (y - ym) - g.reduce((a, v, j) => a + v * Z[j][i], 0));
    const ze = Z.map(z => { let t = 0; for (let i = 0; i < n; i++) t += z[i] * e[i]; return t; });
    Cinv.forEach((r, i) => { g[i] += r.reduce((a, v, j) => a + v * ze[j], 0); });
  }
  const slopes = g.map((v, j) => v / s[j]);
  const beta = [ym - slopes.reduce((a, b, j) => a + b * m[j], 0), ...slopes];
  const yhat = Y.map((_, i) => ym + g.reduce((a, v, j) => a + v * Z[j][i], 0));
  const V = Cinv.map((r, i) => r.map((v, j) => v / (s[i] * s[j])));
  const Vm = V.map(r => r.reduce((a, v, j) => a + v * m[j], 0));
  const XtXinv = [[1 / n + Vm.reduce((a, v, j) => a + v * m[j], 0), ...Vm.map(v => -v)], ...V.map((r, i) => [-Vm[i], ...r])];
  const hi = Y.map((_, i) => { let h = 1 / n; for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) h += Z[a][i] * Cinv[a][b] * Z[b][i]; return h; });
  return { beta, yhat, XtXinv, hi, vif: Cinv.map((r, j) => r[j]) };
}

// Relação curva? Testa o termo quadrático (y ~ x + x²). parcial: parte da variação que sobrou da reta e que a curva explica.
function curvature(xs, ys, SSE) {
  const n = xs.length, m = mean(xs), s = Math.max(...xs.map(x => Math.abs(x - m)));
  if (n < 5 || new Set(xs).size < 3) return null;
  const u = xs.map(x => (x - m) / s), fit = olsFit([u, u.map(v => v * v)], ys);
  if (!fit) return null;
  const e = ys.map((y, i) => y - fit.yhat[i]), df = n - 3, rest = sum(e.map(v => v * v));
  if (exactFit(e, ys)) return { t: null, p: 0, df, partial: 1 };
  const t = fit.beta[2] / Math.sqrt(rest / df * fit.XtXinv[2][2]);
  return { t, p: tP2(t, df), df, partial: Math.max(0, 1 - rest / SSE) };
}

function compute(xs, ys) {
  const n = xs.length;
  if (constant(xs)) throw new DataError('X tem o mesmo valor em todas as linhas. Não há reta a estimar.');
  if (constant(ys)) throw new DataError('Y tem o mesmo valor em todas as linhas. Não há variação a explicar.');
  const xm = mean(xs), ym = mean(ys);
  const Sxx = sum(xs.map(x => (x - xm) ** 2));
  const Sxy = sum(xs.map((x, i) => (x - xm) * (ys[i] - ym)));
  const b1 = Sxy / Sxx, b0 = ym - b1 * xm;
  const yhat = xs.map(x => b0 + b1 * x);
  const resid = ys.map((y, i) => y - yhat[i]);
  const SSR = sum(yhat.map(yh => (yh - ym) ** 2));
  if (exactFit(resid, ys)) {
    const e = exactStats([b0, b1], ys, n);
    return { xs, ys, n, b0, b1, r: Math.sign(b1), r2: 1, r2adj: 1, se: 0, SSR, SSE: 0, SST: SSR, MSR: SSR, MSE: 0, Fstat: null, pF: 0,
      se_b1: 0, se_b0: 0, t_b1: null, t_b0: null, p_b1: e.p[1], p_b0: e.p[0], t95: tQ(0.975, n - 2), yhat, resid: e.zero,
      resid_std: e.zero, hi: xs.map(x => 1 / n + (x - xm) ** 2 / Sxx), cooks_d: e.zero, Sxx, xm, ym, ...e.tests, perfect: true };
  }
  const SSE = sum(resid.map(r => r ** 2));
  const SST = SSR + SSE;
  const r2 = SSR / SST;
  const r2adj = 1 - (1 - r2) * (n - 1) / (n - 2);
  const r = Math.sign(b1) * Math.sqrt(r2);
  const se = Math.sqrt(SSE / (n - 2));
  const MSR = SSR, MSE = SSE / (n - 2);
  const Fstat = MSR / MSE;
  const pF = fSF(Fstat, 1, n - 2);

  const se_b1 = se / Math.sqrt(Sxx);
  const se_b0 = se * Math.sqrt(sum(xs.map(x => x ** 2)) / (n * Sxx));
  const t_b1 = b1 / se_b1, t_b0 = b0 / se_b0;
  const p_b1 = tP2(t_b1, n - 2);
  const p_b0 = tP2(t_b0, n - 2);
  const t95 = tQ(0.975, n - 2);

  const hi = xs.map(x => 1 / n + (x - xm) ** 2 / Sxx);
  // alavancagem 1: a reta passa pelo ponto, resíduo zero
  const lev1 = hi.map(h => 1 - h < 1e-9);
  const resid_std = resid.map((r, i) => (lev1[i] ? 0 : r / (se * Math.sqrt(1 - hi[i]))));
  const cooks_d = resid.map((r, i) => (lev1[i] ? 0 : (r ** 2 * hi[i]) / (2 * MSE * (1 - hi[i]) ** 2)));

  const sw = shapiroWilk(resid);
  const bp = breuschPagan(xs, resid);
  const curve = curvature(xs, ys, SSE);
  const dw = durbinWatson(resid);

  return {
    xs, ys, n, b0, b1, r, r2, r2adj, se, SSR, SSE, SST,
    MSR, MSE, Fstat, pF, se_b1, se_b0, t_b1, t_b0, p_b1, p_b0,
    t95, yhat, resid, resid_std, hi, cooks_d, Sxx, xm, ym, sw, bp, dw, curve,
  };
}

// Breusch-Pagan para k preditores: regride e² em [1, X1...Xk], LM ~ χ²(k)
function breuschPaganMultiple(Xs, resids) {
  const k = Xs.length;
  const e2 = resids.map(r => r ** 2);
  const e2m = mean(e2);
  const fit = olsFit(Xs, e2);
  if (!fit) return { stat: 0, p: 1 };
  const fitted = fit.yhat;
  const SSR = sum(fitted.map(f => (f - e2m) ** 2));
  const SST = sum(e2.map(v => (v - e2m) ** 2));
  const R2 = SST > 0 ? SSR / SST : 0;
  const LM = resids.length * R2;
  return { stat: LM, p: 1 - chiCDF(LM, k) };
}

function computeMultiple(Xs, Y) {
  const n = Y.length;
  const k = Xs.length;
  if (constant(Y)) throw new DataError('Y tem o mesmo valor em todas as linhas. Não há variação a explicar.');
  if (n < k + 2) throw new DataError(`São ${n} linhas para ${k} variáveis. O mínimo é ${k + 2}.`);
  const fit = olsFit(Xs, Y);
  if (!fit) return null;
  const { beta, yhat, XtXinv, vif } = fit;
  const resid = Y.map((y, i) => y - yhat[i]);
  const ym = mean(Y);
  if (exactFit(resid, Y)) {
    const e = exactStats(beta, Y, n), SST = sum(Y.map(y => (y - ym) ** 2)), z = beta.map(() => 0);
    return { n, k, beta, se_beta: z, t_beta: e.t, p_beta: e.p, ci_lo: beta, ci_hi: beta, r2: 1, r2adj: 1, se: 0, SSR: SST, SSE: 0, SST,
      MSR: SST / k, MSE: 0, Fstat: null, pF: 0, yhat, resid: e.zero, resid_std: e.zero, hi: fit.hi.map(h => Math.min(h, 0.9999)), cooks_d: e.zero,
      vif, df_resid: n - k - 1, t_crit: tQ(0.975, n - k - 1), ym, XtXinv, ...e.tests, perfect: true };
  }

  const SSE = sum(resid.map(r => r ** 2));
  const SST = sum(Y.map(y => (y - ym) ** 2));
  const SSR = SST - SSE;
  const r2 = SSR / SST;
  const r2adj = 1 - (1 - r2) * (n - 1) / (n - k - 1);
  const MSE = SSE / (n - k - 1);
  const MSR = SSR / k;
  const Fstat = MSR / MSE;
  const pF = fSF(Fstat, k, n - k - 1);
  const se = Math.sqrt(MSE);

  const se_beta = beta.map((_, j) => se * Math.sqrt(XtXinv[j][j]));
  const t_beta = beta.map((b, j) => b / se_beta[j]);
  const df_resid = n - k - 1;
  const p_beta = t_beta.map(t => tP2(t, df_resid));
  const t_crit = tQ(0.975, df_resid);
  const ci_lo = beta.map((b, j) => b - t_crit * se_beta[j]);
  const ci_hi = beta.map((b, j) => b + t_crit * se_beta[j]);

  const hi = fit.hi.map(h => Math.min(h, 0.9999));
  const resid_std = resid.map((r, i) => r / (se * Math.sqrt(Math.max(1e-10, 1 - hi[i]))));

  const cooks_d = resid.map((r, i) => {
    const denom = (k + 1) * MSE * (1 - hi[i]) ** 2;
    return denom > 0 ? (r ** 2 * hi[i]) / denom : 0;
  });

  const sw = shapiroWilk(resid);
  const bp = breuschPaganMultiple(Xs, resid);
  const dw = durbinWatson(resid);

  return {
    n, k, beta, se_beta, t_beta, p_beta, ci_lo, ci_hi,
    r2, r2adj, se, SSR, SSE, SST, MSR, MSE, Fstat, pF,
    yhat, resid, resid_std, hi, cooks_d, vif, df_resid, t_crit, ym,
    XtXinv, sw, bp, dw,
  };
}

module.exports = { compute, computeMultiple, olsFit, constant, DataError, exactFit, exactStats };
