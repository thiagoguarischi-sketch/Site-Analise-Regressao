'use strict';
/**
 * Triagem de cartel (screens comportamentais, à la Abrantes-Metz / OCDE):
 *  - nível de preço e dispersão entre empresas (coeficiente de variação) por período;
 *  - volatilidade (variância das variações logarítmicas de preço);
 *  - sincronia (correlação média de Δln p entre empresas);
 *  - estabilidade das participações;
 *  - comparação antes/depois de uma data (testes t de Welch e razão de variâncias).
 * Padrão colusivo típico: preço sobe, dispersão e volatilidade caem, participações ficam estáveis.
 * Triagem NÃO é prova de conluio.
 */
const { PanelError, buildDataset } = require('./panel');
const { tPvalue, fPvalue } = require('./panel')._internals;

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const variance = (a) => { const m = mean(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1); };
const sd = (a) => Math.sqrt(variance(a));

function welch(a, b) {
  if (a.length < 3 || b.length < 3) return null;
  const va = variance(a), vb = variance(b), na = a.length, nb = b.length;
  const se = Math.sqrt(va / na + vb / nb); if (!(se > 0)) return null;
  const t = (mean(b) - mean(a)) / se;
  const df = (va / na + vb / nb) ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
  return { mean_before: mean(a), mean_after: mean(b), diff: mean(b) - mean(a), t, df, p: tPvalue(t, df), n_before: na, n_after: nb };
}
function varRatio(a, b) {
  if (a.length < 4 || b.length < 4) return null;
  const va = variance(a), vb = variance(b); if (!(va > 0) || !(vb > 0)) return null;
  const F = vb / va; const d1 = b.length - 1, d2 = a.length - 1;
  const pu = fPvalue(F, d1, d2); const p = 2 * Math.min(pu, 1 - pu);
  return { var_before: va, var_after: vb, ratio: F, p: Math.min(1, p), n_before: a.length, n_after: b.length };
}
function corr(x, y) {
  const n = x.length; if (n < 4) return NaN; const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
}

function analyzeScreens(dados, params = {}) {
  const columns = (dados && dados.columns) || {};
  const ds = buildDataset(columns);
  const need = (nm, label) => { if (!nm || !Array.isArray(columns[nm])) throw new PanelError(`Informe a coluna de ${label}.`); return columns[nm]; };
  const firmR = need(params.firm, 'empresa'), timeR = need(params.time, 'período');
  const pc = ds.cols[params.price]; if (!pc || !pc.num) throw new PanelError('Informe a coluna numérica de preço.');
  const mktR = params.market ? need(params.market, 'mercado') : null;
  const shC = params.share ? ds.cols[params.share] : null;
  if (params.share && (!shC || !shC.num)) throw new PanelError('Coluna de participação deve ser numérica.');

  const timeNum = timeR.every((v) => v === null || v === '' || Number.isFinite(Number(v)));
  const tkey = (v) => (timeNum ? Number(v) : String(v));
  const cmpT = (a, b) => (timeNum ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));
  // (mercado, empresa, período) → preço (média se repetido)
  const cell = new Map(); const shareCell = new Map(); const times = new Set();
  for (let i = 0; i < ds.n; i++) {
    const f = firmR[i], t = timeR[i], v = pc.v[i];
    if (f === null || f === '' || t === null || t === '' || !(v > 0)) continue;
    const m = mktR ? String(mktR[i]) : '_'; const key = `${m}\u0001${f}\u0001${tkey(t)}`;
    const e = cell.get(key) || { s: 0, n: 0, m, f: String(f), t: tkey(t) }; e.s += v; e.n++; cell.set(key, e); times.add(tkey(t));
    if (shC && Number.isFinite(shC.v[i])) { const q = shareCell.get(key) || { s: 0, n: 0 }; q.s += shC.v[i]; q.n++; shareCell.set(key, q); }
  }
  if (cell.size < 8) throw new PanelError('Poucas observações válidas (empresa × período).');
  const T = [...times].sort(cmpT);
  if (T.length < 6) throw new PanelError('São necessários ao menos 6 períodos distintos.');

  // por (mercado, período): CV e razão máx/mín entre empresas
  const byMT = new Map();
  for (const e of cell.values()) { const k = `${e.m}\u0001${e.t}`; if (!byMT.has(k)) byMT.set(k, []); byMT.get(k).push(e.s / e.n); }
  const perT = T.map((t) => {
    const cvs = [], means = [], ranges = []; let nf = 0;
    for (const [k, arr] of byMT) { if (k.split('\u0001')[1] !== String(t)) continue; if (arr.length < 2) continue; const m = mean(arr); cvs.push(sd(arr) / m); means.push(m); ranges.push(Math.max(...arr) / Math.min(...arr)); nf += arr.length; }
    // nível de preço: média sobre todos os (mercado, empresa)
    const allP = [...cell.values()].filter((e) => e.t === t).map((e) => e.s / e.n);
    return { t, price: allP.length ? mean(allP) : NaN, cv: cvs.length ? mean(cvs) : NaN, range_ratio: ranges.length ? mean(ranges) : NaN, n_obs: allP.length };
  });

  // Δ ln p por (mercado, empresa)
  const series = new Map();
  for (const e of cell.values()) { const k = `${e.m}\u0001${e.f}`; if (!series.has(k)) series.set(k, new Map()); series.get(k).set(e.t, Math.log(e.s / e.n)); }
  const dlnByT = new Map(T.map((t) => [t, []]));
  const dlnSeries = new Map();
  for (const [k, mp] of series) {
    const d = new Map();
    for (let i = 1; i < T.length; i++) { const a = mp.get(T[i - 1]), b = mp.get(T[i]); if (a !== undefined && b !== undefined) { d.set(T[i], b - a); dlnByT.get(T[i]).push(b - a); } }
    dlnSeries.set(k, d);
  }
  const volT = T.map((t) => { const a = dlnByT.get(t); return { t, vol: a.length >= 2 ? sd(a) : NaN, avg_change: a.length ? mean(a) : NaN }; });
  perT.forEach((r, i) => { r.vol = volT[i].vol; r.avg_dln = volT[i].avg_change; });

  // correlação média entre empresas (dentro de cada mercado)
  const keys = [...dlnSeries.keys()]; const cs = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    if (keys[i].split('\u0001')[0] !== keys[j].split('\u0001')[0]) continue;
    const A = dlnSeries.get(keys[i]), B = dlnSeries.get(keys[j]); const x = [], y = [];
    for (const [t, v] of A) if (B.has(t)) { x.push(v); y.push(B.get(t)); }
    const r = corr(x, y); if (Number.isFinite(r)) cs.push(r);
  }
  const avgCorr = cs.length ? mean(cs) : NaN;

  // estabilidade das participações
  let shareStab = null;
  if (shC) {
    const bySeries = new Map();
    for (const [k, q] of shareCell) { const [m, f, t] = k.split('\u0001'); const sk = `${m}\u0001${f}`; if (!bySeries.has(sk)) bySeries.set(sk, new Map()); bySeries.get(sk).set(timeNum ? Number(t) : t, q.s / q.n); }
    const changesByT = new Map(T.map((t) => [t, []]));
    for (const mp of bySeries.values()) for (let i = 1; i < T.length; i++) { const a = mp.get(T[i - 1]), b = mp.get(T[i]); if (a !== undefined && b !== undefined) changesByT.get(T[i]).push(Math.abs(b - a)); }
    shareStab = T.map((t) => { const a = changesByT.get(t); return { t, mean_abs_change: a.length ? mean(a) : NaN }; });
    perT.forEach((r, i) => { r.share_change = shareStab[i].mean_abs_change; });
  }

  // antes/depois
  const compare = (idx) => {
    const pre = perT.slice(0, idx), post = perT.slice(idx);
    const g = (k, arr) => arr.map((r) => r[k]).filter(Number.isFinite);
    const lnp = (arr) => arr.map((r) => Math.log(r.price)).filter(Number.isFinite);
    const d = { break_time: perT[idx].t, price_ln: welch(lnp(pre), lnp(post)), cv: welch(g('cv', pre), g('cv', post)), vol_levels: welch(g('vol', pre.slice(1)), g('vol', post)) };
    const dl = (arr) => arr.flatMap((r) => (dlnByT.get(r.t) || []));
    d.variance = varRatio(dl(pre), dl(post));
    return d;
  };
  let test = null, scan = null;
  const bt = params.breakTime !== undefined && params.breakTime !== '' ? tkey(params.breakTime) : null;
  if (bt !== null) {
    let idx = T.findIndex((t) => cmpT(t, bt) >= 0);
    if (idx < 3 || idx > T.length - 3) throw new PanelError('A data de quebra deve deixar ao menos 3 períodos antes e 3 depois.');
    test = compare(idx);
  }
  if (params.scan) {
    scan = [];
    for (let idx = 3; idx <= T.length - 3; idx++) {
      const c = compare(idx);
      scan.push({ t: c.break_time, dp: c.price_ln ? c.price_ln.diff : NaN, p_price: c.price_ln ? c.price_ln.p : NaN, dcv: c.cv ? c.cv.diff : NaN, p_cv: c.cv ? c.cv.p : NaN, var_ratio: c.variance ? c.variance.ratio : NaN, p_var: c.variance ? c.variance.p : NaN });
    }
  }
  // sinais
  const flags = [];
  if (test) {
    const up = test.price_ln && test.price_ln.diff > 0 && test.price_ln.p < 0.05;
    const cvDown = test.cv && test.cv.diff < 0 && test.cv.p < 0.05;
    const varDown = test.variance && test.variance.ratio < 1 && test.variance.p < 0.05;
    if (up) flags.push('Nível de preço (ln) sobe de forma significativa após a data.');
    if (cvDown) flags.push('Dispersão de preços entre empresas cai de forma significativa.');
    if (varDown) flags.push('Variância das variações de preço cai de forma significativa.');
    test.pattern = up && (cvDown || varDown);
  }
  if (Number.isFinite(avgCorr) && avgCorr > 0.6) flags.push('Variações de preço muito sincronizadas entre empresas (correlação média > 0,6). Também ocorre com choques comuns de custo.');
  return {
    n_firms: new Set([...cell.values()].map((e) => e.f)).size, n_markets: mktR ? new Set([...cell.values()].map((e) => e.m)).size : 1, n_periods: T.length,
    per_period: perT, avg_corr_dlnp: avgCorr, n_pairs: cs.length, test, scan, flags, has_share: !!shC,
    note: 'Triagem estatística: padrões compatíveis com conluio não o provam; choques comuns de custo e demanda geram padrões parecidos.',
  };
}

module.exports = { analyzeScreens };
