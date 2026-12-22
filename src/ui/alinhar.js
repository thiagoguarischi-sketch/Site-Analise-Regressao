// Alinha séries por data para regressão, VAR e gráfico comparativo.
// Diárias: só datas em comum (feriado de um mercado não repete o valor do outro).
// Semanais, mensais ou frequências diferentes: a mais esparsa manda, e cada observação das demais entra uma única vez.

const DAY = 864e5;
export const dayOf = (date) => Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`);

function medianGap(ts) {
  if (ts.length < 2) return Infinity;
  const g = ts.slice(1).map((t, i) => (t - ts[i]) / DAY).sort((a, b) => a - b);
  return g[Math.floor(g.length / 2)];
}

// series: [{ rows: [{date, …}], col }] → [{ date, values: [v1, v2, …] }]
export function alignSeries(series) {
  const S = series.map(({ rows, col }) => {
    const map = new Map();
    rows.forEach((r) => { const t = dayOf(r.date), v = r[col]; if (Number.isFinite(t) && v !== null && v !== '' && Number.isFinite(Number(v))) map.set(t, Number(v)); });
    const ts = [...map.keys()].sort((a, b) => a - b);
    return { map, ts, gap: medianGap(ts) };
  });
  if (!S.length || S.some((s) => !s.ts.length)) return [];
  const ref = S.reduce((a, b) => (b.gap > a.gap ? b : a));
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  if (ref.gap <= 4) return ref.ts.filter((t) => S.every((s) => s.map.has(t))).map((t) => ({ date: iso(t), values: S.map((s) => s.map.get(t)) }));
  const tol = (ref.gap >= 20 ? 4 : 2) * DAY; // mês que começa em fim de semana ou feriado
  const used = S.map(() => new Set()), out = [];
  for (const t of ref.ts) {
    const pick = S.map((s, i) => {
      if (s === ref) return t;
      let best = null;
      for (const x of s.ts) { const d = Math.abs(x - t); if (d > tol || used[i].has(x)) { if (x > t + tol) break; continue; } if (best === null || d < Math.abs(best - t)) best = x; }
      return best;
    });
    if (pick.some((x) => x === null)) continue;
    pick.forEach((x, i) => used[i].add(x));
    out.push({ date: iso(t), values: S.map((s, i) => s.map.get(pick[i])) });
  }
  return out;
}
