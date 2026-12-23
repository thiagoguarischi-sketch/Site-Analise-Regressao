// Regressão descontínua (corte) e pareamento de tratados com não tratados parecidos.
// Cálculo no servidor (/api/econometria/rd e /match); aqui só a interface.

import { dec } from '../core/utils.js';
import { note } from './conclusaoEco.js';
import { axis, chartBase, colors, rgba } from './leitura.js';

const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fin = Number.isFinite, num = (x) => x.toLocaleString(document.documentElement.lang || 'pt-BR');
const nf = (x, d = 4) => (!fin(x) ? '–' : x !== 0 && (Math.abs(x) < 1e-4 || Math.abs(x) >= 1e7) ? dec(x.toExponential(2)) : dec(x.toFixed(Math.abs(x) >= 1000 ? 1 : d)));
const pf = (p) => (!fin(p) ? '–' : p < 0.001 ? dec('<0.001') : dec(p.toFixed(3))), st = (p) => (!fin(p) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');
const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`, ci = (r) => `[${nf(r.lo)}; ${nf(r.hi)}]`;

export const CAUSAL_SOURCES = [['#ca-rd-out', 'Regressão descontínua', 'rd'], ['#ca-pm-out', 'Pareamento', 'pm']];
export const CAUSAL_CSS = `
.ca-covs{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;max-height:120px;overflow:auto}
.ca-covs button{background:var(--bg3);border:1px solid var(--brd2);border-radius:8px;color:var(--txt2);padding:4px 10px;font:12.5px ui-monospace,Consolas,monospace;cursor:pointer}
.ca-covs button[aria-pressed=true]{border-color:var(--x);color:var(--txt);background:rgba(124,131,253,.18)}.ca-covs button[aria-pressed=true]::before{content:'✓ ';color:var(--x)}
.ca-pane[hidden]{display:none}`;
export const METHODS = { nn: 'Vizinho mais próximo', ps: 'Escore de propensão', ipw: 'Ponderação pelo escore (IPW)', aipw: 'Duplamente robusto' };

let C, R0, last = {}, charts = {}, picks = { rd: new Set(), pm: new Set() }, pane = 'rd';
const drawAll = (key, list) => { (charts[key] || []).forEach((c) => c?.destroy()); charts[key] = typeof Chart === 'undefined' ? [] : list.filter(([id]) => $(id)).map(([id, cfg]) => new Chart($(id), cfg)); };

/* ───────── exemplos ───────── */
function rng(s) { const u = () => (s = (s * 16807) % 2147483647) / 2147483647; return { u, n: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) }; }
function exampleRD() { // bolsa para quem tira 60 ou mais
  const { u, n } = rng(41), rows = [['nota', 'bolsa', 'salario', 'idade', 'escola']];
  for (let i = 0; i < 1500; i++) { const x = Math.min(100, Math.max(0, 58 + 15 * n())), b = u() < (x >= 60 ? 0.85 : 0.1) ? 1 : 0; rows.push([+x.toFixed(2), b, +(1800 + 14 * x + 420 * b + 260 * n()).toFixed(0), Math.round(18 + 3 * u()), u() < 0.6 ? 'publica' : 'privada']); }
  return rows;
}
function examplePM() { // curso feito por quem já tinha mais estudo
  const { u, n } = rng(77), rows = [['curso', 'salario', 'idade', 'estudo', 'regiao']];
  for (let i = 0; i < 900; i++) { const e = Math.round(Math.min(16, Math.max(2, 9 + 3 * n()))), a = Math.round(25 + 25 * u()), g = ['norte', 'sul', 'leste'][Math.floor(3 * u())], d = u() < 1 / (1 + Math.exp(-(-4.2 + 0.28 * e + 0.02 * a + (g === 'sul' ? 0.6 : 0)))) ? 1 : 0; rows.push([d, +(600 + 130 * e + 9 * a + (g === 'sul' ? 250 : 0) + 200 * d + 300 * n()).toFixed(0), a, e, g]); }
  return rows;
}

/* ───────── formulários ───────── */
function skeleton() {
  const adv = (id, html) => `<details style="margin-top:12px" id="${id}"><summary>Opções</summary><div class="eco-grid2" style="margin-top:10px">${html}</div></details>`;
  return `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✂️</div><span>Corte e pareamento</span></div>
    <div class="eco-row"><button type="button" class="btn-primary" data-ca="pane" data-k="rd" aria-pressed="true">Regressão descontínua</button><button type="button" class="btn-ghost" data-ca="pane" data-k="pm" aria-pressed="false">Pareamento</button></div>
    <div class="ca-pane" id="ca-rd" style="margin-top:14px">
      <div class="eco-note" style="margin:0 0 10px">Use quando uma nota ou limite decide quem recebe o tratamento. Compara quem ficou logo acima com quem ficou logo abaixo do corte.</div>
      <div class="eco-row"><button type="button" class="btn-ghost" data-ca="ex-rd">Usar exemplo</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
      <div class="eco-grid2" style="margin-top:12px">
        <label class="f">Resultado (Y)<select id="ca-rd-y"></select></label>
        <label class="f">Variável do corte<select id="ca-rd-x"></select></label>
        <label class="f">Valor do corte<input type="text" inputmode="decimal" id="ca-rd-c" placeholder="ex.: 60"></label>
        <label class="f">Quem recebe o tratamento<select id="ca-rd-side"><option value="above">Do corte para cima</option><option value="below">Do corte para baixo</option></select></label></div>
      ${adv('ca-rd-adv', `<label class="f">Tratamento recebido (se o corte não decide sozinho)<select id="ca-rd-t"></select></label>
        <label class="f">Janela em torno do corte<input type="text" inputmode="decimal" id="ca-rd-h" placeholder="automática"></label>
        <label class="f">Ajuste em cada lado<select id="ca-rd-p"><option value="1">Reta</option><option value="2">Curva (quadrática)</option></select></label>
        <label class="f">Peso das linhas<select id="ca-rd-k"><option value="triangular">Maior perto do corte</option><option value="epanechnikov">Epanechnikov</option><option value="uniforme">Igual para todas</option></select></label>
        <label class="f">Cluster<select id="ca-rd-cl"></select></label>`)}
      <h4 class="eco-h" style="font-size:12px;margin-top:14px">Características para checar (não deveriam saltar no corte)</h4><div class="ca-covs" id="ca-rd-covs"></div>
      <div class="eco-row" style="margin-top:14px"><button type="button" class="btn-primary" data-ca="run-rd">Estimar</button></div></div>
    <div class="ca-pane" id="ca-pm" style="margin-top:14px" hidden>
      <div class="eco-note" style="margin:0 0 10px">Use quando os grupos já eram diferentes antes. Compara cada tratado com não tratados parecidos nas características que você escolher.</div>
      <div class="eco-row"><button type="button" class="btn-ghost" data-ca="ex-pm">Usar exemplo</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
      <div class="eco-grid2" style="margin-top:12px">
        <label class="f">Resultado (Y)<select id="ca-pm-y"></select></label>
        <label class="f">Tratamento<select id="ca-pm-d"></select></label>
        <label class="f" id="ca-pm-lvw">Quem é o tratado<select id="ca-pm-lv"></select></label>
        <label class="f">Método<select id="ca-pm-m">${Object.entries(METHODS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="f">Efeito<select id="ca-pm-e"><option value="att">Em quem recebeu (ATT)</option><option value="ate">Em todos (ATE)</option></select></label></div>
      <h4 class="eco-h" style="font-size:12px;margin-top:14px">Características para parear</h4><div class="ca-covs" id="ca-pm-covs"></div>
      ${adv('ca-pm-adv', `<label class="f" data-for="nn ps">Vizinhos por linha<input type="text" inputmode="numeric" id="ca-pm-k" value="1"></label>
        <label class="f" data-for="ps">Distância máxima do escore<input type="text" inputmode="decimal" id="ca-pm-cal" placeholder="sem limite"></label>
        <label class="f">Tirar escores nas pontas<input type="text" inputmode="decimal" id="ca-pm-tr" placeholder="ex.: 0,05"></label>
        <label class="f" data-for="nn" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="ca-pm-adj" checked> <span>Corrigir diferenças que sobram no par</span></label>`)}
      <div class="eco-row" style="margin-top:14px"><button type="button" class="btn-primary" data-ca="run-pm">Estimar</button></div></div></div>
  <div id="ca-rd-res" class="ca-pane"><div id="ca-rd-out"></div></div><div id="ca-pm-res" class="ca-pane" hidden><div id="ca-pm-out"></div></div>`;
}
const val = (id) => $(id, R0).value;
function options(id, list, none, guess) {
  const e = $(id, R0), prev = e.value; e.innerHTML = (none ? `<option value="">${none}</option>` : '') + list.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (prev && list.includes(prev)) e.value = prev; else if (guess) { const g = list.find((c) => guess.test(c)); if (g) e.value = g; }
}
function levels(c) { const S = C.getS(), u = new Set(); for (const v of S.data[c] || []) { if (v !== null && v !== '') u.add(v); if (u.size > 2) break; } return [...u]; }
function refresh() {
  const S = C.getS(), nums = S.cols.filter((c) => S.types[c] === 'num'), two = S.cols.filter((c) => levels(c).length === 2);
  options('#ca-rd-y', nums, 'escolher', /^y$|resultado|outcome|salario|renda/i); options('#ca-rd-x', nums, 'escolher', /nota|score|corte|running|pontu/i); options('#ca-rd-t', nums, 'o corte decide sozinho'); options('#ca-rd-cl', S.cols, 'nenhum');
  options('#ca-pm-y', nums, 'escolher', /^y$|resultado|outcome|salario|renda/i); options('#ca-pm-d', two, 'escolher', /trat|treat|curso|programa|bolsa/i);
  sync();
}
function sync() {
  const S = C.getS(), chips = (key, box, not) => { for (const c of [...picks[key]]) if (!S.cols.includes(c)) picks[key].delete(c); $(box, R0).innerHTML = S.cols.filter((c) => !not.includes(c)).map((c) => `<button type="button" data-ca="cov" data-k="${key}" data-c="${esc(c)}" aria-pressed="${picks[key].has(c)}">${esc(c)}</button>`).join('') || '<span class="eb-hint">Carregue uma base em Dados.</span>'; };
  chips('rd', '#ca-rd-covs', [val('#ca-rd-y'), val('#ca-rd-x'), val('#ca-rd-t')]); chips('pm', '#ca-pm-covs', [val('#ca-pm-y'), val('#ca-pm-d')]);
  const lv = levels(val('#ca-pm-d')).sort((a, b) => (typeof a === 'number' ? a - b : String(a).localeCompare(String(b)))), plain = lv.length === 2 && lv[0] === 0 && lv[1] === 1, sel = $('#ca-pm-lv', R0), prev = sel.value;
  $('#ca-pm-lvw', R0).style.display = plain || lv.length !== 2 ? 'none' : ''; sel.innerHTML = lv.map((v) => `<option>${esc(v)}</option>`).join(''); sel.value = lv.map(String).includes(prev) ? prev : String(lv.find((v) => /^(sim|yes|s|y|true|tratad|treated)/i.test(v)) ?? lv[1] ?? '');
  const m = val('#ca-pm-m'); R0.querySelectorAll('[data-for]').forEach((e) => { e.style.display = e.dataset.for.split(' ').includes(m) ? '' : 'none'; });
}
function show(k) {
  pane = k; R0.querySelectorAll('[data-ca=pane]').forEach((b) => { const on = b.dataset.k === k; b.setAttribute('aria-pressed', on); b.classList.toggle('btn-primary', on); b.classList.toggle('btn-ghost', !on); });
  for (const p of ['rd', 'pm']) { $(`#ca-${p}`, R0).hidden = p !== k; $(`#ca-${p}-res`, R0).hidden = p !== k; }
}
async function run(k, path, params, cols, draw) {
  const out = $(`#ca-${k}-out`, R0); if (!C.getS().cols.length) { C.toast('Carregue dados primeiro.', 'err'); return; }
  out.innerHTML = '<div class="eco-note">Estimando…</div>'; last[k] = null;
  try { const r = await C.api(path, { dados: { columns: C.columnsPayload([...new Set(cols.filter(Boolean))]) }, params }); last[k] = r; draw(out, r); note(out, k, r); } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
}
const foot = (k) => `<div class="eco-row" style="margin-top:14px"><button type="button" class="btn-primary" data-ca="add" data-k="${k}">Adicionar à tabela comparativa</button><button type="button" class="btn-ghost" data-ca="stata" data-k="${k}">Script Stata</button><button type="button" class="btn-ghost" data-ca="r" data-k="${k}">Script R</button></div>`;
const warns = (r) => r.warnings.map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('');

/* ───────── regressão descontínua ───────── */
function runRD() {
  const v = { y: val('#ca-rd-y'), x: val('#ca-rd-x'), fuzzy: val('#ca-rd-t'), cluster: val('#ca-rd-cl') }, covs = [...picks.rd].filter((c) => ![v.y, v.x, v.fuzzy].includes(c));
  run('rd', '/rd', { ...v, cutoff: val('#ca-rd-c'), side: val('#ca-rd-side'), h: val('#ca-rd-h'), p: Number(val('#ca-rd-p')), kernel: val('#ca-rd-k'), covs }, [v.y, v.x, v.fuzzy, v.cluster, ...covs], drawRD);
}
function drawRD(out, r) {
  const row = (l, a) => `<tr><td>${l}</td><td>${nf(a.est)}<i class="st">${st(a.p)}</i></td><td>${nf(a.se)}</td><td>${fin(a.z) ? dec(a.z.toFixed(2)) : '–'}</td><td>${pf(a.p)}</td><td>${ci(a)}</td></tr>`, head = '<th>Coef.</th><th>Erro-padrão</th><th>z</th><th>p-valor</th><th>IC 95%</th>';
  const ok = (p, a, b) => (!fin(p) ? '–' : p < 0.05 ? a : b), D = r.density;
  const checks = [...(D ? [`<tr><td>Acúmulo de linhas perto do corte</td><td>t = ${fin(D.t) ? dec(D.t.toFixed(2)) : '–'}</td><td>${pf(D.p)}</td><td style="text-align:left">${ok(D.p, 'As linhas se acumulam de um lado: pode haver manipulação da nota.', 'Sem sinal de manipulação.')}</td></tr>`] : []),
    ...r.placebo.map((b) => `<tr><td><span>Corte falso em</span> ${nf(b.cutoff, 2)}</td><td>${nf(b.conv.est)}</td><td>${pf(b.rob.p)}</td><td style="text-align:left">${ok(b.rob.p, 'Há salto onde não deveria: desconfie do resultado.', 'Sem salto, como esperado.')}</td></tr>`),
    ...r.balance.map((b) => `<tr><td class="mono">${esc(b.name)}</td><td>${b.h ? nf(b.conv.est) : '–'}</td><td>${b.h ? pf(b.rob.p) : '–'}</td><td style="text-align:left">${b.h ? ok(b.rob.p, 'Salta no corte: os lados não são comparáveis nela.', 'Não salta no corte.') : 'Não foi possível calcular.'}</td></tr>`)];
  out.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span><span>${r.fuzzy ? 'Regressão descontínua difusa' : 'Regressão descontínua'}</span> — <span class="mono">${esc(r.y)}</span></span></div>
    <div class="eco-kpis">${kp('Efeito no corte', `${nf(r.conv.est)}<i class="st">${st(r.rob.p)}</i>`)}${kp('IC 95% robusto', ci(r.rob))}${kp('p-valor robusto', pf(r.rob.p))}${kp('Janela', `± ${nf(r.h, 3)} <small>${r.auto ? 'automática' : 'escolhida'}</small>`)}${kp('Linhas na janela', `${num(r.n_h[0])} + ${num(r.n_h[1])} <small>de ${num(r.n)}</small>`)}</div>${warns(r)}
    <div class="pe-cv big"><canvas id="ca-rd-c1" role="img" aria-label="Resultado em torno do corte"></canvas></div><div class="eco-note" style="font-size:12px">Pontos: médias em faixas iguais. Linhas: ajuste dentro da janela.</div>
    <div class="eco-scroll" style="max-height:none;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Estimativa</th>${head}</tr></thead><tbody>${row('Convencional', r.conv)}${row('Robusta (com correção de viés)', r.rob)}${r.first ? row('Salto na chance de tratamento', r.first.conv) : ''}</tbody></table></div>
    <div class="eco-note" style="font-size:12px"><span>Use o efeito convencional com o intervalo e o p-valor robustos.</span> <span>${r.fuzzy ? 'O efeito vale para quem só recebeu o tratamento por causa do corte.' : 'O efeito vale para quem está perto do corte, não para todos.'}</span></div>
    <h4 class="eco-h">Dá para confiar?</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Checagem</th><th>Salto</th><th>p-valor</th><th style="text-align:left">Leitura</th></tr></thead><tbody>${checks.join('')}</tbody></table></div>
    <h4 class="eco-h">Muda com a janela?</h4><div class="pe-cv"><canvas id="ca-rd-c2" role="img" aria-label="Efeito em outras janelas"></canvas></div><div class="eco-note" style="font-size:12px">Efeito e intervalo robusto para janelas menores e maiores. O ideal é um resultado estável.</div>
    <details data-tela><summary>Ver em tabela</summary><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Janela</th><th>Linhas</th><th>Efeito</th><th>IC 95% robusto</th></tr></thead><tbody>${r.sensitivity.map((s) => `<tr><td>± ${nf(s.h, 3)}</td><td>${num(s.n_h[0] + s.n_h[1])}</td><td>${nf(s.conv.est)}</td><td>${ci(s.rob)}</td></tr>`).join('')}</tbody></table></div></details>${foot('rd')}</div>`;
  const c = colors(), P = r.plot, a = c.ser[0], b = c.ser[1], ys = [...P.bins.map((k) => k.y), ...P.left.map((k) => k.y), ...P.right.map((k) => k.y)], y0 = Math.min(...ys), y1 = Math.max(...ys), g = (y1 - y0) * 0.06 || 1;
  const T = 'Lado do tratamento', N = 'Outro lado', pts = (s) => P.bins.filter((k) => k.side === s).map((k) => ({ x: k.x, y: k.y, n: k.n })), ln = (d, h) => ({ aux: 1, data: d, showLine: true, borderColor: h, borderWidth: 2.5, pointRadius: 0 });
  const tip = { title: () => '', label: (i) => `${r.x} ${nf(i.raw.x, 2)} · ${r.y} ${nf(i.raw.y, 3)} (n = ${i.raw.n})` };
  drawAll('rd', [['#ca-rd-c1', { type: 'scatter', data: { datasets: [{ aux: 1, data: [{ x: r.cutoff, y: y0 - g }, { x: r.cutoff, y: y1 + g }], showLine: true, borderColor: c.ref, borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0 }, { label: N, data: pts(-1), backgroundColor: rgba(b, 0.7), borderWidth: 0, pointRadius: 4 }, { label: T, data: pts(1), backgroundColor: rgba(a, 0.7), borderWidth: 0, pointRadius: 4 }, ln(P.left, b), ln(P.right, a)] }, options: dots(chartBase(c, axis(c, r.x), axis(c, r.y), true, tip)) }],
    ['#ca-rd-c2', { type: 'scatter', data: { datasets: [{ aux: 1, data: [{ x: 0, y: 0 }, { x: r.sensitivity[r.sensitivity.length - 1].h * 1.05, y: 0 }], showLine: true, borderColor: c.ref, borderWidth: 1.5, pointRadius: 0 }, ...r.sensitivity.map((s) => ({ aux: 1, data: [{ x: s.h, y: s.rob.lo }, { x: s.h, y: s.rob.hi }], showLine: true, borderColor: a, borderWidth: s.k === 1 ? 3 : 1.5, pointRadius: 0 })), { data: r.sensitivity.map((s) => ({ x: s.h, y: s.conv.est, s })), backgroundColor: a, borderWidth: 0, pointRadius: r.sensitivity.map((s) => (s.k === 1 ? 6 : 4)) }] }, options: chartBase(c, axis(c, 'Janela', { min: 0 }), axis(c, 'Efeito'), false, { title: () => '', label: (i) => `± ${nf(i.raw.x, 3)}: ${nf(i.raw.y)} ${ci(i.raw.s.rob)}` }) }]]);
}
const dots = (o) => { o.plugins.legend.labels.usePointStyle = true; o.plugins.legend.labels.boxHeight = 7; return o; };

/* ───────── pareamento ───────── */
function runPM() {
  const y = val('#ca-pm-y'), d = val('#ca-pm-d'), covs = [...picks.pm].filter((c) => c !== y && c !== d);
  run('pm', '/match', { y, d, covs, treated: val('#ca-pm-lv') || undefined, method: val('#ca-pm-m'), effect: val('#ca-pm-e'), k: Number(val('#ca-pm-k')), caliper: val('#ca-pm-m') === 'ps' ? val('#ca-pm-cal') : '', trim: val('#ca-pm-tr'), adjust: $('#ca-pm-adj', R0).checked }, [y, d, ...covs], drawPM);
}
function drawPM(out, r) {
  const B = r.balance, worst = (k) => Math.max(...B.map((b) => (fin(b[k]) ? Math.abs(b[k]) : 0))), nn = r.method === 'nn' || r.method === 'ps';
  out.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span><span>${METHODS[r.method]}</span> — <span class="mono">${esc(r.y)}</span></span></div>
    <div class="eco-kpis">${kp(r.effect === 'att' ? 'Efeito em quem recebeu' : 'Efeito médio em todos', `${nf(r.est)}<i class="st">${st(r.p)}</i>`)}${kp('IC 95%', ci(r))}${kp('p-valor', pf(r.p))}${kp('Diferença sem parear', nf(r.raw))}${kp('Tratados e não tratados', `${num(r.n_treated)} e ${num(r.n_control)}`)}</div>${warns(r)}
    <details class="eco-extra"><summary>Mais estatísticas</summary><div class="eco-kpis">${kp('Erro-padrão', nf(r.se))}${kp('z', fin(r.z) ? dec(r.z.toFixed(2)) : '–')}${nn ? kp('Vizinhos por linha', r.k) + kp('Linhas usadas como par', num(r.partners)) + kp('Maior reuso de uma linha', nf(r.reused, 1)) : ''}${kp('Amostra efetiva', `${num(Math.round(r.ess[0]))} e ${num(Math.round(r.ess[1]))}`)}${r.score ? kp('AUC do escore', nf(r.score.auc, 3)) : ''}${r.missing ? kp('Linhas com valor faltante', num(r.missing)) : ''}</div></details>
    <h4 class="eco-h">Os grupos ficaram parecidos?</h4><div class="pe-grid" style="margin-top:4px"><div class="pe-fig"><div class="eco-note">Diferença padronizada entre os grupos. O ideal é ficar dentro de ±0.1.</div><div class="pe-cv" style="height:${Math.max(180, 70 + 26 * Math.min(B.length, 20))}px"><canvas id="ca-pm-c1" role="img" aria-label="Diferença entre os grupos antes e depois"></canvas></div></div>${r.overlap ? '<div class="pe-fig"><div class="eco-note">Chance estimada de receber o tratamento. Sem sobreposição, não há com quem comparar.</div><div class="pe-cv"><canvas id="ca-pm-c2" role="img" aria-label="Escore de propensão nos dois grupos"></canvas></div></div>' : ''}</div>
    <div class="eco-scroll" style="max-height:none;margin-top:12px"><table class="eco-tbl"><thead><tr><th>Característica</th><th>Média dos tratados</th><th>Média dos demais</th><th>Diferença antes</th><th>Diferença depois</th><th>Razão de variâncias</th></tr></thead><tbody>${B.map((b) => `<tr><td class="mono">${esc(b.name)}</td><td>${nf(b.treated, 3)}</td><td>${nf(b.control, 3)}</td><td>${nf(b.before, 3)}</td><td>${nf(b.after, 3)}</td><td>${nf(b.ratio_after, 2)}</td></tr>`).join('')}</tbody></table></div>
    <div class="eco-note" style="font-size:12px"><span>Maior diferença:</span> ${nf(worst('before'), 2)} → ${nf(worst('after'), 2)}. <span>O pareamento só resolve diferenças nas características escolhidas. O que não está nos dados continua podendo enviesar.</span>${r.method === 'ps' ? ' <span>O erro-padrão trata o escore como conhecido.</span>' : ''}</div>
    ${r.score ? `<details style="margin-top:10px"><summary>Modelo do escore (logit)</summary><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Coef.</th><th>Erro-padrão</th><th>p-valor</th></tr></thead><tbody>${r.score.coefs.map((c) => `<tr><td class="mono">${esc(c.name)}</td><td>${nf(c.coef)}<i class="st">${st(c.p)}</i></td><td>${nf(c.se)}</td><td>${pf(c.p)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}${foot('pm')}</div>`;
  const c = colors(), a = c.ser[0], b = c.ser[1], top = [...B].sort((i, j) => Math.abs(j.before) - Math.abs(i.before)).slice(0, 20), n = top.length, lim = Math.max(0.25, ...top.flatMap((t) => [Math.abs(t.before) || 0, Math.abs(t.after) || 0])) * 1.12, ref = (x) => ({ aux: 1, data: [{ x, y: -0.6 }, { x, y: n - 0.4 }], showLine: true, borderColor: c.ref, borderWidth: x ? 1 : 1.5, borderDash: x ? [4, 4] : [], pointRadius: 0 });
  const love = (k, l, h, more) => ({ label: l, data: top.map((t, i) => ({ x: t[k], y: n - 1 - i, t })).filter((q) => fin(q.x)), backgroundColor: h, borderColor: h, borderWidth: 2, pointRadius: 5, ...more });
  const list = [['#ca-pm-c1', { type: 'scatter', data: { datasets: [ref(0), ref(-0.1), ref(0.1), love('before', 'Antes', b, { pointStyle: 'triangle' }), love('after', 'Depois', a)] }, options: dots(chartBase(c, axis(c, 'Diferença padronizada', { min: -lim, max: lim }), { ...axis(c, ''), min: -0.6, max: n - 0.4, title: { display: false }, afterBuildTicks: (s) => { s.ticks = top.map((_, i) => ({ value: i })); }, ticks: { color: c.txt, autoSkip: false, callback: (v) => top[n - 1 - v]?.name ?? '' } }, true, { title: () => '', label: (i) => `${i.raw.t.name} · ${i.dataset.label}: ${nf(i.raw.x, 3)}` })) }]];
  if (r.overlap) list.push(['#ca-pm-c2', { type: 'bar', data: { labels: r.overlap.treated.map((_, i) => dec(((i + 0.5) / 20).toFixed(2))), datasets: [{ label: 'Tratados', data: r.overlap.treated.map((v) => 100 * v), backgroundColor: rgba(a, 0.75), borderRadius: 3, grouped: false, barPercentage: 0.95, categoryPercentage: 1 }, { label: 'Não tratados', data: r.overlap.control.map((v) => -100 * v), backgroundColor: rgba(b, 0.75), borderRadius: 3, grouped: false, barPercentage: 0.95, categoryPercentage: 1 }] }, options: { ...chartBase(c, axis(c, 'Escore de propensão', { grid: { display: false } }), axis(c, '% do grupo', { ticks: { color: c.txt, callback: (v) => Math.abs(v) } }), true, { label: (i) => `${i.dataset.label}: ${dec(Math.abs(i.raw).toFixed(1))}%` }), interaction: { mode: 'index', intersect: false } } }]);
  drawAll('pm', list);
}

/* ───────── tabela comparativa e scripts ───────── */
function record(k) {
  const r = last[k]; if (!r) return;
  if (k === 'rd') C.addModel({ formula: 'rd', depvar: r.y, n: r.n_h[0] + r.n_h[1], coefs: [{ name: 'Efeito no corte', coef: r.conv.est, se: r.rob.se, p: r.rob.p }], fe: [], cluster: r.cluster ? [{ name: r.cluster }] : [], se_type: r.cluster ? 'cluster' : 'rdnn', label: r.fuzzy ? 'Descontínua difusa' : 'Descontínua', r2: null, r2_adj: null, r2_within: null });
  else C.addModel({ formula: 'match', depvar: r.y, n: r.n, coefs: [{ name: r.effect === 'att' ? 'Efeito em quem recebeu' : 'Efeito médio em todos', coef: r.est, se: r.se, p: r.p }], fe: [], cluster: [], se_type: r.method === 'nn' || r.method === 'ps' ? 'ai' : 'sand', label: METHODS[r.method], r2: null, r2_adj: null, r2_within: null });
}
export function causalScript(k, kind, r, types) {
  const S = kind === 'stata', q = [], cat = (v) => types[v] === 'cat', L = [S ? '* Script gerado pelo Slope — reprodução das estimações' : '# Script gerado pelo Slope — reprodução das estimações'], code = (v) => { q.push(v); return `${v}_c`; };
  const load = S ? ['', 'import delimited "dados.csv", clear delimiter(",") varnames(1) case(preserve)', ''] : ['', 'df <- read.csv("dados.csv", stringsAsFactors = FALSE)', ''], body = [];
  if (k === 'rd') {
    const x = r.side === 'below' ? 'x_inv' : r.x, c = r.side === 'below' ? -r.cutoff : r.cutoff, kn = { triangular: 'triangular', epanechnikov: 'epanechnikov', uniforme: 'uniform' }[r.kernel];
    if (S) {
      L.push('* Requer: net install rdrobust, from(https://raw.githubusercontent.com/rdpackages/rdrobust/master/stata) replace', '*         net install rddensity, from(https://raw.githubusercontent.com/rdpackages/rddensity/master/stata) replace', ...load);
      if (r.side === 'below') body.push('* tratado do corte para baixo: o sinal da variável é trocado', `gen double x_inv = -${r.x}`); const cl = r.cluster && (cat(r.cluster) ? code(r.cluster) : r.cluster);
      body.push(`rdrobust ${r.y} ${x}, c(${c}) p(${r.order}) kernel(${kn})${r.auto ? '' : ` h(${r.h})`}${r.fuzzy ? ` fuzzy(${r.fuzzy})` : ''}${cl ? ` vce(cluster ${cl})` : ''} all`, `rdplot ${r.y} ${x}, c(${c})`, `rddensity ${x}, c(${c})`, ...r.balance.map((b) => b.name).filter((v) => !/\[/.test(v)).map((v) => `rdrobust ${v} ${x}, c(${c}) p(${r.order}) kernel(${kn})`));
    } else {
      L.push('# install.packages(c("rdrobust", "rddensity"))', 'library(rdrobust)', 'library(rddensity)', ...load); if (r.side === 'below') body.push('# tratado do corte para baixo: o sinal da variável é trocado', `df$x_inv <- -df$${r.x}`);
      body.push(`summary(rdrobust(df$${r.y}, df$${x}, c = ${c}, p = ${r.order}, kernel = "${kn}"${r.auto ? '' : `, h = ${r.h}`}${r.fuzzy ? `, fuzzy = df$${r.fuzzy}` : ''}${r.cluster ? `, cluster = df$${r.cluster}` : ''}, all = TRUE))`, `rdplot(df$${r.y}, df$${x}, c = ${c})`, `summary(rddensity(df$${x}, c = ${c}))`, ...r.balance.map((b) => b.name).filter((v) => !/\[/.test(v)).map((v) => `summary(rdrobust(df$${v}, df$${x}, c = ${c}, p = ${r.order}, kernel = "${kn}"))`));
    }
  } else {
    const att = r.effect === 'att', cont = r.covs.filter((v) => !cat(v));
    if (S) {
      L.push(...load); body.push(cat(r.d) ? `gen byte tratado = ${r.d} == "${r.treated}" if ${r.d} != ""` : `gen byte tratado = ${r.d} == ${r.treated} if !missing(${r.d})`); const X = r.covs.map((v) => (cat(v) ? `i.${code(v)}` : v)).join(' '), e = att ? 'atet' : 'ate';
      if (r.trim) body.push(`quietly logit tratado ${X}`, 'predict double escore, pr', `drop if escore < ${r.trim} | escore > ${1 - r.trim}`);
      if (r.method === 'nn') body.push('* erro-padrão pode diferir um pouco: a variância usa outro número de vizinhos', `teffects nnmatch (${r.y} ${X}) (tratado), ${e} nneighbor(${r.k}) metric(mahalanobis)${r.adjust && cont.length ? ` biasadj(${cont.join(' ')})` : ''} vce(robust, nn(2))`);
      else if (r.method === 'ps') body.push('* o Stata corrige o erro-padrão pela estimação do escore; o Slope não', `teffects psmatch (${r.y}) (tratado ${X}), ${e} nneighbor(${r.k})${r.caliper ? ` caliper(${r.caliper})` : ''}`);
      else if (r.method === 'ipw') body.push(`teffects ipw (${r.y}) (tratado ${X}), ${e}`); else { if (att) body.push('* o Stata só faz o duplamente robusto para o efeito médio em todos (ate)'); body.push(`teffects aipw (${r.y} ${X}) (tratado ${X}), ate`); }
      body.push('tebalance summarize');
    } else {
      L.push(...(r.method === 'nn' || r.method === 'ps' ? ['# install.packages("Matching")', 'library(Matching)'] : []), ...load);
      const f = r.covs.map((v) => (cat(v) ? `factor(${v})` : v)).join(' + '); body.push(`df <- df[complete.cases(df[, c(${[r.y, r.d, ...r.covs].map((v) => `"${v}"`).join(', ')})]), ]`, `df$tratado <- as.integer(df$${r.d} == ${cat(r.d) ? `"${r.treated}"` : r.treated})`, `escore <- function(d) fitted(glm(tratado ~ ${f}, data = d, family = binomial))`);
      if (r.trim) body.push(`p <- escore(df); df <- df[p >= ${r.trim} & p <= ${1 - r.trim}, ]`);
      const opt = `estimand = "${r.effect.toUpperCase()}", M = ${r.k}, distance.tolerance = 1e-14, tolerance = 1e-14, Var.calc = 2`;
      if (r.method === 'nn') body.push(`X <- model.matrix(~ ${f}, df)[, -1, drop = FALSE]`, `summary(Match(df$${r.y}, df$tratado, X, Weight = 2, BiasAdjust = ${r.adjust ? 'TRUE' : 'FALSE'}, ${opt}))`);
      else if (r.method === 'ps') body.push('p <- escore(df)', ...(r.caliper ? ['# o Matching mede a distância máxima em desvios-padrão do escore'] : []), `summary(Match(df$${r.y}, df$tratado, p, ${opt}${r.caliper ? `, caliper = ${r.caliper} / sd(p)` : ''}))`);
      else {
        body.push('estima <- function(d) {', `  p <- escore(d); t <- d$tratado; y <- d$${r.y}`, `  w1 <- ${att ? 't' : 't / p'}; w0 <- ${att ? '(1 - t) * p / (1 - p)' : '(1 - t) / (1 - p)'}`);
        if (r.method === 'ipw') body.push('  weighted.mean(y, w1) - weighted.mean(y, w0)'); else body.push(`  m0 <- predict(lm(${r.y} ~ ${f}, data = d[t == 0, ]), d)${att ? '' : `; m1 <- predict(lm(${r.y} ~ ${f}, data = d[t == 1, ]), d)`}`, att ? '  sum((t - w0) * (y - m0)) / sum(t)' : '  mean(w1 * (y - m1) + m1 - w0 * (y - m0) - m0)');
        body.push('}', 'estima(df)', '# erro-padrão por bootstrap', 'set.seed(1); sd(replicate(500, estima(df[sample(nrow(df), replace = TRUE), ])))');
      }
    }
  }
  return [...L, ...q.map((v) => `egen ${v}_c = group(${v})`), ...body, ''].join(S ? '\r\n' : '\n');
}

/* ───────── eventos ───────── */
export function mountCausal(root, ctx) {
  C = ctx; if (!root) return; R0 = root;
  if (!root.dataset.ready) {
    root.dataset.ready = '1'; root.innerHTML = skeleton();
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ca]'); if (!b) return; const a = b.dataset.ca, k = b.dataset.k;
      if (a === 'pane') show(k); else if (a === 'cov') { const s = picks[k], c = b.dataset.c; if (s.has(c)) s.delete(c); else s.add(c); b.setAttribute('aria-pressed', s.has(c)); }
      else if (a === 'run-rd') runRD(); else if (a === 'run-pm') runPM(); else if (a === 'add') record(k);
      else if (a === 'ex-rd') { C.setTable(exampleRD()); picks.rd = new Set(['idade', 'escola']); refresh(); $('#ca-rd-y', root).value = 'salario'; $('#ca-rd-x', root).value = 'nota'; $('#ca-rd-t', root).value = 'bolsa'; $('#ca-rd-c', root).value = '60'; $('#ca-rd-adv', root).open = true; sync(); C.toast('Exemplo carregado: 1.500 alunos; bolsa para nota 60 ou mais.'); } else if (a === 'ex-pm') { C.setTable(examplePM()); picks.pm = new Set(['idade', 'estudo', 'regiao']); refresh(); $('#ca-pm-y', root).value = 'salario'; $('#ca-pm-d', root).value = 'curso'; sync(); C.toast('Exemplo carregado: 900 pessoas; parte fez um curso.'); }
      else if ((a === 'stata' || a === 'r') && last[k]) { C.download(`slope_${k === 'rd' ? 'corte' : 'pareamento'}.${a === 'r' ? 'R' : 'do'}`, causalScript(k, a, last[k], C.getS().types)); C.toast('Script gerado. Baixe também "Dados (.csv)" na tabela comparativa e deixe os dois na mesma pasta.'); }
    });
    root.addEventListener('change', (e) => { if (/^ca-(rd-(y|x|t)|pm-(y|d|m))$/.test(e.target.id)) sync(); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); if (pane === 'rd') runRD(); else runPM(); } });
  }
  refresh();
}
export function clearCausal() { for (const k of ['rd', 'pm']) { (charts[k] || []).forEach((c) => c?.destroy()); charts[k] = []; last[k] = null; const e = $(`#ca-${k}-out`); if (e) e.innerHTML = ''; } }
