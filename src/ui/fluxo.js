// Fluxo das sete regressões: início por objetivo, dados recolhidos depois do cálculo, atalhos do resultado e desfazer.
import { TABLES, fillRows } from './rascunho.js';
import { showToast } from './notifications.js';
import { stampPanel } from './base.js';
import { fits, isSide, onWidth, remember, setSide, stale, wants } from './lado.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
const vis = e => !!e && e.offsetParent !== null;
const PRE = { nova: '', multipla: 'm-', logistica: 'lg-', polinomial: 'po-', serie: 'st-', quantilica: 'qr-', regularizada: 'rr-' };
const RUN = { nova: 'runRegression', multipla: 'runMultiple', logistica: 'runLogistic', polinomial: 'runPolynomial', serie: 'runSerie', quantilica: 'runQuantile', regularizada: 'runRegularized' };
const tab = p => window.switchTab(p, document.querySelector(`#models-subbar .tab-btn[onclick*="'${p}'"]`));
const cells = row => Array.from(row.querySelectorAll('input'), i => i.value);
const filled = r => r.some(v => v.trim() !== '');

/* ───────── 1. início por objetivo ───────── */
const GOALS = () => [
  ['nova', '📈', L('Ver se uma coisa acompanha a outra', 'See whether one thing moves with another'), L('Ex.: publicidade e vendas', 'E.g. advertising and sales'), 'loadExample'],
  ['multipla', '🧩', L('Prever um número com vários fatores', 'Predict a number from several factors'), L('Ex.: preço por área, quartos e idade', 'E.g. price from area, bedrooms and age'), 'mLoadExample'],
  ['logistica', '🎯', L('Prever sim ou não', 'Predict yes or no'), L('Ex.: o cliente compra ou não compra', 'E.g. the customer buys or does not buy'), 'lgLoadExample'],
  ['serie', '📅', L('Projetar os próximos períodos', 'Forecast the next periods'), L('Ex.: vendas dos próximos meses', 'E.g. sales for the next months'), 'stLoadExample'],
  ['comparar', '🏁', L('Descobrir qual modelo prevê melhor', 'Find which model predicts best'), L('Carregue os dados e compare vários', 'Load the data and compare several')],
  ['did', '⚖️', L('Medir o efeito de uma mudança', 'Measure the effect of a change'), L('Ex.: uma lei que valeu só para um grupo', 'E.g. a law that applied to one group only')],
  ['antitruste', '🏛️', L('Analisar uma fusão ou um mercado', 'Analyze a merger or a market'), L('Concentração, preços e concorrência', 'Concentration, prices and competition')],
  ['credito', '🏦', L('Avaliar risco de crédito', 'Assess credit risk'), L('Chance de calote e perda esperada', 'Default probability and expected loss')],
];
function renderGoals() {
  $('goals').innerHTML = `<h2>${L('O que você quer fazer?', 'What do you want to do?')}</h2><p>${L('Escolha um objetivo e o Slope abre a ferramenta certa.', 'Choose a goal and Slope opens the right tool.')}</p>
    <div class="goal-grid">${GOALS().map(([k, i, t, s, ex]) => `<div class="goal"><button type="button" class="goal-go" data-goal="${k}"><span class="goal-i" aria-hidden="true">${i}</span><span><b>${t}</b><small>${s}</small></span></button>${ex ? `<button type="button" class="goal-ex" data-goal="${k}" data-ex="${ex}">${L('Ver exemplo pronto', 'See a ready example')}</button>` : ''}</div>`).join('')}</div>`;
}
export const startExample = () => goGoal('multipla', 'mLoadExample');
async function goGoal(k, ex) {
  if (k === 'did') { window.segGo('econometria'); window.slopeEco.showSub('did'); } else if (k === 'antitruste' || k === 'credito') window.segGo(k); else tab(k);
  scrollTo(0, 0);
  if (!ex) return;
  if (k === 'serie') window.stSetModel('classic');
  window[ex]();
  await window[RUN[k]]();
}

/* ───────── 2 e 3. dados recolhidos e atalhos ───────── */
const runCard = panel => $(`panel-${panel}`).querySelector(`.card:has([onclick="${RUN[panel]}()"])`);
const SECTIONS = () => [ // rótulo e como achar o cartão; o primeiro visível vale
  [L('Resumo', 'Summary'), c => c.matches('.plain-card')],
  [L('Gráficos', 'Charts'), c => [...c.querySelectorAll('canvas')].some(vis)],
  [L('Coeficientes', 'Coefficients'), c => /coef|resultados|results table/i.test(titleOf(c)) && !!c.querySelector('table')],
  [L('Diagnóstico', 'Diagnostics'), c => /diagn/i.test(titleOf(c))],
  [L('Previsão', 'Forecast'), c => /previs|proje|forecast|predict|project/i.test(titleOf(c)) && !c.querySelector('[id^="st-bt-"]')],
  [L('Exportar', 'Export'), c => !!c.querySelector('[onclick^="modelReport"]')],
];
const titleOf = c => c.querySelector('.card-title')?.textContent || '';
function resultCards(panel) {
  const run = runCard(panel), all = [...$(`panel-${panel}`).querySelectorAll('.card')];
  return all.filter(c => (run.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) && vis(c) && !c.matches('.ai-only'));
}
function sections(panel) {
  const cards = resultCards(panel), used = new Set();
  return SECTIONS().map(([t, ok]) => { const card = cards.find(c => !used.has(c) && ok(c)); if (card) used.add(card); return card && { t, card }; }).filter(Boolean);
}
function describe(panel) {
  const v = id => $(PRE[panel] + id)?.value.trim() || '', isVar = panel === 'serie' && $('st-var-data-card').style.display !== 'none';
  const rows = [...$(TABLES[panel][isVar ? 1 : 0][0]).children].filter(r => filled(cells(r))).length;
  const xs = panel === 'multipla' || panel === 'logistica' ? chips(`${PRE[panel]}var-list`) : panel === 'regularizada' ? [v('label-x'), ...window.rrGetExtras()] : panel === 'serie' ? [] : [v('label-x')];
  const what = isVar ? [...document.querySelectorAll('.var-dh-label')].map(e => e.value).join(', ') : xs.length ? `${v('label-y')} ${L('por', 'by')} ${xs.length > 3 ? L(`${xs.length} variáveis`, `${xs.length} variables`) : xs.join(', ')}` : v('label-y');
  return `<b>${esc(what)}</b><span>${rows.toLocaleString(document.documentElement.lang)} ${L('linhas', 'rows')}</span>`;
}
const active = () => document.querySelector('.panel.active')?.id.slice(6);
function drawBar(panel) {
  const p = $(`panel-${panel}`), open = !p.classList.contains('folded'), list = sections(panel);
  let bar = p.querySelector(':scope > .res-bar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'card res-bar'; runCard(panel).before(bar); }
  const jump = list.map((s, i) => `<button type="button" data-jump="${i}">${s.t}</button>`).join(''), edit = `<button type="button" class="res-edit" data-fold>${open ? L('Recolher dados', 'Hide data') : L('✏️ Editar dados', '✏️ Edit data')}</button>`;
  bar.innerHTML = `<div class="res-what">${describe(panel)}</div><div class="res-nav"><button type="button" class="cel-only" data-full>${L('📊 Ver em tela cheia', '📊 View full screen')}</button>${edit}<button type="button" class="pc-only" data-lado aria-pressed="${isSide(p)}">${isSide(p) ? L('✕ Fechar lado a lado', '✕ Close side by side') : L('◫ Lado a lado', '◫ Side by side')}</button><button type="button" class="pc-only" data-apres>${L('▶ Apresentar', '▶ Present')}</button>${jump}</div>`;
  $('res-float').innerHTML = `<div class="res-nav">${edit}${jump}</div>`;
}
function setFold(panel, on) { $(`panel-${panel}`).classList.toggle('folded', on); drawBar(panel); }
function side(panel, on) { const p = $(`panel-${panel}`); if (on === isSide(p)) return; setSide(p, on, runCard(panel)); p.classList.toggle('folded', !on && p.classList.contains('has-res')); }
function drop(panel) {
  const p = $(`panel-${panel}`); if (!p.classList.contains('has-res')) return;
  if (isSide(p)) { if (resultCards(panel).length) { stale(p, true); return; } side(panel, false); }
  p.classList.remove('has-res', 'folded'); floatBar();
}
function wipe(panel) {
  const p = panel === 'serie' && $('st-var-data-card').style.display !== 'none' ? 'var' : PRE[panel].slice(0, -1);
  window[p ? `${p}ClearRows` : 'clearRows'](); scrollTo(0, 0);
}
function floatBar() {
  const panel = active(), p = PRE[panel] !== undefined && $(`panel-${panel}`), bar = p && p.classList.contains('has-res') && p.querySelector(':scope > .res-bar');
  $('res-float').classList.toggle('on', !!bar && bar.getBoundingClientRect().bottom < 0);
}
function onBar(e) {
  const b = e.target.closest('[data-fold], [data-jump], [data-lado]'), panel = active();
  if (!b || PRE[panel] === undefined) return;
  const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (b.dataset.lado !== undefined) { const on = !isSide($(`panel-${panel}`)); remember(on); side(panel, on); drawBar(panel); scrollTo(0, 0); return; }
  if (b.dataset.jump !== undefined) { const s = sections(panel)[b.dataset.jump]; if (s) scrollTo({ top: scrollY + s.card.getBoundingClientRect().top - 58, behavior: smooth }); return; }
  setFold(panel, !$(`panel-${panel}`).classList.contains('folded'));
  scrollTo({ top: 0, behavior: smooth });
}
function onResult({ detail: id }) {
  const panel = $(id)?.closest('.panel')?.id.slice(6);
  if (PRE[panel] === undefined) return;
  const p = $(`panel-${panel}`); p.classList.add('has-res');
  if (isSide(p)) stale(p, false);
  setFold(panel, !isSide(p)); // cria a barra na primeira vez
  if (!isSide(p) && wants() && fits()) { side(panel, true); drawBar(panel); } floatBar();
}

/* ───────── 4. desfazer ───────── */
const chips = id => [...document.querySelectorAll(`#${id} .var-chip`)].map(c => c.firstChild.textContent.trim().replace(/^X\d+: /, ''));
export function snapshot(panel) {
  const s = { fields: {}, rows: {}, had: $(`panel-${panel}`).classList.contains('has-res') };
  $(`panel-${panel}`).querySelectorAll('.label-input[id]').forEach(e => { s.fields[e.id] = e.value; });
  if (panel === 'multipla' || panel === 'logistica') s.names = chips(`${PRE[panel]}var-list`);
  if (panel === 'regularizada') s.names = window.rrGetExtras();
  if (panel === 'serie') { s.names = [...document.querySelectorAll('.var-dh-label')].map(e => e.value); s.model = document.querySelector('#panel-serie [onclick^="stSetModel"].active')?.getAttribute('onclick'); }
  for (const [id] of TABLES[panel]) s.rows[id] = [...$(id).children].map(cells);
  s.any = Object.values(s.rows).some(r => r.some(filled));
  return s;
}
function setNames(panel, names) {
  if (panel === 'regularizada') { window.rrSetExtras(names); return; }
  if (panel === 'serie') { window.varSetK(names.length); names.forEach((n, i) => window.varUpdateName(i, n)); return; }
  const p = PRE[panel].slice(0, -1);
  window[`${p}InitState`]();
  for (const n of names) { $(`${p}-new-var-name`).value = n; raw[`${p}AddVar`](); }
}
export function restore(panel, s) {
  if (s.names) setNames(panel, s.names);
  for (const [id, v] of Object.entries(s.fields)) if ($(id)) $(id).value = v;
  for (const [id, add, count] of TABLES[panel]) if (s.rows[id].length) fillRows(id, add, count, s.rows[id]);
  if (s.had) window[RUN[panel]]();
}
const raw = {}; // funções originais, sem o desfazer
function undoable(fn, panel, msg) {
  raw[fn] = window[fn];
  window[fn] = (...a) => {
    const s = snapshot(panel), r = raw[fn](...a);
    if (s.any) showToast(msg(), 'info', { label: L('Desfazer', 'Undo'), run: () => { restore(panel, s); showToast(L('Dados de volta.', 'Data restored.'), 'ok'); } });
    return r;
  };
}
// Acrescentar ou tirar uma variável não apaga mais o que já foi digitado
function keepRows(p, panel) {
  const [id, add, count] = TABLES[panel][0], refill = (rows, f) => { if (rows.some(filled)) fillRows(id, add, count, rows.map(f)); };
  raw[`${p}AddVar`] = window[`${p}AddVar`];
  window[`${p}AddVar`] = () => {
    const n = chips(`${p}-var-list`).length, rows = [...$(id).children].map(cells);
    raw[`${p}AddVar`]();
    if (n && chips(`${p}-var-list`).length > n) refill(rows, v => [...v.slice(0, -1), '', v[v.length - 1]]);
  };
  const rm = window[`${p}RemoveVar`];
  window[`${p}RemoveVar`] = i => { const n = chips(`${p}-var-list`).length, rows = [...$(id).children].map(cells); rm(i); if (n > 1) refill(rows, v => v.filter((_, j) => j !== i)); };
  undoable(`${p}RemoveVar`, panel, () => L('Variável removida.', 'Variable removed.'));
}

/* ───────── opções recolhidas: o resumo avisa o que foge do padrão ───────── */
const hiddenBy = (e, stop) => { for (let p = e; p !== stop; p = p.parentElement) if (p.style.display === 'none') return true; return false; };
export function showOpts() {
  document.querySelectorAll('.more-opts').forEach(d => {
    const diff = [...d.querySelectorAll('select, input[type=checkbox], input[type=number]')].filter(e => !e.disabled && !hiddenBy(e, d) && (e.type === 'checkbox' ? e.checked !== e.defaultChecked : e.tagName === 'SELECT' ? e.selectedIndex > 0 : e.value !== e.defaultValue));
    const name = e => (e.closest('label')?.textContent || d.querySelector(`label[for="${e.id}"]`)?.textContent || e.closest('.field-group')?.querySelector('.field-label')?.textContent || '').trim();
    d.querySelector('.more-on').textContent = diff.map(e => (e.type === 'checkbox' ? name(e) : e.tagName === 'SELECT' ? e.selectedOptions[0].textContent : `${name(e)} = ${e.value}`)).join(' · ');
  });
}

export function initFluxo() {
  const st = document.createElement('style');
  st.textContent = `#goals{margin-bottom:26px;padding-right:20px}@media(max-width:600px){#goals{padding:0 14px}}#goals h2{font-size:22px;margin:0 0 4px;color:var(--txt)}#goals p{margin:0 0 16px;font-size:13.5px;color:var(--txt2)}
.goal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:12px}.goal{background:var(--bg2);border:1px solid var(--brd2);border-radius:var(--r-card);display:flex;flex-direction:column;transition:border-color .15s}.goal:hover,.goal:focus-within{border-color:var(--x)}
.goal-go{display:flex;gap:12px;align-items:flex-start;text-align:left;background:none;border:0;padding:16px;color:var(--txt);font-family:inherit;cursor:pointer;flex:1;border-radius:inherit}.goal-i{font-size:22px;line-height:1.1}.goal-go b{display:block;font-size:14px;line-height:1.35}.goal-go small{display:block;margin-top:4px;font-size:12.5px;line-height:1.4;color:var(--txt2)}
.goal-ex{align-self:flex-start;margin:0 0 12px 50px;padding:4px 0;background:none;border:0;color:var(--x);font:inherit;font-size:12.5px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.panel:not(.has-res)>.res-bar,.panel:not(.has-res) .run-clear{display:none}.panel.folded>.in-card,.panel.folded>.base-bar{display:none!important}
.res-bar{padding:14px 18px}.res-what{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;font-size:14px;color:var(--txt);margin-bottom:10px;overflow-wrap:anywhere}.res-what span{font-size:12.5px;color:var(--txt2)}
.res-nav{display:flex;gap:6px;flex-wrap:wrap}.res-nav button{background:var(--bg3);border:1px solid var(--brd2);border-radius:16px;color:var(--txt);font-family:inherit;font-size:12.5px;padding:7px 13px;cursor:pointer;white-space:nowrap}.res-nav button:hover{border-color:var(--x)}.res-nav .res-edit{background:rgba(124,131,253,.18);border-color:var(--x)}
#res-float{position:fixed;top:8px;left:50%;transform:translate(-50%,-70px);z-index:95;max-width:calc(100vw - 16px);background:var(--bg2);border:1px solid var(--brd2);border-radius:22px;padding:5px;box-shadow:0 8px 28px rgba(0,0,0,.35);transition:transform .2s;visibility:hidden}#res-float.on{transform:translate(-50%,0);visibility:visible}
#res-float .res-nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.eco-toast.show:has(.toast-act){pointer-events:auto}.toast-act{margin-left:auto;background:none;border:0;color:var(--x);font:inherit;font-weight:700;cursor:pointer;padding:4px 6px}@media (prefers-reduced-motion:reduce){#res-float{transition:none}}`;
  document.head.appendChild(st);

  const g = $('goals'); renderGoals();
  g.addEventListener('click', e => { const b = e.target.closest('[data-goal]'); if (b) goGoal(b.dataset.goal, b.dataset.ex); });

  const f = document.createElement('div'); f.id = 'res-float'; document.body.appendChild(f); f.addEventListener('click', onBar);
  for (const panel of Object.keys(PRE)) {
    for (const c of $(`panel-${panel}`).children) { if (c === runCard(panel)) break; if (c.matches('.card:not(.base-bar)')) c.classList.add('in-card'); }
    $(`panel-${panel}`).addEventListener('click', e => { if (e.target.closest('[data-again]')) window[RUN[panel]](); else if (e.target.closest('[data-clear]')) wipe(panel); else if (e.target.closest('.res-bar')) onBar(e); else if (e.target.closest('.mode-btn') && $(`panel-${panel}`).classList.contains('has-res')) drawBar(panel); });
    // com o resultado na tela os dados ficam recolhidos: o "Limpar" vem para o lado do "Gerar análise"
    runCard(panel).querySelector('.btn-primary').insertAdjacentHTML('afterend', `<button type="button" class="btn-ghost run-clear" data-clear>${L('Limpar dados', 'Clear data')}</button>`);
    // tabela refeita (limpar, exemplo, importação): o resultado antigo não vale e os dados precisam aparecer
    for (const [id] of TABLES[panel]) new MutationObserver(() => drop(panel)).observe($(id), { childList: true });
  }
  document.addEventListener('input', e => { const p = e.target.closest('.lado-in')?.parentElement; if (p?.classList.contains('has-res') && e.target.closest('.in-card') && !e.target.id.endsWith('analysis-name')) stale(p, true); });
  onWidth(() => { for (const panel of Object.keys(PRE)) { const p = $(`panel-${panel}`), on = fits() && wants() && p.classList.contains('has-res'); if (on !== isSide(p)) { side(panel, on); drawBar(panel); } } });
  document.addEventListener('slope:result', onResult);
  ['slope:result', 'slope:opts', 'change'].forEach(ev => document.addEventListener(ev, showOpts));
  addEventListener('scroll', floatBar, { passive: true });
  const sw = window.switchTab; window.switchTab = (...a) => { const r = sw(...a); showOpts(); if ($(`panel-${active()}`)?.classList.contains('has-res')) drawBar(active()); floatBar(); return r; };
  const lang = () => { renderGoals(); document.querySelectorAll('.run-clear').forEach(b => { b.textContent = L('Limpar dados', 'Clear data'); }); if ($(`panel-${active()}`)?.classList.contains('has-res')) drawBar(active()); };
  window.fluxoRerender = () => { lang(); showOpts(); };

  const cleared = () => L('Tabela limpa.', 'Table cleared.'), sample = () => L('Exemplo carregado no lugar dos seus dados.', 'Example loaded in place of your data.');
  keepRows('m', 'multipla'); keepRows('lg', 'logistica');
  for (const [p, panel] of [['', 'nova'], ['m', 'multipla'], ['lg', 'logistica'], ['po', 'polinomial'], ['st', 'serie'], ['var', 'serie'], ['qr', 'quantilica'], ['rr', 'regularizada']]) {
    undoable(p ? `${p}ClearRows` : 'clearRows', panel, cleared);
    const ex = p ? `${p}LoadExample` : 'loadExample', load = window[ex]; window[ex] = () => { load(); stampPanel(panel); }; // exemplo não é dado da pessoa: uma base nova pode ocupar o lugar
    undoable(ex, panel, sample);
  }
  undoable('varRemoveVariable', 'serie', () => L('Variável removida.', 'Variable removed.'));
  undoable('rrRemoveVar', 'regularizada', () => L('Variável removida.', 'Variable removed.'));
}
