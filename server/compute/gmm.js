'use strict';
/**
 * GMM para painel dinâmico: em diferenças (Arellano e Bond, 1991) e em sistema (Arellano e Bover, 1995; Blundell e Bond, 1998).
 *   Instrumentos: defasagens em nível para a equação em diferenças; diferenças defasadas para a equação em nível (sistema).
 *   Um passo com erro robusto, ou dois passos com a correção de Windmeijer (2005). Matriz inicial como a do xtabond2 (h = 3).
 *   Testes: Arellano-Bond para AR(1) e AR(2) nos resíduos em diferenças, Hansen e Sargan.
 */
const P = require('./panel');
const { PanelError, parseFormula, _internals: I } = P;
const { LIMITS, prepare, atomColumns, regressorColumns, qrDecompose, gaussInverse, jacobiEigen, chi2Pvalue, groupKeys, encode, stripPrivate, needCol } = I;
const X = require('./expr');
const { _glm: { cdf } } = require('./glm');
const Z95 = 1.959963984540054;

const mat = (r, c) => Array.from({ length: r }, () => new Float64Array(c));
const mult = (A, B) => { const c = B[0].length, out = mat(A.length, c); for (let i = 0; i < A.length; i++) for (let k = 0; k < B.length; k++) { const a = A[i][k]; if (a) for (let j = 0; j < c; j++) out[i][j] += a * B[k][j]; } return out; };
const T = A => A[0].map ? Array.from({ length: A[0].length }, (_, j) => Float64Array.from(A, r => r[j])) : [];
const vec = (A, v) => Float64Array.from(A, r => { let s = 0; for (let j = 0; j < v.length; j++) s += r[j] * v[j]; return s; });
const quad = (v, A) => { let s = 0; for (let i = 0; i < v.length; i++) for (let j = 0; j < v.length; j++) s += v[i] * A[i][j] * v[j]; return s; };
// Inversa; se a matriz é singular, a generalizada (instrumentos redundantes)
function ginv(S) {
  const q = S.length, d = S.map((r, i) => Math.sqrt(r[i]) || 1), N = S.map((r, i) => Float64Array.from(r, (v, j) => v / d[i] / d[j])), full = gaussInverse(N.map(r => Array.from(r)), q);
  if (full) { let ok = true; const E = mult(N, full); for (let i = 0; i < q && ok; i++) for (let j = 0; j < q; j++) if (Math.abs(E[i][j] - (i === j ? 1 : 0)) > 1e-7) { ok = false; break; } if (ok && full.every((r, i) => r[i] < 1e9)) return { M: full.map((r, i) => Float64Array.from(r, (v, j) => v / d[i] / d[j])), rank: q }; }
  const { values, vectors } = jacobiEigen(S, q), top = Math.max(...values), M = mat(q, q); let rank = 0;
  values.forEach((l, k) => { if (l > top * 1e-10) { rank++; for (let i = 0; i < q; i++) { const a = vectors[i][k] / l; if (a) for (let j = 0; j < q; j++) M[i][j] += a * vectors[j][k]; } } });
  return { M, rank };
}

function gmmFull(dados, params = {}) {
  const ds = prepare(dados, params), f = parseFormula(params.formula), g = params.gmm || {}, pn = params.panel || {};
  if (!pn.id || !pn.time) throw new PanelError('O GMM dinâmico precisa da unidade e do tempo. Escolha ao lado do tipo de modelo.');
  if (f.terms.some(t => /^\(.*~.*\)$/.test(t))) throw new PanelError('No GMM, marque a variável como endógena em vez de escrever instrumentos.');
  if (f.fe.length) throw new PanelError('O GMM já elimina o efeito fixo da unidade. Retire os efeitos fixos. Para efeito de tempo, coloque i.tempo em X.');
  if (f.cluster.length) throw new PanelError('O GMM já usa erros robustos por unidade. Retire o cluster.');
  if (ds.w) throw new PanelError('O GMM dinâmico não aceita pesos. Retire o peso.');
  const dep = atomColumns(ds, f.lhs); if (dep.length !== 1) throw new PanelError('A variável dependente deve ser uma única coluna numérica.');
  const ylag = t => { const m = t.replace(/\s/g, '').match(/^L(\d*)\.(.+)$/); return m && m[2] === f.lhs.replace(/\s/g, '') ? Number(m[1] || 1) : 0; }, range = t => { const m = t.replace(/\s/g, '').match(/^L\((\d+)\/(\d+)\)\.(.+)$/); return m && m[3] === f.lhs.replace(/\s/g, '') ? [Number(m[1]), Number(m[2])] : null; };
  if (!f.terms.some(t => ylag(t) || range(t))) throw new PanelError(`Inclua a defasagem de Y em X: L.${/^[A-Za-z_]\w*$/.test(f.lhs) ? f.lhs : `(${f.lhs})`}.`);
  const sys = g.system !== false, two = g.steps !== 1, collapse = g.collapse !== false, lo = Number(g.min ?? 2), hi = g.max === null || g.max === undefined || g.max === '' ? Infinity : Number(g.max);
  if (!Number.isInteger(lo) || lo < 1 || !(hi >= lo) || (hi !== Infinity && !Number.isInteger(hi))) throw new PanelError('Defasagens dos instrumentos inválidas. Use números inteiros, com o máximo maior ou igual ao mínimo.');
  const endo = new Set((g.endo || []).map(s => s.replace(/\s/g, ''))), pred = new Set((g.pred || []).map(s => s.replace(/\s/g, '')));
  const xs = regressorColumns(ds, f.terms), names = xs.map(c => c.name); if (xs.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores (após expandir dummies).`);
  const info = ds.panel(), ukey = groupKeys(ds, pn.id).keys, n = ds.n, idx = info.idx;
  // papel de cada coluna de X: defasagem de Y (lag), endógena, predeterminada ou exógena
  const role = new Array(xs.length).fill('exog'), seen = new Map(); for (const t of f.terms) { const k = t.replace(/\s/g, ''), cols = regressorColumns(ds, [t]).map(c => c.name); for (const c of cols) if (!seen.has(c)) seen.set(c, ylag(t) || range(t) ? 'lag' : endo.has(k) ? 'endo' : pred.has(k) ? 'pred' : 'exog'); }
  names.forEach((nm, j) => { role[j] = seen.get(nm) || 'exog'; if (role[j] === 'exog' && (endo.has(nm.replace(/\s/g, '')))) role[j] = 'endo'; });
  const ok = new Uint8Array(n); for (let i = 0; i < n; i++) ok[i] = (!ds.keep || ds.keep[i]) && ukey[i] !== null && !Number.isNaN(idx[i]) && !Number.isNaN(dep[0].v[i]) && xs.every(c => !Number.isNaN(c.v[i])) ? 1 : 0;
  // linhas por unidade
  const by = new Map(); for (let i = 0; i < n; i++) if (ok[i]) { const k = ukey[i]; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
  const units = []; for (const rows of by.values()) { rows.sort((a, b) => idx[a] - idx[b]); const D = []; for (const i of rows) { const j = info.at(i, 1); if (j >= 0 && ok[j]) D.push([i, j]); } if (D.length) units.push({ rows, D }); }
  if (units.length < 2) throw new PanelError('Nenhuma unidade tem períodos seguidos suficientes para o GMM.');
  const p0 = xs.length + (sys ? 1 : 0), all = sys ? [...names, '(Intercept)'] : names;
  // instrumentos no estilo GMM: colunas por período × defasagem, ou só por defasagem (empilhados)
  const col = new Map(), idOf = k => { if (!col.has(k)) col.set(k, col.size); return col.get(k); }, src = [{ v: dep[0].v, min: lo, k: 'y' }]; xs.forEach((c, j) => { if (role[j] === 'endo') src.push({ v: c.v, min: lo, k: `e${j}` }); if (role[j] === 'pred') src.push({ v: c.v, min: Math.max(1, lo - 1), k: `p${j}` }); });
  const past = (v, i, l) => { const r = info.at(i, l); return r >= 0 && (!ds.keep || ds.keep[r]) && !Number.isNaN(v[r]) ? v[r] : null; };
  for (const u of units) {
    u.zd = u.D.map(([i]) => { const z = []; for (const s of src) for (let l = s.min; l <= idx[i] && (hi === Infinity || l <= hi - (lo - s.min)); l++) { const v = past(s.v, i, l); if (v !== null && v !== 0) z.push([idOf(collapse ? `d|${s.k}|${l}` : `d|${s.k}|${idx[i]}|${l}`), v]); } return z; });
    if (sys) u.zl = u.rows.map(i => { const z = []; for (const s of src) { const l = s.min - 1, a = l === 0 ? s.v[i] : past(s.v, i, l), b = past(s.v, i, l + 1); if (a !== null && b !== null && a !== b) z.push([idOf(collapse ? `l|${s.k}` : `l|${s.k}|${idx[i]}`), a - b]); } return z; });
  }
  const nG = col.size, exo = xs.map((_, j) => j).filter(j => role[j] === 'exog'), q0 = nG + exo.length + (sys ? 1 : 0); if (q0 > 500) throw new PanelError(`São ${q0} instrumentos. Junte os instrumentos por defasagem ou limite as defasagens.`);
  let nD = 0, nL = 0;
  for (const u of units) {
    const a = u.D.length, b = sys ? u.rows.length : 0; nD += a; nL += u.rows.length; u.a = a; u.m = a + b; u.y = new Float64Array(u.m); u.X = mat(u.m, p0); u.Z = mat(u.m, q0); u.t = new Float64Array(u.m);
    u.D.forEach(([i, j], r) => { u.t[r] = idx[i]; u.y[r] = dep[0].v[i] - dep[0].v[j]; xs.forEach((c, k) => { u.X[r][k] = c.v[i] - c.v[j]; }); u.zd[r].forEach(([k, v]) => { u.Z[r][k] = v; }); exo.forEach((k, e) => { u.Z[r][nG + e] = u.X[r][k]; }); });
    if (sys) u.rows.forEach((i, s) => { const r = a + s; u.t[r] = idx[i]; u.y[r] = dep[0].v[i]; xs.forEach((c, k) => { u.X[r][k] = c.v[i]; }); u.X[r][p0 - 1] = 1; u.zl[s].forEach(([k, v]) => { u.Z[r][k] = v; }); exo.forEach((k, e) => { u.Z[r][nG + e] = u.X[r][k]; }); u.Z[r][q0 - 1] = 1; });
  }
  // colunas de X redundantes (dummies de tempo) e instrumentos sempre zero saem
  const stack = (key, k) => { const o = new Float64Array(units.reduce((s, u) => s + u.m, 0)); let r = 0; for (const u of units) for (let i = 0; i < u.m; i++) o[r++] = u[key][i][k]; return o; };
  const order = sys ? [p0 - 1, ...Array.from({ length: p0 - 1 }, (_, i) => i)] : Array.from({ length: p0 }, (_, i) => i), qx = qrDecompose(order.map(k => stack('X', k))), keepX = qx.kept.map(k => order[k]).sort((a, b) => a - b), dropped = qx.dropped.map(k => all[order[k]]);
  if (!keepX.length) throw new PanelError('Nenhuma variável de X varia no tempo.');
  const keepZ = Array.from({ length: q0 }, (_, k) => k).filter(k => units.some(u => u.Z.some(r => r[k] !== 0))), kn = keepX.map(k => all[k]), p = kn.length, q = keepZ.length;
  for (const u of units) { u.X = u.X.map(r => Float64Array.from(keepX, k => r[k])); u.Z = u.Z.map(r => Float64Array.from(keepZ, k => r[k])); }
  // matriz inicial: variância de Δe e de e quando os erros são independentes e de mesma variância
  const W1 = mat(q, q), ZX = mat(q, p), Zy = new Float64Array(q);
  for (const u of units) {
    const H = (r, s) => { const d = u.t[r] - u.t[s]; if (r < u.a && s < u.a) return d === 0 ? 2 : Math.abs(d) === 1 ? -1 : 0; if (r >= u.a && s >= u.a) return d === 0 ? 1 : 0; const e = r < u.a ? d : -d; return e === 0 ? 1 : e === 1 ? -1 : 0; };
    const nz = u.Z.map(r => { const o = []; for (let k = 0; k < q; k++) if (r[k]) o.push(k); return o; });
    for (let r = 0; r < u.m; r++) { for (const k of nz[r]) { const v = u.Z[r][k]; Zy[k] += v * u.y[r]; for (let j = 0; j < p; j++) ZX[k][j] += v * u.X[r][j]; } for (let s = 0; s < u.m; s++) { const h = H(r, s); if (h) for (const k of nz[r]) { const v = h * u.Z[r][k]; for (const l of nz[s]) W1[k][l] += v * u.Z[s][l]; } } }
  }
  const { M: A1, rank } = ginv(W1); if (rank < p) throw new PanelError(`Há menos instrumentos (${rank}) que coeficientes (${p}). Amplie as defasagens ou retire variáveis.`);
  const XZ = T(ZX), solve = A => { const XA = mult(XZ, A), B = gaussInverse(mult(XA, ZX).map(r => Array.from(r)), p); if (!B) throw new PanelError('Os instrumentos não identificam o modelo. Retire variáveis ou amplie as defasagens.'); return { A, XA, B, b: vec(B, vec(XA, Zy)) }; };
  const resid = b => { for (const u of units) u.e = Float64Array.from(u.y, (v, r) => { let s = v; for (let j = 0; j < p; j++) s -= b[j] * u.X[r][j]; return s; }); };
  const ze = u => { const o = new Float64Array(q); for (let r = 0; r < u.m; r++) for (let k = 0; k < q; k++) if (u.Z[r][k]) o[k] += u.Z[r][k] * u.e[r]; return o; };
  const omega = () => { const O = mat(q, q); for (const u of units) { const z = ze(u); for (let k = 0; k < q; k++) if (z[k]) for (let l = 0; l < q; l++) O[k][l] += z[k] * z[l]; } return O; }, sumZe = () => { const s = new Float64Array(q); for (const u of units) ze(u).forEach((v, k) => { s[k] += v; }); return s; };
  const S1 = solve(A1); resid(S1.b); const O1 = omega(), z1 = sumZe(), mid = mult(mult(S1.XA, O1), T(S1.XA)), V1 = mult(mult(S1.B, mid), S1.B);
  let ss = 0, cnt = 0; for (const u of units) for (let r = sys ? u.a : 0; r < u.m; r++) { ss += u.e[r] ** 2; cnt++; } const s2 = ss / (cnt - p) / (sys ? 1 : 2), sargan = quad(z1, A1) / s2;
  const g2 = ginv(O1), S2 = solve(g2.M), e1 = units.map(u => u.e); let S = S1, V = V1;
  resid(S2.b); const z2 = sumZe(), hansen = quad(z2, g2.M);
  if (two) { // Windmeijer: a matriz de pesos também foi estimada
    const Az = vec(g2.M, z2), D = mat(p, p);
    for (let k = 0; k < p; k++) { const w = new Float64Array(q); units.forEach((u, a) => { const zx = new Float64Array(q), zz = new Float64Array(q); for (let r = 0; r < u.m; r++) for (let j = 0; j < q; j++) { const v = u.Z[r][j]; if (v) { zx[j] += v * u.X[r][k]; zz[j] += v * e1[a][r]; } } let s = 0, t = 0; for (let j = 0; j < q; j++) { s += zz[j] * Az[j]; t += zx[j] * Az[j]; } for (let j = 0; j < q; j++) w[j] += zx[j] * s + zz[j] * t; }); const c = vec(S2.B, vec(S2.XA, w)); for (let j = 0; j < p; j++) D[j][k] = c[j]; }
    const DV = mult(D, S2.B), DD = mult(mult(D, V1), T(D)); S = S2; V = S2.B.map((r, i) => Float64Array.from(r, (v, j) => v + DV[i][j] + DV[j][i] + DD[i][j]));
  } else resid(S1.b);
  const b = S.b, coefs = kn.map((nm, i) => { const se = Math.sqrt(Math.max(V[i][i], 0)), t = b[i] / se; return { name: nm, coef: b[i], se, t, p: 2 * cdf(-Math.abs(t)), ci_low: b[i] - Z95 * se, ci_high: b[i] + Z95 * se }; });
  // Arellano-Bond: correlação de ordem m nos resíduos em diferenças
  const ar = m => {
    let num = 0, v0 = 0; const wx = new Float64Array(p), zw = new Float64Array(q);
    for (const u of units) { const at = new Map(); for (let r = 0; r < u.a; r++) at.set(u.t[r], r); let s = 0; for (let r = 0; r < u.a; r++) { const l = at.get(u.t[r] - m); if (l === undefined) continue; s += u.e[l] * u.e[r]; for (let j = 0; j < p; j++) wx[j] += u.e[l] * u.X[r][j]; } num += s; v0 += s * s; if (s) ze(u).forEach((v, k) => { zw[k] += v * s; }); }
    const mid2 = vec(S.B, vec(S.XA, zw)); let c = 0; for (let j = 0; j < p; j++) c += wx[j] * mid2[j]; const v = v0 - 2 * c + quad(wx, V); return v > 0 && num !== 0 ? { z: num / Math.sqrt(v), p: 2 * cdf(-Math.abs(num / Math.sqrt(v))) } : null;
  };
  const tests = [], a1 = ar(1), a2 = ar(2), dfz = rank - p; if (a1) tests.push({ id: 'ar1', type: 'z', stat: a1.z, p: a1.p }); if (a2) tests.push({ id: 'ar2', type: 'z', stat: a2.z, p: a2.p });
  if (dfz > 0) tests.push({ id: 'hansen', type: 'χ²', df1: dfz, stat: hansen, p: chi2Pvalue(hansen, dfz) }, { id: 'sargan', type: 'χ²', df1: dfz, stat: sargan, p: chi2Pvalue(sargan, dfz) });
  const nm0 = kn.map((k, i) => (k === '(Intercept)' ? -1 : i)).filter(i => i >= 0), Vi = gaussInverse(nm0.map(i => nm0.map(j => V[i][j])), nm0.length); let chi2 = null; if (Vi) { let w = 0; nm0.forEach((i, r) => nm0.forEach((j, s) => { w += b[i] * Vi[r][s] * b[j]; })); chi2 = { stat: w, df: nm0.length, p: chi2Pvalue(w, nm0.length) }; }
  // efeito de longo prazo: β / (1 − soma das defasagens de Y)
  const lagAt = kn.map((k, i) => (role[names.indexOf(k)] === 'lag' ? i : -1)).filter(i => i >= 0), rho = lagAt.reduce((s, i) => s + b[i], 0), long = Math.abs(1 - rho) < 1e-6 ? [] : nm0.filter(i => !lagAt.includes(i) && !/\[/.test(kn[i])).map(i => { const G = new Float64Array(p); G[i] = 1 / (1 - rho); lagAt.forEach(j => { G[j] = b[i] / (1 - rho) ** 2; }); const est = b[i] / (1 - rho), se = Math.sqrt(Math.max(0, quad(G, V))); return { name: kn[i], est, se, p: 2 * cdf(-Math.abs(est / se)) }; });
  const N = units.length, warnings = [];
  if (rank > N) warnings.push(`São ${rank} instrumentos para ${N} unidades. Com instrumentos demais, o ajuste piora e o teste de Hansen perde força. Junte por defasagem ou limite as defasagens.`);
  if (N < 30) warnings.push(`Só ${N} unidades. O GMM dinâmico foi feito para muitas unidades e poucos períodos.`);
  if (rho >= 1) warnings.push('A soma dos coeficientes de Y defasado é 1 ou mais: o efeito de longo prazo não faz sentido.');
  if (g2.rank < rank) warnings.push('A matriz do segundo passo é singular: há instrumentos demais para o número de unidades.');
  const used = sys ? nL : nD, tt = units.map(u => u.rows.length);
  return {
    family: 'gmm', depvar: f.lhs, n: used, k: p, k_fe: 0, df_resid: used - p, df_inference: null, intercept: sys, se_type: two ? 'windmeijer' : 'gmm1', system: sys, steps: two ? 2 : 1, collapse, lag_min: lo, lag_max: hi === Infinity ? null : hi, endo: names.filter((_, j) => role[j] === 'endo'), pred: names.filter((_, j) => role[j] === 'pred'),
    fe: [], cluster: [], coefs, dropped, r2: null, r2_adj: null, r2_within: null, f_stat: null, chi2, ll: null, pseudo_r2: null, dist: 'z', units: N, instruments: rank, t_min: Math.min(...tt), t_max: Math.max(...tt), unit: pn.id, time: pn.time, tests, long, rho,
    missing_dropped: ds.kept - ok.reduce((a, v) => a + v, 0), sample: ds.sample(ok.reduce((a, v) => a + v, 0)), cuts: ds.cuts, exposure: null, formula: `${f.lhs} ~ ${f.terms.join(' + ')}`, warnings, _names: kn, _b: b, _V: V,
  };
}
module.exports = { gmmFull, estimateGMM: (d, p) => stripPrivate(gmmFull(d, p)) };
