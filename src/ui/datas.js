// Datas do módulo de crédito: reconhece colunas de data e agrupa em períodos para a validação por período.
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const valid = (y, m, d) => (y >= 1950 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? y * 10000 + m * 100 + d : null);

// Devolve AAAAMMDD (número) ou null. Aceita ISO, dd/mm/aaaa, mm/aaaa, aaaa, aaaamm, aaaammdd e data serial do Excel.
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) v = Math.floor(v);
    if (v >= 1950 && v <= 2100) return valid(v, 1, 1);
    if (v >= 195001 && v <= 210012) return valid(Math.floor(v / 100), v % 100, 1);
    if (v >= 19500101 && v <= 21001231) return valid(Math.floor(v / 10000), Math.floor(v / 100) % 100, v % 100);
    if (v >= 18264 && v <= 73415) { const d = new Date(Date.UTC(1899, 11, 30) + v * 864e5); return valid(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
    return null;
  }
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[T ].*)?$/))) return valid(+m[1], +m[2], +(m[3] || 1));
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?: .*)?$/))) return valid(+m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return valid(+m[2], +m[1], 1);
  return null;
}
// Coluna numérica só conta como data se o nome indicar, para não confundir com renda ou saldo
export function isDateCol(c) {
  if (!c) return false;
  if (c.type === 'num' && !/^(data|dt|ano|year|date|safra|periodo|mes_ref|anomes)([^a-z]|$)/.test(plain(c.name))) return false;
  const v = c.values.filter((x) => x !== null), step = Math.max(1, Math.floor(v.length / 500)), t = v.filter((_, i) => i % step === 0);
  if (t.length < 2 || t.filter((x) => parseDate(x) !== null).length < 0.95 * t.length) return false;
  return new Set(v.map(parseDate)).size > 1;
}
// Períodos por ano, trimestre ou mês, conforme a extensão da base
export function periodsOf(c) {
  const t = c.values.map(parseDate), u = t.filter((x) => x !== null); let lo = Infinity, hi = -Infinity; u.forEach((x) => { lo = Math.min(lo, x); hi = Math.max(hi, x); });
  const y = (x) => Math.floor(x / 10000), m = (x) => Math.floor(x / 100) % 100, months = (y(hi) - y(lo)) * 12 + m(hi) - m(lo);
  const unit = months >= 30 ? 'ano' : months >= 11 ? 'trimestre' : 'mês';
  const start = (x) => (unit === 'ano' ? y(x) * 10000 + 101 : unit === 'trimestre' ? y(x) * 10000 + (Math.floor((m(x) - 1) / 3) * 3 + 1) * 100 + 1 : Math.floor(x / 100) * 100 + 1);
  const label = (x) => (unit === 'ano' ? String(y(x)) : unit === 'trimestre' ? `${y(x)} T${Math.floor((m(x) - 1) / 3) + 1}` : `${y(x)}-${String(m(x)).padStart(2, '0')}`);
  const count = new Map(); u.forEach((x) => { const s = start(x); count.set(s, (count.get(s) || 0) + 1); });
  const list = [...count.keys()].sort((a, b) => a - b).map((s) => ({ start: s, label: label(s), n: count.get(s) }));
  return { unit, list, time: t, period: t.map((x) => (x === null ? null : label(x))), total: u.length };
}
// Início sugerido: o corte que deixa no teste a parcela mais próxima de 30%
export function suggestCut(p) {
  let best = null, d = Infinity, acc = 0;
  for (let i = p.list.length - 1; i > 0; i--) { acc += p.list[i].n; const e = Math.abs(acc / p.total - 0.3); if (e < d) { d = e; best = p.list[i].start; } }
  return best;
}
