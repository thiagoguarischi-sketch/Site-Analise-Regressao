'use strict';
/**
 * Demanda logit / nested logit (Berry, 1994) com IV, elasticidades, razões de diversão
 * e simulação de fusão (Bertrand-Nash, produtos diferenciados).
 *
 *   ln(s_jt) - ln(s_0t) = x_jt'β - α·p_jt + σ·ln(s_j|g,t) + ξ_jt
 *
 * s_jt = q_jt / M_t. Outside good: s_0t = 1 - Σ s_jt. Preço (e ln s_j|g) endógenos quando há instrumentos.
 */
const P = require('./panel');
const { estimateIV } = require('./iv');
const { PanelError, estimate } = P;
const { gaussInverse } = P._internals;

const MAX_ITER = 5000;

function rawCol(columns, name, label) {
  if (!name) throw new PanelError(`Informe a coluna de ${label}.`);
  const c = columns[name];
  if (!Array.isArray(c)) throw new PanelError(`Coluna "${name}" (${label}) não encontrada.`);
  return c;
}
const numOf = (v) => {
  if (v === null || v === undefined || v === '') return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (!s) return NaN;
  const t = /,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s;
  const x = Number(t);
  return Number.isFinite(x) ? x : NaN;
};

/* ───────── funções de participação ───────── */
// δ: utilidade média; nest: índice do ninho por produto; σ ∈ [0,1)
function sharesFromDelta(delta, nest, sigma) {
  const J = delta.length;
  const ng = Math.max(...nest) + 1;
  const Dg = new Float64Array(ng);
  const e = new Float64Array(J);
  for (let j = 0; j < J; j++) { e[j] = Math.exp(delta[j] / (1 - sigma)); Dg[nest[j]] += e[j]; }
  let denom = 1;
  for (let g = 0; g < ng; g++) if (Dg[g] > 0) denom += Math.pow(Dg[g], 1 - sigma);
  const s = new Float64Array(J), sg = new Float64Array(ng);
  for (let j = 0; j < J; j++) {
    s[j] = e[j] * Math.pow(Dg[nest[j]], -sigma) / denom;
    sg[nest[j]] += s[j];
  }
  const sjg = new Float64Array(J);
  for (let j = 0; j < J; j++) sjg[j] = s[j] / sg[nest[j]];
  return { s, sjg, incl: Math.log(denom) };
}

// ∂s_j/∂p_k (matriz J×J) dado α, σ
function dsdp(s, sjg, nest, alpha, sigma) {
  const J = s.length;
  const out = Array.from({ length: J }, () => new Float64Array(J));
  for (let j = 0; j < J; j++) for (let k = 0; k < J; k++) {
    let dd; // ∂s_j/∂δ_k
    if (j === k) dd = s[j] * (1 / (1 - sigma) - (sigma / (1 - sigma)) * sjg[j] - s[j]);
    else if (nest[j] === nest[k]) dd = -s[j] * ((sigma / (1 - sigma)) * sjg[k] + s[k]);
    else dd = -s[j] * s[k];
    out[j][k] = -alpha * dd;
  }
  return out;
}

function ownershipMatrix(firms) {
  const J = firms.length;
  return Array.from({ length: J }, (_, j) => Float64Array.from({ length: J }, (_, k) => (firms[j] === firms[k] ? 1 : 0)));
}
function deltaMatrix(ds, O) { // Δ_jk = -O_jk · ∂s_k/∂p_j
  const J = ds.length;
  return Array.from({ length: J }, (_, j) => Float64Array.from({ length: J }, (_, k) => -O[j][k] * ds[k][j]));
}
function matVec(A, v) { return Array.from(A, (r) => { let s = 0; for (let k = 0; k < v.length; k++) s += r[k] * v[k]; return s; }); }

function elasticityAndDiversion(p, s, ds) {
  const J = p.length;
  const eps = Array.from({ length: J }, (_, j) => Float64Array.from({ length: J }, (_, k) => ds[j][k] * p[k] / s[j]));
  const div = Array.from({ length: J }, (_, j) => Float64Array.from({ length: J }, (_, k) => (k === j ? 0 : -ds[j][k] / ds[j][j])));
  // desvio para o bem externo
  const out0 = div.map((r) => 1 - r.reduce((a, b) => a + b, 0));
  return { eps, div, out0 };
}

function hhiOf(shares, firms) {
  const m = new Map(); let tot = 0;
  shares.forEach((x, j) => { m.set(firms[j], (m.get(firms[j]) || 0) + x); tot += x; });
  let h = 0; for (const v of m.values()) h += (100 * v / tot) ** 2;
  return h;
}

function mergerSimulation(mk, alpha, sigma, mergeFirms, efficiency) {
  const { p, s, sjg, nest, firms, delta } = mk;
  const J = p.length;
  const O0 = ownershipMatrix(firms);
  const firms1 = firms.map((f) => (mergeFirms.includes(f) ? mergeFirms[0] : f));
  const O1 = ownershipMatrix(firms1);
  const ds0 = dsdp(s, sjg, nest, alpha, sigma);
  const D0 = deltaMatrix(ds0, O0);
  const inv0 = gaussInverse(D0.map((r) => Array.from(r)), J);
  if (!inv0) throw new PanelError('Matriz de derivadas singular no mercado escolhido.');
  const markup0 = matVec(inv0, Array.from(s));
  const c = p.map((pj, j) => pj - markup0[j]);
  if (c.some((x) => !(x > 0))) throw new PanelError('Custos marginais implícitos não positivos neste mercado (elasticidade/preço incompatíveis). Verifique o sinal e a magnitude do coeficiente de preço.');
  const c1 = c.map((x, j) => (mergeFirms.includes(firms[j]) ? x * (1 - efficiency) : x));
  // ponto fixo: p = c1 + Δ(p)^-1 s(p)
  let pn = Float64Array.from(p), conv = false, it = 0, resid = Infinity;
  for (; it < MAX_ITER; it++) {
    const dl = Float64Array.from(delta, (d, j) => d - alpha * (pn[j] - p[j]));
    const sh = sharesFromDelta(dl, nest, sigma);
    const ds = dsdp(sh.s, sh.sjg, nest, alpha, sigma);
    const inv = gaussInverse(deltaMatrix(ds, O1).map((r) => Array.from(r)), J);
    if (!inv) break;
    const mk1 = matVec(inv, Array.from(sh.s));
    let chg = 0; const next = new Float64Array(J);
    for (let j = 0; j < J; j++) { const tgt = c1[j] + mk1[j]; next[j] = pn[j] + 0.5 * (tgt - pn[j]); chg = Math.max(chg, Math.abs(tgt - pn[j])); }
    pn = next; resid = chg;
    if (chg < 1e-10) { conv = true; break; }
  }
  const dl = Float64Array.from(delta, (d, j) => d - alpha * (pn[j] - p[j]));
  const post = sharesFromDelta(dl, nest, sigma);
  const pre = sharesFromDelta(Float64Array.from(delta), nest, sigma);
  const dCS = (post.incl - pre.incl) / alpha; // por consumidor (unidade monetária)
  const inside = (arr) => arr.reduce((a, b) => a + b, 0);
  const pShare = (x) => x / inside(Array.from(pre.s));
  let wPre = 0, wPost = 0;
  for (let j = 0; j < J; j++) { wPre += pre.s[j] * p[j]; wPost += post.s[j] * pn[j]; }
  return {
    converged: conv, iterations: it + 1, residual: resid,
    products: p.map((_, j) => ({
      price_pre: p[j], price_post: pn[j], price_change_pct: 100 * (pn[j] / p[j] - 1), marginal_cost: c[j],
      share_pre: pre.s[j], share_post: post.s[j], merging: mergeFirms.includes(firms[j]),
    })),
    hhi_pre: hhiOf(Array.from(pre.s), firms), hhi_post: hhiOf(Array.from(post.s), firms1),
    avg_price_change_pct: 100 * (wPost / inside(Array.from(post.s)) / (wPre / inside(Array.from(pre.s))) - 1),
    delta_cs_per_consumer: dCS, outside_share_pre: 1 - inside(Array.from(pre.s)), outside_share_post: 1 - inside(Array.from(post.s)),
    pShare,
  };
}

function estimateDemand(dados, params = {}) {
  const columns = (dados && dados.columns) || {};
  const mk = rawCol(columns, params.market, 'mercado');
  const pr = rawCol(columns, params.product, 'produto');
  const qt = rawCol(columns, params.qty, 'quantidade');
  const px = rawCol(columns, params.price, 'preço');
  const nRows = mk.length;
  const sizeCol = params.size ? rawCol(columns, params.size, 'tamanho de mercado') : null;
  const sizeMult = Number(params.sizeMult);
  if (!sizeCol && !(sizeMult > 1)) throw new PanelError('Informe a coluna de tamanho de mercado ou um múltiplo > 1 do total vendido (ex.: 1,5).');
  const nestCol = params.nest ? rawCol(columns, params.nest, 'ninho') : null;
  const firmCol = params.firm ? rawCol(columns, params.firm, 'empresa') : null;
  const sigmaModel = !!nestCol;

  // linhas válidas
  const keep = [];
  for (let i = 0; i < nRows; i++) {
    const q = numOf(qt[i]), p = numOf(px[i]);
    if (mk[i] === null || mk[i] === '' || pr[i] === null || pr[i] === '') continue;
    if (!(q > 0) || !(p > 0)) continue;
    if (nestCol && (nestCol[i] === null || nestCol[i] === '')) continue;
    if (sizeCol && !(numOf(sizeCol[i]) > 0)) continue;
    keep.push(i);
  }
  if (keep.length < 10) throw new PanelError('Poucas observações válidas (quantidade e preço devem ser > 0).');
  if (keep.length > 100000) throw new PanelError('Máximo de 100.000 observações.');

  const mKey = keep.map((i) => String(mk[i]));
  const sumQ = new Map(), sumQg = new Map(), cntM = new Map(), cntG = new Map(), sizeM = new Map();
  keep.forEach((i, r) => {
    const q = numOf(qt[i]); const m = mKey[r];
    sumQ.set(m, (sumQ.get(m) || 0) + q); cntM.set(m, (cntM.get(m) || 0) + 1);
    if (sizeCol) sizeM.set(m, numOf(sizeCol[i]));
    if (nestCol) { const g = `${m}\u0001${nestCol[i]}`; sumQg.set(g, (sumQg.get(g) || 0) + q); cntG.set(g, (cntG.get(g) || 0) + 1); }
  });
  const yv = [], lnsjg = [], nNest = [], nMkt = [], sharesArr = [];
  for (let r = 0; r < keep.length; r++) {
    const i = keep[r], m = mKey[r], q = numOf(qt[i]);
    const M = sizeCol ? sizeM.get(m) : sumQ.get(m) * sizeMult;
    const s = q / M, s0 = 1 - sumQ.get(m) / M;
    if (!(s0 > 0)) throw new PanelError(`Mercado "${m}": soma das quantidades ≥ tamanho de mercado (participação do bem externo ≤ 0).`);
    sharesArr.push(s);
    yv.push(Math.log(s) - Math.log(s0));
    if (nestCol) {
      const g = `${m}\u0001${nestCol[i]}`;
      lnsjg.push(Math.log(q / sumQg.get(g))); nNest.push(cntG.get(g));
    }
    nMkt.push(cntM.get(m));
  }

  // colunas para o motor (originais usadas + construídas)
  const cols = {};
  const need = new Set([...(params.controls || []).flatMap(identsOf), ...(params.instruments || []).flatMap(identsOf), ...(params.fe || []), ...(params.cluster || [])]);
  for (const nm of need) if (columns[nm]) cols[nm] = keep.map((i) => columns[nm][i]);
  cols[params.price] = keep.map((i) => numOf(px[i]));
  cols.y_logit = yv;
  if (sigmaModel) cols.ln_sjg = lnsjg;
  const inst = [...(params.instruments || [])];
  if (params.autoInst && sigmaModel) { cols.n_nest = nNest; cols.n_mkt = nMkt; inst.push('n_nest', 'n_mkt'); }

  const ctrl = (params.controls || []).filter(Boolean);
  const endo = [params.price, ...(sigmaModel ? ['ln_sjg'] : [])];
  const fe = (params.fe || []).filter(Boolean), cluster = (params.cluster || []).filter(Boolean);
  const tail = (fe.length || cluster.length ? ` | ${fe.length ? fe.join(' + ') : '0'}` : '') + (cluster.length ? ` | ${cluster.join(' + ')}` : '');
  const useIV = inst.length > 0;
  const formula = useIV
    ? `y_logit ~ ${[...ctrl, `(${endo.join(' + ')} ~ ${inst.join(' + ')})`].join(' + ')}${tail}`
    : `y_logit ~ ${[...ctrl, ...endo].join(' + ')}${tail}`;
  const est = (useIV ? estimateIV : estimate)({ columns: cols }, { formula, se: params.se === 'hc1' ? 'hc1' : 'iid' });

  const coef = (nm) => est.coefs.find((c) => c.name === nm);
  const cp = coef(params.price);
  if (!cp) throw new PanelError('O coeficiente de preço foi descartado (colinearidade).');
  const alpha = -cp.coef;
  let sigma = 0, cs = null;
  if (sigmaModel) { cs = coef('ln_sjg'); if (!cs) throw new PanelError('O coeficiente σ foi descartado (colinearidade).'); sigma = cs.coef; }
  const warnings = [];
  if (!(alpha > 0)) warnings.push('Coeficiente de preço ≥ 0: demanda com inclinação positiva. Elasticidades e simulação não são confiáveis (revise instrumentos/controles).');
  if (sigmaModel && !(sigma >= 0 && sigma < 1)) warnings.push(`σ estimado = ${sigma.toFixed(3)} fora de [0, 1): o modelo nested logit é inconsistente com a teoria. Os cálculos usam σ truncado.`);
  const sigmaUse = sigmaModel ? Math.min(Math.max(sigma, 0), 0.999) : 0;
  const alphaUse = alpha > 0 ? alpha : NaN;

  // elasticidade própria por observação
  const ownEl = [];
  const prodStats = new Map();
  for (let r = 0; r < keep.length; r++) {
    const i = keep[r], p = numOf(px[i]), s = sharesArr[r];
    const sjgR = sigmaModel ? q2sjg(lnsjg[r]) : 0;
    const el = -alphaUse * p * (1 / (1 - sigmaUse) - (sigmaUse / (1 - sigmaUse)) * sjgR - s);
    ownEl.push(el);
    const nm = String(pr[i]); const st = prodStats.get(nm) || { n: 0, e: 0, p: 0, s: 0 };
    st.n++; st.e += el; st.p += p; st.s += s; prodStats.set(nm, st);
  }
  const finite = ownEl.filter(Number.isFinite).sort((a, b) => a - b);
  const meanEl = finite.reduce((a, b) => a + b, 0) / (finite.length || 1);
  const medEl = finite.length ? finite[Math.floor(finite.length / 2)] : NaN;

  // detalhe de um mercado
  const mktNames = [...sumQ.keys()];
  const chosen = params.simMarket !== undefined && params.simMarket !== '' && sumQ.has(String(params.simMarket)) ? String(params.simMarket) : mktNames[0];
  let detail = null, merger = null, hmtRes = null, mgrid = null, asens = null, coordRes = null, remRes = null;
  if (alpha > 0) {
    const idx = keep.map((i, r) => r).filter((r) => mKey[r] === chosen);
    const names = idx.map((r) => String(pr[keep[r]]));
    const nestKeys = idx.map((r) => (nestCol ? String(nestCol[keep[r]]) : '_'));
    const nestIdx = (() => { const m = new Map(); return nestKeys.map((k) => { if (!m.has(k)) m.set(k, m.size); return m.get(k); }); })();
    const p = idx.map((r) => numOf(px[keep[r]]));
    const s = Float64Array.from(idx.map((r) => sharesArr[r]));
    const sg = new Float64Array(Math.max(...nestIdx) + 1);
    s.forEach((x, j) => { sg[nestIdx[j]] += x; });
    const sjg = Float64Array.from(s, (x, j) => x / sg[nestIdx[j]]);
    const delta = Float64Array.from(idx.map((r, j) => yv[r] - sigmaUse * (sigmaModel ? Math.log(sjg[j]) : 0)));
    // δ_j = ln s_j - ln s_0 - σ ln s_j|g  (valores observados)
    const firms = idx.map((r) => (firmCol ? String(firmCol[keep[r]]) : String(pr[keep[r]])));
    const ds = dsdp(s, sjg, nestIdx, alphaUse, sigmaUse);
    const ed = elasticityAndDiversion(p, s, ds);
    detail = {
      market: chosen, n_products: idx.length, products: names, firms, prices: p, shares: Array.from(s), nests: nestKeys,
      elasticities: ed.eps.map((r) => Array.from(r)), diversion: ed.div.map((r) => Array.from(r)), diversion_outside: ed.out0,
    };
    if (params.merge && Array.isArray(params.merge.firms) && params.merge.firms.length >= 2) {
      const mf = params.merge.firms.map(String);
      for (const f of mf) if (!firms.includes(f)) throw new PanelError(`Empresa "${f}" não existe no mercado "${chosen}".`);
      if (new Set(mf).size < 2) throw new PanelError('Escolha duas empresas diferentes.');
      const eff = Number(params.merge.efficiency) || 0;
      const sim = mergerSimulation({ p, s, sjg, nest: nestIdx, firms, delta }, alphaUse, sigmaUse, mf, eff / 100);
      delete sim.pShare;
      sim.products.forEach((x, j) => { x.name = names[j]; x.firm = firms[j]; });
      sim.market = chosen; sim.firms_merged = mf; sim.efficiency_pct = eff; sim.market_size_note = sizeCol ? 'tamanho de mercado informado' : `tamanho de mercado = ${sizeMult} × total vendido`;
      merger = sim;
    }
    if (params.hmt || params.mergerGrid || params.alphaSens || params.coord || params.remedies) {
      const Mkt = sizeCol ? sizeM.get(chosen) : sumQ.get(chosen) * sizeMult;
      const pF = Float64Array.from(p);
      const buildMod = (k = 1) => {
        const a = alphaUse * k;
        const dl = (pv) => Float64Array.from(delta, (d, j) => d - a * (pv[j] - pF[j]));
        return { J: p.length, p: pF, names, firms, alpha: a, M: Mkt,
          shares: (pv) => sharesFromDelta(dl(pv), nestIdx, sigmaUse).s,
          ds: (pv) => { const sh = sharesFromDelta(dl(pv), nestIdx, sigmaUse); return dsdp(sh.s, sh.sjg, nestIdx, a, sigmaUse); },
          incl: (pv) => sharesFromDelta(dl(pv), nestIdx, sigmaUse).incl };
      };
      const H = require('./hmt');
      if (params.coord) { coordRes = H.runCoord(buildMod(), params.coord); coordRes.market = chosen; }
      if (params.remedies) { remRes = H.runRemedies(buildMod(), params.remedies); remRes.market = chosen; }
      if (params.hmt) { hmtRes = H.runSSNIP(buildMod(), params.hmt); hmtRes.market = chosen; }
      if (params.mergerGrid) { mgrid = H.runMergerGrid(buildMod(), params.mergerGrid.firms || [], params.mergerGrid); mgrid.market = chosen; }
      if (params.alphaSens && params.mergerGrid) {
        asens = H.runAlphaSens(buildMod, params.mergerGrid.firms.map(String), params.alphaSens.effs || [0, 5, 10], params.alphaSens.scales || [0.8, 0.9, 1, 1.1, 1.2]);
      }
    }
  }
  function q2sjg(l) { return Math.exp(l); }

  return {
    model: sigmaModel ? 'nested logit' : 'logit', estimator: useIV ? '2SLS' : 'OLS', formula: est.formula,
    n: est.n, markets: mktNames.length, alpha, sigma: sigmaModel ? sigma : null, sigma_se: cs ? cs.se : null, alpha_se: cp.se,
    coefs: est.coefs, r2: est.r2, se_type: est.se_type, first_stage: est.first_stage || null, wu_hausman: est.wu_hausman || null,
    overid: est.overid || null, weak_instruments: !!est.weak_instruments, min_first_stage_f: est.min_first_stage_f ?? null,
    fe: est.fe, cluster: est.cluster,
    elasticity: { own_mean: meanEl, own_median: medEl, inelastic_share: finite.filter((x) => x > -1).length / (finite.length || 1) },
    products: [...prodStats.entries()].slice(0, 200).map(([name, st]) => ({ name, n: st.n, own_elasticity: st.e / st.n, price: st.p / st.n, share: st.s / st.n })),
    market_detail: detail, merger, hmt: hmtRes, coord: coordRes, merger_grid: mgrid, remedies: remRes, alpha_sens: asens, warnings, markets_list: mktNames.slice(0, 500),
  };
}

function identsOf(str) { return (String(str).match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).filter((x) => !['log', 'ln', 'sqrt', 'sq', 'exp', 'I', 'factor', 'C', 'i'].includes(x)); }

module.exports = { estimateDemand, _internals: { sharesFromDelta, dsdp, mergerSimulation, ownershipMatrix } };
