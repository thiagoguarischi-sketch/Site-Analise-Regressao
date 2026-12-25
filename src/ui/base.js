// Uma base para todos os modelos: a mesma do Construtor (slopeEco.S). Cada regressão ganha uma barra para escolher as
// colunas e preencher a tabela. Também cuida do colar do Excel direto nas tabelas.
import { forgetOpen } from './salvar.js';
import { S, setTable, readTable, undoData, resetTable, seriesName } from './econometria.js';
import { TABLES, fillRows } from './rascunho.js';
import { refreshBase } from './reusar.js';
import { restore, snapshot } from './fluxo.js';
import { hideCompare, runCompare } from './comparar.js';
import { showToast } from './notifications.js';
import { columnNumber } from '../core/validation.js';
import { esc, L } from '../core/utils.js';
import { treat, inspect } from '../core/limpeza.js';

const $ = id => document.getElementById(id);
const MAX = 5000, limit = panel => (panel === 'regularizada' ? 20 : 8); // limites do cálculo no servidor
const PRE = { nova: '', polinomial: 'po-', quantilica: 'qr-', regularizada: 'rr-', serie: 'st-', multipla: 'm-', logistica: 'lg-', comparar: 'cmp-' };
const pick = { y: '', xs: [], time: '', one: '', name: '', miss: 'drop', out: 'keep' }; // a escolha acompanha a pessoa de aba em aba
let epoch = -1, touched = false, wide = false; // a pessoa mexeu na escolha; e se escolheu vários X

const label = c => S.labels?.[c] || c;
const nums = () => S.cols.filter(c => S.types[c] === 'num');
export const hasBase = () => S.cols.some(c => S.data[c]?.some(v => v !== null && v !== '')); // "Nova tabela" do Construtor nasce vazia
const levels = c => { const u = new Set(); for (const v of S.data[c]) { if (v !== null && v !== '') u.add(v); if (u.size > 2) return null; } return u.size === 2 ? [...u] : null; };
const seenCols = new Map(); // vazios e extremos por coluna: contar de novo só quando a base muda
const look = c => { const k = `${S.epoch}|${S.rev}|${S.n}|${c}`; if (!seenCols.has(k)) { if (seenCols.size > 500) seenCols.clear(); seenCols.set(k, inspect(S.data[c])); } return seenCols.get(k); };
const isVar = () => $('st-var-data-card').style.display !== 'none';
const YES = /^(1|sim|yes|true|verdadeiro)$/i;
const TIME = /^(ano|year|data|date|m[eê]s|month|trimestre|quarter|semana|week|dia|day|tempo|time|per[ií]odo|period|t)$/i;

function guess() {
  epoch = S.epoch; touched = wide = false;
  const n = nums();
  pick.time = S.cols.find(c => TIME.test(c)) || '';
  const free = n.filter(c => c !== pick.time && !/^id$|^id_|_id$/i.test(c)), pool = free.length > 1 ? free : n;
  pick.y = pool.find(c => /^y$|resultado|outcome/i.test(c)) || pool[pool.length - 1] || '';
  pick.xs = pool.filter(c => c !== pick.y).slice(0, 1);
  pick.one = '';
}
// Base mudou: a escolha da pessoa continua se as colunas ainda existem
function sync() {
  if (epoch === S.epoch) return;
  if (touched && [pick.y, pick.time, ...pick.xs].every(c => !c || S.cols.includes(c))) epoch = S.epoch; else guess();
}

/* ───────── barra ───────── */
const opts = (list, sel, none) => (none ? `<option value="">${none}</option>` : '') + list.map(c => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(label(c))}</option>`).join('');
const field = (t, html) => `<label class="base-f"><span>${t}</span>${html}</label>`;
const checks = (list, on) => `<div class="base-x" role="group">${list.map(c => `<button type="button" class="base-chip${on.includes(c) ? ' on' : ''}" aria-pressed="${on.includes(c)}" data-b="x" data-c="${esc(c)}">${esc(label(c))}</button>`).join('')}</div>`;

export function renderBase(panel) {
  if (!PRE[panel] && panel !== 'nova') return;
  let bar = $(`base-${panel}`);
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'card base-bar'; bar.id = `base-${panel}`; bar.dataset.panel = panel;
    $(`panel-${panel}`).prepend(bar);
    bar.addEventListener('click', onClick); bar.addEventListener('change', onChange);
  }
  const has = hasBase(), open = bar.querySelector('.base-paste')?.open, openT = bar.querySelector('.base-treat')?.open || pick.miss !== 'drop' || pick.out !== 'keep';
  const fill = has && prepare(panel);
  const load = `<button type="button" class="btn-ghost" data-b="file">${has ? L('Trocar arquivo', 'Change file') : L('📂 Carregar Excel ou CSV', '📂 Load Excel or CSV')}</button><button type="button" class="btn-ghost" data-b="more">${has ? L('Meus dados', 'My data') : L('Banco Central, mercado e mais', 'Central Bank, market and more')}</button>`;
  const paste = `<details class="base-paste"${open ? ' open' : ''}><summary>${L('Colar do Excel', 'Paste from Excel')}</summary>
    <textarea data-b="text" rows="4" spellcheck="false" placeholder="${L('Copie as células com o cabeçalho e cole aqui', 'Copy the cells including the header and paste here')}"></textarea>
    <button type="button" class="btn-ghost" data-b="paste">${L('Usar como base', 'Use as dataset')}</button></details>`;
  if (!has) {
    bar.innerHTML = `<div class="base-top"><b>${L('Uma base para todos os modelos', 'One dataset for every model')}</b><span>${panel === 'comparar' ? L('Carregue uma vez e use em qualquer aba.', 'Load once and use in any tab.') : L('Carregue uma vez e use em qualquer aba. Ou cole direto na tabela abaixo.', 'Load once and use in any tab. Or paste straight into the table below.')}</span></div>
      <div class="base-row">${load}</div>${paste}`;
    return;
  }
  const n = nums(), two = panel === 'logistica' ? S.cols.filter(levels) : [], MAXV = limit(panel), multi = ['multipla', 'logistica', 'regularizada', 'comparar'].includes(panel) || (panel === 'serie' && isVar());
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
  const sel = (k, list) => `<select data-b="${k}">${list.map(([v, t]) => `<option value="${v}"${pick[k] === v ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
  const care = `<details class="base-treat"${openT ? ' open' : ''}><summary>${L('Vazios e valores extremos', 'Missing and extreme values')}</summary><div class="base-fields">
    ${field(L('Células vazias', 'Empty cells'), sel('miss', [['drop', L('Tirar a linha', 'Remove the row')], ['median', L('Preencher com a mediana', 'Fill with the median')], ['mean', L('Preencher com a média', 'Fill with the mean')], ['prev', L('Repetir o valor anterior', 'Repeat the previous value')], ['interp', L('Ligar os vizinhos (interpolar)', 'Connect neighbors (interpolate)')]]))}
    ${field(L('Valores extremos', 'Extreme values'), sel('out', [['keep', L('Manter', 'Keep')], ['cap', L('Trazer até o limite', 'Bring to the limit')], ['drop', L('Tirar a linha', 'Remove the row')]]))}</div><div class="base-info" data-info></div></details>`;
  bar.innerHTML = `<div class="base-top"><b>${L('Base', 'Dataset')}: ${esc(S.fileName || L('dados do Construtor', 'Builder data'))}</b><span>${S.n.toLocaleString(document.documentElement.lang)} ${L('linhas', 'rows')} × ${S.cols.length} ${L('colunas', 'columns')}</span></div>
    ${msg ? `<div class="base-msg">${msg}</div>` : `<div class="base-fields">${f}</div>${care}`}<div class="base-info" data-state role="status"></div>
    <div class="base-row">${msg ? '' : `<button type="button" class="btn-primary" data-b="use">${panel === 'comparar' ? L('Comparar modelos', 'Compare models') : L('Preencher tabela', 'Fill table')}</button>`}${sgsSource() ? `<button type="button" class="btn-ghost" data-b="fresh">${L('Atualizar séries', 'Update series')}</button>` : ''}${load}${panel === 'comparar' ? `<button type="button" class="btn-ghost" data-b="clear">${L('Limpar dados', 'Clear data')}</button>` : ''}</div>${paste}`;
  info(bar);
  if (!msg && TABLES[panel]) bar.querySelector('[data-state]').innerHTML = state(panel, fill);
}
// Quantos vazios e extremos há nas colunas escolhidas, e o cuidado que a opção pede
function info(bar) {
  const box = bar.querySelector('[data-info]'), panel = bar.dataset.panel;
  if (!box) return;
  const list = [...new Set([...(panel === 'logistica' || (panel === 'serie' && isVar()) ? [] : [pick.y]), ...(panel === 'serie' && !isVar() ? [] : oneX(panel) ? chosen(panel).slice(0, 1) : chosen(panel))])].filter(c => S.types[c] === 'num');
  const say = k => list.map(c => [label(c), look(c)[k]]).filter(x => x[1]).map(([n, q]) => `${esc(n)} ${q}`).join(', ') || L('nenhum', 'none');
  const w = [pick.miss !== 'drop' && L('Preencher não cria informação: as margens de erro saem menores do que deveriam.', 'Filling does not create information: margins of error come out smaller than they should.') + (panel === 'serie' ? '' : L(' O Y nunca é preenchido: a linha sai.', ' Y is never filled: the row is removed.')),
    pick.out !== 'keep' && L('Só tire ou limite um extremo que seja erro de registro. Um extremo real faz parte da história.', 'Only remove or limit an extreme value if it is a recording error. A real one is part of the story.')].filter(Boolean);
  box.innerHTML = `${L('Vazios', 'Missing')}: ${say('missing')}. ${L('Extremos', 'Extreme')}: ${say('outliers')}.${w.map(t => `<div class="base-warn" style="margin-top:5px">${t}</div>`).join('')}`;
}
const oneX = panel => ['nova', 'polinomial', 'quantilica'].includes(panel);
const chosen = panel => pick.xs.filter(c => S.types[c] === 'num' && ((panel === 'serie' && isVar()) || c !== pick.y));

function onChange(e) {
  const k = e.target.dataset.b, v = e.target.value, panel = e.currentTarget.dataset.panel;
  touched = true;
  if (k === 'miss' || k === 'out') { pick[k] = v; info(e.currentTarget); return; }
  if (k === 'y') { pick.y = v; pick.one = ''; pick.xs = pick.xs.filter(c => c !== v); }
  else if (k === 'x1') { pick.xs = [v]; info(e.currentTarget); return; } else if (k === 'one') { pick.one = v; return; } else if (k === 'time') pick.time = v; else return;
  renderBase(panel);
}
async function onClick(e) {
  const t = e.target.closest('[data-b]'), bar = e.currentTarget, panel = bar.dataset.panel;
  if (!t) return;
  const k = t.dataset.b;
  if (k === 'x') {
    touched = wide = true;
    const MAXV = limit(panel), c = t.dataset.c, on = pick.xs.includes(c);
    if (!on && pick.xs.length >= MAXV) { showToast(L(`O limite é ${MAXV} variáveis.`, `The limit is ${MAXV} variables.`), 'err'); return; }
    pick.xs = on ? pick.xs.filter(x => x !== c) : [...pick.xs, c];
    t.classList.toggle('on', !on); t.setAttribute('aria-pressed', String(!on)); info(bar);
  } else if (k === 'file') {
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx,.xls,.csv,.txt';
    i.onchange = async () => { const f = i.files[0]; if (!f) return; try { if (shareTable(await readTable(f), f.name)) renderBase(panel); } catch (err) { showToast(err.message, 'err'); } };
    i.click();
  } else if (k === 'paste') {
    if (pasteTable(bar.querySelector('textarea').value)) { bar.querySelector('.base-paste').open = false; renderBase(panel); }
  } else if (k === 'fresh') { t.disabled = true; refreshBase().finally(() => { t.disabled = false; });
  } else if (k === 'clear') {
    const undo = resetTable(), back = hideCompare(); renderBase(panel);
    showToast(L('Base retirada.', 'Dataset removed.'), 'info', undo && { label: L('Desfazer', 'Undo'), run: () => { undo(); back(); renderBase(panel); } });
  } else if (k === 'more') { window.openMeusDados();
  } else if (k === 'use') { if (panel === 'comparar') compare(t); else use(panel); }
}

export function pasteTable(text) {
  if (!text.trim()) { showToast(L('Cole os dados primeiro.', 'Paste the data first.'), 'err'); return false; }
  const m = split(text);
  if (m.length < 2 || !m[0].some(c => c && isNaN(toN(c)))) { showToast(L('Inclua o cabeçalho na primeira linha.', 'Include the header in the first row.'), 'err'); return false; }
  try { return shareTable(m, L('dados colados', 'pasted data')); } catch (err) { showToast(err.message, 'err'); return false; }
}
// Torna a tabela a base comum. Devolve false se a pessoa preferiu manter a atual
export const mayReplace = () => !(hasBase() && $('eco-regout')?.childElementCount) || confirm(L('Isto troca a base do Construtor, e o resultado que está lá sai da tela. Continuar?', 'This replaces the Builder dataset and clears the result shown there. Continue?'));
export function shareTable(rows, name) {
  if (!mayReplace()) return false;
  const undo = undoData();
  setTable(rows);
  S.fileName = pick.name = String(name || '').slice(0, 60);
  guess();
  showToast(L(`Base pronta para os modelos: ${S.n} linhas e ${S.cols.length} colunas.`, `Dataset ready for the models: ${S.n} rows and ${S.cols.length} columns.`), 'ok', undo && { label: L('Desfazer', 'Undo'), run: () => { undo(); pick.name = S.fileName; } });
  document.dispatchEvent(new Event('slope:base'));
  return true;
}
export function chooseXY(x, y) { sync(); touched = true; wide = false; pick.xs = [x]; pick.y = y; pick.one = ''; }

/* ───────── da base para a tabela do modelo ───────── */
const unique = list => { const u = new Set(); return list.map(x => { let n = x, k = 2; while (u.has(n)) n = `${x} ${k++}`; u.add(n); return n; }); };
function setVars(p, names) { if (p === 'rr') { const [a, ...b] = unique(names); $('rr-label-x').value = a; window.rrSetExtras(b); return; } window[`${p}InitState`](); for (const n of unique(names)) { $(`${p}-new-var-name`).value = n; window[`${p}AddVar`](); } }
const pad = (rows, w) => (rows.length < 8 ? [...rows, ...Array.from({ length: 8 - rows.length }, () => new Array(w).fill(''))] : rows);

// Junta as colunas da base numa tabela completa, com o tratamento escolhido. null: avisa e para
function gather(panel, xs, vs, say = showToast) {
  const serie = panel === 'serie', logit = panel === 'logistica', need = vs ? xs : serie ? [pick.y] : logit ? xs : [...xs, pick.y];
  const isNum = v => typeof v === 'number' && Number.isFinite(v), at = []; // linhas com período (série) ou com Y 0/1 (logística)
  for (let i = 0; i < S.n; i++) { const v = serie ? (pick.time ? S.data[pick.time][i] : i) : logit ? S.data[pick.y][i] : 0; if (v !== null && v !== '') at.push(i); }
  const raw = need.map(c => at.map(i => (isNum(S.data[c][i]) ? S.data[c][i] : null)));
  const t = treat(raw, { miss: pick.miss, out: pick.out, noFill: serie || logit ? [] : [need.length - 1] });
  t.at = t.rows.map(i => at[i]); t.count.missing += S.n - at.length;
  if (t.rows.length > MAX) { say(L(`Estas abas aceitam até ${MAX.toLocaleString('pt-BR')} linhas. Use o Construtor, que aceita mais.`, `These tabs accept up to ${MAX.toLocaleString('en-US')} rows. Use the Builder, which accepts more.`), 'err'); return null; }
  if (!t.rows.length) { say(L('Nenhuma linha completa com essas colunas.', 'No complete rows with these columns.'), 'err'); return null; }
  t.note = describe(t.count);
  return t;
}
function describe({ missing, filled, outliers, capped }) {
  const how = { median: L('a mediana', 'the median'), mean: L('a média', 'the mean'), prev: L('o valor anterior', 'the previous value'), interp: L('a linha entre vizinhos', 'the line between neighbors') }[pick.miss];
  return [missing && L(`${missing} linha(s) sem valor ficaram de fora.`, `${missing} row(s) with missing values were left out.`), filled && L(`${filled} célula(s) vazia(s) preenchida(s) com ${how}.`, `${filled} empty cell(s) filled with ${how}.`),
    outliers && L(`${outliers} linha(s) com valor extremo ficaram de fora.`, `${outliers} row(s) with extreme values were left out.`), capped && L(`${capped} valor(es) extremo(s) trazido(s) até o limite.`, `${capped} extreme value(s) brought to the limit.`)].filter(Boolean).join(' ');
}

// Escreve a tabela do modelo. names: X; rows: linhas prontas, na ordem das colunas da tabela
const notes = {};
export function put(panel, names, yName, rows, note = '', vs = false, src = null) {
  const pre = PRE[panel], [id, add, count] = TABLES[panel][vs ? 1 : 0], text = rows.map(r => r.map(String));
  if (['multipla', 'logistica', 'regularizada'].includes(panel)) { $(`${pre}label-y`).value = yName; setVars(pre.slice(0, -1), names); }
  else if (vs) { window.varSetK(names.length); unique(names).forEach((n, i) => window.varUpdateName(i, n)); }
  else { $(`${pre}label-x`).value = names[0]; $(`${pre}label-y`).value = yName; }
  fillRows(id, add, count, pad(text, text[0].length));
  notes[panel] = { note, id, text: text.filter(r => r.some(Boolean)), src };
  stamp(id);
  clearOld(panel);
  forgetOpen({ nova: 'simples' }[panel] || panel); // outros dados: salvar não troca a análise antiga
}
// Tratamento aplicado à tabela que está na tela; some se a pessoa trocou os dados depois
export function treatmentOf(panel) {
  const t = notes[panel];
  if (!t?.note) return '';
  const now = [...$(t.id).children], same = t.text.filter((r, i) => now[i] && [...now[i].querySelectorAll('input')].every((e, j) => e.value === r[j])).length;
  return same >= 0.9 * t.text.length ? t.note : '';
}

// As linhas do modelo com as colunas escolhidas, sem escrever nada. null: não dá, e say diz o motivo
function build(panel, say = showToast) {
  if (!S.cols.length) return null;
  const vs = panel === 'serie' && isVar();
  let xs = chosen(panel);
  if (oneX(panel)) xs = (xs.length ? xs : nums().filter(c => c !== pick.y)).slice(0, 1); // um X só: a tabela tem duas colunas
  if ((panel !== 'serie' && !xs.length) || (vs && xs.length < 2)) { say(vs ? L('Escolha ao menos 2 séries.', 'Choose at least 2 series.') : L('Escolha ao menos um X.', 'Choose at least one X.'), 'err'); return null; }
  if (xs.length > limit(panel)) { xs = xs.slice(0, limit(panel)); say(L(`Entraram as ${xs.length} primeiras variáveis.`, `The first ${xs.length} variables were used.`), 'info'); }
  const t = gather(panel, xs, vs, say);
  if (!t) return null;
  const y01 = panel === 'logistica' && t.at.map(i => (String(S.data[pick.y][i]) === pick.one ? 1 : 0)), time = panel === 'serie' && t.at.map(i => (pick.time ? S.data[pick.time][i] : i + 1));
  const rows = t.rows.map((_, i) => [...(time ? [time[i]] : []), ...t.cols.map(c => c[i]), ...(y01 ? [y01[i]] : [])]);
  const yName = panel === 'logistica' && !['0', '1'].includes(pick.one) ? `${label(pick.y)} = ${pick.one}` : label(pick.y);
  const src = { y: vs ? '' : pick.y, xs: serieOne(panel, vs) ? [] : xs, time: panel === 'serie' ? pick.time : '', one: panel === 'logistica' ? pick.one : '', miss: pick.miss, out: pick.out };
  return [panel, panel === 'serie' && !vs ? [pick.time ? label(pick.time) : L('Período', 'Period')] : xs.map(label), yName, rows, t.note, vs, src];
}
export function use(panel) {
  const b = build(panel); if (!b) return false;
  put(...b);
  const n = b[3].length, bar = $(`base-${panel}`), s = bar?.querySelector('[data-state]'); if (s) s.innerHTML = state(panel, false);
  showToast(L(`${n} linhas na tabela. ${b[4]}`, `${n} rows in the table. ${b[4]}`), 'ok');
  return true;
}

/* ───────── preenchimento automático: a base chega sozinha à tabela de cada modelo ───────── */
// Vale para tabela vazia ou que ainda é a da base (ou do exemplo). O que a pessoa digitou ou colou nunca é trocado sem ela pedir
const auto = {}, seen = {}, now = () => `${S.epoch}|${S.rev}|${S.n}|${S.cols.length}`;
const current = id => [...$(id).children].map(r => [...r.querySelectorAll('input')].map(i => i.value)).filter(r => r.some(Boolean));
const tableId = panel => TABLES[panel][panel === 'serie' && isVar() ? 1 : 0][0];
export function stamp(id) { auto[id] = JSON.stringify(current(id)); seen[id] = now(); }
export const stampPanel = panel => stamp(tableId(panel));
const ours = id => { const t = current(id); return !t.length || JSON.stringify(t) === auto[id]; };
const srcOf = panel => { const s = notes[panel]?.id === tableId(panel) && tableSource(panel); return s && [s.y, s.time, ...s.xs].every(c => !c || S.cols.includes(c)) ? s : null; };
const quiet = () => {};
// Escolha inicial das colunas. Modelos de vários X começam com todas as que servem
function choose(panel) {
  if (!touched) guess();
  const vs = panel === 'serie' && isVar(), multi = ['multipla', 'logistica', 'regularizada', 'comparar'].includes(panel);
  if (panel === 'logistica' && !levels(pick.y)) { const two = S.cols.filter(levels); pick.y = two.find(c => levels(c).some(v => YES.test(String(v)))) || two[0] || pick.y; pick.one = ''; }
  if (wide || !(vs || multi)) return;
  const good = nums().filter(c => c !== pick.time && (vs || c !== pick.y) && !/^id$|^id_|_id$/i.test(c)), full = good.filter(c => { let k = 0, u = new Set(); for (const v of S.data[c]) if (v !== null && v !== '') { k++; if (u.size < 2) u.add(v); } return u.size > 1 && k >= 0.7 * S.n; });
  pick.xs = full.slice(0, vs ? 3 : Math.max(1, Math.min(limit(panel), Math.floor(S.n / 5))));
}
// Antes de desenhar a barra: a tabela precisa ser preenchida? Se não, a barra mostra as colunas que estão nela
function prepare(panel) {
  sync(); if (!TABLES[panel]) { choose(panel); return false; }
  const id = tableId(panel), src = srcOf(panel), was = seen[id];
  if (was === now() || !ours(id)) { if (!touched && src) Object.assign(pick, src); return false; }
  if (src && $(`panel-${panel}`).classList.contains('has-res')) { // há resultado: se os números das colunas dele não mudaram, ele fica
    const old = { ...pick, xs: [...pick.xs] }; Object.assign(pick, src);
    const b = build(panel, quiet), same = b && JSON.stringify(b[3].map(r => r.map(String)).filter(r => r.some(Boolean))) === auto[id];
    if (same) { seen[id] = now(); if (touched) Object.assign(pick, old); return false; }
    Object.assign(pick, old);
  }
  choose(panel); return true;
}
function state(panel, fill) {
  const id = tableId(panel); let why = '';
  if (fill) {
    const time = panel === 'serie' && !isVar() && pick.time ? S.data[pick.time] : null; // várias unidades por data não formam uma série
    const twice = time && new Set(time).size < time.length, b = twice ? null : build(panel, m => { why = m; });
    if (twice) why = L('Há mais de uma linha por período, e a série precisa de uma só.', 'There is more than one row per period, and a series needs only one.');
    if (b) { const had = $(`panel-${panel}`).classList.contains('has-res') && snapshot(panel); put(...b); if (had) showToast(L('A base mudou e a tabela foi atualizada.', 'The dataset changed and the table was updated.'), 'info', { label: L('Desfazer', 'Undo'), run: () => { restore(panel, had); stamp(id); } }); }
  }
  const s = srcOf(panel);
  if (s) { const same = panel === 'serie' && isVar() ? chosen(panel).join() === s.xs.join() : s.y === pick.y && s.time === (panel === 'serie' ? pick.time : '') && (oneX(panel) ? !pick.xs[0] || pick.xs[0] === s.xs[0] || pick.xs[0] === pick.y : panel === 'serie' || chosen(panel).join() === s.xs.join()); return same ? `✓ ${L('A tabela já está preenchida com a base.', 'The table is already filled with the dataset.')} ${esc(notes[panel].note)}` : ''; }
  return `${why ? `${why} ` : ''}${seen[id] !== now() && current(id).length ? L('A tabela abaixo tem dados que não são desta base. Para trocar, toque em "Preencher tabela".', 'The table below has data that is not from this dataset. To replace it, tap "Fill table".') : ''}`;
}
// Para o rascunho: depois de recarregar a página, o que era da base continua sendo
export function autoState() {
  const ids = Object.values(TABLES).flat().map(t => t[0]);
  return { ours: ids.filter(id => auto[id] && ours(id)), seen: ids.filter(id => seen[id] === now()), src: Object.fromEntries(Object.keys(TABLES).filter(p => notes[p] && tableSource(p)).map(p => [p, { id: notes[p].id, note: notes[p].note, src: notes[p].src }])), pick: { ...pick }, touched, wide };
}
export function restoreAuto(d) {
  if (!d) return;
  for (const [p, n] of Object.entries(d.src)) notes[p] = { ...n, text: current(n.id) };
  for (const id of d.ours) auto[id] = JSON.stringify(current(id));
  for (const id of d.seen) seen[id] = now();
  if (hasBase() && [d.pick.y, d.pick.time, ...d.pick.xs].every(c => !c || S.cols.includes(c))) { Object.assign(pick, d.pick); epoch = S.epoch; ({ touched, wide } = d); }
}
const serieOne = (panel, vs) => panel === 'serie' && !vs;

/* ───────── a mesma análise com outros dados (reusar.js) ───────── */
// Base feita só de séries do Banco Central: o que é preciso para baixar tudo de novo
export function sgsSource() {
  const sgs = S.sgs || [], date = S.cols.find(c => !sgs.includes(c)), code = c => c.split('_').pop();
  if (!sgs.length || S.gen.length || !date || S.cols.length !== sgs.length + 1 || !sgs.every(c => seriesName(code(c)).name === c)) return null;
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(S.data[date][0] || '');
  if (!m) return null;
  // até onde vai a base e o intervalo entre as linhas: é o que permite avisar quando sair dado novo (avisos.js)
  const d = S.data[date].map(v => String(v || '').slice(0, 10)), gaps = d.slice(1).map((v, i) => (Date.parse(v) - Date.parse(d[i])) / 864e5).filter(Number.isFinite).sort((a, b) => a - b), g = gaps[gaps.length >> 1];
  return { codes: sgs.map(code), from: `${m[3]}/${m[2]}/${m[1]}`, agg: S.agg || 'mean', end: d[d.length - 1], freq: g > 300 ? 'a' : g > 80 ? 't' : g > 25 ? 'm' : g > 5 ? 's' : 'd' };
}
// De onde veio a tabela que está na tela, se ninguém mexeu nela depois
export function tableSource(panel) {
  const t = notes[panel], now = t?.src && [...$(t.id).children].map(r => [...r.querySelectorAll('input')].map(i => i.value)).filter(r => r.some(Boolean));
  return now && now.length === t.text.length && now.every((r, i) => r.length === t.text[i].length && r.every((v, j) => v === t.text[i][j])) ? t.src : null;
}
const same = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export const findCol = name => S.cols.find(c => label(c) === name || c === name) || S.cols.find(c => same(name) && (same(label(c)) === same(name) || same(c) === same(name))) || '';
export const colType = c => S.types[c];
export const twoLevels = c => levels(c);
// Deixa a barra do modelo com estas colunas escolhidas
export function preset(o) { sync(); touched = wide = true; Object.assign(pick, o); }
// Colunas da base no formato que as análises salvas usam. null: já avisou o motivo
export function extract(panel, spec, vs) {
  preset(spec);
  const t = gather(panel, spec.xs, vs);
  if (!t) return null;
  const c = t.cols, time = () => t.at.map(i => String(spec.time ? S.data[spec.time][i] : i + 1));
  if (vs) return { note: t.note, dados: { labelsList: time(), matrix: t.rows.map((_, i) => c.map(v => v[i])), n: t.rows.length } };
  if (panel === 'serie') return { note: t.note, dados: { labels: time(), values: c[0], n: t.rows.length } };
  if (panel === 'logistica') return { note: t.note, dados: { Xs: c, Y: t.at.map(i => (String(S.data[spec.y][i]) === spec.one ? 1 : 0)), n: t.rows.length } };
  const Xs = c.slice(0, -1), Y = c[c.length - 1];
  return { note: t.note, dados: { Xs, Y, xs: Xs[0], ys: Y, n: Y.length } };
}
export function markTable(panel, vs, note, src) {
  const id = TABLES[panel][vs ? 1 : 0][0];
  notes[panel] = { note, id, src, text: current(id) };
  stamp(id);
}

async function compare(btn) {
  const xs = chosen('comparar').slice(0, limit('comparar'));
  if (!xs.length) { showToast(L('Escolha ao menos um X.', 'Choose at least one X.'), 'err'); return; }
  if (levels(pick.y)) { showToast(L('Y só tem dois valores. Use a regressão logística.', 'Y has only two values. Use logistic regression.'), 'err'); return; }
  const t = gather('comparar', xs, false);
  if (!t) return;
  btn.disabled = true;
  try { await runCompare({ Xs: t.cols.slice(0, -1), Y: t.cols[t.cols.length - 1], names: unique(xs.map(label)), yName: label(pick.y), note: t.note }); } finally { btn.disabled = false; }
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
  const box = $(id), row = inp.closest(`#${id} > *`), wide = Math.max(...m.map(r => r.length)), vs = id === 'var-data-rows', rr = panel === 'regularizada', MAXV = limit(panel), multi = ['multipla', 'logistica'].includes(panel) || (rr && (wide > 2 || window.rrGetExtras().length > 0));
  let r0 = [...box.children].indexOf(row), c0 = [...row.querySelectorAll('input')].indexOf(inp);
  const textCol = j => panel === 'serie' && c0 + j === 0;
  const head = r0 === 0 && m.length > 1 && m[0].some((c, j) => !textCol(j) && c && isNaN(toN(c))) && m[0].every((c, j) => textCol(j) || !c || isNaN(toN(c)));
  const names = head ? m.shift() : null, pre = PRE[panel];
  const empty = [...box.querySelectorAll('input')].every(i => !i.value);
  if (c0 === 0 && r0 === 0 && wide > 1 && (names || empty)) { // bloco inteiro: a tabela se ajusta às colunas coladas
    if (multi) {
      const k = Math.min(wide - 1, MAXV), cur = rr ? [$('rr-label-x').value, ...window.rrGetExtras()] : [...document.querySelectorAll(`#${pre}var-list .var-chip`)].map(c => (rr ? c : c.firstChild.textContent.trim().replace(/^X\d+: /, '')));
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

let later = 0;
document.addEventListener('slope:base', () => { clearTimeout(later); later = setTimeout(() => window.baseRerender(), 0); }); // carregada, desfeita ou editada em outro lugar
window.baseRerender = () => { const p = document.querySelector('.panel.active')?.id.slice(6); if (p) renderBase(p); };
