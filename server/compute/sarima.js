'use strict';
/**
 * SARIMA (p,d,q)(P,D,Q)[s] por máxima verossimilhança exata (filtro de Kalman) e escolha automática das ordens.
 *   φ(B)Φ(B^s)(w_t − μ) = θ(B)Θ(B^s)ε_t,  w_t = (1−B)^d (1−B^s)^D y_t
 * μ entra quando não há diferença (média da série) ou, a pedido, com uma diferença (tendência linear, "drift").
 * Com log = true o modelo é ajustado a ln(y); a previsão volta à escala original como mediana.
 */
const { mean, sum } = require('./utils');
const { matMul } = require('./matrix');
const { chiCDF } = require('./statistics');
const { DataError } = require('./linear');
const { bfgs, computeACF, computePACF } = require('./timeSeries');

const LIMITS = { p: 8, d: 2, q: 8, P: 2, D: 1, Q: 2 };

const polyMul = (a, b) => {
  const r = new Array(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => { r[i + j] += x * y; }));
  return r;
};
const seasonalPoly = (c, s) => { const r = new Array(c.length * s + 1).fill(0); r[0] = 1; c.forEach((v, i) => { r[(i + 1) * s] = v; }); return r; };
const diffPoly = (d, D, s) => {
  let r = [1];
  for (let i = 0; i < d; i++) r = polyMul(r, [1, -1]);
  for (let i = 0; i < D; i++) r = polyMul(r, seasonalPoly([-1], s));
  return r;
};
const applyDiff = (y, poly) => {
  const m = poly.length - 1, out = [];
  for (let t = m; t < y.length; t++) { let v = 0; for (let k = 0; k <= m; k++) if (poly[k]) v += poly[k] * y[t - k]; out.push(v); }
  return out;
};

// Autocorrelações parciais em (-1, 1) → coeficientes AR estacionários (Monahan, 1984).
// Prazo do cálculo: o servidor atende um pedido por vez, e ordens altas com sazonalidade levariam minutos
let deadline = Infinity;
function withTimeLimit(ms, fn) {
  deadline = Date.now() + ms;
  try { return fn(); } finally { deadline = Infinity; }
}

const squash = v => v / Math.sqrt(1 + v * v);
function pacfToAr(u) {
  let a = [];
  u.forEach((v, k) => { const r = squash(v); a = [...a.map((x, i) => x - r * a[k - 1 - i]), r]; });
  return a;
}

// ARMA em espaço de estados (Harvey). Devolve inovações, variâncias relativas e o estado final.
// Matrizes r × r em vetores planos: esta função roda milhares de vezes por ajuste.
function armaFilter(w, phi, theta) {
  const r = Math.max(phi.length, theta.length + 1), n = w.length, rr = r * r;
  const ph = new Float64Array(r), R = new Float64Array(r);
  phi.forEach((v, i) => { ph[i] = v; });
  R[0] = 1; theta.forEach((v, i) => { R[i + 1] = v; });
  const mul = (A, B, C, trans) => {
    for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) {
      let t = 0;
      for (let k = 0; k < r; k++) t += A[i * r + k] * (trans ? B[j * r + k] : B[k * r + j]);
      C[i * r + j] = t;
    }
  };
  // Variância inicial: soma de T^k RR' T'^k, por duplicação
  let P = new Float64Array(rr), T = new Float64Array(rr), T2 = new Float64Array(rr);
  const X = new Float64Array(rr), Y = new Float64Array(rr);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < r; j++) P[i * r + j] = R[i] * R[j];
    T[i * r] = ph[i];
    if (i + 1 < r) T[i * r + i + 1] += 1;
  }
  for (let k = 0; k < 60; k++) {
    mul(T, P, X); mul(X, T, Y, true);
    let big = 0;
    for (let i = 0; i < rr; i++) { P[i] += Y[i]; const b = Math.abs(Y[i]); if (b > big) big = b; }
    if (!Number.isFinite(big) || P[0] > 1e12) return null;
    if (big < 1e-14 * P[0]) break;
    mul(T, T, T2); const sw = T; T = T2; T2 = sw;
  }
  let N = new Float64Array(rr);
  const a = new Float64Array(r), K = new Float64Array(r), Pf = new Float64Array(rr);
  let steady = false, F = 0, ssq = 0, logF = 0;
  const v = new Array(n), Fs = new Array(n);
  for (let t = 0; t < n; t++) {
    if (!steady) {
      const F0 = F;
      F = P[0];
      for (let i = 0; i < r; i++) K[i] = P[i * r] / F;
      for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) Pf[i * r + j] = P[i * r + j] - K[i] * P[j * r];
      for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) {
        let q = ph[i] * ph[j] * Pf[0] + R[i] * R[j];
        if (j + 1 < r) q += ph[i] * Pf[j + 1];
        if (i + 1 < r) q += ph[j] * Pf[(i + 1) * r];
        if (i + 1 < r && j + 1 < r) q += Pf[(i + 1) * r + j + 1];
        N[i * r + j] = q;
      }
      const sw = P; P = N; N = sw;
      if (t > r && Math.abs(F - F0) < 1e-13 * F && Math.abs(F - 1) < 1e-9) steady = true;
    }
    const e = w[t] - a[0];
    v[t] = e; Fs[t] = F;
    ssq += e * e / F; logF += Math.log(F);
    const a0 = a[0] + K[0] * e;
    for (let i = 0; i < r; i++) a[i] = ph[i] * a0 + (i + 1 < r ? a[i + 1] + K[i + 1] * e : 0);
  }
  return { v, Fs, ssq, logF, a: Array.from(a), ph: Array.from(ph) };
}


// Coeficientes completos (não sazonal × sazonal), sem o termo inicial 1.
function expand({ phi, theta, Phi, Theta }, s) {
  const ar = polyMul([1, ...phi.map(v => -v)], seasonalPoly(Phi.map(v => -v), s));
  const ma = polyMul([1, ...theta], seasonalPoly(Theta, s));
  const trim = c => { let k = c.length; while (k > 1 && c[k - 1] === 0) k--; return c.slice(1, k); };
  return { ar: trim(ar).map(v => -v), ma: trim(ma) };
}

// Maior módulo entre as raízes inversas de 1 − c1·z − c2·z² − ... (1 = raiz unitária)
function maxRoot(c) {
  const k = c.length;
  if (!k) return 0;
  let A = c.map((_, i) => c.map((v, j) => (i === 0 ? v : +(i === j + 1)))), lg = 0;
  for (let i = 0, e = 1; i < 14; i++, e /= 2) {
    const m = Math.max(...A.flat().map(Math.abs));
    if (!(m > 0)) return 0;
    lg += e * Math.log(m);
    A = A.map(r => r.map(v => v / m));
    A = matMul(A, A);
  }
  return Math.exp(lg);
}

function makeModel(w, o) {
  const { p, q, P, Q, s, withMean } = o, n = w.length;
  const m0 = withMean ? mean(w) : 0;
  const sd = Math.sqrt(sum(w.map(x => (x - m0) ** 2)) / n);
  const dim = p + q + P + Q + (withMean ? 1 : 0);
  const read = z => {
    let i = 0;
    const take = k => { const r = z.slice(i, i + k); i += k; return r; };
    const phi = pacfToAr(take(p)), theta = pacfToAr(take(q)).map(x => -x), Phi = pacfToAr(take(P)), Theta = pacfToAr(take(Q)).map(x => -x);
    return { phi, theta, Phi, Theta, mu: withMean ? m0 + sd * z[i] : 0 };
  };
  const wide = z => z.some(x => Math.abs(x) > 30);
  const exact = z => {
    if (wide(z)) return 1e10;
    const c = read(z), { ar, ma } = expand(c, s);
    const k = armaFilter(c.mu ? w.map(x => x - c.mu) : w, ar, ma);
    return k && k.ssq > 0 ? 0.5 * (n * Math.log(k.ssq / n) + k.logF) : 1e10;
  };
  // Soma de quadrados condicional (valores anteriores à amostra = 0): aproximação rápida
  const x = new Float64Array(n), e = new Float64Array(n);
  const css = z => {
    if (wide(z)) return 1e10;
    const c = read(z), { ar, ma } = expand(c, s);
    const la = [], lm = [];
    ar.forEach((v, i) => { if (v) la.push(i + 1, v); }); ma.forEach((v, i) => { if (v) lm.push(i + 1, v); });
    let t2 = 0;
    for (let t = 0; t < n; t++) {
      x[t] = w[t] - c.mu;
      let v = x[t];
      for (let i = 0; i < la.length; i += 2) if (t >= la[i]) v -= la[i + 1] * x[t - la[i]];
      for (let i = 0; i < lm.length; i += 2) if (t >= lm[i]) v -= lm[i + 1] * e[t - lm[i]];
      e[t] = v; t2 += v * v;
    }
    return t2 > 0 && Number.isFinite(t2) ? 0.5 * n * Math.log(t2 / n) : 1e10;
  };
  const starts = () => {
    const base = new Array(dim).fill(0);
    if (!(p + q + P + Q)) return [base];
    const lag = Math.min(n - 2, Math.max(p, P * s, 1));
    const pc = computePACF(w.map(v => v - mean(w)), Math.min(lag, 30));
    const inv = r => { const c = Math.max(-0.9, Math.min(0.9, r || 0)); return c / Math.sqrt(1 - c * c); };
    const ar = base.map((_, i) => (i < p ? inv(pc[i]) : i >= p + q && i < p + q + P ? inv(pc[(i - p - q + 1) * s - 1]) : 0));
    const out = [base, ar];
    [0.5, -0.5].forEach(v => { if (q || Q) out.push(ar.map((a, i) => ((q && i === p) || (Q && i === p + q + P) ? v : a))); });
    return out;
  };
  const timed = f => u => { if (Date.now() > deadline) throw new DataError('Modelo pesado demais para esta série. Use ordens menores ou menos períodos.'); return f(u); };
  return { n, dim, read, exact: timed(exact), css: timed(css), starts };
}

const best = (f, starts) => starts.map(z => bfgs(f, z)).reduce((a, b) => (b.fx < a.fx - 1e-9 ? b : a));

function fitExact(w, o, quick = false) {
  const M = makeModel(w, o), st = M.starts();
  const c = best(M.css, st);
  // Várias partidas: a verossimilhança pode ter mais de um máximo local
  const r = best(M.exact, quick ? [c.x] : [c.x, ...st]);
  const coef = M.read(r.x), { ar, ma } = expand(coef, o.s), n = w.length;
  const k = armaFilter(w.map(v => v - coef.mu), ar, ma);
  const sigma2 = k.ssq / n, kPar = M.dim + 1;
  const ll = -n / 2 * (Math.log(2 * Math.PI) + 1 + Math.log(sigma2)) - k.logF / 2;
  const edge = Math.max(...[coef.phi, coef.theta.map(v => -v), coef.Phi, coef.Theta.map(v => -v)].map(maxRoot));
  return { ...coef, ar, ma, k, sigma2, ll, kPar, aic: -2 * ll + 2 * kPar, bic: -2 * ll + kPar * Math.log(n), aicc: aicc(ll, kPar, n), edge };
}
const aicc = (ll, k, n) => (n - k - 1 > 0 ? -2 * ll + 2 * k + 2 * k * (k + 1) / (n - k - 1) : Infinity);

const varies = v => { const m = mean(v); return Math.sqrt(sum(v.map(x => (x - m) ** 2)) / v.length); };
const label = o => `(${o.p},${o.d},${o.q})${o.s > 1 && o.P + o.D + o.Q ? `(${o.P},${o.D},${o.Q})[${o.s}]` : ''}`;

function prepare(values, log) {
  if (!log) return values;
  if (values.some(v => !(v > 0))) throw new DataError('O logaritmo exige valores maiores que zero.');
  return values.map(Math.log);
}

function sarimaCompute(values, opts, futureN = 6) {
  const o = { p: 1, d: 1, q: 1, P: 0, D: 0, Q: 0, s: 1, drift: false, log: false, ...opts };
  for (const k of Object.keys(LIMITS)) {
    if (!Number.isInteger(o[k]) || o[k] < 0 || o[k] > LIMITS[k]) throw new DataError(`Ordem ${k} deve ser um inteiro de 0 a ${LIMITS[k]}.`);
  }
  if (!Number.isInteger(o.s) || o.s < 1 || o.s > 24) throw new DataError('O período sazonal deve ficar entre 2 e 24.');
  if (o.s === 1) { o.P = 0; o.D = 0; o.Q = 0; }
  if (o.s > 1 && (o.p >= o.s || o.q >= o.s) && o.P + o.Q) throw new DataError(`Com parte sazonal, p e q devem ser menores que o período (${o.s}).`);
  const y = prepare(values, o.log), n = y.length, nd = o.d + o.D;
  o.withMean = nd === 0 || (!!o.drift && nd === 1);
  o.drift = o.withMean && nd === 1;
  const delta = diffPoly(o.d, o.D, o.s), off = delta.length - 1;
  const need = off + Math.max(o.p + o.q + o.P + o.Q + 5, o.s > 1 && o.P + o.Q ? o.s + 5 : 0);
  if (n < need) throw new DataError(`O modelo ${label(o)} exige ao menos ${need} períodos. A série tem ${n}.`);
  const w = applyDiff(y, delta), nw = w.length, sy = varies(y);
  if (!(varies(w) > 1e-10 * Math.max(sy, Math.abs(mean(w)), 1e-300))) {
    throw new DataError(nd ? 'Após as diferenças, a série fica constante. Use menos diferenças.' : 'A série não varia. Não há modelo a estimar.');
  }

  const f = fitExact(w, o), sigma = Math.sqrt(f.sigma2), back = o.log ? Math.exp : v => v;
  const resid = f.k.v, fittedOrig = new Array(n).fill(NaN);
  for (let t = 0; t < nw; t++) fittedOrig[t + off] = back(y[t + off] - resid[t]);

  // Previsão de w pelo estado final; y pela recursão das diferenças
  const forecastW = [], ext = y.slice();
  let st = f.k.a;
  for (let h = 0; h < futureN; h++) {
    const wh = f.mu + st[0];
    forecastW.push(wh);
    st = st.map((_, i) => f.k.ph[i] * st[0] + (st[i + 1] || 0));
    let v = wh;
    for (let k = 1; k <= off; k++) if (delta[k]) v -= delta[k] * ext[ext.length - k];
    ext.push(v);
  }
  const fc = ext.slice(n);
  const full = polyMul([1, ...f.ar.map(v => -v)], delta), psi = [1], ci = [];
  let acc = 0;
  for (let h = 0; h < futureN; h++) {
    if (h) { let v = f.ma[h - 1] || 0; for (let k = 1; k <= Math.min(h, full.length - 1); k++) v -= full[k] * psi[h - k]; psi.push(v); }
    acc += psi[h] ** 2; ci.push(1.96 * sigma * Math.sqrt(acc));
  }

  // Diagnóstico com inovações padronizadas; com sazonalidade, olha dois ciclos
  const z = resid.map((v, t) => v / Math.sqrt(f.k.Fs[t])), seasonal = o.s > 1;
  const acfLags = Math.min(seasonal ? Math.max(15, 2 * o.s) : 15, Math.floor(nw / 3));
  const acfResid = acfLags > 0 ? computeACF(z, acfLags) : [], pacfResid = acfLags > 0 ? computePACF(z, acfLags) : [];
  const lbLags = Math.min(seasonal ? Math.max(10, 2 * o.s) : 10, acfLags);
  const ljungBoxQ = nw * (nw + 2) * sum(acfResid.slice(0, lbLags).map((r, k) => r * r / (nw - k - 1)));
  const lbDf = lbLags - o.p - o.q - o.P - o.Q;

  const ym = mean(values), stdev = varies(values), maxVal = Math.max(...values), minVal = Math.min(...values);
  return {
    model: 'arima', p: o.p, d: o.d, q: o.q, P: o.P, D: o.D, Q: o.Q, s: o.s, drift: o.drift, log: !!o.log,
    phi: f.phi, theta: f.theta, Phi: f.Phi, Theta: f.Theta, mu: o.withMean ? f.mu : null,
    sigma, sigma2: f.sigma2, ll: f.ll, aic: f.aic, aicc: Number.isFinite(f.aicc) ? f.aicc : null, bic: f.bic, edge: f.edge,
    w, nw, fittedOrig, resid, forecastW,
    forecastY: fc.map(back), ciLower: fc.map((v, h) => back(v - ci[h])), ciUpper: fc.map((v, h) => back(v + ci[h])),
    acfResid, pacfResid, ljungBoxQ, ljungBoxP: lbDf > 0 ? 1 - chiCDF(ljungBoxQ, lbDf) : null, lbLags,
    futureN, n, ym, stdev, cv: ym !== 0 ? stdev / Math.abs(ym) * 100 : 0,
    maxVal, minVal, maxIdx: values.indexOf(maxVal), minIdx: values.indexOf(minVal),
  };
}

// KPSS com intercepto (H0: estacionária). Janela de Bartlett com trunc(4(n/100)^¼) defasagens.
function kpss(x) {
  const n = x.length, m = mean(x), e = x.map(v => v - m), L = Math.trunc(4 * (n / 100) ** 0.25);
  let cum = 0, S = 0;
  e.forEach(v => { cum += v; S += cum * cum; });
  let lr = sum(e.map(v => v * v));
  for (let k = 1; k <= L; k++) { let g = 0; for (let t = k; t < n; t++) g += e[t] * e[t - k]; lr += 2 * (1 - k / (L + 1)) * g; }
  return S / (n * n) / (lr / n);
}

// Força da sazonalidade (Wang, Smith e Hyndman, 2006) por decomposição clássica: 1 − Var(R)/Var(S + R)
function seasonalStrength(y, s) {
  const n = y.length, h = Math.floor(s / 2), dt = [];
  for (let t = h; t < n - h; t++) {
    let m = 0;
    for (let k = -h; k <= h; k++) m += y[t + k] * (s % 2 === 0 && Math.abs(k) === h ? 0.5 : 1);
    dt.push([t % s, y[t] - m / s]);
  }
  const g = Array.from({ length: s }, () => []);
  dt.forEach(([k, v]) => g[k].push(v));
  if (g.some(v => v.length < 2)) return 0;
  const avg = g.map(mean), all = dt.map(([, v]) => v), res = dt.map(([k, v]) => v - avg[k]);
  const df = dt.length / (dt.length - s);
  return Math.max(0, 1 - varies(res) ** 2 * df / varies(all) ** 2);
}

// Escolha automática: D pela força sazonal, d pelo teste KPSS (5%), demais ordens pelo menor AICc.
// Uma grade é avaliada por mínimos quadrados condicionais; os melhores são refeitos pela verossimilhança exata.
function autoSarima(values, { s = 1, log = false } = {}, futureN = 6) {
  const y = prepare(values, log), n = y.length;
  if (n < 10) throw new DataError('A escolha automática exige ao menos 10 períodos.');
  const notes = [];
  if (s > 1 && n < 2 * s + 5) { notes.push(`Série curta para o período ${s} (mínimo ${2 * s + 5}): a parte sazonal foi ignorada.`); s = 1; }
  if (!(varies(y) > 1e-10 * Math.abs(mean(y)))) throw new DataError('A série não varia. Não há modelo a estimar.');
  const strength = s > 1 ? seasonalStrength(y, s) : null;
  const D = strength > 0.64 ? 1 : 0;
  let d = 0, w = applyDiff(y, diffPoly(0, D, s));
  const flat = v => !(varies(v) > 1e-10 * varies(y));
  if (flat(w)) throw new DataError('A série repete o mesmo ciclo, sem variação a modelar.');
  while (d + D < 2 && kpss(w) > 0.463) {
    const next = applyDiff(y, diffPoly(d + 1, D, s));
    if (next.length < 8 || flat(next)) break;
    d += 1; w = next;
  }
  const cap = (k, lag) => Math.min(k, Math.floor(w.length / (3 * lag)));
  const long = w.length > 600; // séries longas: grade menor, para não travar o servidor
  const mp = Math.min(long ? 2 : 3, s > 1 ? s - 1 : 3), mP = s > 1 ? cap(s > 12 || w.length > 400 ? 1 : 2, s) : 0;
  const cand = [];
  for (let p = 0; p <= mp; p++) for (let q = 0; q <= mp; q++) for (let P = 0; P <= mP; P++) for (let Q = 0; Q <= mP; Q++) {
    if (p + q + P + Q > (long ? 4 : 5) || P + Q > 3) continue;
    for (const drift of d + D === 1 ? [false, true] : [false]) {
      const o = { p, d, q, P, D, Q, s, drift, log, withMean: d + D === 0 || drift };
      const k = p + q + P + Q + (o.withMean ? 1 : 0) + 1;
      if (w.length < k + 4) continue;
      const M = makeModel(w, o), st = M.starts();
      const r = best(M.css, st.length > 2 ? [st[1], st[2]] : st);
      cand.push({ o, approx: aicc(-w.length / 2 * (Math.log(2 * Math.PI) + 1) - r.fx, k, w.length) });
    }
  }
  cand.sort((a, b) => a.approx - b.approx);
  const top = cand.slice(0, long ? 4 : 8).map(({ o }) => { const f = fitExact(w, o, true); return { o, aicc: f.aicc, edge: f.edge }; }).sort((a, b) => a.aicc - b.aicc);
  // O escolhido é refeito com várias partidas. Raiz quase unitária = modelo instável: só vale se não houver outro.
  let pick, res;
  while ((pick = top.find(t => t.edge < 0.99) || top[0])) {
    res = sarimaCompute(values, pick.o, futureN);
    pick.aicc = res.aicc; pick.edge = res.edge;
    if (pick.edge < 0.99 || !top.some(t => t.edge < 0.99)) break;
  }
  top.sort((a, b) => a.aicc - b.aicc);
  res.auto = {
    tried: cand.length, strength, notes,
    table: top.filter((t, i) => i < 5 || t === pick).map(t => ({ name: label(t.o) + (t.o.drift ? ' + tendência' : ''), aicc: t.aicc, chosen: t === pick, unstable: t.edge >= 0.99 })),
  };
  return res;
}

module.exports = { withTimeLimit, sarimaCompute, autoSarima, kpss, seasonalStrength };
