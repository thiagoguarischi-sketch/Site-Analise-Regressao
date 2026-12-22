'use strict';
/**
 * Ferramentas de antitruste sobre um modelo de demanda estimado (logit, nested logit ou BLP) em UM mercado.
 *  - Teste do monopolista hipotético (SSNIP) e busca do menor mercado relevante;
 *  - Fusão com grade de eficiências: eficiência necessária, repasse (pass-through), bem-estar (consumidor, produtor, total);
 *  - Sensibilidade à elasticidade (escala de α).
 *
 * Adaptador de modelo:
 *   { J, p:Float64Array, names[], firms[], alpha, M (tamanho do mercado em consumidores),
 *     shares(pvec) -> Float64Array, ds(pvec) -> matriz J×J com ds[j][k] = ∂s_j/∂p_k, incl(pvec) -> utilidade esperada máxima (média) }
 */
const { PanelError } = require('./panel');
const { gaussInverse } = require('./panel')._internals;

const MAXIT = 3000;

const ownerM = (f) => Array.from({ length: f.length }, (_, j) => Float64Array.from({ length: f.length }, (_, k) => (f[j] === f[k] ? 1 : 0)));
function markupOf(mod, pv, owners) {
  const J = mod.J; const s = mod.shares(pv), ds = mod.ds(pv), O = ownerM(owners);
  const D = Array.from({ length: J }, (_, j) => Array.from({ length: J }, (_, k) => -O[j][k] * ds[k][j]));
  const inv = gaussInverse(D, J);
  if (!inv) throw new PanelError('Matriz de derivadas singular no mercado escolhido.');
  return { mk: inv.map((r) => r.reduce((a, x, k) => a + x * s[k], 0)), s };
}
function implicitCosts(mod, owners) {
  const { mk } = markupOf(mod, mod.p, owners);
  const c = Array.from(mod.p, (x, j) => x - mk[j]);
  if (c.some((x) => !(x > 0))) throw new PanelError('Custos marginais implícitos não positivos neste mercado. Verifique o sinal e a magnitude do coeficiente de preço.');
  return c;
}
// equilíbrio de Nash com propriedade `owners`; `free[j]` = preço reotimizado (senão fica em p0[j])
function nash(mod, owners, c, free, p0, cap) {
  const J = mod.J; let pn = Float64Array.from(p0 || mod.p);
  for (let it = 0; it < MAXIT; it++) {
    const { mk } = markupOf(mod, pn, owners);
    let chg = 0; const nx = Float64Array.from(pn);
    for (let j = 0; j < J; j++) { if (free && !free[j]) continue; let t = c[j] + mk[j]; if (cap && t > cap[j]) t = cap[j]; nx[j] = pn[j] + 0.5 * (t - pn[j]); chg = Math.max(chg, Math.abs(t - pn[j])); }
    pn = nx; if (chg < 1e-10) return { p: pn, converged: true };
  }
  return { p: pn, converged: false };
}
const sumIdx = (a, idx) => idx.reduce((s, j) => s + a[j], 0);

/* ───────── SSNIP ───────── */
function ssnip(mod, set, x, c) {
  const p = mod.p, J = mod.J; const s0 = mod.shares(p);
  const pn = Float64Array.from(p); set.forEach((j) => { pn[j] = p[j] * (1 + x); });
  const s1 = mod.shares(pn);
  const q0 = sumIdx(s0, set), q1 = sumIdx(s1, set);
  let pi0 = 0, pi1 = 0, rev0 = 0; set.forEach((j) => { pi0 += (p[j] - c[j]) * s0[j]; pi1 += (pn[j] - c[j]) * s1[j]; rev0 += p[j] * s0[j]; });
  const m = pi0 / rev0; // margem média ponderada pela receita
  const actual = 1 - q1 / q0, critical = x / (x + m);
  // monopolista hipotético otimiza preços do conjunto (demais preços fixos)
  const free = Array.from({ length: J }, (_, j) => set.includes(j));
  const owners = Array.from({ length: J }, (_, j) => (set.includes(j) ? 'HM' : `o${j}`));
  const opt = nash(mod, owners, c, free, p);
  let w0 = 0, w1 = 0; set.forEach((j) => { w0 += s0[j] * p[j]; w1 += s0[j] * opt.p[j]; });
  return { x_pct: 100 * x, margin_pct: 100 * m, actual_loss_pct: 100 * actual, critical_loss_pct: 100 * critical, profit_change_pct: 100 * (pi1 / pi0 - 1), profitable: pi1 > pi0 + 1e-14, optimal_price_increase_pct: 100 * (w1 / w0 - 1), optimal_converged: opt.converged };
}
function diversionFrom(mod, i) { const ds = mod.ds(mod.p); return Array.from({ length: mod.J }, (_, k) => (k === i ? 0 : -ds[k][i] / ds[i][i])); }

function smallestMarket(mod, start, x, c) {
  let set = [...start]; const steps = []; const s = mod.shares(mod.p);
  const D = Array.from({ length: mod.J }, (_, i) => diversionFrom(mod, i));
  for (let g = 0; g <= mod.J; g++) {
    const r = ssnip(mod, set, x, c);
    steps.push({ products: set.map((j) => mod.names[j]), ...r, share_pct: 100 * sumIdx(s, set) });
    if (r.profitable || set.length === mod.J) break;
    let best = -1, bv = -1;
    for (let k = 0; k < mod.J; k++) { if (set.includes(k)) continue; let v = 0, w = 0; set.forEach((i) => { v += s[i] * D[i][k]; w += s[i]; }); v /= w; if (v > bv) { bv = v; best = k; } }
    set = [...set, best]; steps[steps.length - 1].next_added = mod.names[best]; steps[steps.length - 1].next_diversion_pct = 100 * bv;
  }
  const last = steps[steps.length - 1];
  return { steps, market: last.products, satisfied: last.profitable, includes_all: last.products.length === mod.J };
}

function runSSNIP(mod, params) {
  const x = (Number(params.x) || 5) / 100; if (!(x > 0 && x < 1)) throw new PanelError('Aumento SSNIP deve estar entre 0% e 100%.');
  const c = implicitCosts(mod, mod.firms);
  const names = (params.products || []).map(String);
  const set = names.map((nm) => mod.names.indexOf(nm)).filter((j) => j >= 0);
  if (!set.length) throw new PanelError('Escolha ao menos um produto como mercado candidato.');
  const test = ssnip(mod, set, x, c);
  const expand = smallestMarket(mod, set, x, c);
  const s = mod.shares(mod.p);
  return { candidate: set.map((j) => mod.names[j]), candidate_share_pct: 100 * sumIdx(s, set), test, expansion: expand, outside_share_pct: 100 * (1 - sumIdx(s, [...s.keys()])) };
}

/* ───────── fusão, eficiências e bem-estar ───────── */
function mergerCase(mod, mergeFirms, e, c) {
  const J = mod.J, p = mod.p;
  const f1 = mod.firms.map((f) => (mergeFirms.includes(f) ? mergeFirms[0] : f));
  const mg = mod.firms.map((f) => mergeFirms.includes(f));
  const c1 = c.map((x, j) => (mg[j] ? x * (1 - e) : x));
  const eq = nash(mod, f1, c1, null, p);
  const pn = eq.p; const s0 = mod.shares(p), s1 = mod.shares(pn);
  const idx = [...Array(J).keys()].filter((j) => mg[j]);
  let a0 = 0, a1 = 0, b0 = 0, b1 = 0, ps0 = 0, ps1 = 0, tot0 = 0, tot1 = 0;
  for (let j = 0; j < J; j++) { tot0 += s0[j]; tot1 += s1[j]; ps0 += (p[j] - c[j]) * s0[j]; ps1 += (pn[j] - c1[j]) * s1[j]; }
  idx.forEach((j) => { a0 += s0[j] * p[j]; a1 += s0[j] * pn[j]; b0 += s0[j] * c[j]; b1 += s0[j] * c1[j]; });
  let w0 = 0, w1 = 0; for (let j = 0; j < J; j++) { w0 += s0[j] * p[j]; w1 += s0[j] * pn[j]; }
  const dCS = (mod.incl(pn) - mod.incl(p)) / mod.alpha * mod.M, dPS = (ps1 - ps0) * mod.M;
  return {
    eff_pct: 100 * e, price_change_merging_pct: 100 * (a1 / a0 - 1), price_change_all_pct: 100 * (w1 / w0 - 1),
    delta_cs: dCS, delta_ps: dPS, delta_ts: dCS + dPS, converged: eq.converged,
    delta_cs_neg: -dCS, _a: a1 - a0, _b: b1 - b0,
  };
}
/* ───────── sensibilidade: escala da sensibilidade ao preço ───────── */
function runAlphaSens(buildMod, mf, effs, scales) {
  const out = [];
  for (const k of scales) {
    const mod = buildMod(k); let c;
    try { c = implicitCosts(mod, mod.firms); } catch (e) { out.push({ scale: k, error: e.message }); continue; }
    out.push({ scale: k, alpha: mod.alpha, cells: effs.map((e) => { const r = mergerCase(mod, mf, e / 100, c); return { eff_pct: e, price_change_merging_pct: r.price_change_merging_pct, delta_cs: r.delta_cs }; }) });
  }
  return out;
}

function runMergerGrid(mod, mf, params) {
  mf = mf.map(String);
  for (const f of mf) if (!mod.firms.includes(f)) throw new PanelError(`Empresa "${f}" não existe no mercado.`);
  if (new Set(mf).size < 2) throw new PanelError('Escolha duas empresas diferentes.');
  const c = implicitCosts(mod, mod.firms);
  const grid = (params.effGrid && params.effGrid.length ? params.effGrid : [0, 2.5, 5, 10, 15, 20, 30]).map((x) => Number(x) / 100).filter((x) => x >= 0 && x < 0.95);
  const base = mergerCase(mod, mf, 0, c);
  const rows = grid.map((e) => { const r = mergerCase(mod, mf, e, c); r.pass_through = e > 0 && r._b ? (r._a - base._a) / r._b : null; delete r._a; delete r._b; delete r.delta_cs_neg; return r; });
  const bis = (key) => {
    const f = (e) => mergerCase(mod, mf, e, c)[key];
    if (f(0) <= 0) return 0; if (f(0.9) > 0) return null;
    let lo = 0, hi = 0.9; for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; } return 100 * hi;
  };
  return { firms: mf, rows, eff_required_price_pct: bis('price_change_merging_pct'), eff_required_cs_pct: bis('delta_cs_neg'), market_size: mod.M };
}


/* ───────── incentivos à coordenação (fator de desconto crítico, gatilho de Friedman) ───────── */
// Lucro por empresa a um vetor de preços pv, custos c e propriedade `owners`
function firmProfits(mod, pv, c, owners) {
  const s = mod.shares(pv); const out = new Map();
  for (let j = 0; j < mod.J; j++) out.set(owners[j], (out.get(owners[j]) || 0) + (pv[j] - c[j]) * s[j]);
  return out;
}
function coordRegime(mod, owners, c) {
  const J = mod.J; const uniq = [...new Set(owners)];
  const nashEq = nash(mod, owners, c, null, mod.p);
  const piN = firmProfits(mod, nashEq.p, c, owners);
  const cartel = nash(mod, Array(J).fill('CARTEL'), c, null, nashEq.p);
  const piCjoint = firmProfits(mod, cartel.p, c, Array(J).fill('CARTEL')).get('CARTEL');
  const totN = [...piN.values()].reduce((a, b) => a + b, 0);
  const rows = uniq.map((f) => {
    const alloc = piN.get(f) / totN; const piC = piCjoint * alloc;
    const free = owners.map((o) => o === f);
    const dev = nash(mod, owners, c, free, cartel.p);
    const piD = firmProfits(mod, dev.p, c, owners).get(f);
    const pN = piN.get(f);
    const dstar = piD > pN ? (piD - piC) / (piD - pN) : NaN;
    return { firm: f, share_pct: 100 * sumIdx(mod.shares(nashEq.p), owners.map((o, j) => (o === f ? j : -1)).filter((j) => j >= 0)), profit_nash: pN, profit_collusive: piC, profit_deviation: piD, critical_delta: dstar };
  });
  const finite = rows.map((r) => r.critical_delta).filter(Number.isFinite);
  const wt = rows.filter((r) => Number.isFinite(r.critical_delta)); const wsum = wt.reduce((a, r) => a + r.profit_nash, 0);
  const avgDelta = wt.length ? wt.reduce((a, r) => a + r.critical_delta * r.profit_nash, 0) / wsum : NaN;
  const avgP = (pv) => { const s0 = mod.shares(mod.p); let a = 0, b = 0; for (let j = 0; j < J; j++) { a += s0[j] * pv[j]; b += s0[j] * mod.p[j]; } return 100 * (a / b - 1); };
  return { rows, max_delta: finite.length ? Math.max(...finite) : NaN, avg_delta: avgDelta, cartel_price_change_pct: avgP(cartel.p), nash_price_change_pct: avgP(nashEq.p), joint_profit_nash: totN, joint_profit_collusive: piCjoint };
}
function runCoord(mod, params) {
  const c = implicitCosts(mod, mod.firms);
  const pre = coordRegime(mod, mod.firms, c);
  let post = null, mf = null;
  if (params.firms && params.firms.length >= 2) {
    mf = params.firms.map(String);
    for (const f of mf) if (!mod.firms.includes(f)) throw new PanelError(`Empresa "${f}" não existe no mercado.`);
    if (new Set(mf).size < 2) throw new PanelError('Escolha duas empresas diferentes.');
    const e = (Number(params.efficiency) || 0) / 100;
    const f1 = mod.firms.map((f) => (mf.includes(f) ? mf[0] : f));
    const c1 = c.map((x, j) => (mf.includes(mod.firms[j]) ? x * (1 - e) : x));
    post = coordRegime(mod, f1, c1);
  }
  return { pre, post, merged: mf, market_size: mod.M };
}

/* ───────── remédios: comparação de cenários de fusão ───────── */
// Cenários: sem fusão; fusão sem remédio; fusão com eficiências; desinvestimento de produtos; teto de preço; combinações.
function remedyScenario(mod, mf, c, spec) {
  const J = mod.J, p = mod.p;
  const buyer = spec.divest && spec.divest.length ? (mod.firms.includes(spec.buyer) && !mf.includes(spec.buyer) ? spec.buyer : (spec.buyer && !mod.firms.includes(spec.buyer) ? spec.buyer : 'Comprador')) : null;
  const div = new Set((spec.divest || []).map((nm) => mod.names.indexOf(nm)));
  const f1 = mod.firms.map((f, j) => (mf.includes(f) ? (div.has(j) ? buyer : mf[0]) : f));
  const e = (spec.eff || 0) / 100;
  const c1 = c.map((x, j) => (mf.includes(mod.firms[j]) && !div.has(j) ? x * (1 - e) : x));
  const cap = spec.cap != null ? Float64Array.from(p, (x, j) => (f1[j] === mf[0] ? x * (1 + spec.cap / 100) : Infinity)) : null;
  const eq = nash(mod, f1, c1, null, p, cap); const pn = eq.p;
  const s0 = mod.shares(p), s1 = mod.shares(pn);
  const parties = [...Array(J).keys()].filter((j) => mf.includes(mod.firms[j]));
  let a0 = 0, a1 = 0, w0 = 0, w1 = 0, ps0 = 0, ps1 = 0;
  for (let j = 0; j < J; j++) { w0 += s0[j] * p[j]; w1 += s0[j] * pn[j]; ps0 += (p[j] - c[j]) * s0[j]; ps1 += (pn[j] - c1[j]) * s1[j]; }
  parties.forEach((j) => { a0 += s0[j] * p[j]; a1 += s0[j] * pn[j]; });
  const hh = (sh, own) => { const t = sh.reduce((a, x) => a + x, 0); const m = new Map(); sh.forEach((x, j) => m.set(own[j], (m.get(own[j]) || 0) + x)); let H = 0; m.forEach((v) => { H += (100 * v / t) ** 2; }); return H; };
  const dCS = (mod.incl(pn) - mod.incl(p)) / mod.alpha * mod.M, dPS = (ps1 - ps0) * mod.M;
  return { price_change_parties_pct: 100 * (a1 / a0 - 1), price_change_all_pct: 100 * (w1 / w0 - 1), delta_cs: dCS, delta_ps: dPS, delta_ts: dCS + dPS, hhi_post: hh(s1, f1), hhi_pre: hh(s0, mod.firms), converged: eq.converged, cap_binding: cap ? parties.filter((j) => f1[j] === mf[0] && pn[j] >= cap[j] - 1e-9).length : 0 };
}
function runRemedies(mod, params) {
  const mf = (params.firms || []).map(String);
  if (mf.length < 2 || new Set(mf).size < 2) throw new PanelError('Escolha duas empresas diferentes.');
  for (const f of mf) if (!mod.firms.includes(f)) throw new PanelError(`Empresa "${f}" não existe no mercado.`);
  const divest = (params.divest || []).map(String);
  for (const nm of divest) { const j = mod.names.indexOf(nm); if (j < 0) throw new PanelError(`Produto "${nm}" não existe no mercado.`); if (!mf.includes(mod.firms[j])) throw new PanelError(`Produto "${nm}" não pertence às partes da fusão.`); }
  const buyer = params.buyer ? String(params.buyer).trim() : '';
  if (buyer && mf.includes(buyer)) throw new PanelError('O comprador do desinvestimento não pode ser uma das partes.');
  const eff = Math.max(0, Number(params.efficiency) || 0), cap = params.cap !== undefined && params.cap !== null && params.cap !== '' && Number.isFinite(Number(params.cap)) ? Math.max(0, Number(params.cap)) : null;
  const c = implicitCosts(mod, mod.firms);
  const sc = [{ key: 'none', name: 'Sem remédio (fusão como proposta)', spec: {} }];
  if (eff > 0) sc.push({ key: 'eff', name: `Eficiência declarada (${eff}%)`, spec: { eff } });
  if (divest.length) sc.push({ key: 'div', name: `Desinvestimento (${divest.join(', ')})`, spec: { divest, buyer: buyer || 'Comprador' } });
  if (cap !== null) sc.push({ key: 'cap', name: `Teto de preço (+${cap}% sobre o pré-fusão)`, spec: { cap } });
  if (divest.length && cap !== null) sc.push({ key: 'divcap', name: 'Desinvestimento + teto de preço', spec: { divest, buyer: buyer || 'Comprador', cap } });
  if (divest.length && eff > 0) sc.push({ key: 'diveff', name: 'Desinvestimento + eficiência', spec: { divest, buyer: buyer || 'Comprador', eff } });
  const rows = sc.map((x) => ({ key: x.key, name: x.name, ...remedyScenario(mod, mf, c, x.spec) }));
  const base = rows[0];
  rows.forEach((r) => { r.cs_recovered_pct = r === base ? 0 : (base.delta_cs < 0 ? (100 * (r.delta_cs - base.delta_cs)) / (0 - base.delta_cs) : null); });
  return { firms: mf, divest, buyer: buyer || (divest.length ? 'Comprador' : null), cap_pct: cap, eff_pct: eff, hhi_pre: base.hhi_pre, rows, market_size: mod.M };
}

module.exports = { runRemedies, runCoord, runSSNIP, runMergerGrid, runAlphaSens, implicitCosts, _internals: { ssnip, smallestMarket, nash, mergerCase, remedyScenario } };
