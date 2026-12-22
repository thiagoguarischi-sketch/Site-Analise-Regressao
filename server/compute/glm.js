'use strict';
/**
 * Modelos não lineares e regressão quantílica do construtor.
 *   logit, probit, poisson, nbreg (NB2): Newton em η com efeitos fixos absorvidos (como ppmlhdfe e fixest)
 *   tobit: máxima verossimilhança na parametrização de Olsen (β/σ, 1/σ), que é côncava
 *   qreg: ponto interior de Frisch-Newton (Portnoy e Koenker, 1997)
 *
 * Erros-padrão da máxima verossimilhança: Hessiana observada; robustos n/(n−1); cluster G/(G−1); distribuição z
 * (convenção do Stata). Com pesos, os clássicos não valem e viram robustos.
 */
const P = require('./panel');
const { PanelError, parseFormula, _internals: I } = P;
const { LIMITS, dot, qrDecompose, invUpperFromCols, gaussInverse, symMatMul, makePSD, encode, absorbInPlace, tCrit, tPvalue, chi2Pvalue, lgamma, compress, buildMask, atomColumns, regressorColumns, prepare, groupKeys, unitMean } = I;

const FAMILY = { logit: 1, probit: 1, poisson: 1, nbreg: 1, tobit: 1, qreg: 1 };

/* ───────── funções especiais ───────── */
const pdf = x => Math.exp(-0.5 * x * x) / 2.5066282746310002;
// Φ(x) com precisão relativa também nas caudas (West, 2005)
function cdf(x) {
  const z = Math.abs(x);
  let c = 0;
  if (z <= 37) {
    const e = Math.exp(-z * z / 2);
    if (z < 7.07106781186547) {
      const a = ((((((3.52624965998911e-2 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z + 112.079291497871) * z + 221.213596169931) * z + 220.206867912376);
      const b = (((((((8.83883476483184e-2 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z + 296.564248779674) * z + 637.333633378831) * z + 793.826512519948) * z + 440.413735824752);
      c = e * a / b;
    } else c = e / (z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))) / 2.506628274631;
  }
  return x > 0 ? 1 - c : c;
}
const lcdf = x => (x > -35 ? Math.log(cdf(x)) : -0.5 * x * x - Math.log(-x) - 0.918938533204673 + Math.log1p(-1 / (x * x)));
const mills = x => (x > -35 ? pdf(x) / cdf(x) : -x - 1 / x); // φ/Φ
const zP = z => (Number.isFinite(z) ? Math.min(1, 2 * cdf(-Math.abs(z))) : NaN);
function qnorm(p) { // Acklam + um passo de Halley
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  let x;
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  else if (p > 1 - 0.02425) return -qnorm(1 - p);
  else { const q = p - 0.5, r = q * q; x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  const e = cdf(x) - p, u = e / pdf(x);
  return x - u / (1 + x * u / 2);
}
function digamma(x) { let r = 0; while (x < 8) { r -= 1 / x; x++; } const f = 1 / (x * x); return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132)))); }
function trigamma(x) { let r = 0; while (x < 8) { r += 1 / (x * x); x++; } const f = 1 / (x * x); return r + 1 / x + f / 2 + f / x * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30))); }

/* ───────── famílias: por observação, ll, s = dll/dη, h = −d²ll/dη² ───────── */
const log1pexp = x => (x > 35 ? x : x < -35 ? Math.exp(x) : Math.log1p(Math.exp(x)));
const FAM = {
  logit: { mu: e => 1 / (1 + Math.exp(-e)), at: (y, e) => { const p = 1 / (1 + Math.exp(-e)); return [y * e - log1pexp(e), y - p, p * (1 - p)]; } },
  probit: { mu: cdf, at: (y, e) => { const q = 2 * y - 1, a = q * e, l = mills(a); return [y === 0 || y === 1 ? lcdf(a) : NaN, q * l, l * (l + a)]; } },
  poisson: { mu: Math.exp, at: (y, e) => { const m = Math.exp(e); return [y * e - m - lgamma(y + 1), y - m, m]; } },
  nbreg: { mu: Math.exp, at: (y, e, r) => { const m = Math.exp(e); return [lgamma(y + r) - lgamma(r) - lgamma(y + 1) - r * Math.log1p(m / r) + y * (e - Math.log(r + m)), (y - m) * r / (r + m), m * r * (r + y) / ((r + m) ** 2)]; } },
};

function solveLS(cols, z) { // MQO por QR
  const { Q, Rcols } = qrDecompose(cols), qz = Q.map(q => dot(q, z)), { inv } = invUpperFromCols(Rcols), p = Q.length;
  return Array.from({ length: p }, (_, i) => { let s = 0; for (let j = i; j < p; j++) s += inv[i][j] * qz[j]; return s; });
}

/* Maximiza em η = offset + Xβ + efeitos fixos, com o parâmetro r da NB fixo */
function newton(fam, D, start, r) {
  const { y, X, fe, w, off, n } = D, W = i => (w ? w[i] : 1);
  const total = eta => { let l = 0; for (let i = 0; i < n; i++) l += W(i) * fam.at(y[i], eta[i], r)[0]; return l; };
  let eta = Float64Array.from(start), ll = -Infinity, b = [], done = false;
  for (let it = 0; it < 200; it++) {
    const g = new Float64Array(n), z = new Float64Array(n);
    for (let i = 0; i < n; i++) { const [, s, h] = fam.at(y[i], eta[i], r), hh = Math.max(h, 1e-14); g[i] = W(i) * hh; z[i] = eta[i] - off[i] + s / hh; }
    const zt = Float64Array.from(z), Xt = X.map(c => Float64Array.from(c));
    if (fe.length) [zt, ...Xt].forEach(c => absorbInPlace(c, fe, g));
    const sg = g.map(Math.sqrt), sc = c => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = c[i] * sg[i]; return o; };
    if (Xt.length) { b = solveLS(Xt.map(sc), sc(zt)); if (b.length < X.length) throw new PanelError('separa'); } // coluna perdida: ajuste degenerado
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) { let e = zt[i]; for (let j = 0; j < Xt.length; j++) e -= b[j] * Xt[j][i]; next[i] = off[i] + z[i] - e; }
    let t = 1, l2, cand;
    for (let k = 0; k < 40; k++, t /= 2) { cand = new Float64Array(n); for (let i = 0; i < n; i++) cand[i] = eta[i] + t * (next[i] - eta[i]); l2 = total(cand); if (Number.isFinite(l2) && (it === 0 || l2 >= ll - 1e-10 * (Math.abs(ll) + 1))) break; } // o ponto de partida vem dos dados, fora do modelo: o 1º passo não se compara com ele
    let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(cand[i] - eta[i]));
    const small = it > 0 && Math.abs(l2 - ll) <= 1e-12 * (Math.abs(ll) + 1);
    eta = cand; ll = l2;
    if (mx < 1e-8 || (small && mx < 1e-6)) { done = true; break; }
    if (small && mx > 0.5) throw new PanelError('separa'); // η cresce sem ganho de verossimilhança
  }
  return { eta, ll, b, done };
}

/* ───────── covariância ───────── */
// scores: colunas n×q já com pesos; bread: inverso da Hessiana
function covariance(kind, bread, scores, clKeys, n, ssc) {
  const q = bread.length;
  if (kind === 'iid') return { V: bread, type: 'iid', clusters: [] };
  const outer = rows => { const M = Array.from({ length: q }, () => new Float64Array(q)), m = rows[0].length; for (let a = 0; a < q; a++) for (let c = a; c < q; c++) { let s = 0; for (let i = 0; i < m; i++) s += rows[a][i] * rows[c][i]; M[a][c] = s; M[c][a] = s; } return M; };
  const sand = (M, f) => symMatMul(symMatMul(bread, M, q), bread, q).map(r => Array.from(r, x => x * f));
  if (!clKeys.length) return { V: sand(outer(scores), ssc.hc), type: 'hc1', clusters: [] };
  const cl = clKeys.map(c => ({ name: c.name, ...encode(c.keys) }));
  for (const c of cl) if (c.G < 2) throw new PanelError(`Cluster "${c.name}" tem apenas 1 grupo.`);
  const G = Math.min(...cl.map(c => c.G)), f = G / (G - 1);
  const by = c => sand(outer(scores.map(s => { const o = new Float64Array(c.G); for (let i = 0; i < n; i++) o[c.codes[i]] += s[i]; return o; })), f);
  let V = by(cl[0]);
  if (cl.length === 2) {
    const V2 = by(cl[1]), V12 = by(encode(clKeys[0].keys.map((k, i) => `${k}\u0002${clKeys[1].keys[i]}`)));
    V = makePSD(V.map((r, i) => r.map((x, j) => x + V2[i][j] - V12[i][j])), q).V;
  }
  return { V, type: cl.length === 1 ? 'cluster' : 'cluster2', clusters: cl.map(c => ({ name: c.name, groups: c.G })) };
}
const inverse = (H, msg) => { const v = gaussInverse(H.map(r => Array.from(r)), H.length); if (!v || v.some((r, i) => !(r[i] > 0))) throw new PanelError(msg || 'A matriz de informação é singular. Retire variáveis redundantes ou categorias raras.'); return v; };

/* ───────── logit, probit, Poisson, binomial negativa ───────── */
function fitGLM(name, D, kind, clKeys) {
  const fam = FAM[name], { y, X, fe, w, off, n } = D, W = i => (w ? w[i] : 1);
  let m = 0; for (let i = 0; i < n; i++) m += W(i) * y[i]; m /= n;
  const start = Float64Array.from(y, (v, i) => (name === 'logit' ? Math.log((v + 0.5) / (1.5 - v)) : name === 'probit' ? (v ? 0.6 : -0.6) : Math.log((v + m) / 2) * 0.9 + 0.1 * (Math.log(m) + off[i])));
  let r = null, R = newton(name === 'nbreg' ? FAM.poisson : fam, D, start), poissonLL = R.ll, noDisp = false;
  if (name === 'nbreg') {
    // chute de momentos e, depois, alternância entre α e η
    let a = 0, b = 0; for (let i = 0; i < n; i++) { const mu = Math.exp(R.eta[i]); a += W(i) * ((y[i] - mu) ** 2 - y[i]); b += W(i) * mu * mu; }
    r = 1 / Math.max(a / b, 1e-3);
    for (let it = 0; it < 200; it++) {
      const old = r;
      let lr = Math.log(r);
      for (let k = 0; k < 60; k++) {
        const v = Math.exp(lr); let g = 0, h = 0;
        for (let i = 0; i < n; i++) { const mu = Math.exp(R.eta[i]), q = v + mu; g += W(i) * (digamma(y[i] + v) - digamma(v) - Math.log1p(mu / v) + 1 - (v + y[i]) / q); h += W(i) * (trigamma(y[i] + v) - trigamma(v) + 1 / v - 2 / q + (v + y[i]) / (q * q)); }
        const g1 = g * v, h1 = h * v * v + g1; let st = h1 < 0 ? -g1 / h1 : Math.sign(g1); st = Math.max(-1.5, Math.min(1.5, st)); lr += st;
        if (Math.abs(st) < 1e-11 || lr > 16) break;
      }
      r = Math.exp(lr);
      if (lr > 15) { noDisp = true; r = Math.exp(15); }
      R = newton(fam, D, R.eta, r);
      if (noDisp || Math.abs(Math.log(r / old)) < 1e-10) break;
    }
  }
  if (!R.done && name !== 'poisson' && name !== 'nbreg' && R.eta.some(e => Math.abs(e) > (name === 'logit' ? 12 : 5))) throw new PanelError('separa');
  if (!R.done) throw new PanelError('O modelo não convergiu. Verifique separação perfeita, valores extremos ou variáveis demais.');
  const { eta } = R, s = new Float64Array(n), h = new Float64Array(n);
  for (let i = 0; i < n; i++) { const o = fam.at(y[i], eta[i], r); s[i] = W(i) * o[1]; h[i] = W(i) * o[2]; }
  if (name === 'logit' || name === 'probit') { let deg = 0; for (let i = 0; i < n; i++) deg += Math.abs(eta[i]) > (name === 'logit' ? 16 : 7); if (deg > n * 0.2) throw new PanelError('separa'); }
  const Xt = X.map(c => Float64Array.from(c)), p = X.length; if (fe.length) Xt.forEach(c => absorbInPlace(c, fe, h));
  const H = Array.from({ length: p }, () => new Float64Array(p));
  for (let a = 0; a < p; a++) for (let c = a; c < p; c++) { let t = 0; for (let i = 0; i < n; i++) t += h[i] * Xt[a][i] * Xt[c][i]; H[a][c] = t; H[c][a] = t; }
  const scores = Xt.map(c => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = c[i] * s[i]; return o; });
  let extra = null;
  if (name === 'nbreg' && !noDisp) { // α entra na Hessiana junto com β (os efeitos fixos já saíram por projeção)
    const al = 1 / r, z = new Float64Array(n), sa = new Float64Array(n); let A = 0;
    for (let i = 0; i < n; i++) {
      const mu = Math.exp(eta[i]), q = r + mu, lr1 = digamma(y[i] + r) - digamma(r) - Math.log1p(mu / r) + 1 - (r + y[i]) / q, lr2 = trigamma(y[i] + r) - trigamma(r) + 1 / r - 2 / q + (r + y[i]) / (q * q);
      sa[i] = -W(i) * r * r * lr1; A -= W(i) * (r ** 4 * lr2 + 2 * r ** 3 * lr1);
      z[i] = W(i) * r * r * (y[i] - mu) * mu / (q * q) / h[i]; // −d²ll/dηdα ÷ h
    }
    const zt = Float64Array.from(z); if (fe.length) absorbInPlace(zt, fe, h);
    if (fe.length) for (let i = 0; i < n; i++) { A -= h[i] * (z[i] * z[i] - zt[i] * zt[i]); sa[i] -= s[i] * (z[i] - zt[i]); }
    const cross = Xt.map(c => { let t = 0; for (let i = 0; i < n; i++) t += h[i] * c[i] * zt[i]; return t; });
    cross.forEach((v, j) => { H[j] = Float64Array.from([...H[j], v]); }); H.push(Float64Array.from([...cross, A])); scores.push(sa);
    extra = { alpha: al };
  }
  const cov = covariance(kind, inverse(H), scores, clKeys, n, { hc: n / (n - 1) });
  if (extra) extra.alpha_se = Math.sqrt(cov.V[p][p]);
  else if (noDisp) extra = { alpha: 0, alpha_se: null };
  return { b: R.b, eta, ll: R.ll, cov, extra, poissonLL, mu: eta.map(fam.mu) };
}

/* ───────── Tobit ───────── */
function fitTobit(D, lo, hi, kind, clKeys) {
  const { y, X, w, n } = D, p = X.length, q = p + 1, W = i => (w ? w[i] : 1);
  const state = Uint8Array.from(y, v => (lo !== null && v <= lo ? 1 : hi !== null && v >= hi ? 2 : 0));
  const un = state.filter(v => !v).length;
  if (un < q + 1) throw new PanelError('Há poucas observações fora dos limites para estimar o Tobit.');
  const b0 = solveLS(X, y); let ss = 0; for (let i = 0; i < n; i++) { let e = y[i]; for (let j = 0; j < p; j++) e -= b0[j] * X[j][i]; ss += e * e; }
  let th = 1 / Math.sqrt(ss / n || 1), d = b0.map(v => v * th);
  // por observação: a = argumento, v = da/d(δ,θ): (−x, y) livre · (−x, L) à esquerda · (x, −U) à direita
  const pass = (d1, t1, full) => {
    let ll = 0; const g = new Float64Array(q), H = full && Array.from({ length: q }, () => new Float64Array(q)), S = full && Array.from({ length: q }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      let xb = 0; for (let j = 0; j < p; j++) xb += d1[j] * X[j][i];
      const st = state[i], sg = st === 2 ? 1 : -1, c = st === 0 ? y[i] : st === 1 ? lo : -hi, a = sg * xb + t1 * c; let ga, m;
      if (!st) { ll += W(i) * (Math.log(t1) - 0.918938533204673 - 0.5 * a * a); ga = -a; m = 1; } else { const l = mills(a); ll += W(i) * lcdf(a); ga = l; m = l * (l + a); }
      if (!full) continue;
      for (let j = 0; j < q; j++) {
        const vj = j < p ? sg * X[j][i] : c, sj = W(i) * (ga * vj + (j === p && !st ? 1 / t1 : 0)); g[j] += sj; S[j][i] = sj;
        for (let k = j; k < q; k++) H[j][k] += W(i) * m * vj * (k < p ? sg * X[k][i] : c);
      }
      if (!st) H[p][p] += W(i) / (t1 * t1);
    }
    if (full) for (let j = 0; j < q; j++) for (let k = 0; k < j; k++) H[j][k] = H[k][j];
    return { ll, g, H, S };
  };
  let ok = false;
  for (let it = 0; it < 200; it++) {
    const c = pass(d, th, true), inv = inverse(c.H), st = inv.map(r => r.reduce((s, v, k) => s + v * c.g[k], 0)); let t = 1;
    while (th + t * st[p] <= 0) t /= 2;
    for (let k = 0; k < 40; k++, t /= 2) if (pass(d.map((v, j) => v + t * st[j]), th + t * st[p]).ll >= c.ll - 1e-10 * (Math.abs(c.ll) + 1)) break;
    d = d.map((v, j) => v + t * st[j]); th += t * st[p];
    if (st.every((v, j) => Math.abs(t * v) < 1e-9 * (1 + Math.abs(j < p ? d[j] : th)))) { ok = true; break; }
  }
  if (!ok) throw new PanelError('O modelo não convergiu. Verifique separação perfeita, valores extremos ou variáveis demais.');
  const c = pass(d, th, true), V0 = covariance(kind, inverse(c.H), c.S, clKeys, n, { hc: n / (n - 1) });
  // β = δ/θ e σ = 1/θ, pelo método delta
  const J = Array.from({ length: q }, (_, i) => Array.from({ length: q }, (__, k) => (i < p ? (k === i ? 1 / th : k === p ? -d[i] / (th * th) : 0) : k === p ? -1 / (th * th) : 0)));
  const JV = J.map(r => V0.V.map((_, k) => r.reduce((s, v, m) => s + v * V0.V[m][k], 0))), V = JV.map(r => J.map(j => r.reduce((s, v, m) => s + v * j[m], 0)));
  return { b: d.map(v => v / th), ll: c.ll, cov: { ...V0, V }, extra: { sigma: 1 / th, sigma_se: Math.sqrt(V[p][p]), censored_lo: state.filter(v => v === 1).length, censored_hi: state.filter(v => v === 2).length, lower: lo, upper: hi } };
}

/* ───────── quantílica ───────── */
// Dual de min Σ ρτ(y − Xb): max y'x s.a. X'x = X'a, 0 ≤ x ≤ 1. X: colunas; devolve b.
function frischNewton(X, y, tau) {
  const n = y.length, p = X.length, x = new Float64Array(n).fill(1 - tau), s = new Float64Array(n).fill(tau), c = Float64Array.from(y, v => -v);
  const rhsb = X.map(col => { let t = 0; for (let i = 0; i < n; i++) t += col[i] * (1 - tau); return t; });
  let b = solveLS(X, c);
  const fitv = v => { const o = new Float64Array(n); for (let j = 0; j < p; j++) for (let i = 0; i < n; i++) o[i] += v[j] * X[j][i]; return o; };
  const z = new Float64Array(n), w = new Float64Array(n); { const f = fitv(b); let m = 0; for (let i = 0; i < n; i++) m += Math.abs(c[i] - f[i]) / n; for (let i = 0; i < n; i++) { const r = c[i] - f[i]; z[i] = Math.max(r, 0) + 0.1 * m + 1e-300; w[i] = z[i] - r; } } // z − w = resíduo do dual
  const gapf = () => { let g = 0; for (let i = 0; i < n; i++) g += c[i] * x[i] + w[i]; return g - b.reduce((t, v, j) => t + v * rhsb[j], 0); };
  const bound = (v, d) => { let m = 1e20; for (let i = 0; i < n; i++) if (d[i] < 0) m = Math.min(m, -v[i] / d[i]); return m; };
  let scale = 0; for (let i = 0; i < n; i++) scale += Math.abs(y[i]);
  const tol = 1e-12 * (scale + 1e-300);
  for (let it = 0; it < 120 && gapf() > tol; it++) {
    const q = new Float64Array(n), r = new Float64Array(n), sq = new Float64Array(n);
    for (let i = 0; i < n; i++) { q[i] = 1 / (z[i] / x[i] + w[i] / s[i]); r[i] = z[i] - w[i]; sq[i] = Math.sqrt(q[i]); }
    const A = X.map(col => col.map((v, i) => v * sq[i])), step = (rh) => solveLS(A, rh);
    const rh = r.map((v, i) => v * sq[i]); let dy = step(rh); if (dy.length < p) break;
    let f = fitv(dy); const dx = new Float64Array(n), dz = new Float64Array(n), dw = new Float64Array(n), ds = new Float64Array(n);
    for (let i = 0; i < n; i++) { dx[i] = q[i] * (f[i] - r[i]); ds[i] = -dx[i]; dz[i] = -z[i] * (1 + dx[i] / x[i]); dw[i] = -w[i] * (1 + ds[i] / s[i]); }
    const limits = () => [Math.min(1, 0.9995 * Math.min(bound(x, dx), bound(s, ds))), Math.min(1, 0.9995 * Math.min(bound(w, dw), bound(z, dz)))];
    let [fp, fd] = limits();
    if (Math.min(fp, fd) < 1) {
      let mu = 0, g = 0; for (let i = 0; i < n; i++) { mu += z[i] * x[i] + w[i] * s[i]; g += (z[i] + fd * dz[i]) * (x[i] + fp * dx[i]) + (w[i] + fd * dw[i]) * (s[i] + fp * ds[i]); }
      mu = mu * (g / mu) ** 3 / (2 * n);
      const xi = new Float64Array(n), k = new Float64Array(n), dsdw = new Float64Array(n), dxdz = new Float64Array(n);
      for (let i = 0; i < n; i++) { dxdz[i] = dx[i] * dz[i] / x[i]; dsdw[i] = ds[i] * dw[i] / s[i]; xi[i] = mu * (1 / x[i] - 1 / s[i]); k[i] = rh[i] + sq[i] * (dxdz[i] - dsdw[i] - xi[i]); }
      dy = step(k); if (dy.length < p) break; f = fitv(dy);
      for (let i = 0; i < n; i++) { dx[i] = q[i] * (f[i] + xi[i] - r[i] - dxdz[i] + dsdw[i]); ds[i] = -dx[i]; dz[i] = mu / x[i] - z[i] - z[i] * dx[i] / x[i] - dxdz[i]; dw[i] = mu / s[i] - w[i] - w[i] * ds[i] / s[i] - dsdw[i]; }
      [fp, fd] = limits();
    }
    for (let i = 0; i < n; i++) { x[i] += fp * dx[i]; s[i] += fp * ds[i]; z[i] += fd * dz[i]; w[i] += fd * dw[i]; }
    b = b.map((v, j) => v + fd * dy[j]);
  }
  b = b.map(v => -v);
  // a solução ótima passa por p pontos: resolve o sistema exato nos p resíduos menores, se não piorar
  const loss = v => { const f = fitv(v); let t = 0; for (let i = 0; i < n; i++) { const e = y[i] - f[i]; t += e * (tau - (e < 0 ? 1 : 0)); } return t; };
  const f = fitv(b), near = Array.from(y, (v, i) => [Math.abs(v - f[i]), i]).sort((m, k) => m[0] - k[0]).slice(0, p).map(k => k[1]);
  const inv = gaussInverse(near.map(i => X.map(col => col[i])), p);
  if (inv) { const e = inv.map(r => r.reduce((t, v, k) => t + v * y[near[k]], 0)); if (e.every(Number.isFinite) && loss(e) <= loss(b) * (1 + 1e-12)) b = e; }
  return { b, loss: loss(b) };
}
const iqr = v => { const s = Float64Array.from(v).sort(), q = t => { const h = (s.length - 1) * t, a = Math.floor(h); return s[a] + (h - a) * ((s[a + 1] ?? s[a]) - s[a]); }; return q(0.75) - q(0.25); };
function fitQuantile(D, tau, kind, clKeys) {
  const { y, X, w, n } = D, p = X.length, W = i => (w ? w[i] : 1), wt = c => (w ? c.map((v, i) => v * w[i]) : c);
  const { b, loss } = frischNewton(X.map(wt), wt(y), tau);
  const e = new Float64Array(n); for (let i = 0; i < n; i++) { e[i] = y[i]; for (let j = 0; j < p; j++) e[i] -= b[j] * X[j][i]; }
  const zq = qnorm(tau), hs = n ** (-1 / 3) * qnorm(0.975) ** (2 / 3) * (1.5 * pdf(zq) ** 2 / (2 * zq * zq + 1)) ** (1 / 3); // Hall-Sheather
  let h = hs; while (tau - h <= 0 || tau + h >= 1) h /= 2;
  const width = qnorm(tau + h) - qnorm(tau - h), sd = v => { let m = 0; for (const x of v) m += x; m /= v.length; let t = 0; for (const x of v) t += (x - m) ** 2; return t; };
  const XX = g => { const M = Array.from({ length: p }, () => new Float64Array(p)); for (let a = 0; a < p; a++) for (let c = a; c < p; c++) { let t = 0; for (let i = 0; i < n; i++) t += g(i) * X[a][i] * X[c][i]; M[a][c] = t; M[c][a] = t; } return M; };
  let cov;
  if (kind === 'iid') { // densidade única em zero, núcleo de Epanechnikov (Koenker-Bassett)
    const bw = Math.min(Math.sqrt(sd(y) / n), iqr(e) / 1.34) * width; let f = 0;
    for (let i = 0; i < n; i++) { const u = e[i] / bw; if (Math.abs(u) <= 1) f += 0.75 * (1 - u * u); }
    f /= n * bw; if (!(f > 0)) throw new PanelError('Não foi possível estimar a densidade dos resíduos. Use erros robustos ou outro quantil.');
    cov = { V: inverse(XX(() => 1)).map(r => Array.from(r, v => v * tau * (1 - tau) / (f * f))), type: 'iid', clusters: [] };
  } else { // densidade por observação, núcleo gaussiano (Powell; quantreg se = "ker")
    const bw = Math.min(Math.sqrt(sd(e) / (n - 1)), iqr(e) / 1.34) * width;
    const bread = inverse(XX(i => W(i) * pdf(e[i] / bw) / bw), 'Não foi possível estimar a densidade dos resíduos. Use erros clássicos ou outro quantil.');
    if (clKeys.length) cov = covariance('cluster', bread, X.map(c => Float64Array.from(c, (v, i) => W(i) * v * (tau - (e[i] < 0 ? 1 : 0)))), clKeys, n, { hc: 1 });
    else cov = { V: symMatMul(symMatMul(bread, XX(i => W(i) * W(i) * tau * (1 - tau)), p), bread, p), type: 'hc1', clusters: [] };
  }
  const null1 = frischNewton([wt(new Float64Array(n).fill(1))], wt(y), tau).loss;
  return { b, cov, extra: { tau, pseudo_r2: null1 > 0 ? 1 - loss / null1 : null } };
}

/* ───────── entrada pública ───────── */
function auc(y, s) {
  const ix = Array.from(s, (_, i) => i).sort((a, b) => s[a] - s[b]); let r = 0, n1 = 0;
  for (let i = 0; i < ix.length;) { let j = i; while (j < ix.length && s[ix[j]] === s[ix[i]]) j++; for (let k = i; k < j; k++) if (y[ix[k]] === 1) { r += (i + j + 1) / 2; n1++; } i = j; }
  return (r - n1 * (n1 + 1) / 2) / (n1 * (ix.length - n1));
}
const NAMES = { logit: 'Logit', probit: 'Probit', poisson: 'Poisson', nbreg: 'Binomial negativa', tobit: 'Tobit', qreg: 'Quantílica' };

const estimateGLM = (dados, params) => I.stripPrivate(glmFull(dados, params));
function glmFull(dados, params = {}) {
  const name = params.family;
  if (!Object.prototype.hasOwnProperty.call(FAMILY, name)) throw new PanelError('Tipo de modelo desconhecido.');
  const ds = prepare(dados, params), f = parseFormula(params.formula);
  if (f.terms.some(t => /^\(.*~.*\)$/.test(t))) throw new PanelError('Instrumentos só estão disponíveis no modelo linear.');
  if (f.fe.length && (name === 'tobit' || name === 'qreg')) throw new PanelError(`${NAMES[name]} não aceita efeitos fixos absorvidos. Coloque a variável em X como categorias: i.${f.fe[0].split(':')[0]}.`);
  const dep = atomColumns(ds, f.lhs);
  if (dep.length !== 1) throw new PanelError(name === 'logit' || name === 'probit' ? 'A variável dependente deve ter exatamente dois valores.' : 'A variável dependente deve ser uma única coluna numérica.');
  const xs = regressorColumns(ds, f.terms);
  if (xs.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores (após expandir dummies).`);
  let expo = null;
  if (params.exposure && (name === 'poisson' || name === 'nbreg')) {
    const c = atomColumns(ds, params.exposure);
    if (c.length !== 1) throw new PanelError('A exposição deve ser uma coluna numérica.');
    expo = Float64Array.from(c[0].v, (v, i) => { if (!(v > 0) && !Number.isNaN(v) && (!ds.keep || ds.keep[i])) throw new PanelError('A exposição deve ser maior que zero.'); return Math.log(v); });
  }
  const feF = f.fe.map(nm => groupKeys(ds, nm)), clF = f.cluster.map(nm => groupKeys(ds, nm));
  const nums = [dep[0].v, ...xs.map(c => c.v), ...(ds.w ? [ds.w] : []), ...(expo ? [expo] : [])];
  const mask = buildMask(ds.n, nums, [...feF, ...clF].map(x => x.keys), ds.keep);
  const y0 = dep[0].v, used = [...mask.keep].map((k, i) => (k ? i : -1)).filter(i => i >= 0);
  if (!used.length) throw new PanelError('Observações insuficientes.');
  if (name === 'logit' || name === 'probit') { if (used.some(i => y0[i] !== 0 && y0[i] !== 1)) throw new PanelError(`"${dep[0].name}" deve ter só 0 e 1. Crie a variável antes, por exemplo: alto = ${f.lhs} > 10.`); if (new Set(used.map(i => y0[i])).size < 2) throw new PanelError(`"${dep[0].name}" tem o mesmo valor em toda a amostra.`); }
  if (name === 'poisson' || name === 'nbreg') { if (used.some(i => y0[i] < 0)) throw new PanelError('Modelos de contagem exigem Y maior ou igual a zero.'); if (used.every(i => y0[i] === 0)) throw new PanelError('Y é zero em toda a amostra.'); }
  if (name === 'nbreg' && used.some(i => !Number.isInteger(y0[i]))) throw new PanelError('A binomial negativa exige Y inteiro. Para valores não inteiros, use Poisson.');
  // Grupos de efeito fixo sem variação em Y não informam nada: o efeito iria a ±∞
  let sepDropped = 0;
  if (feF.length) {
    for (let again = true; again;) {
      again = false;
      for (const g of feF) {
        const m = new Map(); for (let i = 0; i < ds.n; i++) if (mask.keep[i]) { const o = m.get(g.keys[i]) || [0, 0]; o[0]++; o[1] += y0[i]; m.set(g.keys[i], o); }
        for (let i = 0; i < ds.n; i++) if (mask.keep[i]) { const [k, t] = m.get(g.keys[i]); if (t === 0 || ((name === 'logit' || name === 'probit') && t === k)) { mask.keep[i] = 0; mask.count--; sepDropped++; again = true; } }
      }
    }
    if (!mask.count) throw new PanelError('Nenhum grupo dos efeitos fixos tem variação em Y.');
  }
  const [y, ...cols] = compress(nums, mask), n = y.length, X0 = cols.slice(0, xs.length);
  let at = xs.length; const w = ds.w ? unitMean(cols[at++]) : null, off = expo ? cols[at] : new Float64Array(n);
  const fe = feF.map(x => ({ name: x.name, ...encode(compress([x.keys], mask)[0]) })), clKeys = clF.map(x => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const hasInt = !fe.length && !f.noint, all = [...(hasInt ? [new Float64Array(n).fill(1)] : []), ...X0], names = [...(hasInt ? ['(Intercept)'] : []), ...xs.map(c => c.name)];
  const probe = all.map(c => { const v = Float64Array.from(c); if (fe.length) absorbInPlace(v, fe, w); return v; });
  const { kept, dropped } = qrDecompose(probe);
  if (!kept.length) throw new PanelError('Todas as variáveis independentes são colineares ou constantes após absorver os efeitos fixos.');
  // escala: colunas com desvio 1 deixam o Newton bem condicionado
  const sc = kept.map(j => { let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(all[j][i])); return m || 1; });
  const X = kept.map((j, k) => Float64Array.from(all[j], v => v / sc[k])), kn = kept.map(j => names[j]), p = kn.length;
  if (n <= p + fe.reduce((s, g) => s + g.G, 0)) throw new PanelError(`Graus de liberdade insuficientes (n = ${n}, parâmetros = ${p + fe.reduce((s, g) => s + g.G, 0)}).`);
  const D = { y, X, fe, w, off, n };
  const kind = clKeys.length ? 'cluster' : params.se === 'hc1' || w ? 'hc1' : 'iid', forced = !!w && kind === 'hc1' && params.se !== 'hc1';
  const lim = v => (v === null || v === undefined || v === '' ? null : Number(v)), lo = lim(params.lower), hi = lim(params.upper), tau = Number(params.tau ?? 0.5);
  if (name === 'tobit') {
    if ((lo === null && hi === null) || Number.isNaN(lo) || Number.isNaN(hi)) throw new PanelError('Informe ao menos um limite para o Tobit.');
    if (lo !== null && hi !== null && lo >= hi) throw new PanelError('O limite inferior deve ser menor que o superior.');
  }
  if (name === 'qreg' && !(tau >= 0.01 && tau <= 0.99)) throw new PanelError('O quantil deve ficar entre 0,01 e 0,99.');
  let R, LL0 = null;
  try {
    if (name === 'tobit') R = fitTobit(D, lo, hi, kind, clKeys); else if (name === 'qreg') R = fitQuantile(D, tau, kind, clKeys); else R = fitGLM(name, D, kind, clKeys);
    if (name !== 'qreg') { const D0 = { ...D, X: [new Float64Array(n).fill(1)], fe: [] }; LL0 = (name === 'tobit' ? fitTobit(D0, lo, hi, 'iid', []) : fitGLM(name, D0, 'iid', [])).ll; }
  } catch (e) {
    if (e.message === 'separa') throw new PanelError('Separação perfeita: alguma variável prevê Y sem erro e o coeficiente tende a infinito. Retire essa variável ou junte categorias raras.');
    throw e;
  }
  const useT = name === 'qreg', dfT = clKeys.length ? Math.min(...R.cov.clusters.map(c => c.groups)) - 1 : n - p, crit = useT ? tCrit(0.05, dfT) : 1.959963984540054;
  const b = R.b.map((v, j) => v / sc[j]), V = kn.map((_, i) => kn.map((__, j) => R.cov.V[i][j] / sc[i] / sc[j]));
  const coefs = kn.map((nm, i) => { const se = Math.sqrt(Math.max(V[i][i], 0)), t = b[i] / se; return { name: nm, coef: b[i], se, t, p: useT ? tPvalue(t, dfT) : zP(t), ci_low: b[i] - crit * se, ci_high: b[i] + crit * se }; });
  const ix = kn.map((nm, i) => (nm === '(Intercept)' ? -1 : i)).filter(i => i >= 0), kfe = fe.reduce((s, g) => s + g.G, 0) - Math.max(0, fe.length - 1);
  let chi2 = null;
  if (ix.length) {
    const vi = gaussInverse(ix.map(i => ix.map(j => V[i][j])), ix.length);
    if (vi) { let q = 0; ix.forEach((i, a) => ix.forEach((j, c) => { q += b[i] * vi[a][c] * b[j]; })); chi2 = { stat: q, df: ix.length, p: chi2Pvalue(q, ix.length) }; }
  }
  const kAll = p + kfe + (name === 'nbreg' || name === 'tobit' ? 1 : 0), ll = R.ll ?? null, ex = R.extra || {}, warnings = [];
  const out = {
    family: name, depvar: dep[0].name === f.lhs ? f.lhs : dep[0].name, n, k: p, k_fe: kfe, df_resid: n - kAll, df_inference: useT ? dfT : null, intercept: hasInt,
    se_type: R.cov.type, fe: fe.map(g => ({ name: g.name, levels: g.G })), cluster: R.cov.clusters, coefs, dropped: dropped.map(j => names[j]),
    r2: null, r2_adj: null, r2_within: null, f_stat: null, chi2, ll, ll0: LL0, aic: ll === null ? null : -2 * ll + 2 * kAll, bic: ll === null ? null : -2 * ll + kAll * Math.log(n),
    pseudo_r2: ll === null ? ex.pseudo_r2 : 1 - ll / LL0, dist: useT ? 't' : 'z', ...ex,
    missing_dropped: ds.kept - mask.count - sepDropped, sep_dropped: sepDropped, sample: ds.sample(mask.count + sepDropped), cuts: ds.cuts, exposure: expo ? params.exposure : null,
    formula: `${f.lhs} ~ ${f.terms.join(' + ')}${f.noint ? ' - 1' : ''}${f.fe.length || f.cluster.length ? ` | ${f.fe.join(' + ') || '0'}` : ''}${f.cluster.length ? ` | ${f.cluster.join(' + ')}` : ''}`, warnings,
  };
  // Peças para posest.js: covariância com σ do Tobit na última linha e a mesma estimação com colunas a mais
  const Vx = name === 'tobit' ? [...V.map((r, i) => [...r, R.cov.V[i][p] / sc[i]]), [...sc.map((s, j) => R.cov.V[p][j] / s), R.cov.V[p][p]]] : V;
  const eta = R.eta || Float64Array.from(y, (_, i) => X.reduce((s, c, j) => s + c[i] * R.b[j], 0));
  const respec = extra => { const D2 = { ...D, X: [...X, ...extra] }, r = name === 'tobit' ? fitTobit(D2, lo, hi, kind, clKeys) : fitGLM(name, D2, kind, clKeys); return { b: r.b.slice(p, p + extra.length), V: r.cov.V.slice(p, p + extra.length).map(v => Array.from(v).slice(p, p + extra.length)) }; };
  Object.assign(out, { _names: kn, _b: b, _V: Vx, _eta: eta, _off: off, _ds: ds, _f: f, _mask: mask, _terms: f.terms, _y: y, _w: w, _fe: fe, _clKeys: clKeys, _respec: respec, _fam: FAM[name], _yFull: dep[0].v, _offFull: expo });
  if (forced) warnings.push('Com pesos, os erros-padrão clássicos não valem. Foram usados os robustos.');
  if (sepDropped) warnings.push(`${sepDropped} linha(s) saíram: nesses grupos dos efeitos fixos, Y não varia.`);
  if (name === 'logit' || name === 'probit') {
    out.auc = auc(y, R.mu); out.ones = y.reduce((s, v) => s + v, 0);
    let c = 0; for (let i = 0; i < n; i++) c += (R.mu[i] >= 0.5) === (y[i] === 1); out.accuracy = c / n;
    if (fe.length) { const small = fe.some(g => n / g.G < 8); if (small) warnings.push('Efeitos fixos com poucas observações por grupo enviesam logit e probit. Compare com o modelo linear.'); }
  }
  if (name === 'poisson') {
    let q = 0; for (let i = 0; i < n; i++) q += (w ? w[i] : 1) * (y[i] - R.mu[i]) ** 2 / R.mu[i]; out.dispersion = q / (n - kAll);
    if (kind === 'iid' && out.dispersion > 1.5) warnings.push('Há mais dispersão do que o Poisson supõe, e os erros-padrão clássicos saem pequenos demais. Use robustos ou binomial negativa.');
    if (kind === 'iid' && y.some(v => !Number.isInteger(v))) warnings.push('Y tem valores não inteiros. O Poisson ainda serve, mas use erros-padrão robustos.');
  }
  if (name === 'nbreg') {
    if (ex.alpha === 0) warnings.push('Não há dispersão extra: o resultado é igual ao do Poisson.');
    else { const lr = Math.max(0, 2 * (ll - R.poissonLL)); out.alpha_lr = { stat: lr, p: lr > 0 ? chi2Pvalue(lr, 1) / 2 : 1 }; }
  }
  if (name === 'tobit' && !ex.censored_lo && !ex.censored_hi) warnings.push('Nenhuma observação está no limite. O resultado é igual ao do modelo linear.');
  return out;
}

module.exports = { estimateGLM, glmFull, _glm: { pdf, cdf, lcdf, qnorm, digamma, trigamma } };
