'use strict';

const { mean, sum } = require('./utils');
const { sigmoid } = require('./statistics');
const { matInv, matLogDet } = require('./matrix');
const { chi2Pvalue } = require('./panel')._internals; // alta precisão, sem limite de magnitude

function confMatrix(Y, predY) {
  let tp = 0, tn = 0, fp = 0, fn = 0;
  Y.forEach((y, i) => {
    if (y === 1 && predY[i] === 1) tp++;
    else if (y === 0 && predY[i] === 0) tn++;
    else if (y === 0 && predY[i] === 1) fp++;
    else fn++;
  });
  const acc = (tp + tn) / (tp + tn + fp + fn);
  const prec = tp / (tp + fp) || 0;
  const rec = tp / (tp + fn) || 0;
  const f1 = prec + rec > 0 ? 2 * prec * rec / (prec + rec) : 0;
  const spec = tn / (tn + fp) || 0;
  return { tp, tn, fp, fn, acc, prec, rec, f1, spec };
}

// AUC por postos (Mann-Whitney); empates valem 1/2.
function computeAUC(Y, probs) {
  const nPos = sum(Y), nNeg = Y.length - nPos;
  if (!nPos || !nNeg) return 0.5;
  const ord = probs.map((p, i) => i).sort((a, b) => probs[a] - probs[b]);
  let rankPos = 0;
  for (let i = 0; i < ord.length;) {
    let j = i, pos = 0;
    while (j < ord.length && probs[ord[j]] === probs[ord[i]]) { pos += Y[ord[j]]; j++; }
    rankPos += pos * (i + 1 + j) / 2; // posto médio do grupo empatado
    i = j;
  }
  return (rankPos - nPos * (nPos + 1) / 2) / (nPos * nNeg);
}

// Newton-Raphson (IRLS) com passo reduzido. firth=true usa a verossimilhança penalizada de
// Firth (1993), que tem solução finita mesmo quando os dados separam as classes.
function fitNewton(X, Y, firth) {
  const n = Y.length, p = X[0].length;
  const evalAt = beta => {
    const P = new Float64Array(n), eta = new Float64Array(n);
    const info = Array.from({ length: p }, () => new Array(p).fill(0));
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const x = X[i];
      let z = 0;
      for (let j = 0; j < p; j++) z += x[j] * beta[j];
      eta[i] = z; P[i] = sigmoid(z);
      ll -= z > 0 ? (1 - Y[i]) * z + Math.log1p(Math.exp(-z)) : -Y[i] * z + Math.log1p(Math.exp(z));
      const w = P[i] * (1 - P[i]);
      for (let a = 0; a < p; a++) { const xa = w * x[a]; for (let b = 0; b <= a; b++) info[a][b] += xa * x[b]; }
    }
    for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) info[b][a] = info[a][b];
    let obj = ll;
    if (firth) { const ld = matLogDet(info); obj = Number.isFinite(ld) ? ll + 0.5 * ld : -Infinity; }
    return { P, info, ll, obj };
  };

  let beta = new Array(p).fill(0), cur = evalAt(beta);
  // Firth converge linearmente: mais iterações, com teto de custo para bases grandes.
  const maxIter = firth ? Math.min(1000, Math.max(60, Math.round(2e9 / (n * p * p)))) : 40;
  const tol = firth ? 1e-7 : 1e-9;
  for (let iter = 1; iter <= maxIter; iter++) {
    const cov = matInv(cur.info);
    if (!cov) return { beta, cov: null, converged: false, iterations: iter, singular: true };
    const g = new Array(p).fill(0);
    for (let i = 0; i < n; i++) {
      const x = X[i], pi = cur.P[i];
      let r = Y[i] - pi;
      if (firth) {
        let h = 0;
        for (let a = 0; a < p; a++) { let s = 0; for (let b = 0; b < p; b++) s += cov[a][b] * x[b]; h += x[a] * s; }
        r += h * pi * (1 - pi) * (0.5 - pi);
      }
      for (let j = 0; j < p; j++) g[j] += r * x[j];
    }
    let step = cov.map(row => row.reduce((s, v, j) => s + v * g[j], 0));
    const big = Math.max(...step.map(Math.abs));
    if (big > 5) step = step.map(v => v * 5 / big);
    let next = beta.map((b, j) => b + step[j]), ev = evalAt(next);
    for (let h = 0; h < 30 && !(ev.obj >= cur.obj - 1e-10 * (1 + Math.abs(cur.obj))); h++) {
      step = step.map(v => v / 2);
      next = beta.map((b, j) => b + step[j]); ev = evalAt(next);
    }
    beta = next; cur = ev;
    if (Math.max(...step.map(Math.abs)) < tol) {
      return { beta, cov: matInv(cur.info), converged: true, iterations: iter, singular: false };
    }
  }
  return { beta, cov: matInv(cur.info), converged: false, iterations: maxIter, singular: false };
}

function computeLogistic(Xs, Y) {
  const n = Y.length;
  const k = Xs.length;
  const Xmat = Y.map((_, i) => [1, ...Xs.map(x => x[i])]);
  const p = k + 1;

  // Estima na escala padronizada (estável) e devolve na escala original.
  const means = Xs.map(xi => mean(xi));
  const stds  = Xs.map(xi => { const m = mean(xi); return Math.sqrt(sum(xi.map(v => (v - m) ** 2)) / (xi.length - 1)) || 1; });
  const Xstd  = Y.map((_, i) => [1, ...Xs.map((xi, j) => (xi[i] - means[j]) / stds[j])]);

  // Colinearidade: (X'X/n) sem inversa ou com VIF explosivo
  const gram = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => {
    let s = 0; for (let i = 0; i < n; i++) s += Xstd[i][a] * Xstd[i][b]; return s / n;
  }));
  const gramInv = matInv(gram);
  const vif = gramInv ? Xs.map((_, j) => gramInv[j + 1][j + 1] * gram[j + 1][j + 1]) : new Array(k).fill(null);
  const collinear = !gramInv || vif.some(v => v > 1e8);

  // Sem colinearidade, não convergir significa separação (o estimador usual tende a infinito).
  let method = 'mle', separation = false, fitRes = fitNewton(Xstd, Y, false);
  if (!collinear && !fitRes.converged) {
    separation = true;
    method = 'firth';
    fitRes = fitNewton(Xstd, Y, true);
  }
  const beta = fitRes.beta;
  const converged = fitRes.converged && !collinear;

  const betaOrig = new Array(p).fill(0);
  betaOrig[0] = beta[0];
  for (let j = 1; j < p; j++) {
    betaOrig[j] = beta[j] / stds[j - 1];
    betaOrig[0] -= beta[j] * means[j - 1] / stds[j - 1];
  }

  const probs = Xmat.map(row => sigmoid(row.reduce((s, v, j) => s + v * betaOrig[j], 0)));
  const predY = probs.map(p => p >= 0.5 ? 1 : 0);

  const devResid = Y.map((y, i) => {
    const pp = probs[i];
    const sign = y === 1 ? 1 : -1;
    const d = y === 1 ? -2 * Math.log(pp + 1e-15) : -2 * Math.log(1 - pp + 1e-15);
    return sign * Math.sqrt(Math.max(0, d));
  });

  const llFull = -sum(Y.map((y, i) => y * Math.log(probs[i] + 1e-15) + (1 - y) * Math.log(1 - probs[i] + 1e-15)));
  const pNull = mean(Y);
  const llNull = -n * (pNull * Math.log(pNull + 1e-15) + (1 - pNull) * Math.log(1 - pNull + 1e-15));
  const deviance = 2 * llFull;
  const nullDeviance = 2 * llNull;
  const mcFaddenR2 = 1 - llFull / llNull;
  const chiStat = 2 * (llNull - llFull);
  const pChi = chi2Pvalue(chiStat, k);

  const cov = collinear ? null : fitRes.cov;
  let seBeta = new Array(p).fill(NaN), V = null;
  if (cov) {
    const a = [1, ...means.map((m, j) => -m / stds[j])]; // intercepto na escala original
    let v0 = 0;
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) v0 += a[i] * cov[i][j] * a[j];
    // Covariância na escala original, para a margem de erro da previsão: V = A·cov·Aᵀ
    const A = a.map((_, i) => a.map((__, j) => (i === 0 ? a[j] : i === j ? 1 / stds[j - 1] : 0)));
    V = A.map(r => A.map(q => r.reduce((s, x, i) => s + (x ? x * q.reduce((t, y, j) => t + cov[i][j] * y, 0) : 0), 0)));
    seBeta = betaOrig.map((_, j) => Math.sqrt(Math.max(0, j === 0 ? v0 : cov[j][j] / stds[j - 1] ** 2)));
  }
  const zStat = betaOrig.map((b, j) => b / seBeta[j]);
  const pZ = zStat.map(z => (z === 0 ? 1 : chi2Pvalue(z * z, 1)));
  const z95 = 1.959964;
  const ciLo = betaOrig.map((b, j) => b - z95 * seBeta[j]);
  const ciHi = betaOrig.map((b, j) => b + z95 * seBeta[j]);
  const or = betaOrig.map(b => Math.exp(b));
  const orLo = ciLo.map(b => Math.exp(b));
  const orHi = ciHi.map(b => Math.exp(b));

  const cm = confMatrix(Y, predY);
  const auc = computeAUC(Y, probs);

  const aic = 2 * p + 2 * llFull;
  const bic = Math.log(n) * p + 2 * llFull;

  return {
    n, k, beta: betaOrig, V, seBeta, zStat, pZ, ciLo, ciHi,
    or, orLo, orHi, probs, predY, devResid,
    llFull, llNull, deviance, nullDeviance,
    mcFaddenR2, chiStat, pChi, aic, bic,
    cm, auc, vif,
    method, converged, separation, collinear, iterations: fitRes.iterations,
  };
}

module.exports = { computeLogistic, confMatrix, computeAUC };
