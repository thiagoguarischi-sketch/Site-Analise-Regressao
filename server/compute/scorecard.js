'use strict';
/**
 * Scorecard de crédito (Siddiqi, 2006):
 *  1. Faixas por variável, definidas só na amostra de estimação.
 *  2. WoE = ln(% dos bons / % dos maus); IV = Σ (% bons − % maus)·WoE.
 *  3. Regressão logística da inadimplência sobre os WoE.
 *  4. Pontos: fator = PDO/ln 2; deslocamento = pontuação-base − fator·ln(chance-base).
 * Pontuação maior = risco menor. Dados faltantes formam faixa própria.
 * Cálculo puro: não lê nem grava dados no banco.
 */
const { computeLogistic, computeAUC } = require('./logistic');
const { evaluate, makeSplit, timeOf, byPeriod, isMiss, LIMITS } = require('./credit');
const { PanelError } = require('./panel');

const fail = msg => { throw new PanelError(msg); };
const PREBINS = 20, MIN_SHARE = 0.05;

const rate = b => b.bad / (b.good + b.bad);
const merge = (a, b) => ({ good: a.good + b.good, bad: a.bad + b.bad, hi: b.hi, levels: a.levels && a.levels.concat(b.levels) });
// Qui-quadrado 2×2 entre faixas vizinhas: quanto menor, mais parecidas
function chi2x2(a, b) {
  const n1 = a.good + a.bad, n2 = b.good + b.bad, p = (a.bad + b.bad) / (n1 + n2);
  return p <= 0 || p >= 1 ? 0 : (rate(a) - rate(b)) ** 2 / (p * (1 - p) * (1 / n1 + 1 / n2));
}
function ivOf(bins, G, B) { return bins.reduce((s, b) => s + woeOf(b, G, B).iv, 0); }
// Faixa sem bons ou sem maus: soma 0,5 às duas contagens para o WoE ser finito
function woeOf(b, G, B) {
  const k = b.good === 0 || b.bad === 0 ? 0.5 : 0;
  const pg = (b.good + k) / G, pb = (b.bad + k) / B, woe = Math.log(pg / pb);
  return { woe, iv: (pg - pb) * woe, adjusted: k > 0 };
}
function pav(bins, dir) { // agrupa vizinhas até a taxa ser monotônica (dir = +1 crescente, −1 decrescente)
  const out = [];
  for (const b of bins) { out.push(b); while (out.length > 1 && dir * (rate(out[out.length - 1]) - rate(out[out.length - 2])) <= 0) { const y = out.pop(), x = out.pop(); out.push(merge(x, y)); } }
  return out;
}
function coarse(bins, nTrain, G, B, { maxBins, monotonic, ordered }) {
  bins = bins.slice();
  for (;;) { // faixas pequenas ou sem bons/maus vão para a vizinha mais parecida
    if (bins.length < 2) break;
    const i = bins.findIndex(b => b.good + b.bad < MIN_SHARE * nTrain || b.good === 0 || b.bad === 0);
    if (i < 0) break;
    const left = i > 0 ? Math.abs(rate(bins[i]) - rate(bins[i - 1])) : Infinity, right = i < bins.length - 1 ? Math.abs(rate(bins[i]) - rate(bins[i + 1])) : Infinity;
    const j = left <= right ? i - 1 : i;
    bins.splice(j, 2, merge(bins[j], bins[j + 1]));
  }
  if (monotonic && ordered) { const up = pav(bins, 1), dn = pav(bins, -1); bins = ivOf(up, G, B) >= ivOf(dn, G, B) ? up : dn; }
  while (bins.length > maxBins) {
    let best = 0, v = Infinity;
    for (let i = 0; i < bins.length - 1; i++) { const c = chi2x2(bins[i], bins[i + 1]); if (c < v) { v = c; best = i; } }
    bins.splice(best, 2, merge(bins[best], bins[best + 1]));
  }
  return bins;
}
function countNum(pairs, cuts) {
  const bins = [...cuts, null].map(hi => ({ good: 0, bad: 0, hi }));
  for (const [v, y] of pairs) { let i = 0; while (i < cuts.length && v > cuts[i]) i++; if (y) bins[i].bad++; else bins[i].good++; }
  return bins;
}
function assign(v, value) { // índice da faixa, ou −1 se a faixa não existe na estimação
  if (isMiss(value)) return v.bins.findIndex(b => b.missing);
  if (v.type === 'cat') { const s = String(value), i = v.bins.findIndex(b => b.levels && b.levels.includes(s)); return i; }
  return v.bins.findIndex(b => !b.missing && (b.hi === null || value <= b.hi));
}

/**
 * dados:  { columns: [{ name, type, values }] }
 * params: { target, event, vars, testFrac, seed, maxBins, monotonic, minIV, baseScore, baseOdds, pdo,
 *           cuts: [{ name, cuts: [números] }], ratingCuts: [pontuações] }
 */
function fitScorecard(dados, params = {}) {
  const columns = dados && dados.columns;
  if (!Array.isArray(columns) || !columns.length) fail('Nenhum dado recebido.');
  const col = nm => columns.find(c => c && c.name === nm && Array.isArray(c.values)) || fail(`Coluna "${nm}" não encontrada.`);
  const num = (k, def, lo, hi, label) => { const v = params[k] === undefined ? def : Number(params[k]); if (!(v >= lo && v <= hi)) fail(`${label} deve ficar entre ${lo.toLocaleString('pt-BR')} e ${hi.toLocaleString('pt-BR')}.`); return v; };
  const maxBins = Math.round(num('maxBins', 5, 2, 10, 'O máximo de faixas')), minIV = num('minIV', 0.02, 0, 1, 'O IV mínimo');
  const baseScore = num('baseScore', 600, 0, 10000, 'A pontuação-base'), baseOdds = num('baseOdds', 50, 0.01, 100000, 'A chance-base'), pdo = num('pdo', 20, 1, 1000, 'O PDO');
  const tf = num('testFrac', 0.3, 0, 0.5, 'A amostra de teste'), seed = Number.isInteger(params.seed) ? params.seed : 42;
  const monotonic = params.monotonic !== false;

  const target = col(params.target), N = target.values.length;
  if (N > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  const names = Array.isArray(params.vars) ? [...new Set(params.vars)] : [];
  if (!names.length) fail('Escolha ao menos uma variável explicativa.');
  if (names.length > LIMITS.MAX_VARS) fail(`Máximo de ${LIMITS.MAX_VARS} variáveis.`);
  if (names.includes(params.target)) fail('A inadimplência não pode ser também variável explicativa.');
  const cols = names.map(col);
  if (cols.some(c => c.values.length !== N)) fail('As colunas têm tamanhos diferentes.');
  const levels = [...new Set(target.values.filter(v => !isMiss(v)).map(String))], event = String(params.event === undefined ? '1' : params.event);
  if (levels.length !== 2) fail(`"${params.target}" precisa ter exatamente 2 valores.`);
  if (!levels.includes(event)) fail('Escolha qual valor indica inadimplência.');

  const tm = timeOf(dados, params, N), rows = []; target.values.forEach((v, i) => { if (!isMiss(v) && (!tm || !isMiss(tm.t[i]))) rows.push(i); });
  const Y = rows.map(i => (String(target.values[i]) === event ? 1 : 0)), isTest = makeSplit(Y, rows, tm, tf, seed);
  const tr = [], te = []; isTest.forEach((t, i) => (t ? te : tr).push(i));
  const B = tr.reduce((s, i) => s + Y[i], 0), G = tr.length - B, teBad = te.reduce((s, i) => s + Y[i], 0);
  if (B < 20 || G < 20) fail(`O scorecard exige ao menos 20 inadimplentes e 20 adimplentes na estimação (há ${B} e ${G}).`);
  if (te.length && (teBad < 5 || te.length - teBad < 5)) fail('A amostra de teste ficou com menos de 5 casos de uma das classes.');

  /* ── faixas ── */
  const manual = new Map((Array.isArray(params.cuts) ? params.cuts : []).filter(c => c && Array.isArray(c.cuts)).map(c => [c.name, c.cuts]));
  const warnings = [], vars = [];
  for (const c of cols) {
    const pairs = [], miss = { good: 0, bad: 0, missing: true };
    for (const i of tr) { const v = c.values[rows[i]]; if (isMiss(v)) { if (Y[i]) miss.bad++; else miss.good++; } else pairs.push([v, Y[i]]); }
    let bins = [], isManual = false;
    if (c.type === 'cat') {
      const m = new Map();
      for (const [v, y] of pairs) { const k = String(v); if (!m.has(k)) m.set(k, { good: 0, bad: 0, levels: [k] }); m.get(k)[y ? 'bad' : 'good']++; }
      if (m.size > LIMITS.MAX_LEVELS) fail(`"${c.name}" tem ${m.size} categorias (máximo ${LIMITS.MAX_LEVELS}).`);
      bins = coarse([...m.values()].sort((a, b) => rate(a) - rate(b) || (a.levels[0] < b.levels[0] ? -1 : 1)), tr.length, G, B, { maxBins, monotonic, ordered: false });
    } else if (pairs.length) {
      if (pairs.some(([v]) => typeof v !== 'number')) fail(`"${c.name}" tem valores não numéricos.`);
      if (manual.has(c.name)) {
        const cuts = [...new Set(manual.get(c.name).map(Number))].sort((a, b) => a - b);
        if (cuts.some(v => !Number.isFinite(v)) || cuts.length > 9) fail(`Cortes inválidos em "${c.name}" (até 9 números).`);
        bins = countNum(pairs, cuts); isManual = true;
        if (bins.some(b => b.good + b.bad === 0)) fail(`Um corte de "${c.name}" cria faixa vazia. Ajuste os cortes.`);
      } else {
        const v = pairs.map(q => q[0]).sort((a, b) => a - b), uniq = [...new Set(v)];
        const cuts = uniq.length <= PREBINS ? uniq.slice(0, -1) : [...new Set(Array.from({ length: PREBINS - 1 }, (_, q) => v[Math.ceil(((q + 1) * v.length) / PREBINS) - 1]))].filter(x => x < v[v.length - 1]);
        bins = coarse(countNum(pairs, cuts), tr.length, G, B, { maxBins, monotonic, ordered: true });
      }
    }
    // Separação quase perfeita some no agrupamento (faixas puras são fundidas): sinaliza vazamento
    let leak = false;
    if (bins.length === 1 && pairs.length > 1) {
      const r = new Map(); if (c.type === 'cat') for (const [v, y] of pairs) { const q = r.get(String(v)) || [0, 0]; q[0] += y; q[1]++; r.set(String(v), q); }
      const a = computeAUC(pairs.map(q => q[1]), pairs.map(([v]) => (c.type === 'cat' ? r.get(String(v))[0] / r.get(String(v))[1] : v)));
      leak = Math.max(a, 1 - a) > 0.95;
    }
    if (miss.good + miss.bad) bins.push(miss);
    const v = { name: c.name, type: c.type === 'cat' ? 'cat' : 'num', leak, manual: isManual, bins };
    let lo = null;
    v.bins = bins.map(b => {
      const w = woeOf(b, G, B), o = { n: b.good + b.bad, good: b.good, bad: b.bad, rate: rate(b), woe: w.woe, iv: w.iv, adjusted: w.adjusted };
      if (b.missing) return { ...o, missing: true };
      if (v.type === 'cat') return { ...o, levels: b.levels };
      const q = { ...o, lo, hi: b.hi }; lo = b.hi; return q;
    });
    v.iv = v.bins.reduce((s, b) => s + b.iv, 0);
    v.cuts = v.type === 'num' ? v.bins.filter(b => !b.missing && b.hi !== null).map(b => b.hi) : null;
    if (v.type === 'num') { const s = pairs.map(q => q[0]).sort((a, b) => a - b); v.median = s.length ? s[s.length >> 1] : null; }
    vars.push(v);
  }
  const used = vars.filter(v => v.bins.length > 1 && v.iv >= minIV);
  vars.forEach(v => { v.used = used.includes(v); });
  const leaks = vars.filter(v => v.leak).map(v => v.name).join(', ');
  if (leaks) warnings.push(`Excluída por separar quase perfeitamente os inadimplentes: ${leaks}. Sinal de vazamento de informação posterior.`);
  if (!used.length) fail(leaks ? `${leaks} separa quase perfeitamente os inadimplentes e foi excluída. Sinal de vazamento de informação posterior.` : `Nenhuma variável atingiu o IV mínimo de ${String(minIV).replace('.', ',')}.`);

  /* ── logística sobre WoE ── */
  const binIdx = used.map(v => { const vals = cols[names.indexOf(v.name)].values; return rows.map(r => assign(v, vals[r])); });
  const X = used.map((v, j) => binIdx[j].map(b => (b < 0 ? 0 : v.bins[b].woe)));
  const m = computeLogistic(X.map(x => tr.map(i => x[i])), tr.map(i => Y[i]));
  if (m.collinear) fail('Há variáveis redundantes depois do agrupamento. Remova uma delas.');
  if (!m.converged) fail('O modelo não convergiu. Reduza variáveis ou faixas.');

  /* ── pontos (arredondados) ── */
  const factor = pdo / Math.LN2, offset = baseScore - factor * Math.log(baseOdds), k = used.length;
  used.forEach((v, j) => {
    const pts = w => Math.round(-(m.beta[j + 1] * w + m.beta[0] / k) * factor + offset / k);
    Object.assign(v, { beta: m.beta[j + 1], se: m.seBeta[j + 1], p: m.pZ[j + 1], vif: m.vif[j], neutral: pts(0) });
    v.bins.forEach(b => { b.points = pts(b.woe); });
  });
  const score = rows.map((_, i) => used.reduce((s, v, j) => s + (binIdx[j][i] < 0 ? v.neutral : v.bins[binIdx[j][i]].points), 0));
  const pdOf = s => 1 / (1 + Math.exp((s - offset) / factor)), pd = score.map(pdOf);
  const pick = (a, idx) => idx.map(i => a[i]);
  const train = evaluate(pick(Y, tr), pick(pd, tr), false), test = te.length ? evaluate(pick(Y, te), pick(pd, te), true) : null;

  /* ── rating: A = menor risco ── */
  let rc = Array.isArray(params.ratingCuts) && params.ratingCuts.length ? params.ratingCuts.map(Number) : null;
  const manualRating = !!rc;
  if (rc) { if (rc.length > 9 || rc.some(v => !Number.isFinite(v))) fail('Cortes de rating inválidos (até 9 números).'); } else { const s = pick(score, tr).sort((a, b) => a - b); rc = [0.8, 0.6, 0.4, 0.2].map(q => s[Math.floor(q * s.length)]); }
  rc = [...new Set(rc)].sort((a, b) => b - a);
  if (!manualRating) { const lo = Math.min(...pick(score, tr)); rc = rc.filter(c => c > lo); }
  const grade = s => { const i = rc.findIndex(c => s >= c); return i < 0 ? rc.length : i; };
  const g = score.map(grade), tally = idx => Array.from({ length: rc.length + 1 }, (_, q) => { const e = idx.filter(i => g[i] === q); const bad = e.reduce((s, i) => s + Y[i], 0); return { n: e.length, share: e.length / idx.length, bad, rate: e.length ? bad / e.length : null, pdMean: e.length ? e.reduce((s, i) => s + pd[i], 0) / e.length : null }; });
  const tTr = tally(tr), tTe = te.length ? tally(te) : null;
  const ratings = tTr.map((t, q) => ({ grade: 'ABCDEFGHIJ'[q], min: q < rc.length ? rc[q] : null, max: q ? rc[q - 1] : null, train: t, test: tTe && tTe[q] }));
  const psi = tTe ? tTr.reduce((s, t, q) => { const a = Math.max(t.share, 1e-4), b = Math.max(tTe[q].share, 1e-4); return s + (b - a) * Math.log(b / a); }, 0) : null;

  /* ── avisos ── */
  const list = f => used.filter(f).map(v => v.name).join(', '), say = (l, t) => { if (l) warnings.push(t(l)); };
  say(list(v => v.beta > 0), l => `Sinal invertido no modelo: ${l}. A pontuação contraria o risco da faixa. Remova a variável ou reveja correlações.`);
  say(list(v => v.iv > 0.5), l => `IV acima de 0,5: ${l}. Pode ser variável forte ou vazamento de informação posterior.`);
  say(list(v => v.bins.some(b => b.adjusted)), l => `Faixa sem bons ou sem maus em: ${l}. O WoE usa ajuste de 0,5 caso.`);
  say(list(v => v.manual && v.bins.some(b => b.n < MIN_SHARE * tr.length)), l => `Faixa manual com menos de 5% da amostra em: ${l}.`);
  if (m.separation) warnings.push('Separação perfeita: foi usada a estimação penalizada de Firth. Verifique vazamento.');
  const unseen = binIdx.reduce((s, b) => s + b.filter(q => q < 0).length, 0);
  if (unseen) warnings.push(`${unseen} valor(es) do teste não existiam na estimação e receberam pontos neutros.`);
  const rr = ratings.map(q => (q.test || q.train).rate).filter(v => v !== null);
  if (rr.some((v, i) => i && v < rr[i - 1])) warnings.push(`A inadimplência observada não cresce em todos os ratings${test ? ' no teste' : ''}. Considere juntar notas vizinhas.`);
  if (!te.length) warnings.push('Sem amostra de teste: as métricas são otimistas.');

  return {
    params: { target: params.target, event, vars: names, testFrac: tf, seed, maxBins, monotonic, minIV, baseScore, baseOdds, pdo,
      cuts: vars.filter(v => v.manual).map(v => ({ name: v.name, cuts: v.cuts })), ratingCuts: manualRating ? rc : [] },
    factor, offset, intercept: m.beta[0], method: m.method, vars, ratings, ratingCuts: rc, psi, warnings,
    scoreMin: used.reduce((s, v) => s + Math.min(...v.bins.map(b => b.points)), 0), scoreMax: used.reduce((s, v) => s + Math.max(...v.bins.map(b => b.points)), 0),
    split: tm ? 'periodo' : tf > 0 ? 'sorteio' : 'nenhuma', periods: byPeriod(dados, rows, Y, pd, isTest), n: rows.length, train, test, hist: histogram(pick(score, te.length ? te : tr), pick(Y, te.length ? te : tr)),
    rows, y: Y, isTest: isTest.map(Number), score, grade: g.map(q => 'ABCDEFGHIJ'[q]), pd,
  };
}

// Distribuição da pontuação de bons e maus (proporção dentro de cada grupo)
function histogram(S, Y) {
  let lo = Infinity, hi = -Infinity; for (const s of S) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
  const w = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000].find(x => (hi - lo) / x <= 14) || (hi - lo) / 14 || 1, a = Math.floor(lo / w) * w;
  const n = Math.floor((hi - a) / w) + 1, out = Array.from({ length: n }, (_, i) => ({ from: a + i * w, to: a + (i + 1) * w, good: 0, bad: 0 }));
  const nb = Y.reduce((x, y) => x + y, 0), ng = Y.length - nb;
  S.forEach((s, i) => { const b = out[Math.min(n - 1, Math.floor((s - a) / w))]; if (Y[i]) b.bad += 1 / nb; else b.good += 1 / ng; });
  return out;
}

module.exports = { fitScorecard };
