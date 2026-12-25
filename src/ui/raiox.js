// Raio-X da base e mapa de correlações, em Meus Dados. Contas no navegador (core/explorar.js): nenhum dado é enviado.
import { S } from './econometria.js';
import { hasBase } from './base.js';
import { isDateCol } from './datas.js';
import { describe, corrMatrix, pairs } from '../core/explorar.js';
import { showToast } from './notifications.js';
import { C, axis } from '../charts/baseChart.js';
import { esc, L } from '../core/utils.js';

const FEW = 8, MAX = 12, DOTS = 2000;
const st = { all: false, method: 'pearson', cols: null, pair: null, epoch: -1 };
let chart = null, memo = new Map(), stamp = '';
const label = c => S.labels?.[c] || c;
const lang = () => document.documentElement.lang || 'pt-BR';
const nf = v => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v !== 0 && (Math.abs(v) < 1e-4 || Math.abs(v) >= 1e12) ? v.toLocaleString(lang(), { notation: 'scientific', maximumFractionDigits: 2 }) : v.toLocaleString(lang(), Math.abs(v) >= 1e4 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4 }));
const r2 = v => v.toLocaleString(lang(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = v => v.toLocaleString(lang());
// Guarda as contas até a base mudar
function keep(key, f) {
  const now = `${S.epoch}|${S.rev}|${S.n}|${S.cols.length}`; if (now !== stamp) { memo = new Map(); stamp = now; }
  if (!memo.has(key)) memo.set(key, f());
  return memo.get(key);
}
export const isDate = c => keep(`d|${c}`, () => isDateCol({ name: c, type: S.types[c], values: S.data[c] }));
export const isId = c => /^id$|^id_|_id$/i.test(c);
const usable = () => S.cols.filter(c => S.types[c] === 'num' && !isDate(c) && !isId(c));

/* ───────── raio-X ───────── */
function bars({ lo, hi, counts }) {
  const top = Math.max(...counts), w = 200 / counts.length;
  return `<svg viewBox="0 0 200 48" preserveAspectRatio="none" role="img" aria-label="${L('Histograma de', 'Histogram from')} ${nf(lo)} ${L('a', 'to')} ${nf(hi)}">${counts.map((q, i) => { const h = q ? Math.max(1.5, q / top * 46) : 0; return `<rect x="${(i * w + 0.6).toFixed(2)}" y="${(48 - h).toFixed(2)}" width="${(w - 1.2).toFixed(2)}" height="${h.toFixed(2)}"/>`; }).join('')}</svg><div class="rx-ends"><span>${nf(lo)}</span><span>${nf(hi)}</span></div>`;
}
function card(c) {
  const d = keep(`c|${c}`, () => describe(S.data[c], S.types[c])), date = isDate(c), num = d.type === 'num';
  const warn = [d.missing && `${int(d.missing)} ${d.missing > 1 ? L('vazios', 'missing') : L('vazio', 'missing')}`, num && !date && !isId(c) && d.outliers && `${int(d.outliers)} ${d.outliers > 1 ? L('extremos', 'extreme values') : L('extremo', 'extreme value')}`, d.constant && L('valor único: não serve em modelos', 'single value: not usable in models')].filter(Boolean);
  const kind = date ? L('data', 'date') : num ? L('número', 'number') : L('texto', 'text');
  let body;
  if (!d.n) body = `<p class="base-info">${L('Coluna vazia.', 'Empty column.')}</p>`;
  else if (date) { const v = S.data[c].filter(x => x !== null && x !== ''); body = `<dl><dt>${L('Primeira linha', 'First row')}</dt><dd>${esc(v[0])}</dd><dt>${L('Última linha', 'Last row')}</dt><dd>${esc(v[v.length - 1])}</dd><dt>${L('Distintas', 'Distinct')}</dt><dd>${int(d.distinct)}</dd></dl>`; }
  else if (isId(c)) body = `<p class="base-info">${L('Identificação', 'Identifier')}: ${int(d.distinct)} ${L('valores distintos', 'distinct values')}</p>`;
  else if (num) body = `${bars(d.hist)}<dl><dt>${L('Média', 'Mean')}</dt><dd>${nf(d.mean)}</dd><dt>${L('Mediana', 'Median')}</dt><dd>${nf(d.median)}</dd><dt>${L('Desvio-padrão', 'Std. deviation')}</dt><dd>${nf(d.sd)}</dd></dl>`;
  else body = `<ul class="rx-top">${d.top.map(([t, q]) => `<li><span>${esc(t)}</span><b>${(100 * q / d.n).toLocaleString(lang(), { maximumFractionDigits: 0 })}%</b><i style="width:${(100 * q / d.n).toFixed(1)}%"></i></li>`).join('')}</ul>${d.distinct > d.top.length ? `<p class="base-info">${int(d.distinct)} ${L('valores distintos', 'distinct values')}</p>` : ''}`;
  return `<section class="rx-card" aria-label="${esc(label(c))}"><h4 title="${esc(label(c))}">${esc(label(c))}</h4><small>${kind} · ${int(d.n)} ${L('valores', 'values')}</small>${body}${warn.length ? `<p class="rx-warn">⚠ ${warn.join(' · ')}</p>` : ''}</section>`;
}
function xray() {
  const list = st.all ? S.cols : S.cols.slice(0, FEW);
  return `<div class="card"><div class="card-title">🔎 ${L('Raio-X da base', 'Dataset overview')}</div><div class="rx-grid">${list.map(card).join('')}</div>
    ${S.cols.length > FEW ? `<div class="base-row"><button type="button" class="btn-ghost" data-rx="all">${st.all ? L('Mostrar menos', 'Show fewer') : L(`Ver as ${S.cols.length} colunas`, `See all ${S.cols.length} columns`)}</button></div>` : ''}
    <p class="base-info">${L('Extremo: além de 1,5 vez a distância entre os quartis. Pode ser erro ou um caso real.', 'Extreme: beyond 1.5 times the distance between quartiles. It may be an error or a real case.')}</p></div>`;
}

/* ───────── mapa de correlações ───────── */
const strength = r => { const a = Math.abs(r); return a >= 0.8 ? L('forte', 'strong') : a >= 0.5 ? L('moderada', 'moderate') : a >= 0.2 ? L('fraca', 'weak') : L('quase nenhuma', 'almost none'); };
function map() {
  const all = usable(); if (all.length < 2) return '';
  const on = (st.cols || all.slice(0, MAX)).filter(c => all.includes(c)), m = on.length > 1 ? keep(`m|${st.method}|${on.join('|')}`, () => corrMatrix(on.map(c => S.data[c]), st.method)) : null;
  const cell = (y, i, x, j) => {
    const r = m.r[i][j]; if (i === j) return '<td class="rx-same">1</td>';
    if (r === null) return '<td class="rx-same">—</td>';
    const p = st.pair && st.pair[0] === x && st.pair[1] === y;
    return `<td><button type="button" data-rx="pair" data-x="${esc(x)}" data-y="${esc(y)}" aria-pressed="${!!p}" aria-label="${esc(label(y))} × ${esc(label(x))}: ${r2(r)}" style="background:rgba(${r < 0 ? '255,107,138' : '124,131,253'},${(Math.abs(r) * 0.6).toFixed(2)})">${r2(r)}</button></td>`;
  };
  const tab = (k, t) => `<button type="button" class="base-chip${st.method === k ? ' on' : ''}" aria-pressed="${st.method === k}" data-rx="method" data-m="${k}">${t}</button>`;
  return `<div class="card"><div class="card-title">🧭 ${L('Mapa de correlações', 'Correlation map')}</div>
    <p class="base-msg" style="margin:0 0 10px">${L('Quanto duas colunas andam juntas, de −1 a 1. Toque em um número para ver os pontos.', 'How much two columns move together, from −1 to 1. Tap a number to see the points.')}</p>
    <div class="base-x">${tab('pearson', L('Em linha reta (Pearson)', 'Straight line (Pearson)'))}${tab('spearman', L('Pela ordem (Spearman)', 'By rank (Spearman)'))}</div>
    ${all.length > MAX ? `<details class="rx-pick"${st.cols ? ' open' : ''}><summary>${L(`Colunas no mapa (${on.length} de ${all.length}, até ${MAX})`, `Columns in the map (${on.length} of ${all.length}, up to ${MAX})`)}</summary><div class="base-x">${all.map(c => `<button type="button" class="base-chip${on.includes(c) ? ' on' : ''}" aria-pressed="${on.includes(c)}" data-rx="col" data-c="${esc(c)}">${esc(label(c))}</button>`).join('')}</div></details>` : ''}
    ${m ? `<div class="rx-scroll" tabindex="0" role="region" aria-label="${L('Mapa de correlações', 'Correlation map')}"><table class="rx-map"><thead><tr><td></td>${on.map(c => `<th scope="col" title="${esc(label(c))}"><span>${esc(label(c))}</span></th>`).join('')}</tr></thead><tbody>${on.map((y, i) => `<tr><th scope="row" title="${esc(label(y))}"><span>${esc(label(y))}</span></th>${on.map((x, j) => cell(y, i, x, j)).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="base-msg">${L('Escolha ao menos duas colunas.', 'Choose at least two columns.')}</p>`}
    ${m && st.pair ? detail(on, m) : ''}
    <p class="base-info">${L('Correlação não é causa. Linhas com vazio em uma das duas colunas ficam fora daquele par.', 'Correlation is not causation. Rows with a missing value in either column are left out of that pair.')}</p></div>`;
}
function detail(on, m) {
  const [x, y] = st.pair, i = on.indexOf(y), j = on.indexOf(x); if (i < 0 || j < 0 || m.r[i][j] === null) return '';
  const r = m.r[i][j], n = m.n[i][j];
  return `<div class="rx-pair"><p><b>${esc(label(y))} × ${esc(label(x))}</b>: r = ${r2(r)}, ${L('relação', 'relationship')} ${strength(r)}${Math.abs(r) >= 0.2 ? (r > 0 ? L(', na mesma direção', ', same direction') : L(', em direções opostas', ', opposite directions')) : ''}. ${int(n)} ${L('linhas', 'rows')}.${n > DOTS ? L(` O gráfico mostra ${int(DOTS)} pontos espalhados pela base.`, ` The chart shows ${int(DOTS)} points spread across the dataset.`) : ''}</p>
    <div class="chart-wrap" style="height:260px"><canvas id="rx-chart"></canvas></div>
    <div class="base-row"><button type="button" class="btn-primary" data-rx="open">${L('Abrir regressão', 'Open regression')}</button><button type="button" class="btn-ghost" data-rx="close">${L('Fechar', 'Close')}</button></div></div>`;
}
function scatter() {
  const cv = document.getElementById('rx-chart'); if (!cv || !window.Chart) return;
  const [x, y] = st.pair, [a, b] = pairs(S.data[x], S.data[y]), step = Math.max(1, a.length / DOTS), data = [];
  for (let k = 0; Math.floor(k) < a.length && data.length < DOTS; k += step) data.push({ x: a[Math.floor(k)], y: b[Math.floor(k)] });
  chart = new Chart(cv, { type: 'scatter', data: { datasets: [{ label: L('Dados', 'Data'), data, backgroundColor: C.scatter, pointRadius: data.length > 400 ? 2.5 : 4 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { x: axis(label(x), C.x), y: axis(label(y), C.y) } } });
}

export function drawRaioX(box) {
  if (chart) { chart.destroy(); chart = null; }
  if (!box) return;
  if (!hasBase()) { box.innerHTML = ''; return; }
  if (st.epoch !== S.epoch) Object.assign(st, { all: false, cols: null, pair: null, epoch: S.epoch });
  box.innerHTML = xray() + map();
  if (st.pair) scatter();
}
// open(x, y): leva o par para a regressão linear
export function initRaioX(root, open) {
  const again = sel => { const box = document.getElementById('md-raiox'), side = box.querySelector('.rx-scroll')?.scrollLeft || 0; drawRaioX(box); const s = box.querySelector('.rx-scroll'); if (s) s.scrollLeft = side; box.querySelector(sel)?.focus({ preventScroll: true }); };
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-rx]'); if (!b) return; const d = b.dataset, q = CSS.escape;
    if (d.rx === 'all') { st.all = !st.all; again('[data-rx=all]'); }
    else if (d.rx === 'method') { st.method = d.m; const go = () => again(`[data-m=${d.m}]`); if (S.n > 20000) { showToast(L('Calculando…', 'Calculating…'), 'info'); setTimeout(go, 60); } else go(); }
    else if (d.rx === 'col') {
      const all = usable(), on = (st.cols || all.slice(0, MAX)).filter(c => all.includes(c));
      if (!on.includes(d.c) && on.length >= MAX) return;
      st.cols = on.includes(d.c) ? on.filter(c => c !== d.c) : all.filter(c => on.includes(c) || c === d.c); again(`[data-c="${q(d.c)}"]`);
    } else if (d.rx === 'pair') { st.pair = [d.x, d.y]; again(`[data-x="${q(d.x)}"][data-y="${q(d.y)}"]`); root.querySelector('.rx-pair')?.scrollIntoView({ block: 'nearest' }); }
    else if (d.rx === 'close') { st.pair = null; again('[data-rx=pair]'); }
    else if (d.rx === 'open') open(...st.pair);
  });
}
