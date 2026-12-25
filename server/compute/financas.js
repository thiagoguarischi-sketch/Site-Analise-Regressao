'use strict';

// Finanças: CAPM com beta móvel, carteira eficiente sem venda a descoberto e estudo de evento.
// Entram preços; os retornos são simples: p(t) / p(t−1) − 1. Anualização: média × períodos e desvio × √períodos.

const { compute, DataError } = require('./linear');
const { matInv } = require('./matrix');
const { mean } = require('./utils');
const { tQ, tP2 } = require('./statistics');

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const returns = p => p.slice(1).map((v, i) => v / p[i] - 1);
function checkPrices(p, min) {
  if (!Array.isArray(p) || !p.every(v => Number.isFinite(v) && v > 0)) throw new DataError('Os preços precisam ser números maiores que zero.');
  if (p.length < min) throw new DataError(`São ${p.length} datas em comum. O mínimo é ${min}.`);
}
const years = v => { const n = Number(v); if (!(n >= 1 && n <= 366)) throw new DataError('Períodos por ano inválidos.'); return n; };
const whole = (v, lo, hi, msg) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new DataError(msg); return n; };

/* ───────── CAPM ───────── */
// dados: ys (preços do ativo), xs (preços do índice), values (taxa livre de risco de cada retorno, em fração)
function capm({ ys, xs, values }, { perYear, window }) {
  checkPrices(ys, 13); checkPrices(xs, 13);
  const n = ys.length - 1, m = years(perYear);
  if (xs.length !== ys.length) throw new DataError('Ativo e índice precisam ter as mesmas datas.');
  const rf = values || new Array(n).fill(0);
  if (rf.length !== n || !rf.every(Number.isFinite)) throw new DataError('A taxa livre de risco precisa de um valor por retorno.');
  const ra = returns(ys), rm = returns(xs), y = ra.map((v, i) => v - rf[i]), x = rm.map((v, i) => v - rf[i]);
  const f = compute(x, y, n < 250 ? 'hc3' : 'hc1');
  if (f.perfect) throw new DataError('O ativo e o índice têm os mesmos retornos. Escolha séries diferentes.');
  const ci = (b, s) => [b - f.t95 * s, b + f.t95 * s], t1 = (f.b1 - 1) / f.se_b1, sd = v => { const a = mean(v); return Math.sqrt(v.reduce((s, z) => s + (z - a) ** 2, 0) / (v.length - 1)); };
  const w = window == null || window === '' ? null : whole(window, 10, n, `A janela do beta móvel vai de 10 a ${n} períodos.`), rolling = [];
  if (w) for (let e = w; e <= n; e++) {
    const a = x.slice(e - w, e), b = y.slice(e - w, e), ma = mean(a), mb = mean(b); let sxx = 0, sxy = 0; for (let i = 0; i < w; i++) { sxx += (a[i] - ma) ** 2; sxy += (a[i] - ma) * (b[i] - mb); }
    if (!(sxx > 0)) { rolling.push(null); continue; }
    const beta = sxy / sxx; let v = 0; for (let i = 0; i < w; i++) v += ((a[i] - ma) * (b[i] - mb - beta * (a[i] - ma))) ** 2; // erro robusto HC1
    const h = tQ(0.975, w - 2) * Math.sqrt(v * w / (w - 2)) / sxx; rolling.push([beta, beta - h, beta + h]);
  }
  return { n, perYear: m, seType: f.seType, beta: f.b1, se_beta: f.se_b1, ci_beta: ci(f.b1, f.se_b1), p_beta1: tP2(t1, n - 2), alpha: f.b0, se_alpha: f.se_b0, p_alpha: f.p_b0, alpha_year: f.b0 * m, ci_alpha_year: ci(f.b0, f.se_b0).map(v => v * m),
    r2: f.r2, dw: f.dw, vol_asset: sd(ra) * Math.sqrt(m), vol_index: sd(rm) * Math.sqrt(m), ret_asset: mean(ra) * m, ret_index: mean(rm) * m, rf_year: mean(rf) * m, x, y, window: w, rolling };
}

/* ───────── carteira ───────── */
function moments(R) { // R: uma lista de retornos por ativo
  const n = R[0].length, mu = R.map(mean), C = R.map((a, i) => R.map((b, j) => { let s = 0; for (let t = 0; t < n; t++) s += (a[t] - mu[i]) * (b[t] - mu[j]); return s / (n - 1); }));
  return { mu, C };
}
// Linha crítica de Markowitz: pesos de 0 a cap que somam 1. Devolve as carteiras de virada, da de maior retorno à de menor
// risco. Entre duas vizinhas, a fronteira é a mistura delas.
function criticalLine(mu, C, cap) {
  const k = mu.length, order = mu.map((_, i) => i).sort((a, b) => mu[b] - mu[a]), w = new Array(k).fill(0), scale = Math.max(...C.map((r, i) => r[i]));
  if (cap * k <= 1 + 1e-9) return [w.fill(1 / k)]; // só existe uma carteira
  let left = 1, last = order[0];
  for (const i of order) { if (left <= 1e-12) break; w[i] = Math.min(cap, left); left -= w[i]; last = i; }
  let F = [last], lambda = Infinity; const out = [w.slice()];
  const parts = G => {
    const B = []; for (let i = 0; i < k; i++) if (!G.includes(i)) B.push(i);
    const inv = matInv(G.map(i => G.map(j => C[i][j]))); if (!inv) throw new DataError('Há ativos com retornos quase idênticos. Tire um deles.');
    const mul = v => inv.map(r => dot(r, v)), wB = B.map(j => out[out.length - 1][j]);
    const s1 = mul(G.map(() => 1)), sm = mul(G.map(i => mu[i])), sb = mul(G.map(i => B.reduce((s, j, b) => s + C[i][j] * wB[b], 0)));
    const a = s1.reduce((s, v) => s + v, 0), b = sm.reduce((s, v) => s + v, 0), g = (1 - wB.reduce((s, v) => s + v, 0) + sb.reduce((s, v) => s + v, 0)) / a;
    // peso livre = base + λ·inclinação
    return { base: s1.map((v, i) => v * g - sb[i]), slope: sm.map((v, i) => v - s1[i] * b / a) };
  };
  for (let it = 0; it < 40 * k; it++) {
    let best = { l: 0 };
    if (F.length > 1) { const p = parts(F); F.forEach((i, q) => { const s = p.slope[q]; if (Math.abs(s) * scale < 1e-13) return; const to = s > 0 ? 0 : cap, l = (to - p.base[q]) / s; if (l < lambda * (1 - 1e-10) && l > best.l) best = { l, out: i, to }; }); } // λ cai: inclinação positiva desce até 0
    for (let i = 0; i < k; i++) if (!F.includes(i)) {
      const G = [...F, i], p = parts(G), q = G.length - 1, s = p.slope[q]; if (Math.abs(s) * scale < 1e-13) continue;
      const l = (out[out.length - 1][i] - p.base[q]) / s; if (l < lambda * (1 - 1e-10) && l > best.l) best = { l, in: i };
    }
    const G = best.in !== undefined ? [...F, best.in] : F, p = parts(G), next = out[out.length - 1].slice();
    G.forEach((i, q) => { next[i] = Math.min(cap, Math.max(0, p.base[q] + best.l * p.slope[q])); });
    if (best.out !== undefined) next[best.out] = best.to;
    out.push(next); if (best.l <= 0) return out;
    lambda = best.l; F = best.out !== undefined ? G.filter(i => i !== best.out) : G;
  }
  throw new DataError('A fronteira não convergiu. Confira se há ativos repetidos.');
}
const quad = (C, a, b) => a.reduce((s, v, i) => s + v * dot(C[i], b), 0);
function frontier(mu, C, cap, rf) {
  const turn = criticalLine(mu, C, cap), minvar = turn[turn.length - 1], ex = mu.map(v => v - rf), sharpe = w => dot(w, ex) / Math.sqrt(quad(C, w, w));
  let top = turn[0];
  for (let i = 0; i + 1 < turn.length; i++) { // maior Sharpe em cada trecho: fórmula fechada
    const w0 = turn[i], d = turn[i + 1].map((v, j) => v - w0[j]), a = dot(w0, ex), b = dot(d, ex), q0 = quad(C, w0, w0), q1 = quad(C, w0, d), q2 = quad(C, d, d), den = a * q2 - b * q1, t = den ? (b * q0 - a * q1) / den : 0;
    for (const s of [1, ...(t > 0 && t < 1 ? [t] : [])]) { const w = w0.map((v, j) => v + s * d[j]); if (sharpe(w) > sharpe(top)) top = w; }
  }
  return { turn, minvar, top: sharpe(top) > 0 ? top : null };
}
// dados: matrix (uma linha por data, um preço por ativo). params: cap, rf (por período), perYear, weights, train (parcela)
function portfolio({ matrix }, { cap = 1, rf = 0, perYear, weights, train }) {
  if (!Array.isArray(matrix) || !matrix.length || !matrix.every(r => Array.isArray(r) && r.length === matrix[0].length)) throw new DataError('Dados inválidos para a carteira.');
  const k = matrix[0].length, m = years(perYear), P = Array.from({ length: k }, (_, j) => matrix.map(r => r[j]));
  if (k < 2 || k > 15) throw new DataError('Escolha de 2 a 15 ativos.');
  P.forEach(p => checkPrices(p, Math.max(13, 2 * k + 2)));
  cap = Number(cap); rf = Number(rf); if (!Number.isFinite(rf)) throw new DataError('Taxa livre de risco inválida.');
  if (!(cap > 0 && cap <= 1) || cap * k < 1 - 1e-9) throw new DataError(`Com ${k} ativos, o peso máximo precisa ser de ao menos ${Math.ceil(100 / k)}%.`);
  const R = P.map(returns), n = R[0].length; if (R.some(r => new Set(r).size < 2)) throw new DataError('Um dos ativos não varia no período.');
  let own = null;
  if (weights != null) { if (!Array.isArray(weights) || weights.length !== k || !weights.every(v => Number.isFinite(v) && v >= 0)) throw new DataError('Os seus pesos precisam ser números sem sinal negativo.'); const s = weights.reduce((a, b) => a + b, 0); if (s > 0) own = weights.map(v => v / s); }
  const { mu, C } = moments(R), F = frontier(mu, C, cap, rf), eq = new Array(k).fill(1 / k);
  const stat = (w, M = { mu, C }) => { const r = dot(w, M.mu) * m, v = Math.sqrt(quad(M.C, w, w) * m); return { ret: r, vol: v, sharpe: (r - rf * m) / v }; };
  const picks = { minvar: F.minvar, top: F.top, equal: eq, own }, line = [];
  for (let i = 0; i + 1 < F.turn.length; i++) for (let s = 0; s < 12; s++) line.push(F.turn[i].map((v, j) => v + s / 12 * (F.turn[i + 1][j] - v)));
  line.push(F.minvar);
  const res = { n, k, perYear: m, cap, rf_year: rf * m, assets: mu.map((_, i) => stat(eq.map((__, j) => +(i === j)))), corr: C.map((r, i) => r.map((v, j) => v / Math.sqrt(C[i][i] * C[j][j]))),
    picks: Object.fromEntries(Object.entries(picks).filter(([, w]) => w).map(([key, w]) => [key, { w, ...stat(w) }])), frontier: line.map(w => { const s = stat(w); return [s.vol, s.ret]; }), turning: F.turn };
  // fora da amostra: pesos da primeira parte, medidos na segunda. Pesos refeitos a cada período, sem custo
  if (train) {
    const cut = Math.round(n * Number(train)), a = R.map(r => r.slice(0, cut)), b = R.map(r => r.slice(cut));
    if (cut >= 2 * k + 2 && n - cut >= 10 && a.every(r => new Set(r).size > 1)) {
      const M = moments(a), G = frontier(M.mu, M.C, cap, rf), N = moments(b), path = w => { let v = 100; return [100, ...b[0].map((_, t) => (v *= 1 + w.reduce((s, x, j) => s + x * b[j][t], 0)))]; };
      res.test = { cut, n: n - cut, picks: Object.fromEntries(Object.entries({ minvar: G.minvar, top: G.top, equal: eq, own }).filter(([, w]) => w).map(([key, w]) => [key, { w, before: stat(w, M), after: stat(w, N), path: path(w) }])) };
    }
  }
  return res;
}

/* ───────── estudo de evento ───────── */
// Modelo de mercado estimado antes do evento. dados: ys, xs (preços); labels (datas AAAA-MM-DD)
function eventStudy({ ys, xs, labels }, { date, pre = 5, post = 5, est = 120, gap = 5 }) {
  checkPrices(ys, 40); checkPrices(xs, 40);
  if (xs.length !== ys.length || !Array.isArray(labels) || labels.length !== ys.length) throw new DataError('Ativo, índice e datas precisam ter o mesmo tamanho.');
  if (!/^\d{4}-\d\d-\d\d$/.test(date || '')) throw new DataError('Informe a data do evento.');
  pre = whole(pre, 0, 60, 'Dias antes do evento: de 0 a 60.'); post = whole(post, 0, 60, 'Dias depois do evento: de 0 a 60.'); est = whole(est, 30, 1000, 'Janela de estimação: de 30 a 1000 dias.'); gap = whole(gap, 0, 250, 'Folga: de 0 a 250 dias.');
  const ra = returns(ys), rm = returns(xs), day = labels.slice(1).map(String), at = day.findIndex(d => d >= date); // sem pregão no dia: vale o seguinte
  if (at < 0 || date < String(labels[0])) throw new DataError('A data do evento está fora do período dos dados.');
  const a0 = at - pre, e1 = a0 - gap, e0 = e1 - est;
  if (e0 < 0) throw new DataError(`Faltam dados antes do evento: são ${Math.max(0, e1)} dias livres para estimar, e a janela pede ${est}.`);
  if (at + post >= ra.length) throw new DataError(`Faltam dados depois do evento: há ${ra.length - 1 - at} dias.`);
  const x = rm.slice(e0, e1), y = ra.slice(e0, e1), f = compute(x, y), df = est - 2; if (f.perfect) throw new DataError('O ativo e o índice têm os mesmos retornos.');
  const s2 = f.MSE, tc = tQ(0.975, df), rows = []; let car = 0, dev = 0;
  for (let i = a0; i <= at + post; i++) {
    const d = rm[i] - f.xm, ar = ra[i] - f.b0 - f.b1 * rm[i], se = Math.sqrt(s2 * (1 + 1 / est + d * d / f.Sxx)); car += ar; dev += d;
    const q = i - a0 + 1, sc = Math.sqrt(s2 * (q + q * q / est + dev * dev / f.Sxx));
    rows.push({ t: i - at, date: day[i], ret: ra[i], index: rm[i], ar, se, p: tP2(ar / se, df), car, car_lo: car - tc * sc, car_hi: car + tc * sc });
  }
  const win = (lo, hi) => { if (lo < -pre || hi > post) return null; let c = 0, v = 0; const q = hi - lo + 1; for (let j = lo; j <= hi; j++) { c += ra[at + j] - f.b0 - f.b1 * rm[at + j]; v += rm[at + j] - f.xm; } const se = Math.sqrt(s2 * (q + q * q / est + v * v / f.Sxx)); return { lo, hi, car: c, se, t: c / se, p: tP2(c / se, df), ci: [c - tc * se, c + tc * se] }; };
  const seen = new Set(), windows = [[-pre, post], [0, 0], [-1, 1], [0, 1], [-pre, -1], [1, post]].filter(([a, b]) => a <= b && !seen.has(`${a}|${b}`) && seen.add(`${a}|${b}`)).map(([a, b]) => win(a, b)).filter(Boolean);
  return { event: day[at], moved: day[at] !== date, est_from: day[e0], est_to: day[e1 - 1], est, gap, pre, post, alpha: f.b0, beta: f.b1, r2: f.r2, sigma: Math.sqrt(s2), rows, windows };
}

module.exports = { capm, portfolio, eventStudy };
