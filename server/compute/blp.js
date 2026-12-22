'use strict';
/**
 * BLP (Berry-Levinsohn-Pakes, 1995) com coeficientes aleatórios independentes (diagonal) nas características,
 * preço com coeficiente fixo (α). Estimação GMM em 2 etapas (pesos robustos, cluster por mercado),
 * integração por sorteios de Halton (normais), inversão de Berry por contração,
 * instrumentos de diferenciação (Gandhi-Houde) e de soma (BLP), elasticidades, diversão e simulação de fusão.
 *
 *   u_ijt = x_jt'β − α p_jt + ξ_jt + Σ_k σ_k ν_ik x_jt,k + ε_ijt
 */
const P = require('./panel');
const { PanelError, buildDataset } = P;
const { gaussInverse, chi2Pvalue, tPvalue } = P._internals;

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19];

function halton(i, base) { let f = 1, r = 0; while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); } return r; }
function invNorm(p) { // Acklam, refinado com 1 passo de Halley
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  let x;
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  else if (p > 1 - 0.02425) { const q = Math.sqrt(-2 * Math.log(1 - p)); x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  else { const q = p - 0.5, r = q * q; x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  // refinamento de Newton com CDF exata: Phi(x) = 0.5*P(chi2_1 > x^2) para cauda
  const cdf = (z) => (z < 0 ? 0.5 * chi2Pvalue(z * z, 1) : 1 - 0.5 * chi2Pvalue(z * z, 1));
  for (let k = 0; k < 2; k++) { const err = cdf(x) - p; x -= err * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2); }
  return x;
}

function normalDraws(R, K) {
  const out = [];
  for (let r = 0; r < R; r++) out.push(Float64Array.from({ length: K }, (_, k) => invNorm(halton(r + 11, PRIMES[k]))));
  return out;
}

/* ───────── mercado: estrutura e participações ───────── */
function buildMarkets(mKey, firms, prices, shares, X2) {
  const map = new Map();
  mKey.forEach((m, i) => { if (!map.has(m)) map.set(m, []); map.get(m).push(i); });
  return [...map.entries()].map(([name, idx]) => ({ name, idx, J: idx.length, s: Float64Array.from(idx, (i) => shares[i]), x2: idx.map((i) => X2[i]) }));
}

// probabilidades por sorteio: S[r*J + j]
function choiceProbs(mk, delta, sigma, nodes) {
  const R = nodes.length, J = mk.J, K = sigma.length;
  const S = new Float64Array(R * J);
  for (let r = 0; r < R; r++) {
    let den = 1; const nu = nodes[r];
    for (let j = 0; j < J; j++) {
      let mu = 0; for (let k = 0; k < K; k++) mu += sigma[k] * mk.x2[j][k] * nu[k];
      const e = Math.exp(delta[j] + mu); S[r * J + j] = e; den += e;
    }
    for (let j = 0; j < J; j++) S[r * J + j] /= den;
  }
  return S;
}
function marketShares(S, R, J) {
  const s = new Float64Array(J);
  for (let r = 0; r < R; r++) for (let j = 0; j < J; j++) s[j] += S[r * J + j];
  for (let j = 0; j < J; j++) s[j] /= R;
  return s;
}
// Contração de Berry acelerada (SQUAREM, Varadhan e Roland 2008). Mesmo ponto fixo da iteração simples, em bem menos passos.
function contraction(mk, sigma, nodes, delta0) {
  const R = nodes.length, J = mk.J, K = sigma.length;
  const E = new Float64Array(R * J), ln = mk.s.map(Math.log); // exp(μ_rj) não muda durante a contração
  for (let r = 0; r < R; r++) for (let j = 0; j < J; j++) { let mu = 0; for (let k = 0; k < K; k++) mu += sigma[k] * mk.x2[j][k] * nodes[r][k]; E[r * J + j] = Math.exp(mu); }
  const V = new Float64Array(J), sp = new Float64Array(J);
  const step = (d) => { // devolve T(d) − d = ln s − ln s(d)
    for (let j = 0; j < J; j++) { V[j] = Math.exp(d[j]); sp[j] = 0; }
    for (let r = 0, o = 0; r < R; r++, o += J) { let den = 1; for (let j = 0; j < J; j++) den += V[j] * E[o + j]; for (let j = 0; j < J; j++) sp[j] += E[o + j] / den; }
    return Float64Array.from(ln, (x, j) => x - Math.log(V[j] * sp[j] / R));
  };
  const size = (g) => { let m = 0; for (let j = 0; j < J; j++) { const a = Math.abs(g[j]); if (!(a <= m)) m = a; } return m; };
  let d = Float64Array.from(delta0), g = step(d), e = size(g);
  for (let it = 0; it < 3000; it++) {
    if (!Number.isFinite(e)) return null;
    if (e < 1e-13) return d.map((x, j) => x + g[j]);
    const d1 = d.map((x, j) => x + g[j]), g1 = step(d1); // passo simples: sempre aproxima
    let rr = 0, vv = 0; for (let j = 0; j < J; j++) { const v = g1[j] - g[j]; rr += g[j] * g[j]; vv += v * v; }
    const h = vv > 0 ? Math.sqrt(rr / vv) : 1, e1 = size(g1);
    if (h > 1 && e1 > 1e-13) { // salto; se piorar, fica o passo simples
      const d2 = d.map((x, j) => x + 2 * h * g[j] + h * h * (g1[j] - g[j])), g2 = step(d2), e2 = size(g2);
      if (e2 < e1) { d = d2; g = g2; e = e2; continue; }
    }
    d = d1; g = g1; e = e1;
  }
  return null;
}
// derivadas ∂s_j/∂p_k = −α · (1/R) Σ_r s_jr (1{j=k} − s_kr)
function dsdpBLP(S, R, J, alpha) {
  const out = Array.from({ length: J }, () => new Float64Array(J));
  for (let r = 0; r < R; r++) for (let j = 0; j < J; j++) {
    const sj = S[r * J + j];
    for (let k = 0; k < J; k++) out[j][k] += sj * ((j === k ? 1 : 0) - S[r * J + k]);
  }
  for (let j = 0; j < J; j++) for (let k = 0; k < J; k++) out[j][k] *= -alpha / R;
  return out;
}
// ∂δ/∂σ_k (por mercado), via teorema da função implícita
function dDeltaDSigma(mk, S, nodes, sigma) {
  const R = nodes.length, J = mk.J, K = sigma.length;
  const A = Array.from({ length: J }, () => new Array(J).fill(0)); // ∂s/∂δ
  for (let r = 0; r < R; r++) for (let j = 0; j < J; j++) { const sj = S[r * J + j]; for (let l = 0; l < J; l++) A[j][l] += sj * ((j === l ? 1 : 0) - S[r * J + l]); }
  for (let j = 0; j < J; j++) for (let l = 0; l < J; l++) A[j][l] /= R;
  const inv = gaussInverse(A, J);
  if (!inv) return null;
  const out = [];
  for (let k = 0; k < K; k++) {
    const B = new Float64Array(J);
    for (let r = 0; r < R; r++) {
      let m = 0; for (let l = 0; l < J; l++) m += S[r * J + l] * mk.x2[l][k] * nodes[r][k];
      for (let j = 0; j < J; j++) B[j] += S[r * J + j] * (mk.x2[j][k] * nodes[r][k] - m);
    }
    for (let j = 0; j < J; j++) B[j] /= R;
    out.push(Float64Array.from({ length: J }, (_, j) => { let s = 0; for (let l = 0; l < J; l++) s -= inv[j][l] * B[l]; return s; }));
  }
  return out;
}

/* ───────── álgebra pequena ───────── */
const mm = (A, B) => A.map((r) => B[0].map((_, j) => r.reduce((s, x, k) => s + x * B[k][j], 0)));
const tr = (A) => A[0].map((_, j) => A.map((r) => r[j]));
function nelderMead(f, x0, { tol = 1e-10, maxIter = 600, step = 0.3 } = {}) {
  const n = x0.length; let simplex = [Array.from(x0)];
  for (let i = 0; i < n; i++) { const x = Array.from(x0); x[i] += step; simplex.push(x); }
  let fv = simplex.map(f);
  for (let it = 0; it < maxIter; it++) {
    const ord = fv.map((v, i) => i).sort((a, b) => fv[a] - fv[b]); simplex = ord.map((i) => simplex[i]); fv = ord.map((i) => fv[i]);
    if (Math.abs(fv[n] - fv[0]) < tol * (1 + Math.abs(fv[0])) && Math.max(...simplex.slice(1).map((s) => Math.max(...s.map((v, k) => Math.abs(v - simplex[0][k]))))) < 1e-7) break;
    const cen = Array.from({ length: n }, (_, k) => simplex.slice(0, n).reduce((s, x) => s + x[k], 0) / n);
    const pt = (c) => cen.map((v, k) => v + c * (simplex[n][k] - v));
    const xr = pt(-1), fr = f(xr);
    if (fr < fv[0]) { const xe = pt(-2), fe = f(xe); if (fe < fr) { simplex[n] = xe; fv[n] = fe; } else { simplex[n] = xr; fv[n] = fr; } }
    else if (fr < fv[n - 1]) { simplex[n] = xr; fv[n] = fr; }
    else { const xc = fr < fv[n] ? pt(-0.5) : pt(0.5), fc = f(xc); if (fc < Math.min(fr, fv[n])) { simplex[n] = xc; fv[n] = fc; } else { for (let i = 1; i <= n; i++) { simplex[i] = simplex[i].map((v, k) => simplex[0][k] + 0.5 * (v - simplex[0][k])); fv[i] = f(simplex[i]); } } }
  }
  const b = fv.indexOf(Math.min(...fv)); return { x: simplex[b], f: fv[b] };
}

/* ───────── estimação ───────── */
function estimateBLP(dados, params = {}) {
  const columns = (dados && dados.columns) || {};
  const ds = buildDataset(columns);
  const getRaw = (nm, label) => { if (!nm || !Array.isArray(columns[nm])) throw new PanelError(`Informe a coluna de ${label}.`); return columns[nm]; };
  const mkR = getRaw(params.market, 'mercado'), prR = getRaw(params.product, 'produto');
  const qty = ds.cols[params.qty], pxc = ds.cols[params.price];
  if (!qty || !qty.num) throw new PanelError('Informe a coluna numérica de quantidade.');
  if (!pxc || !pxc.num) throw new PanelError('Informe a coluna numérica de preço.');
  const sizeC = params.size ? ds.cols[params.size] : null;
  const mult = Number(params.sizeMult);
  if (!sizeC && !(mult > 1)) throw new PanelError('Informe a coluna de tamanho de mercado ou um múltiplo > 1.');
  const firmR = params.firm ? getRaw(params.firm, 'empresa') : null;
  const ctrl = (params.controls || []).filter(Boolean);
  for (const c of ctrl) { if (!ds.cols[c] || !ds.cols[c].num) throw new PanelError(`Característica "${c}" deve ser uma coluna numérica.`); }
  const rcNames = (params.rc || []).filter(Boolean);
  if (!rcNames.length) throw new PanelError('Escolha ao menos uma característica com coeficiente aleatório.');
  for (const nm of rcNames) if (nm !== 'const' && !ctrl.includes(nm)) throw new PanelError(`"${nm}" deve estar entre as características (controles) ou ser "const".`);
  const K2 = rcNames.length; if (K2 > 6) throw new PanelError('Máximo de 6 coeficientes aleatórios.');
  const R = Math.min(Math.max(Math.floor(Number(params.draws) || 300), 50), 2000);

  const n0 = ds.n; const keep = [];
  for (let i = 0; i < n0; i++) {
    if (mkR[i] === null || mkR[i] === '' || prR[i] === null || prR[i] === '') continue;
    if (!(qty.v[i] > 0) || !(pxc.v[i] > 0)) continue;
    if (sizeC && !(sizeC.v[i] > 0)) continue;
    if (ctrl.some((c) => !Number.isFinite(ds.cols[c].v[i]))) continue;
    keep.push(i);
  }
  const N = keep.length;
  if (N < 30) throw new PanelError('Poucas observações válidas.');
  if (N * R > 8e6) throw new PanelError(`Combinação grande demais (${N} obs × ${R} sorteios). Reduza os sorteios ou os dados.`);
  const mKey = keep.map((i) => String(mkR[i]));
  const sumQ = new Map(), sizeM = new Map();
  keep.forEach((i, r) => { sumQ.set(mKey[r], (sumQ.get(mKey[r]) || 0) + qty.v[i]); if (sizeC) sizeM.set(mKey[r], sizeC.v[i]); });
  const shares = keep.map((i, r) => qty.v[i] / (sizeC ? sizeM.get(mKey[r]) : sumQ.get(mKey[r]) * mult));
  for (const [m, q] of sumQ) { const M = sizeC ? sizeM.get(m) : q * mult; if (!(q < M)) throw new PanelError(`Mercado "${m}": soma das quantidades ≥ tamanho de mercado.`); }
  const price = keep.map((i) => pxc.v[i]);
  const prod = keep.map((i) => String(prR[i]));
  const firms = keep.map((i) => (firmR ? String(firmR[i]) : String(prR[i])));
  const chars = ctrl.map((c) => keep.map((i) => ds.cols[c].v[i]));
  const X2 = keep.map((_, r) => rcNames.map((nm) => (nm === 'const' ? 1 : chars[ctrl.indexOf(nm)][r])));
  const markets = buildMarkets(mKey, firms, price, shares, X2);
  if (markets.some((m) => m.J < 2)) { /* mercados com 1 produto são válidos, mas pouco informativos */ }

  // regressores lineares X1 = [const, características, preço]
  const hasConst = params.noConst ? false : true;
  const xNames = [...(hasConst ? ['(Intercept)'] : []), ...ctrl, params.price];
  const X1 = keep.map((_, r) => [...(hasConst ? [1] : []), ...chars.map((c) => c[r]), price[r]]);
  const kX = xNames.length;

  // instrumentos
  const instNames = []; const instCols = [];
  const userInst = (params.instruments || []).filter(Boolean);
  for (const nm of userInst) { const c = ds.cols[nm]; if (!c || !c.num) throw new PanelError(`Instrumento "${nm}" deve ser numérico.`); instNames.push(nm); instCols.push(keep.map((i) => c.v[i])); }
  const auto = params.autoIV === 'none' ? 'none' : (params.autoIV || 'both');
  const rcChars = rcNames.filter((x) => x !== 'const');
  const idxByMarket = new Map(markets.map((m) => [m.name, m.idx]));
  if (auto === 'blp' || auto === 'both') {
    for (const nm of rcChars) {
      const col = chars[ctrl.indexOf(nm)]; const own = new Float64Array(N), riv = new Float64Array(N);
      for (const m of markets) {
        const byFirm = new Map(); let tot = 0;
        for (const i of m.idx) { byFirm.set(firms[i], (byFirm.get(firms[i]) || 0) + col[i]); tot += col[i]; }
        for (const i of m.idx) { own[i] = byFirm.get(firms[i]) - col[i]; riv[i] = tot - byFirm.get(firms[i]); }
      }
      instNames.push(`blp_own_${nm}`, `blp_riv_${nm}`); instCols.push(Array.from(own), Array.from(riv));
    }
  }
  if (auto === 'gh' || auto === 'both') {
    for (const nm of rcChars) {
      const col = chars[ctrl.indexOf(nm)]; const q = new Float64Array(N); const loc = new Float64Array(N);
      const mean = col.reduce((a, b) => a + b, 0) / N; const sd = Math.sqrt(col.reduce((a, b) => a + (b - mean) ** 2, 0) / N) || 1;
      for (const m of markets) for (const i of m.idx) { let s = 0, c = 0; for (const k of m.idx) if (k !== i) { const d = col[k] - col[i]; s += d * d; if (Math.abs(d) < sd) c++; } q[i] = s; loc[i] = c; }
      instNames.push(`gh_quad_${nm}`, `gh_local_${nm}`); instCols.push(Array.from(q), Array.from(loc));
    }
  }
  if (!instNames.length) throw new PanelError('Sem instrumentos: informe instrumentos de custo ou ative os automáticos.');
  // Z = [exógenas (const + chars), instrumentos]
  const exogCols = [...(hasConst ? [new Array(N).fill(1)] : []), ...chars];
  const Zc = [...exogCols, ...instCols].map((c) => Float64Array.from(c));
  // remove colunas de Z colineares/constantes
  const keepZ = []; const zNames = [...(hasConst ? ['(Intercept)'] : []), ...ctrl, ...instNames];
  const qr = P._internals.qrDecompose(Zc); const Zsel = qr.kept.map((j) => Zc[j]); const Znames = qr.kept.map((j) => zNames[j]); void keepZ;
  const kZ = Zsel.length;
  if (kZ < kX + K2) throw new PanelError(`Instrumentos insuficientes: ${kZ} momentos para ${kX} parâmetros lineares + ${K2} não lineares (σ).`);
  const Z = Array.from({ length: N }, (_, i) => Zsel.map((c) => c[i]));

  const nodes = normalDraws(R, K2);
  const ZtZ = Array.from({ length: kZ }, () => new Array(kZ).fill(0));
  for (let i = 0; i < N; i++) for (let a = 0; a < kZ; a++) for (let b = a; b < kZ; b++) ZtZ[a][b] += Z[i][a] * Z[i][b];
  for (let a = 0; a < kZ; a++) for (let b = 0; b < a; b++) ZtZ[a][b] = ZtZ[b][a];
  const W1 = gaussInverse(ZtZ.map((r) => r.slice()), kZ).map((r) => r.map((x) => x * N));
  const ZtX = Array.from({ length: kZ }, (_, a) => Array.from({ length: kX }, (_, c) => { let s = 0; for (let i = 0; i < N; i++) s += Z[i][a] * X1[i][c]; return s; }));

  let deltaAll = new Float64Array(N);
  markets.forEach((m) => { m.idx.forEach((i, a) => { deltaAll[i] = Math.log(shares[i]) - Math.log(1 - m.s.reduce((x, y) => x + y, 0)); }); });
  let fail = false;
  const solveDelta = (sig) => {
    const out = new Float64Array(N);
    for (const m of markets) {
      const d0 = Float64Array.from(m.idx, (i) => deltaAll[i]);
      const d = contraction(m, sig, nodes, d0);
      if (!d) return null;
      m.idx.forEach((i, a) => { out[i] = d[a]; });
    }
    return out;
  };
  const linearGMM = (delta, W) => {
    const A = mm(tr(ZtX), mm(W, ZtX)); const Ai = gaussInverse(A.map((r) => r.slice()), kX);
    if (!Ai) return null;
    const Ztd = Array.from({ length: kZ }, (_, a) => { let s = 0; for (let i = 0; i < N; i++) s += Z[i][a] * delta[i]; return s; });
    const rhs = mm(tr(ZtX), mm(W, Ztd.map((x) => [x]))).map((r) => r[0]);
    const th = Ai.map((r) => r.reduce((s, x, k) => s + x * rhs[k], 0));
    const xi = Float64Array.from(delta, (d, i) => d - X1[i].reduce((s, x, k) => s + x * th[k], 0));
    const g = Array.from({ length: kZ }, (_, a) => { let s = 0; for (let i = 0; i < N; i++) s += Z[i][a] * xi[i]; return s / N; });
    const Wg = W.map((r) => r.reduce((s, x, k) => s + x * g[k], 0));
    const Q = g.reduce((s, x, k) => s + x * Wg[k], 0);
    return { th, xi, g, Q };
  };
  const objective = (W) => (sigRaw) => {
    const sig = sigRaw.map(Math.abs);
    const d = solveDelta(sig); if (!d) { fail = true; return 1e10; }
    const r = linearGMM(d, W); if (!r) return 1e10;
    deltaAll = d; return r.Q;
  };
  const start = Array.from({ length: K2 }, () => 0.5);
  let w = W1;
  let best = nelderMead(objective(w), start);
  let sig1 = best.x.map(Math.abs);
  let d1 = solveDelta(sig1); if (!d1) throw new PanelError('A contração de Berry não convergiu. Verifique participações, sorteios e especificação.');
  let r1 = linearGMM(d1, w);
  // matriz S (cluster por mercado)
  const buildS = (xi) => {
    const S = Array.from({ length: kZ }, () => new Array(kZ).fill(0));
    for (const m of markets) { const g = new Array(kZ).fill(0); for (const i of m.idx) for (let a = 0; a < kZ; a++) g[a] += Z[i][a] * xi[i]; for (let a = 0; a < kZ; a++) for (let b = 0; b < kZ; b++) S[a][b] += g[a] * g[b]; }
    return S.map((r) => r.map((x) => x / N));
  };
  let S = buildS(r1.xi); let W2 = null; let step2 = false;
  if (params.twoStep !== false && markets.length > kZ) { const inv = gaussInverse(S.map((r) => r.slice()), kZ); if (inv) { W2 = inv; } }
  let final = { sig: sig1, d: d1, r: r1, W: w };
  if (W2) {
    const b2 = nelderMead(objective(W2), sig1, { step: 0.15 });
    const s2 = b2.x.map(Math.abs); const d2 = solveDelta(s2);
    if (d2) { const r2 = linearGMM(d2, W2); if (r2) { final = { sig: s2, d: d2, r: r2, W: W2 }; step2 = true; } }
  }
  const { sig, d: delta, r: fr, W: Wf } = final;
  const th = fr.th, xi = fr.xi;
  S = buildS(xi);

  // Jacobiano e variância
  const dD = new Array(K2).fill(0).map(() => new Float64Array(N));
  const probs = new Map();
  for (const m of markets) {
    const dm = Float64Array.from(m.idx, (i) => delta[i]);
    const Sm = choiceProbs(m, dm, sig, nodes); probs.set(m.name, Sm);
    const dd = dDeltaDSigma(m, Sm, nodes, sig);
    if (!dd) throw new PanelError('Matriz de derivadas singular durante o cálculo dos erros-padrão.');
    for (let k = 0; k < K2; k++) m.idx.forEach((i, a) => { dD[k][i] = dd[k][a]; });
  }
  const kP = kX + K2;
  const D = Array.from({ length: kZ }, (_, a) => Array.from({ length: kP }, (_, c) => { let s = 0; for (let i = 0; i < N; i++) s += Z[i][a] * (c < kX ? -X1[i][c] : dD[c - kX][i]); return s / N; }));
  const DWD = mm(tr(D), mm(Wf, D)); const DWDi = gaussInverse(DWD.map((r) => r.slice()), kP);
  let V = null;
  if (DWDi) {
    const mid = mm(tr(D), mm(Wf, mm(S, mm(Wf, D))));
    V = mm(DWDi, mm(mid, DWDi)).map((r) => r.map((x) => x / N));
  }
  const se = V ? V.map((r, i) => Math.sqrt(Math.max(r[i], 0))) : new Array(kP).fill(NaN);
  // J de Hansen: só vale no mínimo do GMM eficiente (2ª etapa), com os mesmos pesos usados na estimação
  const dfJ = kZ - kP;
  const jstat = step2 && dfJ > 0 ? { stat: N * fr.Q, df: dfJ, p: chi2Pvalue(N * fr.Q, dfJ) } : null;
  const dfInf = markets.length - 1;
  const coefs = xNames.map((nm, i) => { const t = th[i] / se[i]; return { name: nm, coef: th[i], se: se[i], t, p: tPvalue(t, Math.max(dfInf, 1)), endogenous: nm === params.price }; });
  const sigmas = rcNames.map((nm, k) => ({ name: nm, value: sig[k], se: se[kX + k] }));
  const alpha = -th[kX - 1];
  const warnings = [];
  if (!(alpha > 0)) warnings.push('Coeficiente de preço ≥ 0: demanda com inclinação positiva. Revise os instrumentos.');
  if (!step2 && params.twoStep !== false) warnings.push('Segunda etapa do GMM não foi possível (poucos mercados para o nº de instrumentos); resultados da 1ª etapa.');
  if (fail) warnings.push('Parte da busca encontrou valores de σ onde a contração não convergiu.');
  if (sigmas.some((s) => s.value < 1e-3)) warnings.push('Algum σ ficou próximo de zero: a heterogeneidade nessa característica não é identificada (o modelo tende ao logit).');

  // elasticidade própria média
  const ownEl = []; const prodStats = new Map();
  for (const m of markets) {
    const Sm = probs.get(m.name); const J = m.J;
    for (let j = 0; j < J; j++) {
      let acc = 0; for (let r = 0; r < R; r++) { const s = Sm[r * J + j]; acc += s * (1 - s); }
      const i = m.idx[j]; const el = -alpha * price[i] * (acc / R) / shares[i]; ownEl.push(el);
      const st = prodStats.get(prod[i]) || { n: 0, e: 0, p: 0, s: 0 }; st.n++; st.e += el; st.p += price[i]; st.s += shares[i]; prodStats.set(prod[i], st);
    }
  }
  const fin = ownEl.filter(Number.isFinite).sort((a, b) => a - b);
  const meanEl = fin.reduce((a, b) => a + b, 0) / (fin.length || 1);

  // mercado em detalhe + fusão
  const mktNames = markets.map((m) => m.name);
  const chosen = params.simMarket && mktNames.includes(String(params.simMarket)) ? String(params.simMarket) : mktNames[0];
  let detail = null, merger = null, hmtRes = null, mgrid = null, asens = null, coordRes = null, remRes = null;
  if (alpha > 0) {
    const m = markets.find((x) => x.name === chosen); const J = m.J; const Sm = probs.get(chosen);
    const p = m.idx.map((i) => price[i]); const s = marketShares(Sm, R, J);
    const ds0 = dsdpBLP(Sm, R, J, alpha);
    const eps = Array.from({ length: J }, (_, j) => Array.from({ length: J }, (_, k) => ds0[j][k] * p[k] / s[j]));
    const div = Array.from({ length: J }, (_, j) => Array.from({ length: J }, (_, k) => (k === j ? 0 : -ds0[j][k] / ds0[j][j])));
    const out0 = div.map((r) => 1 - r.reduce((a, b) => a + b, 0));
    const frm = m.idx.map((i) => firms[i]);
    detail = { market: chosen, n_products: J, products: m.idx.map((i) => prod[i]), firms: frm, prices: p, shares: Array.from(s), nests: m.idx.map(() => '_'), elasticities: eps, diversion: div, diversion_outside: out0 };
    if (params.merge && Array.isArray(params.merge.firms) && params.merge.firms.length >= 2) {
      const mf = params.merge.firms.map(String);
      for (const f of mf) if (!frm.includes(f)) throw new PanelError(`Empresa "${f}" não existe no mercado "${chosen}".`);
      if (new Set(mf).size < 2) throw new PanelError('Escolha duas empresas diferentes.');
      merger = blpMerger(m, Float64Array.from(m.idx, (i) => delta[i]), sig, nodes, alpha, p, frm, mf, (Number(params.merge.efficiency) || 0) / 100);
      merger.products.forEach((x, j) => { x.name = prod[m.idx[j]]; x.firm = frm[j]; });
      merger.market = chosen; merger.firms_merged = mf; merger.efficiency_pct = Number(params.merge.efficiency) || 0;
      merger.market_size_note = sizeC ? 'tamanho de mercado informado' : `tamanho de mercado = ${mult} × total vendido`;
    }
    if (params.hmt || params.mergerGrid || params.alphaSens || params.coord || params.remedies) {
      const Mkt = sizeC ? sizeM.get(chosen) : sumQ.get(chosen) * mult;
      const pF = Float64Array.from(p); const dlt = Float64Array.from(m.idx, (i) => delta[i]);
      const buildMod = (k = 1) => {
        const a = alpha * k; const dl = (pv) => Float64Array.from(dlt, (d, j) => d - a * (pv[j] - pF[j]));
        return { J, p: pF, names: m.idx.map((i) => prod[i]), firms: frm, alpha: a, M: Mkt,
          shares: (pv) => marketShares(choiceProbs(m, dl(pv), sig, nodes), R, J),
          ds: (pv) => dsdpBLP(choiceProbs(m, dl(pv), sig, nodes), R, J, a),
          incl: (pv) => inclusiveValue(m, dl(pv), sig, nodes) };
      };
      const H = require('./hmt');
      if (params.coord) { coordRes = H.runCoord(buildMod(), params.coord); coordRes.market = chosen; }
      if (params.remedies) { remRes = H.runRemedies(buildMod(), params.remedies); remRes.market = chosen; }
      if (params.hmt) { hmtRes = H.runSSNIP(buildMod(), params.hmt); hmtRes.market = chosen; }
      if (params.mergerGrid) { mgrid = H.runMergerGrid(buildMod(), params.mergerGrid.firms || [], params.mergerGrid); mgrid.market = chosen; }
      if (params.alphaSens && params.mergerGrid) asens = H.runAlphaSens(buildMod, params.mergerGrid.firms.map(String), params.alphaSens.effs || [0, 5, 10], params.alphaSens.scales || [0.8, 0.9, 1, 1.1, 1.2]);
    }
  }
  return {
    model: 'BLP (coeficientes aleatórios)', estimator: step2 ? 'GMM 2 etapas' : 'GMM 1 etapa', n: N, markets: markets.length, draws: R,
    formula: `δ = ${xNames.join(' + ')} + ξ ; σ em ${rcNames.join(', ')}`, alpha, alpha_se: se[kX - 1], sigma: null, sigmas, coefs,
    objective: fr.Q, j_stat: jstat, instruments: Znames.slice(hasConst ? 1 + ctrl.length : ctrl.length), n_moments: kZ,
    elasticity: { own_mean: meanEl, own_median: fin.length ? fin[Math.floor(fin.length / 2)] : NaN, inelastic_share: fin.filter((x) => x > -1).length / (fin.length || 1) },
    products: [...prodStats.entries()].slice(0, 200).map(([name, st]) => ({ name, n: st.n, own_elasticity: st.e / st.n, price: st.p / st.n, share: st.s / st.n })),
    market_detail: detail, merger, hmt: hmtRes, coord: coordRes, merger_grid: mgrid, remedies: remRes, alpha_sens: asens, warnings, markets_list: mktNames.slice(0, 500), first_stage: null, wu_hausman: null, overid: null,
  };
}

function inclusiveValue(m, dd, sig, nodes) {
  const R = nodes.length, J = m.J; let acc = 0;
  for (let r = 0; r < R; r++) { let den = 1; for (let j = 0; j < J; j++) { let mu = 0; for (let k = 0; k < sig.length; k++) mu += sig[k] * m.x2[j][k] * nodes[r][k]; den += Math.exp(dd[j] + mu); } acc += Math.log(den); }
  return acc / R;
}

function blpMerger(m, delta, sig, nodes, alpha, p, firms, mergeFirms, eff) {
  const R = nodes.length, J = m.J;
  const own = (f) => Array.from({ length: J }, (_, j) => Float64Array.from({ length: J }, (_, k) => (f[j] === f[k] ? 1 : 0)));
  const O0 = own(firms), f1 = firms.map((f) => (mergeFirms.includes(f) ? mergeFirms[0] : f)), O1 = own(f1);
  const Dm = (ds, O) => Array.from({ length: J }, (_, j) => Array.from({ length: J }, (_, k) => -O[j][k] * ds[k][j]));
  const S0 = choiceProbs(m, delta, sig, nodes), s0 = marketShares(S0, R, J);
  const inv0 = gaussInverse(Dm(dsdpBLP(S0, R, J, alpha), O0), J);
  if (!inv0) throw new PanelError('Matriz de derivadas singular no mercado escolhido.');
  const mk0 = inv0.map((r) => r.reduce((s, x, k) => s + x * s0[k], 0));
  const c = p.map((x, j) => x - mk0[j]);
  if (c.some((x) => !(x > 0))) throw new PanelError('Custos marginais implícitos não positivos neste mercado. Verifique o coeficiente de preço.');
  const c1 = c.map((x, j) => (mergeFirms.includes(firms[j]) ? x * (1 - eff) : x));
  let pn = Float64Array.from(p), conv = false, it = 0, resid = Infinity;
  for (; it < 5000; it++) {
    const dl = Float64Array.from(delta, (d, j) => d - alpha * (pn[j] - p[j]));
    const S = choiceProbs(m, dl, sig, nodes), s = marketShares(S, R, J);
    const inv = gaussInverse(Dm(dsdpBLP(S, R, J, alpha), O1), J); if (!inv) break;
    const mk1 = inv.map((r) => r.reduce((a, x, k) => a + x * s[k], 0));
    let chg = 0; const next = new Float64Array(J);
    for (let j = 0; j < J; j++) { const tgt = c1[j] + mk1[j]; next[j] = pn[j] + 0.5 * (tgt - pn[j]); chg = Math.max(chg, Math.abs(tgt - pn[j])); }
    pn = next; resid = chg; if (chg < 1e-10) { conv = true; break; }
  }
  const dlp = Float64Array.from(delta, (d, j) => d - alpha * (pn[j] - p[j]));
  const Sp = choiceProbs(m, dlp, sig, nodes), sp = marketShares(Sp, R, J);
  const incl = (S2) => { let acc = 0; for (let r = 0; r < R; r++) { let den = 1; for (let j = 0; j < J; j++) den += 0; acc += 0; void den; } return acc; }; void incl;
  const inclusive = (dd) => { let acc = 0; for (let r = 0; r < R; r++) { let den = 1; for (let j = 0; j < J; j++) { let mu = 0; for (let k = 0; k < sig.length; k++) mu += sig[k] * m.x2[j][k] * nodes[r][k]; den += Math.exp(dd[j] + mu); } acc += Math.log(den); } return acc / R; };
  const dCS = (inclusive(dlp) - inclusive(delta)) / alpha;
  const hhi = (sh, fm) => { const mp = new Map(); let tot = 0; sh.forEach((x, j) => { mp.set(fm[j], (mp.get(fm[j]) || 0) + x); tot += x; }); let h = 0; for (const v of mp.values()) h += (100 * v / tot) ** 2; return h; };
  let wPre = 0, wPost = 0, sPre = 0, sPost = 0;
  for (let j = 0; j < J; j++) { wPre += s0[j] * p[j]; wPost += sp[j] * pn[j]; sPre += s0[j]; sPost += sp[j]; }
  return {
    converged: conv, iterations: it + 1, residual: resid,
    products: p.map((_, j) => ({ price_pre: p[j], price_post: pn[j], price_change_pct: 100 * (pn[j] / p[j] - 1), marginal_cost: c[j], share_pre: s0[j], share_post: sp[j], merging: mergeFirms.includes(firms[j]) })),
    hhi_pre: hhi(Array.from(s0), firms), hhi_post: hhi(Array.from(sp), f1), avg_price_change_pct: 100 * ((wPost / sPost) / (wPre / sPre) - 1),
    delta_cs_per_consumer: dCS, outside_share_pre: 1 - sPre, outside_share_post: 1 - sPost,
  };
}

module.exports = { estimateBLP, _internals: { normalDraws, invNorm, halton, choiceProbs, contraction } };
