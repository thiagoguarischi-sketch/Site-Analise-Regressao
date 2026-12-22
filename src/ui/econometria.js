// Aba "Econometria": dados (CSV/Excel/grade), construtor visual + fórmula sincronizados,
// efeitos fixos, erros-padrão robustos/clusterizados, DiD + Event Study e tabela multi-modelo.
// O cálculo roda no servidor local (/api/econometria/*); este módulo só monta a interface.

import { db } from '../services/supabaseService.js';
import { API_BASE } from '../config/constants.js';
import { mountAntitruste } from './antitruste.js';
import { mountDemanda } from './demanda.js';
import { mountModerno } from './moderno.js';
import { mountMercado } from './mercado.js';
import { mountRelatorio, logRun } from './relatorio.js';
import { mountCartel } from './cartel.js';
import { mountGeo } from './geo.js';
import { mountEntrada } from './entrada.js';
import { initHelp } from './ajuda.js';
import { en, isEn, enDeep, enLines, enHtml, enCsv } from '../core/en.js';
import { mountValidacao } from './validacao.js';
import { stataCode, rCode, dataCSV } from './eco-scripts.js';

/* ───────────────────────── utilidades ───────────────────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FUNCS = new Set(['log', 'ln', 'sqrt', 'sq', 'exp', 'I', 'factor', 'C', 'i']);
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_ROWS = 100000, MAX_COLS = 200, GRID_ROWS = 200, GRID_COLS = 60;

function splitTop(s, ch) {
  const out = []; let depth = 0, cur = '';
  for (const c of s) {
    if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ch && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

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
const fmt = (x, d = 3) => (x === null || x === undefined || !Number.isFinite(x)) ? '–' : x.toFixed(d);
const fmtP = (p) => (p === null || p === undefined || !Number.isFinite(p)) ? '–' : (p < 0.001 ? '<0.001' : p.toFixed(3));
const stars = (p) => (p === null || p === undefined || !Number.isFinite(p)) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '';

function download(filename, content, mime = 'text/plain;charset=utf-8') {
  if (/\.csv$/.test(filename)) content = enCsv(content);
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function toast(msg, kind = 'ok') {
  const el = $('#eco-toast');
  if (!el) return;
  el.textContent = msg; el.className = 'eco-toast show ' + kind;
  clearTimeout(toast._t); toast._t = setTimeout(() => { el.className = 'eco-toast'; }, 3500);
}

/* ───────────────────────── estado ───────────────────────── */
const S = { cols: [], data: {}, types: {}, n: 0, typed: new Set() }; // typed: numéricas que viraram categoria por um valor digitado
const B = { dep: '', terms: [], fe: [], cluster: [], noint: false, se: 'iid' };
let models = loadModels();
let lastRegReq = null, lastReg = null, lastDid = null, chartMain = null, subtab = 'dados', syncing = false;

function loadModels() { try { return JSON.parse(localStorage.getItem('slope_eco_models_v1') || '[]'); } catch (_) { return []; } }
function saveModels() { try { localStorage.setItem('slope_eco_models_v1', JSON.stringify(models)); } catch (_) { /* opcional */ } }

/* ───────────────────────── API (BFF local) ───────────────────────── */
async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  try {
    const { data: { session } } = await db.auth.getSession();
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
  } catch (_) { /* sem sessão (demo): servidor local aceita */ }
  let res;
  try {
    res = await fetch(`${API_BASE}/econometria${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (_) {
    logRun(path, body, false, 'servidor local não respondeu');
    throw new Error('O servidor local não respondeu. Abra o iniciar-slope.bat e recarregue a página.');
  }
  const json = await res.json().catch(() => ({}));
  logRun(path, body, res.ok, res.ok ? '' : (json.error || `HTTP ${res.status}`));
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
  S.cols = cols; S.data = data; S.types = types; S.n = body.length; S.typed = new Set();
  clearOutputs();
  resetBuilder();
  renderAll();
}

// Resultados na tela são dos dados anteriores: saem, para o relatório não os associar aos dados novos (SHA-256)
function clearOutputs() {
  lastReg = lastRegReq = lastDid = null; if (chartMain) { chartMain.destroy(); chartMain = null; }
  ['eco-regout', 'eco-didout', 'at-mk-out', 'dm-out', 'md-did-out', 'md-sc-out', 'ca-out', 'geo-out', 'mk-out'].forEach((id) => { const e = document.getElementById(id); if (e) e.innerHTML = ''; });
}
// CSV salvo pelo Excel em português costuma vir em Windows-1252, não em UTF-8
async function readText(file) {
  const buf = await file.arrayBuffer(), text = new TextDecoder('utf-8').decode(buf);
  return text.includes('\ufffd') ? new TextDecoder('windows-1252').decode(buf) : text;
}

async function importFile(file) {
  try {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      if (typeof XLSX === 'undefined') throw new Error('Leitor de Excel não carregado.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      setTable(XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true }));
    } else {
      setTable(parseDelimited(await readText(file)));
    }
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
  S.n = 20; S.typed = new Set(); clearOutputs();
  resetBuilder(); renderAll();
}

/* ───────────────────────── construtor ⇄ fórmula ───────────────────────── */
function resetBuilder() {
  B.dep = ''; B.terms = []; B.fe = []; B.cluster = []; B.noint = false;
  if (S.cols.length) {
    const nums = S.cols.filter((c) => S.types[c] === 'num');
    const y = nums.find((c) => /^y$|resultado|outcome|dep/i.test(c)) || nums[nums.length - 1];
    B.dep = y || '';
    B.terms = nums.filter((c) => /^x\d*$/i.test(c) && c !== y).slice(0, 4);
  }
}

function formulaFromBuilder() {
  if (!B.dep && !B.terms.length) return '';
  let f = `${B.dep || 'y'} ~ ${B.terms.length ? B.terms.join(' + ') : '1'}${B.noint ? ' - 1' : ''}`;
  if (B.fe.length || B.cluster.length) f += ` | ${B.fe.length ? B.fe.join(' + ') : '0'}`;
  if (B.cluster.length) f += ` | ${B.cluster.join(' + ')}`;
  return f;
}

function parseFormulaClient(str) {
  const parts = splitTop(str, '|').map((s) => s.trim());
  if (parts.length > 3) throw new Error('Use no máximo 3 partes:  y ~ x1 + x2 | efeitos fixos | cluster');
  const tilde = splitTop(parts[0], '~');
  if (tilde.length !== 2) throw new Error('Formato esperado:  y ~ x1 + x2 | efeitos fixos | cluster');
  const dep = tilde[0].trim();
  if (!dep) throw new Error('Falta a variável dependente antes do "~".');
  let noint = false; const terms = [];
  for (const tok of splitTop(tilde[1], '+')) {
    let t = tok.trim(); if (!t) continue;
    const m = t.match(/^(.*?)\s*-\s*1$/);
    if (m) { noint = true; t = m[1].trim(); if (!t) continue; }
    if (t === '0') { noint = true; continue; }
    if (t === '1') continue;
    terms.push(t);
  }
  const list = (s) => (!s || s === '0') ? [] : splitTop(s, '+').map((x) => x.trim()).filter(Boolean);
  return { dep, terms, noint, fe: list(parts[1]), cluster: list(parts[2]) };
}

function identsOf(str) {
  const cleaned = str.replace(/(^|[^\w.])i\./g, '$1');
  return (cleaned.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).filter((x) => !FUNCS.has(x));
}

function onFormulaInput() {
  if (syncing) return;
  const inp = $('#eco-formula'), msg = $('#eco-formula-msg');
  const str = inp.value;
  if (!str.trim()) { msg.textContent = ''; msg.className = 'eco-msg'; return; }
  try {
    const p = parseFormulaClient(str);
    const all = [...identsOf(p.dep), ...p.terms.flatMap(identsOf), ...p.fe, ...p.cluster];
    const unknown = [...new Set(all.filter((x) => !S.cols.includes(x)))];
    B.dep = p.dep; B.terms = p.terms; B.noint = p.noint; B.fe = p.fe; B.cluster = p.cluster;
    renderSlots();
    if (unknown.length) { msg.textContent = `Variável(is) não encontrada(s) nos dados: ${unknown.join(', ')}`; msg.className = 'eco-msg err'; }
    else { msg.textContent = '✓ Fórmula válida — o construtor foi atualizado.'; msg.className = 'eco-msg ok'; }
    syncSE();
  } catch (e) { msg.textContent = e.message; msg.className = 'eco-msg err'; }
}

function builderChanged() {
  syncing = true;
  const inp = $('#eco-formula');
  if (inp) inp.value = formulaFromBuilder();
  syncing = false;
  const msg = $('#eco-formula-msg');
  if (msg) { msg.textContent = ''; msg.className = 'eco-msg'; }
  renderSlots(); syncSE();
}

function syncSE() {
  const sel = $('#eco-se'); if (!sel) return;
  sel.value = B.se;
  sel.disabled = B.cluster.length > 0;
  $('#eco-se-note').textContent = B.cluster.length ? `Cluster em ${B.cluster.length === 1 ? 'uma via' : 'duas vias'} (substitui a opção acima).` : '';
}

function addToSlot(slot, value) {
  value = (value || '').trim();
  if (!value) return;
  if (slot === 'dep') B.dep = value;
  else if (slot === 'terms') { if (!B.terms.includes(value)) B.terms.push(value); }
  else {
    if (!IDENT.test(value) || !S.cols.includes(value)) { toast('Use o nome de uma coluna (sem funções).', 'err'); return; }
    if (slot === 'cluster' && B.cluster.length >= 2 && !B.cluster.includes(value)) { toast('Cluster: no máximo 2 variáveis.', 'err'); return; }
    if (!B[slot].includes(value)) B[slot].push(value);
  }
  builderChanged();
}
function removeFromSlot(slot, value) {
  if (slot === 'dep') B.dep = ''; else B[slot] = B[slot].filter((x) => x !== value);
  builderChanged();
}

/* ───────────────────────── renderização: esqueleto ───────────────────────── */
const CSS = `
.eco{--eco-r:10px;color:var(--txt)}
.eco *{box-sizing:border-box}
.eco-sub{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.eco-sub button{background:var(--bg3);border:1px solid var(--brd2);color:var(--txt2);padding:8px 14px;border-radius:var(--r-md);font-size:13px;cursor:pointer;font-family:inherit}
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
.eco-slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin-top:12px}
.eco-slot{border:1.5px dashed var(--brd2);border-radius:var(--eco-r);padding:10px;background:var(--bg2);transition:border-color .15s,background .15s}
.eco-slot.over{border-color:var(--x);background:rgba(124,131,253,.08)}
.eco-slot-h{font-size:12px;font-weight:600;margin-bottom:8px;color:var(--txt2)}
.eco-add{display:flex;gap:6px;margin-top:8px}.eco-add select,.eco-add input{flex:1}
.eco-add button{padding:6px 10px}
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
`;

function skeleton() {
  return `
<div class="eco">
  <div class="eco-sub" id="eco-subtabs">
    <button data-sub="dados" data-g="ma" data-om="1" data-oa="1"><i class="n"></i>Dados</button>
    <button data-sub="reg" data-g="ma" data-om="2" data-oa="8"><i class="n"></i>Regressão em painel / IV</button>
    <button data-sub="did" data-g="m" data-om="3"><i class="n"></i>DiD e Event Study</button>
    <button data-sub="cmp" data-g="ma" data-om="4" data-oa="10"><i class="n"></i>Tabela comparativa <span id="eco-cmp-count"></span></button>
    <button data-sub="mod" data-g="ma" data-om="5" data-oa="9"><i class="n"></i><span data-lm>DiD moderno e sintético</span><span data-la>Fusões já feitas (DiD / sintético)</span></button>
    <button data-sub="anti" data-g="a" data-oa="2"><i class="n"></i>Concentração e poder de mercado</button>
    <button data-sub="dem" data-g="a" data-oa="3"><i class="n"></i>Demanda e fusão</button>
    <button data-sub="mkt" data-g="a" data-oa="4"><i class="n"></i>Mercado relevante</button>
    <button data-sub="geo" data-g="a" data-oa="5"><i class="n"></i>Mercado geográfico</button>
    <button data-sub="ent" data-g="a" data-oa="6"><i class="n"></i>Entrada e poder de compra</button>
    <button data-sub="car" data-g="a" data-oa="7"><i class="n"></i>Triagem de cartel</button>
    <button data-sub="rel" data-g="ma" data-om="6" data-oa="11"><i class="n"></i>Relatório</button>
    <button data-sub="val" data-g="ma" data-om="7" data-oa="12"><i class="n"></i>Validação e limitações</button>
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
      <details open>
        <summary>Colar da planilha (copie as células com cabeçalho e cole abaixo)</summary>
        <textarea id="eco-paste" placeholder="id&#9;ano&#9;y&#9;x1&#10;1&#9;2010&#9;3,2&#9;0,5"></textarea>
        <div class="eco-row" style="margin-top:6px"><button class="btn-ghost" data-act="usepaste">Usar texto colado</button></div>
      </details>
      <p class="eco-note">Nomes de colunas são ajustados para letras, números e "_" (ex.: "Receita Líquida" → Receita_Liquida). Colunas de texto viram categorias. Células vazias, NA e "." são faltantes.</p>
      <details style="margin-top:10px"><summary>Importar de fonte oficial (BCB, IBGE, ANP, ANAC, dados.gov.br)</summary>
        <div class="eco-note" style="margin:6px 0">O servidor local baixa o arquivo de endereços <b>*.gov.br</b> (https) e carrega na tabela, substituindo os dados atuais. Para ANP/ANAC/dados.gov.br, cole o link direto do CSV ou JSON.</div>
        <div class="eco-grid2">
          <label class="f">Fonte<select id="eco-imp-kind"><option value="sgs">Banco Central — série SGS</option><option value="url">URL direta (CSV/JSON) — inclui IBGE SIDRA, ANP, ANAC</option></select></label>
          <label class="f imp-sgs">Código da série SGS (ex.: 433 = IPCA mensal)<input id="eco-imp-code" type="text" value="433"></label>
          <label class="f imp-sgs">Data inicial (dd/mm/aaaa)<input id="eco-imp-from" type="text" value="01/01/2020"></label>
          <label class="f imp-sgs">Data final (dd/mm/aaaa)<input id="eco-imp-to" type="text" value="31/12/2024"></label>
          <label class="f imp-url" style="grid-column:1/-1;display:none">URL (https://…gov.br/…)<input id="eco-imp-url" type="text" placeholder="https://apisidra.ibge.gov.br/values/t/1737/n1/all/v/2266/p/all"></label>
        </div>
        <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-act="import-official">Baixar e carregar</button></div>
      </details>
      <div id="eco-gridwrap" style="margin-top:10px"></div>
    </div>
  </section>

  <section class="eco-sec" data-sec="reg">
    <div class="card">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🧮</div><span>Construtor de modelo</span></div>
      <div class="eco-note" style="margin:0 0 6px">Arraste as variáveis para as caixas, ou escreva a fórmula direto. Os dois modos ficam sincronizados.</div>
      <div id="eco-palette" class="eco-chips"></div>
      <div class="eco-slots" id="eco-slots"></div>
      <div style="margin-top:14px">
        <label class="f">Fórmula (estilo R/Stata) — <span class="mono">y ~ x1 + x2 | efeitos_fixos | cluster</span>
          <input type="text" id="eco-formula" class="mono" placeholder="y ~ x1 + x2 | id + ano | id" spellcheck="false" autocomplete="off">
        </label>
        <div id="eco-formula-msg" class="eco-msg"></div>
        <details><summary>Sintaxe aceita</summary>
          <div class="eco-note" style="line-height:1.7">
            <span class="mono">x1 + x2</span> variáveis · <span class="mono">log(x)</span>, <span class="mono">sqrt(x)</span>, <span class="mono">sq(x)</span>, <span class="mono">exp(x)</span>, <span class="mono">x^2</span> transformações ·
            <span class="mono">x1:x2</span> interação · <span class="mono">x1*x2</span> = x1 + x2 + x1:x2 · <span class="mono">i.setor</span> dummies de uma variável ·
            colunas de texto viram dummies automaticamente · <span class="mono">- 1</span> remove o intercepto ·
            2ª parte = efeitos fixos (uma ou mais colunas; <span class="mono">0</span> = nenhum) · 3ª parte = cluster (1 ou 2 colunas).
          </div>
        </details>
      </div>
      <div class="eco-row" style="margin-top:12px">
        <label class="f" style="min-width:230px">Erros-padrão
          <select id="eco-se"><option value="iid">Homocedásticos (clássicos)</option><option value="hc1">Robustos (HC1 / White)</option></select>
        </label>
        <label class="f" style="flex-direction:row;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" id="eco-noint"> sem intercepto</label>
        <button class="btn-primary" data-act="estimate" style="margin-top:18px">Estimar modelo</button>
      </div>
      <div id="eco-se-note" class="eco-note"></div>
    </div>
    <div id="eco-regout"></div>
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
  <section class="eco-sec" data-sec="mod"><div id="eco-mod-root"></div></section>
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
  renderData(); renderPalette(); renderSlots(); fillDidSelects();
  const inp = $('#eco-formula'); if (inp) { syncing = true; inp.value = formulaFromBuilder(); syncing = false; }
  syncSE(); renderCompare();
}

function renderData() {
  const info = $('#eco-datainfo'), wrap = $('#eco-gridwrap');
  if (!S.cols.length) { info.textContent = 'Nenhum dado carregado.'; wrap.innerHTML = ''; return; }
  info.textContent = `${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas × ${S.cols.length} colunas`;
  const showC = S.cols.slice(0, GRID_COLS), showR = Math.min(S.n, GRID_ROWS);
  let h = '<div class="eco-scroll"><table class="eco-grid"><thead><tr><th style="width:44px"></th>';
  showC.forEach((c, j) => { h += `<th><input data-hc="${j}" value="${esc(c)}" title="Renomear coluna"><span class="eco-badge ${S.types[c]}">${S.types[c] === 'num' ? 'num' : 'cat'}</span></th>`; });
  h += '</tr></thead><tbody>';
  for (let i = 0; i < showR; i++) {
    h += `<tr><td class="rn">${i + 1}</td>`;
    showC.forEach((c, j) => { const v = S.data[c][i]; h += `<td><input data-r="${i}" data-c="${j}" value="${v === null || v === undefined ? '' : esc(v)}"></td>`; });
    h += '</tr>';
  }
  h += '</tbody></table></div>';
  if (S.n > showR || S.cols.length > showC.length) h += `<div class="eco-note">Prévia: ${showR} de ${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas e ${showC.length} de ${S.cols.length} colunas. Todos os dados são usados na estimação.</div>`;
  h += `<div class="eco-row" style="margin-top:8px"><button class="btn-ghost" data-act="addrow">+ linha</button><button class="btn-ghost" data-act="addcol">+ coluna</button></div>`;
  wrap.innerHTML = h;
}

function setCell(r, c, text) {
  const name = S.cols[c]; if (name === undefined) return;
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
  renderAll();
}

/* ───────────────────────── renderização: construtor ───────────────────────── */
function chip(name, withX, slot) {
  const ty = S.types[name] || (IDENT.test(name) ? '' : 'term');
  return `<span class="eco-chip ${ty === 'num' || ty === 'cat' ? ty : ''}" draggable="${withX ? 'false' : 'true'}" data-col="${esc(name)}">${esc(name)}${ty === 'num' || ty === 'cat' ? `<span class="t">${ty}</span>` : ''}${withX ? `<button data-act="slot-rm" data-slot="${slot}" data-val="${esc(name)}" title="Remover">×</button>` : ''}</span>`;
}
function renderPalette() {
  const el = $('#eco-palette'); if (!el) return;
  el.innerHTML = S.cols.length ? S.cols.map((c) => chip(c, false)).join('') : '<span class="eco-note">Carregue dados na aba "1 · Dados".</span>';
}
function renderSlots() {
  const el = $('#eco-slots'); if (!el) return;
  const opts = (list) => `<option value="">— escolher —</option>` + list.map((c) => `<option>${esc(c)}</option>`).join('');
  const nums = S.cols.filter((c) => S.types[c] === 'num');
  const slot = (key, title, items, selectList, extra = '') => `
    <div class="eco-slot" data-slot="${key}"><div class="eco-slot-h">${title}</div>
      <div class="eco-chips">${items.map((x) => chip(x, true, key)).join('') || '<span class="eco-note" style="margin:0">solte aqui</span>'}</div>
      <div class="eco-add"><select data-sel="${key}">${opts(selectList)}</select><button class="btn-ghost" data-act="slot-add" data-slot="${key}">+</button></div>${extra}</div>`;
  el.innerHTML =
    slot('dep', 'Dependente (Y)', B.dep ? [B.dep] : [], nums) +
    slot('terms', 'Independentes (X) e controles', B.terms, S.cols,
      `<div class="eco-add"><input type="text" data-term placeholder="termo livre: log(x1), x1*x2, i.setor"><button class="btn-ghost" data-act="term-add">+</button></div>
       <div class="eco-add" title="Variável instrumental (2SLS): endógena ~ instrumentos"><select data-iv-endo>${opts(nums)}</select><input type="text" data-iv-inst placeholder="instrumentos: z1, z2"><button class="btn-ghost" data-act="iv-add">+ IV</button></div>`) +
    slot('fe', 'Efeitos fixos (absorvidos)', B.fe, S.cols) +
    slot('cluster', 'Cluster dos erros-padrão (até 2)', B.cluster, S.cols);
  const nb = $('#eco-noint'); if (nb) nb.checked = B.noint;
}

/* ───────────────────────── estimação: regressão em painel ───────────────────────── */
function modelSummaryHTML(res) {
  const seLbl = { iid: 'homocedásticos', hc1: 'robustos HC1', cluster: 'cluster (1 via)', cluster2: 'cluster (2 vias)' }[res.se_type] || res.se_type;
  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
  let h = '<div class="eco-kpis">' +
    kp('Observações (N)', res.n.toLocaleString(document.documentElement.lang || 'pt-BR')) +
    kp('R²', fmt(res.r2, 4)) + kp('R² ajustado', fmt(res.r2_adj, 4)) +
    (res.r2_within !== null ? kp('R² within', fmt(res.r2_within, 4)) : '') +
    (res.f_stat !== null ? kp('F (Wald conjunto)', `${fmt(res.f_stat, 2)} <small>p ${fmtP(res.f_p)}</small>`) : '') +
    kp('Erro-padrão', seLbl) +
    (res.fe.length ? kp('Efeitos fixos', res.fe.map((f) => `${f.name} (${f.levels})`).join(' + ')) : '') +
    (res.cluster.length ? kp('Clusters', res.cluster.map((c) => `${c.name} (${c.groups})`).join(' × ')) : '') +
    kp('σ residual', fmt(res.sigma, 4)) +
    (res.bp_test ? kp('Breusch-Pagan', `${fmt(res.bp_test.lm, 2)} <small>gl ${res.bp_test.df} · p ${fmtP(res.bp_test.p)}</small>`) : '') + '</div>';
  const w = [];
  if (res.missing_dropped) w.push(`${res.missing_dropped} linha(s) com valor faltante foram removidas.`);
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
  return h + '</tbody></table></div><div class="eco-note">*** p&lt;0.01 · ** p&lt;0.05 · * p&lt;0.10</div>';
}

async function runReg() {
  const out = $('#eco-regout');
  const formula = $('#eco-formula').value.trim();
  if (!S.cols.length) { toast('Carregue dados primeiro.', 'err'); return; }
  if (!formula) { toast('Monte o modelo ou escreva a fórmula.', 'err'); return; }
  const idents = [...new Set(formula.split('|').flatMap((part, k) => (k === 0 ? identsOf(part) : identsOf(part))))].filter((x) => S.cols.includes(x));
  out.innerHTML = '<div class="eco-note">Estimando…</div>';
  try {
    // (log(p) ~ z) também é IV: procura um "~" dentro de parênteses nos termos
    const rhs = splitTop(splitTop(formula, '|')[0], '~').slice(1).join('~');
    const isIV = splitTop(rhs, '+').some((t) => { t = t.trim(); return t.startsWith('(') && t.endsWith(')') && splitTop(t.slice(1, -1), '~').length === 2; });
    const res = await api(isIV ? '/iv' : '/estimate', { dados: { columns: columnsPayload(idents) }, params: { formula, se: $('#eco-se').value } });
    lastReg = res; lastRegReq = { idents, formula, se: $('#eco-se').value, isIV };
    const endoSet = new Set(res.endogenous || []);
    out.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span>${isIV ? 'IV / 2SLS' : 'Resultado'} — <span class="mono">${esc(res.formula)}</span></span></div>
      ${modelSummaryHTML(res)}${coefTableHTML(res, (n) => n + (endoSet.has(n) ? ' (endógena)' : ''))}${isIV ? ivDiagHTML(res) : ''}
      <div class="eco-row" style="margin-top:12px">
        <input type="text" id="eco-modelname" value="(${models.length + 1})" style="width:160px" aria-label="Nome do modelo">
        <button class="btn-primary" data-act="addmodel">Adicionar à tabela comparativa</button>
        <button class="btn-ghost" data-act="script-stata-last">Script Stata</button>
        <button class="btn-ghost" data-act="script-r-last">Script R</button></div>
      ${robustBlockHTML(res, isIV)}</div>`;
  } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
}

async function importOfficial() {
  const kind = $('#eco-imp-kind').value;
  const params = kind === 'sgs' ? { preset: 'sgs', code: $('#eco-imp-code').value, from: $('#eco-imp-from').value.trim(), to: $('#eco-imp-to').value.trim() } : { url: $('#eco-imp-url').value.trim() };
  toast('Baixando…');
  try {
    const r = await api('/import-url', { params });
    setTable(r.kind === 'rows' ? r.rows : parseDelimited(r.text));
    toast(`Importado de ${r.host} (${(r.bytes / 1024).toFixed(0)} KB): ${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas, ${S.cols.length} colunas.`);
  } catch (err) { toast(err.message, 'err'); }
}

async function robustRun(kind) {
  const o = $('#eco-robout'); if (!o || !lastRegReq) return;
  const R = lastRegReq; o.innerHTML = '<div class="eco-note">Calculando…</div>';
  try {
    if (kind === 'robust-ar') {
      const r = await api('/iv', { dados: { columns: columnsPayload(R.idents) }, params: { formula: R.formula, se: R.se, ar: {} } });
      const a = r.ar; if (!a) { o.innerHTML = '<div class="eco-warn">Anderson-Rubin exige uma única variável endógena e ao menos um instrumento.</div>'; return; }
      const seg = a.empty ? 'conjunto vazio (modelo rejeitado para todo β: instrumentos inválidos ou mal-especificação)' : a.set.map((s) => `${s.open_lo ? '(−∞' : '[' + fmt(s.lo, 4)}; ${s.open_hi ? '+∞)' : fmt(s.hi, 4) + ']'}`).join(' ∪ ');
      o.innerHTML = `<div class="eco-kpis"><div class="eco-kpi"><b>AR: H0 coef. = 0</b><span>F = ${fmt(a.f_zero, 2)} · p ${fmtP(a.p_zero)}</span></div><div class="eco-kpi"><b>IC ${fmt(100 * (1 - a.alpha), 0)}% Anderson-Rubin</b><span>${seg}</span></div><div class="eco-kpi"><b>IC Wald (2SLS)</b><span>[${fmt(a.wald_ci[0], 4)}; ${fmt(a.wald_ci[1], 4)}]</span></div></div>
        <div class="eco-note">${a.unbounded ? 'Conjunto ilimitado: com estes instrumentos o coeficiente não é identificado de forma confiável.' : 'Conjunto limitado.'} Se o IC de AR for bem mais largo que o de Wald, os instrumentos são fracos e o IC de Wald é otimista. Variável: ${esc(a.coef)}.</div>`;
    } else {
      const r = await api('/wild', { dados: { columns: columnsPayload(R.idents) }, params: { formula: R.formula, coef: $('#eco-wb-coef').value, B: Number($('#eco-wb-b').value) || 999 } });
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

function modelRecord(res, name, extra = {}) {
  return {
    id: Date.now() + Math.random(), name, formula: res.formula || '', depvar: res.depvar, n: res.n,
    coefs: res.coefs.map((c) => ({ name: c.name, coef: c.coef, se: c.se, p: c.p })),
    r2: res.r2, r2_adj: res.r2_adj, r2_within: res.r2_within,
    fe: res.fe.map((f) => f.name), cluster: res.cluster.map((c) => c.name), se_type: res.se_type, ...extra,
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
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => { const d = c.raw; return `t=${d.x}: ${d.y.toFixed(4)}  [${d.lo.toFixed(4)}; ${d.hi.toFixed(4)}]${d.ref ? ' (referência)' : ''}`; } } } },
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
  out.innerHTML = h;
  drawEventChart();
}

/* ───────────────────────── tabela multi-modelo ───────────────────────── */
function buildCompareTable(opts = {}) {
  const d = opts.decimals ?? 3;
  const ms = models;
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
  const seLabel = (m) => ({ iid: 'Homocedásticos', hc1: 'Robustos (HC1)' }[m.se_type] || `Cluster: ${m.cluster.join(', ')}`);
  const footer = [
    ...feNames.map((f) => [`EF: ${f}`, ...ms.map((m) => (m.fe.includes(f) ? 'Sim' : 'Não'))]),
    ['Erros-padrão', ...ms.map(seLabel)],
    ['Observações (N)', ...ms.map((m) => m.n.toLocaleString(document.documentElement.lang || 'pt-BR'))],
    ['R²', ...ms.map((m) => fmt(m.r2, 3))],
    ['R² ajustado', ...ms.map((m) => fmt(m.r2_adj, 3))],
  ];
  if (ms.some((m) => m.r2_within !== null && m.r2_within !== undefined)) footer.push(['R² within', ...ms.map((m) => (m.r2_within === null || m.r2_within === undefined ? '' : fmt(m.r2_within, 3)))]);
  return {
    header: ['', ...ms.map((m, i) => m.name || `(${i + 1})`)],
    dep: ['Variável dependente', ...ms.map((m) => m.depvar)],
    rows, footer,
    note: 'Erros-padrão entre parênteses. *** p<0.01; ** p<0.05; * p<0.10.',
  };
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
  const body = $('#eco-cmp-body'); if (!body) return;
  if (!models.length) { body.innerHTML = '<div class="eco-note">Nenhum modelo salvo ainda. Estime um modelo e clique em "Adicionar à tabela comparativa". Modelos ficam salvos neste navegador.</div>'; return; }
  const d = Number($('#eco-dec')?.value || 3);
  const t = enDeep(buildCompareTable({ decimals: d }));
  body.innerHTML = `<div class="eco-row" style="margin-bottom:10px">${models.map((m, i) => `<div class="eco-modelrow"><span>${i + 1}</span><input type="text" data-mname="${i}" value="${esc(m.name)}" aria-label="Nome do modelo ${i + 1}"><button class="x" data-act="rm-model" data-i="${i}" title="Remover">×</button></div>`).join('')}</div>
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
    <details><summary>Pré-visualizar código LaTeX</summary><pre>${esc(enLines(toLatex(t)))}</pre></details>`;
}

function exportCompare(kind) {
  if (!models.length) { toast('Adicione ao menos um modelo.', 'err'); return; }
  const t = enDeep(buildCompareTable({ decimals: Number($('#eco-dec')?.value || 3) }));
  if (kind === 'tex') download('tabela_modelos.tex', enLines(toLatex(t)), 'application/x-tex;charset=utf-8');
  else if (kind === 'tex-copy') {
    const txt = enLines(toLatex(t));
    (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast('LaTeX copiado.')).catch(() => { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('LaTeX copiado.'); });
  } else if (kind === 'csv') download('tabela_modelos.csv', toCSV(t), 'text/csv;charset=utf-8');
  else if (kind === 'xlsx') {
    if (typeof XLSX === 'undefined') { toast('Exportador Excel indisponível.', 'err'); return; }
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
function showSub(name) {
  subtab = name;
  $$('#eco-subtabs button').forEach((b) => b.classList.toggle('on', b.dataset.sub === name));
  $$('#panel-econometria .eco-sec').forEach((s) => s.classList.toggle('on', s.dataset.sec === name));
  if (name === 'did') { fillDidSelects(); if (lastDid) drawEventChart(); }
  if (name === 'cmp') renderCompare();
  if (name === 'mkt') { const r = $('#eco-mkt-root'); mountMercado(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._mkRefresh) r._mkRefresh(); }
  if (name === 'ent') { mountEntrada($('#eco-ent-root')); }
  if (name === 'geo') { const r = $('#eco-geo-root'); mountGeo(r, { getS: () => S, setTable, toast, download }); if (r._geoRefresh) r._geoRefresh(); }
  if (name === 'car') { const r = $('#eco-car-root'); mountCartel(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._caRefresh) r._caRefresh(); }
  if (name === 'val') mountValidacao($('#eco-val-root'));
  if (name === 'rel') { const r = $('#eco-rel-root'); mountRelatorio(r, { getS: () => S, download, toast }); }
  if (name === 'mod') { const r = $('#eco-mod-root'); mountModerno(r, { getS: () => S, api, setTable, columnsPayload, toast, download, chartConfig: eventChartConfig, chartPNG: eventChartPNG }); if (r._mdRefresh) r._mdRefresh(); }
  if (name === 'dem') { const r = $('#eco-dem-root'); mountDemanda(r, { getS: () => S, api, setTable, columnsPayload, toast }); if (r._dmRefresh) r._dmRefresh(); }
  if (name === 'anti') { const r = $('#eco-anti-root'); mountAntitruste(r, () => S); if (r._atRefresh) r._atRefresh(); }
}

function exportScript(lang, list) {
  if (!list.length) { toast('Nenhum modelo.', 'err'); return; }
  if (lang === 'stata') download('slope_modelos.do', stataCode(list, S.types), 'text/plain;charset=utf-8');
  else download('slope_modelos.R', rCode(list), 'text/plain;charset=utf-8');
  toast('Script gerado. Baixe também "Dados (.csv)" na tabela comparativa e deixe os dois na mesma pasta.');
}

function onClick(e) {
  const sub = e.target.closest('[data-sub]'); if (sub) { showSub(sub.dataset.sub); return; }
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const act = btn.dataset.act;
  switch (act) {
    case 'example': setTable(exampleData()); toast('Exemplo carregado: 60 unidades × 10 anos; tratamento em 2013.'); break;
    case 'blank': blankTable(); break;
    case 'usepaste': try { setTable(parseDelimited($('#eco-paste').value)); toast(`${S.n} linhas carregadas.`); } catch (er) { toast(er.message, 'err'); } break;
    case 'addrow': S.cols.forEach((c) => S.data[c].push(null)); S.n++; renderData(); break;
    case 'addcol': { const nm = sanitizeName('col' + (S.cols.length + 1), S.cols.length, new Set(S.cols)); S.cols.push(nm); S.data[nm] = new Array(S.n).fill(null); S.types[nm] = 'num'; renderAll(); break; }
    case 'slot-add': { const sel = $(`select[data-sel="${btn.dataset.slot}"]`); addToSlot(btn.dataset.slot, sel.value); break; }
    case 'term-add': { const inp = $('input[data-term]'); addToSlot('terms', inp.value); inp.value = ''; break; }
    case 'iv-add': {
      const en = $('select[data-iv-endo]').value, inst = $('input[data-iv-inst]').value.split(/[,+\s]+/).filter(Boolean);
      if (!en || !inst.length) { toast('Escolha a endógena e informe os instrumentos.', 'err'); break; }
      addToSlot('terms', `(${en} ~ ${inst.join(' + ')})`); $('input[data-iv-inst]').value = ''; break;
    }
    case 'slot-rm': removeFromSlot(btn.dataset.slot, btn.dataset.val); break;
    case 'estimate': runReg(); break;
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
    case 'import-official': importOfficial(); break;
    case 'robust-ar': case 'robust-wild': robustRun(btn.dataset.act); break;
    case 'script-stata-last': case 'script-r-last': if (lastReg) exportScript(btn.dataset.act.includes('stata') ? 'stata' : 'r', [modelRecord(lastReg, 'modelo')]); break;
    case 'script-stata': exportScript('stata', models); break;
    case 'script-r': exportScript('r', models); break;
    case 'data-csv': download('dados.csv', dataCSV(S.cols, S.data, S.n), 'text/csv;charset=utf-8'); break;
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
  const t = e.target;
  if (t.id === 'eco-imp-kind') { const u = t.value === 'url'; document.querySelectorAll('.imp-sgs').forEach((x) => { x.style.display = u ? 'none' : ''; }); document.querySelectorAll('.imp-url').forEach((x) => { x.style.display = u ? '' : 'none'; }); return; }
  if (t.id === 'eco-file' && t.files[0]) { importFile(t.files[0]); t.value = ''; return; }
  if (t.dataset && t.dataset.r !== undefined) { setCell(+t.dataset.r, +t.dataset.c, t.value); return; }
  if (t.dataset && t.dataset.hc !== undefined) {
    const j = +t.dataset.hc, old = S.cols[j];
    const used = new Set(S.cols.filter((_, i) => i !== j));
    const nn = sanitizeName(t.value, j, used);
    if (nn !== old) {
      S.cols[j] = nn; S.data[nn] = S.data[old]; S.types[nn] = S.types[old]; delete S.data[old]; delete S.types[old];
      const re = new RegExp(`(?<![\\w])${old}(?![\\w(])`, 'g'); // também dentro de log(x), i.x e x1*x2
      B.dep = B.dep.replace(re, nn); ['terms', 'fe', 'cluster'].forEach((k) => { B[k] = B[k].map((x) => x.replace(re, nn)); });
      renderAll();
    } else t.value = old;
    return;
  }
  if (t.id === 'eco-se') B.se = t.value;
  else if (t.id === 'eco-noint') { B.noint = t.checked; builderChanged(); }
  else if (t.id === 'did-mode') syncDidMode();
  else if (t.id === 'did-time') { $('#did-period').value = ''; fillDidSelects(); }
  else if (t.id === 'eco-dec') renderCompare();
  else if (t.dataset && t.dataset.mname !== undefined) { models[+t.dataset.mname].name = t.value; saveModels(); renderCompare(); }
}

function setupDnD(root) {
  root.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.eco-chip'); if (!c || !c.draggable) return;
    e.dataTransfer.setData('text/plain', c.dataset.col); e.dataTransfer.effectAllowed = 'copy';
  });
  root.addEventListener('dragover', (e) => { const s = e.target.closest('.eco-slot'); if (s) { e.preventDefault(); s.classList.add('over'); } });
  root.addEventListener('dragleave', (e) => { const s = e.target.closest('.eco-slot'); if (s) s.classList.remove('over'); });
  root.addEventListener('drop', (e) => {
    const s = e.target.closest('.eco-slot'); if (!s) return;
    e.preventDefault(); s.classList.remove('over');
    addToSlot(s.dataset.slot, e.dataTransfer.getData('text/plain'));
  });
}

/* ───────────────────────── init ───────────────────────── */
function init() {
  const host = document.getElementById('eco-root');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  const st = document.createElement('style'); st.id = 'eco-style'; st.textContent = CSS; document.head.appendChild(st);
  host.innerHTML = skeleton();
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('paste', onGridPaste);
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input[data-term]')) { e.preventDefault(); addToSlot('terms', e.target.value); e.target.value = ''; }
    if (e.key === 'Enter' && e.target.id === 'eco-formula') { e.preventDefault(); runReg(); }
  });
  $('#eco-formula').addEventListener('input', onFormulaInput);
  setupDnD(host);
  initHelp(host);
  showSub('dados');
  setMode(ecoMode);
  renderAll();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

// Teste/uso externo
window.slopeEco = { S, B, get models() { return models; }, setTable, parseDelimited, runReg, runDid, showSub, exportCompare };

// Reaproveitados pela aba Risco de Crédito
export { parseDelimited, isMiss, toNum, download, readText, numReader };
