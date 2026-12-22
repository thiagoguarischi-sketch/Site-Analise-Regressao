'use strict';
/**
 * Aplica um modelo de crédito já estimado a clientes sem histórico de inadimplência.
 *  - PD pela regressão logística: exige todas as variáveis e categorias conhecidas.
 *  - Pontos, rating e PD pelo scorecard: valor faltante usa a faixa "sem informação" ou pontos neutros.
 *  - PSI: compara a nova carteira com a amostra de estimação, no total e por variável.
 * Cálculo puro: não lê nem grava dados no banco.
 */
const { PanelError } = require('./panel');
const { isMiss, LIMITS } = require('./credit');

const fail = msg => { throw new PanelError(msg); };
const num = v => typeof v === 'number' && Number.isFinite(v);
const list = v => (Array.isArray(v) ? v : []);

function psi(expected, actual) { // proporções; mínimo de 0,01% para evitar log de zero
  let s = 0; expected.forEach((e, i) => { const a = Math.max(actual[i], 1e-4), b = Math.max(e, 1e-4); s += (a - b) * Math.log(a / b); }); return s;
}
const shares = a => { const t = a.reduce((s, v) => s + v, 0); return a.map(v => (t ? v / t : 0)); };

/**
 * dados:  { columns: [{ name, type, values }] }
 * params: { model: { coef, spec, bands }, scorecard?: { vars, factor, offset, ratings }, map: [{ var, col }], recalibration }
 */
function scorePortfolio(dados, params = {}) {
  const columns = list(dados && dados.columns), { model, scorecard } = params;
  if (!model || !list(model.coef).length || !list(model.spec).length) fail('Estime ou abra um modelo antes de pontuar.');
  const k = params.recalibration === undefined ? 1 : Number(params.recalibration);
  if (!(k > 0 && Number.isFinite(k))) fail('Recalibração inválida.');
  const mapTo = new Map(list(params.map).map(m => [m.var, m.col]));
  const n = columns.length && Array.isArray(columns[0].values) ? columns[0].values.length : 0;
  if (!n) fail('A carteira nova está vazia.');
  if (n > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  if (columns.some(c => !Array.isArray(c.values) || c.values.length !== n)) fail('As colunas têm tamanhos diferentes.');
  const spec = list(model.spec), sv = scorecard ? list(scorecard.vars).filter(v => v && v.used) : [];

  const data = new Map();
  for (const s of [...spec, ...sv]) {
    if (data.has(s.name)) continue;
    const cn = mapTo.get(s.name), c = columns.find(q => q.name === cn);
    if (!c) fail(`Falta indicar a coluna de "${s.name}".`);
    const bad = s.type === 'num' && c.values.some(v => !isMiss(v) && !num(v));
    if (bad) fail(`A coluna "${c.name}" deveria ser numérica, como "${s.name}" no modelo.`);
    data.set(s.name, c.values);
  }

  /* ── PD pela logística ── */
  const coef = list(model.coef), b0 = coef.find(c => !c.var);
  if (!b0 || !num(b0.b)) fail('Modelo inválido: falta o intercepto.');
  const terms = spec.map(s => {
    const cs = coef.filter(c => c.var === s.name);
    if (s.type === 'cat') { const m = new Map(cs.map(c => [String(c.level), c.b])); m.set(String(s.ref), 0); if ([...m.values()].some(v => !num(v))) fail('Modelo inválido.'); return { s, m }; }
    if (cs.length !== 1 || !num(cs[0].b)) fail('Modelo inválido.'); return { s, b: cs[0].b };
  });
  const alerts = Array.from({ length: n }, () => []), drift = new Map(spec.map(s => [s.name, { name: s.name, type: s.type, missing: 0, unseen: 0, outside: 0, csi: null, meanDev: null, meanNew: null }]));
  const cal = p => (k === 1 ? p : (p * k) / (1 - p + p * k));
  const pd = new Array(n);
  for (let i = 0; i < n; i++) {
    let z = b0.b, good = true;
    for (const t of terms) {
      const v = data.get(t.s.name)[i], d = drift.get(t.s.name);
      if (isMiss(v)) { d.missing++; alerts[i].push(`${t.s.name}: sem informação`); good = false; }
      else if (t.m) { const c = String(v); if (t.m.has(c)) z += t.m.get(c); else { d.unseen++; alerts[i].push(`${t.s.name}: categoria nova (${c.slice(0, 40)})`); good = false; } }
      else { z += t.b * v; if (num(t.s.min) && num(t.s.max) && (v < t.s.min || v > t.s.max)) { d.outside++; alerts[i].push(`${t.s.name}: fora da faixa do modelo`); } }
    }
    pd[i] = good ? 1 / (1 + Math.exp(-z)) : null;
  }
  for (const s of spec) if (s.type === 'num') { const v = data.get(s.name).filter(x => !isMiss(x)), d = drift.get(s.name); d.meanDev = num(s.mean) ? s.mean : null; d.meanNew = v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; }

  /* ── scorecard ── */
  let score = null, grade = null, pdScore = null, ratings = null, psiRating = null;
  if (scorecard) {
    if (!sv.length || !num(scorecard.factor) || !(scorecard.factor > 0) || !num(scorecard.offset) || !list(scorecard.ratings).length) fail('Scorecard inválido.');
    score = new Array(n).fill(0);
    for (const v of sv) {
      const x = data.get(v.name), bins = list(v.bins), cnt = new Array(bins.length).fill(0);
      if (!num(v.neutral) || bins.some(b => !num(b.points))) fail('Scorecard inválido.');
      const mi = bins.findIndex(b => b.missing);
      for (let i = 0; i < n; i++) {
        let b;
        if (isMiss(x[i])) b = mi; else if (v.type === 'cat') { const s = String(x[i]); b = bins.findIndex(q => list(q.levels).includes(s)); } else b = bins.findIndex(q => !q.missing && (!num(q.hi) || x[i] <= q.hi));
        if (b >= 0) cnt[b]++; score[i] += b >= 0 ? bins[b].points : v.neutral;
      }
      if (drift.has(v.name)) drift.get(v.name).csi = psi(shares(bins.map(b => (num(b.n) ? b.n : 0))), shares(cnt));
    }
    const R = scorecard.ratings, g = score.map(s => { const i = R.findIndex(r => !num(r.min) || s >= r.min); return i < 0 ? R.length - 1 : i; });
    grade = g.map(i => String(R[i].grade)); pdScore = score.map(s => cal(1 / (1 + Math.exp((s - scorecard.offset) / scorecard.factor))));
    const dev = shares(R.map(r => (r.train && num(r.train.n) ? r.train.n : 0))), now = shares(R.map((_, i) => g.filter(q => q === i).length));
    ratings = R.map((r, i) => { const idx = g.map((q, j) => (q === i ? j : -1)).filter(j => j >= 0); return { grade: String(r.grade), n: idx.length, share: now[i], shareDev: dev[i], pd: idx.length ? idx.reduce((s, j) => s + pdScore[j], 0) / idx.length : null }; });
    psiRating = psi(dev, now);
  }

  /* ── PSI da PD, nas faixas da estimação ── */
  const B = list(model.bands).filter(b => num(b.pdMin) && num(b.n)); let psiPd = null;
  const okPd = pd.filter(p => p !== null);
  if (B.length > 1 && okPd.length) { const c = new Array(B.length).fill(0); okPd.forEach(p => { const i = B.findIndex(b => p >= b.pdMin - 1e-12); c[i < 0 ? B.length - 1 : i]++; }); psiPd = psi(shares(B.map(b => b.n)), shares(c)); }

  const noPd = n - okPd.length, warnings = [], d = [...drift.values()];
  if (noPd) warnings.push(`${noPd} cliente(s) sem PD pelo modelo: falta informação ou há categoria nova.${scorecard ? ' O scorecard pontua esses casos com a faixa "sem informação" ou pontos neutros.' : ''}`);
  const out = d.filter(q => q.outside > 0.05 * n).map(q => q.name).join(', '); if (out) warnings.push(`Mais de 5% da carteira fora da faixa do modelo em: ${out}. A PD é extrapolação.`);
  const hi = d.filter(q => q.csi > 0.25).map(q => q.name).join(', '); if (hi) warnings.push(`Perfil muito diferente da base original em: ${hi}.`);
  if (n < 200) warnings.push('Carteira pequena: o PSI oscila muito com menos de 200 clientes.');
  if (k !== 1) warnings.push('PDs recalibradas para a inadimplência informada na aba 5.');
  return { n, noPd, pd: pd.map(p => (p === null ? null : cal(p))), score, grade, pdScore, ratings, psi: scorecard ? psiRating : psiPd, psiPd, psiRating, drift: d, alerts, warnings };
}

module.exports = { scorePortfolio };
