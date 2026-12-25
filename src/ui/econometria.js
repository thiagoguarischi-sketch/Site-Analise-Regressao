// Aba "Econometria": dados (CSV/Excel/grade), construtor visual + fórmula sincronizados,
// efeitos fixos, erros-padrão robustos/clusterizados, DiD + Event Study e tabela multi-modelo.
// O cálculo roda no servidor local (/api/econometria/*); este módulo só monta a interface.

import { dec } from '../core/utils.js';
import { coefPlot, sd } from '../charts/coeficientes.js';
import { ecoBlock, note } from './conclusaoEco.js';
import { db, loginThen, work } from '../services/supabaseService.js';
import { API_BASE } from '../config/constants.js';
import { loadXLSX } from '../core/excel.js';
import { mountRelatorio, logRun } from './relatorio.js';
import { initHelp } from './ajuda.js';
import { en, isEn, enDeep, enLines, enHtml, enCsv } from '../core/en.js';
import { isDateCol } from './datas.js';
import { columnFor, mergeSeries, refresh } from '../core/juntar.js';
import { stataCode, rCode, dataCSV } from './eco-scripts.js';
import { identsOf, readIV, splitTop } from '../core/expr.js';
import { B, BUILDER_CSS, FAMILIES, builderHTML, createVar, dataEdited, exportSpec, renameInBuilder, renderBuilder, resetBuilder, setupBuilder, specCols, specParams, varsReady } from './construtor.js';

import { CAUSAL_CSS, clearCausal, mountCausal } from './causal.js';
import { checkSaved, dataLoaded, forgetSame, isOpened, listBox, onContaClick, saveModel, saveTable, setupConta, updateModel, watchLists } from './conta.js';
import { POST_CSS, mountPost, onPostChange, onPostClick, onPostKey, setupPost } from './leitura.js';

/* ───────────────────────── utilidades ───────────────────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MAX_ROWS = 100000, MAX_COLS = 200, GRID_ROWS = 200, GRID_COLS = 60;

function isMiss(v) { return v === null || v === undefined || (typeof v === 'string' && /^\s*(|na|nan|null|\.)\s*$/i.test(v)); }
function toNum(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim().replace(/\s/g, '');
  if (s === '') return NaN;
  let t = s;
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) t = s.replace(/\./g, '').replace(',', '.');   // 1.234,5 · 1.234.567
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s) || /^-?\d{1,3}(,\d{3}){2,}$/.test(s)) t = s.replace(/,/g, '');                  // 1,234.5 · 1,234,567
  else t = s.replace(',', '.');                                                                                                      // 1,5 → 1.5
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
// Leitor de uma coluna inteira. "1.100" sozinho é ambíguo; se outro valor da coluna está em formato brasileiro
// (1.234,5 · 950,50 · 1.234.567), o ponto é separador de milhar. Sem essa pista, vale como decimal.
function numReader(raw) {
  const br = raw.some((v) => typeof v === 'string' && /^-?(\d+|\d{1,3}(\.\d{3})+),\d+$|^-?\d{1,3}(\.\d{3}){2,}$/.test(v.trim()) && !/^-?[1-9]\d{0,2},\d{3}$/.test(v.trim()));
  return br ? (v) => toNum(typeof v === 'string' && /^\s*-?[1-9]\d{0,2}(\.\d{3})+\s*$/.test(v) ? v.replace(/\./g, '') : v) : toNum;
}
function sanitizeName(raw, i, used) {
  let s = String(raw ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!s) s = 'col' + (i + 1);
  if (/^[0-9]/.test(s)) s = 'v_' + s;
  let name = s, k = 2;
  while (used.has(name)) name = `${s}_${k++}`;
  used.add(name);
  return name;
}
const fmt = (x, d = 3) => (x === null || x === undefined || !Number.isFinite(x)) ? '–' : dec(x.toFixed(d));
const fmtP = (p) => (p === null || p === undefined || !Number.isFinite(p)) ? '–' : (p < 0.001 ? dec('<0.001') : dec(p.toFixed(3)));
const stars = (p) => (p === null || p === undefined || !Number.isFinite(p)) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '';

function download(filename, content, mime = 'text/plain;charset=utf-8') {
  if (/\.csv$/.test(filename)) content = enCsv(content);
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function toast(msg, kind = 'ok', undo) {
  const el = $('#eco-toast');
  if (!el) return;
  el.textContent = msg; el.className = 'eco-toast show ' + kind;
  if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-act'; b.textContent = isEn() ? 'Undo' : 'Desfazer'; b.onclick = () => { undo(); toast('Dados de volta.'); }; el.appendChild(b); }
  clearTimeout(toast._t); toast._t = setTimeout(() => { el.className = 'eco-toast'; }, undo ? 9000 : 3500);
}

/* ───────────────────────── estado ───────────────────────── */
const S = { cols: [], data: {}, types: {}, n: 0, typed: new Set(), calc: new Set(), gen: [], base: '', epoch: 0, rev: 0 }; // epoch: troca de base; rev: edição de valores; typed: numéricas que viraram categoria por um valor digitado; gen: variáveis criadas { name, expr }
let models = loadModels();
let lastRegReq = null, lastReg = null, lastSpec = null, lastDid = null, chartMain = null, subtab = 'dados';

function loadModels() { try { return JSON.parse(work.get('slope_eco_models_v1') || '[]'); } catch (_) { return []; } }
document.addEventListener('slope:demo-conta', () => { const mine = loadModels(); if (!mine.length) { saveModels(); return; } models = [...mine, ...models]; saveModels(); if (subtab === 'cmp') showSub('cmp'); });
function saveModels() { try { work.set('slope_eco_models_v1', JSON.stringify(models)); } catch (_) { /* opcional */ } }

/* ───────────────────────── API (BFF local) ───────────────────────── */
async function api(path, body) {
  const sent = JSON.stringify(body), { epoch, rev } = S;
  const headers = { 'Content-Type': 'application/json' };
  try {
    const { data: { session } } = await db.auth.getSession();
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
  } catch (_) { /* sem sessão (demo): servidor local aceita */ }
  let res;
  try {
    res = await fetch(`${API_BASE}/econometria${path}`, { method: 'POST', headers, body: sent });
  } catch (_) {
    logRun(path, body, false, 'servidor local não respondeu');
    throw new Error('O servidor local não respondeu. Abra o iniciar-slope.bat e recarregue a página.');
  }
  if (res.status === 401) return loginThen(() => api(path, body), 'modulo');
  const json = await res.json().catch(() => ({}));
  logRun(path, body, res.ok, res.ok ? '' : (json.error || `HTTP ${res.status}`));
  // a base mudou enquanto o servidor calculava: o resultado é dos dados antigos e não pode aparecer
  if (path !== '/import-url' && (epoch !== S.epoch || (path !== '/transform' && rev !== S.rev))) throw Object.assign(new Error('Os dados mudaram durante o cálculo. Estime de novo.'), { stale: true });
  if (!res.ok) throw new Error(json.error || `Erro HTTP ${res.status}`);
  return json.result;
}
function columnsPayload(names) {
  const out = {};
  for (const nm of names) if (S.data[nm]) out[nm] = S.data[nm];
  return out;
}

/* ───────────────────────── dados: leitura e tipagem ───────────────────────── */
function parseDelimited(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const count = (d) => first.split(d).length - 1;
  const delim = ['\t', ';', ','].reduce((a, b) => (count(b) > count(a) ? b : a), ',');
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = ''; rows.push(row); row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function setTable(rows) {
  rows = rows.filter((r) => r && r.some((v) => !isMiss(v)));
  if (rows.length < 2) throw new Error('A tabela precisa de um cabeçalho e ao menos 1 linha.');
  const header = rows[0], body = rows.slice(1);
  if (body.length > MAX_ROWS) throw new Error(`Máximo de ${MAX_ROWS.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas.`);
  const ncol = Math.min(header.length, MAX_COLS);
  const used = new Set();
  const cols = [], data = {}, types = {};
  for (let j = 0; j < ncol; j++) {
    const name = sanitizeName(header[j], j, used);
    const raw = body.map((r) => (r[j] === undefined ? null : r[j]));
    const read = numReader(raw), allNum = raw.every((v) => isMiss(v) || Number.isFinite(read(v)));
    cols.push(name);
    if (allNum) { data[name] = raw.map((v) => (isMiss(v) ? null : read(v))); types[name] = 'num'; }
    else { data[name] = raw.map((v) => (isMiss(v) ? null : String(v).trim())); types[name] = 'cat'; }
  }
  S.sgs = []; S.fileName = ''; S.labels = Object.fromEntries(cols.map((c, j) => [c, String(header[j] ?? '').trim() || c])); // nome original, para as outras abas
  S.cols = cols; S.data = data; S.types = types; S.n = body.length; S.typed = new Set(); S.gen = []; S.base = baseId(); S.epoch++;
  clearOutputs();
  resetBuilder();
  renderAll();
  dataLoaded();
}

// Identifica a base carregada (FNV-1a): o mesmo arquivo dá o mesmo código; editar células não muda a base
function baseId() {
  const s = JSON.stringify([S.cols, S.cols.map((c) => S.data[c])]); let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16) + s.length.toString(36);
}
// Resultados na tela são dos dados anteriores: saem, para o relatório não os associar aos dados novos (SHA-256)
const OUTS = ['eco-regout', 'eco-didout', 'at-mk-out', 'dm-out', 'md-did-out', 'md-sc-out', 'ca-out', 'geo-out', 'mk-out'];
// Valor ou nome de coluna alterado: o que está na tela deixou de corresponder à base
function dataChanged() {
  S.rev++;
  if (![...OUTS, 'ca-rd-out', 'ca-pm-out'].some((id) => document.getElementById(id)?.childElementCount)) return;
  const calc = [...S.calc]; clearOutputs(); calc.forEach((c) => S.calc.add(c)); forgetSame();
  toast('Dados alterados: os resultados anteriores saíram da tela. Estime de novo.');
}
function clearOutputs() {
  S.calc.clear(); clearCausal();
  lastReg = lastRegReq = lastDid = null; if (chartMain) { chartMain.destroy(); chartMain = null; }
  mountPost($('#eco-postout'), null, null);
  OUTS.forEach((id) => { const e = document.getElementById(id); if (e) e.innerHTML = ''; });
}
// CSV salvo pelo Excel em português costuma vir em Windows-1252, não em UTF-8
async function readText(file) {
  const buf = await file.arrayBuffer(), text = new TextDecoder('utf-8').decode(buf);
  return text.includes('\ufffd') ? new TextDecoder('windows-1252').decode(buf) : text;
}

// Guarda a base e o modelo montado, para desfazer uma troca
function undoData() {
  if (!S.cols.some((c) => S.data[c].some((v) => v !== null && v !== ''))) return null;
  const { data, b } = ecoDraft(), d = structuredClone({ data, b });
  return () => { Object.assign(S, d.data, { typed: new Set(), epoch: S.epoch + 1 }); clearOutputs(); resetBuilder(); Object.assign(B, d.b); renderAll(); };
}
async function readTable(file) {
  if (!/\.(xlsx|xls)$/i.test(file.name)) return parseDelimited(await readText(file));
  await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
}
async function importFile(file) {
  try {
    setTable(await readTable(file)); S.fileName = file.name;
    toast(`${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas × ${S.cols.length} colunas carregadas.`);
  } catch (e) { toast(e.message, 'err'); }
}

function exampleData() {
  let seed = 20260101;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const rows = [['id', 'ano', 'tratado', 'setor', 'x1', 'x2', 'y']];
  const setores = ['industria', 'servicos', 'agro'];
  for (let i = 1; i <= 60; i++) {
    const a = norm() * 1.5, treated = i % 2 === 0 ? 1 : 0, setor = setores[i % 3];
    for (let t = 2008; t <= 2017; t++) {
      const x1 = norm() + 0.4 * a, x2 = norm() + 0.1 * (t - 2008);
      const att = treated && t >= 2013 ? 0.5 * (1 + 0.25 * (t - 2013)) : 0;
      const y = 2 + 0.8 * x1 - 0.5 * x2 + a + 0.15 * (t - 2008) + (setor === 'agro' ? 0.6 : 0) + att + norm() * (0.6 + 0.2 * Math.abs(x1));
      rows.push([i, t, treated, setor, +x1.toFixed(3), +x2.toFixed(3), +y.toFixed(3)]);
    }
  }
  return rows;
}

function blankTable() {
  const rows = [['x1', 'x2', 'y', 'grupo', 'ano', 'tratado']];
  for (let i = 0; i < 20; i++) rows.push([null, null, null, null, null, null]);
  S.cols = rows[0].slice(); S.data = {}; S.types = {};
  S.cols.forEach((c) => { S.data[c] = new Array(20).fill(null); S.types[c] = 'num'; });
  S.types.grupo = 'cat';
  S.sgs = []; S.labels = {}; S.fileName = ''; S.n = 20; S.typed = new Set(); S.gen = []; S.base = `nova-${Date.now()}`; S.epoch++; clearOutputs();
  resetBuilder(); renderAll();
}

/* ───────────────────────── renderização: esqueleto ───────────────────────── */
const CSS = `
.eco{--eco-r:10px;color:var(--txt)}
.eco *{box-sizing:border-box}
.eco-sub{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.eco-sub button{background:var(--bg3);border:1px solid var(--brd2);color:var(--txt2);padding:8px 14px;border-radius:var(--r-md);font-size:13px;cursor:pointer;font-family:inherit}
@media (max-width:768px){.eco-sub{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.eco-sub::-webkit-scrollbar{display:none}.eco-sub>*{flex:none;white-space:nowrap}.eco-sub button{padding:10px 14px}.eco-scroll .eco-tbl th,.eco-scroll .eco-tbl td{padding-left:7px;padding-right:7px}}
.eco-sub button i.n{font-style:normal}.eco-help{margin-left:8px;width:20px;height:20px;border-radius:50%;border:1px solid var(--brd2);background:var(--bg3);color:var(--x);font-size:12px;font-weight:700;line-height:1;cursor:pointer;padding:0;vertical-align:middle}.eco-help:hover{background:rgba(124,131,253,.2)}.eco-helpbox{margin:8px 0 12px;padding:10px 14px;border:1px solid rgba(124,131,253,.4);background:rgba(124,131,253,.07);border-radius:var(--r-md);font-size:12.5px;line-height:1.55;font-weight:400;color:var(--txt)}.eco-helpbox>b{display:block;margin-bottom:4px}.eco-sub button.on{background:rgba(124,131,253,.15);color:var(--x);border-color:rgba(124,131,253,.45)}
.eco-h{margin:16px 0 6px;font-size:13px;color:var(--txt)}
.eco-sec{display:none}.eco-sec.on{display:block}
.eco-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.eco-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.eco label.f{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--txt2);font-weight:500}
.eco select,.eco input[type=text],.eco input[type=number],.eco textarea{background:var(--bg3);border:1px solid var(--brd2);color:var(--txt);border-radius:var(--r-md);padding:8px 10px;font-size:13px;font-family:inherit;min-width:0}
.eco select[multiple]{min-height:90px}
.eco textarea{width:100%;min-height:70px;resize:vertical;font-family:ui-monospace,Consolas,monospace;font-size:12px}
.eco input:focus,.eco select:focus,.eco textarea:focus{outline:none;border-color:var(--x)}
.eco .mono{font-family:ui-monospace,Consolas,monospace}
.eco-chips{display:flex;gap:6px;flex-wrap:wrap;min-height:30px}
.eco-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;border:1px solid var(--brd2);background:var(--bg3);cursor:grab;user-select:none}
.eco-chip.num{border-color:rgba(124,131,253,.5);color:var(--x)}
.eco-chip.cat{border-color:rgba(255,194,84,.5);color:var(--acc2)}
.eco-chip .t{font-size:10px;opacity:.7}
.eco-chip button{background:none;border:none;color:inherit;cursor:pointer;padding:0 0 0 2px;font-size:14px;line-height:1}
.eco-msg{font-size:12px;min-height:16px;margin-top:6px;color:var(--txt2)}.eco-msg.err{color:var(--acc)}.eco-msg.ok{color:var(--y)}
.eco-scroll{overflow:auto;max-height:420px;border:1px solid var(--brd);border-radius:var(--eco-r)}
.eco-grid{border-collapse:collapse;font-size:12px;width:max-content;min-width:100%}
.eco-grid th,.eco-grid td{border:1px solid var(--brd);padding:0}
.eco-grid th{background:var(--bg3);position:sticky;top:0;z-index:1}
.eco-grid input{width:100px;border:none;background:transparent;color:var(--txt);padding:6px 8px;font-size:12px;border-radius:0}
.eco-grid th input{font-weight:600}
.eco-grid td.rn{background:var(--bg3);color:var(--txt3);padding:4px 8px;text-align:right;position:sticky;left:0}
.eco-badge{font-size:10px;padding:1px 6px;border-radius:6px;margin-left:4px}
.eco-badge.num{background:rgba(124,131,253,.15);color:var(--x)}.eco-badge.cat{background:rgba(255,194,84,.15);color:var(--acc2)}
.eco-tbl{width:100%;border-collapse:collapse;font-size:13px}
.eco-tbl th{background:var(--bg3);color:var(--txt2);font-weight:600;text-align:right;padding:8px 10px;font-size:12px}
.eco-tbl th:first-child,.eco-tbl td:first-child{text-align:left}
.eco-tbl td{padding:7px 10px;border-bottom:1px solid var(--brd);text-align:right;font-variant-numeric:tabular-nums}
.eco-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:12px 0}
.eco-kpi{background:var(--bg3);border:1px solid var(--brd);border-radius:var(--r-md);padding:10px 12px}
.eco .st{font-style:normal;font-weight:700;color:var(--y);margin-left:2px}
.eco-kpi b{display:block;font-size:11px;color:var(--txt2);font-weight:500;margin-bottom:3px}.eco-kpi span{font-size:15px;font-variant-numeric:tabular-nums}
html.light .eco-warn{color:#7a4f00!important}
.eco-warn{background:rgba(255,194,84,.1);border:1px solid rgba(255,194,84,.35);color:var(--acc2);border-radius:var(--r-md);padding:8px 12px;font-size:12px;margin-top:8px}
.eco-err{background:rgba(255,107,138,.1);border:1px solid rgba(255,107,138,.4);color:var(--acc);border-radius:var(--r-md);padding:10px 12px;font-size:13px;margin-top:10px}
.eco-note{font-size:11px;color:var(--txt3);margin-top:6px}
.eco-cmp th,.eco-cmp td{text-align:center}.eco-cmp td:first-child,.eco-cmp th:first-child{text-align:left}
.eco-cmp tr.se td{color:var(--txt2);border-bottom:none;padding-top:0}
.eco-cmp tr.rule td{border-top:1px solid var(--brd2)}
.eco-modelrow{display:flex;gap:8px;align-items:center;background:var(--bg3);border:1px solid var(--brd);border-radius:var(--r-md);padding:6px 10px;font-size:12px}
.eco-modelrow input{width:150px}
.eco-modelrow .x{background:none;border:none;color:var(--acc);cursor:pointer;font-size:16px}
.eco-chartwrap{position:relative;height:380px;margin-top:12px}
.eco-toast{position:fixed;right:20px;bottom:20px;padding:10px 16px;border-radius:var(--r-md);background:var(--bg4);border:1px solid var(--brd2);font-size:13px;opacity:0;transform:translateY(8px);transition:.2s;pointer-events:none;z-index:9999;max-width:420px}
.eco-toast.show{opacity:1;transform:none}.eco-toast.err{border-color:var(--acc);color:var(--acc)}.eco-toast.ok{border-color:var(--y)}
.eco details{margin-top:10px}.eco summary{cursor:pointer;color:var(--txt2);font-size:12px}
.eco pre{background:var(--bg2);border:1px solid var(--brd);border-radius:var(--r-md);padding:10px;overflow:auto;font-size:12px;max-height:260px}
${BUILDER_CSS}`;

function skeleton() {
  return `
<div class="eco">
  <div class="eco-sub" id="eco-subtabs">
    <button data-sub="dados" data-g="ma" data-om="1" data-oa="1"><i class="n"></i>Dados</button>
    <button data-sub="reg" data-g="ma" data-om="2" data-oa="8"><i class="n"></i>Personalizar</button>
    <button data-sub="did" data-g="m" data-om="3"><i class="n"></i>DiD</button>
    <button data-sub="cmp" data-g="ma" data-om="6" data-oa="10"><i class="n"></i>Comparar <span id="eco-cmp-count"></span></button>
    <button data-sub="mod" data-g="ma" data-om="4" data-oa="9"><i class="n"></i><span data-lm>DiD moderno</span><span data-la>Fusões já feitas</span></button>
    <button data-sub="anti" data-g="a" data-oa="2"><i class="n"></i>Concentração e poder de mercado</button>
    <button data-sub="dem" data-g="a" data-oa="3"><i class="n"></i>Demanda e fusão</button>
    <button data-sub="mkt" data-g="a" data-oa="4"><i class="n"></i>Mercado relevante</button>
    <button data-sub="geo" data-g="a" data-oa="5"><i class="n"></i>Mercado geográfico</button>
    <button data-sub="ent" data-g="a" data-oa="6"><i class="n"></i>Entrada e poder de compra</button>
    <button data-sub="car" data-g="a" data-oa="7"><i class="n"></i>Triagem de cartel</button>
    <button data-sub="cau" data-g="m" data-om="5"><i class="n"></i>Corte e pareamento</button>
    <button data-sub="rel" data-g="ma" data-om="7" data-oa="11"><i class="n"></i>Relatório</button>
    <button data-sub="val" data-g="ma" data-om="8" data-oa="12"><i class="n"></i>Validação</button>
  </div>

  <section class="eco-sec" data-sec="dados">
    <div class="card">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">🗂️</div><span>Dados</span></div>
      <div class="eco-row">
        <label class="btn-primary" style="cursor:pointer;display:inline-block">Importar CSV / Excel<input id="eco-file" type="file" accept=".csv,.txt,.tsv,.xlsx,.xls" hidden></label>
        <button class="btn-ghost" data-act="example">Carregar exemplo (painel de 60 unidades)</button>
        <button class="btn-ghost" data-act="blank">Grade em branco</button>
        <span id="eco-datainfo" class="eco-note" style="margin:0"></span>
      </div>
      <details>
        <summary>Colar da planilha (copie as células com cabeçalho e cole abaixo)</summary>
        <textarea id="eco-paste" placeholder="id&#9;ano&#9;y&#9;x1&#10;1&#9;2010&#9;3,2&#9;0,5"></textarea>
        <div class="eco-row" style="margin-top:6px"><button class="btn-ghost" data-act="usepaste">Usar texto colado</button></div>
      </details>
      <p class="eco-note">Nomes de colunas são ajustados para letras, números e "_" (ex.: "Receita Líquida" → Receita_Liquida). Colunas de texto viram categorias. Células vazias, NA e "." são faltantes.</p>
      <details style="margin-top:10px"><summary>Importar de fonte oficial (BCB, IBGE, ANP, ANAC, dados.gov.br)</summary>
        <div class="eco-note" style="margin:6px 0">O servidor local baixa o arquivo de endereços <b>*.gov.br</b> (https) e carrega na tabela. Séries do Banco Central podem ser somadas à base, juntas pela data. Para ANP/ANAC/dados.gov.br, cole o link direto do CSV ou JSON.</div>
        <div class="eco-grid2">
          <label class="f">Fonte<select id="eco-imp-kind"><option value="sgs">Banco Central — série SGS</option><option value="url">URL direta (CSV/JSON) — inclui IBGE SIDRA, ANP, ANAC</option></select></label>
          <label class="f imp-sgs">Códigos das séries SGS, separados por vírgula<input id="eco-imp-code" type="text" value="433"></label>
          <label class="f imp-sgs">Data inicial (dd/mm/aaaa)<input id="eco-imp-from" type="text" value="${dmy(5)}"></label>
          <label class="f imp-sgs">Data final (dd/mm/aaaa)<input id="eco-imp-to" type="text" value="${dmy()}"></label>
          <label class="f imp-sgs">Se uma série for diária e outra mensal<select id="eco-imp-agg"><option value="mean">Média do período</option><option value="last">Último valor do período</option><option value="sum">Soma do período</option></select></label>
          <div class="imp-sgs eco-chips" style="grid-column:1/-1">${SGS.map(([c, , t]) => `<button type="button" class="base-chip${c === '433' ? ' on' : ''}" data-act="imp-code" data-code="${c}">${t}</button>`).join('')}</div>
          <label class="f imp-url" style="grid-column:1/-1;display:none">URL (https://…gov.br/…)<input id="eco-imp-url" type="text" placeholder="https://apisidra.ibge.gov.br/values/t/1737/n1/all/v/2266/p/all"></label>
        </div>
        <div class="eco-row" style="margin-top:8px"><button class="btn-primary imp-sgs" data-act="import-add">Adicionar à base</button><button class="btn-ghost imp-sgs" data-act="import-official">Substituir a base</button><button class="btn-primary imp-url" style="display:none" data-act="import-official">Baixar e carregar</button></div>
      </details>
      <div id="eco-gridwrap" style="margin-top:10px"></div>
    </div>
  </section>

  <section class="eco-sec" data-sec="reg">
    <div id="eco-saved"></div>
${builderHTML()}
    <div id="eco-regout"></div>
    <div id="eco-postout"></div>
    <div class="card" id="eco-acc">${listBox()}</div>
  </section>

  <section class="eco-sec" data-sec="did">
    <div class="card">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">📈</div><span>Diferenças em Diferenças e Event Study</span></div>
      <div class="eco-grid2">
        <label class="f">Variável resultado (Y)<select id="did-outcome"></select></label>
        <label class="f">Unidade / painel (opcional)<select id="did-unit"></select></label>
        <label class="f">Tempo<select id="did-time"></select></label>
        <label class="f">Como o tratamento é definido
          <select id="did-mode"><option value="group">Grupo tratado (0/1) + período de início</option><option value="adoption">Coluna com o período de adoção de cada unidade</option></select></label>
        <label class="f"><span id="did-treat-lbl">Variável de tratamento (0/1)</span><select id="did-treat"></select></label>
        <label class="f" id="did-period-wrap">Período de início do tratamento<input type="text" id="did-period" placeholder="ex.: 2013"></label>
        <label class="f">Período de referência (relativo)<input type="number" id="did-ref" value="-1" step="1"></label>
        <label class="f">Janela: mínimo relativo (opcional)<input type="number" id="did-min" placeholder="ex.: -5" step="1"></label>
        <label class="f">Janela: máximo relativo (opcional)<input type="number" id="did-max" placeholder="ex.: 5" step="1"></label>
        <label class="f">Cluster dos erros-padrão<select id="did-cluster"></select></label>
        <label class="f">Controles (Ctrl/Cmd para vários)<select id="did-controls" multiple></select></label>
      </div>
      <div class="eco-row" style="margin-top:12px"><button class="btn-primary" data-act="did">Estimar DiD e Event Study</button></div>
      <p class="eco-note">Período relativo 0 = primeiro período tratado. Com unidade informada, o modelo usa efeitos fixos de unidade e de tempo (TWFE). Sem unidade, usa dummy de grupo e efeitos fixos de tempo (corte transversal repetido).</p>
    </div>
    <div id="eco-didout"></div>
  </section>

  <section class="eco-sec" data-sec="cmp">
    <div class="card">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(255,107,138,.15)">📑</div><span>Tabela comparativa de modelos</span></div>
      <div id="eco-cmp-body"></div>
    </div>
  </section>
  <section class="eco-sec" data-sec="anti"><div id="eco-anti-root"></div></section>
  <section class="eco-sec" data-sec="dem"><div id="eco-dem-root"></div></section>
  <section class="eco-sec" data-sec="mod"><div id="eco-mod-root"></div><div class="card"><div class="eco-note" style="margin:0 0 8px">Empresa listada em bolsa? O estudo de evento mostra como o preço da ação reagiu ao anúncio.</div><button class="btn-ghost" onclick="openFinancas('evento')">Abrir estudo de evento</button></div></section>
  <section class="eco-sec" data-sec="cau"><div id="eco-cau-root"></div></section>
  <section class="eco-sec" data-sec="mkt"><div id="eco-mkt-root"></div></section>
  <section class="eco-sec" data-sec="car"><div id="eco-car-root"></div></section>
  <section class="eco-sec" data-sec="ent"><div id="eco-ent-root"></div></section>
  <section class="eco-sec" data-sec="geo"><div id="eco-geo-root"></div></section>
  <section class="eco-sec" data-sec="val"><div id="eco-val-root"></div></section>
  <section class="eco-sec" data-sec="rel"><div id="eco-rel-root"></div></section>
  <div id="eco-toast" class="eco-toast"></div>
</div>`;
}

/* ───────────────────────── renderização: dados ───────────────────────── */
function renderAll() {
  renderData(); renderBuilder(); fillDidSelects(); renderCompare();
  document.dispatchEvent(new Event('slope:base'));
}

function renderData() {
  const info = $('#eco-datainfo'), wrap = $('#eco-gridwrap');
  if (!S.cols.length) { info.textContent = 'Nenhum dado carregado.'; wrap.innerHTML = ''; return; }
  info.textContent = `${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas × ${S.cols.length} colunas`;
  const showC = S.cols.slice(0, GRID_COLS), showR = Math.min(S.n, GRID_ROWS);
  let h = '<div class="eco-scroll"><table class="eco-grid"><thead><tr><th style="width:44px"></th>';
  showC.forEach((c, j) => { h += `<th><input data-hc="${j}" value="${esc(c)}" title="Renomear coluna"><span class="eco-badge ${S.types[c]}">${isGen(c) ? 'ƒ' : S.types[c] === 'num' ? 'num' : 'cat'}</span></th>`; });
  h += '</tr></thead><tbody>';
  for (let i = 0; i < showR; i++) {
    h += `<tr><td class="rn">${i + 1}</td>`;
    showC.forEach((c, j) => { const v = S.data[c][i]; h += `<td><input data-r="${i}" data-c="${j}" value="${v === null || v === undefined ? '' : esc(v)}"${isGen(c) ? ' readonly tabindex="-1" title="Variável criada: muda com os dados de origem"' : ''}></td>`; });
    h += '</tr>';
  }
  h += '</tbody></table></div>';
  if (S.n > showR || S.cols.length > showC.length) h += `<div class="eco-note">Prévia: ${showR} de ${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas e ${showC.length} de ${S.cols.length} colunas. Todos os dados são usados na estimação.</div>`;
  h += `<div class="eco-row" style="margin-top:8px"><button class="btn-ghost" data-act="addrow">+ linha</button><button class="btn-ghost" data-act="addcol">+ coluna</button></div>`;
  wrap.innerHTML = h;
}

const isGen = (c) => S.gen.some((g) => g.name === c);
function setCell(r, c, text) {
  const name = S.cols[c]; if (name === undefined || isGen(name)) return;
  const v = text.trim();
  if (S.types[name] === 'num') {
    if (isMiss(v)) S.data[name][r] = null;
    else {
      const n = toNum(v);
      if (Number.isFinite(n)) S.data[name][r] = n;
      else { S.data[name] = S.data[name].map((x) => (x === null ? null : String(x))); S.types[name] = 'cat'; S.typed.add(name); S.data[name][r] = v; renderAll(); }
    }
  } else {
    S.data[name][r] = isMiss(v) ? null : v;
    // o texto que a tornou categórica foi corrigido: volta a ser numérica
    if (S.typed.has(name) && S.data[name].every((x) => isMiss(x) || Number.isFinite(toNum(x)))) { S.typed.delete(name); S.types[name] = 'num'; S.data[name] = S.data[name].map((x) => (isMiss(x) ? null : toNum(x))); renderAll(); }
  }
}

function onGridPaste(e) {
  const t = e.target; if (!(t instanceof HTMLInputElement) || t.dataset.r === undefined) return;
  const text = e.clipboardData.getData('text');
  if (!/[\t\n]/.test(text)) return;
  e.preventDefault();
  const rows = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
  const r0 = +t.dataset.r, c0 = +t.dataset.c;
  for (let i = 0; i < rows.length; i++) {
    const r = r0 + i;
    if (r >= S.n) { if (r >= MAX_ROWS) break; S.cols.forEach((c) => S.data[c].push(null)); S.n++; }
    for (let j = 0; j < rows[i].length; j++) {
      const c = c0 + j;
      if (c >= S.cols.length) {
        if (c >= MAX_COLS) break;
        const nm = sanitizeName('col' + (c + 1), c, new Set(S.cols));
        S.cols.push(nm); S.data[nm] = new Array(S.n).fill(null); S.types[nm] = 'num';
      }
      setCell(r, c, rows[i][j]);
    }
  }
  renderAll(); dataEdited(); dataChanged();
}

// Colunas calculadas (previsão e resíduo). Refazer o cálculo atualiza as que já vieram daqui
function addColumns(list) {
  if (S.cols.length + list.length > MAX_COLS) throw new Error(`Máximo de ${MAX_COLS} colunas.`);
  const names = list.map(([nm, v]) => { const n = S.calc.has(nm) && S.data[nm] ? nm : sanitizeName(nm, S.cols.length, new Set(S.cols)); if (!S.data[n]) S.cols.push(n); S.data[n] = v; S.types[n] = 'num'; S.calc.add(n); return n; });
  renderAll(); dataEdited();
  return names;
}

/* ───────────────────────── estimação: regressão em painel ───────────────────────── */
function modelSummaryHTML(res) {
  const seLbl = { nw: `Newey-West (${res.se_lag})`, dk: `Driscoll-Kraay (${res.se_lag})`, iid: res.family ? 'clássicos' : 'homocedásticos', hc1: 'robustos HC1', cluster: 'cluster (1 via)', cluster2: 'cluster (2 vias)' }[res.se_type] || res.se_type;
  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
  const sm = res.sample || {}, num = (x) => x.toLocaleString(document.documentElement.lang || 'pt-BR');
  let h = '<div class="eco-kpis">' +
    kp('Observações (N)', num(res.n)) +
    (res.r2_within !== null && res.r2_within !== undefined ? kp('R² within', fmt(res.r2_within, 4)) : kp('R²', fmt(res.r2, 4))) +
    (res.f_stat !== null ? kp('F (Wald conjunto)', `${fmt(res.f_stat, 2)} <small>p ${fmtP(res.f_p)}</small>`) : '') +
    (res.family === 're' ? kp('ρ (parte da unidade)', fmt(res.rho, 3)) : '') + kp('Erro-padrão', seLbl) + '</div>' +
    '<details class="eco-extra"><summary>Mais estatísticas</summary><div class="eco-kpis">' +
    (res.r2_within !== null && res.r2_within !== undefined ? kp('R²', fmt(res.r2, 4)) : '') + (res.family === 're' ? kp('R² entre unidades', fmt(res.r2_between, 4)) + kp('σu (entre unidades)', fmt(res.sigma_u, 4)) + kp('σe (dentro)', fmt(res.sigma_e, 4)) + kp('θ (peso da média)', res.theta[0] === res.theta[2] ? fmt(res.theta[1], 3) : `${fmt(res.theta[0], 3)} – ${fmt(res.theta[2], 3)}`) + kp('Unidades', `${num(res.units)} <small>${res.t_min === res.t_max ? `T = ${res.t_min}` : `T = ${res.t_min}–${res.t_max}`}</small>`) : kp('R² ajustado', fmt(res.r2_adj, 4))) + (res.family === 're' ? '' : kp('σ residual', fmt(res.sigma, 4))) + (res.se_time ? kp('Defasagens', `${res.se_lag} <small>${res.se_lag_auto ? 'automático' : 'escolhido'}</small>`) + kp('Períodos', num(res.se_periods)) : '') +
    (res.fe.length ? kp('Efeitos fixos', res.fe.map((f) => `${esc(f.name)} (${f.levels})`).join(' + ')) : '') +
    (res.cluster.length ? kp('Clusters', res.cluster.map((c) => `${esc(c.name)} (${c.groups})`).join(' × ')) : '') +
    (res.bp_test ? kp('Breusch-Pagan', `${fmt(res.bp_test.lm, 2)} <small>gl ${res.bp_test.df} · p ${fmtP(res.bp_test.p)}</small>`) : '') + '</div></details>';
  const info = [];
  if (sm.filter) info.push(`<span>Filtro:</span> <span class="mono">${esc(sm.filter)}</span> <span>(${num(sm.kept)} de ${num(sm.total)} linhas)</span>`);
  if (sm.weight) info.push(`<span>Peso:</span> <span class="mono">${esc(sm.weight)}</span>`);
  if (sm.panel) info.push(`<span>${{ numero: sm.panel.step === 1 ? '1 período = 1 unidade do tempo' : `1 período = ${num(sm.panel.step)} unidades do tempo`, mes: sm.panel.step === 1 ? '1 período = 1 mês' : `1 período = ${sm.panel.step} meses`, ordem: '1 período = a data anterior na base' }[sm.panel.kind]}</span>`);
  if (info.length) h += `<div class="eco-note" style="font-size:12px">${info.join(' · ')}</div>`;
  const w = [...(res.warnings || []), ...(res.se_warning ? [res.se_warning] : [])];
  if (res.missing_dropped) w.push(sm.panel ? `${res.missing_dropped} linha(s) sem valor foram removidas. Defasagens perdem os primeiros períodos.` : `${res.missing_dropped} linha(s) com valor faltante foram removidas.`);
  if (res.dropped.length) w.push(`Variáveis descartadas por colinearidade: ${res.dropped.join(', ')}.`);
  if (res.bp_test && res.bp_test.p < 0.05 && res.se_type === 'iid') w.push('Breusch-Pagan rejeita homocedasticidade (p < 0,05): prefira erros-padrão robustos (HC1) ou cluster.');
  if (res.instruments_dropped && res.instruments_dropped.length) w.push(`Instrumentos descartados por colinearidade: ${res.instruments_dropped.join(', ')}.`);
  if (res.psd_corrected) w.push('A matriz de covariância de 2 vias não era positiva semidefinida e foi corrigida (autovalores negativos zerados).');
  if (res.fe_dof_approx) w.push('Com 3+ efeitos fixos, os graus de liberdade absorvidos são aproximados.');
  if (res.fe_converged === false) w.push('A absorção iterativa dos efeitos fixos não convergiu totalmente.');
  return h + w.map((x) => `<div class="eco-warn">${esc(x)}</div>`).join('');
}

function coefTableHTML(res, label = (n) => n) {
  let h = '<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Coef.</th><th>Erro-padrão</th><th>t</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>';
  for (const c of res.coefs) {
    h += `<tr><td>${esc(label(c.name))}</td><td>${fmt(c.coef, 4)}<i class="st">${stars(c.p)}</i></td><td>${fmt(c.se, 4)}</td><td>${fmt(c.t, 2)}</td><td>${fmtP(c.p)}</td><td>[${fmt(c.ci_low, 4)}; ${fmt(c.ci_high, 4)}]</td></tr>`;
  }
  return h + `</tbody></table></div><div class="eco-note">${dec('*** p&lt;0.01 · ** p&lt;0.05 · * p&lt;0.10')}</div>`;
}

export const famName = (m) => m.label || (m.family === 'gmm' ? (m.system ? 'GMM em sistema' : 'GMM em diferenças') : '') || (FAMILIES[m.family] ? FAMILIES[m.family][1] : 'Linear') + (m.family === 'qreg' ? ` (${m.tau})` : '');
// Resultado dos modelos não lineares e da quantílica
function glmHTML(res) {
  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`, num = (x) => x.toLocaleString(document.documentElement.lang || 'pt-BR'), pct = (x) => `${fmt(100 * x, 1)}%`, has = (x) => x !== null && x !== undefined;
  const se = { iid: 'clássicos', hc1: 'robustos', cluster: 'cluster (1 via)', cluster2: 'cluster (2 vias)' }[res.se_type], sm = res.sample || {};
  const ratio = { logit: 'Razão de chances', poisson: 'Razão de taxas', nbreg: 'Razão de taxas' }[res.family];
  let h = '<div class="eco-kpis">' + kp('Observações (N)', num(res.n)) + (has(res.pseudo_r2) ? kp('Pseudo R²', fmt(res.pseudo_r2, 4)) : '')
    + (res.chi2 ? kp('χ² (Wald conjunto)', `${fmt(res.chi2.stat, 2)} <small>p ${fmtP(res.chi2.p)}</small>`) : '') + kp('Erro-padrão', se) + '</div>'
    + '<details class="eco-extra"><summary>Mais estatísticas</summary><div class="eco-kpis">'
    + (has(res.ll) ? kp('Log-verossimilhança', fmt(res.ll, 2)) + kp('AIC', fmt(res.aic, 1)) + kp('BIC', fmt(res.bic, 1)) : '')
    + (has(res.auc) ? kp('AUC', fmt(res.auc, 3)) + kp('Y = 1', `${num(res.ones)} <small>${pct(res.ones / res.n)}</small>`) + kp('Acertos com corte 0,5', pct(res.accuracy)) : '')
    + (has(res.dispersion) ? kp('Dispersão de Pearson', fmt(res.dispersion, 2)) : '')
    + (has(res.alpha) ? kp('α (dispersão)', `${fmt(res.alpha, 4)}${has(res.alpha_se) ? ` <small>EP ${fmt(res.alpha_se, 4)}</small>` : ''}`) + (res.alpha_lr ? kp('Teste contra o Poisson', `${fmt(res.alpha_lr.stat, 2)} <small>p ${fmtP(res.alpha_lr.p)}</small>`) : '') : '')
    + (res.family === 'tobit' ? kp('σ', `${fmt(res.sigma, 4)} <small>EP ${fmt(res.sigma_se, 4)}</small>`) + (has(res.lower) ? kp('No limite mínimo', `${num(res.censored_lo)} <small>Y ≤ ${res.lower}</small>`) : '') + (has(res.upper) ? kp('No limite máximo', `${num(res.censored_hi)} <small>Y ≥ ${res.upper}</small>`) : '') : '')
    + (res.fe.length ? kp('Efeitos fixos', res.fe.map((f) => `${esc(f.name)} (${f.levels})`).join(' + ')) : '') + (res.cluster.length ? kp('Clusters', res.cluster.map((c) => `${esc(c.name)} (${c.groups})`).join(' × ')) : '') + '</div></details>';
  const info = [];
  if (sm.filter) info.push(`<span>Filtro:</span> <span class="mono">${esc(sm.filter)}</span> <span>(${num(sm.kept)} de ${num(sm.total)} linhas)</span>`);
  if (sm.weight) info.push(`<span>Peso:</span> <span class="mono">${esc(sm.weight)}</span>`);
  if (res.exposure) info.push(`<span>Exposição:</span> <span class="mono">${esc(res.exposure)}</span>`);
  if (/\[/.test(res.depvar)) info.push(`<span>Y = 1 quando</span> <span class="mono">${esc(res.depvar.replace('[', ' = ').replace(/\]$/, ''))}</span>`);
  if (info.length) h += `<div class="eco-note" style="font-size:12px">${info.join(' · ')}</div>`;
  const w = [...res.warnings];
  if (res.missing_dropped) w.push(`${res.missing_dropped} linha(s) com valor faltante foram removidas.`);
  if (res.dropped.length) w.push(`Variáveis descartadas por colinearidade: ${res.dropped.join(', ')}.`);
  h += w.map((x) => `<div class="eco-warn">${esc(x)}</div>`).join('') + `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Coef.</th>${ratio ? `<th>${ratio}</th>` : ''}<th>Erro-padrão</th><th>${res.dist}</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>`;
  for (const k of res.coefs) h += `<tr><td>${esc(k.name)}</td><td>${fmt(k.coef, 4)}<i class="st">${stars(k.p)}</i></td>${ratio ? `<td>${k.name === '(Intercept)' ? '–' : fmt(Math.exp(k.coef), 4)}</td>` : ''}<td>${fmt(k.se, 4)}</td><td>${fmt(k.t, 2)}</td><td>${fmtP(k.p)}</td><td>[${fmt(k.ci_low, 4)}; ${fmt(k.ci_high, 4)}]</td></tr>`;
  return `${h}</tbody></table></div><div class="eco-note">${dec('*** p&lt;0.01 · ** p&lt;0.05 · * p&lt;0.10')}</div><div class="eco-note" style="font-size:12px">${FAMILIES[res.family][2]}</div>`;
}

// Testes que ajudam a escolher entre linear, efeitos aleatórios e efeitos fixos
const RE_READ = {
  hausman: ['Hausman', 'Rejeita efeitos aleatórios: prefira efeitos fixos.', 'Não rejeita: efeitos aleatórios são aceitáveis.'],
  mundlak: ['Mundlak (cluster pela unidade)', 'Rejeita efeitos aleatórios: prefira efeitos fixos.', 'Não rejeita: efeitos aleatórios são aceitáveis.'],
  bplm: ['Breusch-Pagan (diferença entre unidades)', 'As unidades diferem: o modelo linear simples não basta.', 'Sem sinal de diferença: o modelo linear simples pode bastar.'],
};
function reHTML(res) {
  const h = res.tests.find((t) => t.id === 'hausman'), m = res.tests.find((t) => t.id === 'mundlak'), t = (h || m) && (m || h);
  return `<h4 class="eco-h">Fixos ou aleatórios?</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Teste</th><th>Estatística</th><th>p-valor</th><th style="text-align:left">Leitura</th></tr></thead><tbody>${res.tests.map((x) => `<tr><td>${RE_READ[x.id][0]}</td><td>${x.type}(${x.df1}${x.df2 ? `, ${x.df2}` : ''}) = ${fmt(x.stat, 2)}</td><td>${fmtP(x.p)}</td><td style="text-align:left">${RE_READ[x.id][x.p < 0.05 ? 1 : 2]}</td></tr>`).join('')}</tbody></table></div>
    ${h && m && (h.p < 0.05) !== (m.p < 0.05) ? '<div class="eco-note" style="font-size:12px">Os dois testes discordam. O de Mundlak é mais seguro: aceita correlação e variância diferente entre unidades.</div>' : ''}${h && h.more ? '<div class="eco-note" style="font-size:12px">Hausman com a mesma variância do erro nos dois modelos (opção sigmamore do Stata), porque a versão comum não é calculável aqui.</div>' : ''}${!t ? '<div class="eco-note" style="font-size:12px">Nenhum X varia dentro das unidades: não há como comparar com efeitos fixos.</div>' : ''}
    ${res.compare && res.compare.length ? `<details style="margin-top:8px"><summary>Comparar coeficientes</summary><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Efeitos fixos</th><th>Efeitos aleatórios</th><th>Diferença</th><th>Erro-padrão</th></tr></thead><tbody>${res.compare.map((c) => `<tr><td>${esc(c.name)}</td><td>${fmt(c.fe, 4)}</td><td>${fmt(c.re, 4)}</td><td>${fmt(c.diff, 4)}</td><td>${fmt(c.se, 4)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}<div class="eco-note" style="font-size:12px;margin-top:8px">${FAMILIES.re[2]}</div>`;
}

const GMM_READ = {
  ar1: ['Arellano-Bond, ordem 1', 'Há correlação de ordem 1, como esperado.', 'Sem correlação de ordem 1. O esperado era haver: confira o modelo.'],
  ar2: ['Arellano-Bond, ordem 2', 'Há correlação de ordem 2: os instrumentos não valem. Use defasagens mais longas ou inclua L2 de Y.', 'Sem correlação de ordem 2: os instrumentos são aceitáveis.'],
  hansen: ['Hansen', 'Rejeita os instrumentos: algum não é válido.', 'Não rejeita os instrumentos.'],
  sargan: ['Sargan (não robusto)', 'Rejeita os instrumentos. Só vale se os erros tiverem a mesma variância.', 'Não rejeita os instrumentos.'],
};
function gmmHTML(res) {
  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`, num = (x) => x.toLocaleString(document.documentElement.lang || 'pt-BR'), h = res.tests.find((t) => t.id === 'hansen');
  const w = [...res.warnings, ...(h && h.p > 0.99 ? ['Hansen com p perto de 1 é sinal de instrumentos demais, não de modelo bom.'] : []), ...(res.missing_dropped ? [`${res.missing_dropped} linha(s) sem valor foram removidas. Defasagens perdem os primeiros períodos.`] : []), ...(res.dropped.length ? [`Variáveis descartadas por colinearidade: ${res.dropped.join(', ')}.`] : [])];
  return `<div class="eco-kpis">${kp('Observações (N)', num(res.n))}${kp('Unidades', `${num(res.units)} <small>${res.t_min === res.t_max ? `T = ${res.t_min}` : `T = ${res.t_min}–${res.t_max}`}</small>`)}${kp('Instrumentos', num(res.instruments))}${res.chi2 ? kp('χ² (Wald conjunto)', `${fmt(res.chi2.stat, 2)} <small>p ${fmtP(res.chi2.p)}</small>`) : ''}${kp('Erro-padrão', res.steps === 2 ? 'dois passos, com correção de Windmeijer' : 'um passo, robusto')}</div>
    ${w.map((x) => `<div class="eco-warn" style="margin-bottom:8px">${esc(x)}</div>`).join('')}${coefTableHTML({ ...res }, (n) => n + (res.endo.includes(n) ? ' (endógena)' : res.pred.includes(n) ? ' (predeterminada)' : '')).replace('<th>t</th>', '<th>z</th>')}
    <h4 class="eco-h">Os instrumentos valem?</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Teste</th><th>Estatística</th><th>p-valor</th><th style="text-align:left">Leitura</th></tr></thead><tbody>${res.tests.map((x) => `<tr><td>${GMM_READ[x.id][0]}</td><td>${x.type}${x.df1 ? `(${x.df1})` : ''} = ${fmt(x.stat, 2)}</td><td>${fmtP(x.p)}</td><td style="text-align:left">${GMM_READ[x.id][x.p < 0.05 ? 1 : 2]}</td></tr>`).join('')}</tbody></table></div>
    ${res.long.length ? `<h4 class="eco-h">Efeito de longo prazo</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Efeito</th><th>Erro-padrão</th><th>p-valor</th></tr></thead><tbody>${res.long.map((c) => `<tr><td>${esc(c.name)}</td><td>${fmt(c.est, 4)}<i class="st">${stars(c.p)}</i></td><td>${fmt(c.se, 4)}</td><td>${fmtP(c.p)}</td></tr>`).join('')}</tbody></table></div><div class="eco-note" style="font-size:12px">Efeito de uma mudança permanente em X, depois que Y se ajusta por completo.</div>` : ''}`;
}

// Padronizar exige as linhas exatas do ajuste: só com variáveis simples, sem filtro nem peso, e com o mesmo N
function plotCoefs(out, res, idents, params) {
  const cs = (res.coefs || []).filter((c) => c.name !== '(Intercept)'), ratio = { logit: 'Razão de chances', poisson: 'Razão de taxas', nbreg: 'Razão de taxas' }[res.family] || '';
  const plain = !params.filter && !params.weight && cs.every((c) => S.types[c.name] === 'num'), rows = [];
  if (plain) for (let i = 0; i < S.n; i++) if (idents.every((c) => S.data[c][i] !== null && S.data[c][i] !== '')) rows.push(i);
  const same = plain && rows.length === res.n, at = [...out.querySelectorAll('.eco-tbl')].find((t) => t.rows[1] && cs.some((c) => t.textContent.includes(c.name)))?.closest('.eco-scroll');
  coefPlot(at, 'eco', cs.map((c) => ({ name: c.name, b: c.coef, lo: c.ci_low, hi: c.ci_high, sd: same ? sd(rows.map((i) => S.data[c.name][i])) : 0 })), { ratio: ratio && en(ratio), y: res.depvar });
}
async function runReg() {
  const out = $('#eco-regout');
  const formula = $('#eco-formula').value.trim();
  if (!S.cols.length) { toast('Carregue dados primeiro.', 'err'); return; }
  if (!formula) { toast('Monte o modelo ou escreva a fórmula.', 'err'); return; }
  if (B.byCluster && !B.cluster.length) { toast('Escolha a variável do cluster.', 'err'); return; }
  out.innerHTML = '<div class="eco-note">Estimando…</div>'; mountPost($('#eco-postout'), null, null);
  try {
    // (log(p) ~ z) também é IV: procura um "~" dentro de parênteses nos termos
    await varsReady(); // variáveis criadas em dia com a grade
    const rhs = splitTop(splitTop(formula, '|')[0], '~').slice(1).join('~');
    const isIV = splitTop(rhs, '+').some(readIV);
    const idents = specCols(formula), params = { formula, se: B.byCluster ? 'iid' : B.se, ...specParams() }, spec = exportSpec(formula);
    const glm = !!params.family, re = params.family === 're', res = await api(glm ? '/glm' : isIV ? '/iv' : '/estimate', { dados: { columns: columnsPayload(idents) }, params });
    lastReg = res; lastRegReq = { idents, params, isIV }; lastSpec = spec;
    const endoSet = new Set(res.endogenous || []);
    out.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span${glm ? ` data-fam="${res.family}"` : ''}>${glm ? `<span>${famName(res)}</span>` : isIV ? 'IV / 2SLS' : 'Resultado'} — <span class="mono">${esc(res.formula)}</span></span></div>
      ${params.family === 'gmm' ? gmmHTML(res) : glm && !re ? glmHTML(res) : `${modelSummaryHTML(res)}${coefTableHTML(res, (n) => n + (endoSet.has(n) ? ' (endógena)' : ''))}${re ? reHTML(res) : isIV ? ivDiagHTML(res) : ''}`}
      <div class="eco-row" style="margin-top:12px">
        <input type="text" id="eco-modelname" value="(${models.length + 1})" style="width:160px" aria-label="Nome do modelo">
        <button class="btn-primary" data-act="addmodel">Adicionar à tabela comparativa</button>
        <button class="btn-ghost" data-act="acc-save">Salvar na conta</button>${isOpened() ? '<button class="btn-ghost" data-act="acc-update">Atualizar o salvo</button>' : ''}
        <button class="btn-ghost" data-act="script-stata-last">Script Stata</button>
        <button class="btn-ghost" data-act="script-r-last">Script R</button></div>
      <div class="eco-note">Na conta ficam o modelo e os resultados. As linhas da base não são enviadas.</div>
      ${glm ? '' : robustBlockHTML(res, isIV)}</div>`;
    plotCoefs(out, res, idents, params);
    note(out, 'reg', res);
    mountPost($('#eco-postout'), lastRegReq, res); checkSaved(modelRecord(res, ''), spec);
  } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
}

// Séries mais usadas do Banco Central: [código, nome da coluna, rótulo]
const SGS = [['4390', 'Selic_mes', 'Selic no mês (%)'], ['4189', 'Selic_ano', 'Selic ao ano (%)'], ['432', 'Selic_meta', 'Meta da Selic, diária'], ['433', 'IPCA', 'IPCA no mês (%)'], ['189', 'IGPM', 'IGP-M no mês (%)'], ['3698', 'Dolar', 'Dólar, média do mês'], ['24364', 'IBC_Br', 'IBC-Br (atividade)'], ['24369', 'Desemprego', 'Desemprego (%)']];
// Datas padrão: hoje e 1º de janeiro de alguns anos atrás
function dmy(back) { const d = new Date(), p = (v) => String(v).padStart(2, '0'); return back ? `01/01/${d.getFullYear() - back}` : `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`; }
const impCodes = () => [...new Set($('#eco-imp-code').value.split(/[\s,;]+/).filter(Boolean))];
const markCodes = () => { const on = impCodes(); $$('[data-act="imp-code"]').forEach((b) => b.classList.toggle('on', on.includes(b.dataset.code))); };

async function importOfficial(add) {
  const num = (v) => v.toLocaleString(document.documentElement.lang || 'pt-BR');
  try {
    if ($('#eco-imp-kind').value !== 'sgs') {
      toast('Baixando…');
      const r = await api('/import-url', { params: { url: $('#eco-imp-url').value.trim() } });
      setTable(r.kind === 'rows' ? r.rows : parseDelimited(r.text));
      toast(`Importado de ${r.host} (${dec((r.bytes / 1024).toFixed(0))} KB): ${num(S.n)} linhas, ${S.cols.length} colunas.`);
      return;
    }
    const agg = $('#eco-imp-agg').value;
    if (add) dateToJoin();
    toast('Baixando…');
    toast(joinSeries(await fetchSgs({ codes: impCodes(), from: $('#eco-imp-from').value.trim(), to: $('#eco-imp-to').value.trim() }), { agg, add }));
  } catch (err) { toast(err.message, 'err'); }
}
const seriesName = (code) => { const k = SGS.find((x) => x[0] === String(code)); return { known: !!k, name: `${k ? k[1] : 'Serie'}_${code}`, label: k ? k[2].replace(', diária', '') : `Série SGS ${code}` }; };
// Baixa tudo antes de mexer na base: se uma série falhar, nada muda
async function fetchSgs({ codes, from, to }) {
  if (!codes.length) throw new Error('Informe ao menos um código de série.');
  if (codes.length > 10) throw new Error('Baixe até 10 séries por vez.');
  const epoch = S.epoch, rev = S.rev, got = [];
  for (const code of codes) {
    let r; try { r = await api('/import-url', { params: { preset: 'sgs', code, from, to } }); } catch (e) { throw new Error(`Série ${code}: ${e.message}`); }
    const h = r.rows?.[0] || [], d = h.indexOf('data'), v = h.indexOf('valor');
    if (d < 0 || v < 0 || r.rows.length < 2) throw new Error(`Série ${code}: sem valores no período.`);
    got.push({ ...seriesName(code), rows: r.rows.slice(1).map((x) => [x[d], isMiss(x[v]) ? null : toNum(x[v])]) });
  }
  if (epoch !== S.epoch || rev !== S.rev) throw new Error('Os dados mudaram durante o download. Tente de novo.');
  return got;
}
const hasData = () => S.cols.some((c) => S.data[c].some((v) => v !== null && v !== ''));
function dateToJoin() {
  if (!hasData()) return null;
  const date = S.cols.find((c) => isDateCol({ name: c, type: S.types[c], values: S.data[c] }));
  if (!date) throw new Error('A base atual não tem coluna de data para juntar. Use "Substituir a base".');
  return date;
}
// Séries com data → base. got: [{ name, label, rows: [[data, valor]] }]. Devolve o aviso
function joinSeries(got, { agg = 'mean', add = true } = {}) {
  const num = (v) => v.toLocaleString(document.documentElement.lang || 'pt-BR'), date = add ? dateToJoin() : null, used = new Set();
  got = got.map((g, i) => ({ ...g, name: sanitizeName(g.name, i, used) }));
  // Base só com séries: junta por data. Outra base: as linhas dela ficam como estão e a série entra como coluna
  const pure = date && !S.gen.length && S.cols.every((c) => c === date || (S.sgs || []).includes(c));
  if (date && !pure) return addSeries(date, got, agg);
  const old = pure ? S.cols.filter((c) => c !== date).map((c) => ({ name: c, label: S.labels?.[c] || c, rows: S.data[date].map((d, i) => [d, S.data[c][i]]) })) : [];
  const again = (o) => { const g = got.find((x) => x.name === o.name); return g ? { ...g, rows: refresh(o.rows, g.rows) } : o; };
  const all = [...old.map(again), ...got.filter((g) => !old.some((o) => o.name === g.name))], m = mergeSeries(all, agg);
  if (m.rows.length < 2) throw new Error('Nenhum valor no período.');
  setTable(m.rows);
  S.sgs = all.map((s) => s.name); S.agg = agg; all.forEach((s) => { S.labels[s.name] = s.label; });
  S.fileName = S.sgs.every((n) => /_\d{1,6}$/.test(n)) ? `Banco Central, SGS ${S.sgs.map((n) => n.split('_').pop()).join(', ')}` : S.sgs.join(', ').slice(0, 60);
  document.dispatchEvent(new Event('slope:base'));
  const e = isEn(), how = (e ? { mean: 'average', last: 'last value', sum: 'sum' } : { mean: 'média', last: 'último valor', sum: 'soma' })[agg], per = (e ? { s: 'week', m: 'month', t: 'quarter', a: 'year' } : { s: 'semana', m: 'mês', t: 'trimestre', a: 'ano' })[m.freq], red = m.reduced.join(', ');
  return e ? `${all.length} series in the dataset, ready for the models. ${num(S.n)} rows.${red ? ` ${red}: ${how} per ${per}.` : ''}` : `${all.length} série(s) na base, prontas para os modelos. ${num(S.n)} linhas.${red ? ` ${red}: ${how} por ${per}.` : ''}`;
}
// Coluna calculada fora do Construtor (preparar.js): entra como dado comum
function addColumn(name, label, values) {
  if (S.cols.length >= MAX_COLS) throw new Error(`Máximo de ${MAX_COLS} colunas.`);
  name = sanitizeName(name, S.cols.length, new Set(S.cols));
  S.cols.push(name); S.data[name] = values; S.types[name] = 'num'; (S.labels ||= {})[name] = label;
  S.base = baseId(); S.epoch++; clearOutputs(); renderAll(); dataLoaded();
  document.dispatchEvent(new Event('slope:base'));
}
// Tira a base; devolve a função que a traz de volta
function resetTable() { const u = undoData(); blankTable(); return u; }
function addSeries(date, got, agg) {
  const cols = got.map((g) => ({ ...g, ...columnFor(S.data[date], g.rows, agg) })), none = cols.find((c) => !c.found);
  if (none) throw new Error(`Série ${none.name.split('_').pop()}: nenhuma data em comum com a base.`);
  if (S.cols.length + cols.filter((c) => !S.cols.includes(c.name)).length > MAX_COLS) throw new Error(`Máximo de ${MAX_COLS} colunas.`);
  cols.forEach((c) => {
    if (!S.cols.includes(c.name)) S.cols.push(c.name);
    S.data[c.name] = c.values; S.types[c.name] = 'num'; S.typed.delete(c.name); (S.labels ||= {})[c.name] = c.label;
  });
  S.sgs = [...new Set([...(S.sgs || []), ...cols.map((c) => c.name)])]; S.base = baseId(); S.epoch++;
  clearOutputs(); renderAll(); dataLoaded();
  const rep = cols.filter((c) => c.repeats).map((c) => c.name).join(', '), gaps = Math.max(...cols.map((c) => S.n - c.found));
  return (isEn() ? `${cols.length} series added by column ${date}.${gaps ? ` Up to ${gaps} rows with no value.` : ''}${rep ? ` ${rep}: value repeated within the period.` : ''}`
    : `${cols.length} série(s) somada(s) à base pela coluna ${date}.${gaps ? ` Até ${gaps} linha(s) sem valor.` : ''}${rep ? ` ${rep}: valor repetido dentro do período.` : ''}`);
}

async function robustRun(kind) {
  const o = $('#eco-robout'); if (!o || !lastRegReq) return;
  const R = lastRegReq; o.innerHTML = '<div class="eco-note">Calculando…</div>';
  try {
    if (kind === 'robust-ar') {
      const r = await api('/iv', { dados: { columns: columnsPayload(R.idents) }, params: { ...R.params, ar: {} } });
      const a = r.ar; if (!a) { o.innerHTML = '<div class="eco-warn">Anderson-Rubin exige uma única variável endógena e ao menos um instrumento.</div>'; return; }
      const seg = a.empty ? 'conjunto vazio (modelo rejeitado para todo β: instrumentos inválidos ou mal-especificação)' : a.set.map((s) => `${s.open_lo ? '(−∞' : '[' + fmt(s.lo, 4)}; ${s.open_hi ? '+∞)' : fmt(s.hi, 4) + ']'}`).join(' ∪ ');
      o.innerHTML = `<div class="eco-kpis"><div class="eco-kpi"><b>AR: H0 coef. = 0</b><span>F = ${fmt(a.f_zero, 2)} · p ${fmtP(a.p_zero)}</span></div><div class="eco-kpi"><b>IC ${fmt(100 * (1 - a.alpha), 0)}% Anderson-Rubin</b><span>${seg}</span></div><div class="eco-kpi"><b>IC Wald (2SLS)</b><span>[${fmt(a.wald_ci[0], 4)}; ${fmt(a.wald_ci[1], 4)}]</span></div></div>
        <div class="eco-note">${a.unbounded ? 'Conjunto ilimitado: com estes instrumentos o coeficiente não é identificado de forma confiável.' : 'Conjunto limitado.'} Se o IC de AR for bem mais largo que o de Wald, os instrumentos são fracos e o IC de Wald é otimista. Variável: ${esc(a.coef)}.</div>`;
    } else {
      const r = await api('/wild', { dados: { columns: columnsPayload(R.idents) }, params: { ...R.params, coef: $('#eco-wb-coef').value, B: Number($('#eco-wb-b').value) || 999 } });
      o.innerHTML = `<div class="eco-kpis"><div class="eco-kpi"><b>Coeficiente</b><span>${esc(r.coef)} = ${fmt(r.estimate, 4)}</span></div><div class="eco-kpi"><b>t (cluster)</b><span>${fmt(r.t, 2)}</span></div><div class="eco-kpi"><b>p-valor assintótico</b><span>${fmtP(r.p_analytic_t)}</span></div><div class="eco-kpi"><b>p-valor t(G−1)</b><span>${fmtP(r.p_t_G1)}</span></div><div class="eco-kpi"><b>p-valor bootstrap wild</b><span>${fmtP(r.p_bootstrap)}</span></div><div class="eco-kpi"><b>Clusters (G) / réplicas</b><span>${r.G} / ${r.B}${r.exact ? ' (exato)' : ''}</span></div></div><div class="eco-note">${esc(r.weights)}. ${esc(r.note)}</div>`;
    }
  } catch (e) { o.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
}

function robustBlockHTML(res, isIV) {
  const hasCl = !!(res.cluster && (Array.isArray(res.cluster) ? res.cluster.length : Object.keys(res.cluster).length));
  if (isIV) {
    return `<details style="margin-top:12px"><summary>Robustez a instrumentos fracos (Anderson-Rubin)</summary><div class="eco-note" style="margin:6px 0">Teste e intervalo de confiança válidos mesmo com instrumentos fracos (uma endógena). Usa o mesmo tipo de erro-padrão do modelo.</div>
      <div class="eco-row"><button class="btn-ghost" data-act="robust-ar">Calcular Anderson-Rubin</button></div><div id="eco-robout"></div></details>`;
  }
  const names = (res.coefs || []).map((c) => c.name).filter((n) => n !== '(Intercept)');
  return `<details style="margin-top:12px"><summary>Robustez: bootstrap wild de clusters (poucos clusters)</summary><div class="eco-note" style="margin:6px 0">${hasCl ? 'Bootstrap restrito com pesos de Rademacher (Cameron-Gelbach-Miller). Com até 12 clusters, enumera todas as combinações (exato). Exige um cluster na fórmula.' : 'Adicione um cluster na fórmula (… | efeitos | cluster) para usar o bootstrap wild.'}</div>
    <div class="eco-row"><label class="f">Coeficiente<select id="eco-wb-coef">${names.map((n) => `<option>${esc(n)}</option>`).join('')}</select></label><label class="f">Réplicas<input id="eco-wb-b" type="text" value="999" style="width:80px"></label><button class="btn-ghost" data-act="robust-wild" style="margin-top:18px" ${hasCl ? '' : 'disabled'}>Calcular bootstrap</button></div><div id="eco-robout"></div></details>`;
}

function ivDiagHTML(res) {
  const alpha = 0.05;
  let h = '<h4 class="eco-h">Diagnósticos de IV</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Teste</th><th>Estatística</th><th>gl</th><th>p-valor</th><th>Leitura</th></tr></thead><tbody>';
  for (const s of res.first_stage) {
    const weak = s.f < 10;
    h += `<tr><td>1º estágio — ${esc(s.endogenous)} (F dos instrumentos excluídos)</td><td>${fmt(s.f, 2)}</td><td>${s.df1}; ${s.df2}</td><td>${fmtP(s.p)}</td><td>${weak ? 'F &lt; 10: instrumentos fracos' : 'F ≥ 10: instrumentos relevantes'}</td></tr>`;
  }
  if (res.wu_hausman) {
    const w = res.wu_hausman;
    h += `<tr><td>Durbin-Wu-Hausman (endogeneidade)</td><td>${fmt(w.f, 2)}</td><td>${w.df1}; ${w.df2}</td><td>${fmtP(w.p)}</td><td>${w.p < alpha ? 'Rejeita exogeneidade: IV é necessário' : 'Não rejeita exogeneidade: OLS pode bastar'}</td></tr>`;
  }
  if (res.overid) {
    const o = res.overid;
    h += `<tr><td>${esc(o.test)} (sobreidentificação)</td><td>${fmt(o.stat, 2)}</td><td>${o.df}</td><td>${fmtP(o.p)}</td><td>${o.p < alpha ? 'Rejeita: ao menos um instrumento é inválido' : 'Não rejeita: instrumentos consistentes entre si'}</td></tr>`;
  } else h += '<tr><td>Sobreidentificação</td><td colspan="4">Modelo exatamente identificado (nº de instrumentos = nº de endógenas): teste não disponível.</td></tr>';
  h += '</tbody></table></div>';
  if (res.weak_instruments) h += '<div class="eco-warn">Instrumentos fracos (F &lt; 10): estimativas de IV podem ter viés e inferência pouco confiável.</div>';
  h += '<details><summary>Coeficientes dos instrumentos no 1º estágio</summary>' + res.first_stage.map((s) =>
    `<div class="eco-note" style="margin-top:8px"><b>${esc(s.endogenous)}</b> · R² ${fmt(s.r2, 3)}</div><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Instrumento</th><th>Coef.</th><th>EP</th><th>t</th><th>p-valor</th></tr></thead><tbody>` +
    s.instruments.map((c) => `<tr><td>${esc(c.name)}</td><td>${fmt(c.coef, 4)}<i class="st">${stars(c.p)}</i></td><td>${fmt(c.se, 4)}</td><td>${fmt(c.t, 2)}</td><td>${fmtP(c.p)}</td></tr>`).join('') +
    '</tbody></table></div>').join('') + '</details>';
  return h;
}

export function modelRecord(res, name, extra = {}) {
  return {
    id: Date.now() + Math.random(), name, formula: res.formula || '', depvar: res.depvar, n: res.n,
    coefs: res.coefs.map((c) => ({ name: c.name, coef: c.coef, se: c.se, p: c.p })),
    r2: res.r2, r2_adj: res.r2_adj, r2_within: res.r2_within,
    ...(res.se_time ? { se_lag: res.se_lag, se_time: res.se_time, se_unit: res.se_unit } : {}), ...(res.family === 're' ? { unit: res.unit } : {}), ...(res.family === 'gmm' ? { unit: res.unit, time: res.time, system: res.system, steps: res.steps, collapse: res.collapse, lag_min: res.lag_min, lag_max: res.lag_max, gmm_endo: lastRegReq?.params.gmm?.endo || [], gmm_pred: lastRegReq?.params.gmm?.pred || [] } : {}), fe: res.fe.map((f) => f.name), cluster: res.cluster.map((c) => c.name), se_type: res.se_type, filter: res.sample?.filter || '', weight: res.sample?.weight || '', panel: res.sample?.panel || null, cuts: res.cuts || null, base: S.base, ...(res.family ? { family: res.family, tau: res.tau, lower: res.lower, upper: res.upper, exposure: res.exposure || '', pseudo_r2: res.pseudo_r2, ll: res.ll } : {}), ...extra,
  };
}
function addModel(res, name, extra) {
  models.push(modelRecord(res, name || `(${models.length + 1})`, extra));
  saveModels(); renderCompare();
  toast(`Modelo adicionado (${models.length} na tabela).`);
}

/* ───────────────────────── DiD e Event Study ───────────────────────── */
function fillDidSelects() {
  const set = (id, list, { blank = null, keep = true } = {}) => {
    const el = $(id); if (!el) return;
    const prev = el.value;
    el.innerHTML = (blank ? `<option value="">${blank}</option>` : '') + list.map((c) => `<option>${esc(c)}</option>`).join('');
    if (keep && list.includes(prev)) el.value = prev;
  };
  const nums = S.cols.filter((c) => S.types[c] === 'num');
  const guess = (re, list, fb = '') => list.find((c) => re.test(c)) || fb;
  const prevOutcome = $('#did-outcome') ? $('#did-outcome').value : '';
  set('#did-outcome', nums); set('#did-unit', S.cols, { blank: '— nenhuma (corte transversal repetido) —' });
  set('#did-time', S.cols); set('#did-treat', S.cols); set('#did-cluster', S.cols, { blank: '— nenhum (usa erros robustos HC1) —' });
  set('#did-controls', S.cols, { keep: false });
  if (S.cols.length) {
    if (!prevOutcome || !nums.includes(prevOutcome)) $('#did-outcome').value = guess(/^y$|resultado|outcome/i, nums, nums[nums.length - 1] || '');
    const u = guess(/^id$|unid|entid|firm|empres|pais|estado/i, S.cols); if (u && !$('#did-unit').value) { $('#did-unit').value = u; }
    const t = guess(/^ano$|year|tempo|time|per[ií]odo|^t$/i, S.cols); if (t) $('#did-time').value = t;
    const tr = guess(/trat|treat|adot|adopt/i, S.cols); if (tr) $('#did-treat').value = tr;
    if (u && !$('#did-cluster').value) $('#did-cluster').value = u;
    if (S.types[$('#did-time').value] === 'num' && !$('#did-period').value) {
      const vals = S.data[$('#did-time').value].filter((v) => v !== null);
      if (vals.length) { const sorted = [...new Set(vals)].sort((a, b) => a - b); $('#did-period').value = String(sorted[Math.floor(sorted.length / 2)]); }
    }
  }
  syncDidMode();
}
function syncDidMode() {
  const adoption = $('#did-mode').value === 'adoption';
  $('#did-period-wrap').style.display = adoption ? 'none' : '';
  $('#did-treat-lbl').textContent = adoption ? 'Coluna com o período de adoção (vazio = nunca tratada)' : 'Variável de tratamento (0/1)';
}

function eventChartConfig(res, light) {
  const css = getComputedStyle(document.documentElement);
  const v = (n, fb) => (css.getPropertyValue(n).trim() || fb);
  const col = light
    ? { txt: '#111', grid: '#ddd', pre: '#4b5563', post: '#c2410c', line: '#111' }
    : { txt: v('--txt', '#ECEDF8'), grid: v('--brd2', '#282944'), pre: v('--x', '#7C83FD'), post: v('--y', '#00D4A0'), line: v('--txt2', '#8987A8') };
  const per = res.event_study.periods.filter((p) => p.coef !== null);
  const pts = per.map((p) => ({ x: p.k, y: p.coef, lo: p.ci_low, hi: p.ci_high, ref: !!p.ref }));
  const lows = pts.map((p) => p.lo), highs = pts.map((p) => p.hi);
  const pad = (Math.max(...highs, 0) - Math.min(...lows, 0)) * 0.08 || 1;
  const whisk = {
    id: 'ecoWhiskers',
    afterDatasetsDraw(chart) {
      const { ctx, scales: { x, y }, chartArea: a } = chart;
      ctx.save();
      const vx = x.getPixelForValue(-0.5);
      ctx.strokeStyle = col.line; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(vx, a.top); ctx.lineTo(vx, a.bottom); ctx.stroke(); ctx.setLineDash([]);
      ctx.lineWidth = 1.6;
      chart.data.datasets[0].data.forEach((d) => {
        const px = x.getPixelForValue(d.x), y1 = y.getPixelForValue(d.lo), y2 = y.getPixelForValue(d.hi);
        ctx.strokeStyle = d.x < 0 ? col.pre : col.post;
        ctx.beginPath(); ctx.moveTo(px, y1); ctx.lineTo(px, y2); ctx.moveTo(px - 4, y1); ctx.lineTo(px + 4, y1); ctx.moveTo(px - 4, y2); ctx.lineTo(px + 4, y2); ctx.stroke();
      });
      ctx.restore();
    },
  };
  return {
    type: 'scatter',
    data: { datasets: [{ label: 'Coeficiente (IC 95%)', data: pts, pointRadius: pts.map((p) => (p.ref ? 6 : 4.5)), pointStyle: pts.map((p) => (p.ref ? 'rectRot' : 'circle')),
      backgroundColor: pts.map((p) => (p.ref ? 'transparent' : (p.x < 0 ? col.pre : col.post))), borderColor: pts.map((p) => (p.x < 0 ? col.pre : col.post)), borderWidth: 2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: light ? false : undefined,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => { const d = c.raw; return `t=${d.x}: ${dec(d.y.toFixed(4))}  [${dec(d.lo.toFixed(4))}; ${dec(d.hi.toFixed(4))}]${d.ref ? ' (referência)' : ''}`; } } } },
      scales: {
        x: { type: 'linear', title: { display: true, text: 'Períodos relativos ao início do tratamento', color: col.txt }, ticks: { stepSize: 1, color: col.txt, precision: 0, callback: (v) => (Number.isInteger(v) ? v : '') }, grid: { color: col.grid }, min: pts[0].x - 0.5, max: pts[pts.length - 1].x + 0.5 },
        y: { type: 'linear', title: { display: true, text: 'Efeito estimado (IC 95%)', color: col.txt }, ticks: { color: col.txt }, min: Math.min(...lows, 0) - pad, max: Math.max(...highs, 0) + pad,
          grid: { color: (c) => (c.tick.value === 0 ? col.line : col.grid), lineWidth: (c) => (c.tick.value === 0 ? 1.8 : 1) } },
      },
    },
    plugins: [whisk],
  };
}

function drawEventChart() {
  if (!lastDid) return;
  if (chartMain) { chartMain.destroy(); chartMain = null; }
  const cv = $('#eco-evchart'); if (!cv || typeof Chart === 'undefined') return;
  chartMain = new Chart(cv, eventChartConfig(lastDid, false));
}

function eventChartPNG(res = lastDid) {
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 700;
  const holder = document.createElement('div'); holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:1200px;height:700px;background:#fff';
  holder.appendChild(cv); document.body.appendChild(holder);
  const ch = new Chart(cv, { ...eventChartConfig(res, true), options: { ...eventChartConfig(res, true).options, responsive: false, devicePixelRatio: 1 } });
  const out = document.createElement('canvas'); out.width = 1200; out.height = 700;
  const g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1200, 700); g.drawImage(cv, 0, 0);
  const url = out.toDataURL('image/png');
  ch.destroy(); holder.remove();
  return url;
}

async function runDid() {
  const out = $('#eco-didout');
  if (!S.cols.length) { toast('Carregue dados primeiro.', 'err'); return; }
  const g = (id) => $(id).value;
  const controls = $$('#did-controls option').filter((o) => o.selected).map((o) => o.value);
  const params = {
    outcome: g('#did-outcome'), unit: g('#did-unit') || null, time: g('#did-time'), treat: g('#did-treat'),
    treatMode: g('#did-mode'), treatPeriod: g('#did-period') === '' ? null : (S.types[g('#did-time')] === 'num' ? Number(g('#did-period').replace(',', '.')) : g('#did-period')),
    ref: Number(g('#did-ref') || -1), minRel: g('#did-min') === '' ? null : Number(g('#did-min')), maxRel: g('#did-max') === '' ? null : Number(g('#did-max')),
    controls, cluster: g('#did-cluster') || null, se: 'hc1',
  };
  const used = [params.outcome, params.unit, params.time, params.treat, params.cluster, ...controls.flatMap(identsOf)].filter(Boolean);
  out.innerHTML = '<div class="eco-note">Estimando…</div>';
  try {
    const res = await api('/did', { dados: { columns: columnsPayload([...new Set(used)]) }, params });
    lastDid = res; lastDid._params = params;
    renderDidResult();
  } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; if (chartMain) { chartMain.destroy(); chartMain = null; } }
}

function renderDidResult() {
  const res = lastDid, out = $('#eco-didout');
  const k = res.did.key, m = res.meta;
  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
  const pre = res.event_study.pre_test;
  let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">🎯</div><span>Efeito médio do tratamento (DiD)</span></div>
    <div class="eco-kpis">${k ? kp('Coeficiente DiD', `${fmt(k.coef, 4)}<i class="st">${stars(k.p)}</i>`) + kp('Erro-padrão', fmt(k.se, 4)) + kp('p-valor', fmtP(k.p)) + kp('IC 95%', `[${fmt(k.ci_low, 3)}; ${fmt(k.ci_high, 3)}]`) : ''}
    ${kp('Observações', m.n.toLocaleString(document.documentElement.lang || 'pt-BR'))}${m.treated_units !== null ? kp('Unidades tratadas / controle', `${m.treated_units} / ${m.control_units}`) : ''}${kp('R²', fmt(res.did.r2, 4))}</div>
    ${m.warnings.map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="eco-row" style="margin-top:10px"><button class="btn-primary" data-act="did-add">Adicionar DiD à tabela comparativa</button></div></div>
    <div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">📉</div><span>Event Study</span></div>
    <div class="eco-note" style="margin:0">Referência: período relativo ${res.event_study.ref}. Pontos com IC 95% ${res.did.se_type.startsWith('cluster') ? '(erros clusterizados)' : '(erros robustos)'}.</div>
    <div class="eco-chartwrap"><canvas id="eco-evchart"></canvas></div>
    <div class="eco-row" style="margin-top:10px"><button class="btn-ghost" data-act="ev-png">Baixar gráfico (PNG)</button><button class="btn-ghost" data-act="ev-csv">Baixar coeficientes (CSV)</button></div>
    ${pre ? `<div class="eco-kpis">${kp('Teste conjunto de pré-tendência (H₀: coef. pré = 0)', `F(${pre.df1}, ${pre.df2}) = ${fmt(pre.f, 2)} · p ${fmtP(pre.p)}`)}</div>
    <div class="eco-note">${pre.p < 0.05 ? '⚠ Rejeita a hipótese de tendências paralelas ao nível de 5%.' : 'Não rejeita tendências paralelas ao nível de 5% (isso não prova a hipótese).'}</div>` : ''}
    <div class="eco-scroll" style="max-height:340px;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Período relativo</th><th>Coef.</th><th>Erro-padrão</th><th>p-valor</th><th>IC 95%</th><th>Obs. tratadas</th></tr></thead><tbody>
    ${res.event_study.periods.map((p) => `<tr><td>${p.k}${p.ref ? ' (ref.)' : ''}</td><td>${p.coef === null ? '–' : fmt(p.coef, 4) + `<i class="st">${stars(p.p)}</i>`}</td><td>${p.ref ? '–' : fmt(p.se, 4)}</td><td>${p.ref ? '–' : fmtP(p.p)}</td><td>${p.coef === null || p.ref ? '–' : `[${fmt(p.ci_low, 4)}; ${fmt(p.ci_high, 4)}]`}</td><td>${p.n_treated_obs}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  out.innerHTML = h; note(out, 'did', res);
  drawEventChart();
}

/* ───────────────────────── tabela multi-modelo ───────────────────────── */
function buildCompareTable(opts = {}) {
  const d = opts.decimals ?? 3;
  const ms = opts.models || models;
  const order = []; const seen = new Set();
  ms.forEach((m) => m.coefs.forEach((c) => { if (!seen.has(c.name)) { seen.add(c.name); order.push(c.name); } }));
  const vars = order.filter((n) => n !== '(Intercept)').concat(order.includes('(Intercept)') ? ['(Intercept)'] : []);
  const label = (n) => (n === '(Intercept)' ? 'Constante' : n);
  const rows = vars.map((n) => ({
    label: label(n),
    coef: ms.map((m) => { const c = m.coefs.find((x) => x.name === n); return c ? `${fmt(c.coef, d)}${stars(c.p)}` : ''; }),
    se: ms.map((m) => { const c = m.coefs.find((x) => x.name === n); return c ? `(${fmt(c.se, d)})` : ''; }),
  }));
  const feNames = [...new Set(ms.flatMap((m) => m.fe))];
  const seLabel = (m) => ({ rdnn: 'Robustos ao viés', ai: 'Abadie-Imbens', sand: 'Robustos', windmeijer: 'Windmeijer', gmm1: 'Robustos', nw: `Newey-West (${m.se_lag})`, dk: `Driscoll-Kraay (${m.se_lag})`, iid: m.family ? 'Clássicos' : 'Homocedásticos', hc1: 'Robustos (HC1)' }[m.se_type] || `Cluster: ${m.cluster.join(', ')}`);
  const anyF = ms.some((m) => m.family || m.label), anyL = ms.some((m) => (!m.family && !m.label) || m.family === 're'), anyP = ms.some((m) => m.pseudo_r2 !== null && m.pseudo_r2 !== undefined), num = (v, k) => (v === null || v === undefined ? '' : fmt(v, k));
  const footer = [
    ...(anyF ? [['Modelo', ...ms.map(famName)]] : []),
    ...feNames.map((f) => [`EF: ${f}`, ...ms.map((m) => (m.fe.includes(f) ? 'Sim' : 'Não'))]),
    ['Erros-padrão', ...ms.map(seLabel)],
    ...(ms.some((m) => m.filter) ? [['Amostra', ...ms.map((m) => m.filter || 'completa')]] : []),
    ...(ms.some((m) => m.weight) ? [['Peso', ...ms.map((m) => m.weight || '–')]] : []),
    ['Observações (N)', ...ms.map((m) => m.n.toLocaleString(document.documentElement.lang || 'pt-BR'))],
    ...(anyL ? [['R²', ...ms.map((m) => num(m.r2, 3))], ['R² ajustado', ...ms.map((m) => num(m.r2_adj, 3))]] : []),
    ...(anyP ? [['Pseudo R²', ...ms.map((m) => num(m.pseudo_r2, 3))], ['Log-verossimilhança', ...ms.map((m) => num(m.ll, 1))]] : []),
  ];
  if (ms.some((m) => m.r2_within !== null && m.r2_within !== undefined)) footer.push(['R² within', ...ms.map((m) => (m.r2_within === null || m.r2_within === undefined ? '' : fmt(m.r2_within, 3)))]);
  return {
    header: ['', ...ms.map((m, i) => m.name || `(${i + 1})`)],
    dep: ['Variável dependente', ...ms.map((m) => m.depvar)],
    rows, footer,
    note: 'Erros-padrão entre parênteses. *** p<0,01; ** p<0,05; * p<0,10.',
  };
}

// Para o relatório: só modelos da base atual, salvo se o usuário pedir todos
function compareForReport(all) {
  const ms = all || !S.cols.length ? models : models.filter((m) => m.base === S.base);
  return ms.length ? ecoBlock('tabela', { models: ms }) + compareHTML(buildCompareTable({ decimals: Number($('#eco-dec')?.value || 3), models: ms })) : '';
}
function compareHTML(t, forFile = false) {
  const cols = t.header.length;
  let h = `<table class="eco-tbl eco-cmp"${forFile ? ' style="border-collapse:collapse;font-family:Georgia,serif;font-size:14px;margin:16px auto"' : ''}><thead><tr>${t.header.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>`;
  h += `<tr>${t.dep.map((x, i) => (i === 0 ? `<td style="font-style:italic;color:var(--txt2)">${esc(x)}</td>` : `<td style="font-style:italic;color:var(--txt2)">${esc(x)}</td>`)).join('')}</tr></thead><tbody>`;
  t.rows.forEach((r) => {
    h += `<tr><td>${esc(r.label)}</td>${r.coef.map((x) => `<td>${esc(x)}</td>`).join('')}</tr><tr class="se"><td></td>${r.se.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`;
  });
  t.footer.forEach((r, i) => { h += `<tr class="${i === 0 ? 'rule' : ''}">${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`; });
  h += `</tbody><tfoot><tr><td colspan="${cols}" style="text-align:left;font-size:11px;color:var(--txt2);padding-top:8px">${esc(t.note)}</td></tr></tfoot></table>`;
  return h;
}

const texEsc = (s) => String(s).replace(/\\/g, '\\textbackslash{}').replace(/([&%$#_{}])/g, '\\$1').replace(/\^/g, '\\textasciicircum{}').replace(/~/g, '\\textasciitilde{}').replace(/²/g, '$^2$').replace(/−/g, '-');
const texStars = (s) => texEsc(s.replace(/\*+$/, '')) + (s.match(/\*+$/) ? `$^{${s.match(/\*+$/)[0]}}$` : '');

function toLatex(t) {
  const m = t.header.length - 1;
  const L = [];
  L.push('% Requer: \\usepackage{booktabs}', '\\begin{table}[htbp]', '\\centering', '\\caption{Resultados das estimações}', `\\begin{tabular}{l${'c'.repeat(m)}}`, '\\toprule');
  L.push(t.header.map((x, i) => (i ? texEsc(x) : '')).join(' & ') + ' \\\\', '\\midrule');
  L.push(t.dep.map((x, i) => texEsc(x)).join(' & ') + ' \\\\', '\\midrule');
  t.rows.forEach((r) => {
    L.push([texEsc(r.label), ...r.coef.map(texStars)].join(' & ') + ' \\\\');
    L.push(['', ...r.se.map(texEsc)].join(' & ') + ' \\\\');
  });
  L.push('\\midrule');
  t.footer.forEach((r) => L.push(r.map((x, i) => (i ? texEsc(x) : texEsc(x))).join(' & ') + ' \\\\'));
  L.push('\\bottomrule', `\\multicolumn{${m + 1}}{l}{\\footnotesize ${texEsc(isEn() ? en('Erros-padrão entre parênteses.') : 'Erros-padrão entre parênteses.')} $^{*}p<0.10$; $^{**}p<0.05$; $^{***}p<0.01$.} \\\\`, '\\end{tabular}', '\\end{table}');
  return L.join('\n');
}

function toAOA(t) {
  const a = [t.header, t.dep];
  t.rows.forEach((r) => { a.push([r.label, ...r.coef]); a.push(['', ...r.se]); });
  t.footer.forEach((r) => a.push(r));
  a.push([t.note]);
  return a;
}
function toCSV(t) {
  // ponto e vírgula com vírgula decimal: o Excel em português lê 1.234 como mil duzentos e trinta e quatro
  const br = (c, r) => (r[0] === 'Observações (N)' ? c : String(c ?? '').replace(/^(\(?-?\d+)\.(\d+)/, '$1,$2'));
  return '\uFEFF' + toAOA(t).map((r) => r.map((x, i) => (i ? br(x, r) : x)).map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
}
function toHTMLFile(t) {
  const css = 'body{font-family:Georgia,serif;background:#fff;color:#111;padding:24px}table{border-collapse:collapse;margin:auto;min-width:420px}th,td{padding:5px 14px;text-align:center}td:first-child,th:first-child{text-align:left}thead tr:first-child th{border-top:2px solid #111;border-bottom:1px solid #111}tr.rule td{border-top:1px solid #111}tr.se td{color:#555;padding-top:0}tfoot td{border-top:2px solid #111;font-size:12px;color:#444;text-align:left}';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Tabela de modelos</title><style>${css}</style></head><body>${compareHTML(t, true).replace(/ style="[^"]*"/g, '').replace(/var\(--[a-z0-9-]+\)/g, '#555')}</body></html>`;
}

function tablePNG(t) {
  const sc = 2, f = '15px Georgia, serif', fi = 'italic 15px Georgia, serif', pad = 18, rowH = 26;
  const m = document.createElement('canvas').getContext('2d');
  const cells = [t.header, t.dep, ...t.rows.flatMap((r) => [[r.label, ...r.coef], ['', ...r.se]]), ...t.footer];
  m.font = f;
  const nc = t.header.length;
  const w = Array.from({ length: nc }, (_, j) => Math.max(...cells.map((r) => m.measureText(String(r[j] ?? '')).width)) + 28);
  const W = Math.ceil(w.reduce((a, b) => a + b, 0) + pad * 2);
  const nrows = cells.length + 2;
  m.font = '12px Georgia, serif';
  const H = pad * 2 + nrows * rowH + 20;
  const cv = document.createElement('canvas'); cv.width = W * sc; cv.height = H * sc;
  const g = cv.getContext('2d'); g.scale(sc, sc);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#111'; g.strokeStyle = '#111'; g.textBaseline = 'middle';
  const rule = (y, lw = 1) => { g.lineWidth = lw; g.beginPath(); g.moveTo(pad, y); g.lineTo(W - pad, y); g.stroke(); };
  let y = pad; rule(y, 1.8);
  const drawRow = (r, font, color = '#111', ru = false) => {
    if (ru) rule(y - 1);
    g.font = font; g.fillStyle = color;
    let x = pad;
    r.forEach((c, j) => { g.textAlign = j === 0 ? 'left' : 'center'; g.fillText(String(c ?? ''), j === 0 ? x + 4 : x + w[j] / 2, y + rowH / 2); x += w[j]; });
    y += rowH;
  };
  drawRow(t.header, f); rule(y); drawRow(t.dep, fi, '#444'); rule(y);
  t.rows.forEach((r) => { drawRow([r.label, ...r.coef], f); drawRow(['', ...r.se], f, '#555'); });
  t.footer.forEach((r, i) => drawRow(r, f, '#111', i === 0));
  rule(y + 2, 1.8);
  g.font = '12px Georgia, serif'; g.fillStyle = '#444'; g.textAlign = 'left'; g.fillText(t.note, pad + 4, y + 16);
  return cv.toDataURL('image/png');
}

function renderCompare() {
  const badge = $('#eco-cmp-count'); if (badge) badge.textContent = models.length ? `(${models.length})` : '';
  const body = $('#eco-cmp-body'); if (!body) return; const accName = $('#eco-tabname')?.value ?? '';
  if (!models.length) { body.innerHTML = '<div class="eco-note">Nenhum modelo salvo ainda. Estime um modelo e clique em "Adicionar à tabela comparativa". Modelos ficam salvos neste navegador.</div>' + `<div style="margin-top:10px">${listBox()}</div>`; return; }
  const d = Number($('#eco-dec')?.value || 3);
  const t = enDeep(buildCompareTable({ decimals: d }));
  body.innerHTML = `<div class="eco-row" style="margin-bottom:10px">${models.map((m, i) => `<div class="eco-modelrow"><span>${i + 1}</span><input type="text" data-mname="${i}" value="${esc(m.name)}" aria-label="Nome do modelo ${i + 1}">${S.cols.length && m.base !== S.base ? '<span class="eco-badge cat">outra base</span>' : ''}<button class="x" data-act="rm-model" data-i="${i}" title="Remover">×</button></div>`).join('')}</div>
    <div class="eco-row" style="margin-bottom:10px"><label class="f" style="flex-direction:row;align-items:center;gap:6px">Casas decimais <select id="eco-dec">${[2, 3, 4].map((x) => `<option ${x === d ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <button class="btn-ghost" data-act="clear-models">Limpar tudo</button></div>
    <div class="eco-scroll" style="max-height:none;padding:8px">${compareHTML(t)}</div>
    <div class="eco-row" style="margin-top:12px">
      <button class="btn-primary" data-act="x-tex">LaTeX (.tex)</button>
      <button class="btn-ghost" data-act="x-tex-copy">Copiar LaTeX</button>
      <button class="btn-ghost" data-act="x-csv">CSV</button>
      <button class="btn-ghost" data-act="x-xlsx">Excel (.xlsx)</button>
      <button class="btn-ghost" data-act="x-html">HTML</button>
      <button class="btn-ghost" data-act="x-png">Imagem (PNG)</button></div>
    <div class="eco-row" style="margin-top:8px"><span class="eco-note" style="margin:0">Reprodutibilidade:</span>
      <button class="btn-ghost" data-act="script-stata">Script Stata (.do)</button>
      <button class="btn-ghost" data-act="script-r">Script R (.R)</button>
      <button class="btn-ghost" data-act="data-csv">Dados (.csv)</button></div>
    <div class="eco-row" style="margin-top:8px"><span class="eco-note" style="margin:0">Conta:</span>
      <input type="text" id="eco-tabname" value="${esc(accName)}" placeholder="Tabela de modelos" style="width:200px" aria-label="Nome da tabela na conta">
      <button class="btn-ghost" data-act="acc-table">Salvar na conta</button>
      <span class="eco-note" style="margin:0">Sem salvar, a tabela fica só neste navegador.</span></div>
    ${listBox()}
    <details><summary>Pré-visualizar código LaTeX</summary><pre>${esc(enLines(toLatex(t)))}</pre></details>`;
  note(body, 'tabela', { models });
}

async function exportCompare(kind) {
  if (!models.length) { toast('Adicione ao menos um modelo.', 'err'); return; }
  const t = enDeep(buildCompareTable({ decimals: Number($('#eco-dec')?.value || 3) }));
  if (kind === 'tex') download('tabela_modelos.tex', enLines(toLatex(t)), 'application/x-tex;charset=utf-8');
  else if (kind === 'tex-copy') {
    const txt = enLines(toLatex(t));
    (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast('LaTeX copiado.')).catch(() => { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('LaTeX copiado.'); });
  } else if (kind === 'csv') download('tabela_modelos.csv', toCSV(t), 'text/csv;charset=utf-8');
  else if (kind === 'xlsx') {
    try { await loadXLSX(); } catch (e) { toast(e.message, 'err'); return; }
    const ws = XLSX.utils.aoa_to_sheet(toAOA(t));
    ws['!cols'] = t.header.map((_, i) => ({ wch: i === 0 ? 22 : 16 }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Modelos');
    XLSX.writeFile(wb, 'tabela_modelos.xlsx');
  } else if (kind === 'html') download('tabela_modelos.html', enHtml(toHTMLFile(t)), 'text/html;charset=utf-8');
  else if (kind === 'png') {
    const url = tablePNG(t); const a = document.createElement('a'); a.href = url; a.download = 'tabela_modelos.png'; document.body.appendChild(a); a.click(); a.remove();
  }
}

/* ───────────────────────── eventos ───────────────────────── */
let ecoMode = 'm';
function setMode(mode) {
  ecoMode = mode === 'a' ? 'a' : 'm';
  $$('#eco-subtabs button').forEach((b) => { b.style.display = b.dataset.g.includes(ecoMode) ? '' : 'none'; });
  const vis = $$('#eco-subtabs button').filter((b) => b.dataset.g.includes(ecoMode)).sort((x, y) => (+x.dataset['o' + ecoMode] || 0) - (+y.dataset['o' + ecoMode] || 0));
  vis.forEach((b, i) => { b.style.order = i; b.querySelector('.n').textContent = `${i + 1} · `; });
  $$('#eco-subtabs [data-lm]').forEach((s) => { s.style.display = ecoMode === 'm' ? '' : 'none'; });
  $$('#eco-subtabs [data-la]').forEach((s) => { s.style.display = ecoMode === 'a' ? '' : 'none'; });
  const ok = $$('#eco-subtabs button').some((b) => b.dataset.sub === subtab && b.dataset.g.includes(ecoMode));
  if (!ok) showSub(ecoMode === 'a' ? 'anti' : 'dados');
  window.dispatchEvent(new CustomEvent('eco-mode', { detail: ecoMode }));
}
window.ecoSetMode = setMode;
// Ferramentas que a maioria não abre: o código vem no primeiro uso (ou com a página parada, em app.js)
const mods = {};
const LAZY = { anti: () => import('./antitruste.js'), dem: () => import('./demanda.js'), mod: () => import('./moderno.js'), mkt: () => import('./mercado.js'), car: () => import('./cartel.js'), geo: () => import('./geo.js'), ent: () => import('./entrada.js'), val: () => import('./validacao.js') };
export const warmTools = async () => { for (const k in LAZY) mods[k] ||= await LAZY[k](); };
async function withMod(name, use) {
  if (!mods[name]) try { mods[name] = await LAZY[name](); } catch (e) { toast(isEn() ? 'Could not load this tool. Check your connection and open it again.' : 'Não foi possível carregar esta ferramenta. Confira a conexão e abra de novo.', 'err'); return; }
  use(mods[name]);
}
function showSub(name) {
  subtab = name;
  $$('#eco-subtabs button').forEach((b) => b.classList.toggle('on', b.dataset.sub === name));
  $$('#panel-econometria .eco-sec').forEach((s) => s.classList.toggle('on', s.dataset.sec === name));
  if (name === 'did') { fillDidSelects(); if (lastDid) drawEventChart(); }
  if (name === 'cmp') renderCompare();
  if (name === 'mkt') withMod('mkt', ({ mountMercado }) => { const r = $('#eco-mkt-root'); mountMercado(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._mkRefresh) r._mkRefresh(); });
  if (name === 'ent') withMod('ent', ({ mountEntrada }) => { mountEntrada($('#eco-ent-root')); });
  if (name === 'geo') withMod('geo', ({ mountGeo }) => { const r = $('#eco-geo-root'); mountGeo(r, { getS: () => S, setTable, toast, download }); if (r._geoRefresh) r._geoRefresh(); });
  if (name === 'car') withMod('car', ({ mountCartel }) => { const r = $('#eco-car-root'); mountCartel(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._caRefresh) r._caRefresh(); });
  if (name === 'val') withMod('val', ({ mountValidacao }) => { mountValidacao($('#eco-val-root')); });
  if (name === 'rel') { const r = $('#eco-rel-root'); mountRelatorio(r, { getS: () => S, download, toast, mode: () => ecoMode, compare: compareForReport, otherModels: () => (S.cols.length ? models.filter((m) => m.base !== S.base).length : 0) }); }
  if (name === 'cau') mountCausal($('#eco-cau-root'), { getS: () => S, api, setTable, columnsPayload, toast, download: (f, t) => download(f, enLines(t), 'text/plain;charset=utf-8'), addModel: (rec) => { models.push({ id: Date.now() + Math.random(), name: `(${models.length + 1})`, filter: '', weight: '', panel: null, cuts: null, base: S.base, ...rec, cluster: rec.cluster.map((c) => c.name) }); saveModels(); renderCompare(); toast(`Modelo adicionado (${models.length} na tabela).`); } });
  if (name === 'mod') withMod('mod', ({ mountModerno }) => { const r = $('#eco-mod-root'); mountModerno(r, { getS: () => S, api, setTable, columnsPayload, toast, download, chartConfig: eventChartConfig, chartPNG: eventChartPNG }); if (r._mdRefresh) r._mdRefresh(); });
  if (name === 'dem') withMod('dem', ({ mountDemanda }) => { const r = $('#eco-dem-root'); mountDemanda(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._dmRefresh) r._dmRefresh(); });
  if (name === 'anti') withMod('anti', ({ mountAntitruste }) => { const r = $('#eco-anti-root'); mountAntitruste(r, () => S); if (r._atRefresh) r._atRefresh(); });
}

// Com coluna de tempo, vai junto slope_t: o índice inteiro que as defasagens dos scripts usam
async function downloadData() {
  let cols = S.cols, data = S.data;
  await varsReady();
  if (B.time) {
    try {
      const r = await api('/transform', { dados: { columns: columnsPayload([...new Set([B.time, B.id].filter(Boolean))]) }, params: { panel: { id: B.id, time: B.time }, index: true } });
      cols = [...S.cols, 'slope_t']; data = { ...S.data, slope_t: r.index };
    } catch (_) { /* tempo repetido ou em texto livre: não há defasagens nestes modelos */ }
  }
  download('dados.csv', dataCSV(cols, data, S.n), 'text/csv;charset=utf-8');
}
function exportScript(lang, list) {
  if (!list.length) { toast('Nenhum modelo.', 'err'); return; }
  if (lang === 'stata') download('slope_modelos.do', enLines(stataCode(list, S.types)), 'text/plain;charset=utf-8');
  else download('slope_modelos.R', enLines(rCode(list, S.types)), 'text/plain;charset=utf-8');
  toast('Script gerado. Baixe também "Dados (.csv)" na tabela comparativa e deixe os dois na mesma pasta.');
}

function onClick(e) {
  const sub = e.target.closest('[data-sub]'); if (sub) { showSub(sub.dataset.sub); return; }
  if (onPostClick(e)) return;
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const act = btn.dataset.act;
  switch (act) {
    case 'example': { const u = undoData(); setTable(exampleData()); toast('Exemplo carregado: 60 unidades × 10 anos; tratamento em 2013.', 'ok', u); break; }
    case 'blank': { const u = undoData(); blankTable(); if (u) toast('Grade em branco.', 'ok', u); break; }
    case 'usepaste': try { setTable(parseDelimited($('#eco-paste').value)); toast(`${S.n} linhas carregadas.`); } catch (er) { toast(er.message, 'err'); } break;
    case 'addrow': S.cols.forEach((c) => S.data[c].push(null)); S.n++; renderData(); dataEdited(); dataChanged(); break;
    case 'addcol': { const nm = sanitizeName('col' + (S.cols.length + 1), S.cols.length, new Set(S.cols)); S.cols.push(nm); S.data[nm] = new Array(S.n).fill(null); S.types[nm] = 'num'; renderAll(); break; }
    case 'estimate': runReg(); break;
    case 'acc-save': if (lastReg) saveModel(btn, modelRecord(lastReg, $('#eco-modelname').value), lastSpec); break;
    case 'acc-update': if (lastReg) updateModel(btn, modelRecord(lastReg, ''), lastSpec); break;
    case 'acc-table': saveTable(btn, $('#eco-tabname').value); break;
    case 'acc-open': case 'acc-del': case 'acc-close': case 'acc-tocmp': onContaClick(act, btn); break;
    case 'addmodel': if (lastReg) addModel(lastReg, $('#eco-modelname').value.trim()); break;
    case 'did': runDid(); break;
    case 'did-add': if (lastDid) { addModel(lastDid.did, `DiD (${models.length + 1})`, { formula: 'did', coefs: lastDid.did.coefs.map((c) => ({ name: c.name === 'did' ? 'DiD (tratado × pós)' : c.name, coef: c.coef, se: c.se, p: c.p })) }); } break;
    case 'ev-png': { const a = document.createElement('a'); a.href = eventChartPNG(); a.download = 'event_study.png'; document.body.appendChild(a); a.click(); a.remove(); break; }
    case 'ev-csv': {
      const rows = [['periodo_relativo', 'coef', 'erro_padrao', 'p_valor', 'ic95_inf', 'ic95_sup', 'referencia']];
      lastDid.event_study.periods.forEach((p) => rows.push([p.k, p.coef, p.se, p.p, p.ci_low, p.ci_high, p.ref ? 1 : 0]));
      download('event_study.csv', '\uFEFF' + rows.map((r) => r.map((x) => (x === null || x === undefined ? '' : String(x).replace('.', ','))).join(';')).join('\r\n'), 'text/csv;charset=utf-8'); break;
    }
    case 'rm-model': models.splice(+btn.dataset.i, 1); saveModels(); renderCompare(); break;
    case 'clear-models': models = []; saveModels(); renderCompare(); break;
    case 'import-official': importOfficial(false); break;
    case 'import-add': importOfficial(true); break;
    case 'imp-code': { const c = btn.dataset.code, l = impCodes(); $('#eco-imp-code').value = (l.includes(c) ? l.filter((x) => x !== c) : [...l, c]).join(', '); markCodes(); break; }
    case 'robust-ar': case 'robust-wild': robustRun(btn.dataset.act); break;
    case 'script-stata-last': case 'script-r-last': if (lastReg) exportScript(btn.dataset.act.includes('stata') ? 'stata' : 'r', [modelRecord(lastReg, 'modelo')]); break;
    case 'script-stata': exportScript('stata', models); break;
    case 'script-r': exportScript('r', models); break;
    case 'data-csv': downloadData(); break;
    case 'x-tex': exportCompare('tex'); break;
    case 'x-tex-copy': exportCompare('tex-copy'); break;
    case 'x-csv': exportCompare('csv'); break;
    case 'x-xlsx': exportCompare('xlsx'); break;
    case 'x-html': exportCompare('html'); break;
    case 'x-png': exportCompare('png'); break;
    default: break;
  }
}

function onChange(e) {
  const t = e.target; onPostChange(e);
  if (t.id === 'eco-imp-code') { markCodes(); return; }
  if (t.id === 'eco-imp-kind') { const u = t.value === 'url'; document.querySelectorAll('.imp-sgs').forEach((x) => { x.style.display = u ? 'none' : ''; }); document.querySelectorAll('.imp-url').forEach((x) => { x.style.display = u ? '' : 'none'; }); return; }
  if (t.id === 'eco-file' && t.files[0]) { importFile(t.files[0]); t.value = ''; return; }
  if (t.dataset && t.dataset.r !== undefined) { setCell(+t.dataset.r, +t.dataset.c, t.value); dataEdited(); dataChanged(); return; }
  if (t.dataset && t.dataset.hc !== undefined) {
    const j = +t.dataset.hc, old = S.cols[j];
    const used = new Set(S.cols.filter((_, i) => i !== j));
    const nn = sanitizeName(t.value, j, used);
    if (nn !== old) {
      S.cols[j] = nn; S.data[nn] = S.data[old]; S.types[nn] = S.types[old]; delete S.data[old]; delete S.types[old];
      if (S.calc.delete(old)) S.calc.add(nn);
      renameInBuilder(old, nn);
      renderAll(); dataChanged();
    } else t.value = old;
    return;
  }
  if (t.id === 'did-mode') syncDidMode();
  else if (t.id === 'did-time') { $('#did-period').value = ''; fillDidSelects(); }
  else if (t.id === 'eco-dec') renderCompare();
  else if (t.dataset && t.dataset.mname !== undefined) { models[+t.dataset.mname].name = t.value; saveModels(); renderCompare(); }
}

/* ───────────────────────── init ───────────────────────── */
function init() {
  const host = document.getElementById('eco-root');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  const st = document.createElement('style'); st.id = 'eco-style'; st.textContent = CSS + POST_CSS + CAUSAL_CSS; document.head.appendChild(st);
  host.innerHTML = skeleton();
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('paste', onGridPaste);
  host.addEventListener('keydown', (e) => {
    onPostKey(e);
    if (e.key === 'Enter' && e.target.id === 'eco-formula') { e.preventDefault(); runReg(); }
  });
  setupPost({ getS: () => S, api, toast, columnsPayload, t: (s, ...a) => a.reduce((x, v, i) => x.replace(`{${i}}`, v), en(s)), addColumns });
  setupBuilder(host, { getS: () => S, api, toast, columnsPayload, onVars: () => { renderData(); renderBuilder(); fillDidSelects(); } });
  setupConta({
    getS: () => S, toast, famName, showSub, t: en, getModels: () => models, tableHTML: (ms) => compareHTML(buildCompareTable({ models: ms })), clear: () => { lastReg = lastRegReq = null; $('#eco-regout').innerHTML = ''; mountPost($('#eco-postout'), null, null); },
    redraw: () => { const b = $('[data-act="acc-update"]'); if (b) b.remove(); },
    addModels: (ms) => {
      const add = ms.filter((m) => !models.some((x) => x.id === m.id));
      models.push(...add); saveModels(); renderCompare();
      toast(add.length ? `${add.length} modelo(s) na tabela comparativa.` : 'Estes modelos já estão na tabela.');
    },
  });
  watchLists(host);
  initHelp(host);
  showSub('dados');
  setMode(ecoMode);
  renderAll();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

// Teste/uso externo
// ── Rascunho (F5): base, modelo montado, aba aberta e campos do Antitruste. Ver rascunho.js ──
const DRAFT_ROOTS = { did: '[data-sec="did"]', mod: '#eco-mod-root', dem: '#eco-dem-root', mkt: '#eco-mkt-root', geo: '#eco-geo-root', ent: '#eco-ent-root', car: '#eco-car-root', cau: '#eco-cau-root', anti: '#eco-anti-root' };
const draftFields = (sel) => $$(`${sel} :is(input, select, textarea)[id]`).filter((e) => e.type !== 'file');
export function ecoDraft() {
  const f = {};
  for (const [sub, sel] of Object.entries(DRAFT_ROOTS)) { const l = draftFields(sel); if (l.length) f[sub] = l.map((e) => [e.id, ['checkbox', 'radio'].includes(e.type) ? e.checked : e.value]); }
  return { data: S.cols.length ? { cols: S.cols, data: S.data, types: S.types, n: S.n, gen: S.gen, base: S.base, labels: S.labels, fileName: S.fileName, sgs: S.sgs, agg: S.agg } : null, b: S.cols.length ? B : null, sub: subtab, mode: ecoMode, f };
}
export function restoreEco(d) {
  if (d.data) {
    Object.assign(S, d.data, { typed: new Set(), epoch: S.epoch + 1 });
    clearOutputs(); resetBuilder(); Object.assign(B, d.b); renderAll();
  }
  for (const [sub, list] of Object.entries(d.f || {})) {
    showSub(sub);
    const diff = () => list.filter(([id, v]) => { const e = document.getElementById(id); return e && (typeof v === 'boolean' ? e.checked : e.value) !== v; });
    // campos que mudam as opções de outros (listas) são reaplicados até estabilizar
    for (let i = 0; i < 3 && diff().length; i++) {
      for (const [id, v] of diff()) {
        const e = document.getElementById(id);
        if (typeof v === 'boolean') e.checked = v; else e.value = v;
        ['input', 'change'].forEach((t) => e.dispatchEvent(new Event(t, { bubbles: true })));
      }
    }
  }
  showSub(d.sub || 'dados'); setMode(d.mode);
  return !!d.data;
}

window.slopeEco = { S, B, createVar, get models() { return models; }, setTable, parseDelimited, runReg, runDid, showSub, exportCompare };

// Reaproveitados pela aba Risco de Crédito
export { parseDelimited, isMiss, toNum, download, readText, numReader, S, SGS, setTable, readTable, undoData, resetTable, fetchSgs, joinSeries, seriesName, addColumn, api };
