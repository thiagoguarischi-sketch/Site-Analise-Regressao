'use strict';
/**
 * Regressão descontínua (corte): polinômio local com janela de menor erro quadrático e inferência robusta à correção de viés.
 * Calonico, Cattaneo e Titiunik (Econometrica, 2014); janela comum aos dois lados (mserd), variância por vizinhos (J = 3) ou cluster.
 * Desenho nítido ou difuso (razão de saltos). Teste de manipulação pela densidade: Cattaneo, Jansson e Ma (JASA, 2020).
 */
const P = require('./panel');
const { PanelError, _internals: I } = P;
const { prepare, needCol, keyAt, buildMask, compress, encode, gaussInverse, atomColumns, chi2Pvalue } = I;
const { _glm: { cdf, pdf, qnorm } } = require('./glm');
const Z = 1.959963984540054, EPS = Math.sqrt(2.220446049250313e-16);

const KERNELS = { triangular: { k: u => 1 - Math.abs(u), c: 2.576 }, epanechnikov: { k: u => 0.75 * (1 - u * u), c: 2.34 }, uniforme: { k: () => 0.5, c: 1.843 } };
const zp = z => 2 * cdf(-Math.abs(z));

/* ───────── peças ───────── */
// Lado do corte: x ordenado por distância crescente não é preciso; basta x crescente
const slice = (s, h) => { let a = 0, b = s.x.length; while (a < b && Math.abs(s.x[a]) > h) a++; while (b > a && Math.abs(s.x[b - 1]) > h) b--; return { x: s.x.subarray(a, b), D: s.D.map(d => d.subarray(a, b)), g: s.g ? s.g.subarray(a, b) : null }; };
const uniq = v => { let c = v.length ? 1 : 0; for (let i = 1; i < v.length; i++) if (v[i] !== v[i - 1]) c++; return c; };
function basis(x, h, o) { const R = Array.from({ length: o + 1 }, () => new Float64Array(x.length)); for (let i = 0; i < x.length; i++) { const u = x[i] / h; let p = 1; for (let j = 0; j <= o; j++) { R[j][i] = p; p *= u; } } return R; }
function gram(R, w) { const q = R.length; return Array.from({ length: q }, (_, a) => Array.from({ length: q }, (__, b) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * R[a][i] * R[b][i]; return s; })); }
const mul = (M, v) => M.map(r => r.reduce((s, x, j) => s + x * v[j], 0));
const cross = (R, w, y) => R.map(c => { let s = 0; for (let i = 0; i < w.length; i++) s += c[i] * w[i] * y[i]; return s; });
const inv = M => { const v = gaussInverse(M.map(r => Array.from(r)), M.length); if (!v) throw new PanelError('Há poucos valores diferentes perto do corte. Aumente a janela ou reveja a variável.'); return v; };
// Resíduo contra a média dos vizinhos mais próximos em x (ao menos J), com empates tratados em bloco
function nearest(x, y, J) {
  const n = x.length, out = new Float64Array(n), S = new Float64Array(n + 1), last = new Int32Array(n), first = new Int32Array(n);
  for (let i = 0; i < n; i++) { S[i + 1] = S[i] + y[i]; first[i] = i && x[i] === x[i - 1] ? first[i - 1] : i; } for (let i = n - 1; i >= 0; i--) last[i] = i < n - 1 && x[i] === x[i + 1] ? last[i + 1] : i;
  const cap = Math.min(J, n - 1);
  for (let i = 0; i < n; i++) {
    let a = first[i], b = last[i];
    while (b - a < cap) {
      if (a === 0) b = last[b + 1]; else if (b === n - 1) a = first[a - 1]; else {
        const l = x[i] - x[a - 1], r = x[b + 1] - x[i], tol = Math.max(l, r) * EPS;
        if (l - r > tol) b = last[b + 1]; else if (r - l > tol) a = first[a - 1]; else { b = last[b + 1]; a = first[a - 1]; }
      }
    }
    const m = b - a; out[i] = m ? Math.sqrt(m / (m + 1)) * (y[i] - (S[b + 1] - S[a] - y[i]) / m) : 0;
  }
  return out;
}
// Miolo da variância: Σ (r·s)² L L' ou por cluster. L: colunas já com peso; Rs: resíduos de cada variável (Y e, no difuso, T)
function meat(L, Rs, s, g, k, nUse, gUse) {
  const n = L[0].length, q = L.length, r = new Float64Array(n); Rs.forEach((v, j) => { for (let i = 0; i < n; i++) r[i] += s[j] * v[i]; });
  if (!g) return Array.from({ length: q }, (_, a) => Array.from({ length: q }, (__, b) => { let t = 0; for (let i = 0; i < n; i++) t += L[a][i] * L[b][i] * r[i] * r[i]; return t; }));
  const m = new Map(); for (let i = 0; i < n; i++) { let v = m.get(g[i]); if (!v) m.set(g[i], v = new Float64Array(q)); for (let a = 0; a < q; a++) v[a] += L[a][i] * r[i]; }
  const G = gUse || m.size, N = nUse || n, w = N > k && G > 1 ? (N - 1) / (N - k) * G / (G - 1) : NaN;
  return Array.from({ length: q }, (_, a) => Array.from({ length: q }, (__, b) => { let t = 0; for (const v of m.values()) t += v[a] * v[b]; return t * w; }));
}
const sandwich = (B, M, a) => { const v = B[a]; let t = 0; for (let i = 0; i < v.length; i++) for (let j = 0; j < v.length; j++) t += v[i] * M[i][j] * v[j]; return t; };
const weights = (x, h, K) => Float64Array.from(x, v => { const u = v / h; return Math.abs(u) <= 1 ? K.k(u) : 0; });
const trimZero = (d, w) => { let a = 0, b = w.length; while (a < b && !(w[a] > 0)) a++; while (b > a && !(w[b - 1] > 0)) b--; return a === 0 && b === w.length ? [d, w] : [{ x: d.x.subarray(a, b), D: d.D.map(v => v.subarray(a, b)), g: d.g ? d.g.subarray(a, b) : null }, w.subarray(a, b)]; };
const residuals = (d, R, beta) => (d.g ? d.D.map((y, j) => Float64Array.from(y, (v, i) => { let f = 0; for (let k = 0; k < R.length; k++) f += beta[j][k] * R[k][i]; return v - f; })) : d.D.map(y => nearest(d.x, y, 3)));

/* ───────── janela de menor erro quadrático ───────── */
// Constantes de variância e viés da derivada nu num ajuste de ordem o; hV: janela piloto da variância; hB, oB: ajuste do viés
function constants(side, o, nu, oB, hV, hB, K, reg) {
  let d = slice(side, hV), w = weights(d.x, hV, K); [d, w] = trimZero(d, w);
  if (uniq(d.x) < o + 1) return null;
  const R = basis(d.x, hV, o), G = inv(gram(R, w)), beta = d.D.map(y => mul(G, cross(R, w, y))), fac = nu === 0 ? 1 : nu === 1 ? 1 : nu === 2 ? 2 : nu === 3 ? 6 : 24;
  let s = [1]; if (d.D.length > 1) { const y = fac * beta[0][nu] / hV ** nu, t = fac * beta[1][nu] / hV ** nu; s = [1 / t, -y / (t * t)]; }
  const L = R.map(c => c.map((v, i) => v * w[i])), V = sandwich(G, meat(L, residuals(d, R, beta), s, d.g, o + 1), nu);
  const bias = mul(G, cross(R, w, d.x.map(v => (v / hV) ** (o + 1))))[nu];
  let e = slice(side, hB), wB = weights(e.x, hB, K); [e, wB] = trimZero(e, wB);
  if (uniq(e.x) < oB + 1) return null;
  const Rb = basis(e.x, hB, oB), Gb = inv(gram(Rb, wB)), bB = e.D.map(y => mul(Gb, cross(Rb, wB, y))), last = hB ** oB;
  let r = 0; if (reg) { const Lb = Rb.map(c => c.map((v, i) => v * wB[i])); r = 3 * bias * bias * sandwich(Gb, meat(Lb, residuals(e, Rb, bB), s, e.g, oB + 1), oB) / (last * last); }
  return { V: (2 * nu + 1) * hV * V, B: Math.sqrt(2 * (o + 1 - nu)) * bias * bB.reduce((t, b, j) => t + s[j] * b[oB] / last, 0), R: 2 * (o + 1 - nu) * r, rate: 1 / (2 * o + 3) };
}
function bandwidth(L, R, p, K, n) {
  const q = p + 1, all = [...L.x, ...R.x], s = Float64Array.from(all).sort(), N = s.length, q2 = f => { const h = N * f, j = Math.floor(h); return h === j ? (s[j - 1] + s[j]) / 2 : s[j]; };
  const sd = v => { let m = 0; for (const x of v) m += x; m /= v.length; let t = 0; for (const x of v) t += (x - m) ** 2; return Math.sqrt(t / (v.length - 1)); };
  const sx = sd(all), sy = sd([...L.D[0], ...R.D[0]]); if (!(sy > 0)) throw new PanelError('Y não varia perto do corte.');
  const norm = S => ({ x: S.x.map(v => v / sx), D: [S.D[0].map(v => v / sy), ...S.D.slice(1)], g: S.g }), l = norm(L), r = norm(R), uL = uniq(l.x), uR = uniq(r.x), M = uL + uR;
  const dist = (S, k, right) => { let c = 0, a = null; const m = S.x.length; for (let i = 0; i < m; i++) { const v = Math.abs(S.x[right ? i : m - 1 - i]); if (v !== a) { a = v; if (++c === k) return v; } } return a; };
  const rL = Math.abs(l.x[0]), rR = Math.abs(r.x[r.x.length - 1]), top = Math.max(rL, rR);
  let c0 = Math.min(K.c * Math.min(1, (q2(0.75) - q2(0.25)) / sx / 1.349) * M ** -0.2, top), floor = 0;
  if (1 - uL / l.x.length >= 0.2 || 1 - uR / r.x.length >= 0.2) { floor = Math.max(dist(l, Math.min(10, uL), false), dist(r, Math.min(10, uR), true)) * (1 + EPS); c0 = Math.max(c0, floor); } // muitos valores repetidos
  const pick = (a, b, reg, least = 0) => { if (!a || !b) return NaN; const h = ((a.V + b.V) / ((b.B - a.B) ** 2 + (reg ? a.R + b.R : 0))) ** a.rate; return Math.max(Math.min(h, top), least); };
  const d = pick(constants(l, q + 1, q + 1, q + 2, c0, rL * (1 + EPS), K, false), constants(r, q + 1, q + 1, q + 2, c0, rR * (1 + EPS), K, false), false, floor);
  const b = pick(constants(l, q, p + 1, q + 1, c0, d, K, true), constants(r, q, p + 1, q + 1, c0, d, K, true), true);
  const h = pick(constants(l, p, 0, q, c0, b, K, true), constants(r, p, 0, q, c0, b, K, true), true);
  if (!(h > 0) || !(b > 0)) throw new PanelError('Não foi possível escolher a janela: há poucos valores diferentes perto do corte. Digite a janela.');
  return { h: h * sx, b: b * sx };
}

/* ───────── estimação dada a janela ───────── */
function side(S, h, b, p, K) {
  const q = p + 1; let d = slice(S, Math.max(h, b)), wh = weights(d.x, h, K), wb = weights(d.x, b, K); { const m = h > b ? wh : wb, [d2, m2] = trimZero(d, m); if (m2.length !== m.length) { const at = m.findIndex(v => v > 0); wh = wh.subarray(at, at + m2.length); wb = wb.subarray(at, at + m2.length); d = d2; } }
  const inH = d.x.filter((_, i) => wh[i] > 0), inB = d.x.filter((_, i) => wb[i] > 0);
  if (uniq(inH) < p + 1 || uniq(inB) < q + 1) throw new PanelError('Há poucos valores diferentes perto do corte. Aumente a janela ou reveja a variável.');
  const Rq = basis(d.x, h, q), Rp = Rq.slice(0, p + 1), Gp = inv(gram(Rp, wh)), Gq = inv(gram(Rq, wb)), Lp = Rp.map(c => c.map((v, i) => v * wh[i])), ones = new Float64Array(d.x.length).fill(1);
  const bias = cross(Rp, wh, Rq[p + 1]), slope = d.x.map((_, i) => { let t = 0; for (let j = 0; j <= q; j++) t += Gq[p + 1][j] * Rq[j][i]; return t * wb[i]; }), Q = Lp.map((c, j) => c.map((v, i) => v - bias[j] * slope[i]));
  const bp = d.D.map(y => mul(Gp, cross(Rp, wh, y))), bq = d.D.map(y => mul(Gq, cross(Rq, wb, y))), bc = d.D.map(y => mul(Gp, cross(Q, ones, y)));
  const rh = residuals(d, Rp, bp), rb = d.g ? residuals(d, Rq, bq) : rh, gh = d.g ? new Set(d.g.filter((_, i) => wh[i] > 0)).size : 0;
  return { bp, bc, nh: inH.length, nb: inB.length, gh, clusters: d.g ? new Set(d.g).size : 0, V: s => sandwich(Gp, meat(Lp, rh, s, d.g, p + 1, inH.length, gh), 0), Vr: s => sandwich(Gp, meat(Q, rb, s, d.g, q + 1), 0) };
}
function estimate(L, R, h, b, p, K) {
  const l = side(L, h, b, p, K), r = side(R, h, b, p, K), jump = (k, j) => r[k][j][0] - l[k][j][0], line = (est, V) => { const se = Math.sqrt(V), z = est / se; return { est, se, z, p: zp(z), lo: est - Z * se, hi: est + Z * se }; };
  const out = { h, b, n_h: [l.nh, r.nh], clusters: L.g ? [l.gh, r.gh] : null, left: l.bp[0], right: r.bp[0] };
  let s = [1], cl = jump('bp', 0), bc = jump('bc', 0);
  if (L.D.length > 1) {
    const t = jump('bp', 1), tb = jump('bc', 1), y = cl; if (Math.abs(t) < 1e-12) throw new PanelError('A chance de receber o tratamento não muda no corte. O desenho difuso não funciona aqui.');
    s = [1 / t, -y / (t * t)]; cl = y / t; bc = cl - (s[0] * (y - bc) + s[1] * (t - tb));
    out.first = { conv: line(t, l.V([0, 1]) + r.V([0, 1])), rob: line(tb, l.Vr([0, 1]) + r.Vr([0, 1])) };
  }
  out.conv = line(cl, l.V(s) + r.V(s)); out.rob = line(bc, l.Vr(s) + r.Vr(s));
  return out;
}

/* ───────── densidade no corte ───────── */
const mom = k => 1 / ((k + 1) * (k + 2)); // ∫₀¹ (1 − u) uᵏ du
function densityFit(x, n, hl, hr, p, s, Y) { // ajusta a distribuição acumulada; a inclinação é a densidade
  const one = (a, b, h) => {
    const idx = []; for (let i = a; i < b; i++) idx.push(i); const X = Float64Array.from(idx, i => x[i]), w = X.map(v => (1 - Math.abs(v) / h) / h), R = basis(X, h, p), G = gaussInverse(gram(R, w), p + 1);
    return G ? { beta: mul(G, cross(R, w, Float64Array.from(idx, i => Y[i]))), G, R, w, X, h } : null;
  };
  let a = 0, z = n, m = 0; while (a < n && x[a] < -hl) a++; while (z > a && x[z - 1] > hr) z--; while (m < n && x[m] < 0) m++;
  const l = one(a, m, hl), r = one(m, z, hr); if (!l || !r) return null;
  // influência de cada observação (jackknife): soma dos pesos à direita, com empates em bloco
  const tail = (f, from) => { const k = f.X.length, T = f.R.map((c) => { const t = new Float64Array(k); let q = 0; for (let i = k - 1; i >= 0; i--) { t[i] = q / (n - 1); q += c[i] * f.w[i]; } for (let i = 1; i < k; i++) if (f.X[i] === f.X[i - 1]) t[i] = t[i - 1]; return t; }); return T; };
  const Tl = tail(l), Tr = tail(r), lin = (f, T, i, add) => { let v = 0; for (let j = 0; j <= p; j++) v += f.G[1][j] * (T[j][i] + (add ? add[j] : 0)); return v / f.h; };
  const addR = r.R.map(c => c.reduce((t, v, i) => t + v * r.w[i], 0) / (n - 1)); let vl = 0, vr = 0, c = 0;
  for (let i = 0; i < l.X.length; i++) { const u = lin(l, Tl, i); let v = 0; for (let j = 0; j <= p; j++) v += r.G[1][j] * addR[j]; v /= r.h; vl += u * u; vr += v * v; c += u * v; }
  for (let i = 0; i < r.X.length; i++) { const v = lin(r, Tr, i); vr += v * v; }
  return { l: l.beta[1] / hl, r: r.beta[1] / hr, vl, vr, vd: vl + vr - 2 * c, vs: vl + vr + 2 * c, sl: l.beta[s] / hl ** s, sr: r.beta[s] / hr ** s };
}
function density(xs) {
  const x = Float64Array.from(xs).sort(), n = x.length, p = 2, nl = x.findIndex(v => v >= 0), nr = n - nl; if (nl < 30 || nr < 30) return null;
  let mu = 0; for (const v of x) mu += v; mu /= n; let sd = 0; for (const v of x) sd += (v - mu) ** 2; sd = Math.sqrt(sd / (n - 1));
  const z = mu / sd, H2 = z * z - 1, H4 = z ** 4 - 6 * z * z + 3, u = x.filter((v, i) => !i || v !== x[i - 1]), un = u.length, ul = u.findIndex(v => v >= 0), ur = un - ul, top = Math.max(-x[0], x[n - 1]);
  const kth = k => Math.max(-x[nl - Math.min(k, nl)], x[nl + Math.min(k, nr) - 1]), kthU = k => Math.max(-u[ul - Math.min(k, ul)], u[ul + Math.min(k, ur) - 1]);
  // ponto de partida: densidade normal como referência
  let bn = ((2 * p + 1) / 4 / (H4 * H4 * pdf(z)) * 3430865.4551236177795 / n) ** (1 / (2 * p + 5)) * sd, cn = (1 / (2 * p) / (H2 * H2 * pdf(z)) * 548.57142857155463389 / n) ** (1 / (2 * p + 1)) * sd;
  bn = Math.max(Math.min(bn, top), kth(20 + p + 3), kthU(20 + p + 3)); cn = Math.max(Math.min(cn, top), kth(20 + p + 1), kthU(20 + p + 1));
  const Y = new Float64Array(n); for (let i = n - 1; i >= 0; i--) Y[i] = i < n - 1 && x[i] === x[i + 1] ? Y[i + 1] : i / (n - 1);
  const fb = densityFit(x, n, bn, bn, p + 2, p + 1, Y), fc = densityFit(x, n, cn, cn, p, 1, Y); if (!fb || !fc) return null;
  const S = gaussInverse([0, 1, 2].map(i => [0, 1, 2].map(j => mom(i + j))), 3), k = S[1].reduce((t, v, j) => t + v * mom(j + p + 1), 0), Bl = fb.sl * k, Br = fb.sr * k;
  const opt = (V, B) => (n * cn * V / (2 * p) / (B * B) / n) ** (1 / (2 * p + 1)), m0 = 20 + p + 1, lowL = Math.max(-x[nl - Math.min(nl, m0)], -u[ul - Math.min(ul, m0)]), lowR = Math.max(x[nl + Math.min(nr, m0) - 1], u[ul + Math.min(ur, m0) - 1]);
  const hl0 = Math.max(Math.min(opt(fc.vl, Bl), -x[0]), lowL), hr0 = Math.max(Math.min(opt(fc.vr, Br), x[n - 1]), lowR), hd = Math.max(Math.min(opt(fc.vd, Br - Bl), top), lowL, lowR), hs = Math.max(Math.min(opt(fc.vs, Br + Bl), top), lowL, lowR), med = (a, b, c) => [a, b, c].sort((i, j) => i - j)[1];
  const hl = med(hl0, hd, hs), hr = med(hr0, hd, hs), f = densityFit(x, n, hl, hr, p + 1, 1, Y); if (!f) return null;
  const t = (f.r - f.l) / Math.sqrt(f.vd); return { t, p: zp(t), left: f.l, right: f.r, h: [hl, hr] };
}

/* ───────── entrada ───────── */
function estimateRD(dados, params = {}) {
  const ds = prepare(dados, { panel: {} }), num = (nm, what) => { if (!nm) throw new PanelError(`Escolha ${what}.`); const c = needCol(ds, nm); if (!c.num) throw new PanelError(`"${nm}" precisa ser numérica.`); return c.v; };
  const K = KERNELS[params.kernel || 'triangular']; if (!K) throw new PanelError('Núcleo desconhecido.');
  const p = Number(params.p || 1); if (p !== 1 && p !== 2) throw new PanelError('A ordem do polinômio deve ser 1 ou 2.');
  const c = Number(String(params.cutoff ?? '').replace(',', '.')); if (!String(params.cutoff ?? '').trim() || !Number.isFinite(c)) throw new PanelError('Digite o valor do corte.');
  const y0 = num(params.y, 'o resultado (Y)'), x0 = num(params.x, 'a variável do corte'), t0 = params.fuzzy ? num(params.fuzzy, 'o tratamento') : null, cl = params.cluster ? needCol(ds, params.cluster) : null;
  if (params.x === params.y) throw new PanelError('Escolha variáveis diferentes.');
  if (new Set([params.y, params.x, params.fuzzy].filter(Boolean)).size < (params.fuzzy ? 3 : 2)) throw new PanelError('Escolha variáveis diferentes.');
  const below = params.side === 'below', keys = cl ? Array.from({ length: ds.n }, (_, i) => keyAt(cl, i)) : null;
  // lado tratado sempre à direita de zero; a linha exatamente no corte recebe o tratamento
  const split = (xv, vars, from = -Infinity, to = Infinity, cut = c) => {
    const mask = buildMask(ds.n, [xv, ...vars], keys ? [keys] : [], null), idx = []; for (let i = 0; i < ds.n; i++) if (mask.keep[i]) { const u = below ? cut - xv[i] : xv[i] - cut; if (u >= from && u < to) idx.push([u, i]); }
    idx.sort((a, b) => a[0] - b[0]); const at = idx.findIndex(v => v[0] >= 0), k = at < 0 ? idx.length : at, code = keys ? new Map() : null, cd = i => { const v = keys[i]; if (!code.has(v)) code.set(v, code.size); return code.get(v); };
    const mk = a => ({ x: Float64Array.from(a, v => v[0]), D: vars.map(w => Float64Array.from(a, v => w[v[1]])), g: keys ? Int32Array.from(a, v => cd(v[1])) : null });
    return [mk(idx.slice(0, k)), mk(idx.slice(k)), idx.length];
  };
  const min = p + 4, few = (L, R) => uniq(L.x) < min || uniq(R.x) < min;
  const vars = t0 ? [y0, t0] : [y0], [L, R, n] = split(x0, vars);
  if (!L.x.length || !R.x.length) throw new PanelError(`Todas as linhas estão do mesmo lado de ${c}. Confira o corte.`);
  if (few(L, R)) throw new PanelError(`Há poucos valores diferentes de "${params.x}" em um dos lados do corte (${uniq(L.x)} e ${uniq(R.x)}).`);
  const vary = v => v.some(a => a !== v[0]);
  // Difuso com cumprimento perfeito de um lado: a janela sai do salto de Y (regra do rdrobust)
  const forBw = (l, r) => (l.D.length > 1 && (!vary(l.D[1]) || !vary(r.D[1])) ? [{ ...l, D: [l.D[0]] }, { ...r, D: [r.D[0]] }] : [l, r]);
  if (t0 && !vary([...L.D[1], ...R.D[1]])) throw new PanelError(`"${params.fuzzy}" tem o mesmo valor em toda a amostra.`);
  const raw = params.h, auto = raw === null || raw === undefined || String(raw).trim() === '', H = auto ? null : Number(String(raw).replace(',', '.'));
  if (!auto && !(H > 0)) throw new PanelError('A janela deve ser um número maior que zero.');
  const bw = auto ? bandwidth(...forBw(L, R), p, K) : { h: H, b: H }, main = estimate(L, R, bw.h, bw.b, p, K);
  const out = { method: 'rd', y: params.y, x: params.x, cutoff: c, side: below ? 'below' : 'above', fuzzy: params.fuzzy || null, kernel: params.kernel || 'triangular', order: p, auto, n, n_side: [L.x.length, R.x.length], unique: [uniq(L.x), uniq(R.x)], missing: ds.n - n, cluster: params.cluster || null, ...main, warnings: [] };
  if (Math.max(1 - out.unique[0] / L.x.length, 1 - out.unique[1] / R.x.length) >= 0.2) out.warnings.push(`"${params.x}" tem muitos valores repetidos. O método foi feito para uma variável contínua: leia com cuidado.`);
  if (Math.min(...out.n_h) < 30) out.warnings.push('Há menos de 30 linhas em um dos lados da janela. O resultado é pouco preciso.');
  if (out.clusters && Math.min(...out.clusters) < 10) out.warnings.push('Há menos de 10 clusters em um dos lados da janela. O erro-padrão é pouco confiável.');
  if (out.first && out.first.rob.z ** 2 < 10) out.warnings.push('O salto na chance de tratamento é fraco (F < 10). O efeito difuso fica pouco confiável.');
  const attempt = f => { try { return f(); } catch (e) { if (e instanceof PanelError) return null; throw e; } };
  // outras janelas, na mesma proporção h/b
  out.sensitivity = [0.5, 0.75, 1, 1.25, 1.5, 2].map(k => { const r = attempt(() => estimate(L, R, bw.h * k, bw.b * k, p, K)); return r && { k, h: r.h, n_h: r.n_h, conv: r.conv, rob: r.rob }; }).filter(Boolean);
  // cortes falsos: mediana de cada lado, só com os dados daquele lado
  const med = v => v[v.length >> 1]; out.placebo = [[L, -1], [R, 1]].map(([S]) => { const m = med(S.x); return attempt(() => { const a = split(x0, [y0], S === L ? -Infinity : 0, S === L ? 0 : Infinity), T = S === L ? a[0] : a[1], k = T.x.findIndex(v => v >= m), part = (i, j) => ({ x: T.x.slice(i, j).map(v => v - m), D: [T.D[0].slice(i, j)], g: T.g ? T.g.slice(i, j) : null }), l = part(0, k), r = part(k, T.x.length); if (few(l, r)) return null; const w = bandwidth(l, r, p, K), e = estimate(l, r, w.h, w.b, p, K); return { cutoff: below ? c - m : c + m, h: w.h, conv: e.conv, rob: e.rob }; }); }).filter(Boolean);
  // características que não deveriam saltar no corte
  out.balance = (params.covs || []).slice(0, 20).filter(v => v !== params.y && v !== params.x && v !== params.fuzzy).flatMap(nm => atomColumns(ds, needCol(ds, nm).num ? nm : `i.${nm}`).slice(0, 12).map(col => { const r = attempt(() => { const [l, rr] = split(x0, [col.v]); if (few(l, rr)) return null; const w = bandwidth(l, rr, p, K), e = estimate(l, rr, w.h, w.b, p, K); return { name: col.name, h: w.h, conv: e.conv, rob: e.rob }; }); return r || { name: col.name, h: null }; }));
  out.density = density([...L.x, ...R.x]);
  // gráfico: médias em faixas iguais e o ajuste dentro da janela
  const lim = Math.min(Math.max(-L.x[0], R.x[R.x.length - 1]), Math.max(bw.h * 3, 0)), back = v => (below ? c - v : c + v), bins = [];
  for (const [S, sg] of [[L, -1], [R, 1]]) { const B = Array.from({ length: 20 }, () => [0, 0, 0, 0]); for (let i = 0; i < S.x.length; i++) { const a = Math.abs(S.x[i]); if (a > lim) continue; const k = Math.min(19, Math.floor(a / lim * 20)); B[k][0]++; B[k][1] += S.x[i]; B[k][2] += S.D[0][i]; if (t0) B[k][3] += S.D[1][i]; } B.forEach(b => { if (b[0]) bins.push({ x: back(b[1] / b[0]), y: b[2] / b[0], t: t0 ? b[3] / b[0] : null, n: b[0], side: sg }); }); }
  const poly = (b, s) => Array.from({ length: 21 }, (_, i) => { const u = s * i / 20; return { x: back(u * bw.h), y: b.reduce((t, v, j) => t + v * u ** j, 0) }; });
  out.plot = { bins, left: poly(main.left, -1), right: poly(main.right, 1), lim }; delete out.left; delete out.right;
  return out;
}
module.exports = { estimateRD, _rd: { density, bandwidth } };
