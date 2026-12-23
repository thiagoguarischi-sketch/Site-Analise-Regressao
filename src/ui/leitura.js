// Testes e leitura do modelo estimado em Personalizar: hipóteses, efeitos marginais, previsão e resíduos.
// Cálculo no servidor (/api/econometria/post), que estima o mesmo modelo de novo; aqui só a interface.

import { dec } from '../core/utils.js';
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lang = () => document.documentElement.lang || 'pt-BR';
const fin = Number.isFinite;
const nf = (x) => (!fin(x) ? '–' : x !== 0 && (Math.abs(x) < 1e-4 || Math.abs(x) >= 1e7) ? dec(x.toExponential(2)) : dec(x.toFixed(Math.abs(x) >= 1000 ? 1 : 4)));
const f2 = (x) => (fin(x) ? dec(x.toFixed(2)) : '–');
const pf = (p) => (!fin(p) ? '–' : p < 0.001 ? dec('<0.001') : dec(p.toFixed(3)));
const st = (p) => (!fin(p) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');
const num = (x) => x.toLocaleString(lang());

let C, req = null, res = null, units = [], charts = {}; // req: o pedido que gerou o modelo; units: variáveis por trás dos termos
const TABS = [['hyp', 'Testar hipótese'], ['mar', 'Efeitos marginais'], ['cur', 'Previsão'], ['res', 'Resíduos']];
export const POST_SOURCES = [['#pe-hyp-out', 'Testes de hipótese'], ['#pe-mar-out', 'Efeitos marginais médios'], ['#pe-cur-out', 'Previsão'], ['#pe-res-out', 'Análise dos resíduos']];

export const POST_CSS = `
.pe-pane{margin-top:14px}.pe-pane[hidden]{display:none}.pe-names{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0 0;max-height:84px;overflow:auto}
.pe-names button{background:var(--bg3);border:1px solid var(--brd2);border-radius:7px;color:var(--txt);padding:3px 8px;font:12px ui-monospace,Consolas,monospace;cursor:pointer}.pe-names button:hover{border-color:var(--x)}
.pe-item{border-top:1px solid var(--brd);margin-top:14px;padding-top:12px}.pe-item:first-child{border-top:none}.pe-verdict{display:flex;gap:10px;align-items:baseline;font-size:13px;margin-bottom:6px}.pe-verdict .eb-x{margin-left:auto}
.pe-box{background:var(--bg3);border-radius:var(--r-md);padding:8px 12px;font-size:13px;margin-bottom:8px}.pe-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:18px;margin-top:12px}.pe-fig h4{margin:0 0 2px;font-size:13px}.pe-fig .eco-note{margin:0 0 6px}.pe-cv{position:relative;height:250px}.pe-cv.big{height:330px;margin-top:10px}
.pe-sc{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:8px 0 12px}`;

export function setupPost(ctx) { C = ctx; }
const depName = () => { const d = String(res?.depvar || 'y'); return /^[A-Za-z_]\w*$/.test(d) ? d : 'y'; };
const isLogY = () => /^(log|ln)\(/.test(String(res?.depvar || ''));
const target = () => {
  const f = res.family;
  if (f === 'logit' || f === 'probit') return ['Probabilidade de Y = 1', 'Efeito sobre a probabilidade de Y = 1. Um valor de 0,05 são 5 pontos percentuais.'];
  if (f === 'poisson' || f === 'nbreg') return ['Contagem esperada', 'Efeito sobre a contagem esperada, na unidade de Y.'];
  if (f === 'tobit') return ['Y esperado', 'Efeito sobre o Y observado, já com o limite.'];
  if (f === 'qreg') return ['Quantil de Y', 'Efeito sobre o quantil escolhido de Y.'];
  return isLogY() ? ['Y em log', 'Y está em log: um efeito de 0,05 equivale a cerca de 5%.'] : ['Y esperado', 'Efeito sobre Y, na unidade de Y.'];
};

/* Cartão vazio, montado depois de cada estimação */
export function mountPost(host, request, result) {
  Object.values(charts).forEach((c) => c?.destroy()); charts = {};
  req = request; res = result; units = [];
  if (!result) { host.innerHTML = ''; return; }
  const names = result.coefs.map((c) => c.name).filter((n) => n !== '(Intercept)');
  host.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">🔎</div><span>Testes e leitura</span></div>
    <div class="eco-row">${TABS.filter(([k]) => result.family !== 'gmm' || k === 'hyp').map(([k, l]) => `<button type="button" class="btn-ghost" data-pe="tab" data-k="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
    <div class="pe-pane" id="pe-hyp" hidden>
      <div class="eco-row"><input type="text" id="pe-hyp-t" class="mono" style="flex:1;min-width:220px" aria-label="Hipótese a testar" placeholder="${esc(names.length > 1 ? `${names[0]} = ${names[1]}` : `${names[0] || 'x'} = 0`)}"><button type="button" class="btn-primary" data-pe="hyp">Testar</button></div>
      <div class="pe-names">${names.slice(0, 40).map((n) => `<button type="button" data-pe="name">${esc(n)}</button>`).join('')}</div>
      <details style="margin-top:8px"><summary>Exemplos</summary><table class="eco-tbl" style="margin-top:6px"><tbody>
        ${[['x1 = x2', 'os dois efeitos são iguais'], ['x1 + x2 = 1', 'a soma vale 1'], ['x1 = 0, x2 = 0', 'nenhum dos dois importa (teste conjunto)'], ['setor', 'nenhuma categoria de setor importa'], ['x1 / x2 = 2', 'razão entre efeitos (método delta)']].map(([a, b]) => `<tr><td class="mono">${a}</td><td style="text-align:left">${b}</td></tr>`).join('')}</tbody></table></details>
      <div id="pe-hyp-out"></div></div>
    <div class="pe-pane" id="pe-mar" hidden>
      <div class="eco-row"><label class="f">Por grupo<select id="pe-mar-by">${opts(groupCols(), 'nenhum')}</select></label><label class="f">Medida<select id="pe-mar-el"><option value="">Variação em Y</option><option value="1">Elasticidade</option></select></label></div>
      <div id="pe-mar-out"></div></div>
    <div class="pe-pane" id="pe-cur" hidden>
      <div class="eco-row" id="pe-cur-ctl"></div><div id="pe-cur-out"><div id="pe-cur-fig"></div><div id="pe-sc-out"></div></div>
      <details style="margin-top:12px" id="pe-sc"><summary>Montar um cenário</summary><div class="eco-note" style="margin:6px 0">Preencha só o que muda. O resto fica como está nos dados.</div><div class="pe-sc" id="pe-sc-f"></div><button type="button" class="btn-ghost" data-pe="scen">Calcular cenário</button></details></div>
    <div class="pe-pane" id="pe-res" hidden><div id="pe-res-out"></div><div class="eco-row" style="margin-top:12px"><button type="button" class="btn-ghost" data-pe="save">Guardar previsão e resíduo nos dados</button></div></div></div>`;
}
const opts = (list, none, sel) => (none ? `<option value="">${none}</option>` : '') + list.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');
function groupCols() {
  const S = C.getS();
  return S.cols.filter((c) => { const u = new Set(); for (const v of S.data[c]) { if (v !== null && v !== '') u.add(v); if (u.size > 12) return false; } return u.size > 1; }).map((c) => [c, c]);
}
const call = (post, extra = []) => C.api('/post', { dados: { columns: C.columnsPayload([...new Set([...req.idents, ...extra])]) }, params: { ...req.params, post } });
async function run(out, post, draw, extra) {
  const mine = req, wait = setTimeout(() => { out.innerHTML = '<div class="eco-note">Calculando…</div>'; }, 150);
  try { const r = await call(post, extra); if (mine !== req) return null; clearTimeout(wait); units = r.units; draw(r); return r; } catch (e) { clearTimeout(wait); if (mine === req) out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; return null; }
}

/* ── hipóteses ── */
function hyp() {
  const t = $('#pe-hyp-t'), out = $('#pe-hyp-out'), text = t.value.trim() || t.placeholder; if (!text) return;
  out.querySelectorAll('.pe-item .eco-err').forEach((x) => x.parentElement.remove());
  const box = document.createElement('div'); box.className = 'pe-item'; out.prepend(box);
  while (out.children.length > 10) out.lastChild.remove();
  run(box, { kind: 'hyp', text }, (r) => {
    const j = r.joint, no = j.p < 0.05, many = r.rows.length > 1;
    box.innerHTML = `<div class="pe-verdict"><b class="mono">${esc(text)}</b><button type="button" class="eb-x" data-pe="drop" aria-label="Remover">×</button></div>
      <div class="pe-box"><b>${no ? 'Rejeita a hipótese a 5%.' : 'Não rejeita a hipótese a 5%.'}</b> <span class="mono">${j.type}(${j.df1}${j.df2 ? `, ${j.df2}` : ''}) = ${f2(j.stat)} · p ${pf(j.p)}</span></div>
      <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Restrição</th><th>Diferença</th><th>Erro-padrão</th><th>${r.dist}</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td class="mono">${esc(x.text)}</td><td>${nf(x.est)}<i class="st">${st(x.p)}</i></td><td>${nf(x.se)}</td><td>${f2(x.t)}</td><td>${pf(x.p)}</td><td>[${nf(x.lo)}; ${nf(x.hi)}]</td></tr>`).join('')}</tbody></table></div>
      <div class="eco-note" style="font-size:12px">Diferença: lado esquerdo menos lado direito.${many ? ' <span>O teste do topo vale para todas juntas.</span>' : ''}${r.linear ? '' : ' <span>Hipótese não linear: erro-padrão pelo método delta.</span>'}</div>`;
  });
}

/* ── efeitos marginais ── */
const change = (r) => (r.kind === 'num' ? r.change : `<span class="mono">${esc(r.change)}</span>`);
function margins() {
  const by = $('#pe-mar-by').value, elastic = !!$('#pe-mar-el').value, out = $('#pe-mar-out');
  run(out, { kind: 'margins', by: by || undefined, elastic }, (r) => {
    out.innerHTML = `<div class="eco-scroll" style="max-height:none;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Variável</th><th>${elastic ? 'Aumento' : 'Mudança'}</th>${by ? `<th class="mono">${esc(by)}</th>` : ''}<th>${elastic ? 'Efeito em Y (%)' : 'Efeito médio'}</th><th>Erro-padrão</th><th>${r.dist}</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td class="mono">${esc(x.name)}</td><td>${elastic && x.kind === 'num' ? '1%' : change(x)}</td>${by ? `<td class="mono">${esc(x.group)}</td>` : ''}<td>${nf(x.est)}<i class="st">${st(x.p)}</i></td><td>${nf(x.se)}</td><td>${f2(x.t)}</td><td>${pf(x.p)}</td><td>[${nf(x.lo)}; ${nf(x.hi)}]</td></tr>`).join('')}</tbody></table></div>
      <div class="eco-note" style="font-size:12px"><span>${elastic ? 'Elasticidade média. Categorias e variáveis 0/1 continuam na unidade de Y.' : target()[1]}</span> <span>Média dos efeitos de cada linha, já com logs, potências e interações.</span></div>${r.signs ? '<div class="eco-warn">Há valores negativos ou zero em X ou na previsão. Nesse caso, a elasticidade média perde o sentido.</div>' : ''}`;
  }, by ? [by] : []);
}

/* ── gráficos ── */
const SER = { dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'], light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'] };
// Cores neutras que charts/tema.js reconhece e troca junto com o tema
export const colors = () => ({ txt: '#9B9AB8', grid: '#1E1E2E', ref: 'rgba(255,255,255,.45)', ser: SER[document.documentElement.classList.contains('light') ? 'light' : 'dark'] });
export const rgba = (h, a) => `rgba(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',')},${a})`;
function draw(key, cv, cfg) { charts[key]?.destroy(); charts[key] = typeof Chart === 'undefined' || !cv ? null : new Chart(cv, cfg); }
export const axis = (c, text, more = {}) => ({ title: { display: true, text, color: c.txt }, ticks: { color: c.txt, maxTicksLimit: 8, format: { useGrouping: false } }, grid: { color: c.grid }, border: { display: false }, ...more });
export const chartBase = (c, x, y, legend, tip) => ({ responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', intersect: false }, scales: { x, y }, plugins: { legend: { display: legend, labels: { color: c.txt, boxWidth: 14, boxHeight: 2, filter: (i, d) => !d.datasets[i.datasetIndex].aux } }, tooltip: { filter: (i) => !i.dataset.aux, callbacks: tip } } });

function curveChart(r) {
  const c = colors(), cat = !r.numeric, sets = [], n = r.lines.length;
  r.lines.forEach((l, k) => {
    const h = c.ser[k % c.ser.length], P = l.points, X = (p, i) => (cat ? i + (n > 1 ? (k - (n - 1) / 2) * 0.12 : 0) : p.x), few = cat || P.length <= 12;
    const pt = (f) => P.map((p, i) => ({ x: X(p, i), y: p[f], p }));
    if (cat) P.forEach((p, i) => sets.push({ aux: 1, data: [{ x: X(p, i), y: p.lo }, { x: X(p, i), y: p.hi }], showLine: true, borderColor: h, borderWidth: 2, pointRadius: 0 }));
    else sets.push({ aux: 1, data: pt('lo'), showLine: true, borderColor: 'transparent', borderWidth: 0, pointRadius: 0, fill: false }, { aux: 1, data: pt('hi'), showLine: true, borderColor: 'transparent', borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: rgba(h, 0.16) });
    sets.push({ label: l.label || 'Previsão média', data: pt('est'), borderColor: h, backgroundColor: h, borderWidth: 2, showLine: !cat, pointRadius: few ? 4 : 0, pointHoverRadius: 5 });
  });
  if (r.effect) { const P = r.lines[0].points; sets.unshift({ aux: 1, data: cat ? [{ x: -0.5, y: 0 }, { x: P.length - 0.5, y: 0 }] : [{ x: P[0].x, y: 0 }, { x: P[P.length - 1].x, y: 0 }], showLine: true, borderColor: c.ref, borderWidth: 1.5, pointRadius: 0 }); }
  const names = cat ? r.lines[0].points.map((p) => p.x) : null, y = r.effect ? 'Efeito em Y' : target()[0];
  return { type: 'scatter', data: { datasets: sets }, options: chartBase(c, cat ? axis(c, r.x, { min: -0.5, max: names.length - 0.5, afterBuildTicks: (a) => { a.ticks = names.map((_, i) => ({ value: i })); }, ticks: { color: c.txt, autoSkip: false, callback: (v) => names[v] ?? '' } }) : axis(c, r.x), axis(c, y), n > 1 || !!r.effect,
    { title: () => '', label: (i) => { const p = i.raw.p; return `${n > 1 || r.effect ? `${i.dataset.label} · ` : ''}${r.x} = ${typeof p.x === 'number' ? nf(p.x) : p.x}: ${nf(p.est)} [${nf(p.lo)}; ${nf(p.hi)}]`; } }) };
}
function curveControls() {
  const box = $('#pe-cur-ctl'), U = units.map((u) => [u.key, u.label]), first = units.find((u) => u.kind === 'num') || units[0], v = (id, d) => ($(id) ? $(id).value : d);
  const x = v('#pe-cur-x', first?.key), show = v('#pe-cur-y', ''), by = v('#pe-cur-by', '');
  box.innerHTML = `<label class="f">Ao longo de<select id="pe-cur-x">${opts(U, null, x)}</select></label><label class="f">Mostrar<select id="pe-cur-y"><option value="">Previsão média</option>${U.filter(([k]) => k !== x).map(([k, l]) => `<option value="${esc(k)}"${k === show ? ' selected' : ''}>${C.t('Efeito de {0}', l)}</option>`).join('')}</select></label>${show && show !== x ? '' : `<label class="f">Uma linha por<select id="pe-cur-by">${opts(U.filter(([k]) => k !== x), 'nenhuma', by)}</select></label>`}`;
}
function curve() {
  const fig = $('#pe-cur-fig'), x = $('#pe-cur-x')?.value; if (!x) return;
  const effect = $('#pe-cur-y').value || undefined, by = effect ? undefined : $('#pe-cur-by')?.value || undefined;
  run(fig, { kind: 'curve', x, by, effect }, (r) => {
    fig.innerHTML = `<div class="pe-cv big"><canvas id="pe-cur-cv" role="img" aria-label="Previsão"></canvas></div><div class="eco-note" style="font-size:12px"><span>${r.numeric ? 'Faixa: intervalo de confiança de 95%.' : 'Traço: intervalo de confiança de 95%.'}</span> <span>As outras variáveis ficam como estão nos dados.</span>${isLogY() ? ' <span>Y está em log.</span>' : ''}</div>
      <details style="margin-top:6px" data-tela><summary>Ver em tabela</summary><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>${esc(r.x)}</th>${r.lines.length > 1 || r.effect ? '<th>Linha</th>' : ''}<th>${r.effect ? 'Efeito' : 'Previsão'}</th><th>Erro-padrão</th><th>IC 95%</th></tr></thead><tbody>${r.lines.map((l) => l.points.map((p) => `<tr><td>${typeof p.x === 'number' ? nf(p.x) : esc(p.x)}</td>${r.lines.length > 1 || r.effect ? `<td class="mono">${esc(l.label)}</td>` : ''}<td>${nf(p.est)}</td><td>${nf(p.se)}</td><td>[${nf(p.lo)}; ${nf(p.hi)}]</td></tr>`).join('')).join('')}</tbody></table></div></details>`;
    draw('cur', $('#pe-cur-cv'), curveChart(r));
  });
}
function scenForm() {
  $('#pe-sc-f').innerHTML = units.slice(0, 24).map((u, i) => `<label class="f"><span class="mono">${esc(u.label)}</span>${u.kind === 'num' ? `<input type="text" inputmode="decimal" data-sc="${i}" placeholder="como nos dados">` : `<select data-sc="${i}">${opts((u.levels || ['0', '1']).map((v) => [v, v]), 'como nos dados')}</select>`}</label>`).join('');
}
function scenario() {
  const at = {}; document.querySelectorAll('#pe-sc-f [data-sc]').forEach((e) => { if (e.value.trim()) at[units[+e.dataset.sc].key] = e.value.trim(); });
  const out = $('#pe-sc-out'), kp = (b, x) => `<div class="eco-kpi"><b>${b}</b><span>${nf(x.est)} <small>[${nf(x.lo)}; ${nf(x.hi)}]</small></span></div>`;
  run(out, { kind: 'scenario', at }, (r) => {
    out.innerHTML = `<h4 class="eco-h">Cenário</h4><div class="eco-note mono">${esc(Object.entries(at).map(([k, v]) => `${units.find((u) => u.key === k)?.label || k} = ${v}`).join(' · '))}</div>
      <div class="eco-kpis">${kp('Previsão no cenário', r.pred)}${kp('Como nos dados', r.now)}${kp('Diferença', r.diff)}<div class="eco-kpi"><b>p-valor da diferença</b><span>${pf(r.diff.p)}</span></div>${r.one ? `<div class="eco-kpi"><b>Uma observação nova</b><span><small>[${nf(r.one.lo)}; ${nf(r.one.hi)}]</small></span></div>` : ''}</div>
      <div class="eco-note" style="font-size:12px"><span>${target()[0]}.</span> <span>Entre colchetes, intervalo de 95%.</span></div>${r.outside.length ? `<div class="eco-warn"><span>Fora do que existe nos dados:</span> <span class="mono">${esc(r.outside.join(', '))}</span>. <span>A previsão é uma extrapolação.</span></div>` : ''}`;
  });
}

/* ── resíduos ── */
const READ = {
  dw: ['Durbin-Watson', '', 'Perto de 2, não há correlação entre períodos seguidos.'],
  bg: ['Breusch-Godfrey (correlação no tempo)', 'Há correlação entre períodos. Use erros Newey-West.', 'Sem sinal de correlação entre períodos.'],
  wool: ['Wooldridge (correlação no tempo)', 'Há correlação entre períodos. Use cluster pela unidade ou Newey-West.', 'Sem sinal de correlação entre períodos.'],
  cd: ['Pesaran CD (choques comuns)', 'As unidades se movem juntas. Use Driscoll-Kraay ou efeito fixo de tempo.', 'Sem sinal de choques comuns.'],
  reset: ['RESET (forma da equação)', 'A forma da equação pode estar errada. Teste log, quadrado ou interação.', 'Sem sinal de forma errada.'],
  jb: ['Jarque-Bera (normalidade)', 'Resíduos não são normais. Em amostra grande, isso pesa pouco.', 'Compatível com a normal.'],
  hl: ['Hosmer-Lemeshow (calibração)', 'As probabilidades previstas não batem com as observadas.', 'As probabilidades previstas batem com as observadas.'],
};
function resid() {
  const out = $('#pe-res-out');
  run(out, { kind: 'resid' }, (r) => {
    const q = r.family === 'qreg', glm = !['ols', 're', 'qreg'].includes(r.family), hiV = (r.vif || []).filter((v) => v.vif > 10), fig = (id, t, n) => `<div class="pe-fig"><h4>${t}</h4><div class="eco-note" style="font-size:12px">${n}</div><div class="pe-cv"><canvas id="${id}" role="img" aria-label="${t}"></canvas></div></div>`;
    out.innerHTML = `<div class="pe-grid">${fig('pe-c1', 'Resíduo × previsão', 'O ideal é uma nuvem sem desenho em torno de zero.')}${r.qq ? fig('pe-c2', 'Normalidade (Q-Q)', 'O ideal são pontos sobre a reta.') : ''}${fig('pe-c3', q ? 'Parcela abaixo do quantil' : 'Previsto × observado', q ? 'O ideal são pontos sobre a linha do quantil.' : 'Médias em dez grupos. O ideal são pontos sobre a reta.')}</div>
      ${r.tests.length ? `<div class="eco-scroll" style="max-height:none;margin-top:14px"><table class="eco-tbl"><thead><tr><th>Teste</th><th>Estatística</th><th>p-valor</th><th style="text-align:left">Leitura</th></tr></thead><tbody>${r.tests.map((t) => `<tr><td>${READ[t.id][0]}</td><td>${t.type}${t.df1 ? `(${t.df1}${t.df2 ? `, ${t.df2}` : ''})` : ''} = ${f2(t.stat)}</td><td>${pf(t.p)}</td><td style="text-align:left">${READ[t.id][t.p !== null && t.p < 0.05 ? 1 : 2]}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${hiV.length ? `<div class="eco-warn"><span>Variáveis de X muito parecidas entre si (VIF acima de 10):</span> <span class="mono">${esc(hiV.slice(0, 8).map((v) => v.name).join(', '))}</span>. <span>Os erros-padrão delas ficam grandes.</span></div>` : ''}
      ${r.vif ? `<details style="margin-top:10px"><summary>Colinearidade (VIF)</summary><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Variável</th><th>VIF</th></tr></thead><tbody>${r.vif.slice(0, 40).map((v) => `<tr><td class="mono">${esc(v.name)}</td><td>${f2(v.vif)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      ${r.cook ? `<details style="margin-top:10px"><summary>Observações influentes (distância de Cook)</summary><div class="eco-note" style="margin:6px 0">${C.t('{0} linha(s) acima do corte de {1}. As cinco maiores:', num(r.cook.over), nf(r.cook.cut))}</div><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Linha</th><th>Cook</th><th>Observado</th><th>Previsto</th></tr></thead><tbody>${r.cook.top.map((v) => `<tr><td>${num(v.row)}</td><td>${nf(v.d)}</td><td>${nf(v.y)}</td><td>${nf(v.pred)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      ${glm ? '<div class="eco-note" style="font-size:12px;margin-top:8px">Resíduo quantílico aleatorizado: segue a normal quando o modelo está certo, mesmo com Y discreto.</div>' : ''}${r.shown < r.n ? `<div class="eco-note" style="font-size:12px">${C.t('O gráfico mostra {0} de {1} pontos.', num(r.shown), num(r.n))}</div>` : ''}`;
    const c = colors(), a = c.ser[0], rad = r.shown > 600 ? 1.8 : 2.6, dots = (d, more = {}) => ({ data: d.map(([x, y]) => ({ x, y })), backgroundColor: rgba(a, 0.55), borderWidth: 0, pointRadius: rad, ...more }), ln = (p1, p2) => ({ aux: 1, data: [p1, p2], showLine: true, borderColor: c.ref, borderWidth: 1.5, pointRadius: 0 });
    const tip = (x, y) => ({ title: () => '', label: (i) => `${x} ${nf(i.raw.x)} · ${y} ${nf(i.raw.y)}` }), ext = (v) => [Math.min(...v), Math.max(...v)], W = { pr: C.t('Previsão'), re: C.t('Resíduo'), ob: C.t('Observado') };
    const [x0, x1] = ext(r.points.map((p) => p[0])); draw('r1', $('#pe-c1'), { type: 'scatter', data: { datasets: [ln({ x: x0, y: 0 }, { x: x1, y: 0 }), dots(r.points)] }, options: chartBase(c, axis(c, W.pr), axis(c, q ? W.re : C.t('Resíduo padronizado')), false, tip(W.pr, W.re)) });
    if (r.qq) { const [q0, q1] = ext(r.qq.map((p) => p[0])); draw('r2', $('#pe-c2'), { type: 'scatter', data: { datasets: [ln({ x: q0, y: q0 }, { x: q1, y: q1 }), dots(r.qq, { pointRadius: 2.4 })] }, options: chartBase(c, axis(c, C.t('Quantil da normal')), axis(c, C.t('Quantil do resíduo')), false, tip('Normal', W.re)) }); }
    const D = r.deciles.map((d, i) => (q ? [i + 1, d.obs] : [d.pred, d.obs])), [d0, d1] = ext(q ? [1, D.length] : D.flat()), tau = r.deciles[0]?.pred;
    draw('r3', $('#pe-c3'), { type: 'scatter', data: { datasets: [q ? ln({ x: d0, y: tau }, { x: d1, y: tau }) : ln({ x: d0, y: d0 }, { x: d1, y: d1 }), dots(D, { pointRadius: 5, backgroundColor: a })] }, options: chartBase(c, axis(c, q ? C.t('Grupo, da menor à maior previsão') : W.pr), axis(c, q ? C.t('Parcela abaixo') : W.ob, q ? { min: 0, max: 1 } : {}), false, tip(q ? C.t('Grupo') : W.pr, W.ob)) });
  });
}
async function save(btn) {
  btn.disabled = true;
  try { const r = await call({ kind: 'save' }), d = depName(); const [a, b] = C.addColumns([[`prev_${d}`, r.fitted], [`resid_${d}`, r.resid]]); C.toast(`${C.t('Colunas criadas: {0} e {1}.', a, b)}${r.outside > 0 ? ` ${C.t('Inclui {0} linha(s) fora da estimação.', num(r.outside))}` : ''}`); } catch (e) { C.toast(e.message, 'err'); }
  btn.disabled = false;
}

/* ── eventos ── */
async function open(k) {
  document.querySelectorAll('[data-pe=tab]').forEach((b) => { const on = b.dataset.k === k; b.setAttribute('aria-pressed', on); b.classList.toggle('btn-primary', on); b.classList.toggle('btn-ghost', !on); });
  TABS.forEach(([t]) => { $(`#pe-${t}`).hidden = t !== k; });
  if (k === 'hyp') $('#pe-hyp-t').focus();
  if (k === 'mar' && !$('#pe-mar-out').innerHTML) margins();
  if (k === 'res' && !$('#pe-res-out').innerHTML) resid();
  if (k === 'cur' && !$('#pe-cur-ctl').innerHTML) {
    if (!units.length) { const mine = req; try { units = (await call({ kind: 'units' })).units; } catch (e) { if (mine === req) $('#pe-cur-fig').innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; return; } if (mine !== req) return; }
    if (!units.length) { $('#pe-cur-fig').innerHTML = '<div class="eco-warn">O modelo não tem variável para variar.</div>'; return; }
    curveControls(); scenForm(); curve();
  }
}
export function onPostClick(e) {
  const b = e.target.closest('[data-pe]'); if (!b || !req) return false;
  const a = b.dataset.pe;
  if (a === 'tab') open(b.dataset.k); else if (a === 'hyp') hyp(); else if (a === 'drop') b.closest('.pe-item').remove(); else if (a === 'scen') scenario(); else if (a === 'save') save(b);
  else if (a === 'name') { const t = $('#pe-hyp-t'), i = t.selectionStart ?? t.value.length, z = t.value.slice(0, i), n = b.textContent; t.value = `${z}${z && !/\s$/.test(z) ? ' ' : ''}${n}${t.value.slice(t.selectionEnd ?? i)}`; t.focus(); }
  return true;
}
export function onPostChange(e) {
  const id = e.target.id; if (!/^pe-/.test(id) || !req) return;
  if (id === 'pe-mar-by' || id === 'pe-mar-el') margins();
  if (id === 'pe-cur-x' || id === 'pe-cur-y') curveControls();
  if (/^pe-cur-/.test(id)) curve();
}
export function onPostKey(e) { if (e.key !== 'Enter') return; if (e.target.id === 'pe-hyp-t') { e.preventDefault(); hyp(); } else if (e.target.dataset?.sc !== undefined) { e.preventDefault(); scenario(); } }
