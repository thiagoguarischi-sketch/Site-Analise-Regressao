// Uma base para todos os modelos: a mesma do Construtor (slopeEco.S). Cada regressão ganha uma barra para escolher as
// colunas e preencher a tabela. Também cuida do colar do Excel direto nas tabelas.
import { S, setTable, readTable } from './econometria.js';
import { TABLES, fillRows } from './rascunho.js';
import { showToast } from './notifications.js';
import { columnNumber } from '../core/validation.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
const MAX = 5000, MAXV = 8; // limites do cálculo das sete regressões
const PRE = { nova: '', polinomial: 'po-', quantilica: 'qr-', regularizada: 'rr-', serie: 'st-', multipla: 'm-', logistica: 'lg-' };
const NAME = { nova: 'analysis-name' };
const pick = { y: '', xs: [], time: '', one: '', name: '' }; // a escolha acompanha a pessoa de aba em aba
let epoch = -1;

const label = c => S.labels?.[c] || c;
const nums = () => S.cols.filter(c => S.types[c] === 'num');
const hasBase = () => S.cols.some(c => S.data[c]?.some(v => v !== null && v !== '')); // "Nova tabela" do Construtor nasce vazia
const levels = c => { const u = new Set(); for (const v of S.data[c]) { if (v !== null && v !== '') u.add(v); if (u.size > 2) return null; } return u.size === 2 ? [...u] : null; };
const isVar = () => $('st-var-data-card').style.display !== 'none';
const YES = /^(1|sim|yes|true|verdadeiro)$/i;
const TIME = /^(ano|year|data|date|m[eê]s|month|trimestre|quarter|semana|week|dia|day|tempo|time|per[ií]odo|period|t)$/i;

function guess() {
  epoch = S.epoch;
  const n = nums();
  pick.time = S.cols.find(c => TIME.test(c)) || '';
  const free = n.filter(c => c !== pick.time && !/^id$|^id_|_id$/i.test(c)), pool = free.length > 1 ? free : n;
  pick.y = pool.find(c => /^y$|resultado|outcome/i.test(c)) || pool[pool.length - 1] || '';
  pick.xs = pool.filter(c => c !== pick.y).slice(0, 1);
  pick.one = '';
}

/* ───────── barra ───────── */
const opts = (list, sel, none) => (none ? `<option value="">${none}</option>` : '') + list.map(c => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(label(c))}</option>`).join('');
const field = (t, html) => `<label class="base-f"><span>${t}</span>${html}</label>`;
const checks = (list, on) => `<div class="base-x" role="group">${list.map(c => `<button type="button" class="base-chip${on.includes(c) ? ' on' : ''}" aria-pressed="${on.includes(c)}" data-b="x" data-c="${esc(c)}">${esc(label(c))}</button>`).join('')}</div>`;

export function renderBase(panel) {
  if (!TABLES[panel]) return;
  let bar = $(`base-${panel}`);
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'card base-bar'; bar.id = `base-${panel}`; bar.dataset.panel = panel;
    $(`panel-${panel}`).prepend(bar);
    bar.addEventListener('click', onClick); bar.addEventListener('change', onChange);
  }
  const has = hasBase(), open = bar.querySelector('details')?.open;
  if (has && epoch !== S.epoch) guess();
  const load = `<button type="button" class="btn-ghost" data-b="file">${has ? L('Trocar arquivo', 'Change file') : L('📂 Carregar Excel ou CSV', '📂 Load Excel or CSV')}</button>`;
  const paste = `<details${open ? ' open' : ''}><summary>${L('Colar do Excel', 'Paste from Excel')}</summary>
    <textarea data-b="text" rows="4" spellcheck="false" placeholder="${L('Copie as células com o cabeçalho e cole aqui', 'Copy the cells including the header and paste here')}"></textarea>
    <button type="button" class="btn-ghost" data-b="paste">${L('Usar como base', 'Use as dataset')}</button></details>`;
  if (!has) {
    bar.innerHTML = `<div class="base-top"><b>${L('Uma base para todos os modelos', 'One dataset for every model')}</b><span>${L('Carregue uma vez e use em qualquer aba. Ou cole direto na tabela abaixo.', 'Load once and use in any tab. Or paste straight into the table below.')}</span></div>
      <div class="base-row">${load}</div>${paste}`;
    return;
  }
  const n = nums(), two = panel === 'logistica' ? S.cols.filter(levels) : [], multi = ['multipla', 'logistica'].includes(panel) || (panel === 'serie' && isVar());
  let f = '';
  if (panel === 'serie') f += field(L('Período', 'Period'), `<select data-b="time">${opts(S.cols, pick.time, L('número da linha', 'row number'))}</select>`);
  if (panel === 'logistica') {
    const yes = two.filter(c => levels(c).some(v => YES.test(String(v)))), y = two.includes(pick.y) ? pick.y : yes[0] || two[0], lv = y ? levels(y) : [];
    if (y) {
      const one = lv.map(String).includes(pick.one) ? pick.one : String(lv.find(v => YES.test(String(v))) ?? lv[1]);
      pick.y = y; pick.one = one;
      f += field('Y', `<select data-b="y">${opts(two, y)}</select>`) + field(L('Y = 1 quando', 'Y = 1 when'), `<select data-b="one">${lv.map(v => `<option${String(v) === one ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`);
    }
  } else if (!(panel === 'serie' && isVar())) {
    if (!n.includes(pick.y)) pick.y = n[n.length - 1] || '';
    f += field(panel === 'serie' ? L('Valor', 'Value') : 'Y', `<select data-b="y">${opts(n, pick.y)}</select>`);
  }
  const free = n.filter(c => (panel === 'serie' ? c !== pick.time : c !== pick.y));
  pick.xs = pick.xs.filter(c => n.includes(c));
  if (multi) f += `<div class="base-f base-wide"><span>${panel === 'serie' ? L(`Séries (2 a ${MAXV})`, `Series (2 to ${MAXV})`) : L(`X (até ${MAXV})`, `X (up to ${MAXV})`)}</span>${checks(free, pick.xs)}</div>`;
  else if (panel !== 'serie') f += field('X', `<select data-b="x1">${opts(free, free.includes(pick.xs[0]) ? pick.xs[0] : free[0])}</select>`);
  const msg = panel === 'logistica' && !two.length ? L('Nenhuma coluna tem só dois valores. A logística precisa de um Y assim.', 'No column has exactly two values. Logistic regression needs such a Y.') : n.length < (panel === 'serie' && !isVar() ? 1 : 2) && panel !== 'logistica' ? L('A base tem poucas colunas numéricas para este modelo.', 'The dataset has too few numeric columns for this model.') : '';
  bar.innerHTML = `<div class="base-top"><b>${L('Base', 'Dataset')}: ${esc(pick.name || S.fileName || L('dados do Construtor', 'Builder data'))}</b><span>${S.n.toLocaleString(document.documentElement.lang)} ${L('linhas', 'rows')} × ${S.cols.length} ${L('colunas', 'columns')}</span></div>
    ${msg ? `<div class="base-msg">${msg}</div>` : `<div class="base-fields">${f}</div>`}
    <div class="base-row">${msg ? '' : `<button type="button" class="btn-primary" data-b="use">${L('Preencher tabela', 'Fill table')}</button>`}${load}</div>${paste}`;
}
function onChange(e) {
  const k = e.target.dataset.b, v = e.target.value, panel = e.currentTarget.dataset.panel;
  if (k === 'y') { pick.y = v; pick.one = ''; pick.xs = pick.xs.filter(c => c !== v); }
  else if (k === 'x1') { pick.xs = [v]; return; } else if (k === 'one') { pick.one = v; return; } else if (k === 'time') pick.time = v; else return;
  renderBase(panel);
}
async function onClick(e) {
  const t = e.target.closest('[data-b]'), bar = e.currentTarget, panel = bar.dataset.panel;
  if (!t) return;
  const k = t.dataset.b;
  if (k === 'x') {
    const c = t.dataset.c, on = pick.xs.includes(c);
    if (!on && pick.xs.length >= MAXV) { showToast(L(`O limite é ${MAXV} variáveis.`, `The limit is ${MAXV} variables.`), 'err'); return; }
    pick.xs = on ? pick.xs.filter(x => x !== c) : [...pick.xs, c];
    t.classList.toggle('on', !on); t.setAttribute('aria-pressed', String(!on));
  } else if (k === 'file') {
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx,.xls,.csv,.txt';
    i.onchange = async () => { const f = i.files[0]; if (!f) return; try { if (shareTable(await readTable(f), f.name)) renderBase(panel); } catch (err) { showToast(err.message, 'err'); } };
    i.click();
  } else if (k === 'paste') {
    const text = bar.querySelector('textarea').value;
    if (!text.trim()) { showToast(L('Cole os dados primeiro.', 'Paste the data first.'), 'err'); return; }
    const m = split(text);
    if (m.length < 2 || !m[0].some(c => c && isNaN(toN(c)))) { showToast(L('Inclua o cabeçalho na primeira linha.', 'Include the header in the first row.'), 'err'); return; }
    try { if (shareTable(m, L('dados colados', 'pasted data'))) { bar.querySelector('details').open = false; renderBase(panel); } } catch (err) { showToast(err.message, 'err'); }
  } else if (k === 'use') use(panel);
}

// Torna a tabela a base comum. Devolve false se a pessoa preferiu manter a atual
export function shareTable(rows, name) {
  if (hasBase() && $('eco-regout')?.childElementCount && !confirm(L('Isto troca a base do Construtor, e o resultado que está lá sai da tela. Continuar?', 'This replaces the Builder dataset and clears the result shown there. Continue?'))) return false;
  setTable(rows);
  S.fileName = pick.name = String(name || '').slice(0, 60);
  guess();
  showToast(L(`Base pronta: ${S.n} linhas e ${S.cols.length} colunas.`, `Dataset ready: ${S.n} rows and ${S.cols.length} columns.`), 'ok');
  return true;
}
export function chooseXY(ix, iy) { pick.xs = [S.cols[ix]].filter(c => S.types[c] === 'num'); if (S.cols[iy]) pick.y = S.cols[iy]; }

/* ───────── da base para a tabela do modelo ───────── */
const unique = list => { const u = new Set(); return list.map(x => { let n = x, k = 2; while (u.has(n)) n = `${x} ${k++}`; u.add(n); return n; }); };
function setVars(p, names) { window[`${p}InitState`](); for (const n of unique(names)) { $(`${p}-new-var-name`).value = n; window[`${p}AddVar`](); } }
const pad = (rows, w) => (rows.length < 8 ? [...rows, ...Array.from({ length: 8 - rows.length }, () => new Array(w).fill(''))] : rows);

export function use(panel) {
  if (!S.cols.length) return false;
  const vs = panel === 'serie' && isVar(), multi = vs || panel === 'multipla' || panel === 'logistica';
  let xs = pick.xs.filter(c => S.types[c] === 'num' && (vs || c !== pick.y));
  if (!multi && panel !== 'serie') xs = (xs.length ? xs : nums().filter(c => c !== pick.y)).slice(0, 1); // um X só: a tabela tem duas colunas
  if ((panel !== 'serie' && !xs.length) || (vs && xs.length < 2)) { showToast(vs ? L('Escolha ao menos 2 séries.', 'Choose at least 2 series.') : L('Escolha ao menos um X.', 'Choose at least one X.'), 'err'); return false; }
  const need = vs ? xs : panel === 'serie' ? [pick.y] : panel === 'logistica' ? xs : [...xs, pick.y], ok = v => typeof v === 'number' && Number.isFinite(v), rows = [];
  let skip = 0;
  for (let i = 0; i < S.n; i++) {
    const v = need.map(c => S.data[c][i]);
    if (panel === 'logistica') { const y = S.data[pick.y][i]; v.push(y === null || y === '' ? null : String(y) === pick.one ? 1 : 0); }
    if (!v.every(ok)) { skip++; continue; }
    if (panel === 'serie') { const t = pick.time ? S.data[pick.time][i] : i + 1; if (t === null || t === '') { skip++; continue; } v.unshift(t); }
    rows.push(v.map(String));
  }
  if (rows.length > MAX) { showToast(L(`Estas abas aceitam até ${MAX.toLocaleString('pt-BR')} linhas. Use o Construtor, que aceita mais.`, `These tabs accept up to ${MAX.toLocaleString('en-US')} rows. Use the Builder, which accepts more.`), 'err'); return false; }
  if (!rows.length) { showToast(L('Nenhuma linha completa com essas colunas.', 'No complete rows with these columns.'), 'err'); return false; }
  const pre = PRE[panel], yName = panel === 'logistica' && !['0', '1'].includes(pick.one) ? `${label(pick.y)} = ${pick.one}` : label(pick.y);
  const [id, add, count] = TABLES[panel][vs ? 1 : 0];
  if (panel === 'multipla' || panel === 'logistica') { $(`${pre}label-y`).value = yName; setVars(pre.slice(0, -1), xs.map(label)); }
  else if (vs) { window.varSetK(xs.length); unique(xs.map(label)).forEach((n, i) => window.varUpdateName(i, n)); }
  else { $(`${pre}label-x`).value = panel === 'serie' ? (pick.time ? label(pick.time) : L('Período', 'Period')) : label(xs[0]); $(`${pre}label-y`).value = label(pick.y); }
  fillRows(id, add, count, pad(rows, rows[0].length));
  clearOld(panel);
  showToast(L(`${rows.length} linhas na tabela.${skip ? ` ${skip} sem valor ficaram de fora.` : ''}`, `${rows.length} rows in the table.${skip ? ` ${skip} with missing values were left out.` : ''}`), 'ok');
  return true;
}
// O resultado na tela era dos dados anteriores
function clearOld(panel) {
  if (panel === 'nova') { window.hideResults(); return; }
  const r = $(`${PRE[panel]}results`), s = $(`${PRE[panel]}btn-save`);
  if (r) r.style.display = 'none';
  if (s) s.style.display = 'none';
}

/* ───────── colar direto na tabela ───────── */
const split = text => text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map(l => (l.includes('\t') ? l.split('\t') : [l]).map(c => c.trim().replace(/^"(.*)"$/s, '$1').replace(/""/g, '"')));
const toN = v => columnNumber([v])(v);
const WHERE = Object.entries(TABLES).flatMap(([panel, l]) => l.map(([id, add, count]) => ({ panel, id, add, count })));

document.addEventListener('paste', e => {
  const inp = e.target.closest?.('input.data-input'), w = inp && WHERE.find(x => $(x.id)?.contains(inp));
  if (!w) return;
  const text = e.clipboardData.getData('text');
  if (!/[\t\n]/.test(text.replace(/[\r\n]+$/, ''))) { // uma célula só: aceita 1.234,56, que o campo numérico recusaria
    const v = toN(text.trim());
    if (inp.type === 'number' && Number.isFinite(v)) { e.preventDefault(); inp.value = String(v); inp.dispatchEvent(new Event('input', { bubbles: true })); }
    return;
  }
  e.preventDefault();
  pasteBlock(w, inp, split(text));
});

function pasteBlock({ panel, id, add, count }, inp, m) {
  const box = $(id), row = inp.closest(`#${id} > *`), wide = Math.max(...m.map(r => r.length)), vs = id === 'var-data-rows', multi = ['multipla', 'logistica'].includes(panel);
  let r0 = [...box.children].indexOf(row), c0 = [...row.querySelectorAll('input')].indexOf(inp);
  const textCol = j => panel === 'serie' && c0 + j === 0;
  const head = r0 === 0 && m.length > 1 && m[0].some((c, j) => !textCol(j) && c && isNaN(toN(c))) && m[0].every((c, j) => textCol(j) || !c || isNaN(toN(c)));
  const names = head ? m.shift() : null, pre = PRE[panel];
  const empty = [...box.querySelectorAll('input')].every(i => !i.value);
  if (c0 === 0 && r0 === 0 && wide > 1 && (names || empty)) { // bloco inteiro: a tabela se ajusta às colunas coladas
    if (multi) {
      const k = Math.min(wide - 1, MAXV), cur = [...document.querySelectorAll(`#${pre}var-list .var-chip`)].map(c => c.firstChild.textContent.trim().replace(/^X\d+: /, ''));
      if (names && names[wide - 1]) $(`${pre}label-y`).value = names[wide - 1];
      if (names || k !== cur.length) setVars(pre.slice(0, -1), Array.from({ length: k }, (_, j) => names?.[j] || cur[j] || `X${j + 1}`));
      if (wide - 1 > MAXV) m = m.map(r => [...r.slice(0, MAXV), r[wide - 1]]);
    } else if (vs && wide > 2) {
      const k = Math.min(wide - 1, MAXV);
      if (k !== box.firstElementChild.querySelectorAll('input').length - 1) window.varSetK(k);
      if (names) unique(names.slice(1, k + 1)).forEach((n, i) => n && window.varUpdateName(i, n));
    }
  }
  if (names && !multi && !vs) names.forEach((n, j) => { const f = $(`${pre}label-${['x', 'y'][c0 + j]}`); if (f && n) f.value = n; });
  const cols = box.firstElementChild.querySelectorAll('input').length, w = Math.min(wide, multi && c0 === 0 ? cols : wide);
  const read = Array.from({ length: w }, (_, j) => (textCol(j) ? null : columnNumber(m.map(r => r[j] ?? ''))));
  let bad = 0; const total = Math.min(m.length, MAX - r0);
  if (box.children.length < r0 + total) {
    const model = box.firstElementChild.cloneNode(true), frag = document.createDocumentFragment();
    model.querySelectorAll('input').forEach(i => { i.value = ''; i.removeAttribute('value'); });
    for (let i = box.children.length; i < r0 + total; i++) { const c = model.cloneNode(true); c.querySelector('.data-row-n').textContent = i + 1; frag.appendChild(c); }
    box.appendChild(frag);
  }
  const lines = box.children;
  for (let i = 0; i < total; i++) {
    const cell = lines[r0 + i].querySelectorAll('input');
    for (let j = 0; j < w && c0 + j < cell.length; j++) {
      const raw = m[i][j] ?? '';
      if (!read[j]) { cell[c0 + j].value = raw; continue; }
      const v = raw === '' ? NaN : read[j](raw);
      if (raw !== '' && !Number.isFinite(v)) bad++;
      cell[c0 + j].value = Number.isFinite(v) ? String(v) : '';
    }
  }
  window[count]();
  const extra = [m.length > total && L(`Só cabem ${MAX} linhas.`, `Only ${MAX} rows fit.`), c0 + w > cols && L('As colunas a mais ficaram de fora.', 'Extra columns were left out.'), multi && wide - 1 > MAXV && L(`Entraram ${MAXV} variáveis X e o Y da última coluna.`, `${MAXV} X variables were used, with Y from the last column.`), bad && L(`${bad} célula(s) sem número ficaram vazias.`, `${bad} non-numeric cell(s) were left empty.`)].filter(Boolean);
  showToast(`${total} ${L('linhas coladas.', 'rows pasted.')} ${extra.join(' ')}`, extra.length ? 'info' : 'ok');
}

window.baseRerender = () => { const p = document.querySelector('.panel.active')?.id.slice(6); if (p) renderBase(p); };
