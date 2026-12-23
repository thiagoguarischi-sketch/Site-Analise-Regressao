'use strict';
/**
 * Comparador: vários modelos sobre as mesmas linhas, medidos pelo erro em linhas que não entraram no ajuste.
 * Validação cruzada em blocos (linha i vai para o bloco i mod K), com o λ do Ridge e do Lasso escolhido só dentro
 * do bloco de treino. Entre os modelos a até 1 erro-padrão do melhor (diferença pareada), indica o mais simples.
 */
const { mean, sum } = require('./utils');
const { olsFit, constant, DataError, exactFit } = require('./linear');
const { computeQuantileCoefs } = require('./quantile');
const { standardize, ridgeStd, lassoStd, toRaw, predict, multiGrids, multiCV, lowest } = require('./regularized');

// Modelo linear nas colunas geradas por cols(X do treino): potências centradas e padronizadas pela escala do treino
function powers(j, degree) {
  return Xs => {
    const lo = Math.min(...Xs[j]), hi = Math.max(...Xs[j]), c = (lo + hi) / 2, s = (hi - lo) / 2 || 1;
    return X => Array.from({ length: degree }, (_, d) => X[j].map(v => ((v - c) / s) ** (d + 1)));
  };
}
const byOLS = make => (Xs, Y) => {
  const cols = make(Xs), D = cols(Xs), f = Y.length >= D.length + 2 ? olsFit(D, Y) : null;
  return f && { beta: f.beta, yhat: f.yhat, predict: X => { const C = cols(X); return X[0].map((_, i) => f.beta[0] + C.reduce((t, c, j) => t + f.beta[j + 1] * c[i], 0)); } };
};
function penalized(kind) {
  return (Xs, Y) => {
    const live = Xs.map((x, j) => j).filter(j => !constant(Xs[j])), X = live.map(j => Xs[j]);
    if (!X.length) return null;
    const Z = standardize(X, Y), grids = multiGrids(Z), cv = multiCV10(X, Y, grids, kind), best = lowest(grids[kind], cv) || { lambda: grids[kind][0] };
    const b = kind === 'ridge' ? ridgeStd(Z, best.lambda) : lassoStd(Z, best.lambda), f = toRaw(Z, b);
    return { lambda: best.lambda, nonzero: b.filter(v => v !== 0).length, predict: A => { const P = live.map(j => A[j]); return A[0].map((_, i) => predict(f, P, i)); } };
  };
}
const multiCV10 = (X, Y, grids, kind) => multiCV(X, Y, { ridge: [], lasso: [], [kind]: grids[kind] })[kind];

function compareModels(Xs, Y) {
  const n = Y.length, k = Xs.length, bad = Xs.findIndex(constant);
  if (bad >= 0) throw new DataError(`X${bad + 1} tem o mesmo valor em todas as linhas. Tire essa variável.`);
  if (constant(Y)) throw new DataError('Y tem o mesmo valor em todas as linhas. Não há variação a explicar.');
  if (n < 10 || n < k + 5) throw new DataError(`São ${n} linhas. Para comparar com ${k} variável(is), o mínimo é ${Math.max(10, k + 5)}.`);
  const K = n < 30 ? n : 10, ym = mean(Y);
  const all = [{ id: 'mean', p: 1, fit: (X, y) => { const m = mean(y); return { yhat: y.map(() => m), predict: A => A[0].map(() => m) }; } }];
  Xs.forEach((x, j) => {
    const u = new Set(x).size;
    for (const d of k === 1 ? [1, 2, 3, 4] : [1, 2]) if (u > d) all.push({ id: d === 1 ? 'linear' : 'poly', x: j, degree: d, p: d + 1, fit: byOLS(powers(j, d)) });
  });
  if (k === 1) all.push({ id: 'median', x: 0, p: 2, fit: (X, y) => { const f = computeQuantileCoefs(X[0], y, 0.5); return { predict: A => A[0].map(v => f.b0 + f.b1 * v) }; } });
  else {
    all.push({ id: 'multiple', p: k + 1, fit: byOLS(() => X => X) });
    all.push({ id: 'ridge', p: k + 1, fit: penalized('ridge') }, { id: 'lasso', p: k + 1, fit: penalized('lasso') });
  }
  const out = [];
  for (const m of all) {
    const full = m.fit(Xs, Y);
    if (!full) { out.push({ ...m, fit: undefined, failed: true }); continue; }
    const err = new Float64Array(n); let ok = true;
    for (let f = 0; f < K && ok; f++) {
      const tr = v => v.filter((_, i) => i % K !== f), te = v => v.filter((_, i) => i % K === f), y = tr(Y);
      const g = m.fit(Xs.map(tr), y);
      if (!g) { ok = false; break; }
      const p = g.predict(Xs.map(te)); for (let i = f, q = 0; i < n; i += K, q++) err[i] = Y[i] - p[q];
    }
    if (!ok) { out.push({ ...m, fit: undefined, failed: true }); continue; }
    const row = { ...m, fit: undefined, err, rmse: Math.sqrt(sum([...err].map(e => e * e)) / n), mae: sum([...err].map(Math.abs)) / n };
    if (full.lambda != null) Object.assign(row, { lambda: full.lambda, nonzero: full.nonzero, p: m.id === 'lasso' ? full.nonzero + 1 : m.p });
    if (full.yhat) { // medidas dentro da amostra, só para mínimos quadrados
      const e = Y.map((y, i) => y - full.yhat[i]), sse = sum(e.map(v => v * v)), sst = sum(Y.map(y => (y - ym) ** 2));
      row.r2 = 1 - sse / sst; row.r2adj = 1 - (sse / (n - m.p)) / (sst / (n - 1));
      if (!exactFit(e, Y)) { const ll = -n / 2 * (Math.log(2 * Math.PI * sse / n) + 1); row.aic = -2 * ll + 2 * (m.p + 1); row.bic = -2 * ll + Math.log(n) * (m.p + 1); } // conta a variância, como o R
    }
    out.push(row);
  }
  const done = out.filter(m => !m.failed).sort((a, b) => a.rmse - b.rmse || a.p - b.p), best = done[0], floor = 1e-12 * Math.max(...Y.map(Math.abs));
  for (const m of done) {
    const d = [...m.err].map((e, i) => e * e - best.err[i] ** 2), md = mean(d), sd = Math.sqrt(sum(d.map(v => (v - md) ** 2)) / (n - 1));
    m.tie = m === best || md <= sd / Math.sqrt(n) || m.rmse <= floor;
  }
  // mais simples = menos coeficientes; no empate, o de menor erro
  const pick = done.filter(m => m.tie).sort((a, b) => a.p - b.p || a.rmse - b.rmse)[0];
  const base = done.find(m => m.id === 'mean').rmse;
  return { n, k, folds: K, models: [...done.map(m => ({ ...m, err: undefined, gain: 1 - m.rmse / base, best: m === best, pick: m === pick })), ...out.filter(m => m.failed)] };
}

module.exports = { compareModels };
