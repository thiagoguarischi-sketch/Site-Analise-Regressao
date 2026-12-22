'use strict';
/**
 * IV / 2SLS com efeitos fixos (within), EP iid / HC1 / cluster (1 ou 2 vias).
 * Sintaxe:  y ~ x1 + x2 + (preco + qtd ~ z1 + z2) | efeitos fixos | cluster
 *
 * Convenções (idênticas ao OLS do painel, estilo ivreg2/ivreghdfe com "small"):
 *  - K = k + FE absorvidos; iid: s² = SQR/(n-K); HC1: n/(n-K); cluster: G/(G-1)·(n-1)/(n-K').
 *  - Resíduo estrutural e = y - X·b (X original, não o ajustado).
 *  - Diagnósticos: F do 1º estágio (instrumentos excluídos, com o EP escolhido),
 *    Durbin-Wu-Hausman (função de controle, Wald com o EP escolhido),
 *    Sargan (iid) / Hansen J (robusto/cluster) quando há sobreidentificação.
 */
const P = require('./panel');
const I = P._internals;
const { PanelError, parseFormula } = P;
const {
  LIMITS, dot, qrDecompose, invUpperFromCols, gaussInverse, symMatMul, makePSD, encode, absorbInPlace,
  isNested, connectedComponents, waldF, compress, buildMask, atomColumns, regressorColumns,
  splitTop, prepare, groupKeys, unitMean, tCrit, tPvalue, chi2Pvalue, fit,
} = I;

const colsFor = (ds, terms) => (terms.length ? regressorColumns(ds, terms) : []);

function parseIVTerms(terms) {
  const exog = []; const specs = [];
  for (const t of terms) {
    const s = t.trim();
    if (s.startsWith('(') && s.endsWith(')') && splitTop(s.slice(1, -1), '~').length === 2) {
      const [l, r] = splitTop(s.slice(1, -1), '~');
      const endo = splitTop(l, '+').map(x => x.trim()).filter(Boolean);
      const inst = splitTop(r, '+').map(x => x.trim()).filter(Boolean);
      if (!endo.length || !inst.length) throw new PanelError('Use (endógena ~ instrumento1 + instrumento2) com ao menos 1 de cada.');
      specs.push({ endo, inst });
    } else exog.push(s);
  }
  if (!specs.length) throw new PanelError('Nenhuma parte IV. Use:  y ~ x1 + (preco ~ z1 + z2) | efeitos fixos | cluster');
  return { exog, endo: specs.flatMap(s => s.endo), inst: specs.flatMap(s => s.inst) };
}

function meatHCcols(cols, e, n) {
  const p = cols.length;
  const M = Array.from({ length: p }, () => new Float64Array(p));
  for (let i = 0; i < n; i++) {
    const e2 = e[i] * e[i];
    for (let a = 0; a < p; a++) {
      const xa = cols[a][i] * e2;
      if (xa === 0) continue;
      for (let c = a; c < p; c++) M[a][c] += xa * cols[c][i];
    }
  }
  for (let a = 0; a < p; a++) for (let c = 0; c < a; c++) M[a][c] = M[c][a];
  return M;
}
function meatClusterCols(cols, e, codes, G, n) {
  const p = cols.length;
  const S = new Float64Array(G * p);
  for (let i = 0; i < n; i++) { const g = codes[i] * p; for (let a = 0; a < p; a++) S[g + a] += cols[a][i] * e[i]; }
  const M = Array.from({ length: p }, () => new Float64Array(p));
  for (let g = 0; g < G; g++) for (let a = 0; a < p; a++) {
    const sa = S[g * p + a];
    if (sa === 0) continue;
    for (let c = 0; c < p; c++) M[a][c] += sa * S[g * p + c];
  }
  return M;
}
const scaleM = (M, f) => M.map(r => Array.from(r, x => x * f));

const estimateIV = (dados, params) => I.stripPrivate(ivFull(dados, params));
function ivFull(dados, params = {}) {
  const ds = prepare(dados, params);
  const f = parseFormula(params.formula);
  const parsed = parseIVTerms(f.terms);

  const dep = atomColumns(ds, f.lhs);
  if (dep.length !== 1) throw new PanelError('A variável dependente deve ser uma única coluna numérica.');

  const exogC = colsFor(ds, parsed.exog);
  const endoC = colsFor(ds, parsed.endo);
  let instC = colsFor(ds, parsed.inst);
  const exogNames = new Set(exogC.map(c => c.name));
  for (const c of endoC) if (exogNames.has(c.name)) throw new PanelError(`"${c.name}" aparece como exógena e como endógena.`);
  instC = instC.filter(c => !exogNames.has(c.name)); // instrumento já incluído = exógena
  const endoNames = new Set(endoC.map(c => c.name));
  if (instC.some(c => endoNames.has(c.name))) throw new PanelError('Uma variável endógena não pode ser instrumento dela mesma.');
  if (!endoC.length) throw new PanelError('Nenhuma variável endógena.');
  if (exogC.length + endoC.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores.`);

  const feFull = f.fe.map(nm => groupKeys(ds, nm)), clFull = f.cluster.map(nm => groupKeys(ds, nm));

  const numeric = [dep[0].v, ...exogC.map(c => c.v), ...endoC.map(c => c.v), ...instC.map(c => c.v)];
  const mask = buildMask(ds.n, [...numeric, ...(ds.w ? [ds.w] : [])], [...feFull.map(x => x.keys), ...clFull.map(x => x.keys)], ds.keep);
  const comp = compress(numeric, mask);
  const y = comp[0];
  const nEx = exogC.length, nEn = endoC.length;
  const exog = comp.slice(1, 1 + nEx);
  const endo = comp.slice(1 + nEx, 1 + nEx + nEn);
  const inst = comp.slice(1 + nEx + nEn);
  const feKeys = feFull.map(x => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const clKeys = clFull.map(x => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const n = y.length;
  const w = ds.w && n ? unitMean(compress([ds.w], mask)[0]) : null, sw = w ? Float64Array.from(w, Math.sqrt) : null;
  if (n < 5) throw new PanelError('Observações insuficientes.');

  const se = params.se === 'hc1' ? 'hc1' : 'iid', hac = I.hacOf(ds, params, f, mask);
  const hasFE = feKeys.length > 0;
  const hasInt = !hasFE && !f.noint;
  const fe = feKeys.map(x => ({ name: x.name, ...encode(x.keys) }));
  let dofFE = 0;
  if (hasFE) {
    const sumG = fe.reduce((s, x) => s + x.G, 0);
    dofFE = fe.length === 1 ? fe[0].G : fe.length === 2 ? sumG - connectedComponents(fe) : sumG - (fe.length - 1);
  }

  // ---- variáveis de trabalho (absorvendo FE) ----
  const absorbAll = (arrs) => arrs.map(a => { const v = Float64Array.from(a); if (hasFE) absorbInPlace(v, fe, w); if (w) for (let i = 0; i < n; i++) v[i] *= sw[i]; return v; });
  const yw = absorbAll([y])[0];
  const exw = absorbAll(exog), enw = absorbAll(endo), inw = absorbAll(inst);
  const one = sw || new Float64Array(n).fill(1);

  // X = [(const), exog, endo]; Z = [(const), exog, inst]
  const xNames = [...(hasInt ? ['(Intercept)'] : []), ...exogC.map(c => c.name), ...endoC.map(c => c.name)];
  const xCols = [...(hasInt ? [one] : []), ...exw, ...enw];
  const isEndo = xNames.map(nm => endoNames.has(nm));

  const qx = qrDecompose(xCols);
  if (qx.dropped.length) {
    const dn = qx.dropped.map(j => xNames[j]);
    if (dn.some(nm => endoNames.has(nm))) throw new PanelError(`Endógena colinear com os controles: ${dn.join(', ')}.`);
  }
  const keptX = qx.kept;
  const kNames = keptX.map(j => xNames[j]);
  const kEndo = keptX.map(j => isEndo[j]);
  const Xk = keptX.map(j => xCols[j]);
  const droppedExog = qx.dropped.map(j => xNames[j]);

  const exoKeptIdx = keptX.filter(j => !isEndo[j]);
  const zNames = [], zCols = [];
  for (const j of exoKeptIdx) { zNames.push(xNames[j]); zCols.push(xCols[j]); }
  const nExK = zCols.length;
  const instKeepNames = [];
  const qzAll = qrDecompose([...zCols, ...inw]);
  const instIdxKept = qzAll.kept.filter(j => j >= nExK).map(j => j - nExK);
  const droppedInst = qzAll.dropped.filter(j => j >= nExK).map(j => instC[j - nExK].name);
  for (const j of instIdxKept) { zNames.push(instC[j].name); zCols.push(inw[j]); instKeepNames.push(instC[j].name); }
  const nEndoK = kEndo.filter(Boolean).length;
  const L = instKeepNames.length;
  if (L < nEndoK) throw new PanelError(`Instrumentos insuficientes: ${L} válido(s) para ${nEndoK} endógena(s) (condição de ordem).`);

  const { Q: Qz } = qzAll;
  const p = Xk.length;
  // X̂ = projeção de cada coluna de X em Z
  const Xh = Xk.map((x, a) => {
    if (!kEndo[a]) return x;
    const out = new Float64Array(n);
    for (const q of Qz) { const c = dot(q, x); for (let i = 0; i < n; i++) out[i] += c * q[i]; }
    return out;
  });
  const qh = qrDecompose(Xh);
  if (qh.dropped.length) throw new PanelError('Instrumentos insuficientes/colineares: segundo estágio com colunas redundantes.');
  const { Q: Qh, Rcols } = qh;
  const qty = Qh.map(q => dot(q, yw));
  const { inv: Rinv } = invUpperFromCols(Rcols);
  const b = new Float64Array(p);
  for (let i = 0; i < p; i++) { let s = 0; for (let j = i; j < p; j++) s += Rinv[i][j] * qty[j]; b[i] = s; }
  const B = Array.from({ length: p }, () => new Float64Array(p));
  for (let i = 0; i < p; i++) for (let j = i; j < p; j++) {
    let s = 0;
    for (let k = Math.max(i, j); k < p; k++) s += Rinv[i][k] * Rinv[j][k];
    B[i][j] = s; B[j][i] = s;
  }
  // resíduo estrutural
  const e = Float64Array.from(yw);
  for (let a = 0; a < p; a++) { const ba = b[a], X = Xk[a]; for (let i = 0; i < n; i++) e[i] -= ba * X[i]; }
  let rss = 0;
  for (let i = 0; i < n; i++) rss += e[i] * e[i];

  const K = p + (hasFE ? dofFE : 0);
  const dfResid = n - K;
  if (dfResid <= 0) throw new PanelError(`Graus de liberdade insuficientes (n = ${n}, parâmetros = ${K}).`);
  const sandwich = (meat) => symMatMul(symMatMul(B, meat, p), B, p);

  // vcov (genérico: recebe as colunas "instrumentadas" e o resíduo)
  const vcovFor = (cols, pdim, bread, kcount) => {
    const sw = (meat) => symMatMul(symMatMul(bread, meat, pdim), bread, pdim);
    let adjUsed = n / (n - kcount), V, seType = se, dfInf = n - kcount, clusterInfo = [], psdFixed = false, nestedFE = [];
    if (hac) {
      seType = hac.kind; let f = n / (n - kcount);
      if (hac.kind === 'dk') { f = hac.T / (hac.T - 1) * ((n - 1) / (n - kcount)); dfInf = hac.T - 1; }
      adjUsed = f; const psd = makePSD(sw(scaleM(I.hacMeat(cols, e, hac), f)), pdim); V = psd.V; psdFixed = psd.fixed;
    } else if (clKeys.length) {
      seType = clKeys.length === 1 ? 'cluster' : 'cluster2';
      const cl = clKeys.map(c => ({ name: c.name, ...encode(c.keys) }));
      for (const c of cl) if (c.G < 2) throw new PanelError(`Cluster "${c.name}" tem apenas 1 grupo.`);
      let dofCounted = hasFE ? dofFE : 0;
      if (hasFE) {
        for (const x of fe) if (cl.some(c => isNested(x, c))) { dofCounted -= x.G; nestedFE.push(x.name); }
        if (dofCounted < 0) dofCounted = 0;
        if (nestedFE.length) dofCounted++; // constante absorvida, como em panel.js
      }
      const Kc = pdim + dofCounted;
      if (n - Kc <= 0) throw new PanelError('Graus de liberdade insuficientes para o ajuste de cluster.');
      const Gmin = Math.min(...cl.map(c => c.G));
      const adj = () => (Gmin / (Gmin - 1)) * ((n - 1) / (n - Kc));
      adjUsed = adj();
      clusterInfo = cl.map(c => ({ name: c.name, groups: c.G }));
      if (cl.length === 1) V = sw(scaleM(meatClusterCols(cols, e, cl[0].codes, cl[0].G, n), adj(cl[0].G)));
      else {
        const inter = encode(clKeys[0].keys.map((k, i) => `${k}\u0001${clKeys[1].keys[i]}`));
        const V1 = sw(scaleM(meatClusterCols(cols, e, cl[0].codes, cl[0].G, n), adj(cl[0].G)));
        const V2 = sw(scaleM(meatClusterCols(cols, e, cl[1].codes, cl[1].G, n), adj(cl[1].G)));
        const V12 = sw(scaleM(meatClusterCols(cols, e, inter.codes, inter.G, n), adj(inter.G)));
        const psd = makePSD(V1.map((r, i) => r.map((x, j) => x + V2[i][j] - V12[i][j])), pdim);
        V = psd.V; psdFixed = psd.fixed;
      }
      dfInf = Math.min(...cl.map(c => c.G)) - 1;
    } else if (se === 'hc1') {
      V = sw(scaleM(meatHCcols(cols, e, n), n / (n - kcount)));
    } else {
      const s2 = rss / (n - kcount);
      V = bread.map(r => Array.from(r, x => x * s2));
    }
    return { adjUsed, V, seType, dfInf, clusterInfo, psdFixed, nestedFE };
  };
  const vc = vcovFor(Xh, p, B, K);
  const V = vc.V;
  const tc = tCrit(0.05, vc.dfInf);
  const coefs = [];
  for (let i = 0; i < p; i++) {
    const sei = Math.sqrt(Math.max(V[i][i], 0));
    const t = b[i] / sei;
    coefs.push({ name: kNames[i], coef: b[i], se: sei, t, p: tPvalue(t, vc.dfInf), ci_low: b[i] - tc * sei, ci_high: b[i] + tc * sei, endogenous: kEndo[i] });
  }

  // R²
  let ymean = 0;
  const wt = w ? (i) => w[i] : () => 1;
  for (let i = 0; i < n; i++) ymean += wt(i) * y[i];
  ymean /= n;
  let tssTotal = 0;
  if (hasInt || hasFE) for (let i = 0; i < n; i++) tssTotal += wt(i) * (y[i] - ymean) ** 2; else for (let i = 0; i < n; i++) tssTotal += wt(i) * y[i] * y[i];
  const dfc = (hasInt || hasFE) ? n - 1 : n;
  const r2 = tssTotal > 0 ? 1 - rss / tssTotal : NaN;
  const r2adj = tssTotal > 0 ? 1 - (1 - r2) * dfc / dfResid : NaN;
  let tssW = 0; for (let i = 0; i < n; i++) tssW += yw[i] * yw[i];
  const r2Within = hasFE && tssW > 0 ? 1 - rss / tssW : null;

  const idx = kNames.map((nm, i) => (nm === '(Intercept)' ? -1 : i)).filter(i => i >= 0);
  const Fw = idx.length ? waldF(b, V, idx, vc.dfInf) : null;

  /* ───── diagnósticos ───── */
  const keptExogNames = zNames.slice(0, nExK).filter(nm => nm !== '(Intercept)');
  const keptExogCols = exog.filter((_, i) => keptExogNames.includes(exogC[i].name));
  const keptInstCols = instIdxKept.map(j => inst[j]);
  // 1º estágio
  const firstStage = [];
  const vhats = [], vhatNames = [];
  endoC.forEach((ec, j) => {
    if (!kNames.includes(ec.name)) return;
    const r = fit({
      depName: ec.name, y: Float64Array.from(endo[j]), xNames: [...keptExogNames, ...instKeepNames],
      xCols: [...keptExogCols, ...keptInstCols], noint: f.noint, feKeys, clusterKeys: clKeys, se, w, hac,
    });
    const iIdx = instKeepNames.map(nm => r._names.indexOf(nm)).filter(i => i >= 0);
    const W = iIdx.length ? waldF(r._b, r._V, iIdx, r.df_inference) : { f: NaN, df1: 0, df2: r.df_inference, p: NaN };
    firstStage.push({
      endogenous: ec.name, f: W.f, df1: W.df1, df2: W.df2, p: W.p, r2: r.r2, r2_within: r.r2_within, n: r.n,
      instruments: iIdx.map(i => r.coefs[i]),
    });
    vhats.push(r._e); vhatNames.push(`vhat_${ec.name}`);
  });

  // Durbin-Wu-Hausman (função de controle)
  let wu = null;
  try {
    const cf = fit({
      depName: f.lhs, y: Float64Array.from(y),
      xNames: [...keptExogNames, ...kNames.filter((nm, i) => kEndo[i]), ...vhatNames],
      xCols: [...keptExogCols, ...endo.filter((_, j) => kNames.includes(endoC[j].name)), ...vhats],
      noint: f.noint, feKeys, clusterKeys: clKeys, se, w, hac,
    });
    const vi = vhatNames.map(nm => cf._names.indexOf(nm)).filter(i => i >= 0);
    if (vi.length) {
      const W = waldF(cf._b, cf._V, vi, cf.df_inference);
      wu = { f: W.f, df1: W.df1, df2: W.df2, p: W.p, test: 'Durbin-Wu-Hausman (função de controle)' };
    }
  } catch (_) { wu = null; }

  // Sargan / Hansen J
  let overid = null;
  const dfJ = L - nEndoK;
  if (dfJ > 0) {
    const zc = zCols, q = zc.length;
    const g = new Float64Array(q);
    for (let a = 0; a < q; a++) g[a] = dot(zc[a], e);
    let J, label;
    if (se === 'iid' && !clKeys.length && !hac) {
      // Sargan = e'Z(Z'Z)^-1Z'e / (e'e/n)
      let ess = 0;
      for (const qv of Qz) { const c = dot(qv, e); ess += c * c; }
      J = ess / (rss / n); label = 'Sargan';
    } else {
      let S;
      if (hac) S = makePSD(I.hacMeat(zc, e, hac), q).V;
      else if (clKeys.length) {
        const cl = clKeys.map(c => encode(c.keys));
        if (cl.length === 1) S = meatClusterCols(zc, e, cl[0].codes, cl[0].G, n);
        else {
          const inter = encode(clKeys[0].keys.map((k, i) => `${k}\u0001${clKeys[1].keys[i]}`));
          const S1 = meatClusterCols(zc, e, cl[0].codes, cl[0].G, n), S2 = meatClusterCols(zc, e, cl[1].codes, cl[1].G, n), S12 = meatClusterCols(zc, e, inter.codes, inter.G, n);
          S = makePSD(S1.map((r, i) => Array.from(r, (x, j) => x + S2[i][j] - S12[i][j])), q).V;
        }
      } else S = meatHCcols(zc, e, n);
      const Si = gaussInverse(Array.from(S, r => Array.from(r)), q);
      if (Si) {
        // J exige o GMM eficiente em dois passos (pesos S⁻¹ dos resíduos do 2SLS); com o β do 2SLS a estatística fica inflada
        const ZX = zc.map(z => Xk.map(x => dot(z, x))), Zy = zc.map(z => dot(z, yw));
        const SZX = Si.map(row => Xk.map((_, k) => row.reduce((s, v, c) => s + v * ZX[c][k], 0)));
        const A = Xk.map((_, i) => Xk.map((__, k) => ZX.reduce((s, r, a) => s + r[i] * SZX[a][k], 0)));
        const Ai = gaussInverse(A, p);
        if (Ai) {
          const rhs = Xk.map((_, i) => Zy.reduce((s, v, a) => s + SZX[a][i] * v, 0));
          const bg = Ai.map(r => r.reduce((s, v, k) => s + v * rhs[k], 0));
          for (let a = 0; a < q; a++) g[a] = Zy[a] - ZX[a].reduce((s, v, k) => s + v * bg[k], 0);
          J = 0; for (let a = 0; a < q; a++) for (let c = 0; c < q; c++) J += g[a] * Si[a][c] * g[c];
        }
      }
      label = 'Hansen J';
    }
    if (J !== undefined) overid = { stat: J, df: dfJ, p: chi2Pvalue(J, dfJ), test: label };
  }


  // Anderson-Rubin (robusto a instrumentos fracos) — uma endógena
  let ar = null;
  if (params.ar && nEndoK === 1 && L >= 1) {
    const j0 = endoC.findIndex(c => kNames.includes(c.name));
    const xe = endo[j0]; const ci = coefs.find(c => c.endogenous);
    const arP = (b0) => {
      const y0 = Float64Array.from(y, (v, i) => v - b0 * xe[i]);
      const r = fit({ depName: 'ar', y: y0, xNames: [...keptExogNames, ...instKeepNames], xCols: [...keptExogCols, ...keptInstCols], noint: f.noint, feKeys, clusterKeys: clKeys, se, w, hac });
      const iIdx = instKeepNames.map(nm => r._names.indexOf(nm)).filter(i2 => i2 >= 0);
      if (!iIdx.length) return { f: NaN, p: NaN, df1: 0, df2: r.df_inference };
      return waldF(r._b, r._V, iIdx, r.df_inference);
    };
    const alpha = Number(params.ar.alpha) || 0.05;
    const center = ci.coef, scale = ci.se > 0 ? ci.se : Math.abs(center) * 0.1 + 1;
    const wide = Number(params.ar.width) || 12;
    const N = 121; const grid = []; let inside = [];
    for (let i = 0; i < N; i++) { const b0 = center + (i / (N - 1) * 2 - 1) * wide * scale; const w = arP(b0); grid.push({ b: b0, f: w.f, p: w.p }); }
    // conjunto de confiança: segmentos contíguos com p > alpha
    const segs = []; let cur = null;
    grid.forEach((g, i) => { if (g.p > alpha) { if (!cur) cur = { lo: g.b, hi: g.b, i0: i, i1: i }; else { cur.hi = g.b; cur.i1 = i; } } else if (cur) { segs.push(cur); cur = null; } });
    if (cur) segs.push(cur);
    const refine = (inB, outB) => { let a2 = inB, b2 = outB; for (let k = 0; k < 30; k++) { const m2 = (a2 + b2) / 2; if (arP(m2).p > alpha) a2 = m2; else b2 = m2; } return a2; };
    segs.forEach(sg => {
      sg.open_lo = sg.i0 === 0; sg.open_hi = sg.i1 === N - 1;
      if (!sg.open_lo) sg.lo = refine(grid[sg.i0].b, grid[sg.i0 - 1].b);
      if (!sg.open_hi) sg.hi = refine(grid[sg.i1].b, grid[sg.i1 + 1].b);
    });
    const w0 = arP(0), wh = arP(center);
    ar = { alpha, coef: ci.name, p_zero: w0.p, f_zero: w0.f, df1: w0.df1, df2: w0.df2, p_at_2sls: wh.p, set: segs, unbounded: segs.some(sg => sg.open_lo || sg.open_hi), empty: segs.length === 0,
      grid: grid.filter((_, i) => i % 3 === 0).map(g => ({ b: g.b, p: g.p })), wald_ci: [ci.ci_low, ci.ci_high], test: 'Anderson-Rubin (Wald nos instrumentos excluídos, mesmo EP)' };
  }

  const minF = firstStage.length ? Math.min(...firstStage.map(s => s.f)) : null;
  return {
    depvar: f.lhs, n, k: p, k_fe: hasFE ? dofFE : 0, df_resid: dfResid, df_inference: vc.dfInf,
    intercept: hasInt, se_type: vc.seType, method: '2SLS',
    fe: fe.map(x => ({ name: x.name, levels: x.G, nested_in_cluster: vc.nestedFE.includes(x.name) })),
    cluster: vc.clusterInfo, coefs, dropped: droppedExog,
    endogenous: endoC.filter(c => kNames.includes(c.name)).map(c => c.name),
    instruments: instKeepNames, instruments_dropped: droppedInst,
    r2, r2_adj: r2adj, r2_within: r2Within,
    f_stat: Fw ? Fw.f : null, f_df1: Fw ? Fw.df1 : null, f_df2: Fw ? Fw.df2 : null, f_p: Fw ? Fw.p : null,
    rss, sigma: Math.sqrt(rss / dfResid),
    first_stage: firstStage, min_first_stage_f: minF, weak_instruments: minF !== null && minF < 10,
    ar, wu_hausman: wu, overid, missing_dropped: ds.kept - mask.count, sample: ds.sample(mask.count), cuts: ds.cuts, psd_corrected: vc.psdFixed,
    formula: f.lhs + ' ~ ' + f.terms.join(' + ') + (f.noint ? ' - 1' : '') +
      (f.fe.length || f.cluster.length ? ' | ' + (f.fe.length ? f.fe.join(' + ') : '0') : '') +
      (f.cluster.length ? ' | ' + f.cluster.join(' + ') : ''),
    _names: kNames, _b: b, _V: V, _Xk: Xh, _B: B, _adj: vc.adjUsed, _e: sw ? e.map((v, i) => v / sw[i]) : e, _ds: ds, _f: f, _mask: mask, _terms: [...parsed.exog, ...parsed.endo], _y: y, _w: w, _hac: hac, ...I.hacInfo(hac), _feKeys: feKeys, _clKeys: clKeys, _yFull: dep[0].v,
  };
}

module.exports = { estimateIV, ivFull };
