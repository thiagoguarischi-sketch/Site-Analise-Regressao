// Vazios e valores extremos, aplicados na hora de levar a base para a tabela. A base não muda.
// Extremo: fora de Q1 − 1,5·(Q3 − Q1) a Q3 + 1,5·(Q3 − Q1), a regra do gráfico de caixa.

const has = v => typeof v === 'number' && Number.isFinite(v);
export const quantile = (s, p) => { const h = (s.length - 1) * p, i = Math.floor(h); return s[i] + (h - i) * ((s[i + 1] ?? s[i]) - s[i]); };

// null quando a regra não serve: poucos valores, coluna 0/1 ou metade dos valores igual
export function fences(col) {
  const s = col.filter(has).sort((a, b) => a - b);
  if (s.length < 8 || new Set(s).size < 3) return null;
  const q1 = quantile(s, 0.25), q3 = quantile(s, 0.75), d = 1.5 * (q3 - q1);
  return d > 0 ? { lo: q1 - d, hi: q3 + d } : null;
}
export function inspect(col) {
  const f = fences(col);
  return { missing: col.filter(v => !has(v)).length, outliers: f ? col.filter(v => has(v) && (v < f.lo || v > f.hi)).length : 0 };
}

// cols: listas com null nos vazios. miss: drop | median | mean | prev | interp. out: keep | drop | cap
// fixed: colunas em que nada é preenchido nem cortado (ex.: o Y 0/1); noFill: vazio sempre tira a linha (Y de regressão)
export function treat(cols, { miss = 'drop', out = 'keep', fixed = [], noFill = [] } = {}) {
  const n = cols[0]?.length || 0, count = { missing: 0, filled: 0, outliers: 0, capped: 0 };
  const alive = new Array(n).fill(true), data = cols.map(c => c.map(v => (has(v) ? v : null)));
  if (out !== 'keep') data.forEach((c, j) => {
    const f = fixed.includes(j) ? null : fences(c);
    if (f) c.forEach((v, i) => { if (v !== null && (v < f.lo || v > f.hi)) { if (out === 'cap') { c[i] = v < f.lo ? f.lo : f.hi; count.capped++; } else alive[i] = false; } });
  });
  count.outliers = alive.filter(a => !a).length;
  const keep = alive.map((a, i) => (a ? i : -1)).filter(i => i >= 0);
  let rows = keep, body = data.map(c => keep.map(i => c[i]));
  if (miss !== 'drop') body = body.map((c, j) => {
    if (fixed.includes(j) || noFill.includes(j) || !c.includes(null)) return c;
    const s = c.filter(v => v !== null);
    if (!s.length) return c;
    const fixedValue = miss === 'median' ? quantile(s.sort((a, b) => a - b), 0.5) : miss === 'mean' ? s.reduce((a, b) => a + b, 0) / s.length : null;
    const r = c.slice(); let last = -1;
    for (let i = 0; i < c.length; i++) {
      if (c[i] !== null) { last = i; continue; }
      if (fixedValue !== null) r[i] = fixedValue;
      else if (last >= 0 && miss === 'prev') r[i] = c[last];
      else if (last >= 0) { const next = c.findIndex((v, q) => q > i && v !== null); if (next > 0) r[i] = c[last] + (c[next] - c[last]) * (i - last) / (next - last); }
      if (r[i] !== null) count.filled++;
    }
    return r;
  });
  const full = rows.map((_, i) => body.every(c => c[i] !== null));
  count.missing = full.filter(x => !x).length;
  return { rows: rows.filter((_, i) => full[i]), cols: body.map(c => c.filter((_, i) => full[i])), count };
}
