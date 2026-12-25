// Previsão rápida: já vem com os valores médios, refaz a conta ao digitar e avisa quando o X sai do que os dados mostram.
import { TABLES } from './rascunho.js';
import { rrRunPrediction } from '../regressions/regularizedRegression.js';
import { drawSim, moveSim } from './simulador.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
// painel: função, resultado, entrada do X número i, e se o intervalo separa média e caso novo
const P = {
  nova: ['runPrediction', 'pred-result', () => 'pred-x', true], multipla: ['runMultiplePrediction', 'm-pred-result', i => `m-px-${i}`, true], logistica: ['runLogisticPrediction', 'lg-pred-result', i => `lg-px-${i}`],
  polinomial: ['poRunPrediction', 'po-pred-result', () => 'po-pred-x'], quantilica: ['qrRunPrediction', 'qr-pred-result', () => 'qr-pred-x'], regularizada: ['rrRunPrediction', 'rr-pred-result', i => `rr-px-${i}`],
};
const xs = {}; // por painel: [{ name, lo, hi, mid }]

function names(panel, k) {
  if (panel === 'multipla' || panel === 'logistica') return [...document.querySelectorAll(`#${panel === 'multipla' ? 'm' : 'lg'}-var-list .var-chip`)].map(c => c.firstChild.textContent.trim().replace(/^X\d+: /, ''));
  const x = $({ nova: 'label-x', polinomial: 'po-label-x', quantilica: 'qr-label-x', regularizada: 'rr-label-x' }[panel]).value || 'X';
  return panel === 'regularizada' && k > 1 ? [x, ...window.rrGetExtras()] : [x];
}
function read(panel) {
  const rows = [...$(TABLES[panel][0][0]).children].map(r => [...r.querySelectorAll('input')].map(i => (i.value.trim() === '' ? NaN : Number(i.value)))).filter(r => r.length > 1 && r.every(Number.isFinite));
  if (!rows.length) return [];
  const k = rows[0].length - 1, n = names(panel, k);
  return Array.from({ length: k }, (_, j) => {
    const v = rows.map(r => r[j]), lo = v.reduce((a, b) => Math.min(a, b)), hi = v.reduce((a, b) => Math.max(a, b)), whole = v.every(Number.isInteger), m = v.reduce((a, b) => a + b, 0) / v.length;
    return { name: n[j] || `X${j + 1}`, lo, hi, mid: whole ? Math.round(m) : Number(m.toPrecision(4)) };
  });
}
const show = v => Number(v.toPrecision(6)).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 6 });

const seen = x => L(`Nos dados: de ${show(x.lo)} a ${show(x.hi)}`, `In the data: ${show(x.lo)} to ${show(x.hi)}`);

function prepare(panel) {
  const [, out, id] = P[panel], list = xs[panel] = read(panel);
  if (panel === 'regularizada') $('rr-pred-inputs').innerHTML = list.map((x, i) => `<div class="field-group"><label class="field-label" for="rr-px-${i}">${esc(x.name)}</label><input class="data-input" type="number" step="any" id="rr-px-${i}" style="width:100%"></div>`).join('');
  list.forEach((x, i) => {
    const e = $(id(i)); if (!e) return;
    const v = parseFloat(e.value);
    if (!(v >= x.lo && v <= x.hi)) e.value = x.mid; // vazio, ou valor de outra base
    let h = e.parentElement.querySelector('.pred-hint');
    if (!h) { h = document.createElement('div'); h.className = 'pred-hint'; e.after(h); }
    h.textContent = seen(x);
  });
  const box = $(out); box.style.display = 'none'; box.innerHTML = ''; // a previsão anterior era de outro ajuste
  drawSim(panel, list, id, box);
}
function note(panel) {
  const [, out, id, both] = P[panel], box = $(out);
  box.querySelectorAll('.pred-note').forEach(e => e.remove());
  if (!box.firstElementChild) return;
  const off = (xs[panel] || []).map((x, i) => ({ ...x, v: parseFloat($(id(i))?.value) })).filter(x => x.v < x.lo || x.v > x.hi), t = [];
  if (off.length) t.push(`<div class="pred-note pred-out">⚠️ ${L('Fora do que os dados mostram', 'Outside what the data show')}: ${off.map(x => `<b>${esc(x.name)}</b> (${show(x.lo)} ${L('a', 'to')} ${show(x.hi)})`).join(', ')}. ${L('Trate a previsão como palpite.', 'Treat the prediction as a guess.')}</div>`);
  if (both) t.push(`<div class="pred-note">${L('Para um caso novo, use o IP. O IC vale para a média de muitos casos iguais.', 'For a new case, use the PI. The CI applies to the average of many equal cases.')}</div>`);
  if (panel === 'logistica' && box.textContent.includes('95%')) t.push(`<div class="pred-note">${L('O intervalo é a margem de erro da probabilidade.', 'The interval is the margin of error of the probability.')}</div>`);
  if (panel === 'regularizada') t.push(`<div class="pred-note">${L('Erro típico: tamanho médio do erro em linhas fora do ajuste. Não é um intervalo de 95%.', 'Typical error: usual error size on rows left out of the fit. It is not a 95% interval.')}</div>`);
  box.firstElementChild.insertAdjacentHTML('beforeend', t.join(''));
}

export function initPrevisao() {
  window.rrRunPrediction = rrRunPrediction;
  for (const [panel, [fn, out]] of Object.entries(P)) {
    const run = window[fn];
    window[fn] = async () => { await run(); if ($(out).style.display !== 'none') note(panel); };
    let t = null;
    $(`panel-${panel}`).addEventListener('input', e => {
      if (!xs[panel]?.length || !xs[panel].some((_, i) => P[panel][2](i) === e.target.id)) return;
      moveSim(panel); clearTimeout(t);
      t = setTimeout(() => { if (xs[panel].every((_, i) => Number.isFinite(parseFloat($(P[panel][2](i))?.value)))) window[fn](); }, 350);
    });
    $(`panel-${panel}`).addEventListener('change', e => { if (/pred-conf$/.test(e.target.id) && $(out).style.display !== 'none') window[fn](); });
  }
  // Troca de idioma: refaz os avisos e a previsão que estiver na tela
  window.addEventListener('slope:lang', () => {
    for (const [panel, [fn, out, id]] of Object.entries(P)) {
      if (!xs[panel]?.length) continue;
      xs[panel].forEach((x, i) => { const h = $(id(i))?.parentElement.querySelector('.pred-hint'); if (h) h.textContent = seen(x); });
      drawSim(panel, xs[panel], id, $(out));
      if ($(out).style.display !== 'none' && $(out).firstElementChild) window[fn]();
    }
  });
  document.addEventListener('slope:result', () => setTimeout(() => { const p = document.querySelector('.panel.active')?.id.slice(6); if (P[p]) prepare(p); }));
}
