'use strict';
/**
 * Comparar tratados e não tratados parecidos nas características observadas.
 *   nn    vizinho mais próximo por distância de Mahalanobis, com correção de viés opcional (Abadie e Imbens, 2006, 2011)
 *   ps    vizinho mais próximo pelo escore de propensão (logit)
 *   ipw   ponderação pelo inverso do escore, com pesos normalizados
 *   aipw  duplamente robusto: escore (logit) e regressão linear de Y em cada grupo
 * Pareamento com reposição; empates entram todos, com o mesmo peso. Erros-padrão: Abadie-Imbens no pareamento
 * (o escore é tratado como conhecido); nos outros, sanduíche que inclui a estimação do escore e das regressões.
 */
const P = require('./panel');
const { PanelError, _internals: I } = P;
const { LIMITS, prepare, needCol, keyAt, buildMask, compress, sortedLevels, regressorColumns, qrDecompose, gaussInverse, dot } = I;
const { glmFull, _glm: { cdf } } = require('./glm');
const Z = 1.959963984540054, J = 2; // J: vizinhos do mesmo grupo usados na variância de cada linha

const zline = (est, se) => { const z = est / se; return { est, se, z, p: 2 * cdf(-Math.abs(z)), lo: est - Z * se, hi: est + Z * se }; };
const invert = M => { const v = gaussInverse(M.map(r => Array.from(r)), M.length); if (!v) throw new PanelError('As características são redundantes entre si dentro de um dos grupos. Retire alguma.'); return v; };

/* ───────── busca de vizinhos ─────────
 * from, to: índices; k: quantos; skip: a linha não é vizinha dela mesma. Devolve, por linha de from, a lista com empates */
function nearestX(W, from, to, k, skip) {
  const p = W.length, m = to.length, F = new Float64Array(m * p); to.forEach((j, a) => { for (let c = 0; c < p; c++) F[a * p + c] = W[c][j]; });
  const D = new Float64Array(m), x = new Float64Array(p);
  return from.map(i => {
    for (let c = 0; c < p; c++) x[c] = W[c][i];
    const best = new Float64Array(k).fill(Infinity);
    for (let a = 0; a < m; a++) { let s = 0; for (let c = 0, q = a * p; c < p; c++, q++) { const d = F[q] - x[c]; s += d * d; } if (skip && to[a] === i) s = Infinity; D[a] = s; if (s < best[k - 1]) { let b = k - 1; while (b > 0 && best[b - 1] > s) { best[b] = best[b - 1]; b--; } best[b] = s; } }
    const cut = best[k - 1] === Infinity ? Math.max(...best.filter(Number.isFinite), 0) : best[k - 1], lim = cut * (1 + 1e-10) + 1e-20, out = []; for (let a = 0; a < m; a++) if (D[a] <= lim) out.push(to[a]);
    return out;
  });
}
function nearest1(s, from, to, k, skip, caliper = Infinity) { // uma dimensão: lista ordenada e dois ponteiros
  const o = [...to].sort((a, b) => s[a] - s[b]), v = Float64Array.from(o, i => s[i]), n = o.length;
  return from.map(i => {
    let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (v[m] < s[i]) a = m + 1; else b = m; }
    let l = a - 1, r = a, c = 0, last = 0; const out = [];
    for (;;) {
      if (skip) { if (l >= 0 && o[l] === i) { l--; continue; } if (r < n && o[r] === i) { r++; continue; } }
      const dl = l >= 0 ? s[i] - v[l] : Infinity, dr = r < n ? v[r] - s[i] : Infinity, d = Math.min(dl, dr); if (d === Infinity || d > caliper || (c >= k && d > last + 1e-12)) break;
      out.push(dl <= dr ? o[l--] : o[r++]); c++; if (c <= k) last = d;
    }
    return out;
  });
}

function setup(dados, params) {
  const ds = prepare(dados, { panel: {} }), { y: yn, d: dn } = params;
  if (!yn) throw new PanelError('Escolha o resultado (Y).'); if (!dn) throw new PanelError('Escolha o tratamento.');
  const list = [...new Set((params.covs || []).map(String))].filter(v => v !== yn && v !== dn); if (!list.length) throw new PanelError('Escolha ao menos uma característica para comparar os grupos.');
  if (yn === dn) throw new PanelError('Escolha variáveis diferentes.');
  const yc = needCol(ds, yn); if (!yc.num) throw new PanelError(`"${yn}" precisa ser numérica.`);
  const dc = needCol(ds, dn), lv = sortedLevels(dc, null); if (lv.length !== 2) throw new PanelError(`O tratamento "${dn}" precisa ter exatamente dois valores (encontrados ${lv.length}).`);
  const yes = params.treated !== undefined && params.treated !== null && lv.includes(String(params.treated)) ? String(params.treated) : lv[1], d0 = Float64Array.from({ length: ds.n }, (_, i) => { const k = keyAt(dc, i); return k === null ? NaN : +(k === yes); });
  const xs = regressorColumns(ds, list.map(v => (needCol(ds, v).num ? v : `i.${v}`))); if (xs.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores (após expandir dummies).`);
  const mask = buildMask(ds.n, [yc.v, d0, ...xs.map(c => c.v)], [], null), [y, d, ...X] = compress([yc.v, d0, ...xs.map(c => c.v)], mask), n = y.length;
  const rows = []; for (let i = 0; i < ds.n; i++) if (mask.keep[i]) rows.push(i + 1);
  return { ds, y, d, X, names: xs.map(c => c.name), n, rows, yes, no: lv.find(v => v !== yes), list, missing: ds.n - n };
}
function score(S) {
  const columns = { d: Array.from(S.d) }; S.X.forEach((c, j) => { columns[`x${j}`] = Array.from(c); });
  const r = glmFull({ columns }, { family: 'logit', formula: `d ~ ${S.X.map((_, j) => `x${j}`).join(' + ')}`, panel: {} });
  return { p: r._eta.map(e => 1 / (1 + Math.exp(-e))), b: r._b, coefs: r.coefs.map(c => ({ ...c, name: c.name === '(Intercept)' ? c.name : S.names[Number(c.name.slice(1))] })), use: r._names.map(nm => (nm === '(Intercept)' ? -1 : Number(nm.slice(1)))), auc: r.auc };
}

/* ───────── pareamento ───────── */
function matching(S, method, att, k, caliper, adjust, ps) {
  const { y, d, n } = S, idx = [...y.keys()], T = idx.filter(i => d[i] === 1), C = idx.filter(i => d[i] === 0);
  if (T.length < k + 1 || C.length < k + 1) throw new PanelError(`Há poucas linhas em um dos grupos (${T.length} e ${C.length}).`);
  let find;
  if (method === 'ps') find = (a, b, m, skip, cal) => nearest1(ps, a, b, m, skip, cal); else {
    const keep = qrDecompose([new Float64Array(n).fill(1), ...S.X.map(c => Float64Array.from(c))]).kept.filter(j => j > 0).map(j => j - 1), X = keep.map(j => S.X[j]), p = X.length; if (!p) throw new PanelError('Nenhuma característica varia na amostra.');
    // coordenadas em que a distância comum é a de Mahalanobis: X · L, com L L' = Σ⁻¹
    const mu = X.map(c => c.reduce((s, v) => s + v, 0) / n), Sg = X.map((a, i) => X.map((b, j) => { let s = 0; for (let q = 0; q < n; q++) s += (a[q] - mu[i]) * (b[q] - mu[j]); return s / (n - 1); }));
    const L = Array.from({ length: p }, () => new Float64Array(p)); for (let i = 0; i < p; i++) for (let j = 0; j <= i; j++) { let s = Sg[i][j]; for (let q = 0; q < j; q++) s -= L[i][q] * L[j][q]; L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j]; }
    const W = Array.from({ length: p }, () => new Float64Array(n)); for (let r = 0; r < n; r++) for (let i = 0; i < p; i++) { let s = X[i][r] - mu[i]; for (let q = 0; q < i; q++) s -= L[i][q] * W[q][r]; W[i][r] = s / L[i][i]; }
    find = (a, b, m, skip) => nearestX(W, a, b, m, skip); S.kept = keep;
  }
  const need = att ? T : idx, pairs = new Array(n).fill(null);
  find(T, C, k, false, caliper).forEach((m, a) => { pairs[T[a]] = m; }); if (!att) find(C, T, k, false, caliper).forEach((m, a) => { pairs[C[a]] = m; });
  const used = need.filter(i => pairs[i] && pairs[i].length), lost = need.length - used.length; if (used.length < 3) throw new PanelError('Quase nenhuma linha encontrou par dentro da distância máxima. Aumente a distância.');
  const K = new Float64Array(n), K2 = new Float64Array(n); for (const i of used) { const w = 1 / pairs[i].length; for (const j of pairs[i]) { K[j] += w; K2[j] += w * w; } }
  // correção de viés: regressão de Y nas linhas usadas como par, com peso igual ao número de vezes
  const fits = [null, null]; if (adjust) for (const g of att ? [0] : [0, 1]) { const ix = idx.filter(i => d[i] === g && K[i] > 0), sw = ix.map(i => Math.sqrt(K[i])), cols = [Float64Array.from(sw), ...S.kept.map(j => Float64Array.from(ix, (i, a) => S.X[j][i] * sw[a]))], q = qrDecompose(cols.map(c => Float64Array.from(c))).kept, U = q.map(j => cols[j]), G = invert(U.map(a => U.map(b => dot(a, b)))), yy = Float64Array.from(ix, (i, a) => y[i] * sw[a]), r = U.map(c => dot(c, yy)), b = new Float64Array(cols.length); q.forEach((j, a) => { b[j] = G[a].reduce((s, v, c) => s + v * r[c], 0); }); fits[g] = i => b[0] + S.kept.reduce((s, j, c) => s + b[c + 1] * S.X[j][i], 0); }
  const eff = new Float64Array(n); let tau = 0;
  for (const i of used) { const g = 1 - d[i], f = fits[g]; let m = 0; for (const j of pairs[i]) m += y[j] + (f ? f(i) - f(j) : 0); m /= pairs[i].length; eff[i] = (d[i] ? 1 : -1) * (y[i] - m); tau += eff[i]; } tau /= used.length;
  const s2 = new Float64Array(n); for (const g of [T, C]) find(g, g, J, true, Infinity).forEach((m, a) => { const i = g[a], q = m.length; if (!q) return; let t = 0; for (const j of m) t += y[j]; s2[i] = q / (q + 1) * (y[i] - t / q) ** 2; });
  let V = 0; const on = new Uint8Array(n); used.forEach(i => { on[i] = 1; });
  for (let i = 0; i < n; i++) { if (on[i]) V += (eff[i] - tau) ** 2; V += (att ? (d[i] ? 0 : K[i] ** 2 - K2[i]) : K[i] ** 2 + 2 * K[i] * on[i] - K2[i]) * s2[i]; }
  return { r: zline(tau, Math.sqrt(V) / used.length), w: K.map((v, i) => v + on[i]), lost, matched: used.length, reused: K.reduce((a, b) => Math.max(a, b), 0), partners: K.filter(v => v > 0).length };
}

/* ───────── ponderação e duplamente robusto ───────── */
function weighting(S, method, att, e) {
  const { y, d, n } = S, { p } = e, Xs = e.use.map(j => (j < 0 ? new Float64Array(n).fill(1) : S.X[j])), q = Xs.length, w1 = new Float64Array(n), w0 = new Float64Array(n);
  for (let i = 0; i < n; i++) { if (att) { w1[i] = d[i]; w0[i] = (1 - d[i]) * p[i] / (1 - p[i]); } else { w1[i] = d[i] / p[i]; w0[i] = (1 - d[i]) / (1 - p[i]); } }
  const H = invert(Xs.map(a => Xs.map(b => { let s = 0; for (let i = 0; i < n; i++) s += p[i] * (1 - p[i]) * a[i] * b[i]; return s; }))), phi = new Float64Array(n); let tau;
  const push = (Hm, g, sc) => { const c = Hm.map(r => r.reduce((s, v, j) => s + v * g[j], 0)); for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < c.length; j++) t += c[j] * Xs[j][i]; phi[i] += t * sc(i); } };
  // derivada dos pesos em relação ao coeficiente do logit
  const d1 = i => (att ? 0 : -d[i] * (1 - p[i]) / p[i]), d0 = i => (1 - d[i]) * p[i] / (1 - p[i]);
  if (method === 'ipw') {
    let a1 = 0, a0 = 0, m1 = 0, m0 = 0; for (let i = 0; i < n; i++) { a1 += w1[i]; a0 += w0[i]; m1 += w1[i] * y[i]; m0 += w0[i] * y[i]; } m1 /= a1; m0 /= a0; tau = m1 - m0;
    for (let i = 0; i < n; i++) phi[i] = w1[i] * (y[i] - m1) / a1 - w0[i] * (y[i] - m0) / a0;
    push(H, Xs.map(c => { let s = 0; for (let i = 0; i < n; i++) s += c[i] * (d1(i) * (y[i] - m1) / a1 - d0(i) * (y[i] - m0) / a0); return s; }), i => d[i] - p[i]);
  } else {
    const reg = g => { const ix = []; for (let i = 0; i < n; i++) if (d[i] === g) ix.push(i); if (ix.length <= q) throw new PanelError('Há poucas linhas em um dos grupos para tantas características.'); const G = invert(Xs.map(a => Xs.map(b => { let s = 0; for (const i of ix) s += a[i] * b[i]; return s; }))), r = Xs.map(a => { let s = 0; for (const i of ix) s += a[i] * y[i]; return s; }), b = G.map(v => v.reduce((s, x, j) => s + x * r[j], 0)); return { G, m: Float64Array.from({ length: n }, (_, i) => { let s = 0; for (let j = 0; j < q; j++) s += b[j] * Xs[j][i]; return s; }) }; };
    const R0 = reg(0), R1 = att ? null : reg(1); let N1 = 0; for (const v of d) N1 += v; const N = att ? N1 : n, f = new Float64Array(n); tau = 0;
    for (let i = 0; i < n; i++) { f[i] = att ? (d[i] - w0[i]) * (y[i] - R0.m[i]) : w1[i] * (y[i] - R1.m[i]) + R1.m[i] - w0[i] * (y[i] - R0.m[i]) - R0.m[i]; tau += f[i] / N; }
    for (let i = 0; i < n; i++) phi[i] = (f[i] - (att ? d[i] : 1) * tau) / N;
    push(H, Xs.map(c => { let s = 0; for (let i = 0; i < n; i++) s += c[i] * ((att ? 0 : d1(i) * (y[i] - R1.m[i])) - d0(i) * (y[i] - R0.m[i])); return s / N; }), i => d[i] - p[i]);
    push(R0.G, Xs.map(c => { let s = 0; for (let i = 0; i < n; i++) s += c[i] * (att ? w0[i] - d[i] : w0[i] - 1); return s / N; }), i => (1 - d[i]) * (y[i] - R0.m[i]));
    if (!att) push(R1.G, Xs.map(c => { let s = 0; for (let i = 0; i < n; i++) s += c[i] * (1 - w1[i]); return s / N; }), i => d[i] * (y[i] - R1.m[i]));
  }
  let V = 0; for (const v of phi) V += v * v;
  return { r: zline(tau, Math.sqrt(V)), w: w1.map((v, i) => v + w0[i]) };
}

/* ───────── equilíbrio ───────── */
function balance(S, w) {
  const { d, n } = S, st = (c, g, u) => { let a = 0, b = 0, q = 0; for (let i = 0; i < n; i++) if (d[i] === g) { const k = u ? u[i] : 1; a += k; b += k * c[i]; } b /= a; for (let i = 0; i < n; i++) if (d[i] === g) q += (u ? u[i] : 1) * (c[i] - b) ** 2; return [b, q / a, a]; };
  return S.X.map((c, j) => { const t = st(c, 1), z = st(c, 0), T = st(c, 1, w), C = st(c, 0, w), sd = Math.sqrt((t[1] + z[1]) / 2) || NaN; return { name: S.names[j], treated: t[0], control: z[0], before: (t[0] - z[0]) / sd, after: (T[0] - C[0]) / sd, ratio_before: z[1] > 0 ? t[1] / z[1] : null, ratio_after: C[1] > 1e-300 ? T[1] / C[1] : null }; });
}
function estimateMatch(dados, params = {}) {
  const method = params.method || 'nn'; if (!['nn', 'ps', 'ipw', 'aipw'].includes(method)) throw new PanelError('Método desconhecido.');
  const S = setup(dados, params), att = params.effect !== 'ate', k = Number(params.k ?? 1), warnings = [];
  if (S.y.every(v => v === S.y[0])) throw new PanelError(`"${params.y}" tem o mesmo valor em todas as linhas.`);
  if (!Number.isInteger(k) || k < 1 || k > 20) throw new PanelError('O número de vizinhos vai de 1 a 20.');
  if (method === 'nn' && S.n > 20000) throw new PanelError(`O pareamento por características aceita até 20.000 linhas (há ${S.n}). Use o escore de propensão ou a ponderação.`);
  let e = null; try { e = score(S); } catch (x) { if (!(x instanceof PanelError)) throw x; if (method !== 'nn') throw new PanelError(/Separação/.test(x.message) ? 'As características separam perfeitamente tratados e não tratados: não há com quem comparar. Retire alguma característica.' : x.message); }
  // corte do escore nas pontas: tira quem não tem par comparável
  const trim = params.trim === undefined || params.trim === null || params.trim === '' ? 0 : Number(String(params.trim).replace(',', '.')); if (!(trim >= 0 && trim < 0.5)) throw new PanelError('O corte do escore vai de 0 a 0,49.');
  let dropped = 0; if (trim > 0 && e) { const on = e.p.map(v => v >= trim && v <= 1 - trim), c = v => v.filter((_, i) => on[i]); dropped = on.reduce((a, v) => a + !v, 0); if (dropped) { S.y = c(S.y); S.d = c(S.d); S.X = S.X.map(c); S.rows = c(S.rows); S.n = S.y.length; if (S.n < 10 || !S.d.includes(1) || !S.d.includes(0)) throw new PanelError('O corte do escore não deixou linhas suficientes. Diminua o corte.'); e = score(S); } }
  const cal = params.caliper === undefined || params.caliper === null || String(params.caliper).trim() === '' ? Infinity : Number(String(params.caliper).replace(',', '.')); if (!(cal > 0)) throw new PanelError('A distância máxima deve ser maior que zero.');
  const adjust = method === 'nn' && params.adjust !== false, R = method === 'nn' || method === 'ps' ? matching(S, method, att, k, cal, adjust, e && e.p) : weighting(S, method, att, e);
  let n1 = 0, a = 0, b = 0; for (let i = 0; i < S.n; i++) { if (S.d[i]) { n1++; a += S.y[i]; } else b += S.y[i]; }
  const bal = balance(S, R.w), bad = bal.filter(v => Math.abs(v.after) > 0.1 || (Number.isNaN(v.after) && Math.abs(v.treated - v.control) > 1e-12)), ess = g => { let s = 0, q = 0; R.w.forEach((v, i) => { if (S.d[i] === g) { s += v; q += v * v; } }); return q ? s * s / q : 0; };
  if (bad.length) warnings.push(`Ainda há diferença entre os grupos em: ${bad.slice(0, 6).map(v => v.name).join(', ')}.`);
  if (R.lost) warnings.push(`${R.lost} linha(s) ficaram sem par dentro da distância máxima e saíram. O efeito vale só para as demais.`);
  if (dropped) warnings.push(`${dropped} linha(s) saíram pelo corte do escore. O efeito vale só para as demais.`);
  if (e && (method === 'ipw' || method === 'aipw')) { let far = 0; e.p.forEach((v, i) => { if ((att ? !S.d[i] && v > 0.95 : S.d[i] ? v < 0.05 : v > 0.95)) far++; }); if (far) warnings.push(`${far} linha(s) têm escore muito perto de 0 ou 1 e recebem peso alto. Considere um corte de 0,05.`); }
  const hist = e && [1, 0].map(g => { const h = new Array(20).fill(0); let t = 0; e.p.forEach((v, i) => { if (S.d[i] === g) { h[Math.min(19, Math.floor(v * 20))]++; t++; } }); return h.map(v => v / t); });
  return { method, effect: att ? 'att' : 'ate', y: params.y, d: params.d, treated: S.yes, control: S.no, covs: S.list, k, adjust, caliper: Number.isFinite(cal) ? cal : null, trim, n: S.n, n_treated: n1, n_control: S.n - n1, missing: S.missing, dropped, ...R.r, raw: a / n1 - b / (S.n - n1), lost: R.lost || 0, matched: R.matched || null, partners: R.partners || null, reused: R.reused || null, ess: [ess(1), ess(0)], balance: bal, overlap: hist && { treated: hist[0], control: hist[1] }, score: e && { auc: e.auc, coefs: e.coefs.map(c => ({ name: c.name, coef: c.coef, se: c.se, p: c.p })) }, warnings };
}
module.exports = { estimateMatch };
