// Junta séries com data numa tabela só. Frequências diferentes: vale a menos frequente (diária + mensal = mensal).
import { parseDate } from '../ui/datas.js';

const RANK = ['d', 's', 'm', 't', 'a']; // dia, semana, mês, trimestre, ano
const ms = d => Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100);
const num = t => { const d = new Date(t); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const iso = d => `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6)}`;

export function freqOf(dates) {
  const u = [...new Set(dates)].sort((a, b) => a - b);
  if (u.length < 2) return null;
  const g = u.slice(1).map((d, i) => (ms(d) - ms(u[i])) / 864e5).sort((a, b) => a - b), m = g[Math.floor((g.length - 1) / 2)];
  return m <= 4 ? 'd' : m <= 20 ? 's' : m <= 45 ? 'm' : m <= 135 ? 't' : 'a';
}
const coarser = list => list.filter(Boolean).reduce((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a), 'd');
function period(d, f) {
  const y = Math.floor(d / 10000), m = Math.floor(d / 100) % 100;
  if (f === 's') { const t = ms(d); return num(t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5); } // segunda-feira da semana
  return f === 'd' ? d : f === 'm' ? y * 10000 + m * 100 + 1 : f === 't' ? y * 10000 + (Math.floor((m - 1) / 3) * 3 + 1) * 100 + 1 : y * 10000 + 101;
}
// [[data, valor]] → Map(período → valor). agg: mean | last | sum
function group(points, f, agg) {
  const g = new Map();
  for (const [d, v] of [...points].sort((a, b) => a[0] - b[0])) { const k = period(d, f); if (!g.has(k)) g.set(k, []); g.get(k).push(v); }
  return new Map([...g].map(([k, v]) => [k, v.length === 1 || agg === 'last' ? v[v.length - 1] : v.reduce((a, b) => a + b, 0) / (agg === 'sum' ? 1 : v.length)]));
}
const usable = rows => rows.map(([d, v]) => [parseDate(d), v]).filter(([d, v]) => d !== null && v !== null && Number.isFinite(v));

// Mesma série baixada de novo: o valor novo vale, e as datas antigas fora do novo período continuam
export function refresh(old, now) {
  const a = usable(old), b = usable(now), f = freqOf(a.map(p => p[0]));
  if (f && f !== freqOf(b.map(p => p[0]))) return now;
  const m = new Map(a); b.forEach(([d, v]) => m.set(d, v));
  return [...m].map(([d, v]) => [iso(d), v]);
}

// series: [{ name, rows: [[data, valor]] }] → tabela com todas as datas; onde uma série não tem valor, fica vazio
export function mergeSeries(series, agg = 'mean') {
  const pts = series.map(s => usable(s.rows)), fs = pts.map(p => freqOf(p.map(x => x[0]))), freq = coarser(fs);
  const maps = pts.map(p => group(p, freq, agg)), keys = [...new Set(maps.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
  return { freq, reduced: series.filter((_, i) => fs[i] && fs[i] !== freq).map(s => s.name), rows: [['data', ...series.map(s => s.name)], ...keys.map(k => [iso(k), ...maps.map(m => m.get(k) ?? null)])] };
}
// Uma série dentro de uma base que já existe: as linhas da base não mudam. Série menos frequente repete o valor do período
export function columnFor(dates, rows, agg = 'mean') {
  const own = dates.map(parseDate), pts = usable(rows), fb = freqOf(own.filter(d => d !== null)) || 'd', fs = freqOf(pts.map(p => p[0])), freq = coarser([fb, fs]), m = group(pts, freq, agg);
  const values = own.map(d => (d === null ? null : m.get(period(d, freq)) ?? null));
  return { values, found: values.filter(v => v !== null).length, repeats: !!fs && RANK.indexOf(fs) > RANK.indexOf(fb), reduced: !!fs && RANK.indexOf(fs) < RANK.indexOf(fb) };
}
