'use strict';
/**
 * Teste de estresse da carteira de crédito.
 *  1. Elo com a economia (modelo satélite, na linha de Wilson, 1997):
 *       Δk logit(calote_t) = a + Σ b_j·x_j,t−L + e_t,  Δk = variação em 12 meses.
 *     MQO com erros-padrão de Newey-West (janela = k), pois as variações de 12 meses se sobrepõem.
 *  2. Cenário = valores das variáveis econômicas. Choque s = Σ b_j·(x_j − referência_j),
 *     com referência zero para variações e média da amostra para crescimento e nível.
 *  3. PD sob estresse: logit(PD_i) + s. A perda e o capital (Vasicek) são refeitos com essa PD.
 * Sem séries, o choque vem de uma hipótese do usuário sobre a PD média. Cálculo puro.
 */
const { PanelError } = require('./panel');
const { LIMITS } = require('./credit');
const { normalQ, erf, tQ, tP2 } = require('./statistics');
const { olsFit, constant } = require('./linear');
const { RHO } = require('./capital');

const fail = m => { throw new PanelError(m); };
const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const mean = a => sum(a) / a.length;
const logit = p => Math.log(p / (1 - p)), inv = z => 1 / (1 + Math.exp(-z));
const Phi = x => 0.5 * (1 + erf(x / Math.SQRT2));
const KINDS = ['dif', 'cresc', 'nivel'];
const clampP = p => Math.min(1 - 1e-9, Math.max(1e-9, p));

/* ───────── elo com a economia ───────── */
function fitMacro(series, { k = 12, lag = 0 } = {}) {
  const y0 = series && series.y, X0 = series && series.x, n = Array.isArray(y0) ? y0.length : 0;
  if (![1, 4, 12].includes(k)) fail('Frequência inválida.');
  if (!Number.isInteger(lag) || lag < 0 || lag > 2 * k) fail('Defasagem inválida.');
  if (n < k + 10 || n > 1200) fail(`As séries precisam de ${k + 10} a 1.200 períodos.`);
  if (!Array.isArray(X0) || X0.length < 1 || X0.length > 4) fail('Escolha de 1 a 4 variáveis econômicas.');
  X0.forEach(v => { if (!v || !Array.isArray(v.values) || v.values.length !== n || !KINDS.includes(v.kind)) fail('Variável econômica inválida.'); });
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const mx = Math.max(...y0.filter(num)), scale = mx > 1 ? 100 : 1;
  if (!(mx > 0) || mx > 100) fail('A série de calote deve estar em % (0 a 100).');
  const ly = y0.map(v => (num(v) && v > 0 && v / scale < 1 ? logit(v / scale) : null));
  const tr = X0.map(({ values, kind, name }) => values.map((v, t) => {
    if (!num(v)) return null;
    if (kind === 'nivel') return v;
    const b = t >= k ? values[t - k] : null;
    if (!num(b)) return null;
    if (kind === 'cresc') { if (!(b > 0)) fail(`"${name}" tem valores não positivos: use variação em pontos.`); return 100 * (v / b - 1); }
    return v - b;
  }));
  const t = [], y = [], X = X0.map(() => []);
  for (let i = k; i < n; i++) {
    if (ly[i] === null || ly[i - k] === null || i - lag < 0) continue;
    const row = tr.map(v => v[i - lag]);
    if (row.some(v => v === null)) continue;
    t.push(i); y.push(ly[i] - ly[i - k]); row.forEach((v, j) => X[j].push(v));
  }
  const m = y.length, p = X.length + 1;
  if (m < Math.max(15, 5 * p)) fail(`Sobraram ${m} períodos completos; o mínimo é ${Math.max(15, 5 * p)}.`);
  if (constant(y)) fail('A série de calote não varia.');
  X.forEach((x, j) => { if (constant(x)) fail(`"${X0[j].name}" não varia no período.`); });
  const f = olsFit(X, y);
  if (!f) fail('Variáveis econômicas redundantes. Retire uma delas.');
  const e = y.map((v, i) => v - f.yhat[i]), R = y.map((_, i) => [1, ...X.map(x => x[i])]);
  // Newey-West (Bartlett) com correção de amostra pequena; lacunas nas datas contam como distância real
  const S = Array.from({ length: p }, () => new Array(p).fill(0)), pos = new Map(t.map((v, i) => [v, i]));
  for (let i = 0; i < m; i++) for (let l = 0; l <= k; l++) {
    const j = pos.get(t[i] - l); if (j === undefined) continue;
    const w = (1 - l / (k + 1)) * e[i] * e[j];
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) S[a][b] += w * (l ? R[i][a] * R[j][b] + R[j][a] * R[i][b] : R[i][a] * R[j][b]);
  }
  const A = f.XtXinv, mul = (P, Q) => P.map(r => Q[0].map((_, j) => r.reduce((s, v, q) => s + v * Q[q][j], 0)));
  const V = mul(mul(A, S), A).map(r => r.map(v => (v * m) / (m - p)));
  const df = m - p, sst = sum(y.map(v => (v - mean(y)) ** 2)), sse = sum(e.map(v => v * v));
  const ref = X0.map((v, j) => (v.kind === 'dif' ? 0 : mean(X[j])));
  const vars = X0.map((v, j) => { const b = f.beta[j + 1], se = Math.sqrt(V[j + 1][j + 1]); return { name: String(v.name).slice(0, 80), kind: v.kind, b, se, p: tP2(b / se, df), ref: ref[j], min: Math.min(...X[j]), max: Math.max(...X[j]), last: X[j][m - 1] }; });
  const shock = x => { const d = x.map((v, j) => v - ref[j]); let q = 0; d.forEach((a, i) => d.forEach((c, j) => { q += a * c * V[i + 1][j + 1]; })); return { shift: d.reduce((s, v, j) => s + v * f.beta[j + 1], 0), se: Math.sqrt(Math.max(0, q)) }; };
  const hist = t.map((_, i) => shock(X.map(x => x[i])).shift), worst = hist.indexOf(Math.max(...hist));
  return {
    n: m, k, lag, r2: 1 - sse / sst, const: f.beta[0], vars, df, shock, ref,
    worst: { t: t[worst], x: X.map(x => x[worst]), shift: hist[worst] },
    path: t.map((q, i) => ({ t: q, obs: inv(ly[q]), fit: inv(ly[q - k] + f.yhat[i]) })),
  };
}

/* ───────── carteira ───────── */
// Choque no logit que leva a PD média ao alvo (bisseção; a média é crescente no choque)
function solveShift(pd, target) {
  const g = s => mean(pd.map(p => inv(logit(clampP(p)) + s)));
  let lo = -15, hi = 15;
  for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (g(m) < target) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/**
 * dados:  { pd, lgd, ead, y, isTest, group, series?: { labels, y, x: [{ name, kind, values }] } }
 * params: { mode: 'series'|'hipotese', k, lag, custom?: [valores], multAdv, multSev, lgdAdd, rhoMode, rho, conf, implied: bool }
 */
function stressTest(dados, params = {}) {
  const d = dados || {}, n = Array.isArray(d.pd) ? d.pd.length : 0;
  if (!n) fail('Calcule a perda esperada antes.');
  if (n > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  for (const q of ['pd', 'lgd', 'ead', 'y', 'isTest', 'group']) if (!Array.isArray(d[q]) || d[q].length !== n) fail('Dados da carteira incompletos.');
  const unit = v => v >= 0 && v <= 1;
  if (!d.pd.every(unit) || !d.lgd.every(unit) || !d.ead.every(v => v >= 0 && Number.isFinite(v))) fail('PD, LGD ou EAD inválida.');
  const num = (q, def, lo, hi, l) => { const v = params[q] === undefined ? def : Number(params[q]); if (!(v >= lo && v <= hi)) fail(`${l} inválido.`); return v; };
  const lgdAdd = num('lgdAdd', 0.1, 0, 1, 'Acréscimo da LGD'), conf = num('conf', 0.999, 0.9, 0.9999, 'Nível de confiança');
  const rhoMode = params.rhoMode || 'varejo', fixed = Number(params.rho);
  if (rhoMode !== 'fixa' && !Object.prototype.hasOwnProperty.call(RHO, rhoMode)) fail('Tipo de correlação inválido.');
  if (rhoMode === 'fixa' && !(fixed >= 0 && fixed <= 0.9)) fail('A correlação deve ficar entre 0% e 90%.');
  const rhoOf = p => (rhoMode === 'fixa' ? fixed : RHO[rhoMode](p)), zc = normalQ(conf), EAD = sum(d.ead), pd0 = mean(d.pd);
  if (!(EAD > 0)) fail('A exposição total é zero.');

  // Grupos por faixa de PD: limites na média geométrica entre as PDs médias de grupos vizinhos
  const labels = [...new Set(d.group.map(String))];
  let bands = labels.map(g => { const i = d.group.map((v, j) => (String(v) === g ? j : -1)).filter(j => j >= 0); return { label: g, pd: mean(i.map(j => d.pd[j])) }; }).sort((a, b) => a.pd - b.pd);
  if (bands.length < 2 || bands.length > 12) bands = null;
  const cuts = bands && bands.slice(1).map((b, i) => Math.sqrt(clampP(b.pd) * clampP(bands[i].pd)));
  const bandOf = p => { let i = 0; while (i < cuts.length && p > cuts[i]) i++; return i; };

  const evaluate = (shift, add) => {
    let pe = 0, sp = 0, el = 0, ul = 0; const share = bands && new Array(bands.length).fill(0);
    for (let i = 0; i < n; i++) {
      const p = shift === 0 ? d.pd[i] : inv(logit(clampP(d.pd[i])) + shift), sev = d.ead[i] * Math.min(1, d.lgd[i] + add), r = rhoOf(p);
      sp += p; pe += p * d.ead[i]; el += p * sev;
      if (sev) ul += sev * (Phi((normalQ(clampP(p)) + Math.sqrt(r) * zc) / Math.sqrt(1 - r)) - p);
      if (bands) share[bandOf(p)] += 1 / n;
    }
    return { shift, pd: sp / n, pdEad: pe / EAD, lgdAdd: add, el, elRate: el / EAD, ul, ulRate: ul / EAD, total: el + ul, share };
  };
  // Em um fator, que percentil da economia produz essa PD média (condicional a Z, com a correlação da PD normal)?
  const percentile = shift => {
    const target = evaluatePd(shift), c = d.pd.map(p => normalQ(clampP(p))), rho = d.pd.map(rhoOf);
    if (!(target > pd0) || rho.every(r => r === 0)) return null;
    const g = z => mean(c.map((v, i) => Phi((v + Math.sqrt(rho[i]) * z) / Math.sqrt(1 - rho[i]))));
    let lo = -8, hi = 8;
    if (g(hi) < target) return 1;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (g(m) < target) lo = m; else hi = m; }
    return Phi((lo + hi) / 2);
  };
  const evaluatePd = s => mean(d.pd.map(p => inv(logit(clampP(p)) + s)));

  const warnings = [], scen = [], base = evaluate(0, 0);
  const add = (key, name, shift, lgd, extra = {}) => {
    const r = { key, name, ...evaluate(shift, lgd), percentile: percentile(shift), ...extra };
    if (extra.se > 0) { const q = tQ(0.975, extra.df); r.lo = evaluate(shift - q * extra.se, lgd); r.hi = evaluate(shift + q * extra.se, lgd); delete r.lo.share; delete r.hi.share; }
    scen.push(r);
  };

  let link = null;
  if (params.mode === 'series') {
    const s = d.series || {}, M = fitMacro(s, { k: params.k, lag: params.lag }), lab = i => String((s.labels || [])[i] ?? i + 1).slice(0, 30);
    const push = (key, name, x, lgd) => { const q = M.shock(x); add(key, name, q.shift, lgd, { x, se: q.se, df: M.df, pShift: q.se > 0 ? tP2(q.shift / q.se, M.df) : null }); };
    if (M.worst.shift > 0) {
      push('adv', 'Adverso', M.worst.x.map((v, j) => M.ref[j] + (v - M.ref[j]) / 2), lgdAdd / 2);
      push('sev', 'Severo', M.worst.x, lgdAdd);
    } else warnings.push('Nenhum período da amostra eleva o calote pelo modelo. Monte um cenário próprio.');
    if (params.custom !== undefined && params.custom !== null) {
      if (!Array.isArray(params.custom) || params.custom.length !== M.vars.length || !params.custom.every(v => typeof v === 'number' && Number.isFinite(v))) fail('Preencha todos os valores do cenário próprio.');
      push('own', 'Próprio', params.custom, lgdAdd);
      M.vars.forEach((v, j) => { const w = v.max - v.min; if (params.custom[j] > v.max + 0.5 * w || params.custom[j] < v.min - 0.5 * w) warnings.push(`"${v.name}" no cenário próprio está muito além do que ocorreu na amostra: extrapolação.`); });
    }
    const { shock, ref, ...pub } = M;
    link = { ...pub, worst: { ...M.worst, label: lab(M.worst.t) }, from: lab(M.path[0].t), to: lab(M.path[M.path.length - 1].t), path: M.path.map(q => ({ ...q, label: lab(q.t) })) };
    if (M.n < 10 * M.k) warnings.push(`As séries cobrem cerca de ${(M.n / M.k).toFixed(1).replace('.', ',')} anos de variações. Com poucos ciclos econômicos, o efeito é incerto.`);
    M.vars.forEach(v => {
      const nm = v.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const want = /desemprego|desocup|unemp|juro|selic|cdi|tbill|inflac|ipca/.test(nm) ? 1 : /pib|ibc|gdp|atividade|renda|emprego/.test(nm) ? -1 : 0;
      if (want && v.b * want < 0) warnings.push(`"${v.name}" tem sinal contrário ao esperado. Pode ser defasagem, poucos dados ou variáveis correlacionadas.`);
    });
    const sv = scen.find(q => q.key === 'sev');
    if (sv && !(sv.pShift < 0.05)) warnings.push('O efeito do cenário severo não é estatisticamente diferente de zero a 5%. Use como hipótese, não como estimativa.');
  } else {
    const a = num('multAdv', 1.5, 1, 20, 'Multiplicador do cenário adverso'), b = num('multSev', 2, 1, 20, 'Multiplicador do cenário severo');
    if (b < a) fail('O cenário severo deve ser pior que o adverso.');
    if (pd0 * b >= 0.95) fail('A PD média do cenário severo passaria de 95%. Reduza o multiplicador.');
    add('adv', 'Adverso', solveShift(d.pd, pd0 * a), lgdAdd / 2); add('sev', 'Severo', solveShift(d.pd, pd0 * b), lgdAdd);
    warnings.push('Cenários definidos por hipótese, sem estimar o efeito da economia.');
  }

  // Choque que explicaria o calote ocorrido na amostra de teste
  let implied = null;
  const T = d.pd.map((_, i) => i).filter(i => d.isTest[i] === 1);
  if (params.implied !== false && T.length) {
    const rate = mean(T.map(i => d.y[i])), pt = T.map(i => d.pd[i]);
    if (rate > 0 && rate < 1) { const s = solveShift(pt, rate); implied = { shift: s, rate, pd: mean(pt), n: T.length }; add('obs', 'Ocorrido no teste', s, 0); const sv = scen.find(q => q.key === 'sev'); implied.cover = sv && s > 0 ? sv.shift / s : null; }
  }
  return { mode: params.mode === 'series' ? 'series' : 'hipotese', n, ead: EAD, base, scenarios: scen, bands: bands && bands.map((b, i) => ({ label: b.label, pd: b.pd, max: cuts[i] ?? null })), link, implied, warnings,
    params: { k: params.k ?? null, lag: params.lag ?? null, multAdv: params.multAdv ?? null, multSev: params.multSev ?? null, lgdAdd, rhoMode, rho: rhoMode === 'fixa' ? fixed : null, conf } };
}

module.exports = { stressTest, fitMacro, solveShift };
