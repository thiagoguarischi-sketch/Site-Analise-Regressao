'use strict';

const { sum, pinball } = require('./utils');
const { constant, DataError } = require('./linear');

// Quantil ponderado: menor valor cujo peso acumulado alcança a meta.
function weightedQuantile(items, target) {
  items.sort((a, b) => a.v - b.v);
  let acc = 0;
  for (const it of items) { acc += it.w; if (acc >= target) return it; }
  return items[items.length - 1];
}

// Solução exata do problema de programação linear (uma variável explicativa).
// Alguma reta ótima passa por dois pontos: fixado um ponto, a melhor inclinação é um quantil
// ponderado das inclinações até os demais. Uma busca na inclinação (função convexa) dá a partida.
function computeQuantileCoefs(xs, ys, tau) {
  const n = xs.length;
  const loss = (b0, b1) => { let t = 0; for (let i = 0; i < n; i++) t += pinball(ys[i] - b0 - b1 * xs[i], tau); return t / n; };
  const pos = Math.max(0, Math.ceil(n * tau - 1e-9) - 1);
  const inter = b1 => ys.map((y, i) => y - b1 * xs[i]).sort((a, b) => a - b)[pos];
  const rx = Math.max(...xs) - Math.min(...xs), ry = Math.max(...ys) - Math.min(...ys);
  if (!(rx > 0)) { const b0 = inter(0); return { b0, b1: 0, finalLoss: loss(b0, 0) }; }

  const slopes = [];
  const step = Math.max(1, Math.floor(n / 60));
  for (let i = 0; i < n; i += step) for (let j = 0; j < i; j += step) if (xs[i] !== xs[j]) slopes.push((ys[i] - ys[j]) / (xs[i] - xs[j]));
  let lo = Math.min(...slopes, -ry / rx) - ry / rx, hi = Math.max(...slopes, ry / rx) + ry / rx;
  const f = b1 => loss(inter(b1), b1);
  for (let it = 0; it < 120 && hi - lo > 1e-13 * (ry / rx + Math.abs(lo) + Math.abs(hi)); it++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    if (f(a) <= f(b)) hi = b; else lo = a;
  }
  let b1 = (lo + hi) / 2, b0 = inter(b1), best = loss(b0, b1);

  const nearest = () => xs.map((_, i) => i).sort((p, q) => Math.abs(ys[p] - b0 - b1 * xs[p]) - Math.abs(ys[q] - b0 - b1 * xs[q])).slice(0, 4);
  let queue = nearest();
  for (let it = 0; it < 200 && queue.length; it++) {
    const i = queue.shift(), items = [];
    let target = 0;
    for (let j = 0; j < n; j++) {
      const dx = xs[j] - xs[i];
      if (dx === 0) continue;
      items.push({ v: (ys[j] - ys[i]) / dx, w: Math.abs(dx), j });
      target += Math.abs(dx) * (dx > 0 ? tau : 1 - tau);
    }
    const pick = weightedQuantile(items, target * (1 - 1e-12));
    const c1 = pick.v, c0 = ys[i] - c1 * xs[i], l = loss(c0, c1);
    if (l < best - 1e-14 * Math.max(1, Math.abs(best)) || (it < 4 && l <= best + 1e-9 * (Math.abs(best) + 1e-300))) {
      const improved = l < best - 1e-14;
      if (l <= best || it < 4) { b0 = c0; b1 = c1; best = l; }
      if (improved) queue = [pick.j, ...nearest()];
    }
  }
  return { b0, b1, finalLoss: best };
}

function computeAllQuantiles(xs, ys, taus) {
  const n = xs.length;
  if (constant(xs)) throw new DataError('X tem o mesmo valor em todas as linhas. Não há reta a estimar.');
  const eps = 1e-9 * (Math.max(...ys) - Math.min(...ys));
  const results = {};
  for (const tau of taus) {
    const { b0, b1 } = computeQuantileCoefs(xs, ys, tau);
    const yhat = xs.map(x => b0 + b1 * x);
    const resid = ys.map((y, i) => y - yhat[i]);
    const maeVal = sum(resid.map(r => Math.abs(r))) / n;
    const pl = sum(resid.map(r => pinball(r, tau))) / n;
    const coverage = resid.filter(r => r <= eps).length / n;
    results[tau] = { tau, b0, b1, yhat, resid, mae: maeVal, pinballLoss: pl, coverage };
  }
  return results;
}

module.exports = { computeQuantileCoefs, computeAllQuantiles };
