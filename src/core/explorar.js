// Contas do raio-X da base, do mapa de correlações e da sugestão de modelo. Só funções puras: nada sai do navegador.
import { fences, inspect, quantile } from './limpeza.js';

const has = v => typeof v === 'number' && Number.isFinite(v);
const filled = v => v !== null && v !== undefined && v !== '';
const mean = a => { let s = 0; for (const v of a) s += v; return s / a.length; };

/* ───────── raio-X ───────── */
// Barras de largura igual, no máximo 14 (Sturges). Inteiros com poucos valores: uma barra para cada um
export function histogram(vals) {
  let lo = Infinity, hi = -Infinity; for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return { lo, hi, counts: vals.length ? [vals.length] : [] };
  const k = hi - lo < 14 && vals.every(Number.isInteger) ? hi - lo + 1 : Math.min(14, Math.ceil(Math.log2(vals.length)) + 1), counts = new Array(k).fill(0);
  for (const v of vals) counts[Math.min(k - 1, Math.floor((v - lo) / (hi - lo) * k))]++;
  return { lo, hi, counts };
}
export function describe(col, type) {
  const v = col.filter(type === 'num' ? has : filled), out = { type, total: col.length, n: v.length, missing: col.length - v.length };
  if (type !== 'num') {
    const c = new Map(); for (const x of v) c.set(x, (c.get(x) || 0) + 1);
    return { ...out, distinct: c.size, constant: c.size === 1, top: [...c].sort((a, b) => b[1] - a[1]).slice(0, 4) };
  }
  if (!v.length) return { ...out, distinct: 0, constant: false };
  const s = v.slice().sort((a, b) => a - b), m = mean(s); let q = 0, d = 1;
  for (let i = 0; i < s.length; i++) { q += (s[i] - m) ** 2; if (i && s[i] !== s[i - 1]) d++; }
  return { ...out, distinct: d, constant: d === 1, mean: m, sd: s.length > 1 ? Math.sqrt(q / (s.length - 1)) : null, min: s[0], q1: quantile(s, 0.25), median: quantile(s, 0.5), q3: quantile(s, 0.75), max: s[s.length - 1], outliers: inspect(col).outliers, fences: fences(col), hist: histogram(v) };
}

/* ───────── correlações ───────── */
export function pearson(x, y) {
  if (x.length < 3) return null;
  const mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) { const u = x[i] - mx, w = y[i] - my; a += u * w; b += u * u; c += w * w; }
  // coluna constante, inclusive a que só varia por arredondamento: não há correlação a calcular
  const flat = (s, m) => s <= x.length * (1e-14 * Math.max(Math.abs(m), 1e-300)) ** 2;
  return flat(b, mx) || flat(c, my) ? null : Math.max(-1, Math.min(1, a / Math.sqrt(b) / Math.sqrt(c)));
}
// Posições de 1 a n; empates ficam com a média. o: linhas já em ordem crescente (quem não está em o fica sem posição)
const order = a => { const o = []; for (let i = 0; i < a.length; i++) if (has(a[i])) o.push(i); return o.sort((i, j) => a[i] - a[j]); };
export function ranks(a, o = order(a)) {
  const r = new Array(a.length).fill(null);
  for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && a[o[j + 1]] === a[o[i]]) j++; for (let k = i; k <= j; k++) r[o[k]] = (i + j) / 2 + 1; i = j + 1; }
  return r;
}
// Linhas com valor nas duas colunas
export function pairs(x, y) { const a = [], b = []; for (let i = 0; i < x.length; i++) if (has(x[i]) && has(y[i])) { a.push(x[i]); b.push(y[i]); } return [a, b]; }
export function corrMatrix(cols, method = 'pearson') {
  const rank = method === 'spearman', full = cols.every(c => c.every(has)), ord = rank ? cols.map(order) : null, pre = full && rank ? cols.map((c, i) => ranks(c, ord[i])) : cols; // ordenar uma vez por coluna
  const m = cols.map(() => new Array(cols.length).fill(null)), n = cols.map(() => new Array(cols.length).fill(0));
  for (let i = 0; i < cols.length; i++) for (let j = i; j < cols.length; j++) {
    let a = pre[i], b = pre[j];
    if (!full) { if (rank) [a, b] = [ranks(a, ord[i].filter(k => has(b[k]))), ranks(b, ord[j].filter(k => has(cols[i][k])))]; [a, b] = pairs(a, b); }
    m[i][j] = m[j][i] = pearson(a, b); n[i][j] = n[j][i] = a.length;
  }
  return { r: m, n };
}
// Quanto uma parábola explica do que a reta deixou de fora, com o F do termo ao quadrado
export function curvePart(x, y) {
  if (x.length < 8 || new Set(x).size < 4) return null;
  const rest = (a, b) => { const ma = mean(a), mb = mean(b); let s = 0, q = 0; a.forEach((v, i) => { s += (v - ma) * (b[i] - mb); q += (v - ma) ** 2; }); return b.map((v, i) => v - mb - s / q * (a[i] - ma)); };
  const m = mean(x), r = pearson(rest(x, x.map(v => (v - m) ** 2)), rest(x, y));
  return r === null ? null : { partial: r * r, F: r * r * (x.length - 3) / Math.max(1e-300, 1 - r * r) };
}

/* ───────── sugestão de modelo ───────── */
// Y inteiro, sem negativos e com zeros: mesma regra da dica do Construtor
export const isCount = v => { const u = new Set(v); return u.size > 2 && v.every(x => Number.isInteger(x) && x >= 0) && v.filter(x => x === 0).length > 0.05 * v.length; };
// Unidade que se repete no tempo, sem par repetido. A maioria das unidades aparece em dois períodos ou mais
export function isPanel(id, time) {
  const seen = new Set(), units = new Map();
  for (let i = 0; i < id.length; i++) { if (!filled(id[i]) || !filled(time[i])) continue; const k = JSON.stringify([id[i], time[i]]); if (seen.has(k)) return false; seen.add(k); units.set(id[i], (units.get(id[i]) || 0) + 1); }
  return units.size > 1 && [...units.values()].filter(q => q > 1).length > units.size / 2;
}
// Lista em ordem: a primeira é a sugestão, as outras são alternativas. Cada item: { model, why, ...dados do motivo }
// y e xs: colunas; x: o X escolhido; panel: { id, time } ou null; dated: uma data por linha
export function suggest({ y, two = false, xs, x, panel = null, dated = false }) {
  const v = y.filter(filled), out = [], u = new Set(v);
  if (u.size < 2) return [{ model: '', why: 'constante' }];
  const near = []; for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) { const [a, b] = pairs(xs[i], xs[j]), r = pearson(a, b); if (r !== null && Math.abs(r) >= 0.9) near.push({ i, j, r }); }
  near.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  if (two || (u.size === 2 && u.has(0) && u.has(1))) return xs.length ? [{ model: 'logistica', why: 'dois' }] : [];
  if (panel && xs.length) out.push({ model: 'painel', why: 'painel' });
  if (isCount(v) && xs.length) out.push({ model: 'poisson', why: 'contagem' });
  const [a, b] = x ? pairs(x, y) : [[], []], r = pearson(a, b), c = curvePart(a, b);
  if (near.length) out.push({ model: 'regularizada', why: 'parecidos', ...near[0] });
  if (xs.length > 1) out.push({ model: 'multipla', why: 'varios', k: xs.length });
  // a curva precisa ser clara (F acima de 4) e relevante (10% ou mais), como no aviso da regressão linear
  if (c && c.F > 4 && c.partial >= 0.1) out.push({ model: 'polinomial', why: 'curva', partial: c.partial });
  else if (r !== null && xs.length === 1) out.push({ model: 'nova', why: 'reta', r });
  if (dated) out.splice(out.length ? 1 : 0, 0, { model: 'serie', why: 'datas' });
  const q = inspect(y).outliers; if (q > 0.05 * v.length && xs.length) out.push({ model: 'quantilica', why: 'extremos', q });
  if (near.length || xs.length > 1) out.push({ model: 'comparar', why: 'comparar' });
  return out.slice(0, 4);
}
