'use strict';
/**
 * Controle sintético (Abadie, Diamond & Hainmueller): uma unidade tratada, doadores não tratados.
 * Pesos w ≥ 0, Σw = 1 minimizam o erro quadrático dos resultados pré-tratamento (V = identidade).
 * Inferência: placebos no espaço (permutação) com razão RMSPE pós/pré.
 */
const P = require('./panel');
const { PanelError, buildDataset } = P;
const { keyAt, gaussInverse } = P._internals;

function projectSimplex(v) {
  const n = v.length; const u = Float64Array.from(v).sort().reverse();
  let css = 0, rho = -1, th = 0;
  for (let i = 0; i < n; i++) { css += u[i]; const t = (css - 1) / (i + 1); if (u[i] - t > 0) { rho = i; th = t; } }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(v[i] - th, 0);
  return out;
}

// min ||y - A w||², w no simplex. A: T0×J (colunas = doadores)
function solveWeights(A, y) {
  const T0 = y.length, J = A[0].length;
  const G = Array.from({ length: J }, () => new Float64Array(J)); const c = new Float64Array(J);
  for (let a = 0; a < J; a++) {
    for (let b = a; b < J; b++) { let s = 0; for (let t = 0; t < T0; t++) s += A[t][a] * A[t][b]; G[a][b] = s; G[b][a] = s; }
    let s = 0; for (let t = 0; t < T0; t++) s += A[t][a] * y[t]; c[a] = s;
  }
  // constante de Lipschitz: traço como limite superior simples + potência
  let v = new Float64Array(J).fill(1 / Math.sqrt(J)), L = 0;
  for (let it = 0; it < 100; it++) {
    const gv = new Float64Array(J); for (let a = 0; a < J; a++) { let s = 0; for (let b = 0; b < J; b++) s += G[a][b] * v[b]; gv[a] = s; }
    let nrm = 0; for (let a = 0; a < J; a++) nrm += gv[a] * gv[a]; nrm = Math.sqrt(nrm);
    if (nrm === 0) break; L = nrm; v = gv.map((x) => x / nrm);
  }
  L = Math.max(L * 1.01, 1e-12);
  let w = new Float64Array(J).fill(1 / J), z = Float64Array.from(w), tk = 1;
  const grad = (x) => { const g = new Float64Array(J); for (let a = 0; a < J; a++) { let s = -c[a]; for (let b = 0; b < J; b++) s += G[a][b] * x[b]; g[a] = s; } return g; };
  for (let it = 0; it < 20000; it++) {
    const g = grad(z); const step = new Float64Array(J); for (let a = 0; a < J; a++) step[a] = z[a] - g[a] / L;
    const wn = projectSimplex(step);
    const tn = (1 + Math.sqrt(1 + 4 * tk * tk)) / 2;
    let chg = 0; for (let a = 0; a < J; a++) chg = Math.max(chg, Math.abs(wn[a] - w[a]));
    for (let a = 0; a < J; a++) z[a] = wn[a] + ((tk - 1) / tn) * (wn[a] - w[a]);
    w = wn; tk = tn;
    if (chg < 1e-15) break;
  }
  // polimento por conjunto ativo (KKT)
  const S = []; for (let a = 0; a < J; a++) if (w[a] > 1e-7) S.push(a);
  if (S.length) {
    const m = S.length; const M = Array.from({ length: m + 1 }, () => new Array(m + 1).fill(0)); const rhs = new Array(m + 1).fill(0);
    for (let a = 0; a < m; a++) { for (let b = 0; b < m; b++) M[a][b] = G[S[a]][S[b]]; M[a][m] = 1; M[m][a] = 1; rhs[a] = c[S[a]]; }
    rhs[m] = 1;
    const inv = gaussInverse(M, m + 1);
    if (inv) {
      const sol = inv.map((row) => row.reduce((s, x, k) => s + x * rhs[k], 0));
      const wp = new Float64Array(J); let ok = true;
      for (let a = 0; a < m; a++) { if (sol[a] < -1e-12) ok = false; wp[S[a]] = Math.max(sol[a], 0); }
      if (ok) {
        const lam = sol[m]; // sistema resolve G w + 1·lam = c  (lam = -λ de Lagrange) → μ_j = (Gw - c)_j - lam ≥ 0 fora do suporte
        const gg = grad(wp);
        for (let a = 0; a < J && ok; a++) if (!S.includes(a) && gg[a] - lam < -1e-9) ok = false;
        if (ok) w = wp;
      }
    }
  }
  return w;
}

function rmspe(x) { return Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length); }

function estimateSynth(dados, params = {}) {
  const ds = buildDataset(dados && dados.columns);
  const need = (nm, label) => { if (!nm) throw new PanelError(`Informe a coluna de ${label}.`); const c = ds.cols[nm]; if (!c) throw new PanelError(`Coluna "${nm}" não encontrada.`); return c; };
  const cu = need(params.unit, 'unidade'), ct = need(params.time, 'tempo'), cy = need(params.outcome, 'resultado');
  if (!ct.num || !cy.num) throw new PanelError('Tempo e resultado devem ser numéricos.');
  const n = ds.n;
  const times = [...new Set(Array.from(ct.v).filter(Number.isFinite))].sort((a, b) => a - b);
  const tIdx = new Map(times.map((t, k) => [t, k])); const T = times.length;
  const uMap = new Map(), units = [];
  for (let i = 0; i < n; i++) { const k = keyAt(cu, i); if (k === null || !Number.isFinite(ct.v[i])) continue; if (!uMap.has(k)) { uMap.set(k, units.length); units.push(k); } }
  const Y = units.map(() => new Float64Array(T).fill(NaN));
  for (let i = 0; i < n; i++) { const k = keyAt(cu, i); if (k === null || !Number.isFinite(ct.v[i])) continue; const u = uMap.get(k), t = tIdx.get(ct.v[i]); if (Number.isFinite(Y[u][t])) throw new PanelError('Há mais de uma linha por unidade e período.'); Y[u][t] = cy.v[i]; }
  const tr = String(params.treatedUnit ?? '');
  if (!uMap.has(tr)) throw new PanelError(`Unidade tratada "${tr}" não encontrada.`);
  const t0 = Number(params.treatTime);
  if (!Number.isFinite(t0) || !tIdx.has(t0)) throw new PanelError('Informe o primeiro período pós-tratamento (existente nos dados).');
  const k0 = tIdx.get(t0);
  if (k0 < 3) throw new PanelError('São necessários ao menos 3 períodos pré-tratamento.');
  const excl = new Set((params.exclude || []).map(String));
  const trI = uMap.get(tr);
  if (!Y[trI].every(Number.isFinite)) throw new PanelError('A unidade tratada tem períodos faltantes.');
  const donors = []; let dropped = 0;
  units.forEach((u, i) => { if (i === trI || excl.has(u)) return; if (Y[i].every(Number.isFinite)) donors.push(i); else dropped++; });
  if (donors.length < 2) throw new PanelError('Ao menos 2 unidades doadoras com painel completo.');
  if (donors.length > 500) throw new PanelError('Máximo de 500 doadores.');

  const fitUnit = (target, pool) => {
    const A = Array.from({ length: k0 }, (_, t) => Float64Array.from(pool, (j) => Y[j][t]));
    const y = Float64Array.from({ length: k0 }, (_, t) => Y[target][t]);
    const w = solveWeights(A, y);
    const synth = Float64Array.from({ length: T }, (_, t) => { let s = 0; pool.forEach((j, a) => { s += w[a] * Y[j][t]; }); return s; });
    const gap = Float64Array.from(synth, (s, t) => Y[target][t] - s);
    const pre = rmspe(Array.from(gap.slice(0, k0))), post = rmspe(Array.from(gap.slice(k0)));
    return { w, synth, gap, pre, post, ratio: post / Math.max(pre, 1e-12) };
  };
  const main = fitUnit(trI, donors);
  const att = main.gap.slice(k0).reduce((a, b) => a + b, 0) / (T - k0);

  const placebos = [];
  if (params.placebo !== false) {
    for (const j of donors) {
      const pool = donors.filter((x) => x !== j);
      if (pool.length < 2) continue;
      const f = fitUnit(j, pool);
      placebos.push({ unit: units[j], pre_rmspe: f.pre, post_rmspe: f.post, ratio: f.ratio, gap: Array.from(f.gap) });
    }
  }
  const nGE = placebos.filter((p) => p.ratio >= main.ratio).length;
  const pval = placebos.length ? (nGE + 1) / (placebos.length + 1) : null;
  // versão filtrando placebos com ajuste ruim (pré-RMSPE ≤ 2× o do tratado)
  const good = placebos.filter((p) => p.pre_rmspe <= 2 * Math.max(main.pre, 1e-12));
  const pvalFiltered = placebos.length ? (good.filter((p) => p.ratio >= main.ratio).length + 1) / (good.length + 1) : null;
  const weights = donors.map((j, a) => ({ unit: units[j], weight: main.w[a] })).filter((x) => x.weight > 1e-6).sort((a, b) => b.weight - a.weight);
  return {
    treated_unit: tr, treat_time: t0, n_donors: donors.length, n_pre: k0, n_post: T - k0, dropped_donors_incomplete: dropped,
    times, treated: Array.from({ length: T }, (_, t) => Y[trI][t]), synthetic: Array.from(main.synth), gap: Array.from(main.gap),
    weights, pre_rmspe: main.pre, post_rmspe: main.post, rmspe_ratio: main.ratio, att,
    att_by_period: Array.from({ length: T - k0 }, (_, i) => ({ time: times[k0 + i], gap: main.gap[k0 + i] })),
    placebo: { n: placebos.length, p_value: pval, p_value_filtered: pvalFiltered, n_filtered: good.length, units: placebos.slice(0, 300) },
    note: 'Pesos pelo ajuste dos resultados pré-tratamento (V = identidade). Placebos no espaço: cada doador é tratado como falso tratado.',
  };
}

module.exports = { estimateSynth, _internals: { solveWeights } };
