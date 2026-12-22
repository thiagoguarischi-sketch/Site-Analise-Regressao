'use strict';
/**
 * Testes e leitura de um modelo já escolhido no construtor. O modelo é estimado de novo a cada pedido (nada fica guardado).
 *   hyp       hipóteses escritas com os nomes dos coeficientes; lineares e não lineares (método delta)
 *   margins   efeito marginal médio de cada variável, seguindo logs, potências, faixas e interações
 *   curve     previsão média (ou efeito de uma variável) ao longo de outra
 *   scenario  previsão média com valores escolhidos, contra os dados como estão
 *   resid     resíduos: gráficos, RESET, normalidade, colinearidade, observações influentes
 *   save      ŷ e resíduo de cada linha
 *
 * Erros-padrão pelo método delta. Com efeitos fixos absorvidos, a incerteza deles também entra: o resultado é o mesmo
 * do modelo com uma dummy por grupo.
 */
const P = require('./panel');
const { PanelError, _internals: I } = P;
const { dot, gaussInverse, encode, absorbInPlace, tCrit, tPvalue, fPvalue, chi2Pvalue, gammaQ, ibeta, compress, qrDecompose, fit, waldF,
  atomColumns, interactionColumns, expandTerm, keyAt, needCol } = I;
const { ivFull } = require('./iv');
const { gmmFull } = require('./gmm');
const { reFull } = require('./re');
const { glmFull, _glm: { pdf, cdf, qnorm } } = require('./glm');
const X = require('./expr');

const Z95 = 1.959963984540054;
const isIV = f => /\([^()]*(?:\([^()]*\)[^()]*)*~/.test(String(f).split('~').slice(1).join('~'));

/* ───────── modelo ───────── */
function build(dados, params) {
  if (params.family === 'gmm') { // só há sentido em testar os coeficientes
    if (!['hyp', 'units'].includes((params.post || {}).kind)) throw new PanelError('No GMM dinâmico, use só o teste de hipótese. O efeito de longo prazo já sai no resultado.');
    const g = gmmFull(dados, params); return Object.assign(g, { fam: 'gmm', lin: false, useZ: true, df: null, crit: Z95, p: g._names.length, units: [], fes: [] });
  }
  const m = params.family === 're' ? reFull(dados, params) : params.family ? glmFull(dados, params) : isIV(params.formula) ? ivFull(dados, params) : P.estimateFull(dados, params);
  const n = m.n, fam = params.family || 'ols', lin = fam === 'ols' || fam === 're';
  m.fam = fam; m.lin = lin; m.iv = m.method === '2SLS'; m.w = m._w || new Float64Array(n).fill(1);
  m.fes = m._fe || (m._feKeys || []).map(k => ({ name: k.name, ...encode(k.keys) }));
  m.eta = m._eta || Float64Array.from(m._y, (v, i) => v - m._e[i]);
  m.useZ = !lin && fam !== 'qreg'; m.df = m.useZ ? null : m.df_inference;
  m.crit = m.useZ ? Z95 : tCrit(0.05, m.df);
  m.mean = link(fam, m);
  m.time = params.panel && params.panel.time; m.unitCol = params.panel && params.panel.id;
  plan(m);
  return m;
}
const pval = (m, t) => (!Number.isFinite(t) ? null : m.useZ ? 2 * cdf(-Math.abs(t)) : tPvalue(t, m.df));
const pack = (m, est, se) => { const t = est / se; return { est, se, t: se > 0 ? t : null, p: se > 0 ? pval(m, t) : null, lo: est - m.crit * se, hi: est + m.crit * se }; };

// μ(η) e derivadas: [μ, μ', μ'', dμ/dσ, dμ'/dσ]
function link(fam, m) {
  if (fam === 'logit') return e => { const p = 1 / (1 + Math.exp(-e)), d = p * (1 - p); return [p, d, d * (1 - 2 * p), 0, 0]; };
  if (fam === 'probit') return e => [cdf(e), pdf(e), -e * pdf(e), 0, 0];
  if (fam === 'poisson' || fam === 'nbreg') return e => { const v = Math.exp(e); return [v, v, v, 0, 0]; };
  if (fam === 'tobit') { // E[Y] com o corte
    const s = m.sigma, L = m.lower, U = m.upper;
    return e => {
      const a = L === null ? null : (L - e) / s, b = U === null ? null : (U - e) / s, Fa = a === null ? 0 : cdf(a), Fb = b === null ? 1 : cdf(b), fa = a === null ? 0 : pdf(a), fb = b === null ? 0 : pdf(b);
      return [(L === null ? 0 : L * Fa) + (U === null ? 0 : U * (1 - Fb)) + e * (Fb - Fa) + s * (fa - fb), Fb - Fa, (fa - fb) / s, fa - fb, ((a || 0) * fa - (b || 0) * fb) / s];
    };
  }
  return e => [e, 1, 0, 0, 0];
}

/* ───────── variáveis por trás dos termos ─────────
 * Cada termo é reescrito com uma coluna substituta para cada variável, que depois pode mudar de valor.
 * L.x, D.x e std(x) contam como variáveis próprias; i.x, bin( ) e cut( ) mudam de categoria. */
const WHOLE = /[<>=!&|"']|\b(?:std|center|winsor|mean|sd|median|min|max|sum|count|if|round|floor)\s*\(|\bin\s*\(|[LFDS]\d*\.(?:\(|[\p{L}_][\p{L}\p{N}_]*\s*\()/u;
function plan(m) {
  const ds = m._ds, units = new Map(), used = m._mask.keep;
  const add = (key, label, make) => { if (!units.has(key)) { const c = make(), id = `zz_u${units.size}`; units.set(key, { key, label, id, ...c }); } return units.get(key).id; };
  const numUnit = (key, v) => add(key, key, () => {
    const vals = new Set(); for (let i = 0; i < ds.n && vals.size < 13; i++) if (used[i]) vals.add(v[i]);
    return { kind: vals.size === 2 && vals.has(0) && vals.has(1) ? 'bin' : 'num', v, few: vals.size < 13 ? [...vals].sort((a, b) => a - b) : null };
  });
  const catUnit = (key, label, labels, levels) => add(key, label, () => ({ kind: 'cat', v: labels, levels }));
  const colCat = (name, key) => {
    const col = needCol(ds, name), base = atomColumns(ds, `i.${name}`, true), lv = base.map(c => c.name.slice(name.length + 1, -1)), levels = [lv[lv.length - 1], ...lv.slice(0, -1)];
    return `i.${catUnit(key, name, Array.from({ length: ds.n }, (_, i) => keyAt(col, i)), levels)}`;
  };
  const rewrite = atom => {
    let a = atom.trim().replace(/\s+/g, ' '), k;
    if ((k = a.match(/^i\.([A-Za-z_]\w*)$/)) || (k = a.match(/^(?:factor|C)\(\s*([A-Za-z_]\w*)\s*\)$/))) return colCat(k[1], `i.${k[1]}`);
    if (/^[A-Za-z_]\w*$/.test(a) && !needCol(ds, a).num) return colCat(a, `i.${a}`);
    if (/^(?:bin|cut)\(/.test(a)) {
      const bands = atomColumns(ds, a, true), nm = bands.map(c => c.name.slice(c.name.lastIndexOf('[') + 1, -1)), levels = [nm[nm.length - 1], ...nm.slice(0, -1)];
      const lab = Array.from({ length: ds.n }, (_, i) => { const j = bands.findIndex(c => c.v[i] === 1); return j < 0 ? null : nm[j]; });
      return `i.${catUnit(a, a, lab, levels)}`;
    }
    if (WHOLE.test(a)) { const c = atomColumns(ds, a)[0]; return numUnit(c.name, c.v); }
    return a.replace(/(?<![\p{L}\p{N}_.])(?:([LFDS]\d*\.[\p{L}_][\p{L}\p{N}_]*)|([\p{L}_][\p{L}\p{N}_]*)(?!\s*\())(?![\p{L}\p{N}_])/gu, (all, ts, id) => (id && !ds.cols[id] ? all : numUnit(all, atomColumns(ds, all)[0].v)));
  };
  const spread = atoms => atoms.reduce((L, a) => { // L(1/4).x vira L.x, L2.x…
    const r = a.trim().match(/^([LF])\(\s*(\d+)\s*\/\s*(\d+)\s*\)\.(.+)$/), v = r ? Array.from({ length: r[3] - r[2] + 1 }, (_, i) => +r[2] + i).map(k => (k ? `${r[1]}${k === 1 ? '' : k}.${r[4]}` : r[4])) : [a];
    return L.flatMap(x => v.map(y => [...x, y]));
  }, [[]]);
  const all = m._terms.flatMap(expandTerm), key = at => at.map(a => a.replace(/\s/g, '')).sort().join(':'), has = new Set(all.map(key)), at = new Map(m._names.map((nm, i) => [nm, i]));
  m.items = [];
  const seen = new Set();
  for (const atoms of all) {
    const full = atoms.map((_, i) => atoms.length > 1 && !has.has(key(atoms.filter((__, j) => j !== i))));
    for (const list of spread(atoms)) {
      const cols = interactionColumns(ds, list, full), re = list.map(rewrite), ix = cols.map(c => (seen.has(c.name) ? -1 : (seen.add(c.name), at.has(c.name) ? at.get(c.name) : -1)));
      m.items.push({ re, full, ix, base: cols.map(c => c.v) });
    }
  }
  m.units = [...units.values()];
  m.p = m._names.length;
  m.raw = Array.from({ length: m.p }, () => null); // X original na amostra
  for (const it of m.items) it.ix.forEach((j, c) => { if (j >= 0) m.raw[j] = compress([it.base[c]], m._mask)[0]; });
  m._names.forEach((nm, j) => { if (!m.raw[j]) m.raw[j] = new Float64Array(m.n).fill(1); }); // intercepto
  for (const u of m.units) u.active = m.items.some(it => it.re.some(a => new RegExp(`\\b${u.id}\\b`).test(a)) && it.ix.some(j => j >= 0));
}
const unitOf = (m, key) => { const u = m.units.find(x => x.key === key || x.label === key); if (!u) throw new PanelError(`"${key}" não está no modelo.`); return u; };

// Colunas de X com as variáveis de "over" trocadas; devolve só o que muda: [[j, coluna na amostra]]
function design(m, over) {
  const ids = Object.keys(over); if (!ids.length) return [];
  const ds = m._ds, cols = { ...ds.cols };
  for (const u of m.units) cols[u.id] = u.kind === 'cat' ? { num: false, v: u.v, levels: u.levels } : { num: true, v: u.v };
  for (const id of ids) { const u = m.units.find(x => x.id === id), o = over[id]; cols[id] = u.kind === 'cat' ? { num: false, v: typeof o === 'string' ? new Array(ds.n).fill(o) : o, levels: u.levels } : { num: true, v: typeof o === 'number' ? new Float64Array(ds.n).fill(o) : o }; }
  const d2 = Object.create(ds, { cols: { value: cols }, cuts: { value: {}, writable: true } }), out = [], rx = new RegExp(`\\b(?:${ids.join('|')})\\b`);
  for (const it of m.items) if (it.re.some(a => rx.test(a)) && it.ix.some(j => j >= 0)) interactionColumns(d2, it.re, it.full).forEach((c, k) => { if (it.ix[k] >= 0) out.push([it.ix[k], compress([c.v], m._mask)[0]]); });
  return out;
}
const minus = (A, B, k) => A.map(([j, a], q) => [j, Float64Array.from(a, (v, i) => (v - B[q][1][i]) * k)]);
const delta = (m, over) => design(m, over).map(([j, a]) => [j, Float64Array.from(a, (v, i) => v - m.raw[j][i])]);
const times = (m, D) => { const o = new Float64Array(m.n); for (const [j, a] of D) for (let i = 0; i < m.n; i++) o[i] += m._b[j] * a[i]; return o; };

/* Média ponderada (om soma 1) de uma função de η. Guarda o gradiente em β (g), em σ (gs) e em η (c) */
function average(m, om, over, what) {
  const { n, p } = m, D0 = delta(m, over), sh = times(m, D0), g = new Float64Array(p), c = new Float64Array(n); let est = 0, gs = 0, D = null, dn = null, xv = null;
  if (what) { // derivada em relação a uma variável contínua, com passo proporcional ao valor de cada linha
    const u = what.unit, v0 = over[u.id] === undefined ? u.v : typeof over[u.id] === 'number' ? new Float64Array(m._ds.n).fill(over[u.id]) : over[u.id], h = Float64Array.from(v0, v => 1e-5 * (Math.abs(v) || u.sd || 1));
    const up = design(m, { ...over, [u.id]: Float64Array.from(v0, (v, i) => v + h[i]) }), dw = design(m, { ...over, [u.id]: Float64Array.from(v0, (v, i) => v - h[i]) }), hs = compress([h], m._mask)[0];
    D = up.map(([j, a], q) => [j, Float64Array.from(a, (v, i) => (v - dw[q][1][i]) / (2 * hs[i]))]); dn = times(m, D); if (what.elastic) xv = compress([v0], m._mask)[0];
  }
  const dir = D && new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!om[i]) continue;
    const [u, u1, u2, us, u1s] = m.mean(m.eta[i] + sh[i]), w = om[i];
    if (!what) { est += w * u; c[i] = w * u1; gs += w * us; } else if (!what.elastic) { est += w * u1 * dn[i]; c[i] = w * u2 * dn[i]; dir[i] = w * u1; gs += w * u1s * dn[i]; } else { const x = xv[i]; est += w * u1 * dn[i] * x / u; c[i] = w * x * dn[i] * (u2 * u - u1 * u1) / (u * u); dir[i] = w * x * u1 / u; gs += w * x * dn[i] * (u1s * u - u1 * us) / (u * u); }
  }
  for (const [j, a] of D0) g[j] += dot(c, a);
  if (D) for (const [j, a] of D) g[j] += dot(dir, a);
  return { est, g, gs, c };
}
const combine = (a, b, k) => ({ est: a.est + k * b.est, g: a.g.map((v, j) => v + k * b.g[j]), gs: a.gs + k * b.gs, c: a.c.map((v, i) => v + k * b.c[i]) });

// Resíduo de escore e curvatura por observação (já com pesos)
function pieces(m) {
  if (m.pc) return m.pc;
  const { n, w } = m, h = new Float64Array(n), s = new Float64Array(n);
  if (m.lin) for (let i = 0; i < n; i++) { h[i] = w[i]; s[i] = w[i] * m._e[i]; } else for (let i = 0; i < n; i++) { const o = m._fam.at(m._y[i], m.eta[i], m.alpha ? 1 / m.alpha : 1e6); s[i] = w[i] * o[1]; h[i] = w[i] * o[2]; }
  const Xt = m.raw.map(c => { const v = Float64Array.from(c); if (m.fes.length) absorbInPlace(v, m.fes, h); return v; });
  let R = Xt, B = m._B;
  if (m.lin) { if (m.iv) R = m._Xk.map(c => (m._w ? c.map((v, i) => v / Math.sqrt(w[i])) : c)); } else B = gaussInverse(Xt.map(a => Xt.map(b => { let t = 0; for (let i = 0; i < n; i++) t += h[i] * a[i] * b[i]; return t; })), m.p);
  return (m.pc = { h, s, Xt, R, B, phi: m.lin ? m.sigma ** 2 : 1 });
}
function variance(m, r) {
  const { n, p } = m, fe = m.fes.length && r.c.some(v => v !== 0), Xc = fe ? pieces(m).Xt : m.raw;
  const g = Float64Array.from(r.g, (v, j) => v + dot(Xc[j], r.c)), G = m.fam === 'tobit' ? [...g, r.gs] : g, V = m._V;
  let v = 0; for (let a = 0; a < G.length; a++) for (let b = 0; b < G.length; b++) v += G[a] * V[a][b] * G[b];
  if (!fe) return v;
  const { h, s, R, B, phi } = pieces(m), z = Float64Array.from(r.c, (x, i) => x / Math.max(h[i], 1e-300)), zt = Float64Array.from(z); absorbInPlace(zt, m.fes, h);
  const pz = z.map((x, i) => x - zt[i]);
  if (m.se_type === 'iid') { let t = 0; for (let i = 0; i < n; i++) t += h[i] * pz[i] * pz[i]; return v + phi * t; }
  const Bg = Array.from({ length: p }, (_, j) => { let t = 0; for (let k = 0; k < p; k++) t += B[j][k] * g[k]; return t; }), a0 = new Float64Array(n);
  for (let j = 0; j < p; j++) for (let i = 0; i < n; i++) a0[i] += R[j][i] * Bg[j];
  const cl = m._clKeys.map(k => encode(k.keys));
  const sq = (a, k) => { let t = 0; if (!k) { for (let i = 0; i < n; i++) t += (a[i] * s[i]) ** 2; return t; } const o = new Float64Array(k.G); for (let i = 0; i < n; i++) o[k.codes[i]] += a[i] * s[i]; for (const x of o) t += x * x; return t; };
  const Gm = cl.length ? Math.min(...cl.map(k => k.G)) : 0, adj = m.lin ? m._adj : cl.length ? Gm / (Gm - 1) : n / (n - 1);
  const S = a => (m._hac ? I.hacMeat([a], s, m._hac)[0][0] : cl.length < 2 ? sq(a, cl[0]) : sq(a, cl[0]) + sq(a, cl[1]) - sq(a, encode(m._clKeys[0].keys.map((k, i) => `${k}\u0001${m._clKeys[1].keys[i]}`))));
  return Math.max(0, v + adj * (S(a0.map((x, i) => x + pz[i])) - S(a0)));
}
const report = (m, r) => { if (!Number.isFinite(r.est)) throw new PanelError('Esse valor não existe na fórmula, como log de zero ou de número negativo.'); return pack(m, r.est, Math.sqrt(Math.max(0, variance(m, r)))); };

function rowWeights(m, test) {
  let t = 0; const o = new Float64Array(m.n); for (let i = 0; i < m.n; i++) if (!test || test(i)) { o[i] = m.w[i]; t += m.w[i]; }
  return t > 0 ? o.map(v => v / t) : null;
}
function groupsOf(m, name) {
  const { keys } = I.groupKeys(m._ds, name), k = compress([keys], m._mask)[0], lv = [...new Set(k)].filter(x => x !== null);
  if (lv.length > 20) throw new PanelError(`"${name}" tem ${lv.length} grupos. O máximo é 20.`);
  const num = lv.every(x => Number.isFinite(Number(x))); lv.sort((a, b) => (num ? Number(a) - Number(b) : a.localeCompare(b)));
  return lv.map(l => ({ label: l.split('\u0001').join(':'), test: i => k[i] === l }));
}
const inSample = (m, u) => compress([u.v], m._mask)[0];
function scale(m, u) { if (u.sd === undefined && u.kind !== 'cat') { const v = inSample(m, u); let a = 0, b = 0; for (const x of v) a += x; a /= v.length; for (const x of v) b += (x - a) ** 2; u.sd = Math.sqrt(b / v.length); u.mean = a; } return u; }

// Categorias que existem na amostra (a base sempre fica)
function present(m, u) { if (!u.pres) { const s = new Set(inSample(m, u)); u.pres = u.levels.filter((l, i) => !i || s.has(l)); } return u.pres; }

/* ───────── efeitos marginais ───────── */
function effect(m, u, om, over, elastic) { // [{ label, r }]
  if (u.kind === 'num') return [{ change: elastic ? '%' : '+1', r: average(m, om, over, { unit: scale(m, u), elastic }) }];
  const lv = u.kind === 'cat' ? present(m, u) : [0, 1], b = average(m, om, { ...over, [u.id]: lv[0] });
  return lv.slice(1).map(l => ({ level: String(l), change: `${lv[0]} → ${l}`, r: combine(average(m, om, { ...over, [u.id]: l }), b, -1) }));
}
function margins(m, q) {
  const act = m.units.filter(u => u.active), pick = q.vars && q.vars.length ? q.vars.map(k => unitOf(m, k)) : act, rows = [];
  if (q.elastic && m.eta.some(e => m.mean(e)[0] === 0)) throw new PanelError('Há previsão igual a zero: a elasticidade não existe.');
  const G = q.by ? groupsOf(m, q.by) : [{ label: null, test: null }];
  for (const u of pick) {
    if (u.kind === 'cat' && u.levels.length > 60) continue;
    for (const g of G) { const om = rowWeights(m, g.test); if (om) for (const e of effect(m, u, om, {}, q.elastic)) rows.push({ name: u.label, kind: u.kind, change: e.change, group: g.label, ...report(m, e.r) }); }
  }
  if (!rows.length) throw new PanelError('Nenhuma variável do modelo tem efeito para calcular.');
  const signs = !!q.elastic && (m.eta.some(e => m.mean(e)[0] <= 0) || pick.some(u => u.kind === 'num' && inSample(m, u).some(v => v <= 0)));
  return { rows, by: q.by || null, elastic: !!q.elastic, signs };
}

/* ───────── previsão ao longo de uma variável ───────── */
const quant = (s, q) => { const h = (s.length - 1) * q, a = Math.floor(h); return s[a] + (h - a) * ((s[a + 1] ?? s[a]) - s[a]); };
const nice = v => Number(v.toPrecision(4));
function overOf(m, at) {
  const o = {};
  for (const [k, v] of Object.entries(at || {})) {
    if (v === null || v === undefined || v === '') continue;
    const u = unitOf(m, k);
    if (u.kind === 'cat') { if (!u.levels.includes(String(v))) throw new PanelError(`"${v}" não é uma categoria de "${u.label}".`); o[u.id] = String(v); } else { const x = Number(String(v).replace(',', '.')); if (!Number.isFinite(x)) throw new PanelError(`"${u.label}": digite um número.`); o[u.id] = x; }
  }
  return o;
}
function curve(m, q) {
  const u = unitOf(m, q.x), om = rowWeights(m), at = overOf(m, q.at), out = [];
  const grid = x => { if (x.kind === 'cat') return present(m, x).slice(0, 30); if (x.few) return x.few; const s = Float64Array.from(inSample(m, x)).sort(), a = quant(s, 0.01), b = quant(s, 0.99), k = m.n > 20000 ? 13 : 25; return Array.from({ length: k }, (_, i) => a + (b - a) * i / (k - 1)); };
  let lines = [{ label: null, over: {} }];
  if (q.by) {
    const g = unitOf(m, q.by); if (g === u) throw new PanelError('Escolha variáveis diferentes.');
    const lv = g.kind === 'cat' ? present(m, g).slice(0, 6) : g.few && g.few.length <= 6 ? g.few : (s => [0.1, 0.5, 0.9].map(p => nice(quant(s, p))))(Float64Array.from(inSample(m, g)).sort());
    lines = [...new Set(lv)].map(v => ({ label: `${g.label} = ${v}`, over: { [g.id]: v } }));
  }
  const xs = grid(u), eff = q.effect ? unitOf(m, q.effect) : null;
  if (eff === u) throw new PanelError('Escolha variáveis diferentes.');
  if (eff && lines.length > 1) throw new PanelError('Escolha o efeito ou os grupos, não os dois.');
  if (eff && eff.kind === 'cat' && eff.levels.length > 7) throw new PanelError(`"${eff.label}" tem categorias demais para este gráfico.`);
  for (const l of lines) {
    const base = { ...at, ...l.over }; let pts;
    if (!eff) pts = xs.map(v => ({ x: v, ...report(m, average(m, om, { ...base, [u.id]: v })) }));
    else { const per = xs.map(v => effect(m, eff, om, { ...base, [u.id]: v }, false)); per[0].forEach((e, k) => out.push({ label: `${eff.label}: ${e.change}`, points: per.map((r, i) => ({ x: xs[i], ...report(m, r[k].r) })) })); continue; }
    out.push({ label: l.label, points: pts });
  }
  return { x: u.label, numeric: u.kind !== 'cat', effect: eff ? eff.label : null, lines: out };
}
function scenario(m, q) {
  const over = overOf(m, q.at), om = rowWeights(m), a = average(m, om, over), b = average(m, om, {}), pred = report(m, a);
  if (!Object.keys(over).length) throw new PanelError('Informe o valor de ao menos uma variável.');
  const out = { pred, now: report(m, b), diff: report(m, combine(a, b, -1)) };
  if (m.lin && !m._w && !m.fes.length) { const s = Math.sqrt(pred.se ** 2 + (m.fam === 're' ? m.sigma_u ** 2 + m.sigma_e ** 2 : m.sigma ** 2)); out.one = { lo: pred.est - m.crit * s, hi: pred.est + m.crit * s }; }
  const lo = []; // valores fora do que existe na base
  for (const u of m.units) if (typeof over[u.id] === 'number') { const v = inSample(m, u); let a1 = Infinity, b1 = -Infinity; for (const x of v) { a1 = Math.min(a1, x); b1 = Math.max(b1, x); } if (over[u.id] < a1 || over[u.id] > b1) lo.push(`${u.label} [${nice(a1)}; ${nice(b1)}]`); }
  out.outside = lo;
  return out;
}

/* ───────── hipóteses ───────── */
function hypotheses(m, text) {
  if (typeof text !== 'string' || !text.trim()) throw new PanelError('Escreva uma hipótese, como x1 = x2.');
  if (text.length > 600) throw new PanelError('Hipótese longa demais.');
  const names = [...m._names].sort((a, b) => b.length - a.length), at = new Map(m._names.map((nm, i) => [nm, i])), p = m.p, icpt = at.get('(Intercept)'); let i = 0;
  const word = c => c !== undefined && /[\p{L}\p{N}_]/u.test(c), sp = () => { while (/\s/.test(text[i] || '')) i++; };
  const num = v => ({ v, g: new Float64Array(p), lin: true, k: true }), coef = j => { const g = new Float64Array(p); g[j] = 1; return { v: m._b[j], g, lin: true, k: false }; };
  const op = (a, b, v, da, db, lin) => ({ v, g: a.g.map((x, j) => da * x + (b ? db * b.g[j] : 0)), lin, k: a.k && (!b || b.k) });
  const nameHere = () => { for (const nm of names) if (text.startsWith(nm, i) && !(word(nm[nm.length - 1]) && word(text[i + nm.length])) && !(word(nm[0]) && word(text[i - 1]))) return nm; return null; };
  const FN = { exp: [Math.exp, Math.exp], log: [Math.log, x => 1 / x], ln: [Math.log, x => 1 / x], sqrt: [Math.sqrt, x => 0.5 / Math.sqrt(x)] };
  const primary = () => {
    sp(); const nm = nameHere(); if (nm) { i += nm.length; return coef(at.get(nm)); }
    const rest = text.slice(i); let k;
    if ((k = rest.match(/^\d+(?:[.,]\d+)?(?:e[+-]?\d+)?/i))) { i += k[0].length; return num(Number(k[0].replace(',', '.'))); }
    if (rest[0] === '(') { i++; const v = sum(); sp(); if (text[i] !== ')') throw new PanelError(`Falta ")" em "${text.trim()}".`); i++; return v; }
    if ((k = rest.match(/^(_cons|cons|constante|const|intercept)(?![\p{L}\p{N}_])/iu)) && icpt !== undefined) { i += k[0].length; return coef(icpt); }
    if ((k = rest.match(/^(exp|log|ln|sqrt)\s*\(/))) { i += k[0].length - 1; const a = primary(), [f, d] = FN[k[1]]; if (!Number.isFinite(f(a.v))) throw new PanelError(`${k[1]}( ) não existe para o valor estimado.`); return op(a, null, f(a.v), d(a.v), 0, a.k); }
    if ((k = rest.match(/^[^\s=+*/^(),;-]+(?:\([^)]*\))?/))) throw new PanelError(`"${k[0]}" não é um coeficiente do modelo. Use os nomes da tabela.`);
    throw new PanelError(`Hipótese incompleta: "${text.trim()}".`);
  };
  const power = () => { const a = primary(); sp(); if (text[i] !== '^') return a; i++; const b = unary(); if (!b.k) throw new PanelError('O expoente deve ser um número.'); return op(a, null, a.v ** b.v, b.v * a.v ** (b.v - 1), 0, a.k); };
  const unary = () => { sp(); if (text[i] === '-') { i++; const a = unary(); return op(a, null, -a.v, -1, 0, a.lin); } if (text[i] === '+') { i++; return unary(); } return power(); };
  const prod = () => { let a = unary(); for (;;) { sp(); const o = text[i]; if (o !== '*' && o !== '/') return a; i++; const b = unary(); if (o === '/' && b.v === 0) throw new PanelError('Divisão por zero na hipótese.'); a = o === '*' ? op(a, b, a.v * b.v, b.v, a.v, a.lin && b.lin && (a.k || b.k)) : op(a, b, a.v / b.v, 1 / b.v, -a.v / (b.v * b.v), a.lin && b.k); } };
  const sum = () => { let a = prod(); for (;;) { sp(); const o = text[i]; if (o !== '+' && o !== '-') return a; i++; const b = prod(); a = op(a, b, o === '+' ? a.v + b.v : a.v - b.v, 1, o === '+' ? 1 : -1, a.lin && b.lin); } };
  const R = [];
  for (;;) {
    sp(); while (/[,;]/.test(text[i] || '')) { i++; sp(); } if (i >= text.length) break;
    const from = i, w = text.slice(i).match(/^(?:i\.)?([\p{L}_][\p{L}\p{N}_]*)\s*(?==\s*0\s*(?:[,;]|$)|[,;]|$)/u);
    if (w && !at.has(w[1])) { // nome da variável categórica: todas as categorias iguais a zero
      const set = m._names.filter(nm => nm.startsWith(`${w[1]}[`) && !nm.includes(':'));
      if (set.length) { set.forEach(nm => R.push({ text: `${nm} = 0`, a: coef(at.get(nm)) })); i += w[0].length; const z = text.slice(i).match(/^\s*=\s*0/); if (z) i += z[0].length; continue; }
    }
    let a = sum(); sp();
    if (text[i] !== '=') { if (i < text.length && !/[,;]/.test(text[i])) throw new PanelError(`Não entendi "${text.slice(i).trim().slice(0, 20)}".`); R.push({ text: `${text.slice(from, i).trim()} = 0`, a }); continue; }
    while (text[i] === '=') { i++; if (text[i] === '=') i++; const s0 = i, b = sum(); sp(); const l = R.length && R[R.length - 1].chain === from ? R[R.length - 1].right : text.slice(from, s0).replace(/=+\s*$/, '').trim(), right = text.slice(s0, i).trim(); R.push({ text: `${l} = ${right}`, a: op(a, b, a.v - b.v, 1, -1, a.lin && b.lin), right, chain: from }); a = b; }
    if (i < text.length && !/[,;]/.test(text[i])) throw new PanelError(`Não entendi "${text.slice(i).trim().slice(0, 20)}".`);
  }
  if (!R.length) throw new PanelError('Escreva uma hipótese, como x1 = x2.');
  if (R.length > 60) throw new PanelError('Máximo de 60 restrições por teste.');
  if (R.some(r => r.a.k || r.a.g.every(v => v === 0))) throw new PanelError('Cada restrição precisa de ao menos um coeficiente do modelo.');
  const q = R.length, V = R.map(r => R.map(s => { let t = 0; for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) t += r.a.g[a] * m._V[a][b] * s.a.g[b]; return t; }));
  const rows = R.map((r, k) => ({ text: r.text, ...pack(m, r.a.v, Math.sqrt(Math.max(0, V[k][k]))) }));
  // restrições repetidas ou que uma implica a outra
  const sc = V.map((_, k) => Math.sqrt(V[k][k]) || 1), inv = gaussInverse(V.map((r, a) => r.map((v, b) => v / sc[a] / sc[b])), q), dep = !inv || inv.some((r, k) => !(r[k] > 0) || r[k] > 1e10);
  if (dep) throw new PanelError('As restrições são redundantes: uma já decorre das outras. Retire uma delas.');
  let W = 0; for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) W += R[a].a.v / sc[a] * inv[a][b] * R[b].a.v / sc[b];
  return { rows, linear: R.every(r => r.a.lin), joint: m.useZ ? { type: 'χ²', stat: W, df1: q, df2: null, p: chi2Pvalue(W, q) } : { type: 'F', stat: W / q, df1: q, df2: m.df, p: fPvalue(W / q, q, m.df) } };
}

/* ───────── resíduos ───────── */
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Resíduo quantílico aleatorizado (Dunn e Smyth, 1996): normal padrão se o modelo estiver certo, mesmo com Y discreto
function quantileResiduals(m) {
  const rnd = rng(20240917), { fam } = m, r = m.alpha ? 1 / m.alpha : null;
  const F = (k, mu) => (k < 0 ? 0 : fam === 'poisson' || !r ? gammaQ(k + 1, mu) : ibeta(r / (r + mu), r, k + 1));
  return Float64Array.from(m._y, (y, i) => {
    const e = m.eta[i], mu = m.mean(e)[0]; let a, b;
    if (fam === 'logit' || fam === 'probit') { a = y ? 1 - mu : 0; b = y ? 1 : 1 - mu; } else if (fam === 'tobit') { const s = m.sigma; if (m.lower !== null && y <= m.lower) { a = 0; b = cdf((m.lower - e) / s); } else if (m.upper !== null && y >= m.upper) { a = cdf((m.upper - e) / s); b = 1; } else return (y - e) / s; } else { a = F(Math.ceil(y) - 1, mu); b = F(Math.floor(y), mu); }
    return qnorm(Math.min(1 - 1e-12, Math.max(1e-12, a + rnd() * (b - a))));
  });
}
function resid(m) {
  const { n } = m, mu = m.eta.map(e => m.mean(e)[0]), y = m._y, out = { family: m.fam };
  const std = m.lin || m.fam === 'qreg', z = std ? Float64Array.from(y, (v, i) => (v - mu[i])) : quantileResiduals(m);
  if (m.lin) for (let i = 0; i < n; i++) z[i] *= Math.sqrt(m.w[i]) / (m.sigma || 1);
  // pontos: no máximo 1500, escolhidos por passo fixo sobre a ordem do ajuste
  const ord = Array.from(mu, (_, i) => i).sort((a, b) => mu[a] - mu[b]), step = Math.max(1, n / 1500), pts = [];
  for (let k = 0; k < n; k += step) { const i = ord[Math.floor(k)]; pts.push([mu[i], z[i]]); }
  out.points = pts; out.shown = pts.length;
  if (m.fam !== 'qreg') { const s = Float64Array.from(z).sort(), k = Math.min(n, 300); out.qq = Array.from({ length: k }, (_, j) => { const f = (j + 0.5) / k; return [qnorm(f), quant(s, Math.min(1, Math.max(0, (f * n - 0.5) / (n - 1 || 1))))]; }); }
  // dez grupos pela previsão: média observada contra prevista
  const Gk = Math.min(10, Math.floor(n / 5)), dec = [];
  for (let g = 0; g < Gk; g++) { const ix = ord.slice(Math.floor(g * n / Gk), Math.floor((g + 1) * n / Gk)); let o = 0, e = 0, w = 0; for (const i of ix) { o += m.w[i] * (m.fam === 'qreg' ? +(y[i] < mu[i]) : y[i]); e += m.w[i] * mu[i]; w += m.w[i]; } dec.push({ obs: o / w, pred: m.fam === 'qreg' ? m.tau : e / w, n: ix.length }); }
  out.deciles = dec;
  const T = [];
  // RESET: potências da previsão não deveriam ajudar a explicar Y
  let sd = 0, av = 0; for (const e of m.eta) av += e; av /= n; for (const e of m.eta) sd += (e - av) ** 2; sd = Math.sqrt(sd / n);
  if (sd > 0 && !m.iv && m.fam !== 'qreg') {
    const t = m.eta.map(e => (e - av) / sd), pw = [2, 3].map(k => t.map(v => v ** k)), nx = m._names.map((nm, j) => [nm, j]).filter(([nm]) => nm !== '(Intercept)');
    try {
      if (m.lin) {
        const tf = m._tr || (v => v), re = m.fam === 're', r = fit({ depName: 'y', y: tf(y), xNames: [...(re ? ['(Intercept)'] : []), ...nx.map(v => v[0]), 'p2', 'p3'], xCols: [...(re ? [m._one] : []), ...nx.map(v => tf(m.raw[v[1]])), ...pw.map(c => tf(c))], noint: re || !m.intercept, hac: m._hac, feKeys: m._feKeys, clusterKeys: m._clKeys, se: m.se_type === 'hc1' ? 'hc1' : 'iid', w: m._w }), ix = ['p2', 'p3'].map(k => r._names.indexOf(k)).filter(k => k >= 0);
        if (ix.length) { const f = waldF(r._b, r._V, ix, r.df_inference); if (Number.isFinite(f.f)) T.push({ id: 'reset', stat: f.f, type: 'F', df1: f.df1, df2: f.df2, p: f.p }); }
      } else {
        const ok = qrDecompose([...m.raw.map(c => Float64Array.from(c)), ...pw.map(c => Float64Array.from(c))].map(v => { if (m.fes.length) absorbInPlace(v, m.fes, pieces(m).h); return v; })).kept.filter(k => k >= m.p).map(k => pw[k - m.p]);
        if (ok.length) { const r = m._respec(ok), vi = gaussInverse(r.V, ok.length); let W = 0; r.b.forEach((a, i) => r.b.forEach((b, j) => { W += a * vi[i][j] * b; })); if (Number.isFinite(W)) T.push({ id: 'reset', stat: W, type: 'χ²', df1: ok.length, df2: null, p: chi2Pvalue(W, ok.length) }); }
      }
    } catch (e) { if (!(e instanceof PanelError)) throw e; }
  }
  if (m.lin) { let a = 0, b = 0, c = 0, d = 0; for (const v of z) a += v; a /= n; for (const v of z) { const x = v - a; b += x * x; c += x ** 3; d += x ** 4; } b /= n; if (b > 1e-20) { const S = c / n / b ** 1.5, K = d / n / (b * b), JB = n / 6 * (S * S + (K - 3) ** 2 / 4); T.push({ id: 'jb', stat: JB, type: 'χ²', df1: 2, df2: null, p: chi2Pvalue(JB, 2), skew: S, kurt: K }); } }
  if ((m.fam === 'logit' || m.fam === 'probit') && Gk === 10 && !m._w) { let H = 0; for (const g of dec) H += g.n * (g.obs - g.pred) ** 2 / (g.pred * (1 - g.pred)); T.push({ id: 'hl', stat: H, type: 'χ²', df1: 8, df2: null, p: chi2Pvalue(H, 8) }); }
  if (m.lin && m.time) { try { T.push(...serial(m)); } catch (e) { if (!(e instanceof X.ExprError || e instanceof PanelError)) throw e; } }
  out.tests = T;
  // inflação da variância
  const nx = m._names.map((nm, j) => j).filter(j => m._names[j] !== '(Intercept)');
  if (nx.length > 1) {
    const cols = nx.map(j => { const v = Float64Array.from(m.raw[j]); if (m.fes.length) absorbInPlace(v, m.fes, m.w); else if (m.intercept) { let a = 0, w = 0; for (let i = 0; i < n; i++) { a += m.w[i] * v[i]; w += m.w[i]; } a /= w; for (let i = 0; i < n; i++) v[i] -= a; } for (let i = 0; i < n; i++) v[i] *= Math.sqrt(m.w[i]); const s = Math.sqrt(dot(v, v)); return v.map(x => x / s); });
    const inv = gaussInverse(cols.map(a => cols.map(b => dot(a, b))), cols.length); if (inv) out.vif = nx.map((j, k) => ({ name: m._names[j], vif: inv[k][k] })).sort((a, b) => b.vif - a.vif);
  }
  // distância de Cook
  if (m.lin && !m.iv && m.fes.length < 2) {
    const Xw = m._Xk, K = m.k + m.k_fe, d = new Float64Array(n), f = m.fes[0], sw = f && new Float64Array(f.G); if (f) for (let i = 0; i < n; i++) sw[f.codes[i]] += m.w[i];
    const { Q } = qrDecompose(Xw); let over = 0;
    for (let i = 0; i < n; i++) { let h = f ? m.w[i] / sw[f.codes[i]] : 0; for (const c of Q) h += c[i] * c[i]; d[i] = h > 1 - 1e-10 ? 0 : m.w[i] * m._e[i] ** 2 * h / (K * m.sigma ** 2 * (1 - h) ** 2); if (d[i] > 4 / n) over++; }
    const rows = []; for (let i = 0; i < m._ds.n; i++) if (m._mask.keep[i]) rows.push(i + 1);
    out.cook = { over, cut: 4 / n, top: Array.from(d, (v, i) => ({ row: rows[i], d: v, y: y[i], pred: mu[i] })).sort((a, b) => b.d - a.d).slice(0, 5) };
  }
  return out;
}

/* Correlação no tempo e entre unidades. Série única: Durbin-Watson e Breusch-Godfrey. Painel: Wooldridge e CD de Pesaran */
function serial(m) {
  const { n } = m, ds = m._ds, T = X.timeIndex(needCol(ds, m.time), m.time), t = compress([T.idx], m._mask)[0], out = [];
  if (t.some(v => Number.isNaN(v))) return out;
  const uk = m.unitCol ? compress([I.groupKeys(ds, m.unitCol).keys], m._mask)[0] : null, u = uk && !uk.includes(null) ? encode(uk) : { G: 1, codes: new Uint32Array(n) }, at = new Map();
  for (let i = 0; i < n; i++) { const k = u.codes[i] * 1e7 + t[i]; if (at.has(k)) return out; at.set(k, i); }
  const e = m._e, noX = m._names.map((nm, j) => j).filter(j => m._names[j] !== '(Intercept)');
  if (u.G === 1) {
    const o = Array.from(t, (_, i) => i).sort((a, b) => t[a] - t[b]); let a = 0, b = 0; o.forEach((i, k) => { b += e[i] ** 2; if (k) a += (e[i] - e[o[k - 1]]) ** 2; });
    if (!(b > 0)) return out;
    const L = Math.max(1, Math.min(I.autoLag(n), Math.floor(n / 5)));
    out.push({ id: 'dw', stat: a / b, type: 'DW', df1: null, df2: null, p: null });
    if (!m.fes.length && !m._w) { // resíduo defasado antes do início da série vale zero
      const es = o.map(i => e[i]), lag = Array.from({ length: L }, (_, q) => Float64Array.from(es, (_, k) => (k > q ? es[k - q - 1] : 0))), r = fit({ depName: 'e', y: Float64Array.from(es), xNames: [...noX.map(String), ...lag.map((_, q) => `l${q}`)], xCols: [...noX.map(j => Float64Array.from(o, i => m.raw[j][i])), ...lag], noint: !m.intercept });
      let mean = 0; if (m.intercept) { for (const v of es) mean += v; mean /= n; } let tss = 0; for (const v of es) tss += (v - mean) ** 2;
      const lm = n * (1 - r.rss / tss); out.push({ id: 'bg', stat: lm, type: 'χ²', df1: L, df2: null, p: chi2Pvalue(lm, L), lags: L });
    }
    return out;
  }
  // Wooldridge (2002), como xtserial: na primeira diferença, a correlação do resíduo seria −0,5 sem correlação serial
  const cur = [], prev = []; for (let i = 0; i < n; i++) { const j = at.get(u.codes[i] * 1e7 + t[i] - 1); if (t[i] > 0 && j !== undefined) { cur.push(i); prev.push(j); } }
  if (!m._w && !m.iv && cur.length > noX.length + 10) {
    const df = v => Float64Array.from(cur, (i, k) => v[i] - v[prev[k]]), r1 = noX.length ? tryFit({ depName: 'd', y: df(m._y), xNames: noX.map(String), xCols: noX.map(j => df(m.raw[j])), noint: true }) : null, de = r1 ? r1._e : df(m._y), pos = new Map(cur.map((i, k) => [i, k])), a = [], b = [], g = [];
    cur.forEach((i, k) => { const q = pos.get(prev[k]); if (q !== undefined) { a.push(de[k]); b.push(de[q]); g.push(String(u.codes[i])); } });
    if (new Set(g).size > 2) { const r = tryFit({ depName: 'e', y: Float64Array.from(a), xNames: ['l'], xCols: [Float64Array.from(b)], noint: true, clusterKeys: [{ name: 'u', keys: g }] }); if (r) { const F = ((r._b[0] + 0.5) ** 2) / r._V[0][0]; out.push({ id: 'wool', stat: F, type: 'F', df1: 1, df2: r.df_inference, p: fPvalue(F, 1, r.df_inference) }); } }
  }
  if (u.G <= 400) { // CD de Pesaran (2015), com os períodos em comum de cada par
    const by = Array.from({ length: u.G }, () => new Map()); for (let i = 0; i < n; i++) by[u.codes[i]].set(t[i], e[i]);
    let s = 0, c = 0; for (let a = 0; a < u.G; a++) for (let b = a + 1; b < u.G; b++) { const x = [], y = []; for (const [k, v] of by[a]) { const w = by[b].get(k); if (w !== undefined) { x.push(v); y.push(w); } } const q = x.length; if (q < 3) continue; let mx = 0, my = 0; for (let k = 0; k < q; k++) { mx += x[k]; my += y[k]; } mx /= q; my /= q; let xx = 0, yy = 0, xy = 0; for (let k = 0; k < q; k++) { xx += (x[k] - mx) ** 2; yy += (y[k] - my) ** 2; xy += (x[k] - mx) * (y[k] - my); } if (xx > 0 && yy > 0) { s += Math.sqrt(q) * xy / Math.sqrt(xx * yy); c++; } }
    if (c > 2) { const z = s / Math.sqrt(c); out.push({ id: 'cd', stat: z, type: 'z', df1: null, df2: null, p: 2 * cdf(-Math.abs(z)) }); }
  }
  return out;
}
const tryFit = o => { try { return fit(o); } catch (e) { if (e instanceof PanelError) return null; throw e; } };

/* ───────── ŷ e resíduo por linha ───────── */
function save(m) {
  const N = m._ds.n, eta = new Float64Array(N), full = new Float64Array(N); let inside = 0;
  for (const it of m.items) it.ix.forEach((j, c) => { if (j >= 0) for (let i = 0; i < N; i++) full[i] += m._b[j] * it.base[c][i]; });
  const ic = m._names.indexOf('(Intercept)'); for (let i = 0; i < N; i++) eta[i] = full[i] + (ic >= 0 ? m._b[ic] : 0) + (m._offFull ? m._offFull[i] : 0);
  if (m.fes.length) {
    const eff = new Map(), key = m.fes.length === 1 ? I.groupKeys(m._ds, m.fes[0].name).keys : null; let k = 0;
    for (let i = 0; i < N; i++) if (m._mask.keep[i]) { if (key) eff.set(key[i], m.eta[k] - eta[i]); k++; }
    k = 0; for (let i = 0; i < N; i++) eta[i] = m._mask.keep[i] ? m.eta[k++] : key && eff.has(key[i]) ? eta[i] + eff.get(key[i]) : NaN;
  }
  const fitted = Array.from(eta, e => { const v = m.mean(e)[0]; if (Number.isFinite(v)) { inside++; return v; } return null; });
  return { fitted, resid: fitted.map((v, i) => (v === null || !Number.isFinite(m._yFull[i]) ? null : m._yFull[i] - v)), count: inside, outside: inside - m.n };
}

const KINDS = { hyp: (m, q) => hypotheses(m, q.text), margins, curve, scenario, resid, save, units: () => ({}) };
function postEstimate(dados, params = {}) {
  const q = params.post || {};
  if (!Object.prototype.hasOwnProperty.call(KINDS, q.kind)) throw new PanelError('Pedido desconhecido.');
  const m = build(dados, params), out = KINDS[q.kind](m, q);
  return { kind: q.kind, family: m.fam, n: m.n, depvar: m.depvar, dist: m.useZ ? 'z' : 't', fe: m.fes.map(f => f.name), units: m.units.filter(u => u.active).map(u => ({ key: u.key, label: u.label, kind: u.kind, levels: u.kind === 'cat' ? u.levels.slice(0, 60) : null })), ...out };
}
module.exports = { postEstimate };
