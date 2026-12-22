'use strict';
/**
 * Bootstrap wild de clusters (restrito, Cameron-Gelbach-Miller 2008) para um coeficiente de uma regressão
 * com efeitos fixos e erros agrupados. Útil com poucos clusters (G pequeno), onde o EP agrupado
 * e a distribuição t são pouco confiáveis. Pesos de Rademacher; com G ≤ 12 enumera todas as 2^G combinações (exato).
 */
const P = require('./panel');
const I = P._internals;
const { PanelError, buildDataset, parseFormula } = P;
const { LIMITS, atomColumns, expandTerm, interactionColumns, needCol, keyAt, buildMask, compress, fit, encode, tPvalue } = I;

function wildClusterBootstrap(dados, params = {}) {
  const ds = buildDataset(dados && dados.columns);
  const f = parseFormula(params.formula);
  if (!f.cluster.length) throw new PanelError('O bootstrap wild exige cluster na fórmula (… | efeitos | cluster).');
  if (f.cluster.length > 1) throw new PanelError('O bootstrap wild suporta apenas um cluster (uma via).');
  const dep = atomColumns(ds, f.lhs);
  if (dep.length !== 1) throw new PanelError('A variável dependente deve ser uma única coluna numérica.');
  const xs = []; const seen = new Set();
  for (const term of f.terms) for (const atoms of expandTerm(term)) for (const c of interactionColumns(ds, atoms)) if (!seen.has(c.name)) { seen.add(c.name); xs.push(c); }
  if (xs.length > LIMITS.MAX_X) throw new PanelError('Muitos regressores.');
  const target = params.coef || (xs[0] && xs[0].name);
  const j = xs.findIndex((c) => c.name === target);
  if (j < 0) throw new PanelError(`Coeficiente "${target}" não encontrado nos regressores.`);
  const feFull = f.fe.map((nm) => { const c = needCol(ds, nm); return { name: nm, keys: Array.from({ length: ds.n }, (_, i) => keyAt(c, i)) }; });
  const clFull = f.cluster.map((nm) => { const c = needCol(ds, nm); return { name: nm, keys: Array.from({ length: ds.n }, (_, i) => keyAt(c, i)) }; });
  const mask = buildMask(ds.n, [dep[0].v, ...xs.map((c) => c.v)], [...feFull.map((x) => x.keys), ...clFull.map((x) => x.keys)]);
  const [y, ...xc] = compress([dep[0].v, ...xs.map((c) => c.v)], mask);
  const feKeys = feFull.map((x) => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const clKeys = clFull.map((x) => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const n = y.length; if (n < 10) throw new PanelError('Observações insuficientes.');
  const cl = encode(clKeys[0].keys); const G = cl.G;
  if (G < 3) throw new PanelError('São necessários ao menos 3 clusters.');
  const B = Math.min(Math.max(Math.floor(Number(params.B) || 999), 99), 9999);
  const base = { depName: f.lhs, noint: f.noint, feKeys, clusterKeys: clKeys, se: 'hc1' };
  const names = xs.map((c) => c.name);
  const full = fit({ ...base, y, xNames: names, xCols: xc });
  const cj = full.coefs.find((c) => c.name === target);
  if (!cj) throw new PanelError(`"${target}" foi removido por colinearidade.`);
  const t0 = cj.t;
  const keepIdx = names.map((_, i) => i).filter((i) => i !== j);
  const restr = fit({ ...base, y, xNames: keepIdx.map((i) => names[i]), xCols: keepIdx.map((i) => xc[i]) });
  const e = restr._e; if (!e) throw new PanelError('Resíduos indisponíveis.');
  const exact = G <= 12;
  const reps = exact ? (1 << G) : B;
  let seed = Number(params.seed) || 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let ge = 0, ok = 0; const ts = [];
  for (let r = 0; r < reps; r++) {
    const w = new Float64Array(G);
    for (let g = 0; g < G; g++) w[g] = exact ? (((r >> g) & 1) ? 1 : -1) : (rnd() < 0.5 ? -1 : 1);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) ys[i] = y[i] + (w[cl.codes[i]] - 1) * e[i];
    let res; try { res = fit({ ...base, y: ys, xNames: names, xCols: xc }); } catch (_) { continue; }
    const c2 = res.coefs.find((c) => c.name === target); if (!c2 || !Number.isFinite(c2.t)) continue;
    ok++; if (Math.abs(c2.t) >= Math.abs(t0) - 1e-12) ge++; if (ts.length < 400) ts.push(c2.t);
  }
  if (ok < Math.min(20, reps / 2)) throw new PanelError('Bootstrap falhou em quase todas as réplicas.');
  return {
    coef: target, estimate: cj.coef, se_cluster: cj.se, t: t0, p_analytic_t: cj.p, p_t_G1: tPvalue(t0, G - 1), p_bootstrap: ge / ok,
    G, n, B: ok, exact, weights: 'Rademacher (restrito, H0: coef = 0)', t_boot_sample: ts.slice(0, 200),
    note: G < 20 ? 'Poucos clusters: prefira o p-valor bootstrap ao p-valor assintótico.' : 'Com muitos clusters, os p-valores tendem a coincidir.',
  };
}
module.exports = { wildClusterBootstrap };
