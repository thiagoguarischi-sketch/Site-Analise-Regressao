// Meus dados: um só lugar para arquivo, colar, Banco Central, mercado e link. Tudo vira a base comum (slopeEco.S),
// que as regressões, o comparador e o Construtor usam. O texto do link sai do navegador direto para o endereço informado.
import { S, SGS, fetchSgs, joinSeries, readTable, resetTable, seriesName } from './econometria.js';
import { refreshBase } from './reusar.js';
import { sgsSource, chooseXY, hasBase, pasteTable, shareTable, use } from './base.js';
import { showToast } from './notifications.js';
import { yfGetLoadedSeries } from './yahooFinance.js';
import { bcbGetLoadedSeries } from './bcbFinance.js';
import { parseCSVText } from '../core/validation.js';
import { isDateCol } from './datas.js';
import { inspect } from '../core/limpeza.js';
import { esc, fmt, L, dec } from '../core/utils.js';

const root = () => document.getElementById('md-root');
const $ = s => root().querySelector(s);
const br = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const now = new Date();
const st = { tab: 'arquivo', text: '', url: '', codes: '4390, 433', from: `01/01/${now.getFullYear() - 5}`, to: br(now), agg: 'mean', price: 'close', off: {}, x: '', y: '', epoch: -1 };
const TABS = () => [['arquivo', L('Arquivo', 'File')], ['colar', L('Colar', 'Paste')], ['bcb', L('Banco Central', 'Central Bank')], ['mercado', L('Mercado', 'Market')], ['link', 'Link']];
const MODELS = () => [['nova', 'Linear'], ['multipla', L('Múltipla', 'Multiple')], ['logistica', L('Logística', 'Logistic')], ['polinomial', L('Polinomial', 'Polynomial')], ['serie', L('Série temporal', 'Time series')], ['quantilica', L('Quantílica', 'Quantile')], ['regularizada', 'Ridge/Lasso'], ['comparar', L('Comparar modelos', 'Compare models')], ['construtor', L('Construtor', 'Builder')]];
const label = c => S.labels?.[c] || c;
const opt = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const market = () => [...yfGetLoadedSeries(), ...bcbGetLoadedSeries()];

/* ───────── fontes ───────── */
const aggField = () => `<label class="base-f"><span>${L('Se uma for diária e outra mensal', 'If one is daily and another monthly')}</span><select data-k="agg">${opt([['mean', L('Média do período', 'Period average')], ['last', L('Último valor', 'Last value')], ['sum', L('Soma do período', 'Period sum')]], st.agg)}</select></label>`;
const addButtons = src => `<div class="base-row"><button type="button" class="btn-primary" data-do="${src}-add">${hasBase() ? L('Adicionar à base', 'Add to dataset') : L('Carregar', 'Load')}</button>${hasBase() ? `<button type="button" class="btn-ghost" data-do="${src}-new">${L('Substituir a base', 'Replace dataset')}</button>` : ''}</div>`;
const BODY = {
  arquivo: () => `<button type="button" class="drop-zone md-drop" data-do="file"><span class="drop-icon" aria-hidden="true">📎</span><span class="drop-text">${L('Arraste o arquivo aqui ou toque para escolher', 'Drag the file here or tap to choose')}</span><span class="drop-subtext">${L('Excel (.xlsx, .xls) ou CSV, com o nome das colunas na primeira linha', 'Excel (.xlsx, .xls) or CSV, with column names in the first row')}</span></button>`,
  colar: () => `<label class="base-f base-wide"><span>${L('Copie as células no Excel, com o cabeçalho, e cole aqui', 'Copy the cells in Excel, including the header, and paste here')}</span><textarea data-k="text" rows="6" spellcheck="false">${esc(st.text)}</textarea></label><div class="base-row"><button type="button" class="btn-primary" data-do="paste">${L('Usar como base', 'Use as dataset')}</button></div>`,
  bcb: () => { const on = codes(); return `<div class="base-x">${SGS.map(([c, , t]) => `<button type="button" class="base-chip${on.includes(c) ? ' on' : ''}" aria-pressed="${on.includes(c)}" data-code="${c}">${esc(t)}</button>`).join('')}</div>
    <div class="base-fields"><label class="base-f"><span>${L('Códigos SGS, separados por vírgula', 'SGS codes, separated by commas')}</span><input type="text" data-k="codes" value="${esc(st.codes)}"></label><label class="base-f"><span>${L('Data inicial (dd/mm/aaaa)', 'Start date (dd/mm/yyyy)')}</span><input type="text" data-k="from" value="${esc(st.from)}"></label><label class="base-f"><span>${L('Data final (dd/mm/aaaa)', 'End date (dd/mm/yyyy)')}</span><input type="text" data-k="to" value="${esc(st.to)}"></label>${aggField()}</div>${addButtons('bcb')}`; },
  mercado: () => { const list = market(), open = `<button type="button" class="btn-ghost" data-do="market">${list.length ? L('Buscar mais ativos', 'Search for more assets') : L('Abrir Mercado Financeiro', 'Open Financial Market')}</button>`;
    if (!list.length) return `<p class="base-msg">${L('Busque e carregue ações, índices, moedas ou séries na tela Mercado Financeiro. Eles aparecem aqui para entrar na base. Precisa de conta.', 'Search and load stocks, indexes, currencies or series in the Financial Market screen. They show up here to join the dataset. Requires an account.')}</p><div class="base-row">${open}</div>`;
    return `<div class="base-x">${list.map(s => `<button type="button" class="base-chip${st.off[s.source + s.id] ? '' : ' on'}" aria-pressed="${!st.off[s.source + s.id]}" data-asset="${esc(s.source + s.id)}">${esc(s.label)}</button>`).join('')}</div>
    <div class="base-fields"><label class="base-f"><span>${L('Preço das ações', 'Stock price')}</span><select data-k="price">${opt([['close', L('Fechamento', 'Close')], ['adjclose', L('Fechamento ajustado', 'Adjusted close')], ['open', L('Abertura', 'Open')], ['volume', 'Volume']], st.price)}</select></label>${aggField()}</div>${addButtons('market')}<div class="base-row">${open}</div>`; },
  link: () => `<label class="base-f base-wide"><span>${L('Endereço de um CSV público ou de uma planilha Google aberta a quem tem o link', 'Address of a public CSV or a Google Sheet shared by link')}</span><input type="url" data-k="url" value="${esc(st.url)}" placeholder="https://"></label><div class="base-row"><button type="button" class="btn-primary" data-do="link">${L('Carregar', 'Load')}</button></div>`,
};
const codes = () => [...new Set(st.codes.split(/[\s,;]+/).filter(Boolean))];

async function load(rows, name) { if (shareTable(rows, name)) render(); }
const DO = {
  file: () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx,.xls,.csv,.txt'; i.onchange = () => i.files[0] && run(() => openFile(i.files[0])); i.click(); },
  paste: () => { if (pasteTable(st.text)) st.text = ''; render(); },
  link: async () => {
    let url = st.url.trim(); if (!url) throw new Error(L('Informe o endereço.', 'Enter the address.'));
    const m = url.match(/docs\.google\.com\/spreadsheets\/d\/([^/]+)/); if (m) url = `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv`;
    showToast(window.t('toast-fetching'), 'info');
    let text; try { const r = await fetch(url); if (!r.ok) throw 0; text = await r.text(); if (/^\s*</.test(text)) throw 0; } catch (_) { throw new Error(window.t('toast-import-url-err')); }
    await load(parseCSVText(text), m ? 'Google Sheets' : url.split(/[?#]/)[0].split('/').pop() || 'URL');
  },
  bcb: async add => { showToast(L('Baixando…', 'Downloading…'), 'info'); const got = await fetchSgs({ codes: codes(), from: st.from.trim(), to: st.to.trim() }); showToast(joinSeries(got, { agg: st.agg, add }), 'ok'); },
  market: async add => {
    const list = market().filter(s => !st.off[s.source + s.id]);
    if (!list.length) throw new Error(L('Escolha ao menos uma série.', 'Choose at least one series.'));
    const got = list.map(s => { const n = s.source === 'bcb' ? seriesName(s.id) : null; return { name: n ? n.name : s.id, label: n?.known ? n.label : s.label, rows: s.rows.map(r => [r.date, s.source === 'bcb' ? r.valor : r[st.price] ?? null]) }; });
    showToast(joinSeries(got, { agg: st.agg, add }), 'ok');
  },
};
async function openFile(f) { if (f) await load(await readTable(f), f.name); }
async function run(f) { try { await f(); } catch (e) { showToast(e.message, 'err'); } }

/* ───────── base atual ───────── */
const nums = () => S.cols.filter(c => S.types[c] === 'num');
function pickXY() {
  if (st.epoch === S.epoch && S.cols.includes(st.x) && S.cols.includes(st.y)) return;
  st.epoch = S.epoch;
  const date = S.cols.filter(c => isDateCol({ name: c, type: S.types[c], values: S.data[c] })), n = nums().filter(c => !date.includes(c) && !/^id$|^id_|_id$/i.test(c)), pool = n.length > 1 ? n : nums();
  st.y = pool[pool.length - 1] || ''; st.x = pool.find(c => c !== st.y) || '';
}
function stats() {
  const x = [], y = []; if (!st.x || !st.y) return null;
  S.data[st.x].forEach((v, i) => { const w = S.data[st.y][i]; if (Number.isFinite(v) && Number.isFinite(w) && v !== null && w !== null) { x.push(v); y.push(w); } });
  if (x.length < 3) return null;
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length, mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0;
  x.forEach((v, i) => { a += (v - mx) * (y[i] - my); b += (v - mx) ** 2; c += (y[i] - my) ** 2; });
  return { n: x.length, r: b && c ? a / Math.sqrt(b * c) : null, out: inspect(S.data[st.y]).outliers, binary: new Set(y).size === 2 && y.every(v => v === 0 || v === 1) };
}
function hints(s) {
  const others = nums().length, h = [], date = S.cols.some(c => isDateCol({ name: c, type: S.types[c], values: S.data[c] }) && new Set(S.data[c]).size === S.n);
  if (s.binary) h.push(['logistica', L('Y só tem 0 e 1.', 'Y has only 0 and 1.')]);
  else {
    if (date) h.push(['serie', L('Há uma data por linha. Dá para projetar os próximos períodos.', 'There is one date per row. You can forecast the next periods.')]);
    if (others > 2) h.push(['comparar', L('Há mais de um X possível. Veja qual modelo prevê melhor.', 'There is more than one possible X. See which model predicts best.')]);
    if (s.r !== null) h.push(Math.abs(s.r) >= 0.5 ? ['nova', L(`X e Y andam juntos (r = ${dec(s.r.toFixed(2))}).`, `X and Y move together (r = ${dec(s.r.toFixed(2))}).`)] : ['polinomial', L(`Relação em linha reta fraca (r = ${dec(s.r.toFixed(2))}). Veja se há curva.`, `Weak straight-line relationship (r = ${dec(s.r.toFixed(2))}). Check for a curve.`)]);
    if (s.out > 0.05 * s.n) h.push(['quantilica', L(`${s.out} valores extremos em Y. A quantílica sofre menos com eles.`, `${s.out} extreme values in Y. Quantile regression is less affected.`)]);
  }
  return h.slice(0, 3);
}
function baseCard() {
  if (!hasBase()) return '';
  pickXY();
  const lang = document.documentElement.lang, show = S.cols.slice(0, 12), cell = v => (v === null || v === '' ? '<span class="md-no">—</span>' : esc(typeof v === 'number' ? v.toLocaleString(lang, { maximumFractionDigits: 6, useGrouping: false }) : v));
  const miss = S.cols.map(c => [c, S.data[c].filter(v => v === null || v === '').length]).filter(x => x[1]), n = nums().map(c => [c, label(c)]), s = stats(), name = Object.fromEntries(MODELS());
  return `<div class="card"><div class="card-title">🗂️ ${L('Base atual', 'Current dataset')}</div>
    <div class="base-top"><b>${esc(S.fileName || L('dados do Construtor', 'Builder data'))}</b><span>${S.n.toLocaleString(lang)} ${L('linhas', 'rows')} × ${S.cols.length} ${L('colunas', 'columns')}</span></div>
    <div class="tbl-wrap md-prev"><table class="data-table"><thead><tr>${show.map(c => `<th>${esc(label(c))}</th>`).join('')}</tr></thead><tbody>${Array.from({ length: Math.min(6, S.n) }, (_, i) => `<tr>${show.map(c => `<td>${cell(S.data[c][i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="base-info">${S.n > 6 ? L('Primeiras 6 linhas.', 'First 6 rows.') : ''} ${S.cols.length > 12 ? L('Primeiras 12 colunas.', 'First 12 columns.') : ''} ${miss.length ? `${L('Vazios', 'Missing')}: ${miss.slice(0, 6).map(([c, q]) => `${esc(label(c))} ${q}`).join(', ')}${miss.length > 6 ? '…' : ''}.` : L('Sem células vazias.', 'No empty cells.')}</p>
    ${n.length > 1 ? `<div class="base-fields"><label class="base-f"><span>X</span><select data-k="x">${opt(n, st.x)}</select></label><label class="base-f"><span>Y (${L('o que você quer explicar', 'what you want to explain')})</span><select data-k="y">${opt(n, st.y)}</select></label></div>` : ''}
    ${s ? hints(s).map(([m, t]) => `<div class="md-hint"><span>${t}</span><button type="button" class="btn-ghost" data-model="${m}">${esc(name[m])} →</button></div>`).join('') : ''}
    <div class="md-lab">${L('Usar em', 'Use in')}</div><div class="base-x">${MODELS().map(([m, t]) => `<button type="button" class="base-chip" data-model="${m}">${esc(t)}</button>`).join('')}</div>
    <div class="base-row">${sgsSource() ? `<button type="button" class="btn-primary" data-do="fresh">${L('Atualizar séries', 'Update series')}</button>` : ''}<button type="button" class="btn-ghost" data-do="clear">${L('Tirar a base', 'Remove dataset')}</button></div></div>`;
}
function openModel(m) {
  if (m === 'construtor') { window.segGo('econometria'); window.slopeEco.showSub('dados'); return; }
  if (st.x && st.y) chooseXY(st.x, st.y);
  window.switchTab(m, document.querySelector(`#models-subbar .tab-btn[onclick*="'${m}'"]`));
  if (m !== 'comparar') use(m);
}

export function render() {
  const r = root(); if (!r) return;
  r.innerHTML = `${baseCard()}<div class="card"><div class="card-title">📂 ${hasBase() ? L('Adicionar ou trocar dados', 'Add or replace data') : L('Carregue seus dados', 'Load your data')}</div>
    <p class="base-msg" style="margin:0 0 12px">${L('Uma base só, para todos os modelos, o comparador e o Construtor.', 'A single dataset for every model, the comparison and the Builder.')}</p>
    <div class="base-x md-tabs" role="tablist">${TABS().map(([k, t]) => `<button type="button" role="tab" aria-selected="${k === st.tab}" class="base-chip${k === st.tab ? ' on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>
    <div class="md-body" role="tabpanel">${BODY[st.tab]()}</div></div>`;
}
const isOpen = () => document.getElementById('panel-importar').classList.contains('active');
export function openMeusDados(tab) { if (tab) st.tab = tab; window.switchTab('importar', document.getElementById('btn-dados')); scrollTo(0, 0); }

export function initMeusDados() {
  const r = root();
  r.addEventListener('input', e => { const k = e.target.dataset.k; if (k) st[k] = e.target.value; if (k === 'codes') { const on = codes(); r.querySelectorAll('[data-code]').forEach(b => { const v = on.includes(b.dataset.code); b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); }); } });
  r.addEventListener('change', e => { if (['x', 'y'].includes(e.target.dataset.k)) render(); });
  r.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.tab) { st.tab = d.tab; render(); r.querySelector(`[data-tab="${d.tab}"]`).focus(); }
    else if (d.code) { const l = codes(); st.codes = (l.includes(d.code) ? l.filter(c => c !== d.code) : [...l, d.code]).join(', '); render(); }
    else if (d.asset) { st.off[d.asset] = !st.off[d.asset]; render(); }
    else if (d.model) openModel(d.model);
    else if (d.do === 'market') window.switchTab('yahoo', document.getElementById('btn-yahoo'));
    else if (d.do === 'fresh') { b.disabled = true; refreshBase().finally(() => { b.disabled = false; }); }
    else if (d.do === 'clear') { const undo = resetTable(); showToast(L('Base retirada.', 'Dataset removed.'), 'info', { label: L('Desfazer', 'Undo'), run: undo }); }
    else if (d.do) { const [src, how] = d.do.split('-'); b.disabled = !!how; run(() => DO[src](how === 'add')).finally(() => { b.disabled = false; }); }
  });
  const over = on => e => { if (!e.target.closest('.md-drop')) return; e.preventDefault(); e.target.closest('.md-drop').classList.toggle('drag-over', on); };
  r.addEventListener('dragover', over(true)); r.addEventListener('dragleave', over(false));
  r.addEventListener('drop', e => { if (e.target.closest('.md-drop')) { e.preventDefault(); run(() => openFile(e.dataTransfer.files[0])); } });
  document.addEventListener('slope:base', () => { if (isOpen()) render(); }); // base trocada, desfeita ou editada
}
