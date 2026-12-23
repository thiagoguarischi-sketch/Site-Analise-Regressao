// Séries temporais — Decomposição Clássica, ARIMA/SARIMA, GARCH(1,1) e VAR

import { renderBase } from '../ui/base.js';
import { plainCard } from '../ui/conclusao.js';
import { arimaName, esc, L, reveal, dec } from '../core/utils.js';
import { showToast } from '../ui/notifications.js';
import { askLogin } from '../services/supabaseService.js';
import { saveAnalysisRequest } from '../services/analysisService.js';
import { analyze } from '../services/computeService.js';
import { callAI, aiLoadingHTML, aiResultHTML, aiFallbackHTML } from '../services/authService.js';
import {
  S, cell, zebra, buildWS, autoFilter, mergeRange, downloadCSV,
  buildKPISheet, buildCompSheet, buildDashSheet, buildInsightsSheet,
} from '../services/exportService.js';
import { switchTab } from '../ui/dashboard.js';
import { loadHistory, updateProfileStats } from '../ui/tables.js';
import {
  createTimeSeriesMain, createTrendChart, createSeasonChart,
  createTSResidChart, createVolatilityChart,
  createACFChart, createARIMAMainChart, createGARCHMainChart, createGARCHVarChart,
  createVARMainChart, createIRFChart, createBacktestChart,
} from '../charts/forecastChart.js';

let stLastResult = null;
let stCurrentModel = 'classic';
const STC = {};

// ─── VAR STATE ───────────────────────────────────────────────────────────────
let varK = 2;
let varNames = Array.from({ length: 8 }, (_, i) => `Var ${i + 1}`);

function stDestroyChart(id) { if (STC[id]) { STC[id].destroy(); delete STC[id]; } }

// ─── UI ─────────────────────────────────────────────────────────────────────

export function stInitRows(n = 12) {
  document.getElementById('st-data-rows').innerHTML = '';
  for (let i = 0; i < n; i++) stAddRow();
  stUpdateCount();
}

export function stAddRow() {
  const container = document.getElementById('st-data-rows');
  const i = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">${i}</span>
    <input class="data-input" type="text" placeholder="Ex: Jan/24" oninput="stUpdateCount()" style="font-size:12px">
    <input class="data-input" type="number" placeholder="valor" oninput="stUpdateCount()" step="any">`;
  container.appendChild(row);
}

export function stAddRowTop() {
  const container = document.getElementById('st-data-rows');
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">1</span>
    <input class="data-input" type="text" placeholder="Ex: Jan/24" oninput="stUpdateCount()" style="font-size:12px">
    <input class="data-input" type="number" placeholder="valor" oninput="stUpdateCount()" step="any">`;
  container.prepend(row);
  Array.from(container.children).forEach((r, i) => {
    const span = r.querySelector('.data-row-n');
    if (span) span.textContent = i + 1;
  });
  row.querySelector('input').focus();
}

export function stClearRows() {
  document.getElementById('st-data-rows').innerHTML = '';
  stInitRows();
  document.getElementById('st-results').style.display = 'none';
  document.getElementById('st-btn-save').style.display = 'none';
  stLastResult = null;
}

function stGetData() {
  const rows = document.getElementById('st-data-rows').children;
  const labels = [], values = [];
  for (const row of rows) {
    const inputs = row.querySelectorAll('input');
    const lbl = inputs[0].value.trim();
    const val = parseFloat(inputs[1].value);
    if (lbl && !isNaN(val)) { labels.push(lbl); values.push(val); }
  }
  return { labels, values };
}

export function stUpdateCount() {
  const { values } = stGetData();
  document.getElementById('st-data-count').textContent = `${values.length} ${window.t(values.length !== 1 ? 'periodo-plural' : 'periodo-single')}`;
  const elX = document.getElementById('st-dh-x');
  const elY = document.getElementById('st-dh-y');
  if (elX) elX.textContent = document.getElementById('st-label-x').value || 'Período';
  if (elY) elY.textContent = document.getElementById('st-label-y').value || 'Valor';
}

export function stSetModel(model) {
  stCurrentModel = model;
  document.querySelectorAll('.st-model-btn').forEach(b => {
    const active = b.dataset.model === model;
    b.style.background = active ? 'var(--y)' : '';
    b.style.color = active ? 'var(--bg)' : '';
    b.style.borderColor = active ? 'var(--y)' : '';
  });
  document.getElementById('st-classic-params').style.display = model === 'classic' ? 'grid' : 'none';
  ['st-arima-params', 'st-arima-more'].forEach(id => { document.getElementById(id).style.display = model === 'arima' ? 'grid' : 'none'; });
  if (model === 'arima') stArimaSync();
  document.getElementById('st-var-params').style.display = model === 'var' ? 'grid' : 'none';
  document.getElementById('st-scalar-data-card').style.display = model === 'var' ? 'none' : 'block';
  document.getElementById('st-var-data-card').style.display = model === 'var' ? 'block' : 'none';
  // Recalcula larguras agora que o card está visível (clientWidth correto)
  if (model === 'var') varRebuildTable();
  document.dispatchEvent(new Event('slope:opts'));
  if (document.getElementById('base-serie')) renderBase('serie');
}

// Campos do ARIMA: a parte sazonal só aparece com período; no automático as ordens ficam travadas.
const ARIMA_FIELDS = { p: 'st-arima-p', d: 'st-arima-d', q: 'st-arima-q', P: 'st-arima-sp', D: 'st-arima-sd', Q: 'st-arima-sq' };
const ARIMA_MAX = { p: 8, d: 2, q: 8, P: 2, D: 1, Q: 2 };

export function stArimaSync() {
  const el = id => document.getElementById(id), auto = el('st-arima-auto').checked, seas = el('st-arima-s').value !== '1';
  document.querySelectorAll('.st-arima-seas').forEach(e => { e.style.display = seas ? '' : 'none'; });
  [...Object.values(ARIMA_FIELDS), 'st-arima-drift'].forEach(id => { el(id).disabled = auto; });
  el('st-arima-orders').style.opacity = auto ? '.5' : '';
}

function arimaSetFields(m) {
  Object.entries(ARIMA_FIELDS).forEach(([k, id]) => { document.getElementById(id).value = m[k] ?? 0; });
  document.getElementById('st-arima-drift').checked = !!m.drift;
  document.getElementById('st-arima-log').checked = !!m.log;
}

function arimaGetParams() {
  const el = id => document.getElementById(id);
  const out = { s: parseInt(el('st-arima-s').value) || 1, auto: el('st-arima-auto').checked, log: el('st-arima-log').checked, drift: el('st-arima-drift').checked };
  // Zero é ordem válida; campo vazio vale zero
  Object.entries(ARIMA_FIELDS).forEach(([k, id]) => { out[k] = Math.max(0, Math.min(ARIMA_MAX[k], parseInt(el(id).value) || 0)); });
  if (out.s === 1) { out.P = 0; out.D = 0; out.Q = 0; }
  return out;
}

export function stLoadExample() {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const examples = [
    { name: isEn ? 'Monthly Sales'        : 'Vendas Mensais',
      ly:   isEn ? 'Sales ($k)'           : 'Vendas (R$k)',
      lx:   isEn ? 'Month'               : 'Mês',
      labels: ['Jan/23','Feb/23','Mar/23','Apr/23','May/23','Jun/23','Jul/23','Aug/23','Sep/23','Oct/23','Nov/23','Dec/23','Jan/24','Feb/24','Mar/24','Apr/24','May/24','Jun/24'],
      values: [42,38,45,50,55,60,58,63,67,72,80,95,48,44,52,58,64,70] },
    { name: isEn ? 'Average Temperature'  : 'Temperatura Média',
      ly:   isEn ? 'Temp (°C)'           : 'Temp (°C)',
      lx:   isEn ? 'Month'               : 'Mês',
      labels: isEn
        ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar','Apr']
        : ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez','Jan','Fev','Mar','Abr'],
      values: [28,29,27,25,22,20,19,20,22,24,26,28,27,28,26,24] },
    { name: isEn ? 'Financial Returns'    : 'Retornos Financeiros',
      ly:   isEn ? 'Return (%)'          : 'Retorno (%)',
      lx:   isEn ? 'Week'               : 'Semana',
      labels: Array.from({ length: 24 }, (_, i) => `W${i + 1}`),
      values: [1.2,-0.8,2.1,-1.5,0.3,3.2,-2.1,1.8,-0.5,2.9,-1.2,0.7,1.5,-3.1,2.4,0.8,-1.9,3.5,-0.6,1.1,-2.3,2.8,-0.4,1.6] },
  ];
  // ARIMA: série clássica com tendência e sazonalidade crescente (Box e Jenkins, 1976)
  const air = [112,118,132,129,121,135,148,148,136,119,104,118,115,126,141,135,125,149,170,170,158,133,114,140,145,150,178,163,172,178,199,199,184,162,146,166,171,180,193,181,183,218,230,242,209,191,172,194,196,196,236,235,229,243,264,272,237,211,180,201,204,188,235,227,234,264,302,293,259,229,203,229,242,233,267,269,270,315,364,347,312,274,237,278,284,277,317,313,318,374,413,405,355,306,271,306,315,301,356,348,355,422,465,467,404,347,305,336,340,318,362,348,363,435,491,505,404,359,310,337,360,342,406,396,420,472,548,559,463,407,362,405,417,391,419,461,472,535,622,606,508,461,390,432];
  const arima = stCurrentModel === 'arima';
  const ex = arima
    ? { name: isEn ? 'Airline passengers, 1949-1960' : 'Passageiros aéreos, 1949 a 1960', ly: isEn ? 'Passengers (thousands)' : 'Passageiros (mil)', lx: isEn ? 'Month' : 'Mês',
        labels: air.map((_, i) => `${String(i % 12 + 1).padStart(2, '0')}/${1949 + Math.floor(i / 12)}`), values: air }
    : examples[Math.floor(Math.random() * examples.length)];
  if (arima) {
    document.getElementById('st-arima-s').value = '12';
    document.getElementById('st-arima-log').checked = true;
    document.getElementById('st-arima-auto').checked = true;
    document.getElementById('st-future').value = 12;
    stArimaSync();
  }
  document.getElementById('st-analysis-name').value = ex.name;
  document.getElementById('st-label-y').value = ex.ly;
  document.getElementById('st-label-x').value = ex.lx;
  document.getElementById('st-data-rows').innerHTML = '';
  ex.labels.forEach((lbl, i) => {
    stAddRow();
    const rows = document.getElementById('st-data-rows').children;
    const last = rows[rows.length - 1];
    last.querySelectorAll('input')[0].value = lbl;
    last.querySelectorAll('input')[1].value = ex.values[i];
  });
  for (let i = ex.labels.length; i < 12; i++) stAddRow();
  stUpdateCount();
}

// ─── VAR UI ──────────────────────────────────────────────────────────────────

export function varUpdateName(idx, val) {
  varNames[idx] = val || `Var ${idx + 1}`;
  document.querySelectorAll('.var-dh-label').forEach((el, i) => {
    if (i === idx) el.value = varNames[idx];
  });
}

function varSyncKDisplay() {
  const el = document.getElementById('var-k-display');
  if (el) el.textContent = String(varK);
  const btnMinus = document.getElementById('var-btn-minus');
  if (btnMinus) btnMinus.disabled = varK <= 2;
}

export function varAddVariable() {
  if (varK >= 8) { showToast(window.t('toast-var-max-var'), 'err'); return; }
  varK++;
  varRebuildTable();
  varSyncKDisplay();
}

export function varRemoveVariable() {
  if (varK <= 2) { showToast(window.t('toast-var-min2'), 'err'); return; }
  varK--;
  varRebuildTable();
  varSyncKDisplay();
}

export function varSetK(newK) {
  varK = Math.max(2, Math.min(8, newK));
  varRebuildTable(true);
  varSyncKDisplay();
}

// Largura dinâmica: preenche o container disponível e só aciona scroll
// quando a coluna ficaria menor que VAR_COL_MIN.
const VAR_COL_NUM = 28;   // índice (#) — fixo
const VAR_COL_MIN = 90;   // largura mínima por coluna antes de rolar

function varColWidth() {
  const scrollEl = document.getElementById('var-data-header')?.parentElement;
  const total = scrollEl?.clientWidth || 720;        // fallback quando oculto
  const numCols = 1 + varK;                          // Período + k variáveis
  const gaps = (numCols + 1) * 6;                    // espaços entre colunas
  const available = total - VAR_COL_NUM - gaps;
  return Math.max(VAR_COL_MIN, Math.floor(available / numCols));
}

function varGTC() {
  const w = varColWidth();
  return `${VAR_COL_NUM}px ${w}px ${Array(varK).fill(`${w}px`).join(' ')}`;
}

function varRebuildTable(clear = false) {
  const headerEl = document.getElementById('var-data-header');
  const rowsEl   = document.getElementById('var-data-rows');
  const gtc = varGTC();

  // Header — larguras fixas + texto centralizado
  headerEl.style.cssText =
    `display:grid;grid-template-columns:${gtc};gap:6px;align-items:center;padding:4px 0 2px`;
  headerEl.innerHTML =
    `<span></span>
     <div class="data-header-label" style="text-align:center">${L('Período', 'Period')}</div>` +
    Array.from({ length: varK }, (_, i) => {
      const name = varNames[i] ?? `Var ${i + 1}`;
      return `<div class="data-header-label" style="padding:0;text-align:center">
        <input type="text" class="var-dh-label" value="${esc(name)}"
          title="Clique para renomear a variável"
          oninput="varUpdateName(${i}, this.value)">
      </div>`;
    }).join('');

  if (clear) {
    rowsEl.innerHTML = '';
    for (let i = 0; i < 12; i++) varAddRowInternal(gtc, i + 1);
    varUpdateVarCountDisplay();
    return;
  }

  // Preserva dados existentes
  const existing = [];
  for (const row of rowsEl.children) {
    const inputs = row.querySelectorAll('input');
    const lbl  = inputs[0]?.value ?? '';
    const vals = Array.from({ length: inputs.length - 1 }, (_, j) => inputs[j + 1]?.value ?? '');
    existing.push({ lbl, vals });
  }

  rowsEl.innerHTML = '';
  const n = Math.max(existing.length, 12);
  for (let i = 0; i < n; i++) {
    const d = existing[i] || { lbl: '', vals: [] };
    varAddRowInternal(gtc, i + 1, d.lbl, d.vals);
  }
  varUpdateVarCountDisplay();
}

function varAddRowInternal(gtc, rowNum, lbl = '', vals = []) {
  const rowsEl = document.getElementById('var-data-rows');
  const row = document.createElement('div');
  row.style.cssText =
    `display:grid;grid-template-columns:${gtc};gap:6px;align-items:center;padding:2px 0`;
  row.innerHTML =
    `<span class="data-row-n" style="text-align:center">${rowNum}</span>
     <input class="data-input" type="text" placeholder="Ex: Jan/24" value="${esc(lbl)}"
       oninput="varUpdateVarCountDisplay()" style="font-size:12px;text-align:center">` +
    Array.from({ length: varK }, (_, i) =>
      `<input class="data-input" type="number" placeholder="—" step="any"
         value="${vals[i] ?? ''}" oninput="varUpdateVarCountDisplay()"
         style="text-align:center">`
    ).join('');
  rowsEl.appendChild(row);
}

export function varInitRows() {
  varRebuildTable(true);
  varSyncKDisplay();
}

export function varAddRow() {
  const rowsEl = document.getElementById('var-data-rows');
  varAddRowInternal(varGTC(), rowsEl.children.length + 1);
  varUpdateVarCountDisplay();
}

export function varAddRowTop() {
  const rowsEl = document.getElementById('var-data-rows');
  const gtc = varGTC();
  const row = document.createElement('div');
  row.style.cssText =
    `display:grid;grid-template-columns:${gtc};gap:6px;align-items:center;padding:2px 0`;
  row.innerHTML =
    `<span class="data-row-n" style="text-align:center">1</span>
     <input class="data-input" type="text" placeholder="Ex: Jan/24"
       oninput="varUpdateVarCountDisplay()" style="font-size:12px;text-align:center">` +
    Array.from({ length: varK }, () =>
      `<input class="data-input" type="number" placeholder="—" step="any"
         oninput="varUpdateVarCountDisplay()" style="text-align:center">`
    ).join('');
  rowsEl.prepend(row);
  Array.from(rowsEl.children).forEach((r, i) => {
    const span = r.querySelector('.data-row-n');
    if (span) span.textContent = i + 1;
  });
  varUpdateVarCountDisplay();
  row.querySelector('input').focus();
}

export function varClearRows() {
  varRebuildTable(true);
  document.getElementById('st-results').style.display = 'none';
  document.getElementById('st-btn-save').style.display = 'none';
  stLastResult = null;
}

export function varUpdateVarCountDisplay() {
  const { labelsList } = varGetData();
  const n = labelsList.length;
  const el = document.getElementById('var-data-count');
  if (el) el.textContent = `${n} ${window.t(n !== 1 ? 'periodo-plural' : 'periodo-single')}`;
}

function varGetData() {
  const rowsEl = document.getElementById('var-data-rows');
  const labelsList = [], matrix = [];
  for (const row of rowsEl.children) {
    const inputs = row.querySelectorAll('input');
    const lbl = inputs[0]?.value.trim() ?? '';
    const vals = Array.from({ length: varK }, (_, i) => parseFloat(inputs[i + 1]?.value));
    if (lbl && vals.every(v => !isNaN(v))) {
      labelsList.push(lbl);
      matrix.push(vals);
    }
  }
  return { labelsList, matrix };
}

export function varLoadExample() {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const examples = [
    {
      names: isEn ? ['GDP ($bn)', 'Investment ($bn)'] : ['PIB (R$bi)', 'Investimento (R$bi)'],
      labels: ['Q1/21','Q2/21','Q3/21','Q4/21','Q1/22','Q2/22','Q3/22','Q4/22','Q1/23','Q2/23','Q3/23','Q4/23','Q1/24','Q2/24','Q3/24','Q4/24'],
      matrix: [
        [2200,320],[2260,335],[2310,350],[2380,370],
        [2350,360],[2420,380],[2480,395],[2550,415],
        [2510,405],[2580,425],[2640,440],[2720,465],
        [2680,450],[2750,472],[2820,490],[2900,510],
      ],
    },
    {
      names: isEn ? ['Exports', 'Exchange Rate', 'Commodity Price'] : ['Exportações', 'Taxa de Câmbio', 'Preço Commodities'],
      labels: Array.from({ length: 20 }, (_, i) => `M${i + 1}`),
      matrix: [
        [100,5.2,80],[105,5.4,82],[98,5.6,79],[108,5.3,85],
        [112,5.1,88],[115,4.9,91],[110,5.0,87],[118,4.8,94],
        [122,4.7,97],[120,4.9,95],[125,4.6,100],[130,4.4,104],
        [128,4.5,102],[135,4.3,108],[140,4.2,112],[138,4.4,110],
        [145,4.1,116],[150,4.0,120],[148,4.2,118],[155,3.9,124],
      ],
    },
  ];

  const ex = examples.find(e => e.names.length === varK) || examples[0];
  varK = ex.names.length;
  ex.names.forEach((n, i) => { varNames[i] = n; });

  // Reconstrói header com nomes corretos e popula as linhas
  varRebuildTable(true);
  const rowsEl = document.getElementById('var-data-rows');
  rowsEl.innerHTML = '';
  ex.labels.forEach((lbl, i) => varAddRowInternal(varGTC(), i + 1, lbl, ex.matrix[i].map(String)));

  varUpdateVarCountDisplay();
  varSyncKDisplay();
}

// ─── RUN ─────────────────────────────────────────────────────────────────────

export async function runSerie() {
  const futureN = parseInt(document.getElementById('st-future').value) || 6;
  const labelY = document.getElementById('st-label-y').value || 'Valor';
  const labelX = document.getElementById('st-label-x').value || 'Período';

  let res;

  try {
    if (stCurrentModel === 'var') {
      const { labelsList, matrix } = varGetData();
      const p = Math.max(1, parseInt(document.getElementById('st-var-p').value) || 1);
      if (matrix.length < p * varK + p + 2) {
        showToast(`VAR(${p}) — ${window.t('lbl-enter-at-least')} ${p * varK + p + 2} ${window.t('periodo-plural')}.`, 'err'); return;
      }
      res = await analyze('var', { p, futureN, varNames: varNames.slice(0, varK) }, { matrix, labelsList });
      if (!res) { showToast(window.t('toast-singular-var'), 'err'); return; }
    } else {
      const { labels, values } = stGetData();
      if (values.length < 6) { showToast(window.t('toast-min6-periods'), 'err'); return; }
      if (stCurrentModel === 'arima') {
        const params = arimaGetParams();
        const btn = document.getElementById('st-run-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="loading-dots"><span></span><span></span><span></span></span>'; }
        // Guardado para o teste de previsão repetir o mesmo pedido
        try { res = await analyze('arima', { ...params, futureN }, { values, labels }); }
        finally { if (btn) { btn.disabled = false; btn.textContent = window.t('btn-gerar'); } }
        res.autoOrders = params.auto;
        if (params.auto) { arimaSetFields(res); if (res.s === 1) stArimaSync(); }
      } else if (stCurrentModel === 'garch') {
        if (values.length < 10) { showToast(window.t('toast-min10-garch'), 'err'); return; }
        res = await analyze('garch', { futureN }, { values, labels });
      } else {
        const windowSize = parseInt(document.getElementById('st-window').value) || 3;
        res = await analyze('serie', { windowSize, futureN }, { values, labels });
      }
      res.labels = labels;
      res.values = values;
    }
  } catch (e) {
    showToast(window.t('toast-server-err') + e.message, 'err'); return;
  }

  res.labelY = labelY;
  res.labelX = labelX;
  stLastResult = res;

  // Show/hide model-specific result sections
  document.getElementById('st-classic-section').style.display = res.model === 'classic' ? 'block' : 'none';
  document.getElementById('st-arima-section').style.display = res.model === 'arima' ? 'block' : 'none';
  document.getElementById('st-garch-section').style.display = res.model === 'garch' ? 'block' : 'none';
  document.getElementById('st-var-section').style.display = res.model === 'var' ? 'block' : 'none';

  if (res.model === 'classic') stRenderResults(res);
  else if (res.model === 'arima') arimaRenderResults(res);
  else if (res.model === 'garch') garchRenderResults(res);
  else varRenderResults(res);

  document.getElementById('st-results').style.display = 'block';
  document.getElementById('st-btn-save').style.display = 'inline-flex';
  btReset(res);
  stGenerateAI(res);
  reveal('st-results');
  showToast(window.t('toast-done-ts'), 'ok');
}

// ─── TESTE DE PREVISÃO ───────────────────────────────────────────────────────

function btReset(res) {
  const ok = res.model === 'classic' || res.model === 'arima', n = res.n;
  document.getElementById('st-bt-section').style.display = ok ? '' : 'none';
  document.getElementById('st-bt-out').style.display = 'none';
  stDestroyChart('bt');
  if (!ok) return;
  // Sugestão: deixar ao menos dois ciclos (ou 60% da série) para estimar
  const s = res.model === 'arima' ? (res.s || 1) : Math.max(2, res.windowSize), free = n - Math.max(10, 2 * s + 5, Math.ceil(0.6 * n));
  const h = Math.max(1, Math.min(res.futureN, s > 1 ? Math.max(s, 3) : 6, free));
  document.getElementById('st-bt-h').value = h;
  document.getElementById('st-bt-k').value = Math.max(1, Math.min(3, Math.floor(free / h)));
}

export async function stRunBacktest() {
  const res = stLastResult;
  if (!res) { showToast(window.t('toast-run-first'), 'err'); return; }
  const btn = document.getElementById('st-bt-btn');
  const h = parseInt(document.getElementById('st-bt-h').value) || 0, origins = parseInt(document.getElementById('st-bt-k').value) || 0;
  const model = res.model === 'classic' ? { model: 'classic', windowSize: res.windowSize }
    : { model: 'arima', auto: !!res.autoOrders, p: res.p, d: res.d, q: res.q, P: res.P, D: res.D, Q: res.Q, s: res.s, drift: res.drift, log: res.log };
  btn.disabled = true; btn.innerHTML = '<span class="loading-dots"><span></span><span></span><span></span></span>';
  try {
    const bt = await analyze('backtest', { ...model, h, origins }, { values: res.values });
    if (stLastResult !== res) return;
    res.backtest = bt;
    btRender(res);
    showToast(window.t('bt-done'), 'ok');
  } catch (e) {
    showToast(window.t('toast-server-err') + e.message, 'err');
  } finally {
    btn.disabled = false; btn.textContent = window.t('bt-run');
  }
}

const btModelName = (res, bt) => (bt.model === 'arima' ? arimaName(bt.orders) : `${localStorage.getItem('slope-lang') === 'en' ? 'Classical decomposition' : 'Decomposição clássica'} (${bt.windowSize})`);

function btVerdict(bt) {
  const t = window.t, pct = bt.ratio == null ? null : Math.abs(1 - bt.ratio) * 100;
  const compare = pct == null ? '' : ` ${t('bt-ratio')} ${dec(pct.toFixed(0))}% ${bt.ratio <= 1 ? t('bt-lower') : t('bt-higher')} "${t('bt-' + bt.best)}".`;
  return { title: t('bt-' + bt.verdict), compare };
}

function btRender(res) {
  const bt = res.backtest, t = window.t, f = v => (v == null ? '—' : Math.abs(v) >= 1000 ? dec(v.toFixed(1)) : dec(v.toFixed(3))), v = btVerdict(bt);
  document.getElementById('st-bt-out').style.display = 'block';
  document.getElementById('st-bt-h').value = bt.h; document.getElementById('st-bt-k').value = bt.origins;
  const cls = { better: 'alert-ok', tie: 'alert-warn', worse: 'alert-err' }[bt.verdict];
  document.getElementById('st-bt-verdict').innerHTML = `<div class="alert ${cls}"><b>${v.title}.</b>${esc(v.compare)}</div>
    <p style="font-size:12px;color:var(--txt2);margin:8px 0 0;line-height:1.6">${bt.auto ? `${t('bt-auto')} <b>${esc(btModelName(res, bt))}</b>. ` : `<b>${esc(btModelName(res, bt))}</b>. `}${t('bt-setup')}
    ${bt.inside == null ? '' : ` ${t('bt-cover')} ${bt.inside} ${t('bt-cover-of')} ${bt.total} ${t('bt-cover-exp')}`}${bt.inside != null && bt.total >= 12 && bt.inside / bt.total < 0.85 ? ` <b>${t('bt-narrow')}</b>` : ''}${bt.total < 12 ? ` ${t('bt-few')}` : ''}</p>`;
  stDestroyChart('bt');
  STC.bt = createBacktestChart('st-chart-bt', res.values, res.labels, bt, { actual: t('bt-actual'), pred: t('bt-pred'), simple: t('bt-' + bt.best) });
  const names = { pred: btModelName(res, bt), naive: t('bt-naive'), snaive: t('bt-snaive'), drift: t('bt-drift') };
  const min = Math.min(...Object.values(bt.metrics).map(m => m.rmse));
  document.getElementById('st-bt-metrics').innerHTML = `<table class="data-table"><thead><tr><th>${t('bt-method')}</th><th>RMSE</th><th>MAE</th><th>MAPE</th><th>MASE</th></tr></thead><tbody>
    ${Object.entries(bt.metrics).map(([k, m]) => `<tr${m.rmse === min ? ' style="font-weight:700"' : ''}><td>${esc(names[k])}${m.rmse === min ? ' ✓' : ''}</td><td>${f(m.rmse)}</td><td>${f(m.mae)}</td><td>${m.mape == null ? '—' : dec(m.mape.toFixed(1)) + '%'}</td><td>${f(m.mase)}</td></tr>`).join('')}</tbody></table>
    <p style="font-size:11px;color:var(--txt3);margin-top:6px">${t(bt.s > 1 ? 'bt-mase' : 'bt-mase1')}</p>`;
  document.getElementById('st-bt-points').innerHTML = `<table class="data-table"><thead><tr><th>${t('bt-test')}</th><th>${t('ts-period-lbl')}</th><th>${t('bt-actual')}</th><th>${t('bt-pred')}</th><th>${t('bt-err')}</th><th>IC 95%</th></tr></thead><tbody>
    ${bt.points.map(p => `<tr><td>${p.origin + 1}</td><td>${esc(res.labels[p.t] ?? p.t + 1)}</td><td>${f(p.actual)}</td><td>${f(p.pred)}</td><td>${f(p.actual - p.pred)}</td><td${p.lo != null && (p.actual < p.lo || p.actual > p.hi) ? ' style="color:var(--acc)"' : ''}>${p.lo == null ? '—' : `[${f(p.lo)}, ${f(p.hi)}]`}</td></tr>`).join('')}</tbody></table>`;
}

// ─── RENDER: DECOMPOSIÇÃO CLÁSSICA ───────────────────────────────────────────

function stRenderResults(res) {
  plainCard('serie', res, 'st-results');
  const { n, ym, stdev, cv, maxVal, minVal, maxIdx, minIdx, avgGrowth, b1,
    labels, values, projValues, projTrend, futureN } = res;

  document.getElementById('st-main-chart-title').textContent = window.t('ts-main');
  document.getElementById('st-metrics').innerHTML = `
    <div class="metric"><div class="metric-val metric-y">${dec(ym.toFixed(2))}</div><div class="metric-lab">${window.t('ts-mean-lbl')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--x)">${dec(stdev.toFixed(2))}</div><div class="metric-lab">${window.t('ts-stddev-lbl')}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--y)">${dec(cv.toFixed(1))}%</div><div class="metric-lab">CV (%)</div></div>
    <div class="metric"><div class="metric-val" style="color:${b1 >= 0 ? 'var(--y)' : 'var(--acc)'}">${b1 >= 0 ? '↑' : '↓'} ${dec(Math.abs(b1).toFixed(3))}</div><div class="metric-lab">${window.t('ts-trend-period')}</div></div>
    <div class="metric"><div class="metric-val" style="color:${avgGrowth >= 0 ? 'var(--y)' : 'var(--acc)'}">${avgGrowth >= 0 ? '+' : ''}${dec(avgGrowth.toFixed(1))}%</div><div class="metric-lab">${window.t('ts-avg-growth')}</div></div>
    <div class="metric"><div class="metric-val metric-y">${dec(maxVal.toFixed(2))}</div><div class="metric-lab">${window.t('ts-best-lbl')} ${esc(labels[maxIdx] || String(maxIdx + 1))}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--acc)">${dec(minVal.toFixed(2))}</div><div class="metric-lab">${window.t('ts-worst-lbl')} ${esc(labels[minIdx] || String(minIdx + 1))}</div></div>
    <div class="metric"><div class="metric-val" style="color:var(--txt2)">${n}</div><div class="metric-lab">n</div></div>
  `;

  const projLabels = Array.from({ length: futureN }, (_, i) => `+${i + 1}`);
  const allLabels = [...labels, ...projLabels];

  stDestroyChart('main');
  STC.main = createTimeSeriesMain('st-chart-main', res, allLabels);
  stDestroyChart('trend');
  STC.trend = createTrendChart('st-chart-trend', labels, res.trend);
  stDestroyChart('season');
  STC.season = createSeasonChart('st-chart-season', labels, res.seasonal);
  stDestroyChart('resid');
  STC.resid = createTSResidChart('st-chart-resid', labels, res.residual);
  stDestroyChart('vol');
  STC.vol = createVolatilityChart('st-chart-vol', labels, res.volatility);

  const projRows = projValues.map((v, i) => `<tr>
    <td>${projLabels[i]}</td>
    <td style="color:var(--y);font-weight:600">${dec(v.toFixed(4))}</td>
    <td style="color:var(--txt3)">${dec(projTrend[i].toFixed(4))}</td>
    <td style="color:${v >= ym ? 'var(--y)' : 'var(--acc)'}">${v >= ym ? '↑' : '↓'} ${ym === 0 ? '—' : dec(((v - ym) / Math.abs(ym) * 100).toFixed(1)) + '%'}</td>
  </tr>`).join('');
  document.getElementById('st-proj-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>${window.t('ts-period-lbl')}</th><th>${window.t('ts-projection-lbl')}</th><th>${window.t('ts-trend-only')}</th><th>${window.t('ts-vs-mean')}</th></tr></thead>
      <tbody>${projRows}</tbody>
    </table>`;
}

// ─── RENDER: ARIMA ────────────────────────────────────────────────────────────

function arimaAutoHTML(auto) {
  if (!auto) return '';
  const t = window.t;
  const rows = auto.table.map(m => `<tr${m.chosen ? ' style="font-weight:700"' : ''}><td>${esc(localStorage.getItem('slope-lang') === 'en' ? m.name.replace('tendência', 'trend') : m.name)}</td><td>${m.aicc == null ? '—' : dec(m.aicc.toFixed(2))}</td>
    <td>${m.chosen ? `✓ ${t('arima-auto-chosen')}` : ''}${m.unstable ? ` ${t('arima-auto-unstable')}` : ''}</td></tr>`).join('');
  return `<div style="grid-column:1/-1;text-align:left">
    <div style="font-size:12px;color:var(--txt2);margin:4px 0 6px"><b>${t('arima-auto-title')}:</b> ${auto.tried} ${t('arima-auto-by')}${auto.strength != null ? `; ${t('arima-auto-strength')} ${dec(auto.strength.toFixed(2))}` : ''}</div>
    ${auto.notes.map(n => `<div class="alert alert-err">${esc(n)}</div>`).join('')}
    <div style="overflow-x:auto"><table class="data-table"><thead><tr><th>${t('ts-model-lbl')}</th><th>AICc</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;
}

function arimaRenderResults(res) {
  plainCard('serie', res, 'st-results');
  const { phi, theta, sigma, aic, bic, cv,
    labels, forecastY, ciLower, ciUpper, futureN, resid,
    acfResid, pacfResid, ljungBoxQ, ljungBoxP, lbLags, mu } = res;

  document.getElementById('st-main-chart-title').textContent =
    `📈 ${arimaName(res)} — ${L('Série, Valores Ajustados e Previsão com IC 95%', 'Series, Fitted Values and Forecast with 95% CI')}`;

  const badge = (v, lbl, col = 'var(--y)') =>
    `<div class="metric"><div class="metric-val" style="color:${col}">${v}</div><div class="metric-lab">${lbl}</div></div>`;
  const phiStr = phi.map((v, i) => `φ${i + 1}=${dec(v.toFixed(3))}`).join(', ') || '—';
  const thetaStr = theta.map((v, i) => `θ${i + 1}=${dec(v.toFixed(3))}`).join(', ') || '—';
  const seasStr = [...(res.Phi || []).map((v, i) => `Φ${i + 1}=${dec(v.toFixed(3))}`), ...(res.Theta || []).map((v, i) => `Θ${i + 1}=${dec(v.toFixed(3))}`)].join(', ');
  const autocorr = ljungBoxP != null && ljungBoxP < 0.05;
  const qTest = ljungBoxP == null ? '—' : `${autocorr ? window.t('ts-autocorr') : window.t('ts-resid-ok')} (p = ${ljungBoxP < 0.0001 ? dec('<0.0001') : dec(ljungBoxP.toFixed(4))})`;

  document.getElementById('st-metrics').innerHTML = `
    <div class="metric" style="grid-column:1/-1"><div class="metric-val" style="color:var(--y);font-size:18px">${esc(arimaName(res))}</div><div class="metric-lab">${window.t('ts-model-lbl')}</div></div>
    ${badge(dec(sigma.toFixed(4)), window.t('ts-se-lbl'))}
    ${badge(dec(aic.toFixed(2)), 'AIC')}
    ${res.aicc != null ? badge(dec(res.aicc.toFixed(2)), 'AICc') : ''}
    ${badge(dec(bic.toFixed(2)), 'BIC')}
    ${badge(dec(cv.toFixed(1)) + '%', L('CV (série)', 'CV (series)'), cv >= 30 ? 'var(--acc)' : cv >= 15 ? 'var(--y)' : 'var(--y)')}
    ${badge(dec(ljungBoxQ.toFixed(2)), `Q(${lbLags}) Ljung-Box`, autocorr ? 'var(--acc)' : 'var(--y)')}
    <div class="metric" style="grid-column:1/-1">
      <span style="font-size:11px;color:var(--txt3)">AR: ${esc(phiStr)} &nbsp;|&nbsp; MA: ${esc(thetaStr)}${seasStr ? ` &nbsp;|&nbsp; ${esc(seasStr)}` : ''}${mu != null ? ` &nbsp;|&nbsp; ${res.drift ? `${window.t('lbl-arima-trend')}=${dec((mu / (res.D ? res.s : 1)).toFixed(4))}` : `μ=${dec(mu.toFixed(3))}`}` : ''} &nbsp;|&nbsp; ${qTest}</span>
    </div>
    ${res.edge >= 0.99 ? `<div class="alert alert-err" style="grid-column:1/-1">${window.t('arima-edge-warn')}</div>` : ''}
    ${arimaAutoHTML(res.auto)}
  `;

  const projLabels = Array.from({ length: futureN }, (_, i) => `+${i + 1}`);
  stDestroyChart('main');
  STC.main = createARIMAMainChart('st-chart-main', res, [...labels, ...projLabels]);

  const confBand = resid.length > 0 ? 1.96 / Math.sqrt(resid.length) : 0.3;
  stDestroyChart('arima-acf');
  STC['arima-acf'] = createACFChart('st-chart-arima-acf', acfResid, confBand);
  stDestroyChart('arima-pacf');
  STC['arima-pacf'] = createACFChart('st-chart-arima-pacf', pacfResid, confBand);

  const projRows = forecastY.map((v, i) => `<tr>
    <td>${projLabels[i]}</td>
    <td style="color:var(--y);font-weight:600">${dec(v.toFixed(4))}</td>
    <td style="color:var(--txt3)">${dec(ciLower[i].toFixed(4))}</td>
    <td style="color:var(--txt3)">${dec(ciUpper[i].toFixed(4))}</td>
    <td style="color:var(--y)">${dec((ciUpper[i] - ciLower[i]).toFixed(4))}</td>
  </tr>`).join('');
  document.getElementById('st-proj-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr>${[L('Período', 'Period'), L('Previsão', 'Forecast'), L('IC 95% Inf', '95% CI Low'), L('IC 95% Sup', '95% CI High'), L('Amplitude IC', 'CI width')].map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${projRows}</tbody>
    </table>`;
}

// ─── RENDER: GARCH ────────────────────────────────────────────────────────────

// GARCH pressupõe retornos (sem tendência) e muitas observações.
function garchWarning(values) {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en', n = values.length;
  const m = values.reduce((a, b) => a + b, 0) / n;
  let c0 = 0, c1 = 0;
  values.forEach((v, i) => { c0 += (v - m) ** 2; if (i) c1 += (v - m) * (values[i - 1] - m); });
  const msgs = [];
  if (n < 100) msgs.push(isEn ? `Only ${n} observations: α and β are unreliable. Use 250 or more.` : `Só ${n} observações: α e β pouco confiáveis. Use 250 ou mais.`);
  if (c1 / c0 > 0.6) msgs.push(isEn ? 'The series looks like a level or price. Use returns.' : 'A série parece nível ou preço. Use retornos.');
  return msgs.length ? `<div class="alert alert-err" style="grid-column:1/-1">${msgs.join(' ')}</div>` : '';
}

function garchRenderResults(res) {
  plainCard('serie', res, 'st-results');
  const { omega, alpha, beta, persistence, halfLife, h, sigma,
    labels, values, futureN, ciLower, ciUpper, n, mu,
    aic, bic, acfZ2, sigmaForecast, uncondVar } = res;

  document.getElementById('st-main-chart-title').textContent =
    `📈 GARCH(1,1) — ${L('Série com Bandas de Volatilidade Condicional e Previsão', 'Series with Conditional Volatility Bands and Forecast')}`;

  const fmt = (v, dp = 4) => (!Number.isFinite(v) ? '∞' : v !== 0 && Math.abs(v) < 10 ** (1 - dp) ? dec(v.toExponential(3)) : dec(v.toFixed(dp)));
  const badge = (v, lbl, col = 'var(--y)') =>
    `<div class="metric"><div class="metric-val" style="color:${col}">${v}</div><div class="metric-lab">${lbl}</div></div>`;
  const persColor = persistence > 0.95 ? 'var(--acc)' : persistence > 0.85 ? 'var(--y)' : 'var(--y)';

  document.getElementById('st-metrics').innerHTML = `
    ${badge('GARCH(1,1)', L('Modelo', 'Model'))}
    ${badge(fmt(omega, 6), L('ω (constante)', 'ω (constant)'))}
    ${badge(fmt(alpha), L('α (efeito ARCH)', 'α (ARCH effect)'), alpha > 0.3 ? 'var(--acc)' : 'var(--y)')}
    ${badge(fmt(beta), L('β (efeito GARCH)', 'β (GARCH effect)'), beta > 0.9 ? 'var(--y)' : 'var(--y)')}
    ${badge(fmt(persistence), L('α+β (persistência)', 'α+β (persistence)'), persColor)}
    ${badge(fmt(halfLife, 1) + ' per.', L('Meia-vida do choque', 'Shock half-life'))}
    ${badge(fmt(Math.sqrt(uncondVar)), L('σ incondicional', 'Unconditional σ'))}
    ${badge(dec(aic.toFixed(2)), 'AIC')}
    ${garchWarning(values)}
  `;

  const projLabels = Array.from({ length: futureN }, (_, i) => `+${i + 1}`);
  stDestroyChart('main');
  STC.main = createGARCHMainChart('st-chart-main', res, [...labels, ...projLabels]);

  stDestroyChart('garch-var');
  STC['garch-var'] = createGARCHVarChart('st-chart-garch-var', labels, h);

  const confBand = n > 0 ? 1.96 / Math.sqrt(n) : 0.3;
  stDestroyChart('garch-acf');
  STC['garch-acf'] = createACFChart('st-chart-garch-acf', acfZ2, confBand);

  const projRows = sigmaForecast.map((s, i) => `<tr>
    <td>${projLabels[i]}</td>
    <td style="color:var(--y);font-weight:600">${dec(mu.toFixed(4))}</td>
    <td style="color:var(--txt3)">${dec(ciLower[i].toFixed(4))}</td>
    <td style="color:var(--txt3)">${dec(ciUpper[i].toFixed(4))}</td>
    <td style="color:var(--y)">${dec(s.toFixed(4))}</td>
  </tr>`).join('');
  document.getElementById('st-proj-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr>${[L('Período', 'Period'), L('Nível esperado', 'Expected level'), L('IC 95% Inf', '95% CI Low'), L('IC 95% Sup', '95% CI High'), L('σ_t previsto', 'Forecast σ_t')].map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${projRows}</tbody>
    </table>`;
}

// ─── RENDER: VAR ─────────────────────────────────────────────────────────────

function varRenderResults(res) {
  plainCard('serie', res, 'st-results');
  const { k, p, T, nObs, labelsList, futureN, matrix, forecast, Phi,
    aic, bic, granger, ymArr, sdArr, varNames: vn } = res;

  document.getElementById('st-main-chart-title').textContent =
    `📈 VAR(${p}) — ${L('Séries Multivariadas + Previsão', 'Multivariate Series + Forecast')}`;

  const fmt = (v, dp = 4) => (Number.isFinite(v) ? dec(v.toFixed(dp)) : '—');
  const badge = (v, lbl, col = 'var(--y)') =>
    `<div class="metric"><div class="metric-val" style="color:${col}">${v}</div><div class="metric-lab">${lbl}</div></div>`;

  document.getElementById('st-metrics').innerHTML =
    `${badge(`VAR(${p})`, L('Modelo', 'Model'))}
     ${badge(k, L('Variáveis', 'Variables'))}
     ${badge(T, L('Observações', 'Observations'))}
     ${badge(nObs, L('Obs. efetivas', 'Effective obs.'))}
     ${badge(fmt(aic, 2), 'AIC')}
     ${badge(fmt(bic, 2), 'BIC')}` +
    vn.map((n, j) => badge(fmt(ymArr[j], 2), `${L('Média', 'Mean')} — ${esc(n)}`)).join('') +
    vn.map((n, j) => badge(fmt(sdArr[j], 2), `${L('DP', 'SD')} — ${esc(n)}`)).join('');

  stDestroyChart('main');
  STC.main = createVARMainChart('st-chart-main', matrix, labelsList, forecast, futureN, vn);

  // IRF grid: k×k charts — destroy old, build new canvases
  const irfContainer = document.getElementById('st-var-irf-grid');
  Object.keys(STC).filter(id => id.startsWith('var-irf-')).forEach(id => {
    stDestroyChart(id); delete STC[id];
  });
  irfContainer.innerHTML = '';
  const H = Phi.length - 1;
  for (let imp = 0; imp < k; imp++) {
    for (let resp = 0; resp < k; resp++) {
      const id = `var-irf-${imp}-${resp}`;
      const irf = Array.from({ length: H + 1 }, (_, h) => Phi[h][resp][imp]);
      const card = document.createElement('div');
      card.className = 'diag-card';
      card.innerHTML = `<div class="diag-title" style="font-size:10px">${L('Impulso', 'Impulse')}: <b>${esc(vn[imp])}</b> → ${L('Resposta', 'Response')}: <b>${esc(vn[resp])}</b></div>
        <div class="diag-chart-wrap"><canvas id="${id}"></canvas></div>`;
      irfContainer.appendChild(card);
      STC[id] = createIRFChart(id, irf);
    }
  }

  // Granger causality table
  const gRows = granger.map(g => `<tr>
    <td><b>${esc(vn[g.from])}</b></td>
    <td>${esc(vn[g.to])}</td>
    <td style="font-family:monospace">${!Number.isFinite(g.fStat) ? '—' : dec(g.fStat.toFixed(3))}</td>
    <td style="font-family:monospace">${!Number.isFinite(g.pval) ? '—' : dec(g.pval.toFixed(4))}</td>
    <td style="color:var(--y);font-weight:700">${g.sig || '—'}</td>
  </tr>`).join('');
  document.getElementById('st-var-granger-tbl').innerHTML = `
    <table class="data-table">
      <thead><tr><th>${L('Causa', 'Cause')} (j)</th><th>${L('Efeito', 'Effect')} (i)</th><th>F-stat</th><th>${L('p-valor', 'p-value')}*</th><th>Sig.</th></tr></thead>
      <tbody>${gRows}</tbody>
    </table>
    <p style="font-size:10px;color:var(--txt3);margin-top:6px">* ${L('teste F com', 'F test with')} (p, ${nObs - k * p - 1}) ${L('graus de liberdade', 'degrees of freedom')}. ${dec('Sig: *** p&lt;0.01; ** p&lt;0.05; * p&lt;0.10')}</p>`;

  // Projection table
  const projHeaders = [L('Período', 'Period'), ...vn.map(n => n + L(' (prev.)', ' (fcst)'))].map(h => `<th>${esc(h)}</th>`).join('');
  const projRows = Array.from({ length: futureN }, (_, i) => {
    const cells = forecast[i].map(v => `<td style="color:var(--y);font-weight:600">${fmt(v, 3)}</td>`).join('');
    return `<tr><td>+${i + 1}</td>${cells}</tr>`;
  }).join('');
  document.getElementById('st-proj-tbl').innerHTML = `
    <table class="data-table"><thead><tr>${projHeaders}</tr></thead><tbody>${projRows}</tbody></table>`;
}

// ─── AI ──────────────────────────────────────────────────────────────────────

async function stGenerateAI(res) {
  const box = document.getElementById('st-ai-box');
  box.innerHTML = aiLoadingHTML();

  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  let prompt, fallback;
  if (res.model === 'arima') {
    const phiStr = res.phi.map((v, i) => `φ${i + 1}=${dec(v.toFixed(3))}`).join(', ') || (isEn ? 'none' : 'nenhum');
    const thetaStr = res.theta.map((v, i) => `θ${i + 1}=${dec(v.toFixed(3))}`).join(', ') || (isEn ? 'none' : 'nenhum');
    const statsArima = `Series: ${esc(res.labelY)} | Period: ${esc(res.labelX)}\nFitted model: ${arimaName(res)} | n = ${res.n}\nAR params: ${esc(phiStr)}\nMA params: ${esc(thetaStr)}\nσ = ${res.sigma.toFixed(4)} | AIC = ${res.aic.toFixed(2)} | BIC = ${res.bic.toFixed(2)}\nLjung-Box Q(${res.lbLags}) = ${res.ljungBoxQ.toFixed(2)} (critical ~18.3 at α=5%)\nForecast next ${res.futureN} periods: ${res.forecastY.map(v => v.toFixed(2)).join(', ')}\n95% CI 1st period: [${res.ciLower[0].toFixed(2)}, ${res.ciUpper[0].toFixed(2)}]`;
    prompt = isEn
      ? `You are a time series econometrics expert. Analyze in English (3-4 short paragraphs):\n\n${statsArima}\n\nInclude: 1) fit quality and residual diagnostics 2) interpretation of AR and MA parameters 3) forecast assessment and uncertainty 4) when to use ARIMA vs other models.`
      : `Você é especialista em econometria e séries temporais. Analise em português (3-4 parágrafos curtos):\n\nSérie: ${esc(res.labelY)} | Período: ${esc(res.labelX)}\nModelo ajustado: ${arimaName(res)} | n = ${res.n}\nParâmetros AR: ${esc(phiStr)}\nParâmetros MA: ${esc(thetaStr)}\nσ = ${res.sigma.toFixed(4)} | AIC = ${res.aic.toFixed(2)} | BIC = ${res.bic.toFixed(2)}\nLjung-Box Q(${res.lbLags}) = ${res.ljungBoxQ.toFixed(2)} (crítico ~18.3 para α=5%)\nPrevisão próx. ${res.futureN} períodos: ${res.forecastY.map(v => v.toFixed(2)).join(', ')}\nIC 95% 1° período: [${res.ciLower[0].toFixed(2)}, ${res.ciUpper[0].toFixed(2)}]\n\nInclua: 1) qualidade do ajuste e diagnóstico dos resíduos 2) interpretação dos parâmetros AR e MA 3) avaliação das previsões e incerteza 4) quando usar ARIMA vs outros modelos.`;
    fallback = `${arimaName(res)}: σ=${dec(res.sigma.toFixed(3))}, AIC=${dec(res.aic.toFixed(1))}, Q(${res.lbLags})=${dec(res.ljungBoxQ.toFixed(2))}.`;
  } else if (res.model === 'garch') {
    const hl = Number.isFinite(res.halfLife) ? dec(res.halfLife.toFixed(1)) : '> 100';
    const statsGarch = `Series: ${esc(res.labelY)} | Period: ${esc(res.labelX)}\nFitted model: GARCH(1,1) | n = ${res.n}\nω = ${res.omega.toFixed(6)}, α = ${res.alpha.toFixed(4)}, β = ${res.beta.toFixed(4)}\nPersistence (α+β) = ${res.persistence.toFixed(4)} | Half-life = ${hl} periods\nUnconditional σ (long-run) = ${Math.sqrt(res.uncondVar).toFixed(4)}\nAIC = ${res.aic.toFixed(2)} | BIC = ${res.bic.toFixed(2)}\nForecast volatility (next 3 per.): ${res.sigmaForecast.slice(0, 3).map(v => v.toFixed(4)).join(', ')}`;
    prompt = isEn
      ? `You are a quantitative finance and volatility modeling expert. Analyze in English (3-4 short paragraphs):\n\n${statsGarch}\n\nInclude: 1) volatility clustering and what persistence implies 2) interpretation of α (shock impact) and β (variance memory) 3) outlook for future volatility 4) when to use GARCH vs ARIMA.`
      : `Você é especialista em finanças quantitativas e modelos de volatilidade. Analise em português (3-4 parágrafos curtos):\n\nSérie: ${esc(res.labelY)} | Período: ${esc(res.labelX)}\nModelo ajustado: GARCH(1,1) | n = ${res.n}\nω = ${res.omega.toFixed(6)}, α = ${res.alpha.toFixed(4)}, β = ${res.beta.toFixed(4)}\nPersistência (α+β) = ${res.persistence.toFixed(4)} | Meia-vida = ${hl} períodos\nσ incondicional (longo prazo) = ${Math.sqrt(res.uncondVar).toFixed(4)}\nAIC = ${res.aic.toFixed(2)} | BIC = ${res.bic.toFixed(2)}\nVolatilidade prevista (próx. 3 per.): ${res.sigmaForecast.slice(0, 3).map(v => v.toFixed(4)).join(', ')}\n\nInclua: 1) clustering de volatilidade e o que a persistência implica 2) interpretação de α (impacto de choques) e β (memória da variância) 3) perspectiva de volatilidade futura 4) quando usar GARCH vs ARIMA.`;
    fallback = `GARCH(1,1): α=${dec(res.alpha.toFixed(3))}, β=${dec(res.beta.toFixed(3))}, ${isEn ? 'persistence' : 'persistência'}=${dec(res.persistence.toFixed(3))}, ${isEn ? 'half-life' : 'meia-vida'}=${hl} ${isEn ? 'periods' : 'períodos'}.`;
  } else if (res.model === 'var') {
    const grangerSig = res.granger.filter(g => g.sig).map(g =>
      `${res.varNames[g.from]} → ${res.varNames[g.to]} (F=${dec(g.fStat.toFixed(2))}, ${g.sig})`
    ).join('; ') || (isEn ? 'no significant relationship' : 'nenhuma relação significativa');
    const statsVar = `Model: VAR(${res.p}) with ${res.k} variables | T = ${res.T} | Effective obs. = ${res.nObs}\nVariables: ${res.varNames.join(', ')}\nMeans: ${res.ymArr.map((v, i) => `${res.varNames[i]}=${v.toFixed(2)}`).join(', ')}\nAIC = ${res.aic.toFixed(3)} | BIC = ${res.bic.toFixed(3)}\nSignificant Granger causality: ${esc(grangerSig)}\nForecast next ${res.futureN} periods (last): ${res.forecast[res.futureN - 1].map((v, i) => `${res.varNames[i]}=${v.toFixed(2)}`).join(', ')}`;
    prompt = isEn
      ? `You are an econometrics and VAR model expert. Analyze in English (3-4 short paragraphs):\n\n${statsVar}\n\nInclude: 1) dynamics of variable relationships and Granger causality 2) expected IRF and shock persistence 3) fit quality and VAR limitations 4) when to use VAR vs univariate models.`
      : `Você é especialista em econometria e modelos VAR. Analise em português (3-4 parágrafos curtos):\n\nModelo: VAR(${res.p}) com ${res.k} variáveis | T = ${res.T} | Obs. efetivas = ${res.nObs}\nVariáveis: ${res.varNames.join(', ')}\nMédias: ${res.ymArr.map((v, i) => `${res.varNames[i]}=${v.toFixed(2)}`).join(', ')}\nAIC = ${res.aic.toFixed(3)} | BIC = ${res.bic.toFixed(3)}\nCausalidade de Granger significativa: ${esc(grangerSig)}\nPrevisão próx. ${res.futureN} períodos (última): ${res.forecast[res.futureN - 1].map((v, i) => `${res.varNames[i]}=${v.toFixed(2)}`).join(', ')}\n\nInclua: 1) dinâmica das relações entre variáveis e Granger-causalidade 2) IRF esperado e persistência dos choques 3) qualidade do ajuste e limitações do VAR 4) quando usar VAR vs modelos univariados.`;
    fallback = `VAR(${res.p}), ${res.k} ${isEn ? 'variables' : 'variáveis'}. AIC=${dec(res.aic.toFixed(2))}, BIC=${dec(res.bic.toFixed(2))}. ${isEn ? 'Causality' : 'Causalidade'}: ${esc(grangerSig)}.`;
  } else {
    const statsClassic = `Series: ${esc(res.labelY)} | Period: ${esc(res.labelX)}\nn = ${res.n} periods\nTrend: b₀=${res.b0.toFixed(4)}, b₁=${res.b1.toFixed(4)} per period\nMean=${res.ym.toFixed(4)}, SD=${res.stdev.toFixed(4)}, CV=${res.cv.toFixed(1)}%\nAvg growth=${res.avgGrowth.toFixed(2)}% per period\nBest: ${esc(res.labels[res.maxIdx] || String(res.maxIdx + 1))} (${res.maxVal.toFixed(2)})\nWorst: ${esc(res.labels[res.minIdx] || String(res.minIdx + 1))} (${res.minVal.toFixed(2)})\nProjection next ${res.futureN} periods: ${res.projValues.map(v => v.toFixed(2)).join(', ')}`;
    prompt = isEn
      ? `You are a time series expert. Analyze in English (3-4 short paragraphs):\n\n${statsClassic}\n\nInclude: 1) trend direction and strength 2) seasonal pattern 3) future outlook 4) model limitations.`
      : `Você é especialista em séries temporais. Analise em português (3-4 parágrafos curtos):\n\nSérie: ${esc(res.labelY)} | Período: ${esc(res.labelX)}\nn = ${res.n} períodos\nTendência: b₀=${res.b0.toFixed(4)}, b₁=${res.b1.toFixed(4)} por período\nMédia=${res.ym.toFixed(4)}, DP=${res.stdev.toFixed(4)}, CV=${res.cv.toFixed(1)}%\nCrescimento médio=${res.avgGrowth.toFixed(2)}% por período\nMelhor: ${esc(res.labels[res.maxIdx] || String(res.maxIdx + 1))} (${res.maxVal.toFixed(2)})\nPior: ${esc(res.labels[res.minIdx] || String(res.minIdx + 1))} (${res.minVal.toFixed(2)})\nProjeção próximos ${res.futureN} períodos: ${res.projValues.map(v => v.toFixed(2)).join(', ')}\n\nInclua: 1) direção e força da tendência 2) padrão sazonal 3) perspectivas futuras 4) limitações do modelo.`;
    fallback = `${isEn ? 'Trend' : 'Tendência'}: ${res.b1 >= 0 ? (isEn ? 'upward' : 'crescente') : (isEn ? 'downward' : 'decrescente')} (${dec(res.b1.toFixed(3))}/${isEn ? 'period' : 'período'}). ${isEn ? 'Avg growth' : 'Cresc. médio'}: ${dec(res.avgGrowth.toFixed(1))}%. ${isEn ? 'Next projection' : 'Próx. projeção'}: ${dec(res.projValues[0]?.toFixed(2)) ?? '—'}.`;
  }

  try {
    const text = await callAI(prompt);
    if (stLastResult !== res) return;
    box.innerHTML = aiResultHTML(text);
  } catch (e) {
    if (stLastResult !== res) return;
    box.innerHTML = aiFallbackHTML(fallback);
  }
}

// ─── SAVE / LOAD ──────────────────────────────────────────────────────────────

export async function stSaveAnalysis() {
  if (!stLastResult) { showToast(window.t('toast-run-first'), 'err'); return; }
  if (await askLogin(stSaveAnalysis)) return;
  document.getElementById('st-cloud-saving').style.display = 'flex';
  try {
    const res = stLastResult;
    let base;
    if (res.model === 'var') {
      base = {
        modelo: res.model, labelX: res.labelX, labelY: res.labelY, futureN: res.futureN,
        n: res.T, k: res.k, p: res.p, varNames: res.varNames,
        aic: res.aic, bic: res.bic,
        ymArr: res.ymArr, sdArr: res.sdArr,
        matrix: res.matrix, labelsList: res.labelsList, forecast: res.forecast,
      };
    } else {
      base = {
        modelo: res.model, labelX: res.labelX, labelY: res.labelY,
        n: res.n, ym: res.ym, stdev: res.stdev, cv: res.cv,
        labels: res.labels, values: res.values, futureN: res.futureN,
      };
      if (res.model === 'classic') {
        Object.assign(base, { b0: res.b0, b1: res.b1, avgGrowth: res.avgGrowth,
          maxVal: res.maxVal, minVal: res.minVal, maxIdx: res.maxIdx, minIdx: res.minIdx,
          windowSize: res.windowSize, projValues: res.projValues });
      } else if (res.model === 'arima') {
        Object.assign(base, { p: res.p, d: res.d, q: res.q, P: res.P, D: res.D, Q: res.Q, s: res.s, drift: res.drift, log: res.log,
          phi: res.phi, theta: res.theta, Phi: res.Phi, Theta: res.Theta, sigma: res.sigma,
          aic: res.aic, bic: res.bic,
          forecastY: res.forecastY, ciLower: res.ciLower, ciUpper: res.ciUpper });
      } else if (res.model === 'garch') {
        Object.assign(base, { omega: res.omega, alpha: res.alpha, beta: res.beta,
          persistence: res.persistence, halfLife: res.halfLife,
          aic: res.aic, bic: res.bic,
          ciLower: res.ciLower, ciUpper: res.ciUpper });
      }
    }
    if (res.backtest) base.backtest = res.backtest;
    await saveAnalysisRequest({
      nome: document.getElementById('st-analysis-name').value || 'Série Temporal',
      tipo: 'serie',
      dados: base,
    });
    showToast(window.t('toast-saved-ts'), 'ok');
    await loadHistory();
    await updateProfileStats();
  } catch (err) {
    showToast(window.t('toast-save-err') + (err.message || err), 'err');
  } finally {
    document.getElementById('st-cloud-saving').style.display = 'none';
  }
}

export async function loadSerieAnalysis(a) {
  const d = a.dados || {};
  switchTab('serie', document.querySelector('.tab-btn[onclick*="serie"]'));
  await new Promise(r => setTimeout(r, 100));
  document.getElementById('st-analysis-name').value = a.nome || '';
  document.getElementById('st-label-y').value = d.labelY || 'Valor';
  document.getElementById('st-label-x').value = d.labelX || 'Período';
  if (d.futureN) document.getElementById('st-future').value = d.futureN;

  // Resultado anterior sai da tela; o modelo salvo é recalculado a partir dos dados
  document.getElementById('st-results').style.display = 'none';
  document.getElementById('st-btn-save').style.display = 'none';
  stLastResult = null;

  if (d.modelo === 'var') {
    stSetModel('var');
    await new Promise(r => setTimeout(r, 50));
    if (d.k && d.k >= 2) {
      varK = d.k;
      if (d.varNames?.length) {
        d.varNames.forEach((n, i) => { varNames[i] = n; });
      }
    }
    if (d.p !== undefined) document.getElementById('st-var-p').value = d.p;
    if (d.labelsList?.length && d.matrix?.length) {
      const gtc = varGTC();
      const rowsEl = document.getElementById('var-data-rows');
      rowsEl.innerHTML = '';
      d.labelsList.forEach((lbl, i) => {
        varAddRowInternal(gtc, i + 1, lbl, d.matrix[i]);
      });
      for (let i = d.labelsList.length; i < 12; i++) varAddRowInternal(gtc, i + 1);
    }
    varRebuildTable();
    varUpdateVarCountDisplay();
    varSyncKDisplay();
  } else if (d.modelo === 'arima') {
    stSetModel('arima');
    document.getElementById('st-arima-auto').checked = false;
    document.getElementById('st-arima-s').value = String(d.s || 1);
    arimaSetFields(d);
    stArimaSync();
    if (d.labels?.length) {
      document.getElementById('st-data-rows').innerHTML = '';
      d.labels.forEach((lbl, i) => {
        stAddRow();
        const rows = document.getElementById('st-data-rows').children;
        const last = rows[rows.length - 1];
        last.querySelectorAll('input')[0].value = lbl;
        last.querySelectorAll('input')[1].value = d.values[i];
      });
      for (let i = d.labels.length; i < 12; i++) stAddRow();
      stUpdateCount();
    }
  } else if (d.modelo === 'garch') {
    stSetModel('garch');
    if (d.labels?.length) {
      document.getElementById('st-data-rows').innerHTML = '';
      d.labels.forEach((lbl, i) => {
        stAddRow();
        const rows = document.getElementById('st-data-rows').children;
        const last = rows[rows.length - 1];
        last.querySelectorAll('input')[0].value = lbl;
        last.querySelectorAll('input')[1].value = d.values[i];
      });
      for (let i = d.labels.length; i < 12; i++) stAddRow();
      stUpdateCount();
    }
  } else {
    stSetModel('classic');
    if (d.windowSize) document.getElementById('st-window').value = d.windowSize;
    if (d.labels?.length) {
      document.getElementById('st-data-rows').innerHTML = '';
      d.labels.forEach((lbl, i) => {
        stAddRow();
        const rows = document.getElementById('st-data-rows').children;
        const last = rows[rows.length - 1];
        last.querySelectorAll('input')[0].value = lbl;
        last.querySelectorAll('input')[1].value = d.values[i];
      });
      for (let i = d.labels.length; i < 12; i++) stAddRow();
      stUpdateCount();
    }
  }

  if (d.values?.length || d.matrix?.length) await runSerie();
  // Teste de previsão salvo volta como foi feito, sem recalcular
  if (d.backtest?.points?.length && stLastResult?.values) { stLastResult.backtest = d.backtest; btRender(stLastResult); }
  showToast(window.t('toast-loaded-ts'), 'info');
}

// ─── EXPORT ───────────────────────────────────────────────────────────────────

export function stExportExcel() {
  if (!stLastResult) return;
  const res = stLastResult;
  const name = document.getElementById('st-analysis-name').value || 'Serie Temporal';
  const wb = XLSX.utils.book_new();

  // ── RAW DATA sheet (model-aware) ──
  let rawHeaders, rawRows;
  if (res.model === 'arima') {
    rawHeaders = [cell('ID', S.hDark), cell('Período', S.hBlue), cell('Real', S.hGreen),
      cell('Ajustado', S.hTeal), cell('Resíduo', S.hOrange), cell('Modelo', S.hGray)];
    rawRows = res.values.map((v, i) => {
      const fit = res.fittedOrig[i] ?? NaN; // primeiras linhas não têm ajuste
      const z = zebra(i);
      return [cell(i + 1, z ? S.even : S.odd), cell(res.labels[i], z ? S.evenL : S.oddL),
        cell(v, z ? S.num4 : S.num4Odd), cell(isNaN(fit) ? '' : fit, z ? S.num4 : S.num4Odd),
        cell(isNaN(fit) ? '' : v - fit, z ? S.num4 : S.num4Odd), cell(arimaName(res), z ? S.evenL : S.oddL)];
    });
  } else if (res.model === 'garch') {
    rawHeaders = [cell('ID', S.hDark), cell('Período', S.hBlue), cell('Real', S.hGreen),
      cell('σ_t', S.hTeal), cell('ε²_t', S.hOrange), cell('z_t', S.hGray)];
    rawRows = res.values.map((v, i) => {
      const z = zebra(i);
      return [cell(i + 1, z ? S.even : S.odd), cell(res.labels[i], z ? S.evenL : S.oddL),
        cell(v, z ? S.num4 : S.num4Odd), cell(res.sigma[i], z ? S.num4 : S.num4Odd),
        cell(res.eps2[i], z ? S.num4 : S.num4Odd), cell(res.zStd[i], z ? S.num4 : S.num4Odd)];
    });
  } else if (res.model === 'var') {
    const vn = res.varNames;
    rawHeaders = [cell('ID', S.hDark), cell('Período', S.hBlue),
      ...vn.map(n => cell(n, S.hGreen)),
      ...vn.map(n => cell(n + ' Prev.', S.hTeal))];
    rawRows = res.labelsList.map((lbl, i) => {
      const z = zebra(i);
      return [cell(i + 1, z ? S.even : S.odd), cell(lbl, z ? S.evenL : S.oddL),
        ...res.matrix[i].map(v => cell(v, z ? S.num4 : S.num4Odd)),
        ...vn.map(() => cell('', z ? S.even : S.odd))];
    });
    res.forecast.forEach((row, i) => {
      const z = zebra(res.labelsList.length + i);
      rawRows.push([cell('', z ? S.even : S.odd), cell(`+${i + 1}`, z ? S.evenL : S.oddL),
        ...vn.map(() => cell('', z ? S.even : S.odd)),
        ...row.map(v => cell(v, z ? S.num4 : S.num4Odd))]);
    });
  } else {
    const sdRes = Math.sqrt(res.residual.reduce((t, r) => t + r * r, 0) / res.residual.length); // destaque: 2 desvios do próprio resíduo
    rawHeaders = [cell('ID', S.hDark), cell('Período', S.hBlue), cell('Real', S.hGreen),
      cell('Tendência', S.hTeal), cell('Sazonalidade', S.hOrange), cell('Resíduo', S.hGray)];
    rawRows = res.values.map((v, i) => {
      const z = zebra(i);
      return [cell(i + 1, z ? S.even : S.odd), cell(res.labels[i], z ? S.evenL : S.oddL),
        cell(v, z ? S.num4 : S.num4Odd), cell(res.trend[i], z ? S.num4 : S.num4Odd),
        cell(res.seasonal[i], z ? S.num4 : S.num4Odd),
        cell(res.residual[i], Math.abs(res.residual[i]) > 2 * sdRes ? S.warn : (z ? S.num4 : S.num4Odd))];
    });
  }
  const rawColCount = rawHeaders.length - 1;
  const rawColWidths = res.model === 'var'
    ? [6, 16, ...Array(rawHeaders.length - 2).fill(12)]
    : [6, 16, 12, 12, 14, 12];
  const rawWS = buildWS([
    [cell(`📊 RAW DATA — ${name} [${res.model.toUpperCase()}]`, S.title)],
    rawHeaders,
    ...rawRows,
  ], rawColWidths);
  mergeRange(rawWS, 0, 0, 0, rawColCount);
  if (res.model !== 'var') autoFilter(rawWS, 5, res.values.length + 1);
  XLSX.utils.book_append_sheet(wb, rawWS, 'RAW_DATA');

  // ── FORECAST sheet ──
  const projLabels = Array.from({ length: res.futureN }, (_, i) => `+${i + 1}`);
  let fcWS;
  if (res.model === 'var') {
    const vn = res.varNames;
    const fcH = [cell('Período', S.hBlue), ...vn.map(n => cell(n, S.hGreen))];
    const fcR = res.forecast.map((row, i) => {
      const z = zebra(i);
      return [cell(projLabels[i], z ? S.even : S.odd), ...row.map(v => cell(v, z ? S.num4 : S.num4Odd))];
    });
    const colW = [16, ...vn.map(() => 14)];
    fcWS = buildWS([[cell(`🔮 FORECAST — ${name}`, S.title)], fcH, ...fcR], colW);
    mergeRange(fcWS, 0, 0, 0, vn.length);
  } else {
    const isForecast = res.model !== 'classic';
    const fcValues = res.model === 'classic' ? res.projValues : res.model === 'arima' ? res.forecastY : Array.from({ length: res.futureN }, () => res.mu);
    const ciL = res.ciLower;
    const ciU = res.ciUpper;
    const fcHeaders = isForecast
      ? [cell('Período', S.hBlue), cell('Previsão', S.hGreen), cell('IC 95% Inf', S.hTeal), cell('IC 95% Sup', S.hOrange), cell('Amplitude IC', S.hGray)]
      : [cell('Período', S.hBlue), cell('Projeção', S.hGreen), cell('Só tendência', S.hTeal), cell('vs Média %', S.hOrange)];
    const fcRows = fcValues.map((v, i) => {
      const z = zebra(i);
      if (isForecast) {
        return [cell(projLabels[i], z ? S.even : S.odd), cell(v, z ? S.num4 : S.num4Odd),
          cell(ciL[i], z ? S.num4 : S.num4Odd), cell(ciU[i], z ? S.num4 : S.num4Odd),
          cell(ciU[i] - ciL[i], z ? S.num4 : S.num4Odd)];
      } else {
        const varPct = res.ym !== 0 ? (v - res.ym) / Math.abs(res.ym) * 100 : '';
        return [cell(projLabels[i], z ? S.even : S.odd), cell(v, z ? S.num4 : S.num4Odd),
          cell(res.projTrend[i], z ? S.num4 : S.num4Odd),
          cell(varPct, { ...(varPct === '' || varPct >= 0 ? S.good : S.warn), numFmt: '0.00' })];
      }
    });
    fcWS = buildWS([[cell(`🔮 FORECAST — ${name}`, S.title)], fcHeaders, ...fcRows], [16, 14, 14, 14, 14]);
    mergeRange(fcWS, 0, 0, 0, 4);
  }
  XLSX.utils.book_append_sheet(wb, fcWS, 'FORECAST');

  // ── KPI sheet ──
  const kpiRows = [{ section: `📌 ${res.model.toUpperCase()}` }, { label: '🏷️ Nome', value: name }];
  if (res.model === 'arima') {
    kpiRows.push(
      { label: '📐 Ordem', value: arimaName(res) },
      { section: '📊 PARÂMETROS' },
      ...res.phi.map((v, i) => ({ label: `φ${i + 1}`, value: dec(v.toFixed(4)) })),
      ...res.theta.map((v, i) => ({ label: `θ${i + 1}`, value: dec(v.toFixed(4)) })),
      ...(res.Phi || []).map((v, i) => ({ label: `Φ${i + 1} (sazonal)`, value: dec(v.toFixed(4)) })),
      ...(res.Theta || []).map((v, i) => ({ label: `Θ${i + 1} (sazonal)`, value: dec(v.toFixed(4)) })),
      { section: '📈 QUALIDADE' },
      { label: 'σ', value: dec(res.sigma.toFixed(4)) },
      { label: 'AIC', value: dec(res.aic.toFixed(2)) },
      { label: 'BIC', value: dec(res.bic.toFixed(2)) },
      { label: `Q(${res.lbLags}) Ljung-Box`, value: dec(res.ljungBoxQ.toFixed(2)), note: res.ljungBoxP == null ? '' : `${res.ljungBoxP < 0.05 ? '⚠️ Autocorrelação' : '✅ OK'} (p = ${dec(res.ljungBoxP.toFixed(4))})`, good: res.ljungBoxP == null ? undefined : res.ljungBoxP >= 0.05 },
    );
  } else if (res.model === 'garch') {
    const hl = Number.isFinite(res.halfLife) ? dec(res.halfLife.toFixed(1)) : '∞';
    kpiRows.push(
      { section: '📊 PARÂMETROS GARCH(1,1)' },
      { label: 'ω (constante)', value: dec(res.omega.toFixed(6)) },
      { label: 'α (ARCH)', value: dec(res.alpha.toFixed(4)) },
      { label: 'β (GARCH)', value: dec(res.beta.toFixed(4)) },
      { section: '📈 DINÂMICA' },
      { label: 'Persistência (α+β)', value: dec(res.persistence.toFixed(4)), note: res.persistence > 0.95 ? '🔴 Alta' : res.persistence > 0.85 ? '🟡 Moderada' : '🟢 Baixa', good: res.persistence <= 0.95 },
      { label: 'Meia-vida do choque', value: hl + ' períodos' },
      { label: 'σ incondicional', value: dec(Math.sqrt(res.uncondVar).toFixed(4)) },
      { label: 'AIC', value: dec(res.aic.toFixed(2)) },
    );
  } else if (res.model === 'var') {
    kpiRows.push(
      { label: '🔗 Ordem VAR', value: `VAR(${res.p})` },
      { label: '🔢 Variáveis (k)', value: res.k },
      { label: '🔢 Observações', value: res.T },
      { label: '🔢 Obs. efetivas', value: res.nObs },
      { section: '📊 CRITÉRIOS DE INFORMAÇÃO' },
      { label: 'AIC', value: dec(res.aic.toFixed(4)) },
      { label: 'BIC', value: dec(res.bic.toFixed(4)) },
      { section: '📈 VARIÁVEIS' },
      ...res.varNames.map((n, j) => ({ label: `Média — ${n}`, value: dec(res.ymArr[j].toFixed(4)) })),
      ...res.varNames.map((n, j) => ({ label: `DP — ${n}`, value: dec(res.sdArr[j].toFixed(4)) })),
    );
  } else {
    kpiRows.push(
      { label: '🔢 n', value: res.n }, { label: '🔮 Períodos projetados', value: res.futureN },
      { section: '📊 ESTATÍSTICAS' },
      { label: '📈 Média', value: dec(res.ym.toFixed(4)) },
      { label: '📉 Desvio Padrão', value: dec(res.stdev.toFixed(4)) },
      { label: '📊 CV (%)', value: dec(res.cv.toFixed(1)) + '%', note: res.cv >= 30 ? '🔴 Alta volatilidade' : res.cv >= 15 ? '🟡 Moderada' : '🟢 Baixa', good: res.cv < 15 },
      { label: '📈 Tendência β₁', value: dec(res.b1.toFixed(4)), note: res.b1 >= 0 ? '↑ Crescente' : '↓ Decrescente' },
      { label: '📊 Cresc. médio (%)', value: dec(res.avgGrowth.toFixed(2)) + '%' },
    );
  }
  XLSX.utils.book_append_sheet(wb, buildKPISheet(kpiRows, name), 'MODEL_KPIs');

  if (res.backtest) {
    const bt = res.backtest, v = btVerdict(bt), num = (x, i) => cell(x ?? '', zebra(i) ? S.num4 : S.num4Odd);
    const names = { pred: btModelName(res, bt), naive: window.t('bt-naive'), snaive: window.t('bt-snaive'), drift: window.t('bt-drift') };
    const ws = buildWS([
      [cell(`🎯 TESTE DE PREVISÃO — ${name}`, S.title)],
      [cell(`${v.title}.${v.compare}`, S.kpiNote)],
      ['Método', 'RMSE', 'MAE', 'MAPE (%)', 'MASE', 'Viés'].map(x => cell(x, S.hTeal)),
      ...Object.entries(bt.metrics).map(([k, m], i) => [cell(names[k], S.kpiLabel), num(m.rmse, i), num(m.mae, i), num(m.mape, i), num(m.mase, i), num(m.bias, i)]),
      [cell('', S.empty)],
      ['Teste', 'Período', 'Ocorrido', 'Previsto', 'IC 95% Inf', 'IC 95% Sup', 'Último valor', 'Ciclo anterior', 'Tendência média'].map(x => cell(x, S.hBlue)),
      ...bt.points.map((p, i) => [cell(p.origin + 1, S.even), cell(res.labels[p.t] ?? p.t + 1, S.evenL), ...[p.actual, p.pred, p.lo, p.hi, p.naive, p.snaive, p.drift].map(x => num(x, i))]),
    ], [38, 14, 13, 13, 13, 13, 13, 14, 15]);
    mergeRange(ws, 0, 0, 0, 8); mergeRange(ws, 1, 0, 1, 8);
    XLSX.utils.book_append_sheet(wb, ws, 'TESTE_PREVISAO');
  }

  XLSX.writeFile(wb, name.replace(/[^a-zA-Z0-9_-]/g, '_') + `_${res.model.toUpperCase()}_BI.xlsx`);
}

window.timeSeriesRerender = () => {
  if (!stLastResult) return;
  const res = stLastResult;
  if (res.model === 'classic') stRenderResults(res);
  else if (res.model === 'arima') arimaRenderResults(res);
  else if (res.model === 'garch') garchRenderResults(res);
  else varRenderResults(res);
  if (res.backtest) btRender(res);
};

export function stExportCSV() {
  if (!stLastResult) return;
  const res = stLastResult;
  let header, rows;
  if (res.model === 'arima') {
    header = [res.labelX, res.labelY, 'Ajustado', 'Residuo'];
    rows = res.values.map((v, i) => [res.labels[i], v, res.fittedOrig[i] ?? '', res.fittedOrig[i] == null ? '' : v - res.fittedOrig[i]]);
  } else if (res.model === 'garch') {
    header = [res.labelX, res.labelY, 'sigma_t', 'eps2_t', 'z_t'];
    rows = res.values.map((v, i) => [res.labels[i], v, res.sigma[i], res.eps2[i], res.zStd[i]]);
  } else if (res.model === 'var') {
    header = ['Periodo', ...res.varNames, ...res.varNames.map(n => n + '_prev')];
    rows = [
      ...res.labelsList.map((lbl, i) => [lbl, ...res.matrix[i], ...new Array(res.k).fill('')]),
      ...res.forecast.map((row, i) => [`+${i + 1}`, ...new Array(res.k).fill(''), ...row]),
    ];
  } else {
    header = [res.labelX, res.labelY, 'Tendencia', 'Sazonalidade', 'Residuo'];
    rows = res.values.map((v, i) => [res.labels[i], v, res.trend[i], res.seasonal[i], res.residual[i]]);
  }
  downloadCSV((document.getElementById('st-analysis-name').value || 'serie') + '.csv', header, rows);
}
