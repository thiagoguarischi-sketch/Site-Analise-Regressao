'use strict';
/**
 * Efeitos aleatórios por unidade (Swamy-Arora, MQG factível), como xtreg, re do Stata.
 *   σe² vem da regressão dentro das unidades; σu², da regressão entre médias, com a média harmônica de T em painel desbalanceado.
 *   Cada coluna vira z − θᵢ·média da unidade, com θᵢ = 1 − √(σe² / (Tᵢσu² + σe²)), e segue para o MQO.
 * Junto saem os testes que ajudam a escolher: Hausman, Mundlak (vale com heterocedasticidade e correlação) e Breusch-Pagan.
 */
const P = require('./panel');
const { PanelError, parseFormula, _internals: I } = P;
const { LIMITS, dot, fit, encode, compress, buildMask, atomColumns, regressorColumns, prepare, groupKeys, gaussInverse, jacobiEigen, chi2Pvalue, waldF, stripPrivate } = I;

const corr2 = (a, b) => { const n = a.length; let x = 0, y = 0; for (let i = 0; i < n; i++) { x += a[i]; y += b[i]; } x /= n; y /= n; let xx = 0, yy = 0, xy = 0; for (let i = 0; i < n; i++) { xx += (a[i] - x) ** 2; yy += (b[i] - y) ** 2; xy += (a[i] - x) * (b[i] - y); } return xx > 0 && yy > 0 ? xy * xy / (xx * yy) : null; };

function reFull(dados, params = {}) {
  const ds = prepare(dados, params), f = parseFormula(params.formula), id = params.panel && params.panel.id;
  if (!id) throw new PanelError('Efeitos aleatórios precisam da unidade do painel. Escolha em "Unidade".');
  if (f.terms.some(t => /^\(.*~.*\)$/.test(t))) throw new PanelError('Instrumentos só estão disponíveis no modelo linear.');
  if (f.fe.length) throw new PanelError('Efeitos aleatórios já tratam a unidade. Retire os efeitos fixos. Para efeito de tempo, coloque i.tempo em X.');
  if (ds.w) throw new PanelError('Efeitos aleatórios não aceitam pesos. Retire o peso.');
  if (f.noint) throw new PanelError('Efeitos aleatórios exigem intercepto.');
  if (params.se === 'nw' || params.se === 'dk') throw new PanelError('Newey-West e Driscoll-Kraay valem para o modelo linear. Aqui, use cluster pela unidade.');
  const dep = atomColumns(ds, f.lhs); if (dep.length !== 1) throw new PanelError('A variável dependente deve ser uma única coluna numérica.');
  const xs = regressorColumns(ds, f.terms); if (xs.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores (após expandir dummies).`);
  const uF = groupKeys(ds, id), clF = f.cluster.map(nm => groupKeys(ds, nm));
  const mask = buildMask(ds.n, [dep[0].v, ...xs.map(c => c.v)], [uF.keys, ...clF.map(c => c.keys)], ds.keep);
  const [y, ...X] = compress([dep[0].v, ...xs.map(c => c.v)], mask), names = xs.map(c => c.name), n = y.length;
  if (n < 3) throw new PanelError('Observações insuficientes.');
  const uKeys = compress([uF.keys], mask)[0], clKeys = clF.map(c => ({ name: c.name, keys: compress([c.keys], mask)[0] })), u = encode(uKeys), N = u.G, T = new Float64Array(N);
  for (let i = 0; i < n; i++) T[u.codes[i]]++;
  if (N < 2) throw new PanelError(`"${id}" tem uma única unidade.`);
  if (N === n) throw new PanelError(`Cada "${id}" tem uma única linha. Efeitos aleatórios precisam de unidades repetidas no tempo.`);
  const means = v => { const m = new Float64Array(N); for (let i = 0; i < n; i++) m[u.codes[i]] += v[i]; for (let g = 0; g < N; g++) m[g] /= T[g]; return m; };
  const ym = means(y), Xm = X.map(means), unitKey = [{ name: id, keys: uKeys }];
  // dentro das unidades
  let fe = null, s2e;
  try { fe = fit({ depName: f.lhs, y, xNames: names, xCols: X, feKeys: unitKey }); s2e = fe.sigma ** 2; } catch (e) {
    if (!(e instanceof PanelError) || !/colineares/.test(e.message)) throw e;
    let r = 0; for (let i = 0; i < n; i++) r += (y[i] - ym[u.codes[i]]) ** 2; s2e = r / (n - N); // nenhum X varia no tempo
  }
  if (!(s2e > 1e-20 * (1 + dot(y, y) / n))) throw new PanelError('Y não varia dentro das unidades. Efeitos aleatórios não se aplicam.');
  // entre unidades
  let be; try { be = fit({ depName: f.lhs, y: ym, xNames: names, xCols: Xm }); } catch (e) { if (e instanceof PanelError) throw new PanelError(`Há poucas unidades (${N}) para tantas variáveis. Efeitos aleatórios precisam de mais unidades que coeficientes.`); throw e; }
  let inv = 0; for (const t of T) inv += 1 / t;
  const s2u = Math.max(0, be.sigma ** 2 - s2e * inv / N), theta = Float64Array.from(T, t => 1 - Math.sqrt(s2e / (t * s2u + s2e)));
  const tr = v => { const m = means(v); return Float64Array.from(v, (x, i) => x - theta[u.codes[i]] * m[u.codes[i]]); }, one = Float64Array.from(u.codes, g => 1 - theta[g]);
  const ys = tr(y), Xs = X.map(tr), base = { depName: f.lhs, y: ys, xNames: ['(Intercept)', ...names], xCols: [one, ...Xs], noint: true };
  const res = fit({ ...base, clusterKeys: clKeys, se: params.se === 'hc1' ? 'hc1' : 'iid', nMissingDropped: ds.kept - mask.count });
  const at = new Map(['(Intercept)', ...names].map((nm, j) => [nm, j])), raw = [new Float64Array(n).fill(1), ...X], xb = new Float64Array(n);
  res._names.forEach((nm, j) => { const c = raw[at.get(nm)]; for (let i = 0; i < n; i++) xb[i] += res._b[j] * c[i]; });
  const xbm = means(xb), th = Float64Array.from(theta).sort();
  Object.assign(res, {
    family: 're', intercept: true, r2: corr2(y, xb), r2_adj: null, r2_adj_within: null, r2_within: corr2(y.map((v, i) => v - ym[u.codes[i]]), xb.map((v, i) => v - xbm[u.codes[i]])), r2_between: corr2(ym, xbm), bp_test: null,
    sigma_u: Math.sqrt(s2u), sigma_e: Math.sqrt(s2e), rho: s2u / (s2u + s2e), theta: [th[0], th[N >> 1], th[N - 1]], unit: id, units: N, t_min: T.reduce((a, b) => Math.min(a, b)), t_max: T.reduce((a, b) => Math.max(a, b)), t_mean: n / N, warnings: [],
  });
  if (s2u === 0) res.warnings.push('A variação entre unidades não aparece nos dados (σu = 0). O resultado é igual ao do modelo linear simples.');
  // Variável igual para todas as unidades (como i.tempo em painel balanceado) não separa os dois modelos: fica fora do Hausman
  const differs = k => { const m = Xm[names.indexOf(k)]; let a = 0, b = 0; for (const v of m) a += v / N; for (const v of m) b += (v - a) ** 2; let t = 0; for (const v of X[names.indexOf(k)]) t += (v - a) ** 2; return b / N > 1e-12 * t / n; };
  // Hausman: diferença entre efeitos fixos e aleatórios, com erros clássicos nos dois
  res.tests = [];
  if (fe) {
    const ref = res.se_type === 'iid' ? res : fit(base), nm = fe._names.filter(k => ref._names.includes(k) && differs(k)), iF = nm.map(k => fe._names.indexOf(k)), iR = nm.map(k => ref._names.indexOf(k)), d = nm.map((_, k) => fe._b[iF[k]] - ref._b[iR[k]]);
    const quad = k => { const sd = nm.map((_, a) => Math.sqrt(fe._V[iF[a]][iF[a]] * k)), D = nm.map((_, a) => nm.map((__, b) => (fe._V[iF[a]][iF[b]] * k - ref._V[iR[a]][iR[b]]) / sd[a] / sd[b])); if (jacobiEigen(D, nm.length).values.some(v => !(v > 1e-10))) return null; const vi = gaussInverse(D, nm.length); if (!vi) return null; let h = 0; d.forEach((a, i) => d.forEach((b, j) => { h += a / sd[i] * vi[i][j] * b / sd[j]; })); return { h, V: nm.map((_, a) => D[a][a] * sd[a] ** 2) }; };
    let q = nm.length ? quad(1) : null, more = false; if (!q && nm.length) { q = quad(ref.sigma ** 2 / fe.sigma ** 2); more = !!q; }
    if (q) res.tests.push({ id: 'hausman', stat: q.h, type: 'χ²', df1: nm.length, df2: null, p: chi2Pvalue(q.h, nm.length), more });
    res.compare = nm.map((k, a) => ({ name: k, fe: fe._b[iF[a]], re: ref._b[iR[a]], diff: d[a], se: q ? Math.sqrt(q.V[a]) : null }));
    // Mundlak: as médias de X por unidade não deveriam ajudar; cluster pela unidade
    const vary = names.map((k, j) => [k, j]).filter(([k]) => fe._names.includes(k));
    try {
      const M = vary.map(([k, j]) => ({ name: `média ${k}`, v: Float64Array.from(u.codes, g => Xm[j][g] * (1 - theta[g])) })), r = fit({ ...base, xNames: [...base.xNames, ...M.map(m => m.name)], xCols: [...base.xCols, ...M.map(m => m.v)], clusterKeys: unitKey }), ix = M.map(m => r._names.indexOf(m.name)).filter(k => k >= 0);
      if (ix.length && ix.length < N) { const w = waldF(r._b, r._V, ix, r.df_inference); if (Number.isFinite(w.f)) res.tests.push({ id: 'mundlak', stat: w.f, type: 'F', df1: w.df1, df2: w.df2, p: w.p }); }
    } catch (e) { if (!(e instanceof PanelError)) throw e; }
  }
  { // Breusch-Pagan (Baltagi-Li, painel desbalanceado), sobre o MQO simples
    const o = fit({ depName: f.lhs, y, xNames: names, xCols: X }), s = new Float64Array(N); for (let i = 0; i < n; i++) s[u.codes[i]] += o._e[i];
    const A = dot(s, s) / o.rss - 1, lm = n * n / 2 * A * A / (dot(T, T) - n); res.tests.push({ id: 'bplm', stat: A > 0 ? lm : 0, type: 'χ²', df1: 1, df2: null, p: A > 0 ? chi2Pvalue(lm, 1) / 2 : 1 });
  }
  res.sample = ds.sample(mask.count); if (ds.cuts) res.cuts = ds.cuts;
  res.formula = `${f.lhs} ~ ${f.terms.join(' + ')}${f.cluster.length ? ` | 0 | ${f.cluster.join(' + ')}` : ''}`;
  return Object.assign(res, { _ds: ds, _f: f, _mask: mask, _terms: f.terms, _y: y, _w: null, _feKeys: [], _clKeys: clKeys, _yFull: dep[0].v, _eta: xb, _tr: tr, _one: one, _hac: null });
}
module.exports = { reFull, estimateRE: (d, p) => stripPrivate(reFull(d, p)) };
