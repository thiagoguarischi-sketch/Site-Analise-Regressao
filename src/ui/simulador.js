// Simulador na área de previsão: um controle por X, a curva que reage na hora e dois cenários para comparar.
// A curva usa os coeficientes que já estão na tela; o intervalo continua vindo da previsão (previsao.js).
import { getLastResult, getMLastResult } from '../regressions/linearRegression.js';
import { getLgLastResult } from '../regressions/logisticRegression.js';
import { getPoLastResult } from '../regressions/polynomialRegression.js';
import { getQrLastResult } from '../regressions/quantileRegression.js';
import { getRrLastResult } from '../regressions/regularizedRegression.js';
import { C, axis, legendStyle, tickColor } from '../charts/baseChart.js';
import { dec, esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id), INK = [C.x, C.y, C.acc2, C.acc, '#4FC3F7', '#CE93D8', '#80CBC4'];
const dot = (b, x) => x.reduce((s, v, i) => s + v * b[i + 1], b[0]);
// Por painel: { y, lines: [{ name, f, main }], prob }. f recebe a lista de X
const MODEL = {
  nova: () => { const r = getLastResult(); return r && { y: r.labelY, lines: [{ name: '', f: x => r.b0 + r.b1 * x[0] }] }; },
  multipla: () => { const r = getMLastResult(); return r && { y: r.labelY, lines: [{ name: '', f: x => dot(r.beta, x) }] }; },
  logistica: () => { const r = getLgLastResult(); return r && { y: `P(${r.labelY || 'Y'} = 1)`.replace(/ = (.+) = 1\)$/, ' = $1)'), prob: true, lines: [{ name: '', f: x => 1 / (1 + Math.exp(-dot(r.beta, x))) }] }; },
  polinomial: () => { const r = getPoLastResult(); return r?.betaU && { y: r.labelY, lines: [{ name: '', f: x => { const u = (x[0] - r.center) / r.scale; return r.betaU.reduce((s, b, j) => s + b * u ** j, 0); } }] }; },
  quantilica: () => { const r = getQrLastResult(); if (!r) return null; const mid = r.taus.reduce((a, b) => (Math.abs(b - 0.5) < Math.abs(a - 0.5) ? b : a)); return { y: r.ly, lines: r.taus.map(t => ({ name: `τ = ${dec(t)}`, main: t === mid, f: x => r.quantileResults[t].b0 + r.quantileResults[t].b1 * x[0] })) }; },
  regularizada: () => { const r = getRrLastResult(); if (!r) return null; const ks = ['ols', ...(r.type === 'both' ? ['ridge', 'lasso'] : [r.type])].filter(k => r[k]); return { y: r.ly, lines: ks.map(k => ({ name: { ols: 'OLS', ridge: 'Ridge', lasso: 'Lasso' }[k], main: k === (r.type === 'both' ? 'ridge' : r.type), f: x => r[k].b0 + (r[k].betas || [r[k].b1]).reduce((s, b, i) => s + b * x[i], 0) })) }; },
};
const st = {}; // por painel: { xs, id, out, axis, A, B, chart }
const show = v => (Number.isFinite(v) ? Number(v.toPrecision(5)).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 6 }) : '—');
const val = (p, v) => (p ? dec((100 * v).toFixed(1)) + '%' : show(v));
const now = s => s.xs.map((_, i) => parseFloat($(s.id(i))?.value));
const mainOf = m => m.lines.find(l => l.main) || m.lines[0];

function chart(panel) {
  const s = st[panel], m = MODEL[panel](), cv = $(`sim-c-${panel}`); if (!m || !cv) return;
  const x = now(s), ok = x.every(Number.isFinite), a = s.xs[s.axis], at = ok ? x[s.axis] : a.mid, lo = Math.min(a.lo, at), hi = Math.max(a.hi, at), base = ok ? x : s.xs.map(v => v.mid);
  const put = v => base.map((b, i) => (i === s.axis ? v : b)), line = l => Array.from({ length: 61 }, (_, i) => { const v = lo + (hi - lo) * i / 60; return { x: v, y: l.f(put(v)) }; });
  const data = [...m.lines.map((l, i) => ({ label: l.name || L('Previsto', 'Predicted'), data: line(l), borderColor: INK[i % INK.length], borderWidth: 2.2, pointRadius: 0, pointHitRadius: 6 })),
    { label: L('Agora', 'Now'), type: 'scatter', data: m.lines.map(l => ({ x: at, y: l.f(put(at)) })), backgroundColor: m.lines.map((_, i) => INK[i % INK.length]), borderColor: tickColor(), borderWidth: 1.5, pointRadius: 7, clip: false }];
  const fmtY = v => (m.prob ? dec(Number((100 * v).toFixed(1))) + '%' : v.toLocaleString(document.documentElement.lang, { maximumSignificantDigits: 4 }));
  if (s.chart && s.chart.canvas === cv) { s.chart.data.datasets.forEach((d, i) => { d.data = data[i].data; }); Object.assign(s.chart.options.scales.x, { min: lo, max: hi }); s.chart.options.scales.x.title.text = a.name; s.chart.update('none'); return; }
  s.chart?.destroy();
  s.chart = new Chart(cv, { type: 'line', data: { datasets: data }, options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: m.lines.length > 1 ? legendStyle(11) : { display: false }, tooltip: { callbacks: { title: i => `${a.name}: ${show(i[0].parsed.x)}`, label: i => `${i.dataset.label}: ${val(m.prob, i.parsed.y)}` } } },
    scales: { x: { ...axis(a.name, C.x), type: 'linear', min: lo, max: hi }, y: { ...axis(m.y, C.y), ...(m.prob ? { min: 0, max: 1 } : {}), ticks: { color: tickColor(), callback: fmtY } } } } });
}
function live(panel) {
  const s = st[panel], m = MODEL[panel](), e = $(`sim-${panel}`)?.querySelector('[data-now]'); if (!m || !e) return;
  const x = now(s), v = x.every(Number.isFinite) ? mainOf(m).f(x) : NaN;
  e.textContent = val(m.prob, v);
  s.xs.forEach((_, i) => { const r = $(`sim-r-${panel}-${i}`); if (r && Number.isFinite(x[i])) r.value = x[i]; });
  chart(panel); compare(panel);
}
function compare(panel) {
  const s = st[panel], m = MODEL[panel](), box = $(`sim-${panel}`).querySelector('[data-cmp]'), on = ['A', 'B'].filter(k => s[k]); if (!on.length) { box.innerHTML = ''; return; }
  const f = mainOf(m).f, y = on.map(k => f(s[k])), diff = y[1] - y[0], up = d => (d > 0 ? '+' : '');
  const gap = on.length < 2 ? '' : m.prob ? `${up(diff)}${dec((100 * diff).toFixed(1))} ${L('p.p.', 'pp')}` : `${up(diff)}${show(diff)}${y[0] ? ` (${up(diff / Math.abs(y[0]))}${dec((100 * diff / Math.abs(y[0])).toFixed(1))}%)` : ''}`;
  box.innerHTML = `<div class="tbl-wrap" style="margin-top:12px"><table class="data-table"><thead><tr><th></th>${on.map(k => `<th>${L('Cenário', 'Scenario')} ${k}</th>`).join('')}${gap ? `<th>${L('Diferença', 'Difference')} (B − A)</th>` : ''}</tr></thead><tbody>
    <tr><td><b>${esc(m.y)}</b></td>${y.map(v => `<td><b>${val(m.prob, v)}</b></td>`).join('')}${gap ? `<td><b>${gap}</b></td>` : ''}</tr>
    ${s.xs.map((v, i) => `<tr><td>${esc(v.name)}</td>${on.map(k => `<td>${show(s[k][i])}</td>`).join('')}${gap ? `<td>${s.A[i] === s.B[i] ? '=' : up(s.B[i] - s.A[i]) + show(s.B[i] - s.A[i])}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    <div class="base-row">${on.map(k => `<button type="button" class="btn-ghost" data-back="${k}">${L('Voltar ao', 'Back to')} ${k}</button>`).join('')}<button type="button" class="btn-ghost" data-back="">${L('Limpar cenários', 'Clear scenarios')}</button></div>
    ${gap ? `<p class="base-info">${L('Diferença entre dois valores previstos. O modelo mostra associação: mudar X no mundo real pode ter outro efeito.', 'Difference between two predicted values. The model shows association: changing X in the real world may have a different effect.')}</p>` : ''}`;
}
// Chamado a cada resultado novo: list são os X com faixa e valor médio; id(i) é o campo do X i
export function drawSim(panel, list, id, out) {
  const s = st[panel] ||= { axis: 0 }; $(`sim-${panel}`)?.remove(); s.chart?.destroy(); Object.assign(s, { xs: list, id, chart: null, A: null, B: null, axis: Math.min(s.axis, Math.max(0, list.length - 1)) });
  document.querySelectorAll(`[id^="sim-r-${panel}-"]`).forEach(e => e.remove());
  if (!list.length || !MODEL[panel]?.() || !list.every(x => x.hi > x.lo)) return;
  list.forEach((x, i) => { // o controle fica logo abaixo do campo
    const e = $(id(i)); if (!e) return; const r = document.createElement('input'), whole = Number.isInteger(x.lo) && Number.isInteger(x.hi) && Number.isInteger(x.mid);
    Object.assign(r, { type: 'range', id: `sim-r-${panel}-${i}`, className: 'sim-range', min: x.lo, max: x.hi, step: whole ? Math.max(1, Math.round((x.hi - x.lo) / 400)) : Number(((x.hi - x.lo) / 200).toPrecision(2)) }); r.value = e.value; r.setAttribute('aria-label', x.name);
    r.addEventListener('input', () => { e.value = Number(Number(r.value).toPrecision(8)); e.dispatchEvent(new Event('input', { bubbles: true })); });
    e.after(r);
  });
  const box = document.createElement('div'); box.id = `sim-${panel}`; box.className = 'sim'; out.after(box);
  box.innerHTML = `<div class="sim-top"><span>${esc(MODEL[panel]().y)} ≈ <b data-now></b></span>${list.length > 1 ? `<label class="base-f"><span>${L('No eixo do gráfico', 'On the chart axis')}</span><select data-axis>${list.map((x, i) => `<option value="${i}"${i === s.axis ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}</div>
    <div class="chart-wrap" style="height:240px"><canvas id="sim-c-${panel}"></canvas></div>
    <div class="base-row"><button type="button" class="btn-ghost" data-keep="A">${L('Guardar como cenário A', 'Keep as scenario A')}</button><button type="button" class="btn-ghost" data-keep="B">${L('Guardar como cenário B', 'Keep as scenario B')}</button></div><div data-cmp></div>`;
  box.addEventListener('change', e => { if (e.target.dataset.axis !== undefined) { s.axis = Number(e.target.value); chart(panel); } });
  box.addEventListener('click', e => {
    const d = e.target.closest('button')?.dataset; if (!d) return;
    if (d.keep) { const x = now(s); if (x.every(Number.isFinite)) { s[d.keep] = x; compare(panel); } }
    else if (d.back) { s[d.back].forEach((v, i) => { $(id(i)).value = v; }); $(id(0)).dispatchEvent(new Event('input', { bubbles: true })); }
    else if (d.back === '') { s.A = s.B = null; compare(panel); }
  });
  live(panel);
}
export const moveSim = panel => { if ($(`sim-${panel}`)) live(panel); };
