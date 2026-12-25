'use strict';

// Estudo de uma série: ajuste sazonal (STL de Cleveland et al., 1990) e quebra estrutural (Chow, sup-Wald de Andrews e CUSUM).

const { olsFit, DataError } = require('./linear');
const { matInv } = require('./matrix');
const { fSF, chiCDF } = require('./statistics');

/* ───────── STL ───────── */
// Regressão local no ponto xs (índices a partir de 1), com pesos tricúbicos
function est(y, n, len, deg, xs, left, right, rw) {
  let h = Math.max(xs - left, right - xs); if (len > n) h += Math.floor((len - n) / 2);
  const w = new Float64Array(right - left + 1), h9 = 0.999 * h, h1 = 0.001 * h; let a = 0;
  for (let j = left; j <= right; j++) { const r = Math.abs(j - xs); if (r <= h9) { let v = r <= h1 ? 1 : (1 - (r / h) ** 3) ** 3; if (rw) v *= rw[j - 1]; w[j - left] = v; a += v; } }
  if (!(a > 0)) return NaN;
  for (let j = 0; j < w.length; j++) w[j] /= a;
  if (h > 0 && deg > 0) {
    let m = 0, c = 0; for (let j = left; j <= right; j++) m += w[j - left] * j;
    for (let j = left; j <= right; j++) c += w[j - left] * (j - m) ** 2;
    if (Math.sqrt(c) > 0.001 * (n - 1)) { const b = (xs - m) / c; for (let j = left; j <= right; j++) w[j - left] *= b * (j - m) + 1; }
  }
  let s = 0; for (let j = left; j <= right; j++) s += w[j - left] * y[j - 1];
  return s;
}
function loess(y, n, len, deg, rw) {
  if (n < 2) return Float64Array.from(y);
  const out = new Float64Array(n), half = Math.floor((len + 1) / 2); let l = 1, r = Math.min(len, n);
  for (let i = 1; i <= n; i++) { if (len < n && i > half && r !== n) { l++; r++; } const v = est(y, n, len, deg, i, l, r, rw); out[i - 1] = Number.isNaN(v) ? y[i - 1] : v; }
  return out;
}
function movingAverage(x, k) { const n = x.length - k + 1, out = new Float64Array(n); let v = 0; for (let i = 0; i < k; i++) v += x[i]; out[0] = v / k; for (let i = 1; i < n; i++) { v += x[i + k - 1] - x[i - 1]; out[i] = v / k; } return out; }
function cycles(y, p, ns, rw) { // suaviza cada mês (ou trimestre) ao longo dos anos, com um ciclo a mais em cada ponta
  const n = y.length, out = new Float64Array(n + 2 * p);
  for (let j = 0; j < p; j++) {
    const k = Math.floor((n - 1 - j) / p) + 1, sub = new Float64Array(k), w = rw && new Float64Array(k); for (let i = 0; i < k; i++) { sub[i] = y[i * p + j]; if (rw) w[i] = rw[i * p + j]; }
    const mid = loess(sub, k, ns, 1, w), a = est(sub, k, ns, 1, 0, 1, Math.min(ns, k), w), b = est(sub, k, ns, 1, k + 1, Math.max(1, k - ns + 1), k, w);
    out[j] = Number.isNaN(a) ? mid[0] : a; for (let i = 0; i < k; i++) out[(i + 1) * p + j] = mid[i]; out[(k + 1) * p + j] = Number.isNaN(b) ? mid[k - 1] : b;
  }
  return out;
}
const odd = v => { const n = Math.ceil(v); return n % 2 ? n : n + 1; };
function stlFit(y, p, { seasonal = 13, robust = false } = {}) {
  const n = y.length, nt = odd(1.5 * p / (1 - 1.5 / seasonal) + 1e-12), nl = odd(p + 1), inner = robust ? 2 : 5, outer = robust ? 15 : 0;
  let trend = new Float64Array(n), season = new Float64Array(n), rw = null;
  for (let o = 0; ; o++) {
    for (let it = 0; it < inner; it++) {
      const c = cycles(y.map((v, i) => v - trend[i]), p, seasonal, rw), low = loess(movingAverage(movingAverage(movingAverage(c, p), p), 3), n, nl, 1, null);
      season = Float64Array.from(low, (v, i) => c[p + i] - v);
      trend = loess(y.map((v, i) => v - season[i]), n, nt, 1, rw);
    }
    if (o >= outer) break;
    const r = y.map((v, i) => Math.abs(v - trend[i] - season[i])), s = Array.from(r).sort((a, b) => a - b), c = 3 * (s[Math.floor(n / 2)] + s[n - Math.floor(n / 2) - 1]);
    rw = Float64Array.from(r, v => (v <= 0.001 * c ? 1 : v <= 0.999 * c ? (1 - (v / c) ** 2) ** 2 : 0));
  }
  return { trend, season, weights: rw };
}
const variance = v => { let m = 0; for (const x of v) m += x; m /= v.length; let s = 0; for (const x of v) s += (x - m) ** 2; return s / v.length; };
// dados: values, sem falhas. params: period (12, 4 ou 52), log (efeito proporcional ao nível), robust
function seasonalAdjust({ values }, { period, log = false, robust = true, seasonal = 13 }) {
  const p = Number(period), ns = Number(seasonal); if (!Array.isArray(values) || !values.every(Number.isFinite)) throw new DataError('A série tem períodos sem valor. Preencha ou escolha um trecho completo.');
  if (![4, 12, 52].includes(p)) throw new DataError('O ajuste sazonal vale para séries mensais, trimestrais ou semanais.');
  if (!Number.isInteger(ns) || ns < 7 || ns % 2 === 0 || ns > 99) throw new DataError('Janela sazonal inválida.');
  if (values.length < 3 * p) throw new DataError(`São ${values.length} períodos. O mínimo são 3 anos completos (${3 * p}).`);
  if (values.length > 3000) throw new DataError('O limite é de 3.000 períodos.');
  if (log && values.some(v => v <= 0)) throw new DataError('O efeito proporcional exige valores maiores que zero.');
  if (new Set(values).size < 2) throw new DataError('A série tem o mesmo valor em todos os períodos.');
  const y = Float64Array.from(values, v => (log ? Math.log(v) : v)), f = stlFit(y, p, { seasonal: ns, robust: !!robust }), back = log ? Math.exp : v => v;
  const rest = Array.from(y, (v, i) => v - f.trend[i] - f.season[i]), both = rest.map((v, i) => v + f.season[i]), vb = variance(both);
  return { n: y.length, period: p, log: !!log, robust: !!robust, adjusted: Array.from(y, (v, i) => back(v - f.season[i])), trend: Array.from(f.trend, back), season: Array.from(f.season, back), rest: rest.map(back), strength: vb > 0 ? Math.max(0, 1 - variance(rest) / vb) : 0 };
}

/* ───────── quebra estrutural ───────── */
const mulberry = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// Distribuição limite do sup-Wald (Andrews, 1993): simulação com semente fixa. Devolve os sorteios em ordem
const memo = new Map();
function supDist(p, trim, reps = 4000, steps = 600) {
  const key = `${p}|${trim}`; if (memo.has(key)) return memo.get(key);
  const u = mulberry(20260101 + p), out = new Float64Array(reps), W = Array.from({ length: p }, () => new Float64Array(steps + 1)), a = Math.ceil(trim * steps), b = Math.floor((1 - trim) * steps); let spare = null;
  const z = () => { if (spare !== null) { const v = spare; spare = null; return v; } const r = Math.sqrt(-2 * Math.log(1 - u())), t = 2 * Math.PI * u(); spare = r * Math.sin(t); return r * Math.cos(t); };
  for (let k = 0; k < reps; k++) {
    for (const w of W) for (let i = 1; i <= steps; i++) w[i] = w[i - 1] + z();
    let top = 0; for (let i = a; i <= b; i++) { const l = i / steps; let s = 0; for (const w of W) { const d = w[i] - l * w[steps]; s += d * d; } s /= steps * l * (1 - l); if (s > top) top = s; }
    out[k] = top;
  }
  out.sort(); memo.set(key, out); return out;
}
const supP = (v, d) => { let c = 0; for (let i = d.length - 1; i >= 0 && d[i] >= v; i--) c++; return (c + 1) / (d.length + 1); };
const kolmogorov = x => { if (x < 0.2) return 1; let s = 0; for (let k = 1; k < 101; k++) { const t = 2 * (k % 2 ? 1 : -1) * Math.exp(-2 * k * k * x * x); s += t; if (Math.abs(t) < 1e-17) break; } return Math.min(1, Math.max(0, s)); };
// MQO de um trecho e a covariância dos coeficientes. lag null: variância igual; número: Newey-West
function piece(D, y, a, b, lag) {
  const p = D.length, n = b - a, XX = D.map(u => D.map(v => { let s = 0; for (let i = a; i < b; i++) s += u[i] * v[i]; return s; })), inv = matInv(XX); if (!inv) return null;
  const Xy = D.map(u => { let s = 0; for (let i = a; i < b; i++) s += u[i] * y[i]; return s; }), beta = inv.map(r => r.reduce((s, v, j) => s + v * Xy[j], 0)), e = new Float64Array(n); let ssr = 0;
  for (let i = a; i < b; i++) { let f = 0; for (let j = 0; j < p; j++) f += beta[j] * D[j][i]; e[i - a] = y[i] - f; ssr += e[i - a] ** 2; }
  if (lag === null) return { beta, ssr, e, inv };
  const S = D.map(() => new Array(p).fill(0));
  for (let l = 0; l <= Math.min(lag, n - 1); l++) { const w = l ? 1 - l / (lag + 1) : 0.5; for (let i = a + l; i < b; i++) { const ee = e[i - a] * e[i - a - l] * w; for (let j = 0; j < p; j++) for (let k = 0; k < p; k++) S[j][k] += ee * (D[j][i] * D[k][i - l] + D[k][i] * D[j][i - l]); } }
  const M = inv.map(r => S[0].map((_, k) => r.reduce((s, v, j) => s + v * S[j][k], 0)));
  return { beta, ssr, e, V: M.map(r => inv.map((_, k) => r.reduce((s, v, j) => s + v * inv[j][k], 0))) };
}
// dados: Y e Xs (nenhum X: quebra na média), em ordem de tempo. params: at (primeira linha do novo período), hac
function structuralBreak({ Xs = [], Y }, { at = null, hac = true, trim = 0.15 }) {
  const ok = v => Array.isArray(v) && v.every(Number.isFinite); if (!ok(Y) || !Array.isArray(Xs) || !Xs.every(x => ok(x) && x.length === Y.length)) throw new DataError('Os dados precisam ser listas de números, todas do mesmo tamanho.');
  const n = Y.length, p = Xs.length + 1; if (Xs.length > 5) throw new DataError('Use até 5 variáveis no teste de quebra.');
  if (n > 2000) throw new DataError('O limite é de 2.000 períodos.');
  const min = Math.max(Math.ceil(trim * n), p + 3); if (n < 30 || 2 * min > n - 2) throw new DataError(`São ${n} períodos. O mínimo são ${Math.max(30, 2 * p + 8)}.`);
  if (new Set(Y).size < 2 || Xs.some(x => new Set(x).size < 2)) throw new DataError('Uma das colunas tem o mesmo valor em todos os períodos.');
  const D = [new Array(n).fill(1), ...Xs.map(x => { const m = x.reduce((a, b) => a + b, 0) / n, s = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / n); return x.map(v => (v - m) / s); })];
  const lag = hac ? Math.floor(4 * (n / 100) ** (2 / 9)) : null, all = piece(D, Y, 0, n, null); if (!all) throw new DataError('As variáveis X são combinações umas das outras. Tire uma delas.');
  if (all.ssr <= 1e-20 * Y.reduce((s, v) => s + v * v, 0)) throw new DataError('Ajuste exato: não há erro a testar.');
  const wald = t => {
    const a = piece(D, Y, 0, t, lag), b = piece(D, Y, t, n, lag); if (!a || !b) return null;
    if (!hac) { const s = a.ssr + b.ssr; return s > 0 ? (all.ssr - s) / (s / (n - 2 * p)) : null; }
    const d = a.beta.map((v, j) => v - b.beta[j]), inv = matInv(a.V.map((r, i) => r.map((v, j) => v + b.V[i][j]))); return inv && d.reduce((s, v, i) => s + v * inv[i].reduce((q, u, j) => q + u * d[j], 0), 0);
  };
  const seq = []; let best = null; for (let t = min; t <= n - min; t++) { const w = wald(t); seq.push(w); if (w !== null && (!best || w > best.w)) best = { t, w }; }
  if (!best) throw new DataError('Não foi possível testar: há pouca variação em parte do período.');
  const dist = supDist(p, trim), regime = (a, b) => { const y = Y.slice(a, b), f = Xs.length ? olsFit(Xs.map(x => x.slice(a, b)), y) : { beta: [y.reduce((s, v) => s + v, 0) / y.length] }; return f && { n: b - a, beta: f.beta, fit: y.map((_, i) => f.beta.reduce((s, v, j) => s + v * (j ? Xs[j - 1][a + i] : 1), 0)) }; };
  const out = { n, p, hac: !!hac, lag, trim, first: min, seq, crit: dist[Math.floor(0.95 * dist.length)], sup: { at: best.t, stat: best.w, p: supP(best.w, dist) }, before: regime(0, best.t), after: regime(best.t, n) };
  // quanto o erro de um período carrega o do anterior, já descontada a quebra: perto de 1 há tendência e o teste engana
  const r = [...out.before.fit, ...out.after.fit].map((f, i) => Y[i] - f), r2 = r.reduce((s, v) => s + v * v, 0); out.rho = r2 > 0 ? r.slice(1).reduce((s, v, i) => s + v * r[i], 0) / r2 : 0;
  if (at !== null && at !== '') {
    const t = Number(at); if (!Number.isInteger(t) || t < p + 2 || t > n - p - 2) throw new DataError('A data está perto demais do começo ou do fim da série.');
    const w = wald(t); out.chow = w === null ? null : { at: t, stat: hac ? w : w / p, df1: p, df2: hac ? null : n - 2 * p, p: hac ? 1 - chiCDF(w, p) : fSF(w / p, p, n - 2 * p), before: regime(0, t), after: regime(t, n) };
  }
  // CUSUM dos resíduos do modelo único: sai da faixa quando o erro passa a ter um lado só
  let v = all.ssr; if (hac) for (let l = 1; l <= lag; l++) { let g = 0; for (let i = l; i < n; i++) g += all.e[i] * all.e[i - l]; v += 2 * (1 - l / (lag + 1)) * g; }
  let s = 0, top = 0; const path = Array.from(all.e, e => { s += e; const q = s / Math.sqrt(v); top = Math.max(top, Math.abs(q)); return q; });
  out.cusum = { path, max: top, p: kolmogorov(top), crit: 1.3581 };
  return out;
}

module.exports = { seasonalAdjust, structuralBreak, _internals: { supDist, stlFit } };
