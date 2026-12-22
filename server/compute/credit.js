'use strict';
/**
 * Risco de crédito: probabilidade de inadimplência (PD) por regressão logística e validação.
 *  - Categóricas viram dummies (referência = nível mais frequente).
 *  - Amostra de teste separada antes da estimação, estratificada pela inadimplência.
 *  - AUC com erro-padrão de DeLong (1988), Gini = 2·AUC − 1, KS, Brier, Hosmer-Lemeshow e
 *    tabela por faixa de risco.
 * Cálculo puro: não lê nem grava dados no banco.
 */
const { computeLogistic, computeAUC } = require('./logistic');
const { PanelError, _internals: { chi2Pvalue } } = require('./panel');

const LIMITS = { MAX_N: 50000, MAX_VARS: 40, MAX_PARAMS: 60, MAX_LEVELS: 30 };
const fail = msg => { throw new PanelError(msg); };

const isMiss = v => v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v));

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Variância da AUC (DeLong), com postos médios para empates
function aucDeLong(Y, S) {
  const pos = [], neg = [];
  Y.forEach((y, i) => (y ? pos : neg).push(S[i]));
  const m = pos.length, n = neg.length;
  const auc = computeAUC(Y, S);
  if (m < 2 || n < 2) return { auc, se: null, lo: null, hi: null };
  const sp = [...pos].sort((a, b) => a - b), sn = [...neg].sort((a, b) => a - b);
  const frac = (arr, v) => { // (#menores + 0,5·#iguais) / total
    let lo = 0, hi = arr.length; while (lo < hi) { const c = (lo + hi) >> 1; if (arr[c] < v) lo = c + 1; else hi = c; }
    const a = lo; hi = arr.length; while (lo < hi) { const c = (lo + hi) >> 1; if (arr[c] <= v) lo = c + 1; else hi = c; }
    return (a + 0.5 * (lo - a)) / arr.length;
  };
  const v10 = pos.map(v => frac(sn, v)), v01 = neg.map(v => 1 - frac(sp, v));
  const vr = a => a.reduce((s, v) => s + (v - auc) ** 2, 0) / (a.length - 1);
  const se = Math.sqrt(vr(v10) / m + vr(v01) / n);
  return { auc, se, lo: Math.max(0, auc - 1.959964 * se), hi: Math.min(1, auc + 1.959964 * se) };
}

// Curvas ROC e KS, percorrendo a PD da maior para a menor
function curves(Y, P) {
  const nPos = Y.reduce((a, b) => a + b, 0), nNeg = Y.length - nPos;
  const ord = P.map((_, i) => i).sort((a, b) => P[b] - P[a]);
  const pts = [{ pd: 1, bad: 0, good: 0 }];
  let tp = 0, fp = 0, ks = 0, ksPd = null;
  for (let i = 0; i < ord.length;) {
    const v = P[ord[i]];
    while (i < ord.length && P[ord[i]] === v) { if (Y[ord[i]]) tp++; else fp++; i++; }
    const q = { pd: v, bad: tp / nPos, good: fp / nNeg };
    pts.push(q);
    if (q.bad - q.good > ks) { ks = q.bad - q.good; ksPd = v; }
  }
  const stepN = Math.max(1, Math.ceil(pts.length / 200));
  return { ks, ksPd, points: pts.filter((q, i) => i % stepN === 0 || i === pts.length - 1 || q.pd === ksPd) };
}

// Faixas de tamanho igual pela PD (1 = maior risco). Empates na PD ficam na mesma faixa.
function bands(Y, P, g) {
  const n = Y.length, ord = P.map((_, i) => i).sort((a, b) => P[b] - P[a]);
  const total = Y.reduce((a, b) => a + b, 0), out = [];
  let i = 0, cum = 0;
  for (let b = 0; b < g && i < n; b++) {
    let end = Math.max(i + 1, Math.round(((b + 1) * n) / g));
    while (end < n && P[ord[end]] === P[ord[end - 1]]) end++;
    const idx = ord.slice(i, end); i = end;
    const ev = idx.reduce((s, q) => s + Y[q], 0), exp = idx.reduce((s, q) => s + P[q], 0);
    cum += ev;
    out.push({ band: out.length + 1, n: idx.length, events: ev, expected: exp, pdMean: exp / idx.length, rate: ev / idx.length,
      pdMax: P[idx[0]], pdMin: P[idx[idx.length - 1]], capture: cum / total, lift: (ev / idx.length) / (total / n) });
  }
  return out;
}

function hosmerLemeshow(bs, external) {
  // Amostra de estimação: g − 2 graus de liberdade; amostra externa: g.
  const df = bs.length - (external ? 0 : 2);
  if (df < 1) return null;
  let stat = 0;
  for (const b of bs) stat += (b.events - b.expected) ** 2 / Math.max(1e-12, b.expected * (1 - b.pdMean));
  return { stat, df, p: chi2Pvalue(stat, df), minExpected: Math.min(...bs.map(b => b.expected)) };
}

function evaluate(Y, P, external) {
  const n = Y.length, events = Y.reduce((a, b) => a + b, 0);
  const a = aucDeLong(Y, P), c = curves(Y, P);
  const g = Math.max(3, Math.min(10, Math.floor(n / 20) || 3));
  const bs = bands(Y, P, g);
  let brier = 0, ll = 0;
  for (let i = 0; i < n; i++) {
    brier += (P[i] - Y[i]) ** 2;
    const q = Math.min(1 - 1e-15, Math.max(1e-15, P[i])); ll -= Y[i] ? Math.log(q) : Math.log(1 - q);
  }
  const rate = events / n;
  return { n, events, rate, pdMean: P.reduce((s, v) => s + v, 0) / n,
    auc: a.auc, aucSe: a.se, aucLo: a.lo, aucHi: a.hi, gini: 2 * a.auc - 1, ks: c.ks, ksPd: c.ksPd,
    brier: brier / n, brierRef: rate * (1 - rate), logloss: ll / n, hl: hosmerLemeshow(bs, external), bands: bs, curve: c.points };
}

// Sorteio estratificado: mantém a taxa de inadimplência nas duas amostras. Mesma semente, mesma divisão.
function stratifiedSplit(Y, frac, seed) {
  const r = rng(seed), isTest = new Array(Y.length).fill(false);
  if (frac > 0) for (const cls of [0, 1]) {
    const idx = []; Y.forEach((y, i) => { if (y === cls) idx.push(i); });
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    idx.slice(0, Math.round(idx.length * frac)).forEach(i => { isTest[i] = true; });
  }
  return isTest;
}

// Separação da amostra. Com dados.time (AAAAMMDD por linha) e params.cut, a validação é por período:
// estimação antes do corte, teste do corte em diante. Sem isso, sorteio estratificado.
function timeOf(dados, params, N) {
  if (params.cut === undefined || params.cut === null) return null;
  const t = dados.time, cut = Number(params.cut);
  if (!Array.isArray(t) || t.length !== N) fail('A coluna de data não foi recebida.');
  if (!Number.isFinite(cut)) fail('Escolha o início do período de teste.');
  if (t.some(v => !isMiss(v) && typeof v !== 'number')) fail('A coluna de data tem valores inválidos.');
  return { t, cut };
}
function makeSplit(Y, rows, tm, frac, seed) {
  if (!tm) return stratifiedSplit(Y, frac, seed);
  const isTest = rows.map(i => tm.t[i] >= tm.cut), n = isTest.filter(Boolean).length;
  if (!n || n === rows.length) fail('O corte deixou uma das amostras vazia. Escolha outro período.');
  return isTest;
}
// Desempenho por safra: rótulos em dados.period (ex.: ano da concessão)
function byPeriod(dados, rows, Y, P, isTest) {
  if (!Array.isArray(dados.period) || dados.period.length === 0) return null;
  const g = new Map();
  rows.forEach((r, i) => { const k = dados.period[r]; if (isMiss(k)) return; if (!g.has(String(k))) g.set(String(k), []); g.get(String(k)).push(i); });
  if (g.size > 120) return null;
  return [...g.keys()].sort().map(k => {
    const idx = g.get(k), y = idx.map(i => Y[i]), p = idx.map(i => P[i]), bad = y.reduce((a, b) => a + b, 0), nt = idx.filter(i => isTest[i]).length;
    return { period: k, n: idx.length, events: bad, rate: bad / idx.length, pdMean: p.reduce((a, b) => a + b, 0) / idx.length, auc: bad >= 5 && idx.length - bad >= 5 ? computeAUC(y, p) : null, sample: nt === 0 ? 'estimação' : nt === idx.length ? 'teste' : 'mista' };
  });
}

/**
 * dados:  { columns: [{ name, type: 'num'|'cat', values: [] }], time?, period? }
 * params: { target, event, vars: [nomes], testFrac: 0..0.5, seed, cut? }
 */
function fitPD(dados, params = {}) {
  const columns = dados && dados.columns;
  if (!Array.isArray(columns) || !columns.length) fail('Nenhum dado recebido.');
  const col = nm => columns.find(c => c && c.name === nm && Array.isArray(c.values)) || fail(`Coluna "${nm}" não encontrada.`);
  const target = col(params.target);
  const N = target.values.length;
  if (N > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  const vars = Array.isArray(params.vars) ? [...new Set(params.vars)] : [];
  if (!vars.length) fail('Escolha ao menos uma variável explicativa.');
  if (vars.length > LIMITS.MAX_VARS) fail(`Máximo de ${LIMITS.MAX_VARS} variáveis.`);
  if (vars.includes(params.target)) fail('A inadimplência não pode ser também variável explicativa.');
  const cols = vars.map(col);
  if (cols.some(c => c.values.length !== N)) fail('As colunas têm tamanhos diferentes.');
  const tf = params.testFrac === undefined ? 0.3 : Number(params.testFrac);
  if (!(tf >= 0 && tf <= 0.5)) fail('A amostra de teste deve ficar entre 0% e 50%.');
  const seed = Number.isInteger(params.seed) ? params.seed : 42;

  const levels = [...new Set(target.values.filter(v => !isMiss(v)).map(String))];
  if (levels.length !== 2) fail(`"${params.target}" precisa ter exatamente 2 valores (tem ${levels.length}).`);
  const event = String(params.event === undefined ? '1' : params.event);
  if (!levels.includes(event)) fail('Escolha qual valor indica inadimplência.');

  for (const c of cols) if (c.type !== 'cat' && c.values.some(v => !isMiss(v) && typeof v !== 'number')) fail(`"${c.name}" tem valores não numéricos.`);
  const tm = timeOf(dados, params, N), rows = [];
  for (let i = 0; i < N; i++) if ((!tm || !isMiss(tm.t[i])) && !isMiss(target.values[i]) && cols.every(c => !isMiss(c.values[i]))) rows.push(i);
  const Yall = rows.map(i => (String(target.values[i]) === event ? 1 : 0));
  const ev = Yall.reduce((a, b) => a + b, 0), nonEv = rows.length - ev;
  if (ev < 10 || nonEv < 10) fail(`São necessários ao menos 10 inadimplentes e 10 adimplentes com dados completos (há ${ev} e ${nonEv}).`);

  // separação treino/teste estratificada
  const isTest = makeSplit(Yall, rows, tm, tf, seed);
  const tr = [], te = []; isTest.forEach((t, i) => (t ? te : tr).push(i));
  const evTr = tr.reduce((s, i) => s + Yall[i], 0), evTe = ev - evTr;
  if (te.length && (evTe < 5 || te.length - evTe < 5)) fail('A amostra de teste ficou com menos de 5 casos de uma das classes. Aumente a base ou mude a amostra de teste.');

  // matriz de regressores
  const terms = [], X = [], spec = [];
  for (const c of cols) {
    if (c.type === 'cat') {
      const cnt = new Map(); tr.forEach(i => { const v = String(c.values[rows[i]]); cnt.set(v, (cnt.get(v) || 0) + 1); });
      const all = new Set(rows.map(i => String(c.values[i])));
      if (all.size > LIMITS.MAX_LEVELS) fail(`"${c.name}" tem ${all.size} categorias (máximo ${LIMITS.MAX_LEVELS}). Parece um identificador.`);
      const novel = [...all].filter(v => !cnt.has(v));
      if (novel.length) fail(`A categoria "${novel[0]}" de "${c.name}" é rara demais e só apareceu no teste. Agrupe-a com outra.`);
      const lv = [...cnt.keys()].sort((a, b) => cnt.get(b) - cnt.get(a) || (a < b ? -1 : 1));
      if (lv.length < 2) fail(`"${c.name}" é constante. Remova-a.`);
      spec.push({ name: c.name, type: 'cat', ref: lv[0], levels: lv });
      lv.slice(1).forEach(v => { terms.push({ label: `${c.name} = ${v}`, var: c.name, level: v }); X.push(rows.map(i => (String(c.values[i]) === v ? 1 : 0))); });
    } else {
      const v = rows.map(i => c.values[i]), a = tr.map(i => v[i]);
      let lo = Infinity, hi = -Infinity, s = 0; a.forEach(z => { lo = Math.min(lo, z); hi = Math.max(hi, z); s += z; });
      if (lo === hi) fail(`"${c.name}" é constante. Remova-a.`);
      const mean = s / a.length, sd = Math.sqrt(a.reduce((q, z) => q + (z - mean) ** 2, 0) / (a.length - 1));
      const so = [...a].sort((q, w) => q - w), h = so.length >> 1;
      spec.push({ name: c.name, type: 'num', min: lo, max: hi, mean, median: so.length % 2 ? so[h] : (so[h - 1] + so[h]) / 2, sd });
      terms.push({ label: c.name, var: c.name, sd }); X.push(v);
    }
  }
  if (terms.length > LIMITS.MAX_PARAMS) fail(`O modelo teria ${terms.length} coeficientes (máximo ${LIMITS.MAX_PARAMS}).`);
  if (tr.length <= terms.length + 1) fail('Há menos clientes do que coeficientes.');

  const Ytr = tr.map(i => Yall[i]);
  const m = computeLogistic(X.map(x => tr.map(i => x[i])), Ytr);
  if (m.collinear) fail('Há variáveis redundantes (colinearidade perfeita). Remova uma delas.');
  if (!m.converged) fail('O modelo não convergiu. Remova variáveis ou agrupe categorias raras.');

  const pd = rows.map((_, i) => { let z = m.beta[0]; for (let j = 0; j < X.length; j++) z += m.beta[j + 1] * X[j][i]; return 1 / (1 + Math.exp(-z)); });
  const coef = m.beta.map((b, j) => ({
    label: j ? terms[j - 1].label : 'Intercepto', var: j ? terms[j - 1].var : null, level: j ? terms[j - 1].level : undefined,
    b, se: m.seBeta[j], z: m.zStat[j], p: m.pZ[j], or: m.or[j], orLo: m.orLo[j], orHi: m.orHi[j],
    orSd: j && terms[j - 1].sd ? Math.exp(b * terms[j - 1].sd) : null, vif: j ? m.vif[j - 1] : null,
  }));

  const warnings = [];
  const epv = Math.min(evTr, Ytr.length - evTr) / terms.length;
  if (m.separation) warnings.push('Alguma variável separa perfeitamente os inadimplentes. Foi usada a estimação penalizada de Firth. Verifique se há vazamento: variável conhecida só depois da inadimplência.');
  if (epv < 10) warnings.push(`Só ${epv.toFixed(1).replace('.', ',')} eventos por coeficiente (recomendado: 10 ou mais). Os coeficientes podem ser instáveis.`);
  const hv = coef.filter(c => c.vif > 10).map(c => c.label);
  if (hv.length) warnings.push(`Multicolinearidade alta (VIF > 10): ${hv.join(', ')}.`);
  if (N - rows.length) warnings.push(`${N - rows.length} linha(s) com dados faltantes foram excluídas.`);
  if (!te.length) warnings.push('Sem amostra de teste: as métricas são otimistas, pois usam os mesmos dados da estimação.');

  const train = evaluate(Ytr, tr.map(i => pd[i]), false);
  const test = te.length ? evaluate(te.map(i => Yall[i]), te.map(i => pd[i]), true) : null;
  return {
    target: params.target, event, vars, spec, coef, warnings, epv, seed, testFrac: tf,
    n: rows.length, nDropped: N - rows.length, events: ev, rate: ev / rows.length,
    method: m.method, iterations: m.iterations,
    fit: { mcFadden: m.mcFaddenR2, chi2: m.chiStat, df: terms.length, p: m.pChi, aic: m.aic, bic: m.bic, ll: -m.llFull },
    split: tm ? 'periodo' : tf > 0 ? 'sorteio' : 'nenhuma', periods: byPeriod(dados, rows, Yall, pd, isTest),
    train, test, rows, y: Yall, pd, isTest: isTest.map(Number),
  };
}

module.exports = { fitPD, evaluate, makeSplit, timeOf, byPeriod, isMiss, LIMITS, _internals: { aucDeLong, curves, bands, hosmerLemeshow } };
