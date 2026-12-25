// Preparo de séries: retorno, log-retorno, variação e acúmulo em 12 meses, correção pela inflação e base 100.
// Funções puras. dates: datas em qualquer formato aceito (datas.js); x: números ou null. A ordem das linhas é mantida.
import { parseDate } from '../ui/datas.js';

const has = v => typeof v === 'number' && Number.isFinite(v);
const month = d => Math.floor(d / 10000) * 12 + Math.floor(d / 100) % 100 - 1;
const day = d => Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100) / 864e5;
// Linhas em ordem de data. Erro se houver data repetida: a base mistura várias unidades
export function timeline(dates) {
  const t = dates.map(parseDate), o = t.map((_, i) => i).filter(i => t[i] !== null).sort((a, b) => t[a] - t[b]);
  if (o.length < 2) throw new Error('datas');
  for (let i = 1; i < o.length; i++) if (t[o[i]] === t[o[i - 1]]) throw new Error('repetida');
  const g = o.slice(1).map((r, i) => day(t[r]) - day(t[o[i]])).sort((a, b) => a - b), m = g[g.length >> 1];
  return { t, o, freq: m <= 4 ? 'd' : m <= 20 ? 's' : m <= 45 ? 'm' : m <= 135 ? 't' : 'a' };
}
const blank = n => new Array(n).fill(null);
export function step(dates, x, log) { // em %, contra a linha anterior no tempo
  const { o } = timeline(dates), r = blank(x.length);
  for (let i = 1; i < o.length; i++) { const a = x[o[i - 1]], b = x[o[i]]; if (has(a) && has(b) && (log ? a > 0 && b > 0 : a !== 0)) r[o[i]] = 100 * (log ? Math.log(b / a) : b / a - 1); }
  return r;
}
// Variação em 12 meses, em %. Mensal ou mais espaçada: o mesmo mês do ano anterior. Diária ou semanal: a última data até um ano antes
export function yearly(dates, x) {
  const { t, o, freq } = timeline(dates), r = blank(x.length), coarse = 'mta'.includes(freq), at = new Map(o.map(i => [month(t[i]), i])); let j = -1;
  for (const i of o) {
    let p;
    if (coarse) p = at.get(month(t[i]) - 12);
    else { const goal = t[i] - 10000; while (j + 1 < o.length && t[o[j + 1]] <= goal) j++; p = j >= 0 && day(goal % 10000 === 229 ? goal - 1 : goal) - day(t[o[j]]) <= 10 ? o[j] : undefined; }
    if (p !== undefined && has(x[p]) && has(x[i]) && x[p] !== 0) r[i] = 100 * (x[i] / x[p] - 1);
  }
  return r;
}
// Taxa mensal em % (ex.: IPCA) acumulada nos últimos 12 meses. Só com os 12 meses completos
export function rolling12(dates, x) {
  const { t, o, freq } = timeline(dates); if (freq !== 'm') throw new Error('mensal');
  const at = new Map(o.map(i => [month(t[i]), i])), r = blank(x.length);
  for (const i of o) { let f = 1; for (let k = 0; k < 12 && f !== null; k++) { const p = at.get(month(t[i]) - k); f = p !== undefined && has(x[p]) ? f * (1 + x[p] / 100) : null; } if (f !== null) r[i] = 100 * (f - 1); }
  return r;
}
// Valores em dinheiro do último mês com inflação publicada. infl: [[data, taxa do mês em %]]
export function deflate(dates, x, infl) {
  const rate = new Map(infl.map(([d, v]) => [parseDate(d), v]).filter(([d, v]) => d !== null && has(v)).map(([d, v]) => [month(d), v])), ms = [...rate.keys()].sort((a, b) => a - b);
  if (!ms.length) throw new Error('inflacao');
  const end = ms[ms.length - 1], f = new Map([[end, 1]]); // fator: inflação acumulada do mês seguinte até o último
  for (let m = end; rate.has(m); m--) f.set(m - 1, f.get(m) * (1 + rate.get(m) / 100));
  return { values: x.map((v, i) => { const d = parseDate(dates[i]), k = d === null ? undefined : f.get(month(d)); return has(v) && k !== undefined ? v * k : null; }), base: `${String(end % 12 + 1).padStart(2, '0')}/${Math.floor(end / 12)}` };
}
export function base100(dates, x) {
  const { o } = timeline(dates), i = o.find(r => has(x[r]) && x[r] !== 0); if (i === undefined) throw new Error('vazia');
  return x.map(v => (has(v) ? 100 * v / x[i] : null));
}
