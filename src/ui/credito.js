// Aba Risco de Crédito: probabilidade de inadimplência (PD), validação, scorecard, perda esperada, perda inesperada e carteira nova.
// O cálculo roda no servidor (/api/credito/pd). Salvamento via BFF (tipo 'risco_credito').

import { saveAnalysisRequest, setOver } from '../services/analysisService.js';
import { forgetOpen, saveMode } from './salvar.js';
import { API_BASE } from '../config/constants.js';
import { loadXLSX } from '../core/excel.js';
import { enHtml } from '../core/en.js';
import { askLogin, db, loginThen } from '../services/supabaseService.js';
import { callAI, aiLoadingHTML, aiResultHTML, aiFallbackHTML } from '../services/authService.js';
import { note } from './conclusaoEco.js';
import { showToast } from './notifications.js';
import { L, esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { parseDelimited, readText, numReader, isMiss, toNum, download } from './econometria.js';
import { scoreSection, scoreSummary, scoreRequest, scoreParams, scoreDefaults, drawScoreCharts, simulateScore, scoreSheets, stripScore } from './scorecard.js';
import { lossSection, lossDefaults, lossParams, lossRequest, lossColumns, drawLossChart, lossSheets, lossSummary, stripLoss, isExposure } from './perda.js';
import { capSection, capDefaults, capParams, capRequest, drawCapChart, capSheets, capSummary, stripCap } from './capital.js';
import { newSection, newConfig, newLossCfg, newParams, newRequest, newPd, newRows, newSheets, renderDecision, drawNewChart } from './carteira.js';
import { stressSection, stressDefaults, stressTable, bcbTable, stressParams, stressRequest, drawStressCharts, stripStress, stressSummary, stressSheets } from './estresse.js';
import { repSection, repDefaults, buildReport, modelId } from './relatorioCredito.js';
import { isDateCol, periodsOf, suggestCut } from './datas.js';

const root = () => document.getElementById('credito-root');
const $ = (s) => root().querySelector(s);
const $$ = (s) => [...root().querySelectorAll(s)];
const ok = Number.isFinite;
const nf = (x, d = 3) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
// Efeitos pequenos (ex.: renda em reais) precisam de mais casas para não virarem 1,000
const orf = (x) => nf(x, ok(x) && Math.abs(x - 1) < 0.01 ? 5 : 3);
const bf = (x) => nf(x, ok(x) && x !== 0 && Math.abs(x) < 0.01 ? 6 : 4);
const int = (x) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const pf = (p) => (!ok(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));
const sig = (p) => (!ok(p) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');
const arr = (v) => (Array.isArray(v) ? v : []);

const MAX_ROWS = 50000, MAX_LEVELS = 30, SAVE_LIMIT = 900000, LIST = 50;
const S = { cols: [], n: 0, demo: false, sub: 'dados', res: null, sc: null, el: null, cap: null, st: null, np: null, sba: false, name: '' };
let charts = {}, runId = 0, scCfg = scoreDefaults(), elCfg = null, capCfg = capDefaults(), stCfg = stressDefaults(), savedLoss = null, rep = repDefaults();

/* ───────── dados ───────── */
function buildCols(rows) {
  rows = rows.filter((r) => r && r.some((v) => !isMiss(v)));
  if (rows.length < 2) throw new Error('A tabela precisa de cabeçalho e linhas.');
  if (rows.length - 1 > MAX_ROWS) throw new Error(`Máximo de ${int(MAX_ROWS)} clientes.`);
  const body = rows.slice(1), used = new Set();
  const cols = rows[0].map((h, j) => {
    const base = String(h ?? '').trim().slice(0, 60) || `coluna ${j + 1}`;
    let name = base, k = 2; while (used.has(name)) name = `${base} (${k++})`; used.add(name);
    const raw = body.map((r) => (isMiss(r[j]) ? null : r[j]));
    const num = raw.some((v) => v !== null) && raw.every((v) => v === null || ok(toNum(v))), read = numReader(raw);
    return { name, type: num ? 'num' : 'cat', values: raw.map((v) => (v === null ? null : num ? read(v) : String(v).trim())) };
  }).filter((c) => c.values.some((v) => v !== null));
  return { cols, n: body.length };
}
function setTable(rows, demo = false) {
  const { cols, n } = buildCols(rows);
  S.cols = cols; S.n = n; S.sba = false; savedLoss = null; S.demo = demo; S.res = null; scCfg = scoreDefaults(); elCfg = lossDefaults(cols, null, demo); capCfg = capDefaults(); stCfg = stressDefaults();
  autoConfig(); renderData(); clearResults();
}
const levelsOf = (c) => [...new Set(c.values.filter((v) => v !== null).map(String))];
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isId = (c) => /^(id|cod|codigo|cpf|cnpj|nome|cliente|contrato|matricula)([^a-z]|$)/.test(plain(c.name));
const cfg = { target: '', event: '', id: '', vars: new Set(), testFrac: 0.3, seed: 42, dateCol: '', cut: null }; // cut preenchido = validação por período

function autoConfig() {
  const bin = S.cols.filter((c) => levelsOf(c).length === 2);
  const t = bin.find((c) => /inadimpl|default|calote|target|mau|bad|atraso_?90/.test(plain(c.name))) || bin[bin.length - 1];
  cfg.target = t ? t.name : ''; cfg.event = guessEvent(t);
  // no exemplo, garantia entra só na LGD
  cfg.id = (S.cols.find((c) => c !== t && isId(c)) || {}).name || ''; cfg.dateCol = ''; cfg.cut = null; if (cfg.testFrac === 'periodo') cfg.testFrac = 0.3;
  cfg.vars = new Set(S.cols.filter((c) => c !== t && !isId(c) && !isExposure(c.name) && !isDateCol(c) && (c.type === 'num' || levelsOf(c).length <= MAX_LEVELS)).map((c) => c.name));
  if (S.demo) cfg.vars.delete('garantia');
}
function guessEvent(c) {
  if (!c) return '';
  const lv = levelsOf(c);
  return lv.find((v) => /^(1|sim|s|yes|y|true|inadimplente|mau|bad|default)$/i.test(v)) || lv[1] || '';
}
// Amostra real: 20 mil empréstimos a pequenas empresas com garantia da SBA (EUA), aprovados de 2003 a 2007.
async function loadSba() {
  const r = await fetch('dados/sba_amostra.csv'); if (!r.ok) throw new Error('Base da SBA não encontrada na pasta dados.');
  setTable(parseDelimited(await r.text())); S.sba = true;
  cfg.testFrac = 'periodo'; setDateCol('data_aprovacao'); cfg.cut = 20060101;
  elCfg = { ...elCfg, ead: 'valor_aprovado', limit: '', lgdMode: 'fixed', lgd: 73, seg: 'setor' };
  renderData();
}
async function readRows(file) {
  if (/\.(xlsx|xls)$/i.test(file.name)) {
    await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
  }
  return parseDelimited(await readText(file));
}
// Base fictícia, gerada por um modelo logístico conhecido.
function exampleRows({ seed = 20261222, seed2 = 987654, n = 2000, prefix = 'C', shift = 0 } = {}) {
  let s = seed; const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const g = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  const rows = [['cliente', 'idade', 'renda_mensal', 'meses_emprego', 'comprometimento_renda', 'uso_limite', 'atrasos_12m', 'moradia', 'limite_total', 'saldo_devedor', 'garantia', 'inadimplente']];
  let q2 = seed2; const u2 = () => (q2 = (q2 * 16807) % 2147483647) / 2147483647; // sorteio à parte: exposição não afeta o risco
  for (let i = 1; i <= n; i++) {
    const idade = Math.round(Math.min(75, Math.max(18, 40 + 12 * g())));
    const renda = Math.round(Math.exp(8.2 + 0.5 * g() + 0.006 * (idade - 40)) / 10) * 10;
    const emprego = Math.round(Math.min((idade - 17) * 12, Math.exp(3.4 + 0.9 * g())));
    const comp = +Math.min(80, Math.max(2, 28 + shift + 12 * g() - 4 * Math.log(renda / 3600))).toFixed(1);
    const uso = +Math.min(100, Math.max(0, 45 + 22 * g() + 0.3 * (comp - 28))).toFixed(1);
    const lam = Math.exp(-0.9 + 0.012 * (uso - 45)); let atr = 0, p = u(); const L = Math.exp(-lam); while (p > L) { atr++; p *= u(); }
    const q = u(), mor = q < 0.55 ? 'própria' : q < 0.88 ? 'alugada' : 'familiar';
    const z = -3.0 + 0.045 * (comp - 28) + 0.018 * (uso - 45) + 0.65 * atr - 0.55 * Math.log(renda / 3600) - 0.006 * (emprego - 30) - 0.012 * (idade - 40) + (mor === 'alugada' ? 0.35 : 0);
    const lim = Math.round((renda * (1 + 3 * u2())) / 100) * 100, gq = u2(), gar = gq < 0.2 ? 'imóvel' : gq < 0.5 ? 'veículo' : 'sem garantia';
    rows.push([`${prefix}${String(i).padStart(4, '0')}`, idade, renda, emprego, comp, uso, atr, mor, lim, Math.round((lim * uso) / 100), gar, u() < 1 / (1 + Math.exp(-z)) ? 1 : 0]);
  }
  return rows;
}

// Carteira fictícia sem calote observado, com renda mais comprometida e algumas falhas de cadastro.
function exampleNew() {
  const rows = exampleRows({ seed: 424242, seed2: 1357, n: 500, prefix: 'N', shift: 5 }).map((l) => l.slice(0, -1));
  [15, 88, 203, 341].forEach((i) => { rows[i][2] = null; }); [40, 270].forEach((i) => { rows[i][7] = 'pensão'; });
  return rows;
}

/* ───────── interface ───────── */
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;
const SBA_NOTE = `<div class="eco-note" style="margin:0 0 8px">Fonte: U.S. Small Business Administration, dados públicos (Li, Mickel e Taylor, 2018). Sorteio de 20 mil contratos aprovados de 2003 a 2007. Calote: baixa por perda em até 5 anos da aprovação. Só há contratos já encerrados, o que tende a elevar a taxa. O prazo ficou de fora: nos contratos com calote, ele parece ter sido alterado depois. A LGD inicial de 73% vem dos calotes de 2003 a 2005, antes de recuperações.</div>`;
const empty = '<div class="card"><div class="eco-note" style="font-size:13px">Nenhum modelo estimado. Comece em <b>1 · Dados</b>.</div></div>';

function skeleton() {
  return `
<style>
#credito-root .cr-vars{display:flex;flex-wrap:wrap;gap:8px}
#credito-root .cr-vars label{display:inline-flex;gap:7px;align-items:center;padding:6px 11px;border:1px solid var(--brd2);border-radius:999px;background:var(--bg3);font-size:12.5px;cursor:pointer}
#credito-root .cr-charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:18px}
#credito-root .cr-chart{position:relative;height:290px}
#credito-root .eco-note{color:var(--txt2)}
html.light #credito-root .eco-warn{color:#8A5A00}
#credito-root .cr-read{margin:0;padding-left:18px;font-size:13px;line-height:1.75}
#credito-root input[type=range]{width:100%;accent-color:var(--x)}
#credito-root .eco-tbl td{white-space:nowrap}
</style>
<div class="eco-sub" id="cr-sub">
  <button data-sub="dados">1 · Dados</button><button data-sub="pd">2 · Modelo de PD</button><button data-sub="val">3 · Validação</button><button data-sub="score">4 · Scorecard</button><button data-sub="loss">5 · Perda Esperada</button><button data-sub="cap">6 · Perda Inesperada</button><button data-sub="new">7 · Carteira Nova</button><button data-sub="rep">8 · Relatório</button><button data-sub="str">9 · Estresse</button>
</div>
<div class="eco-sec" data-sec="dados">
  ${card('🏦', 'Base de clientes', `
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Uma linha por cliente ou contrato. Uma coluna indica se houve inadimplência.</div>
    <div class="eco-row">
      <button class="btn-primary" data-act="file">Importar Excel ou CSV</button>
      <button class="btn-ghost" data-act="example">Usar base fictícia</button>
      <button class="btn-ghost" data-act="sba">Usar base real (SBA, EUA)</button>
      <input type="file" id="cr-file" accept=".xlsx,.xls,.csv,.txt" style="display:none">
    </div>
    <div id="cr-info"></div>`)}
  <div id="cr-config"></div>
</div>
<div class="eco-sec" data-sec="pd"><div id="cr-pd">${empty}</div></div>
<div class="eco-sec" data-sec="val"><div id="cr-val">${empty}</div></div>
<div class="eco-sec" data-sec="score"><div id="cr-score">${empty}</div></div>
<div class="eco-sec" data-sec="loss"><div id="cr-loss">${empty}</div></div>
<div class="eco-sec" data-sec="cap"><div id="cr-cap">${empty}</div></div>
<div class="eco-sec" data-sec="new"><div id="cr-new">${empty}</div></div>
<div class="eco-sec" data-sec="rep"><div id="cr-rep">${empty}</div></div>
<div class="eco-sec" data-sec="str"><div id="cr-str">${empty}</div></div>`;
}

function showSub(name) {
  S.sub = name;
  $$('#cr-sub button').forEach((b) => b.classList.toggle('on', b.dataset.sub === name));
  $$('.eco-sec').forEach((s) => s.classList.toggle('on', s.dataset.sec === name));
  if (name === 'rep') renderRep(); else if (name !== 'dados' && name !== 'pd') drawCharts();
}
function clearResults() { runId++; S.res = null; S.sc = null; S.el = null; S.cap = null; S.st = null; S.np = null; $('#cr-str').innerHTML = empty; $('#cr-new').innerHTML = empty; $('#cr-rep').innerHTML = empty; $('#cr-loss').innerHTML = empty; $('#cr-cap').innerHTML = empty; $('#cr-pd').innerHTML = empty; $('#cr-val').innerHTML = empty; $('#cr-score').innerHTML = empty; killCharts(); }

const CLEAR = '<button class="btn-ghost" data-act="clear" style="margin-left:auto">Limpar dados</button>';
// Volta ao começo: sem clientes, sem modelo e sem relatório. O nome de quem assina fica
function clearAll() {
  if (S.res && !confirm(L('Isto apaga a base e o modelo da tela. Continuar?', 'This clears the dataset and the model from the screen. Continue?'))) return;
  Object.assign(S, { cols: [], n: 0, demo: false, sba: false, name: '' }); savedLoss = null; elCfg = null; scCfg = scoreDefaults(); capCfg = capDefaults(); stCfg = stressDefaults(); rep = { ...repDefaults(), author: rep.author };
  Object.assign(cfg, { target: '', event: '', id: '', vars: new Set(), dateCol: '', cut: null }); if (cfg.testFrac === 'periodo') cfg.testFrac = 0.3;
  clearResults(); $('#cr-info').innerHTML = ''; $('#cr-config').innerHTML = ''; forgetOpen('risco_credito'); showToast('Dados apagados da tela.', 'ok');
}
function renderData() {
  $('#cr-info').innerHTML = `
    <div class="eco-row" style="margin:12px 0 6px;font-size:13px"><b>${int(S.n)} clientes, ${S.cols.length} colunas</b>${S.demo ? '<span class="eco-badge cat">dados fictícios</span>' : ''}${S.sba ? '<span class="eco-badge num">dados reais</span>' : ''}${CLEAR}</div>${S.sba ? SBA_NOTE : ''}
    <div class="eco-scroll" style="max-height:220px"><table class="eco-tbl"><thead><tr>${S.cols.map((c) => `<th>${esc(c.name)}</th>`).join('')}</tr></thead>
    <tbody>${Array.from({ length: Math.min(6, S.n) }, (_, i) => `<tr>${S.cols.map((c) => `<td>${c.values[i] === null ? '–' : esc(c.type === 'num' ? c.values[i].toLocaleString(document.documentElement.lang || 'pt-BR') : c.values[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  renderConfig();
}
const isTime = () => cfg.testFrac === 'periodo';
function splitFields(opt) {
  if (!isTime()) return '';
  const dates = S.cols.filter(isDateCol), c = dates.find((q) => q.name === cfg.dateCol), p = c && periodsOf(c);
  if (!p) return '';
  const n = p.list.filter((q) => q.start >= cfg.cut).reduce((s, q) => s + q.n, 0);
  return `<div class="eco-grid2" style="margin-top:12px"><label class="f">Coluna de data<select data-cfg="dateCol">${dates.map((q) => opt(q.name, cfg.dateCol)).join('')}</select></label>
    <label class="f">Teste começa em (${p.unit})<select data-cfg="cut">${p.list.slice(1).map((q) => opt(String(q.start), String(cfg.cut), q.label)).join('')}</select></label></div>
    <div class="eco-note">Estima com ${int(p.total - n)} contratos anteriores e testa em ${int(n)} posteriores.</div>`;
}
function setDateCol(name) { const c = S.cols.find((q) => q.name === name && isDateCol(q)) || S.cols.find(isDateCol); cfg.dateCol = c ? c.name : ''; cfg.cut = c ? suggestCut(periodsOf(c)) : null; if (c) cfg.vars.delete(c.name); }
function renderConfig() {
  const bin = S.cols.filter((c) => levelsOf(c).length === 2), t = S.cols.find((c) => c.name === cfg.target);
  if (!bin.length) { $('#cr-config').innerHTML = '<div class="eco-err">Nenhuma coluna tem exatamente 2 valores. A inadimplência precisa ser 0/1 ou sim/não.</div>'; return; }
  const opt = (v, cur, txt = v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(txt)}</option>`;
  const events = t ? t.values.filter((v) => v !== null && String(v) === cfg.event).length : 0, valid = t ? t.values.filter((v) => v !== null).length : 0;
  $('#cr-config').innerHTML = card('⚙️', 'Configuração', `
    <div class="eco-grid2">
      <label class="f">Coluna de inadimplência<select data-cfg="target">${bin.map((c) => opt(c.name, cfg.target)).join('')}</select></label>
      <label class="f">Valor que indica inadimplência<select data-cfg="event">${(t ? levelsOf(t) : []).map((v) => opt(v, cfg.event)).join('')}</select></label>
      <label class="f">Identificação do cliente<select data-cfg="id">${opt('', cfg.id, 'número da linha')}${S.cols.filter((c) => c.name !== cfg.target).map((c) => opt(c.name, cfg.id)).join('')}</select></label>
      <label class="f">Amostra de teste<select data-cfg="testFrac">${[[0, 'sem teste'], [0.2, 'sorteio de 20%'], [0.3, 'sorteio de 30%'], [0.4, 'sorteio de 40%'], ...(S.cols.some(isDateCol) ? [['periodo', 'por período (recomendado)']] : [])].map(([v, l]) => opt(String(v), String(cfg.testFrac), l)).join('')}</select></label>
    </div>
    ${splitFields(opt)}
    <div class="eco-note" style="margin:8px 0 0">Taxa de inadimplência: <b>${pc(events / valid)}</b> (${int(events)} de ${int(valid)}).</div>
    <h4 class="eco-h">Variáveis explicativas</h4>
    <div class="cr-vars">${S.cols.filter((c) => c.name !== cfg.target && c.name !== cfg.id).map((c) => { const many = c.type === 'cat' && levelsOf(c).length > MAX_LEVELS;
      return `<label${many ? ' style="opacity:.5" title="Categorias demais"' : ''}><input type="checkbox" data-var="${esc(c.name)}"${cfg.vars.has(c.name) ? ' checked' : ''}${many ? ' disabled' : ''}>${esc(c.name)}<span class="eco-badge ${c.type}">${c.type === 'num' ? 'número' : 'categoria'}</span></label>`; }).join('')}</div>
    <div class="eco-warn">Use só variáveis conhecidas <b>antes</b> da concessão. Informação posterior infla o resultado.</div>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="run">Estimar PD</button><span class="eco-msg" id="cr-msg" role="status"></span></div>`);
}

/* ───────── estimação ───────── */
const post = (path, params, names) => {
  const dados = { columns: S.cols.filter((c) => names.includes(c.name)) }, { dateCol, ...rest } = params;
  if (rest.cut !== undefined && rest.cut !== null) { const c = S.cols.find((q) => q.name === dateCol); if (!c) throw new Error('A coluna de data não está na base.'); const p = periodsOf(c); dados.time = p.time; dados.period = p.period; }
  return postRaw(path, { dados, params: rest });
};
const postRaw = (path, body) => postTo(`/credito/${path}`, body);
async function postTo(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  try { const { data: { session } } = await db.auth.getSession(); if (session) headers.Authorization = `Bearer ${session.access_token}`; } catch (_) { /* modo demo */ }
  let r;
  try {
    r = await fetch(`${API_BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (_) { throw new Error('O servidor local não respondeu. Abra o iniciar-slope.bat e recarregue.'); }
  if (r.status === 401) return loginThen(() => postTo(path, body), 'modulo');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erro HTTP ${r.status}`);
  return j.result;
}
async function run() {
  const btn = $('[data-act="run"]'), msg = $('#cr-msg'), id = ++runId;
  const vars = S.cols.filter((c) => cfg.vars.has(c.name) && c.name !== cfg.target && c.name !== cfg.id && !(isTime() && c.name === cfg.dateCol)).map((c) => c.name);
  btn.disabled = true; msg.className = 'eco-msg'; msg.textContent = 'Estimando…';
  try {
    const params = { target: cfg.target, event: cfg.event, vars, testFrac: isTime() ? 0 : Number(cfg.testFrac), seed: cfg.seed, ...(isTime() ? { dateCol: cfg.dateCol, cut: cfg.cut } : {}) };
    const result = await post('pd', params, [cfg.target, ...vars]);
    if (id !== runId) return false;
    S.res = result; S.res.demo = S.demo; S.res.sba = S.sba; if (isTime()) { const p = periodsOf(S.cols.find((c) => c.name === cfg.dateCol)); Object.assign(S.res, { dateCol: cfg.dateCol, cut: cfg.cut, cutLabel: (p.list.find((q) => q.start === cfg.cut) || {}).label || '' }); } S.sc = null; S.el = null; elCfg = { ...elCfg, source: 'pd' };
    msg.textContent = '';
    renderResults(); showSub('pd'); return true;
  } catch (e) { if (id === runId) { msg.className = 'eco-msg err'; msg.textContent = e.message; } } finally { btn.disabled = false; }
  return false;
}

async function runScore(change) {
  const id = ++runId, btns = $$('#cr-score button, #cr-score input, #cr-score select'), msg = $('#sc-msg');
  if (msg) { msg.className = 'eco-msg'; msg.textContent = 'Calculando…'; }
  try {
    const next = change || scoreParams($('#cr-score'), scCfg);
    btns.forEach((b) => { b.disabled = true; });
    const r = S.res, res = await post('scorecard', scoreRequest(r, next), [r.target, ...r.vars]);
    if (id !== runId) return false;
    scCfg = next; S.sc = res; S.el = null; renderScore(); renderLoss(); if (S.sub === 'score') drawCharts();
    return true;
  } catch (e) { if (id === runId) { if (msg) { msg.className = 'eco-msg err'; msg.textContent = e.message; } showToast(e.message, 'err'); } } finally { btns.forEach((b) => { b.disabled = false; }); }
}
async function runLoss(change) {
  const id = ++runId, box = $('#cr-loss'), btns = [...box.querySelectorAll('button, input, select')], msg = $('#el-msg');
  if (msg) { msg.className = 'eco-msg'; msg.textContent = 'Calculando…'; }
  try {
    const next = change || lossParams(box, elCfg), q = lossRequest(S.cols, S.res, S.sc, next);
    btns.forEach((b) => { b.disabled = true; });
    const res = await postRaw('perda', { dados: q.dados, params: q.params });
    if (id !== runId) return false;
    elCfg = next; S.el = { ...res, rows: q.rows, y: q.dados.y, isTest: q.dados.isTest, group: q.dados.group }; S.cap = null; renderLoss(); if (S.sub === 'loss') drawCharts();
    return true;
  } catch (e) { if (id === runId) { if (msg) { msg.className = 'eco-msg err'; msg.textContent = e.message; } showToast(e.message, 'err'); } } finally { btns.forEach((b) => { b.disabled = false; }); }
}
const idRow = (row) => { const c = S.cols.find((q) => q.name === cfg.id); return c && c.values[row] !== null ? String(c.values[row]) : `linha ${row + 1}`; };
async function runCap(change) {
  const id = ++runId, box = $('#cr-cap'), btns = [...box.querySelectorAll('button, input, select')], msg = $('#cap-msg');
  if (msg) { msg.className = 'eco-msg'; msg.textContent = 'Simulando…'; }
  try {
    const next = change || capParams(box, capCfg);
    btns.forEach((b) => { b.disabled = true; });
    const res = await postRaw('capital', capRequest(S.el, next));
    if (id !== runId) return;
    capCfg = next; S.cap = res; renderCap(); if (S.sub === 'cap') drawCharts();
  } catch (e) { if (id === runId) { if (msg) { msg.className = 'eco-msg err'; msg.textContent = e.message; } showToast(e.message, 'err'); } } finally { btns.forEach((b) => { b.disabled = false; }); }
}
// O estresse usa a carteira da aba 5 e a correlação da aba 6: mudou uma delas, o resultado sai da tela
function renderStress() { $('#cr-str').innerHTML = stressSection({ r: S.res, el: S.el, st: S.st, cfg: stCfg, live: Array.isArray(S.res.pd) }); }
const keepStress = () => { try { stCfg = stressParams($('#cr-str'), stCfg); } catch (_) { /* valor inválido: avisa ao calcular */ } };
async function runStress() {
  const id = ++runId, box = $('#cr-str'), btns = [...box.querySelectorAll('button, input, select')], msg = $('#st-msg');
  msg.className = 'eco-msg'; msg.textContent = 'Calculando…';
  try {
    const next = stressParams(box, stCfg), q = stressRequest(S.el, next, capCfg);
    btns.forEach((b) => { b.disabled = true; });
    const res = await postRaw('estresse', q);
    if (id !== runId) return;
    stCfg = next; S.st = { ...res, cfg: next }; renderStress(); if (S.sub === 'str') drawCharts();
  } catch (e) { if (id === runId) { msg.className = 'eco-msg err'; msg.textContent = e.message; showToast(e.message, 'err'); } } finally { btns.forEach((b) => { b.disabled = false; }); }
}
async function loadStress(fn) {
  const box = $('#cr-str'), btns = [...box.querySelectorAll('button')], msg = $('#st-msg'); keepStress();
  btns.forEach((b) => { b.disabled = true; }); if (msg) { msg.className = 'eco-msg'; msg.textContent = 'Carregando séries…'; }
  try { stCfg = await fn(stCfg); S.st = null; renderStress(); drawCharts(); showToast(`${int(stCfg.table.labels.length)} períodos carregados.`, 'ok'); }
  catch (e) { btns.forEach((b) => { b.disabled = false; }); if (msg && msg.isConnected) { msg.className = 'eco-msg err'; msg.textContent = e.message; } showToast(e.message, 'err'); }
}
const fetchSgs = async (code, from, to) => { const r = await postTo('/econometria/import-url', { params: { preset: 'sgs', code, from, to } }); if (r.kind !== 'rows') throw new Error('O Banco Central respondeu em formato inesperado.'); return r.rows.slice(1); };
const loadUs = async (cur) => { const r = await fetch('dados/economia_eua.csv'); if (!r.ok) throw new Error('Arquivo de séries não encontrado na pasta dados.');
  return { ...stressTable(parseDelimited(await r.text()), 'baixas anuais da base completa da SBA e macrodata (FRED e BLS)', cur), vars: { pib_real_12m_pct: 'nivel' } }; };
function renderCap() { S.st = null; renderStress(); if (!S.el) S.cap = null; $('#cr-cap').innerHTML = capSection({ r: S.res, el: S.el, cap: S.cap, cfg: capCfg, live: Array.isArray(S.res.pd) }); }
// Qualquer mudança no modelo invalida a pontuação da carteira nova, mas mantém os dados importados
function setNew(cols, n, demo) {
  const base = S.cols.length ? elCfg : savedLoss, id = S.np ? S.np.cfg.id : cfg.id;
  S.np = { cols, n, demo, res: null, el: null, cfg: newConfig(cols, S.res, S.sc, id), loss: newLossCfg(lossDefaults(cols, base, S.res.demo)) };
}
async function loadNew(fn) {
  try { const { cols, n } = buildCols(await fn()); setNew(cols, n, fn === exampleNew); renderNew(); showToast(`${int(n)} clientes carregados.`, 'ok'); } catch (e) { showToast(e.message, 'err'); }
}
function renderNew() { $('#cr-new').innerHTML = newSection({ r: S.res, sc: S.sc, np: S.np }); if (S.np && S.np.res) renderDecision($('#cr-new'), S.np); }
async function runNew() {
  const id = ++runId, box = $('#cr-new'), btns = [...box.querySelectorAll('button, input, select')], msg = $('#np-msg'), np = S.np;
  msg.className = 'eco-msg'; msg.textContent = 'Pontuando…';
  try {
    np.cfg = newParams(box, np.cfg);
    const k = S.el && S.el.recalibration > 0 ? S.el.recalibration : 1, q = newRequest(np, S.res, S.sc, k);
    btns.forEach((b) => { b.disabled = true; });
    const res = await postRaw('pontuar', q); let el = null;
    if (id !== runId) return;
    np.res = res;
    if (np.loss) {
      const p = newPd(np), rows = p.map((_, i) => i).filter((i) => p[i] !== null), z = rows.map(() => 0);
      if (rows.length) { const l = lossRequest(np.cols, { rows, pd: rows.map((i) => p[i]), y: z, isTest: z }, res.grade ? { rows: p.map((_, i) => i), grade: res.grade } : null, np.loss); try { el = { ...(await postRaw('perda', { dados: l.dados, params: l.params })), rows }; } catch (e) { res.warnings.push(`Perda esperada não calculada: ${e.message}`); } }
      if (id !== runId) return;
    }
    np.el = el; renderNew(); if (S.sub === 'new') drawCharts();
  } catch (e) { np.res = null; np.el = null; if (id === runId) { msg.className = 'eco-msg err'; msg.textContent = e.message; showToast(e.message, 'err'); } } finally { btns.forEach((b) => { b.disabled = false; }); }
}
function renderLoss() { renderCap(); if (S.np) setNew(S.np.cols, S.np.n, S.np.demo); renderNew(); $('#cr-loss').innerHTML = lossSection({ cols: S.cols, r: S.res, sc: S.sc, el: S.el, cfg: elCfg, live: Array.isArray(S.res.pd), idOf: idRow }); }
function renderScore() { $('#cr-score').innerHTML = scoreSection({ r: S.res, sc: S.sc, cfg: scCfg, live: Array.isArray(S.res.pd) }); if (S.sc) simulateScore($('#cr-score'), S.sc); }

const main = (r) => r.test || r.train || {};
const aucWord = (a) => (a >= 0.8 ? 'forte' : a >= 0.7 ? 'boa' : a >= 0.6 ? 'moderada' : 'fraca');

function reading(r) {
  const out = [];
  arr(r.coef).slice(1).filter((c) => c.p < 0.05).sort((a, b) => a.p - b.p).slice(0, 8).forEach((c) => {
    const spec = arr(r.spec).find((s) => s.name === c.var) || {};
    const v = c.level !== undefined ? c.or : c.orSd;
    if (!ok(v)) return;
    const dir = v > 1 ? 'aumenta' : 'reduz', q = v > 10 ? `multiplica por ${nf(v, 1)}` : `${dir} ${pc(Math.abs(v - 1), 0)}`;
    out.push(c.level !== undefined
      ? `<b>${esc(c.label)}</b>: ${v > 10 ? q : `${dir} em ${pc(Math.abs(v - 1), 0)}`} a chance de inadimplência, frente a "${esc(spec.ref)}".`
      : `<b>${esc(c.label)}</b>: 1 desvio-padrão a mais (${nf(spec.sd, 2)}) ${v > 10 ? q : `${dir} em ${pc(Math.abs(v - 1), 0)}`} a chance de inadimplência.`);
  });
  const no = arr(r.coef).slice(1).filter((c) => !(c.p < 0.05)).map((c) => esc(c.label));
  if (no.length) out.push(`Sem efeito significativo a 5%: ${no.join(', ')}.`);
  return out;
}

function renderResults() {
  const r = S.res, f = r.fit || {}, m = main(r);
  $('#cr-pd').innerHTML = `
  ${card('📉', `Modelo de PD${r.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `
    <div class="eco-kpis">
      ${kpi('Clientes usados', int(r.n), `${int((r.train || {}).n)} estimação, ${int((r.test || {}).n || 0)} teste`)}
      ${kpi('Inadimplência observada', pc(r.rate), `${int(r.events)} casos`)}
      ${kpi(r.test ? 'AUC no teste' : 'AUC (estimação)', nf(m.auc), `discriminação ${aucWord(m.auc)}`)}
      ${kpi('R² de McFadden', nf(f.mcFadden))}
      ${kpi('Teste global', `p ${pf(f.p).startsWith('<') ? pf(f.p) : `= ${pf(f.p)}`}`, `χ²(${int(f.df)}) = ${nf(f.chi2, 1)}`)}
    </div>
    ${arr(r.warnings).map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <h4 class="eco-h">Coeficientes</h4>
    <div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Variável</th><th>β</th><th>Erro-padrão</th><th>z</th><th>p-valor</th><th>Razão de chances</th><th>IC 95%</th><th>VIF</th></tr></thead><tbody>
    ${arr(r.coef).map((c) => `<tr><td>${esc(c.label)}</td><td>${bf(c.b)}<i class="st">${sig(c.p)}</i></td><td>${bf(c.se)}</td><td>${nf(c.z, 2)}</td><td>${pf(c.p)}</td><td>${c.var ? orf(c.or) : '–'}</td><td>${c.var ? `${orf(c.orLo)} a ${orf(c.orHi)}` : '–'}</td><td>${nf(c.vif, 2)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="eco-note">*** p&lt;0,01; ** p&lt;0,05; * p&lt;0,1. Razão de chances: efeito de 1 unidade a mais. ${r.method === 'firth' ? 'Estimação de Firth.' : 'Máxima verossimilhança.'}</div>`)}
  ${card('🧭', 'Leitura', `<ul class="cr-read">${reading(r).map((t) => `<li>${t}</li>`).join('')}</ul>
    <div class="eco-note">Associação estatística, não causa. Chance = PD ÷ (1 − PD).</div>
    <div class="eco-row ai-only" style="margin-top:12px"><button class="btn-ghost" data-act="ai">Interpretar com IA</button><span class="eco-note" style="margin:0">Envia só o resumo do modelo, sem clientes.</span></div><div id="cr-ai" style="margin-top:10px"></div>`)}
  ${card('🧮', 'Simular um cliente', `<div class="eco-grid2" id="cr-sim">${arr(r.spec).map((s, i) => `<label class="f">${esc(s.name)}${s.type === 'cat'
    ? `<select data-sim="${i}">${arr(s.levels).map((l) => `<option>${esc(l)}</option>`).join('')}</select>`
    : `<input type="text" inputmode="decimal" data-sim="${i}" value="${esc(String(+Number(s.median).toPrecision(6)).replace('.', ','))}">`}</label>`).join('')}</div>
    <div id="cr-sim-out" style="margin-top:12px" aria-live="polite"></div>`)}
  ${Array.isArray(r.pd) ? card('👥', 'PD por cliente', '<div id="cr-list"></div>') : ''}
  ${card('💾', 'Salvar e exportar', `
    <div class="eco-row"><input type="text" id="cr-name" maxlength="120" aria-label="Nome da análise" value="${esc(S.name || 'Modelo de PD')}" style="min-width:220px">
      <button class="btn-primary" data-act="save">Salvar no histórico</button><button class="btn-ghost" data-act="xlsx">Excel</button>${Array.isArray(r.pd) ? '<button class="btn-ghost" data-act="csv">CSV com PDs</button>' : ''}</div>
    <div class="eco-note">Salva no Supabase o modelo e as colunas usadas. A identificação do cliente não é enviada.</div>`)}`;
  note($('#cr-pd'), 'credito', { r });
  renderVal(); renderList(); simulate(); renderScore(); renderLoss();
}

function simulate() {
  const r = S.res; let z = arr(r.coef)[0].b; const out = [];
  for (const el of $$('[data-sim]')) {
    const s = r.spec[el.dataset.sim];
    if (s.type === 'cat') { const c = r.coef.find((q) => q.var === s.name && q.level === el.value); if (c) z += c.b; } else {
      const v = toNum(/^\s*-?\d{1,3}(\.\d{3})+\s*$/.test(el.value) ? el.value.replace(/\./g, '') : el.value); if (!ok(v)) { $('#cr-sim-out').innerHTML = `<div class="eco-err">Valor inválido em ${esc(s.name)}.</div>`; return; }
      z += r.coef.find((q) => q.var === s.name).b * v; if (v < s.min || v > s.max) out.push(s.name);
    }
  }
  const p = 1 / (1 + Math.exp(-z));
  $('#cr-sim-out').innerHTML = `<div class="eco-kpis" style="margin:0">${kpi('PD estimada', `<b style="display:inline;font-size:22px;color:var(--txt)">${pc(p, 2)}</b>`)}${kpi('Frente à média da base', `${nf(p / r.rate, 2)}×`)}</div>${out.length ? `<div class="eco-warn">Fora da faixa observada: ${out.map(esc).join(', ')}. Extrapolação.</div>` : ''}`;
}

const idOf = (i) => idRow(S.res.rows[i]);
function renderList() {
  const r = S.res, el = $('#cr-list'); if (!el) return;
  const ord = r.pd.map((_, i) => i).sort((a, b) => r.pd[b] - r.pd[a]).slice(0, LIST);
  el.innerHTML = `<div class="eco-scroll" style="max-height:320px"><table class="eco-tbl"><thead><tr><th>Cliente</th><th>PD</th><th>Observado</th><th>Amostra</th></tr></thead><tbody>
    ${ord.map((i) => `<tr><td>${esc(idOf(i))}</td><td>${pc(r.pd[i], 2)}</td><td>${r.y[i] ? 'inadimplente' : 'adimplente'}</td><td>${r.isTest[i] ? 'teste' : 'estimação'}</td></tr>`).join('')}</tbody></table></div>
    <div class="eco-note">${ord.length} maiores PDs. A lista completa sai no Excel ou CSV.</div>`;
}

function valReading(r) {
  const a = r.train || {}, t = r.test, m = main(r), hl = m.hl || {}, drop = t ? a.auc - t.auc : NaN;
  return [
    `Discriminação <b>${aucWord(m.auc)}</b>: em ${pc(m.auc, 0)} dos pares, o inadimplente recebe PD maior.`,
    t && r.split === 'periodo' ? (drop > 0.05 ? `AUC cai ${nf(drop, 3)} no período posterior. <b>O modelo ordena pior os contratos novos.</b>` : 'A ordenação se mantém no período posterior.') :
    t ? (drop > 0.05 ? `AUC cai ${nf(drop, 3)} no teste. <b>Sinal de sobreajuste.</b>` : 'AUC parecida nas duas amostras. Sem sinal de sobreajuste.') : 'Sem amostra de teste. Desempenho futuro não avaliado.',
    ok(hl.p) ? (hl.p < 0.05 ? 'Hosmer-Lemeshow rejeita a calibração a 5%. <b>Confira o gráfico de calibração.</b>' : 'Hosmer-Lemeshow não rejeita a calibração a 5%.') : '',
    `PD média de ${pc(m.pdMean, 2)}, contra ${pc(m.rate, 2)} observados${t ? ' no teste' : ''}.${m.rate > 1.2 * m.pdMean ? ' <b>O modelo subestima o calote.</b> Recalibre antes de usar o nível da PD.' : m.rate < 0.8 * m.pdMean ? ' <b>O modelo superestima o calote.</b>' : ''}`,
  ].filter(Boolean);
}
/* ───────── validação ───────── */
function renderVal() {
  const r = S.res, m = main(r), a = r.train || {}, t = r.test;
  const row = (l, fn, note) => `<tr><td>${l}</td><td>${fn(a)}</td>${t ? `<td>${fn(t)}</td>` : ''}<td style="white-space:normal;text-align:left;min-width:190px;color:var(--txt2)">${note}</td></tr>`;
  const hl = m.hl || {};
  const read = valReading(r);
  $('#cr-val').innerHTML = `
  ${card('✅', 'Desempenho', `
    <ul class="cr-read" style="margin-bottom:12px">${read.map((x) => `<li>${x}</li>`).join('')}</ul>
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Métrica</th><th>Estimação</th>${t ? '<th>Teste</th>' : ''}<th style="text-align:left">Como ler</th></tr></thead><tbody>
      ${row('Clientes (inadimplentes)', (e) => `${int(e.n)} (${int(e.events)})`, '')}
      ${row('AUC', (e) => nf(e.auc), '0,5 = sorteio; 1 = perfeito')}
      ${row('IC 95% da AUC', (e) => `${nf(e.aucLo)} a ${nf(e.aucHi)}`, 'Método de DeLong')}
      ${row('Gini', (e) => nf(e.gini), '2 × AUC − 1')}
      ${row('KS', (e) => pc(e.ks), `Maior distância entre bons e maus`)}
      ${row('Brier', (e) => nf(e.brier, 4), 'Erro quadrático. Menor é melhor')}
      ${row('Brier sem modelo', (e) => nf(e.brierRef, 4), 'Usando só a taxa média')}
      ${row('Hosmer-Lemeshow (p)', (e) => pf((e.hl || {}).p), 'p baixo indica má calibração')}
    </tbody></table></div>
    ${hl.minExpected < 5 ? '<div class="eco-warn">Alguma faixa tem menos de 5 inadimplentes esperados. O teste de Hosmer-Lemeshow perde confiabilidade.</div>' : ''}
    <div class="eco-note">Forte ≥ 0,80; boa ≥ 0,70; moderada ≥ 0,60. Convenção usual, não norma.</div>`)}
  ${arr(r.periods).length ? card('🗓️', 'Desempenho por período', `<div class="cr-chart"><canvas id="cr-per" role="img" aria-label="PD prevista e inadimplência observada por período"></canvas></div>
    <div class="eco-scroll" style="max-height:360px;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Período</th><th>Amostra</th><th>Contratos</th><th>PD prevista</th><th>Observada</th><th>AUC</th></tr></thead><tbody>${r.periods.map((q) => `<tr><td>${esc(q.period)}</td><td>${esc(q.sample)}</td><td>${int(q.n)}</td><td>${pc(q.pdMean)}</td><td>${pc(q.rate)}</td><td>${nf(q.auc)}</td></tr>`).join('')}</tbody></table></div><div class="eco-note">Teste a partir de ${esc(r.cutLabel)}. Períodos com menos de 5 casos de uma classe ficam sem AUC.</div>`) : ''}
  ${card('📈', 'Gráficos', `<div class="cr-charts">
    <div><h4 class="eco-h">Curva ROC</h4><div class="cr-chart"><canvas id="cr-roc" role="img" aria-label="Curva ROC"></canvas></div></div>
    <div><h4 class="eco-h">KS: separação entre bons e maus${t ? ' (teste)' : ''}</h4><div class="cr-chart"><canvas id="cr-ks" role="img" aria-label="Curva KS"></canvas></div></div>
    <div><h4 class="eco-h">Calibração por faixa${t ? ' (teste)' : ''}</h4><div class="cr-chart"><canvas id="cr-cal" role="img" aria-label="PD prevista e inadimplência observada por faixa"></canvas></div></div>
  </div>`)}
  ${card('🪜', `Faixas de risco${t ? ' (teste)' : ''}`, `
    <div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Faixa</th><th>Clientes</th><th>PD (mín. a máx.)</th><th>PD média</th><th>Observada</th><th>Inadimplentes</th><th>Captura acum.</th><th>Lift</th></tr></thead><tbody>
    ${arr(m.bands).map((b) => `<tr><td>${int(b.band)}${b.band === 1 ? ' (maior risco)' : ''}</td><td>${int(b.n)}</td><td>${pc(b.pdMin)} a ${pc(b.pdMax)}</td><td>${pc(b.pdMean)}</td><td>${pc(b.rate)}</td><td>${int(b.events)}</td><td>${pc(b.capture, 0)}</td><td>${nf(b.lift, 2)}</td></tr>`).join('')}
    </tbody></table></div><div class="eco-note">Lift: inadimplência da faixa ÷ inadimplência média.</div>`)}
  ${Array.isArray(r.pd) ? card('🚦', `Ponto de corte${t ? ' (teste)' : ''}`, `
    <label class="f">PD máxima para aprovar: <b id="cr-cut-v" style="font-size:15px;color:var(--txt)"></b><input type="range" id="cr-cut" min="0" max="1000" value="700"></label>
    <div id="cr-cut-out" aria-live="polite"></div>
    <div class="eco-note">Não considera margem, LGD nem exposição. A decisão econômica exige esses dados.</div>`) : ''}
  ${card('🛡️', 'Validação numérica e limites', `<ul class="cr-read">
    <li>Conferido contra statsmodels, scikit-learn e scipy, em 4 bases simuladas e na amostra real da SBA.</li>
    <li>Coeficientes, erros-padrão, AUC, KS e Brier coincidem com as referências.</li>
    ${r.split === 'periodo' ? '<li>O teste usa contratos posteriores aos da estimação.</li>' : '<li>Teste aleatório não substitui teste em período posterior. Com uma coluna de data, escolha "por período" na aba 1.</li>'}
    <li>Base só com aprovados gera viés de seleção.</li>
    <li>Não é modelo regulatório (Basileia/IRB ou IFRS 9).</li></ul>`)}`;
  updateCut();
  if (S.sub === 'val') drawCharts();
}

function updateCut() {
  const el = $('#cr-cut'); if (!el) return;
  const r = S.res, idx = r.pd.map((_, i) => i).filter((i) => !r.test || r.isTest[i]);
  const sorted = idx.map((i) => r.pd[i]).sort((a, b) => a - b);
  const cut = sorted[Math.round((Number(el.value) / 1000) * (sorted.length - 1))]; // controle em percentis da PD
  let ap = 0, apBad = 0, bad = 0;
  idx.forEach((i) => { bad += r.y[i]; if (r.pd[i] <= cut) { ap++; apBad += r.y[i]; } });
  const good = idx.length - bad;
  $('#cr-cut-v').textContent = pc(cut, 2);
  $('#cr-cut-out').innerHTML = `<div class="eco-kpis">${kpi('Aprovados', pc(ap / idx.length), `${int(ap)} de ${int(idx.length)}`)}${kpi('Inadimplência dos aprovados', pc(apBad / ap), `sem corte: ${pc(bad / idx.length)}`)}${kpi('Maus recusados', pc((bad - apBad) / bad))}${kpi('Bons recusados', pc((good - (ap - apBad)) / good))}</div>`;
}

function killCharts() { Object.values(charts).forEach((c) => c.destroy()); charts = {}; }
function drawCharts() {
  killCharts();
  if (!S.res || typeof Chart === 'undefined') return;
  if (S.sub === 'score') { if (S.sc) charts = drawScoreCharts($('#cr-score'), S.sc); return; }
  if (S.sub === 'loss') { if (S.el) charts = drawLossChart($('#cr-loss'), S.el); return; }
  if (S.sub === 'cap') { if (S.cap) charts = drawCapChart($('#cr-cap'), S.cap); return; }
  if (S.sub === 'str') { if (S.st) charts = drawStressCharts($('#cr-str'), S.st); return; }
  if (S.sub === 'new') { if (S.np) charts = drawNewChart($('#cr-new'), S.np); return; }
  if (!$('#cr-roc')) return;
  const r = S.res, m = main(r), light = document.documentElement.classList.contains('light');
  const C = light ? { a: '#5A62F0', t: '#00916D', bad: '#D13A62', good: '#2F7DBD', ink: '#55536B' } : { a: '#7C83FD', t: '#00A87F', bad: '#E8557A', good: '#3F8FD0', ink: '#A5A3C2' };
  const ax = (title, o = {}) => ({ type: 'linear', min: 0, max: 1, title: { display: true, text: title, color: C.ink, font: { size: 11 } }, ticks: { color: C.ink, font: { size: 10 }, callback: (v) => pc(v, 0) }, grid: { color: gridColor() }, ...o });
  const opts = (x, y, label, title) => ({ responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', axis: 'x', intersect: false }, scales: { x, y },
    plugins: { legend: { position: 'bottom', labels: { color: C.ink, boxWidth: 18, boxHeight: 2, font: { size: 11 } } }, tooltip: { callbacks: { label, title: title || (() => '') } } } });
  const line = (label, data, color, dash) => ({ type: 'line', label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, borderDash: dash || [], tension: 0 });
  const roc = (e) => arr(e.curve).map((p) => ({ x: p.good, y: p.bad }));
  charts.roc = new Chart($('#cr-roc'), { type: 'line', data: { datasets: [
    ...(r.test ? [line(`Teste (AUC ${nf(r.test.auc)})`, roc(r.test), C.t)] : []), line(`Estimação (AUC ${nf(r.train.auc)})`, roc(r.train), C.a), line('Sorteio', [{ x: 0, y: 0 }, { x: 1, y: 1 }], C.ink, [4, 4])] },
    options: opts(ax('Bons classificados como maus'), ax('Maus identificados'), (c) => `${c.dataset.label.split(' (')[0]}: ${pc(c.parsed.y)} dos maus, ${pc(c.parsed.x)} dos bons`) });
  const pts = arr(m.curve), share = (p) => (p.bad * m.events + p.good * (m.n - m.events)) / m.n;
  const best = pts.reduce((b, p) => (p.bad - p.good > b.bad - b.good ? p : b), pts[0]), bx = share(best);
  charts.ks = new Chart($('#cr-ks'), { type: 'line', data: { datasets: [line('Maus acumulados', pts.map((p) => ({ x: share(p), y: p.bad })), C.bad), line('Bons acumulados', pts.map((p) => ({ x: share(p), y: p.good })), C.good), line(`KS = ${pc(m.ks)}`, [{ x: bx, y: best.good }, { x: bx, y: best.bad }], C.ink, [4, 4])] },
    options: opts(ax('Clientes, da maior para a menor PD'), ax('Proporção acumulada'), (c) => `${c.dataset.label}: ${pc(c.parsed.y)}`, (it) => (it.length ? `${pc(it[0].parsed.x)} dos clientes` : '')) });
  if ($('#cr-per')) { const Q = r.periods; charts.per = new Chart($('#cr-per'), { data: { labels: Q.map((q) => q.period), datasets: [{ ...line('PD prevista', Q.map((q) => q.pdMean), C.ink), pointRadius: 4, order: 0 }, { type: 'bar', label: 'Observada na estimação', data: Q.map((q) => (q.sample === 'teste' ? null : q.rate)), backgroundColor: C.a, borderRadius: 4, maxBarThickness: 24, order: 1, grouped: false }, { type: 'bar', label: 'Observada no teste', data: Q.map((q) => (q.sample === 'teste' ? q.rate : null)), backgroundColor: C.t, borderRadius: 4, maxBarThickness: 24, order: 1, grouped: false }] },
    options: opts({ ticks: { color: C.ink, font: { size: 10 } }, grid: { display: false } }, ax('Taxa', { max: undefined }), (c) => `${c.dataset.label}: ${pc(c.parsed.y)}`, (i) => (i.length ? i[0].label : '')) }); charts.per.options.interaction = { mode: 'index', intersect: false }; charts.per.update(); }
  const bs = arr(m.bands), top = Math.max(...bs.map((b) => Math.max(b.rate, b.pdMean)));
  charts.cal = new Chart($('#cr-cal'), { data: { labels: bs.map((b) => b.band), datasets: [{ ...line('PD prevista', bs.map((b) => b.pdMean), C.ink), pointRadius: 4, order: 0 },
    { type: 'bar', label: 'Inadimplência observada', data: bs.map((b) => b.rate), backgroundColor: r.test ? C.t : C.a, borderRadius: 4, maxBarThickness: 24, order: 1 }] },
    options: opts({ title: { display: true, text: 'Faixa (1 = maior risco)', color: C.ink, font: { size: 11 } }, ticks: { color: C.ink, font: { size: 10 } }, grid: { display: false } }, ax('Taxa', { max: undefined, suggestedMax: top * 1.1 }), (c) => `${c.dataset.label}: ${pc(c.parsed.y)}`, (it) => (it.length ? `Faixa ${it[0].label}` : '')) });
  charts.cal.options.interaction = { mode: 'index', intersect: false }; charts.cal.update();
}

/* ───────── IA, salvar, exportar ───────── */
async function runAI() {
  const r = S.res, m = main(r), box = $('#cr-ai'); box.innerHTML = aiLoadingHTML();
  const prompt = `Você é especialista em risco de crédito. Interprete este modelo logístico de probabilidade de inadimplência em português, em 4 parágrafos curtos.\n\nn=${r.n}, inadimplência=${pc(r.rate)}\nCoeficientes (β | razão de chances | p):\n${r.coef.map((c) => `${c.label}: ${bf(c.b)} | ${orf(c.or)} | ${pf(c.p)}`).join('\n')}\n\n${r.test ? (r.split === 'periodo' ? 'Teste em período posterior' : 'Amostra de teste sorteada') : 'Amostra de estimação'}: AUC=${nf(m.auc)}, Gini=${nf(m.gini)}, KS=${pc(m.ks)}, Brier=${nf(m.brier, 4)}, Hosmer-Lemeshow p=${pf((m.hl || {}).p)}\nAUC na estimação=${nf(r.train.auc)}\nAvisos: ${r.warnings.join(' ') || 'nenhum'}\n\nInclua: 1) fatores de risco relevantes 2) discriminação 3) calibração 4) limitações. Não afirme causalidade.`;
  let html; try { html = aiResultHTML(await callAI(prompt)); } catch (_) { html = aiFallbackHTML(`AUC ${nf(m.auc)}, Gini ${nf(m.gini)}, KS ${pc(m.ks)}.`); }
  if (S.res === r && box.isConnected) box.innerHTML = html;
}

const summaryOf = (r) => { const { rows, y, pd, isTest, columns, scorecard, loss, capital, stress, report, ...rest } = r; return rest; }; // só agregados
async function save(e, btn = $('[data-act="save"]')) {
  if (await askLogin(() => save(null, btn))) return;
  if (!await saveMode('risco_credito')) return;
  const r = S.res; S.name = $('#cr-name').value.trim() || 'Modelo de PD'; btn.disabled = true;
  try {
    const dados = { ...summaryOf(r), k: r.fit.df };
    if (S.sc) dados.scorecard = stripScore(S.sc);
    if (Object.values(rep).some(Boolean)) dados.report = { ...rep };
    if (S.el) dados.loss = stripLoss(S.el, elCfg);
    if (S.cap) dados.capital = stripCap(S.cap, capCfg);
    if (S.st) dados.stress = stripStress(S.st, stCfg);
    let full = true;
    if (Array.isArray(r.pd)) {
      const columns = S.cols.filter((c) => c.name === r.target || c.name === r.dateCol || r.vars.includes(c.name) || (S.el && lossColumns(elCfg).includes(c.name)));
      if (new Blob([JSON.stringify({ ...dados, columns })]).size < SAVE_LIMIT) dados.columns = columns; else full = false;
    } else full = null;
    await saveAnalysisRequest({ nome: S.name, tipo: 'risco_credito', label_y: r.target, dados });
    showToast(full === false ? 'Modelo salvo. Base grande demais: dados não incluídos.' : 'Modelo de PD salvo.', 'ok');
    window.loadHistory?.(); window.updateProfileStats?.();
  } catch (e) { showToast(`Erro ao salvar: ${e.message}`, 'err'); } finally { btn.disabled = false; setOver(null); }
}
const safeCell = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const clientRows = () => {
  const r = S.res, sc = S.sc && Array.isArray(S.sc.score) ? S.sc : null, at = sc && new Map(sc.rows.map((q, i) => [q, i]));
  const el = S.el && Array.isArray(S.el.el) ? S.el : null, le = el && new Map(el.idx.map((q, i) => [el.rows[q], i]));
  return [['Cliente', 'PD', 'Inadimplente', 'Amostra', ...(sc ? ['Pontuação', 'Rating'] : []), ...(el ? ['PD na carteira', 'LGD', 'EAD', 'Perda esperada', ...(S.cap ? ['Perda inesperada (fórmula)'] : [])] : [])], ...r.pd.map((p, i) => { const k = sc && at.get(r.rows[i]), j = el && le.get(r.rows[i]), z = (a) => (j === undefined ? '' : a[j]); return [safeCell(idOf(i)), p, r.y[i], r.isTest[i] ? 'teste' : 'estimação', ...(sc ? [sc.score[k], sc.grade[k]] : []), ...(el ? [z(el.pd), z(el.lgd), z(el.ead), z(el.el), ...(S.cap ? [z(S.cap.capital)] : [])] : [])]; })];
};
const sheetAdder = (wb) => (name, aoa, w) => { const ws = XLSX.utils.aoa_to_sheet(aoa.map((l) => l.map((v) => (v === undefined || (typeof v === 'number' && !ok(v)) ? null : v)))); ws['!cols'] = aoa[0].map((_, i) => ({ wch: i ? w : 30 })); XLSX.utils.book_append_sheet(wb, ws, name); };
async function exportXlsx() {
  try { await loadXLSX(); } catch (e) { showToast(e.message, 'err'); return; }
  const r = S.res, wb = XLSX.utils.book_new();
  const add = sheetAdder(wb);
  const e = [r.train, r.test].filter(Boolean), g = (l, fn) => [l, ...e.map(fn)];
  add('Validação', [['Métrica', 'Estimação', 'Teste'].slice(0, e.length + 1), g('Clientes', (q) => q.n), g('Inadimplentes', (q) => q.events), g('AUC', (q) => q.auc), g('AUC IC 95% inferior', (q) => q.aucLo), g('AUC IC 95% superior', (q) => q.aucHi), g('Gini', (q) => q.gini), g('KS', (q) => q.ks), g('Brier', (q) => q.brier), g('Log-loss', (q) => q.logloss), g('Hosmer-Lemeshow', (q) => (q.hl || {}).stat), g('Hosmer-Lemeshow p', (q) => (q.hl || {}).p)], 14);
  add('Coeficientes', [['Variável', 'Beta', 'Erro-padrão', 'z', 'p-valor', 'Razão de chances', 'IC 95% inf.', 'IC 95% sup.', 'VIF'], ...r.coef.map((c) => [safeCell(c.label), c.b, c.se, c.z, c.p, c.or, c.orLo, c.orHi, c.vif])], 14);
  add('Faixas', [['Faixa (1 = maior risco)', 'Clientes', 'PD mín.', 'PD máx.', 'PD média', 'Observada', 'Inadimplentes', 'Captura acum.', 'Lift'], ...main(r).bands.map((b) => [b.band, b.n, b.pdMin, b.pdMax, b.pdMean, b.rate, b.events, b.capture, b.lift])], 13);
  if (S.sc) scoreSheets(S.sc).forEach(([n, aoa]) => add(n, aoa.map((l) => l.map(safeCell)), 14));
  if (S.el) lossSheets(S.el).forEach(([n, aoa]) => add(n, aoa.map((l) => l.map(safeCell)), 14));
  if (S.cap) capSheets(S.cap).forEach(([n, aoa]) => add(n, aoa.map((l) => l.map(safeCell)), 14));
  if (S.st) stressSheets(S.st).forEach(([n, aoa]) => add(n, aoa.map((l) => l.map(safeCell)), 16));
  if (Array.isArray(r.pd)) add('PD por cliente', clientRows(), 14);
  XLSX.writeFile(wb, 'risco_credito_pd.xlsx');
}
function saveCsv(file, rows) {
  const q = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v).replace(/"/g, '""')}"`);
  download(file, `\uFEFF${rows.map((l) => l.map(q).join(';')).join('\r\n')}`, 'text/csv;charset=utf-8');
}
const exportCsv = () => saveCsv('risco_credito_pd.csv', clientRows());
async function exportNewXlsx() {
  try { await loadXLSX(); } catch (e) { showToast(e.message, 'err'); return; }
  const wb = XLSX.utils.book_new(), add = sheetAdder(wb);
  newSheets(S.np).forEach(([n, aoa]) => add(n, aoa.map((l) => l.map(safeCell)), 16));
  XLSX.writeFile(wb, 'carteira_nova.xlsx');
}

/* ───────── relatório ───────── */
const reportHtml = () => buildReport({ r: S.res, sc: S.sc, el: S.el, cap: S.cap, st: S.st, elCfg: S.cols.length ? elCfg : savedLoss, rep, name: S.name, coefReading: reading(S.res), valReading: valReading(S.res) });
function renderRep() { if (!S.res) return; if (rep.opinion && rep.model !== modelId(S.res)) { rep.opinion = ''; rep.model = ''; } $('#cr-rep').innerHTML = repSection(rep, S.name, Array.isArray(S.res.pd)); $('#rep-frame').srcdoc = enHtml(reportHtml()); }
let repTimer = null;
window.addEventListener('slope:lang', () => { const f = document.getElementById('rep-frame'); if (f && S.res) f.srcdoc = enHtml(reportHtml()); });
function editRep(el) {
  if (el.dataset.rep === 'name') { S.name = el.value.trim(); const n = $('#cr-name'); if (n) n.value = S.name || 'Modelo de PD'; } else rep[el.dataset.rep] = el.value;
  if (el.dataset.rep === 'opinion') rep.model = el.value ? modelId(S.res) : ''; // o parecer vale só para este modelo
  clearTimeout(repTimer); repTimer = setTimeout(() => { const f = $('#rep-frame'); if (f && S.res) f.srcdoc = enHtml(reportHtml()); }, 400);
}
// Atualiza a prévia antes de imprimir, para não sair uma versão antiga
function printRep() { clearTimeout(repTimer); const f = $('#rep-frame'); f.onload = () => { f.onload = null; f.contentWindow.focus(); f.contentWindow.print(); }; f.srcdoc = enHtml(reportHtml()); }
const saveRepHtml = () => download(`relatorio_modelo_${modelId(S.res)}.html`, enHtml(reportHtml()), 'text/html;charset=utf-8');

/* ───────── histórico ───────── */
export function creditSummary(d) {
  const m = main(d || {});
  return [['Clientes', int(d.n)], ['Inadimplência', pc(d.rate)], ['AUC', nf(m.auc)], ['Gini', nf(m.gini)], ['KS', pc(m.ks)], ['Amostra das métricas', d.test ? 'teste' : 'estimação'],
    ...scoreSummary(d.scorecard), ...lossSummary(d.loss), ...capSummary(d.capital), ...stressSummary(d.stress),
    ...arr(d.coef).slice(0, 40).map((c) => [String(c?.label ?? ''), `β = ${bf(c?.b)}`])];
}
export function loadCreditAnalysis(a) {
  const d = a.dados || {}; mount();
  window.segGo('credito'); S.name = a.nome || ''; rep = repDefaults(d.report);
  const cols = arr(d.columns).filter((c) => c && typeof c.name === 'string' && Array.isArray(c.values));
  if (cols.length > 1) {
    S.cols = cols.map((c) => ({ name: c.name, type: c.type === 'cat' ? 'cat' : 'num', values: c.values.map((v) => (v === null || v === undefined ? null : c.type === 'cat' ? String(v) : Number(v))) }));
    S.n = S.cols[0].values.length; S.demo = d.demo === true;
    Object.assign(cfg, { target: String(d.target), event: String(d.event), id: '', vars: new Set(arr(d.vars)), testFrac: Number(d.testFrac) || 0, seed: Number.isInteger(d.seed) ? d.seed : 42, dateCol: '', cut: null });
    S.sba = d.sba === true; if (d.cut && isDateCol(S.cols.find((c) => c.name === d.dateCol))) { cfg.testFrac = 'periodo'; cfg.dateCol = d.dateCol; cfg.cut = Number(d.cut); }
    clearResults(); renderData();
    const saved = d.scorecard && d.scorecard.params, sl = d.loss && d.loss.cfg, sk = sl && d.capital && d.capital.cfg;
    elCfg = lossDefaults(S.cols, sl, S.demo);
    const keep = elCfg, ss = sl && d.stress && d.stress.cfg; capCfg = capDefaults(sk); stCfg = stressDefaults(ss);
    run().then(async (done) => { // refaz as etapas salvas, na ordem
      if (done && saved) { scCfg = scoreDefaults(saved); renderScore(); done = await runScore(scCfg); }
      if (done && sl) { elCfg = keep; renderLoss(); done = await runLoss(keep); if (done && sk) await runCap(capCfg); if (done && ss) { renderStress(); await runStress(); } }
    });
  } else if (d.train && arr(d.coef).length && arr(d.spec).length) {
    S.cols = []; S.n = 0; $('#cr-info').innerHTML = `<div class="eco-row" style="margin-top:12px"><span class="eco-note" style="margin:0">Modelo salvo sem a base de clientes.</span>${CLEAR}</div>`; $('#cr-config').innerHTML = '';
    clearResults(); S.res = { ...summaryOf(d), warnings: arr(d.warnings), fit: d.fit || {} }; S.sc = d.scorecard && typeof d.scorecard === 'object' && Array.isArray(d.scorecard.vars) ? d.scorecard : null; S.el = d.loss && typeof d.loss === 'object' && d.loss.total ? d.loss : null; elCfg = lossDefaults([], (d.loss || {}).cfg); savedLoss = (d.loss || {}).cfg || null; S.cap = S.el && d.capital && d.capital.formula ? d.capital : null; renderResults(); if (S.el && d.stress && d.stress.base && Array.isArray(d.stress.scenarios)) { S.st = d.stress; renderStress(); } showSub('pd');
  } else throw new Error('Análise de crédito incompleta.');
}

/* ───────── eventos ───────── */
function mount() {
  const h = root(); if (!h || h.dataset.ready) return; h.dataset.ready = '1';
  h.innerHTML = skeleton(); showSub('dados');
  const load = async (fn) => { try { S.name = ''; await fn(); forgetOpen('risco_credito'); rep = { ...repDefaults(), author: rep.author }; showToast(`${int(S.n)} clientes carregados.`, 'ok'); } catch (e) { showToast(e.message, 'err'); } };
  h.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sub) showSub(b.dataset.sub);
    ({ file: () => $('#cr-file').click(), example: () => load(() => setTable(exampleRows(), true)), sba: () => load(loadSba), clear: clearAll, run, ai: runAI, save: () => save(null, b), xlsx: exportXlsx, csv: exportCsv, score: () => runScore(), loss: () => runLoss(), cap: () => runCap(), st: runStress, 'st-bcb': () => loadStress((c) => bcbTable(fetchSgs, c)), 'st-us': () => loadStress(loadUs), 'st-file': () => $('#st-file').click(), 'np-file': () => $('#np-file').click(), 'np-example': () => loadNew(exampleNew), 'np-run': runNew, 'rep-print': printRep, 'rep-html': saveRepHtml, 'np-xlsx': exportNewXlsx, 'np-csv': () => saveCsv('carteira_nova.csv', newRows(S.np).map((l) => l.map(safeCell))), 'score-auto': () => runScore({ ...scCfg, cuts: [], ratingCuts: [] }) }[b.dataset.act] || (() => {}))();
  });
  h.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'cr-file') { const f = t.files[0]; t.value = ''; if (f) load(async () => setTable(await readRows(f))); }
    if (t.id === 'st-file') { const f = t.files[0]; t.value = ''; if (f) loadStress(async (c) => stressTable(await readRows(f), f.name, c)); }
    if (t.matches('select[data-st], [data-stv], [data-stk]')) {
      keepStress(); const k = t.dataset.st, v = t.value; let sel;
      if (t.dataset.stv) { const n = t.dataset.stv; if (t.checked) { if (Object.keys(stCfg.vars).length >= 4) showToast('Use até 4 séries econômicas.', 'err'); else stCfg.vars[n] = 'dif'; } else { delete stCfg.vars[n]; delete stCfg.custom[n]; } sel = `[data-stv="${CSS.escape(n)}"]`; }
      else if (t.dataset.stk) { stCfg.vars[t.dataset.stk] = v; delete stCfg.custom[t.dataset.stk]; sel = `[data-stk="${CSS.escape(t.dataset.stk)}"]`; }
      else { stCfg = { ...stCfg, [k]: k === 'k' || k === 'lag' ? Number(v) : v }; if (k === 'k') stCfg.lag = 0; if (k === 'target') { delete stCfg.vars[v]; delete stCfg.custom[v]; } sel = `[data-st="${k}"]`; }
      if (k !== 'bcb') { S.st = null; renderStress(); drawCharts(); const f = $(`#cr-str ${sel}`); if (f) f.focus(); }
    }
    if (t.id === 'np-file') { const f = t.files[0]; t.value = ''; if (f) loadNew(() => readRows(f)); }
    if (t.dataset.map || t.dataset.np) { S.np.cfg = newParams($('#cr-new'), S.np.cfg); if (t.dataset.np !== 'id') { S.np.res = null; S.np.el = null; } const k = t.dataset.map ? `[data-map="${CSS.escape(t.dataset.map)}"]` : `[data-np="${t.dataset.np}"]`; renderNew(); if (S.sub === 'new') drawCharts(); const f = $(k); if (f) f.focus(); }
    if (t.matches('select[data-el]')) { elCfg = lossParams($('#cr-loss'), elCfg, false); if (t.dataset.el === 'lgdCat') elCfg.lgdMap = []; S.el = null; renderLoss(); const f = $(`[data-el="${t.dataset.el}"]`); if (f) f.focus(); }
    if (t.dataset.cap === 'rhoMode') { try { capCfg = capParams($('#cr-cap'), capCfg); } catch (_) { capCfg = { ...capCfg, rhoMode: t.value }; } S.cap = null; renderCap(); $('[data-cap="rhoMode"]').focus(); }
    if (t.dataset.var) { if (t.checked) cfg.vars.add(t.dataset.var); else cfg.vars.delete(t.dataset.var); clearResults(); }
    if (t.dataset.cfg) {
      cfg[t.dataset.cfg] = t.dataset.cfg === 'cut' || (t.dataset.cfg === 'testFrac' && t.value !== 'periodo') ? Number(t.value) : t.value;
      if (t.dataset.cfg === 'dateCol' || t.value === 'periodo') setDateCol(t.dataset.cfg === 'dateCol' ? t.value : cfg.dateCol);
      if (t.dataset.cfg === 'target') { cfg.event = guessEvent(S.cols.find((c) => c.name === t.value)); if (cfg.id === t.value) cfg.id = ''; }
      clearResults(); renderConfig();
    }
  });
  h.addEventListener('input', (e) => { if (e.target.dataset.rep) editRep(e.target); if (e.target.id === 'cr-cut') updateCut(); if (e.target.id === 'np-cut') renderDecision($('#cr-new'), S.np); if (e.target.dataset.sim) simulate(); if (e.target.dataset.ssim) simulateScore($('#cr-score'), S.sc); });
  new MutationObserver(() => { if (S.sub !== 'dados' && S.sub !== 'pd') drawCharts(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
