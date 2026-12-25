// Celular: a tela inicial são as análises salvas, e cada uma abre em tela cheia para ler, não para montar.
// Criar análise continua em "Nova". No computador nada disto aparece.
import { canReport, openRelatar } from './relatar.js';
import { ask, closeSheet, folha, sheet } from './folha.js';
import { openOf, SAVE as SAVER, saveMode } from './salvar.js';
import { chartsOf, canRecalc, coefsOf, coefTable, effectsOf, PANEL, recalc, savedX } from './recalculo.js';
import { famName, modelRecord } from './econometria.js';
import { lastOf, num, plainLines } from './conclusao.js';
import { ecoBlock, savedBlock } from './conclusaoEco.js';
import { detailPairs, kindName, loadAnalysis } from './modals.js';
import { modelReport } from './relatorioModelos.js';
import { sectionFor } from './historico.js';
import { emptyHTML } from './vazio.js';
import { showToast } from './notifications.js';
import { setLink } from '../services/computeService.js';
import { openIncoming } from './share.js';
import { avisoHTML } from './avisos.js';
import { roteiroHTML } from './roteiro.js';
import { deleteAnalysisRequest, duplicateAnalysis, fetchAnalyses, fetchAnalysis, fetchPublic, getProject, patchAnalysis } from '../services/analysisService.js';
import { isAuthenticated, net } from '../services/supabaseService.js';
import { keepItem, readItem } from '../services/guardado.js';
import { dec, esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id), mq = window.matchMedia('(max-width:640px)');
const FEED = 'analises', STEP = 20, WORK = ['guia', 'importar', 'curso', 'comparar', 'econometria', 'credito', ...Object.values(PANEL)];
let list = null, shown = STEP, proj = null, text = '', resume = null, seq = 0;
const projOf = a => (typeof a.dados?.projeto === 'string' ? a.dados.projeto : '');
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const when = iso => {
  const d = new Date(iso), n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return n === 0 ? L('hoje', 'today') : n === 1 ? L('ontem', 'yesterday') : d.toLocaleDateString(document.documentElement.lang, { day: '2-digit', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

/* ───────── resultado de cada análise: buscado e recalculado uma vez, dois por vez ───────── */
const got = new Map(), queue = []; let running = 0;
export function result(id, first) {
  if (got.has(id)) { const i = first ? queue.findIndex(q => q.id === id) : -1; if (i > 0) queue.unshift(...queue.splice(i, 1)); return got.get(id); }
  const p = new Promise((ok, no) => { queue[first ? 'unshift' : 'push']({ id, ok, no }); });
  got.set(id, p); p.catch(() => got.delete(id));
  if (got.size > 60) got.delete(got.keys().next().value);
  pump(); return p;
}
function pump() {
  while (running < 2 && queue.length) {
    const { id, ok, no } = queue.shift(); running++;
    (async () => {
      const a = await fetchAnalysis(id); let x = savedX(a), err = '';
      const kept = async () => (await readItem((await net.who()).user, id))?.x || null; // sem internet, vale o resultado guardado
      if (canRecalc(a)) try { x = net.off ? await kept() : await recalc(a); } catch (e) { x = net.off ? await kept() : null; if (!x) err = e.message; }
      if (net.off) setTimeout(() => got.delete(id)); else if (!err) net.who().then(w => keepItem(w.user, a, x));
      return { a, x, err };
    })()
      .then(ok, no).finally(() => { running--; pump(); });
  }
}
export const linesOf = ({ a, x }) => {
  if (x && !['eco', 'credito'].includes(x.kind)) return plainLines(x.kind, x.res);
  const box = document.createElement('div'); box.innerHTML = x?.eco ? ecoBlock(x.eco, x.arg) : savedBlock(a);
  return [...box.querySelectorAll('li')].map(l => l.innerHTML);
};

/* ───────── miniatura ───────── */
function thumb(x) {
  const { kind, res: r } = x;
  if (kind === 'eco') {
    const l = effectsOf(coefsOf(x)).slice(0, 5), e = l.map(c => (Number.isFinite(c.se) ? 1.96 * c.se : 0)); if (!l.length) return '';
    const lo = Math.min(0, ...l.map((c, i) => c.b - e[i])), hi = Math.max(0, ...l.map((c, i) => c.b + e[i])), X = v => (10 + (v - lo) / ((hi - lo) || 1) * 300).toFixed(1), y = i => (84 * (i + 1) / (l.length + 1)).toFixed(1);
    return `<svg class="cel-th" viewBox="0 0 320 84" aria-hidden="true"><path class="z" d="M${X(0)} 6V78"/>${l.map((c, i) => `<path${c.p < 0.05 ? '' : ' class="n"'} d="M${X(c.b - e[i])} ${y(i)}H${X(c.b + e[i])}"/><circle cx="${X(c.b)}" cy="${y(i)}" r="3.5"/>`).join('')}</svg>`;
  }
  const W = 320, H = 84, P = 7, every = l => { const s = Math.ceil(l.length / 140); return l.filter((_, i) => i % s === 0); };
  let dots = [], line = [], next = [], flat = false;
  const by = (x, y) => x.map((v, i) => [v, y[i]]).sort((a, b) => a[0] - b[0]);
  if (kind === 'nova') { dots = by(r.xs, r.ys); line = [dots[0][0], dots.at(-1)[0]].map(v => [v, r.b0 + r.b1 * v]); }
  else if (kind === 'polinomial') { dots = by(r.xs, r.ys); line = by(r.xs, r.yhat); }
  else if (kind === 'quantilica') { dots = by(r.xs, r.ys); const t = [...r.taus].sort((a, b) => Math.abs(a - 0.5) - Math.abs(b - 0.5))[0], q = r.quantileResults[t]; line = [dots[0][0], dots.at(-1)[0]].map(v => [v, q.b0 + q.b1 * v]); }
  else if (kind === 'multipla' || kind === 'regularizada') { const y = r.Y || r.ys, h = kind === 'multipla' ? r.yhat : r[r.type === 'ridge' ? 'ridge' : 'lasso'].yhat; dots = by(h, y); const lo = Math.min(...h), hi = Math.max(...h); line = [[lo, lo], [hi, hi]]; }
  else if (kind === 'credito') { flat = true; line = ((r.test || r.train).curve || []).map(p => [p.good, p.bad]); }
  else if (kind === 'logistica') {
    const o = r.probs.map((p, i) => [p, r.Y[i]]).sort((a, b) => b[0] - a[0]), pos = r.Y.filter(v => v === 1).length, neg = r.Y.length - pos; let tp = 0, fp = 0; flat = true;
    line = [[0, 0]]; o.forEach(([p, y], i) => { if (y === 1) tp++; else fp++; if (o[i + 1]?.[0] !== p) line.push([fp / neg, tp / pos]); });
  } else {
    const v = r.model === 'var' ? r.matrix.map(l => l[0]) : r.values, f = r.model === 'var' ? r.forecast.map(l => l[0]) : r.model === 'arima' ? r.forecastY : r.model === 'classic' ? r.projValues : [];
    line = v.map((y, i) => [i, y]); next = f?.length ? [[v.length - 1, v.at(-1)], ...f.map((y, i) => [v.length + i, y])] : [];
  }
  const all = [...dots, ...line, ...next].filter(p => p.every(Number.isFinite)); if (all.length < 2) return '';
  const ext = i => { const v = all.map(p => p[i]), lo = v.reduce((a, b) => Math.min(a, b)), hi = v.reduce((a, b) => Math.max(a, b)); return flat ? [0, 1] : [lo, hi === lo ? lo + 1 : hi]; }, [x0, x1] = ext(0), [y0, y1] = ext(1);
  const X = v => (P + (v - x0) / (x1 - x0) * (W - 2 * P)).toFixed(1), Y = v => (H - P - (v - y0) / (y1 - y0) * (H - 2 * P)).toFixed(1), path = l => l.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
  return `<svg class="cel-th" viewBox="0 0 ${W} ${H}" aria-hidden="true">${every(dots).map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3"/>`).join('')}<path d="${path(every(line))}"${kind === 'serie' ? ' class="s"' : ''}/>${next.length ? `<path d="${path(next)}" class="f"/>` : ''}</svg>`;
}

/* ───────── lista ───────── */
export const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); fillCard(e.target); } }), { rootMargin: '150px' });
async function fillCard(c) {
  const box = c.querySelector('.cel-in');
  try {
    const r = await result(c.dataset.id), l = linesOf(r); if (!c.isConnected) return;
    let t = ''; try { t = r.x ? thumb(r.x) : ''; } catch (e) { console.warn('miniatura:', e); }
    const kv = l.length ? '' : detailPairs(r.a).filter(p => p[1] && p[1] !== '—').slice(0, 2).map(p => `${esc(p[0])}: <b>${esc(p[1])}</b>`).join(' · ');
    const say = r.a.tipo === 'risco_credito' && l[1] || l[0] || kv; // no crédito, a segunda frase diz se o modelo é bom
    box.innerHTML = `${t}${say ? `<p>${say}</p>` : ''}`;
  } catch { box.innerHTML = `<p>${L('Não foi possível carregar o resumo.', 'Could not load the summary.')}</p>`; }
  c.removeAttribute('aria-busy');
}
const match = () => { const w = plain(text).split(/\s+/).filter(Boolean); return list.filter(a => (proj === null || projOf(a) === proj) && w.every(t => plain([a.nome, a.label_x, a.label_y, a.dados?.labelX, a.dados?.labelY, projOf(a), kindName(a)].join(' ')).includes(t))); };
export const cardHTML = (a, showProj) => `<button type="button" class="cel-card" data-id="${esc(a.id)}" aria-busy="true"><span class="history-title">${esc(a.nome)}</span><small>${kindName(a)} · ${when(a.created_at)}${projOf(a) && showProj ? ` · 📁 <span class="history-title cel-p">${esc(projOf(a))}</span>` : ''}</small><div class="cel-in"><i class="cel-wait"></i></div></button>`;
function drawList() {
  const box = $('cel-list'), l = match(); if (!box) return;
  io.disconnect();
  box.innerHTML = l.slice(0, shown).map(a => cardHTML(a, proj === null)).join('')
    || `<p class="hist-count">${L('Nada com esse filtro.', 'Nothing matches this filter.')}</p>`;
  if (l.length > shown) box.insertAdjacentHTML('beforeend', `<button type="button" class="btn-ghost cel-more" data-c="more">${L(`Ver mais ${Math.min(STEP, l.length - shown)}`, `Show ${Math.min(STEP, l.length - shown)} more`)}</button>`);
  box.querySelectorAll('.cel-card').forEach(c => io.observe(c));
}
function drawFeed() {
  const box = $(`panel-${FEED}`), P = [...new Set(list.map(projOf))].filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (proj !== null && !P.includes(proj)) proj = null;
  const chip = (v, t, on) => `<button type="button" class="base-chip${on ? ' on' : ''}" data-p="${esc(v)}" aria-pressed="${on}">${esc(t)}</button>`;
  box.innerHTML = `<h2 class="cel-h">${L('Minhas análises', 'My analyses')}</h2>${goOn()}${avisoHTML()}
    ${list.length > 6 ? `<input type="search" class="cel-find" value="${esc(text)}" aria-label="${L('Buscar análise', 'Search analyses')}" placeholder="${L('Buscar por nome, variável ou projeto', 'Search by name, variable or project')}">` : ''}
    ${P.length ? `<div class="cel-chips" role="group" aria-label="${L('Projeto', 'Project')}">${chip('*', L('Todas', 'All'), proj === null)}${P.map(p => chip(p, p, proj === p)).join('')}</div>` : ''}<div id="cel-list"></div>`;
  drawList();
}
// O site reabriu com uma análise pela metade: um toque volta a ela
const goOn = () => { const b = resume && document.querySelector(`#models-subbar .tab-btn[onclick*="'${resume.panel}'"]`), t = b ? b.textContent : resume?.panel === 'credito' ? $('seg-credito').textContent : resume?.panel === 'econometria' ? $(resume.anti ? 'seg-antitruste' : 'seg-econometria').textContent : ''; return t ? `<button type="button" class="cel-go" data-c="resume"><span>${L('Continuar de onde parou', 'Continue where you left off')}</span><b>${esc(t)}</b></button>` : ''; };
async function feed() {
  const box = $(`panel-${FEED}`), n = ++seq;
  if (!list) box.innerHTML = `<h2 class="cel-h">${L('Minhas análises', 'My analyses')}</h2><p class="hist-count">${window.t('hist-loading')}</p>`;
  const none = (logged) => { list = null; box.innerHTML = `<h2 class="cel-h">${L('Minhas análises', 'My analyses')}</h2>${goOn()}${roteiroHTML()}${logged ? emptyHTML('📊', L('Suas análises aparecem aqui', 'Your analyses show up here'), L('Crie a primeira no celular ou no computador. Ao salvar, ela fica pronta para ver aqui.', 'Create the first one on your phone or computer. Once saved, it is ready to view here.'), ['start', 'sample']) : emptyHTML('📊', L('Suas análises aparecem aqui', 'Your analyses show up here'), L('Entre na sua conta para ver o que você salvou. Ou veja um exemplo pronto.', 'Log in to see what you saved. Or look at a ready-made example.'), ['login', 'sample', 'start'], FEED)}`; };
  try {
    if (!await isAuthenticated()) { if (n === seq) none(false); return; }
    const all = (await fetchAnalyses()).filter(a => a.tipo !== 'base'); if (n !== seq) return;
    if (!all.length) none(true); else { list = all; drawFeed(); }
  } catch (e) { console.warn('análises:', e); if (n === seq) box.innerHTML = `<h2 class="cel-h">${L('Minhas análises', 'My analyses')}</h2><p style="color:var(--acc);font-size:13px">${window.t('hist-error')}</p><button type="button" class="btn-ghost" data-c="retry">${L('Tentar de novo', 'Try again')}</button>`; }
}

/* ───────── análise em tela cheia ───────── */
let visor, cur = null, charts = [], pushed = false, quiet = ''; // quiet: abrir uma análise salva não puxa a tela cheia
const seen = {};
const vars = m => effectsOf(coefsOf({ kind: 'eco', models: [m] }), 5000).length;
export const KPI = {
  eco: (r, { models: m }) => (m.length > 1 ? [[L('Modelos', 'Models'), num(m.length)], [L('Linhas', 'Rows'), num(m[0].n)], [L('Variáveis', 'Variables'), num(Math.max(...m.map(vars)))]]
    : [[L('Linhas', 'Rows'), num(m[0].n)], Number.isFinite(m[0].r2_within) ? [L('R² nos grupos', 'R² within'), num(m[0].r2_within)] : Number.isFinite(m[0].pseudo_r2) ? ['Pseudo R²', num(m[0].pseudo_r2)] : ['R²', num(m[0].r2)], [L('Variáveis', 'Variables'), num(vars(m[0]))]]),
  credito: r => [['AUC', num((r.test || r.train).auc)], [L('Clientes', 'Customers'), num(r.n)], [L('Calote', 'Defaults'), Number.isFinite(r.rate) ? `${num(100 * r.rate)}%` : '—']],
  nova: r => [['R²', num(r.r2)], [L('Efeito de X', 'Effect of X'), num(r.b1)], [L('Linhas', 'Rows'), num(r.n)]],
  multipla: r => [[L('R² ajustado', 'Adjusted R²'), num(r.r2adj)], [L('Erro típico', 'Typical error'), num(r.se)], [L('Linhas', 'Rows'), num(r.n)]],
  logistica: r => [['AUC', num(r.auc)], [L('R² McFadden', 'McFadden R²'), num(r.mcFaddenR2)], [L('Linhas', 'Rows'), num(r.n ?? r.Y.length)]],
  polinomial: r => [[L('R² ajustado', 'Adjusted R²'), num(r.r2adj)], [L('Grau', 'Degree'), num(r.degree)], [L('Linhas', 'Rows'), num(r.n)]],
  quantilica: r => { const t = [...r.taus].sort((a, b) => Math.abs(a - 0.5) - Math.abs(b - 0.5))[0]; return [[`${L('Efeito', 'Effect')} (τ = ${dec(t)})`, num(r.quantileResults[t].b1)], [L('Quantis', 'Quantiles'), num(r.taus.length)], [L('Linhas', 'Rows'), num(r.xs.length)]]; },
  regularizada: r => { const m = r[r.type === 'ridge' ? 'ridge' : 'lasso']; return [['R²', num(m.r2)], ['λ', dec(r.lambda)], [L('Linhas', 'Rows'), num((r.Y || r.ys).length)]]; },
  serie: r => ({
    classic: () => [[L('Próximo', 'Next'), num(r.projValues?.[0])], [L('Média', 'Mean'), num(r.ym)], [L('Períodos', 'Periods'), num(r.values.length)]],
    arima: () => [[L('Próximo', 'Next'), num(r.forecastY[0])], ['AIC', num(r.aic)], [L('Períodos', 'Periods'), num(r.values.length)]],
    garch: () => [[L('Persistência', 'Persistence'), num(r.persistence)], ['AIC', num(r.aic)], [L('Períodos', 'Periods'), num(r.values.length)]],
    var: () => [[L('Séries', 'Series'), num(r.varNames.length)], [L('Defasagens', 'Lags'), num(r.p)], [L('Períodos', 'Periods'), num(r.matrix.length)]],
  })[r.model](),
};
const act = (k, i, t) => `<button type="button" data-v="${k}"><span aria-hidden="true">${i}</span>${t}</button>`;
function drop() { charts.forEach(c => c.destroy()); charts = []; }
function hide() { if (!visor?.classList.contains('open')) return; if (cur?.shared) leaveLink(); visor.classList.remove('open'); document.documentElement.classList.remove('cel-lock'); drop(); visor.innerHTML = ''; const b = document.querySelector(`.cel-card[data-id="${CSS.escape(cur?.id || '')}"]`); cur = null; b?.focus({ preventScroll: true }); }
function shut() { const link = !!cur?.shared; hide(); if (pushed) { pushed = false; if (!link) { document.dispatchEvent(new CustomEvent('slope:back')); history.back(); } } }
function build() {
  if (!visor) {
    visor = document.createElement('div'); visor.id = 'visor'; visor.setAttribute('role', 'dialog'); visor.setAttribute('aria-modal', 'true'); document.body.appendChild(visor);
    visor.addEventListener('click', onVisor);
    visor.addEventListener('scroll', e => { if (e.target.matches?.('.vz-car')) dots(e.target); }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && visor.classList.contains('open') && !document.querySelector('#lens.open,#mr-overlay.open,#cel-sheet.open,#friend-pick-overlay.open')) shut(); });
  }
  if (!pushed) { history.pushState({ visor: 1 }, ''); pushed = true; }
  visor.classList.add('open'); document.documentElement.classList.add('cel-lock');
}
export async function openVisor(id) {
  build();
  const a = list?.find(x => x.id === id); cur = { id, a };
  visor.innerHTML = `${top(a)}<div class="vz-body"><div class="card"><i class="cel-wait"></i></div></div>`; visor.querySelector('[data-v=back]').focus();
  try { const r = await result(id, true); if (cur?.id !== id) return; cur = { id, ...r, a: { ...r.a, nome: a?.nome || r.a.nome } }; drawVisor(); }
  catch (e) { console.warn('visor:', e); if (cur?.id === id) visor.querySelector('.vz-body').innerHTML = `<div class="card"><p style="color:var(--acc);font-size:13px">${window.t('toast-load-analysis-err')}</p></div>`; }
}
/* ───────── análise recém-calculada: mesma tela, ainda sem salvar ───────── */
const TIPO = Object.fromEntries(Object.entries(PANEL).map(([t, p]) => [p, t]));
export const RUN = { nova: 'runRegression', multipla: 'runMultiple', logistica: 'runLogistic', polinomial: 'runPolynomial', serie: 'runSerie', quantilica: 'runQuantile', regularizada: 'runRegularized' };
const PRE = { nova: '', multipla: 'm-', logistica: 'lg-', polinomial: 'po-', serie: 'st-', quantilica: 'qr-', regularizada: 'rr-' };
const ECO = { reg: 'construtor', credito: 'risco_credito' };
const nameIn = p => $(p === 'construtor' ? 'eco-modelname' : p === 'risco_credito' ? 'cr-name' : `${PRE[p]}analysis-name`);
export function fresh(panel) { // o resultado da aba no formato de uma análise salva
  const r = lastOf[panel], lx = r.labelX ?? r.lx, ly = r.labelY ?? r.ly;
  return { nome: nameIn(panel).value.trim() || L('Análise', 'Analysis'), tipo: TIPO[panel], label_x: lx, label_y: ly, created_at: new Date().toISOString(),
    dados: { ...r, labelX: r.names ? r.names.join(', ') : lx, labelY: ly, modelo: r.model, varNames: r.varNames || r.names, n: r.n ?? r.T ?? (r.Y || r.ys || r.values || []).length,
      ...(panel === 'quantilica' ? { quantisSalvos: r.taus.map(t => ({ tau: t, ...r.quantileResults[t] })) } : {}) } };
}
export function openFresh(panel) {
  if (!lastOf[panel]) return;
  build(); cur = { id: null, fresh: panel, a: fresh(panel), x: { kind: panel, res: lastOf[panel] } }; drawVisor(); visor.querySelector('[data-v=back]').focus();
}
// Modelo do Construtor ou de crédito: os dados ficam na aba; a leitura usa o resultado
export function ecoView(kind, arg) {
  const tipo = ECO[kind], now = new Date().toISOString(); let a, x;
  if (kind === 'reg') { const m = modelRecord(arg, ''); x = { kind: 'eco', models: [m] }; a = { nome: `${famName(m)} · ${m.depvar}`, tipo, label_y: m.depvar, created_at: now, dados: { v: 1, kind: 'modelo', models: [m] } }; }
  else { x = { kind: 'credito', res: arg.r }; a = { nome: nameIn(tipo)?.value.trim() || 'Modelo de PD', tipo, label_y: arg.r.target, created_at: now, dados: arg.r }; }
  return { fresh: tipo, a, x: { ...x, eco: kind, arg } };
}
function openEco(kind, arg) {
  build(); cur = { id: null, ...ecoView(kind, arg) }; drawVisor(); visor.querySelector('[data-v=back]').focus();
}
async function save(panel, a) {
  const p = getProject(), hint = p ? L(`Entra no projeto ${p}.`, `Goes into project ${p}.`) : '';
  const name = go => ask(L('Nome da análise', 'Analysis name'), a.nome, 120, async v => { if (!v) throw new Error(L('Escreva um nome.', 'Enter a name.')); nameIn(panel).value = v; await go(); }, [], hint);
  if (panel === 'construtor') {
    const up = document.querySelector('#eco-regout [data-act=acc-update]'), add = () => name(() => document.querySelector('#eco-regout [data-act=acc-save]').click());
    return up ? sheet(L('Salvar análise', 'Save analysis'), [['🔄', L('Atualizar o modelo salvo', 'Update the saved model'), () => up.click()], ['➕', L('Salvar como nova', 'Save as new'), add]]) : add();
  }
  if (panel === 'risco_credito') { const go = () => document.querySelector('#credito-root [data-act=save]').click(); return openOf(panel) ? go() : name(go); }
  const fn = window[SAVER[TIPO[panel]]], m = await saveMode(TIPO[panel]);
  if (m === 'over') await fn('over'); else if (m) name(() => fn('new'));
}
// Salvou (por aqui ou pela aba): a tela vira a da análise salva, sem recalcular
function onSaved({ detail: d }) {
  if (!d.id) return;
  got.delete(d.id); // a miniatura e os números antigos não valem mais
  if (!mq.matches) return;
  const p = PANEL[d.tipo] || d.tipo, x = cur?.fresh === p ? cur.x : PANEL[d.tipo] && lastOf[p] && { kind: p, res: lastOf[p] }, a = { ...d, created_at: new Date().toISOString() };
  if (x) got.set(d.id, Promise.resolve({ a, x, err: '' }));
  if (cur?.fresh && cur.fresh === p) { cur = { id: d.id, a, x, err: '' }; drawVisor(); }
  if (document.querySelector(`#panel-${FEED}.active`)) feed(); // nas outras abas, a lista se refaz ao entrar
}
/* ───────── link público: a análise abre para quem não tem conta ───────── */
const NUMS = ['n', 'k', 'p', 'd', 'q', 'P', 'D', 'Q', 's', 'degree', 'lambda', 'futureN'], TITLE = document.title;
export async function checkPublicLink() {
  const m = /^#ver=([\w-]{24})$/.exec(location.hash); if (!m) return;
  const me = { id: null, shared: m[1] }; document.documentElement.classList.add('vendo');
  build(); cur = me; setLink(m[1]);
  visor.innerHTML = `${top(null)}<div class="vz-body"><div class="card"><i class="cel-wait"></i></div></div>`;
  try {
    const a = await fetchPublic(m[1]); if (cur !== me) return;
    a.dados = a.dados && typeof a.dados === 'object' ? a.dados : {}; for (const k of NUMS) if (a.dados[k] != null && typeof a.dados[k] !== 'number') delete a.dados[k]; // veio de outra pessoa: só número onde se espera número
    let x = null, err = ''; try { x = savedX(a); if (canRecalc(a)) x = await recalc(a); } catch (e) { err = e.message; }
    if (cur !== me) return; cur = { ...me, a, x, err }; drawVisor(); document.title = `${a.nome} · Slope`;
  } catch (e) { if (cur?.shared !== m[1]) return; const why = cur === me ? e.message : L('Não foi possível mostrar esta análise.', 'This analysis could not be shown.'); cur = me; visor.innerHTML = `${top(null)}<div class="vz-body"></div>`; visor.querySelector('.vz-body').innerHTML = `<div class="card"><div class="vazio"><div class="vazio-i" aria-hidden="true">🔗</div><b>${esc(why)}</b><p>${L('Peça um link novo a quem enviou.', 'Ask the sender for a new link.')}</p></div></div>`; }
}
function leaveLink() { setLink(''); document.documentElement.classList.remove('vendo'); document.title = TITLE; if (/^#ver=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); }
const top = a => `<div class="vz-top"><button type="button" data-v="back" aria-label="${L('Voltar', 'Back')}">←</button><div><b class="history-title">${esc(a?.nome || '')}</b><small>${!a ? '' : cur.fresh ? `${kindName(a)} · <em>${L('não salva', 'not saved')}</em>` : `${kindName(a)} · ${when(a.created_at)}`}</small></div>${cur.fresh || cur.shared || net.off ? '' : `<button type="button" data-v="more" aria-label="${L('Mais opções', 'More options')}">⋯</button>`}</div>`;
function drawVisor() {
  const { a, x, err } = cur, l = linesOf(cur), kv = detailPairs(a), y = visor.querySelector('.vz-body')?.scrollTop || 0; drop();
  visor.setAttribute('aria-label', a.nome);
  let k = []; try { k = x ? KPI[x.kind](x.res, x) : kv.filter(p => /^[<−-]?\d/.test(p[1]) && p[1].length < 13).slice(0, 3); } catch (e) { console.warn('números:', e); }
  const li = p => p.map(t => `<li>${t}</li>`).join(''), few = x && l.length > 3 ? l.slice(0, 2) : l; // com gráfico, a conclusão começa curta para ele aparecer logo
  const ch = x ? chartsOf(x) : [], open = ['relatorio', 'construtor', 'risco_credito'].includes(a.tipo), pred = x && !['serie', 'eco', 'credito'].includes(x.kind);
  visor.innerHTML = `${top(a)}<div class="vz-body">
    ${err ? `<div class="alert alert-warn">${esc(err)}</div>` : ''}
    ${l.length ? `<div class="card plain-card"><div class="card-title">💬 ${L('Em poucas palavras', 'In a few words')}</div><ul class="plain-list">${li(few)}</ul>${few.length < l.length ? `<details class="vz-rest"><summary>${L(`Mais ${l.length - few.length} pontos e cuidados`, `${l.length - few.length} more points and caveats`)}</summary><ul class="plain-list">${li(l.slice(few.length))}</ul></details>` : ''}</div>` : ''}
    ${ch.length ? `<div class="card vz-charts"><div class="vz-car" tabindex="0" aria-label="${L('Gráficos', 'Charts')}">${ch.map((c, i) => `<section><div class="diag-title">${esc(c.t)}</div><div class="vz-cv"><canvas id="vz-c${i}"></canvas></div>${c.cap ? `<p>${esc(c.cap)}</p>` : ''}</section>`).join('')}</div>${ch.length > 1 ? `<div class="vz-dots"><button type="button" data-v="prev" aria-label="${L('Gráfico anterior', 'Previous chart')}">‹</button><span role="status"></span><button type="button" data-v="next" aria-label="${L('Próximo gráfico', 'Next chart')}">›</button></div>` : ''}</div>` : ''}
    ${k.length ? `<div class="vz-kpi">${k.map(([t, v]) => `<div class="metric"><div class="metric-val">${esc(v)}</div><div class="metric-lab">${esc(t)}</div></div>`).join('')}</div>` : ''}
    ${open && a.tipo !== 'relatorio' && !cur.fresh && !cur.shared && !net.off ? `<p class="vz-note">${L('Toque em "Abrir" para ver a análise completa.', 'Tap "Open" to see the full analysis.')}</p>` : ''}
    <details class="card vz-all"${x || l.length ? '' : ' open'}><summary>${L('Todos os números', 'All the numbers')}</summary>${x ? coefTable(x).replace('<table>', '<div class="tbl-wrap"><table class="data-table">').replace('</table>', '</table></div>') : ''}${kv.filter(p => !(x && /^β/.test(p[0]))).map(p => `<div class="modal-row"><span class="modal-row-key">${esc(p[0])}</span><span class="modal-row-val">${esc(p[1])}</span></div>`).join('')}</details></div>
    <div class="vz-bar">${cur.fresh ? act('save', '💾', L('Salvar', 'Save')) : a.tipo === 'relatorio' || cur.shared || net.off ? '' : act('send', '🔗', L('Enviar', 'Send'))}${a.tipo === 'relatorio' ? '' : act('report', '📑', L('Relatório', 'Report'))}${pred && !cur.shared && !(net.off && !cur.fresh) ? act('pred', '🔮', L('Prever', 'Predict')) : ''}${cur.shared ? (a.tipo === 'construtor' ? '' : act('load', '📂', L('Abrir no Slope', 'Open in Slope'))) : cur.fresh ? act('edit', '✏️', L('Dados', 'Edit data')) : net.off ? '' : act('edit', open ? '📂' : '✏️', open ? L('Abrir', 'Open') : L('Editar', 'Edit'))}</div>`;
  ch.forEach((c, i) => { try { charts.push(c.go(`vz-c${i}`)); } catch (e) { console.warn('gráfico:', c.t, e); $(`vz-c${i}`)?.closest('section').remove(); } });
  const car = visor.querySelector('.vz-car'); if (car) dots(car);
  visor.querySelector('.vz-body').scrollTop = y;
}
const at = car => Math.round(car.scrollLeft / car.clientWidth);
function dots(car) { const s = car.parentElement.querySelector('.vz-dots span'), n = car.children.length, i = at(car); if (!s) return; const t = `${i + 1} ${L('de', 'of')} ${n}`; if (s.textContent !== t) s.textContent = t; s.previousElementSibling.disabled = i === 0; s.nextElementSibling.disabled = i === n - 1; }
async function onVisor(e) {
  const b = e.target.closest('[data-v]'); if (!b || !cur) return;
  const k = b.dataset.v, { a, id, x, fresh: panel } = cur;
  if (k === 'back') return shut();
  if (k === 'prev' || k === 'next') { const c = visor.querySelector('.vz-car'); c.scrollTo({ left: (at(c) + (k === 'next' ? 1 : -1)) * c.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return; }
  if (!a?.dados) return; // ainda carregando
  if (panel) {
    if (k === 'save') { b.disabled = true; try { await save(panel, a); } finally { b.disabled = false; } }
    else if (k === 'report' && panel === 'construtor') { shut(); window.slopeEco.showSub('rel'); scrollTo(0, 0); }
    else if (k === 'report' && panel === 'risco_credito') { shut(); document.querySelector('#cr-sub [data-sub=rep]').click(); scrollTo(0, 0); }
    else if (k === 'report') modelReport(panel);
    else { shut(); if (k === 'pred') toPred(panel); else if (!(panel in PRE)) scrollTo(0, 0); else { const f = $(`panel-${panel}`); if (f.classList.contains('folded')) f.querySelector('.res-bar [data-fold]').click(); scrollTo(0, 0); } }
    return;
  }
  if (k === 'load') { shut(); openIncoming(a); return; }
  if (k === 'send') return sheet(L('Enviar análise', 'Send analysis'), [
    ['🔗', a.dados.linkPublico ? L('Link ativo: copiar ou cancelar', 'Active link: copy or cancel') : L('Criar um link para ver a análise', 'Create a link to view the analysis'), () => window.copyShareLink(id)],
    ...(a.tipo === 'construtor' ? [] : [['👥', L('Para um amigo do Slope', 'To a Slope friend'), () => window.openShareWithFriendModal(id)], ['📋', L('Copiar resumo em texto', 'Copy text summary'), () => window.copyShareText(id)]])]);
  if (k === 'more') return sheet(a.nome, [
    ['✏️', L('Renomear', 'Rename'), () => ask(L('Nome da análise', 'Analysis name'), a.nome, 120, async v => { if (!v) throw new Error(L('Escreva um nome.', 'Enter a name.')); await patchAnalysis(id, { nome: v }); change(id, i => { i.nome = v; }); showToast(L('Nome alterado.', 'Renamed.'), 'ok'); })],
    ['📁', projOf(a) ? L('Mudar de projeto', 'Change project') : L('Pôr em um projeto', 'Add to a project'), () => ask(L('Projeto (vazio tira)', 'Project (empty removes)'), projOf(a), 60, async v => { await patchAnalysis(id, { projeto: v }); change(id, i => { i.dados = { ...i.dados, projeto: v }; }); showToast(v ? L(`Está no projeto ${v}.`, `Now in project ${v}.`) : L('Fora de projetos.', 'Not in any project.'), 'ok'); }, [...new Set((list || []).map(projOf))].filter(Boolean))],
    ['⧉', L('Duplicar', 'Duplicate'), async () => { await duplicateAnalysis(id); showToast(L('Cópia criada.', 'Copy created.'), 'ok'); feed(); }],
    ['🗑', L('Excluir', 'Delete'), async () => { if (!confirm(L('Excluir esta análise permanentemente?', 'Delete this analysis permanently?'))) return; await deleteAnalysisRequest(id); got.delete(id); showToast(window.t('toast-deleted-analysis'), 'ok'); shut(); await feed(); window.loadHistory(); window.updateProfileStats(); }, true]]);
  b.disabled = true;
  try {
    if (k === 'report') modelReport({ name: a.nome, one: true, secs: [await sectionFor(a, x)], id: [] });
    else { shut(); if (a.tipo === 'risco_credito') quiet = 'credito'; await loadAnalysis(a); scrollTo(0, 0); if (k === 'pred') toPred(x.kind); }
  } catch (err) { console.error('visor:', err); showToast(window.t('toast-load-analysis-err'), 'err'); } finally { b.disabled = false; }
}
const toPred = kind => setTimeout(() => { const c = $({ nova: 'pred-x', multipla: 'm-px-0', logistica: 'lg-px-0', polinomial: 'po-pred-x', quantilica: 'qr-pred-x', regularizada: 'rr-px-0' }[kind])?.closest('.card'); if (c) scrollTo({ top: scrollY + c.getBoundingClientRect().top - 64 }); }, 500);
function change(id, f) { const i = list?.find(z => z.id === id); if (i) f(i); if (cur?.id === id && cur.a !== i) f(cur.a); got.get(id)?.then(r => f(r.a), () => {}); if (cur?.id === id) drawVisor(); if (list) drawFeed(); window.loadHistory(); }

/* ───────── barra de baixo ───────── */
const go = (p, b) => window.switchTab(p, $(b));
const NAV = () => [['cel-feed', '📊', L('Análises', 'Analyses'), 1], ['cel-new', '➕', L('Nova', 'New'), 2], ['cel-more', '☰', L('Mais', 'More'), 4]];
function labels() { NAV().forEach(([id, i, t]) => { const b = $(id); b.querySelector('.sb-lab').textContent = t; b.title = t; }); $('cel-start').innerHTML = `<button type="button" class="cel-go" data-c="data"><span>${L('Já tem uma planilha?', 'Already have a spreadsheet?')}</span><b>📂 ${L('Carregar meus dados', 'Load my data')}</b></button>`; }
function mark(p) {
  if (!mq.matches) return;
  document.querySelectorAll('.cel-nav').forEach(b => b.classList.remove('active'));
  const id = p === FEED ? 'cel-feed' : WORK.includes(p) ? 'cel-new' : p === 'yahoo' ? '' : 'cel-more'; if (id) $(id).classList.add('active');
}
/* ───────── instalar na tela inicial ───────── */
let offer = null;
window.addEventListener('beforeinstallprompt', e => { if (!mq.matches) return; e.preventDefault(); offer = e; });
window.addEventListener('appinstalled', () => { offer = null; showToast(L('Slope instalado.', 'Slope installed.'), 'ok'); });
const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent), alone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canInstall = () => !alone() && (!!offer || iOS);
async function install() {
  if (offer) { const p = offer; offer = null; await p.prompt(); return; }
  folha(`<ol class="plain-list cs-steps"><li>${L('Abra esta página no Safari.', 'Open this page in Safari.')}</li><li>${L('Toque no botão Compartilhar.', 'Tap the Share button.')}</li><li>${L('Escolha "Adicionar à Tela de Início".', 'Choose "Add to Home Screen".')}</li></ol>`, L('Instalar o aplicativo', 'Install the app'));
}
function more() {
  const f = $('friends-badge'), n = f?.style.display === 'none' ? '' : f?.textContent;
  sheet(L('Mais', 'More'), [...(canInstall() ? [['📲', L('Instalar o aplicativo', 'Install the app'), install]] : []), ['📚', L('Histórico: comparar e projetos', 'History: compare and projects'), () => go('historico', 'btn-historico')], ['📂', L('Meus dados', 'My data'), () => go('importar', 'btn-dados')],
    ['🔗', L('Compartilhar', 'Share'), () => go('compartilhar', 'btn-compartilhar')], ['👥', L('Amigos', 'Friends'), () => go('amigos', 'btn-amigos'), false, n], ['👤', L('Meu perfil', 'My profile'), () => window.goProfile()], ...(canReport() ? [['🐞', L('Relatar problema', 'Report a problem'), openRelatar]] : []), ['ℹ️', L('Sobre o Slope', 'About Slope'), () => window.openAbout()]]);
}

// Chamado depois do login: no celular, a porta de entrada é a lista
export function startPhone(draft) {
  if (!mq.matches || !$(`panel-${FEED}`)) return false;
  resume = draft && [...Object.values(PANEL), 'comparar', 'econometria', 'credito'].includes(draft.panel) ? { panel: draft.panel, anti: draft.anti } : null;
  window.switchTab(FEED, $('cel-feed')); return true;
}

const STYLE = `.cel-nav,#cel-start,.cel-only{display:none!important}.vz-top em{font-style:normal;color:var(--acc2)}
.cel-h{font-size:22px;margin:0 0 14px;color:var(--txt)}.cel-chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:0 -14px 14px;padding:0 14px}.cel-chips::-webkit-scrollbar{display:none}.cel-chips .base-chip{flex:none;padding:8px 14px;font-size:13px}
.cel-card{display:block;width:100%;text-align:left;background:var(--bg2);border:1px solid var(--brd);border-radius:var(--r-card);box-shadow:var(--shadow-card);padding:15px 16px;margin-bottom:12px;color:var(--txt);font-family:inherit;cursor:pointer}
.cel-card:active{border-color:var(--x)}.cel-card>.history-title{display:block;margin:0;overflow-wrap:anywhere}.cel-card small{display:block;font-size:12px;color:var(--txt2);margin-top:3px}.cel-card .cel-p{font-size:inherit;font-weight:inherit;color:inherit;display:inline;margin:0}
.cel-card p{margin:10px 0 0;font-size:13.5px;line-height:1.5;color:var(--txt2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.cel-card p b{color:var(--txt)}
.cel-th{display:block;width:100%;height:auto;margin-top:12px;background:var(--bg3);border-radius:8px}.cel-th circle{fill:var(--x);opacity:.75}.cel-th path{fill:none;stroke:var(--y);stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round}.cel-th path.s{stroke:var(--x)}.cel-th path.z{stroke:var(--txt3);stroke-width:1;stroke-dasharray:3 3}.cel-th path.n{stroke:var(--txt3)}.cel-th path.f{stroke:var(--y);stroke-dasharray:5 4}
.cel-wait{display:block;height:84px;margin-top:12px;border-radius:8px;background:var(--bg3);animation:cel-p 1.3s ease-in-out infinite alternate}@keyframes cel-p{to{opacity:.45}}
.cel-more{width:100%;padding:12px}.cel-go{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;background:rgba(124,131,253,.12);border:1px solid var(--x);border-radius:var(--r-card);padding:12px 16px;margin-bottom:14px;color:var(--txt);font-family:inherit;font-size:14px;cursor:pointer}.cel-go span{font-size:12px;color:var(--txt2)}
html.cel-lock,html.cel-lock body{overflow:hidden}html.vendo #auth-overlay{display:none!important}.eco-plain .cel-only{margin-top:12px}.cs-steps{padding:0 0 8px 22px!important}
#visor{position:fixed;inset:0;z-index:700;background:var(--bg);display:none;flex-direction:column}#visor.open{display:flex}
.vz-top{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top)) 10px 8px;border-bottom:1px solid var(--brd);background:var(--bg2)}.vz-top>div{flex:1;min-width:0}.vz-top b{display:block;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vz-top small{font-size:12px;color:var(--txt2)}
.vz-top button{width:44px;height:44px;flex:none;border:0;border-radius:10px;background:none;color:var(--txt);font-size:22px;cursor:pointer}
.vz-body{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px}.vz-body .card{margin-bottom:12px}.vz-body .plain-list{font-size:15px}
.vz-charts{padding-left:0!important;padding-right:0!important}.vz-car{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}.vz-car::-webkit-scrollbar{display:none}.vz-rest summary{cursor:pointer;color:var(--x);font-size:14px;padding:12px 0 4px}.vz-rest ul{margin-top:8px}.vz-car section{flex:0 0 100%;min-width:0;scroll-snap-align:start;scroll-snap-stop:always;padding:8px 14px 0}.vz-cv{position:relative;height:270px}.vz-car .diag-title{font-size:14px;color:var(--txt)}.vz-car p{font-size:12.5px;color:var(--txt2);margin:8px 0 0;line-height:1.5}
.vz-dots{display:flex;align-items:center;justify-content:center;gap:14px;font-size:13px;color:var(--txt2);margin-top:8px}.vz-dots button{width:44px;height:40px;border-radius:10px;border:1px solid var(--brd2);background:var(--bg3);color:var(--txt);font-size:20px;cursor:pointer}.vz-dots button:disabled{opacity:.35}
.vz-kpi{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}.vz-kpi .metric{padding:12px 8px}.vz-kpi .metric-lab{text-transform:none;letter-spacing:0;font-size:12px}.vz-kpi .metric-val{font-size:18px;overflow-wrap:anywhere}.vz-note{font-size:13px;color:var(--txt2);margin:0 0 12px}
.vz-all summary{cursor:pointer;font-size:14px;font-weight:600;color:var(--txt);min-height:28px}.vz-all .tbl-wrap{margin:10px 0}.vz-all .modal-row-val{overflow-wrap:anywhere;text-align:right}
.vz-bar{display:flex;border-top:1px solid var(--brd);background:var(--bg2);padding:6px 8px calc(6px + env(safe-area-inset-bottom))}.vz-bar button{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;border:0;background:none;color:var(--txt);font:12px inherit;font-family:inherit;padding:7px 2px;border-radius:10px;cursor:pointer}.vz-bar button:active{background:var(--bg3)}.vz-bar span{font-size:18px;line-height:1}
@media(min-width:641px){.vz-body>*{max-width:900px;margin-left:auto;margin-right:auto}.vz-body{padding:20px}.vz-top,.vz-bar{padding-left:max(10px,calc((100% - 900px)/2));padding-right:max(10px,calc((100% - 900px)/2))}.vz-cv{height:380px}}
@media(max-width:640px){#panel-analises{padding:0 14px}#cel-start{display:block!important;padding:0 14px}.eco-plain .cel-only{display:inline-block!important}.res-nav .cel-only{display:inline-block!important;background:rgba(124,131,253,.18);border-color:var(--x)}#sidebar>:not(.cel-nav):not(#btn-yahoo){display:none}.cel-nav{display:flex!important}#cel-feed{order:1}#cel-new{order:2}#btn-yahoo{order:3}#cel-more{order:4}#toast{z-index:1000}#sidebar .sb-lab{font-size:11px}#toast{z-index:1000}}
@media(max-width:640px) and (hover:none){#sidebar .sidebar-btn:not(.active):hover{background:none}}`;

export function initCelular() {
  const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
  const p = document.createElement('div'); p.className = 'panel'; p.id = `panel-${FEED}`; $('panel-guia').before(p);
  NAV().forEach(([id, i]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'sidebar-btn cel-nav'; b.id = id; b.innerHTML = `${i}<span class="sb-lab"></span>`; $('sidebar').appendChild(b); });
  const s = document.createElement('div'); s.id = 'cel-start'; $('goals').before(s); labels();
  $('cel-feed').onclick = () => go(FEED, 'cel-feed'); $('cel-new').onclick = () => go('guia', 'btn-guia'); $('cel-more').onclick = more;
  s.addEventListener('click', e => { if (e.target.closest('[data-c]')) go('importar', 'btn-dados'); });
  p.addEventListener('click', e => {
    const b = e.target.closest('.cel-card,[data-c],[data-p]'); if (!b) return;
    if (b.matches('.cel-card')) openVisor(b.dataset.id);
    else if (b.dataset.p !== undefined) { proj = b.dataset.p === '*' ? null : b.dataset.p; shown = STEP; const l = p.querySelector('.cel-chips').scrollLeft; drawFeed(); p.querySelector('.cel-chips').scrollLeft = l; }
    else if (b.dataset.c === 'more') { shown += STEP; drawList(); }
    else if (b.dataset.c === 'retry') feed();
    else if (b.dataset.c === 'resume') { const r = resume; resume = null; if (r.panel === 'econometria') window.segGo(r.anti ? 'antitruste' : 'econometria'); else if (r.panel === 'credito') window.segGo('credito'); else window.switchTab(r.panel, document.querySelector(`#models-subbar .tab-btn[onclick*="'${r.panel}'"]`)); }
  });
  p.addEventListener('input', e => { if (e.target.matches('.cel-find')) { text = e.target.value; shown = STEP; drawList(); } });
  const sw = window.switchTab;
  window.switchTab = (panel, btn) => { if (panel === FEED && !mq.matches) { panel = 'guia'; btn = $('btn-guia'); } const r = sw(panel, btn); if (panel === FEED) feed(); return r; };
  document.addEventListener('slope:tab', e => mark(e.detail)); // vale também para quem abre a aba por dentro
  const view = window.viewAnalysis; window.viewAnalysis = id => (mq.matches || net.off ? openVisor(id) : view(id));
  // Gerar análise no celular leva direto à tela de leitura. Desfazer refaz a conta, mas fica onde a pessoa está
  let stay = false; const edit = window.editAnalysis;
  window.editAnalysis = id => { if (net.off) return openVisor(String(id)); // sem internet, abre para ler
    if (document.querySelector(`#hitem-${CSS.escape(id)} .history-badge-credito`)) quiet = 'credito'; return edit(id); };
  document.addEventListener('slope:eco', ({ detail: { kind, res, tap } }) => {
    if (!mq.matches) return;
    const now = res.r || res, skip = !tap && (quiet === kind || seen[kind] === now); quiet = ''; seen[kind] = now;
    if (!skip) setTimeout(() => openEco(kind, res));
  });
  window.addEventListener('hashchange', checkPublicLink);
  document.addEventListener('click', e => { if (e.target.closest('.toast-act')) { stay = true; setTimeout(() => { stay = false; }, 500); } }, true);
  for (const [panel, fn] of Object.entries(RUN)) {
    const run = window[fn];
    window[fn] = async (...a) => { const was = lastOf[panel], quiet = stay; stay = false; const r = await run(...a); if (mq.matches && !quiet && lastOf[panel] && lastOf[panel] !== was && document.querySelector(`#panel-${panel}.active`)) openFresh(panel); return r; };
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-full]')) openFresh(document.querySelector('.panel.active').id.slice(6)); });
  document.addEventListener('slope:saved', onSaved);
  document.addEventListener('slope:link', ({ detail: { id, token } }) => { const set = i => { if (i?.dados) i.dados = { ...i.dados, linkPublico: token || undefined }; }; set(list?.find(z => z.id === id)); got.get(id)?.then(r => set(r.a), () => {}); if (cur?.id === id) set(cur.a); });
  addEventListener('popstate', () => { pushed = false; closeSheet(); hide(); });
  mq.addEventListener('change', () => { const a = document.querySelector('.panel.active')?.id.slice(6); if (mq.matches) mark(a); else { if (visor?.classList.contains('open')) shut(); closeSheet(); if (a === FEED) window.switchTab('guia', $('btn-guia')); } });
  window.addEventListener('slope:lang', () => { labels(); if (document.querySelector(`#panel-${FEED}.active`)) { if (list) drawFeed(); else feed(); } if (cur?.a?.dados) drawVisor(); });
}
