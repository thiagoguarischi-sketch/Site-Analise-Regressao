// Gráfico de coeficientes: um ponto por variável, com o intervalo de 95% e a linha de "sem efeito".
// Padronizado: efeito de um desvio-padrão a mais em cada X, para comparar variáveis de unidades diferentes.
import { C, axis, gridColor, tickColor } from './baseChart.js';
import { dec, esc, L } from '../core/utils.js';

const kept = new Map(), MAX = 30; // por lugar: { chart, on }
export const sd = v => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); };
const nf = v => dec(Number(v.toPrecision(3)));

// after: elemento da tabela; key: nome do lugar; items: [{ name, b, lo, hi, sd? }]; ratio: mostra exp(coef.) em escala log
export function coefPlot(after, key, items, { ratio = '', y = '' } = {}) {
  const old = kept.get(key); old?.chart?.destroy(); document.getElementById(`cf-${key}`)?.remove(); kept.delete(key);
  const ok = items.filter(i => [i.b, i.lo, i.hi].every(Number.isFinite)).slice(0, MAX); if (!after || ok.length < 2) return;
  const can = ok.every(i => i.sd > 0), box = document.createElement('div'); box.id = `cf-${key}`; box.className = 'coef-plot'; after.after(box);
  const s = { on: can && (old ? old.on : true), chart: null }; kept.set(key, s);
  const draw = () => {
    s.chart?.destroy();
    const rows = ok.map(i => { const k = s.on ? i.sd : 1, t = ratio ? v => Math.exp(v * k) : v => v * k; return { name: i.name, b: t(i.b), lo: t(i.lo), hi: t(i.hi) }; }).filter(r => [r.b, r.lo, r.hi].every(v => Number.isFinite(v) && (!ratio || v > 0)));
    box.innerHTML = `<div class="coef-top"><b>${L('Efeitos e intervalos de 95%', 'Effects and 95% intervals')}</b>${can ? `<span class="base-x">${[[1, L('Padronizado', 'Standardized')], [0, L('Unidades originais', 'Original units')]].map(([v, t]) => `<button type="button" class="base-chip${!!v === s.on ? ' on' : ''}" aria-pressed="${!!v === s.on}" data-cf="${v}">${t}</button>`).join('')}</span>` : ''}</div>
      <div class="chart-wrap" style="height:${70 + 34 * rows.length}px"><canvas></canvas></div>
      <p class="base-info">${s.on ? L('Efeito de um desvio-padrão a mais em cada X. ', 'Effect of one more standard deviation in each X. ') : L('Efeito de uma unidade a mais em cada X. ', 'Effect of one more unit in each X. ')}${ratio ? L('Intervalo que cruza 1: sem evidência clara de efeito.', 'Interval crossing 1: no clear evidence of an effect.') : L('Intervalo que cruza o zero: sem evidência clara de efeito.', 'Interval crossing zero: no clear evidence of an effect.')}${items.length > MAX ? L(` Mostra as ${MAX} primeiras variáveis.`, ` Shows the first ${MAX} variables.`) : ''}</p>`;
    const none = ratio ? 1 : 0, clear = r => r.lo > none || r.hi < none, at = i => rows.length - 1 - i, bars = rows.flatMap((r, i) => [{ x: r.lo, y: at(i) }, { x: r.hi, y: at(i) }, { x: NaN, y: NaN }]);
    s.chart = new Chart(box.querySelector('canvas'), { type: 'line', data: { datasets: [
      { label: L('Efeito', 'Effect'), data: rows.map((r, i) => ({ x: r.b, y: at(i) })), showLine: false, pointRadius: 6, pointHoverRadius: 7, pointBackgroundColor: rows.map(r => (clear(r) ? C.x : C.txt2)), pointBorderColor: rows.map(r => (clear(r) ? C.x : C.txt2)) },
      { label: L('IC 95%', '95% CI'), data: bars, borderColor: C.x, borderWidth: 2.5, pointRadius: 0, pointHitRadius: 0, spanGaps: false },
      { label: '', data: [{ x: none, y: -0.6 }, { x: none, y: rows.length - 0.4 }], borderColor: tickColor(), borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0, pointHitRadius: 0 },
    ] }, options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, tooltip: { filter: i => i.datasetIndex === 0, callbacks: { title: i => rows[i[0]?.dataIndex]?.name || '', label: i => { const r = rows[i.dataIndex]; return `${nf(r.b)}  [${nf(r.lo)}; ${nf(r.hi)}]`; } } } },
      scales: { x: { ...axis(`${ratio || (y ? L(`Efeito sobre ${y}`, `Effect on ${y}`) : L('Efeito', 'Effect'))}`), type: ratio ? 'logarithmic' : 'linear', ticks: { color: tickColor(), maxTicksLimit: 7, callback: v => nf(v) } },
        y: { type: 'linear', min: -0.6, max: rows.length - 0.4, grid: { color: gridColor() }, afterBuildTicks: a => { a.ticks = rows.map((_, i) => ({ value: at(i) })).reverse(); }, ticks: { color: tickColor(), autoSkip: false, callback: v => { const n = rows[at(v)]?.name || ''; return n.length > 22 ? n.slice(0, 21) + '…' : n; } } } } } });
    box.querySelectorAll('[data-cf]').forEach(b => b.addEventListener('click', () => { s.on = b.dataset.cf === '1'; draw(); box.querySelector(`[data-cf="${b.dataset.cf}"]`).focus({ preventScroll: true }); }));
  };
  s.draw = draw; draw();
}
window.addEventListener('slope:lang', () => kept.forEach(s => s.draw()));
