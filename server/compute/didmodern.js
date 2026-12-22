'use strict';
/**
 * DiD moderno com adoção escalonada:
 *  - Callaway & Sant'Anna (2021): ATT(g,t) sem covariáveis (tendências paralelas incondicionais),
 *    controles "nunca tratados" ou "ainda não tratados", base "varying" ou "universal",
 *    agregações (event study, simples, por grupo), EP por função de influência (cluster = unidade),
 *    teste de pré-tendências (Wald, qui-quadrado).
 *  - Sun & Abraham (2021): estimador interaction-weighted (coorte × tempo relativo, FE de unidade e tempo).
 * Painel balanceado exigido (unidades incompletas são descartadas e informadas).
 */
const P = require('./panel');
const { PanelError, buildDataset } = P;
const I = P._internals;
const { fit, tCrit, tPvalue, chi2Pvalue, gaussInverse, keyAt } = I;

const Z975 = 1.959963984540054;
const normP = (z) => { // p bicaudal normal
  const t = Math.abs(z);
  // erfc via Abramowitz-Stegun alta precisão (usa chi2 com 1 gl)
  return chi2Pvalue(t * t, 1);
};

/* ───────── preparo do painel ───────── */
function preparePanel(dados, params) {
  const ds = buildDataset(dados && dados.columns);
  const need = (nm, label) => { if (!nm) throw new PanelError(`Informe a coluna de ${label}.`); const c = ds.cols[nm]; if (!c) throw new PanelError(`Coluna "${nm}" não encontrada.`); return c; };
  const cu = need(params.unit, 'unidade'), ct = need(params.time, 'tempo'), cy = need(params.outcome, 'resultado');
  if (!ct.num) throw new PanelError('A coluna de tempo deve ser numérica (ex.: ano).');
  if (!cy.num) throw new PanelError('O resultado deve ser numérico.');
  const n = ds.n;
  const uKeys = Array.from({ length: n }, (_, i) => keyAt(cu, i));
  const times = [...new Set(Array.from({ length: n }, (_, i) => ct.v[i]).filter((x) => Number.isFinite(x)))].sort((a, b) => a - b);
  if (times.length < 3) throw new PanelError('São necessários ao menos 3 períodos.');
  const tIdx = new Map(times.map((t, k) => [t, k]));
  const uMap = new Map(); const units = [];
  for (let i = 0; i < n; i++) {
    if (uKeys[i] === null || !Number.isFinite(ct.v[i])) continue;
    if (!uMap.has(uKeys[i])) { uMap.set(uKeys[i], units.length); units.push(uKeys[i]); }
  }
  const T = times.length, N0 = units.length;
  const Y = Array.from({ length: N0 }, () => new Float64Array(T).fill(NaN));
  const gcol = params.gMode === 'indicator' ? need(params.treat, 'tratamento (0/1)') : need(params.gname, 'período de início (gname)');
  const Graw = new Array(N0).fill(undefined);
  const Dmat = Array.from({ length: N0 }, () => new Float64Array(T).fill(NaN));
  let dup = 0;
  for (let i = 0; i < n; i++) {
    if (uKeys[i] === null || !Number.isFinite(ct.v[i])) continue;
    const u = uMap.get(uKeys[i]), t = tIdx.get(ct.v[i]);
    if (!Number.isNaN(Y[u][t]) ) dup++;
    Y[u][t] = cy.v[i];
    if (params.gMode === 'indicator') Dmat[u][t] = gcol.v[i];
    else if (Graw[u] === undefined || Number.isNaN(Graw[u])) Graw[u] = gcol.num ? gcol.v[i] : NaN;
  }
  if (dup) throw new PanelError('Há mais de uma linha por unidade e período. O painel deve ter uma observação por unidade-período.');
  // balanceamento
  const keepU = [];
  for (let u = 0; u < N0; u++) { let ok = true; for (let t = 0; t < T; t++) if (!Number.isFinite(Y[u][t])) { ok = false; break; } if (ok) keepU.push(u); }
  if (keepU.length < 4) throw new PanelError('Poucas unidades com painel completo (balanceado).');
  const dropped = N0 - keepU.length;
  // grupo de tratamento (índice do 1º período tratado; Infinity = nunca tratado)
  const G = []; const Yk = []; const unitNames = []; let alwaysTreated = 0;
  for (const u of keepU) {
    let g = Infinity;
    if (params.gMode === 'indicator') {
      let first = -1;
      for (let t = 0; t < T; t++) { if (Dmat[u][t] === 1) { first = t; break; } }
      if (first >= 0) {
        for (let t = first; t < T; t++) if (Dmat[u][t] !== 1) throw new PanelError(`Tratamento não é absorvente na unidade ${units[u]} (volta a 0). Use a coluna do período de início.`);
        g = first;
      }
    } else {
      const gv = Graw[u];
      if (gv === 0 || !Number.isFinite(gv)) g = Infinity;
      else { if (!tIdx.has(gv)) throw new PanelError(`Período de início ${gv} (unidade ${units[u]}) não existe na coluna de tempo.`); g = tIdx.get(gv); }
    }
    if (g === 0) { alwaysTreated++; continue; }
    G.push(g); Yk.push(Y[u]); unitNames.push(units[u]);
  }
  const n2 = G.length;
  if (n2 < 4) throw new PanelError('Poucas unidades após remover as já tratadas no 1º período.');
  const groups = [...new Set(G.filter((g) => Number.isFinite(g)))].sort((a, b) => a - b);
  if (!groups.length) throw new PanelError('Nenhuma unidade tratada.');
  return { n: n2, T, times, G, Y: Yk, groups, unitNames, dropped, alwaysTreated, nNever: G.filter((g) => !Number.isFinite(g)).length };
}
/* ───────── Callaway & Sant'Anna ───────── */
function csCells(pn, { control = 'nevertreated', base = 'varying' }) {
  const { n, T, G, Y, groups } = pn;
  const cells = [];
  for (const g of groups) {
    for (let t = 0; t < T; t++) {
      let b = base === 'universal' ? g - 1 : (t < g ? t - 1 : g - 1);
      if (b < 0 || t === b) continue;
      const treat = [], ctrl = [];
      for (let i = 0; i < n; i++) {
        if (G[i] === g) treat.push(i);
        else if (control === 'nevertreated' ? !Number.isFinite(G[i]) : G[i] > Math.max(t, b)) ctrl.push(i);
      }
      if (!treat.length || !ctrl.length) continue;
      let mT = 0, mC = 0;
      const d = new Float64Array(n);
      for (let i = 0; i < n; i++) d[i] = Y[i][t] - Y[i][b];
      for (const i of treat) mT += d[i]; mT /= treat.length;
      for (const i of ctrl) mC += d[i]; mC /= ctrl.length;
      const pg = treat.length / n, pc = ctrl.length / n;
      const psi = new Float64Array(n);
      for (const i of treat) psi[i] = (d[i] - mT) / pg;
      for (const i of ctrl) psi[i] = -(d[i] - mC) / pc;
      cells.push({ g, t, e: t - g, att: mT - mC, psi, nT: treat.length, nC: ctrl.length, base: b });
    }
  }
  return cells;
}

function seOf(psi, n) { let s = 0; for (let i = 0; i < n; i++) s += psi[i] * psi[i]; return Math.sqrt(s) / n; }

// agrega células com pesos ∝ p_g (tamanho do grupo); inclui IF da estimação dos pesos
function aggregate(cells, pn, weightsFn) {
  const { n, G } = pn;
  const pg = new Map();
  for (const g of pn.groups) pg.set(g, G.filter((x) => x === g).length / n);
  const raw = cells.map((c) => weightsFn(c, pg));
  const S = raw.reduce((a, b) => a + b, 0);
  if (!(S > 0)) return null;
  const w = raw.map((x) => x / S);
  const theta = cells.reduce((s, c, k) => s + w[k] * c.att, 0);
  const psi = new Float64Array(n);
  for (let k = 0; k < cells.length; k++) for (let i = 0; i < n; i++) psi[i] += w[k] * cells[k].psi[i];
  // IF dos pesos: w_c = raw_c / S, raw_c = p_g(c)·a_c (a_c = peso fixo 0/1 ou 1)
  const gs = pn.groups;
  const mh = new Map(gs.map((g) => [g, 0]));
  cells.forEach((c, k) => { if (raw[k] > 0) mh.set(c.g, mh.get(c.g) + raw[k] / pg.get(c.g)); });
  for (const h of gs) {
    // ∂θ/∂p_h = Σ_c att_c (∂w_c/∂p_h);  w_c = p_g a_c / S ; S = Σ p_h m_h
    let d = 0;
    cells.forEach((c, k) => {
      const a = raw[k] / pg.get(c.g);
      const dw = ((c.g === h ? a : 0) / S) - (raw[k] * mh.get(h)) / (S * S);
      d += c.att * dw;
    });
    if (d === 0) continue;
    for (let i = 0; i < n; i++) psi[i] += d * ((G[i] === h ? 1 : 0) - pg.get(h));
  }
  return { theta, se: seOf(psi, n), psi };
}

function ciRow(coef, se) {
  const z = coef / se;
  return { coef, se, z, p: Number.isFinite(z) ? normP(z) : NaN, ci_low: coef - Z975 * se, ci_high: coef + Z975 * se };
}

function estimateCS(dados, params = {}) {
  const pn = preparePanel(dados, params);
  const control = params.control === 'notyettreated' ? 'notyettreated' : 'nevertreated';
  const base = params.base === 'universal' ? 'universal' : 'varying';
  if (control === 'nevertreated' && pn.nNever === 0) throw new PanelError('Não há unidades nunca tratadas. Use "ainda não tratadas" como grupo de controle.');
  const cells = csCells(pn, { control, base });
  if (!cells.length) throw new PanelError('Nenhuma célula (grupo, período) estimável.');
  const { n } = pn;

  const gt = cells.map((c) => ({ g: pn.times[c.g], t: pn.times[c.t], e: c.e, base: pn.times[c.base], n_treated: c.nT, n_control: c.nC, ...ciRow(c.att, seOf(c.psi, n)) }));

  // event study
  const minE = Number.isFinite(params.minRel) ? params.minRel : -Infinity, maxE = Number.isFinite(params.maxRel) ? params.maxRel : Infinity;
  const es = new Map();
  for (const c of cells) { if (c.e < minE || c.e > maxE) continue; if (!es.has(c.e)) es.set(c.e, []); es.get(c.e).push(c); }
  const periods = [];
  for (const e of [...es.keys()].sort((a, b) => a - b)) {
    const a = aggregate(es.get(e), pn, (c, pg) => pg.get(c.g));
    if (a) periods.push({ k: e, ...ciRow(a.theta, a.se), ref: false, n_groups: new Set(es.get(e).map((c) => c.g)).size });
  }
  if (base === 'universal' && !periods.some((p) => p.k === -1)) periods.push({ k: -1, coef: 0, se: 0, z: NaN, p: NaN, ci_low: 0, ci_high: 0, ref: true, n_groups: pn.groups.length });
  periods.sort((a, b) => a.k - b.k);

  // simples (todas as células pós) e por grupo
  const post = cells.filter((c) => c.e >= 0);
  const simple = post.length ? aggregate(post, pn, (c, pg) => pg.get(c.g)) : null;
  const byGroup = pn.groups.map((g) => {
    const cs = post.filter((c) => c.g === g); if (!cs.length) return null;
    const a = aggregate(cs, pn, (c) => 1); // peso igual nas células do grupo
    return a ? { group: pn.times[g], n_units: pn.G.filter((x) => x === g).length, ...ciRow(a.theta, a.se) } : null;
  }).filter(Boolean);
  // calendário
  const byTime = [...new Set(post.map((c) => c.t))].sort((a, b) => a - b).map((t) => {
    const cs = post.filter((c) => c.t === t);
    const a = aggregate(cs, pn, (c, pg) => pg.get(c.g));
    return a ? { time: pn.times[t], ...ciRow(a.theta, a.se) } : null;
  }).filter(Boolean);

  // teste de pré-tendências (todas as células pré, base varying: ATT(g,t<g) = 0)
  const pre = cells.filter((c) => c.e < 0 && !(base === 'universal' && c.e === -1));
  let pretest = null;
  if (pre.length) {
    const k = pre.length;
    const Sg = Array.from({ length: k }, () => new Float64Array(k));
    for (let a = 0; a < k; a++) for (let b = a; b < k; b++) { let s = 0; for (let i = 0; i < n; i++) s += pre[a].psi[i] * pre[b].psi[i]; Sg[a][b] = s / n; Sg[b][a] = s / n; }
    const inv = gaussInverse(Sg.map((r) => Array.from(r)), k);
    if (inv) {
      let W = 0; for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) W += pre[a].att * inv[a][b] * pre[b].att;
      W *= n; pretest = { wald: W, df: k, p: chi2Pvalue(W, k) };
    }
  }
  return {
    method: "Callaway & Sant'Anna", control, base, n_units: pn.n, n_periods: pn.T, n_never_treated: pn.nNever,
    cohorts: pn.groups.map((g) => ({ g: pn.times[g], n: pn.G.filter((x) => x === g).length })),
    dropped_unbalanced: pn.dropped, dropped_always_treated: pn.alwaysTreated,
    event_study: { periods, ref_period: -1 }, overall_att: simple ? ciRow(simple.theta, simple.se) : null, by_group: byGroup, by_time: byTime,
    pretest, group_time: gt.slice(0, 2000),
    note: 'Sem covariáveis (tendências paralelas incondicionais). EP pelas funções de influência, pontuais (normal).',
  };
}

/* ───────── Sun & Abraham ───────── */
function estimateSA(dados, params = {}) {
  const pn = preparePanel(dados, params);
  const { n, T, G, Y, groups } = pn;
  // coorte de controle: nunca tratados, ou a última coorte
  let controlG = Infinity, note = '';
  if (pn.nNever === 0) {
    if (groups.length < 2) throw new PanelError('Sem unidades nunca tratadas e apenas uma coorte: não há controle.');
    controlG = groups[groups.length - 1]; note = 'Sem nunca tratadas: a última coorte tratada serve de controle (períodos após seu tratamento ficam sem informação limpa).';
  }
  const treatedG = groups.filter((g) => g !== controlG);
  const maxRelData = Math.max(...treatedG.map((g) => T - 1 - g)), minRelData = Math.min(...treatedG.map((g) => -g));
  const lo = Number.isFinite(params.minRel) ? Math.max(params.minRel, minRelData) : minRelData;
  const hi = Number.isFinite(params.maxRel) ? Math.min(params.maxRel, maxRelData) : maxRelData;
  const dummies = []; // {g,e}
  for (const g of treatedG) for (let e = -g; e <= T - 1 - g; e++) { if (e === -1) continue; if (e < lo || e > hi) continue; dummies.push({ g, e }); }
  if (dummies.length > 400) throw new PanelError('Muitas combinações coorte × período relativo (máx. 400). Use a janela mínima/máxima.');
  // painel longo
  const N = n * T;
  const y = new Float64Array(N), unitK = new Array(N), timeK = new Array(N);
  const X = dummies.map(() => new Float64Array(N));
  const di = new Map(dummies.map((d, k) => [`${d.g}|${d.e}`, k]));
  let r = 0;
  for (let i = 0; i < n; i++) for (let t = 0; t < T; t++, r++) {
    y[r] = Y[i][t]; unitK[r] = i; timeK[r] = t;
    if (G[i] !== controlG && Number.isFinite(G[i])) { const k = di.get(`${G[i]}|${t - G[i]}`); if (k !== undefined) X[k][r] = 1; }
  }
  // períodos fora da janela de unidades tratadas: se janela restringe, os dummies faltantes contaminam; aviso
  const trunc = (lo > minRelData) || (hi < maxRelData);
  const res = fit({
    depName: 'y', y, xNames: dummies.map((d) => `g${d.g}:e${d.e}`), xCols: X, noint: true,
    feKeys: [{ name: 'unit', keys: unitK }, { name: 'time', keys: timeK }], clusterKeys: [{ name: 'unit', keys: unitK }], se: 'hc1',
  });
  const pos = new Map(res._names.map((nm, k) => [nm, k]));
  const nOf = new Map(treatedG.map((g) => [g, G.filter((x) => x === g).length]));
  const periods = [];
  const V = res._V, b = res._b;
  const eSet = [...new Set(dummies.map((d) => d.e))].sort((a, b2) => a - b2);
  const dfInf = res.df_inference;
  const tc = tCrit(0.05, dfInf);
  const agg = (cellsList) => { // cellsList: [{g,e}] com pesos ∝ n_g
    const idx = [], w = [];
    for (const c of cellsList) { const k = pos.get(`g${c.g}:e${c.e}`); if (k !== undefined) { idx.push(k); w.push(nOf.get(c.g) * (c.mult || 1)); } }
    const S = w.reduce((a, c) => a + c, 0); if (!idx.length || !(S > 0)) return null;
    const ww = w.map((x) => x / S);
    let th = 0; idx.forEach((k, a) => { th += ww[a] * b[k]; });
    let v = 0; idx.forEach((k, a) => idx.forEach((l, c) => { v += ww[a] * ww[c] * V[k][l]; }));
    const se = Math.sqrt(Math.max(v, 0)); const t = th / se;
    return { coef: th, se, t, p: tPvalue(t, dfInf), ci_low: th - tc * se, ci_high: th + tc * se };
  };
  for (const e of eSet) {
    const a = agg(dummies.filter((d) => d.e === e));
    if (a) periods.push({ k: e, ...a, ref: false, n_cohorts: dummies.filter((d) => d.e === e).length });
  }
  periods.push({ k: -1, coef: 0, se: 0, t: NaN, p: NaN, ci_low: 0, ci_high: 0, ref: true });
  periods.sort((a, b2) => a.k - b2.k);
  const att = agg(dummies.filter((d) => d.e >= 0));
  // pré-tendências: Wald conjunto nas células pré (e<-1), com V do cluster
  let pretest = null;
  const preIdx = dummies.filter((d) => d.e < -1).map((d) => pos.get(`g${d.g}:e${d.e}`)).filter((k) => k !== undefined);
  if (preIdx.length) {
    const sub = preIdx.map((i) => preIdx.map((j) => V[i][j])); const inv = gaussInverse(sub, preIdx.length);
    if (inv) { let w = 0; preIdx.forEach((i, a) => preIdx.forEach((j, c) => { w += b[i] * inv[a][c] * b[j]; })); pretest = { wald: w, df: preIdx.length, p: chi2Pvalue(w, preIdx.length) }; }
  }
  return {
    method: 'Sun & Abraham (interaction-weighted)', n_units: n, n_periods: T, n_never_treated: pn.nNever, control_cohort: Number.isFinite(controlG) ? pn.times[controlG] : 'nunca tratadas',
    cohorts: groups.map((g) => ({ g: pn.times[g], n: G.filter((x) => x === g).length })),
    dropped_unbalanced: pn.dropped, dropped_always_treated: pn.alwaysTreated, df_inference: dfInf,
    event_study: { periods, ref_period: -1 }, overall_att: att, pretest,
    note: (note + (trunc ? ' Janela restringe períodos relativos: efeitos fora dela não são modelados e podem contaminar as demais estimativas.' : '')).trim(),
    se_type: res.se_type,
  };
}

module.exports = { estimateCS, estimateSA };
