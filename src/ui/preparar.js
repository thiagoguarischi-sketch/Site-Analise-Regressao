// "Preparar série", em Meus dados: cria uma coluna nova a partir de outra. A coluna original não muda.
import { S, addColumn, fetchSgs, undoData } from './econometria.js';
import { hasBase } from './base.js';
import { isDate, isId } from './raiox.js';
import { parseDate } from './datas.js';
import { base100, deflate, rolling12, step, yearly } from '../core/series.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

const st = { col: '', op: 'ret', infl: '' };
const label = c => S.labels?.[c] || c;
const OPS = () => [
  ['ret', L('Retorno (%)', 'Return (%)'), L('Variação contra a linha anterior no tempo.', 'Change from the previous row in time.'), L('retorno %', 'return %')],
  ['log', L('Log-retorno (%)', 'Log return (%)'), L('Como o retorno, mas soma ao longo do tempo. Exige valores positivos.', 'Like the return, but adds up over time. Requires positive values.'), L('log-retorno %', 'log return %')],
  ['a12', L('Variação em 12 meses (%)', '12-month change (%)'), L('Contra o mesmo período do ano anterior. Para níveis: preço, PIB, índice.', 'Against the same period of the previous year. For levels: price, GDP, index.'), L('var. 12 meses %', '12-month change %')],
  ['ac12', L('Acumular 12 meses (%)', 'Accumulate 12 months (%)'), L('Para taxas mensais em %, como o IPCA no mês.', 'For monthly rates in %, such as monthly IPCA.'), L('acum. 12 meses %', '12-month total %')],
  ['real', L('Descontar a inflação', 'Adjust for inflation'), L('Valores em dinheiro do último mês com inflação publicada.', 'Values in money of the latest month with published inflation.'), L('real', 'real')],
  ['b100', L('Base 100', 'Base 100'), L('A primeira data vale 100. Bom para comparar séries.', 'The first date equals 100. Good for comparing series.'), L('base 100', 'base 100')],
];
const dates = () => S.cols.filter(isDate);
const nums = () => S.cols.filter(c => S.types[c] === 'num' && !isDate(c) && !isId(c));
const opt = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const field = (t, html) => `<label class="base-f"><span>${t}</span>${html}</label>`;

export function drawPreparar(box) {
  if (!box) return;
  const n = hasBase() ? nums() : [];
  if (!n.length || !dates().length) { box.innerHTML = ''; return; } // sem data não há "linha anterior"
  if (!n.includes(st.col)) st.col = n[0];
  if (st.infl && !n.includes(st.infl)) st.infl = '';
  const op = OPS().find(o => o[0] === st.op);
  box.innerHTML = `<div class="card"><div class="card-title">🧪 ${L('Preparar série', 'Prepare series')}</div><p class="base-msg" style="margin:0 0 4px">${L('Cria uma coluna nova, pronta para os modelos. A original não muda.', 'Creates a new column, ready for the models. The original does not change.')}</p>
    <div class="base-fields">${field(L('Coluna', 'Column'), `<select data-pk="col">${opt(n.map(c => [c, label(c)]), st.col)}</select>`)}${field(L('O que fazer', 'What to do'), `<select data-pk="op">${opt(OPS(), st.op)}</select>`)}${st.op === 'real' ? field(L('Inflação do mês (%)', 'Monthly inflation (%)'), `<select data-pk="infl">${opt([['', L('IPCA (Banco Central)', 'IPCA (Central Bank)')], ...n.filter(c => c !== st.col).map(c => [c, label(c)])], st.infl)}</select>`) : ''}</div>
    <p class="base-info">${op[2]}</p><div class="base-row"><button type="button" class="btn-primary" data-pgo>${L('Criar coluna', 'Create column')}</button></div></div>`;
}
const SAY = () => ({
  datas: L('A coluna de data tem poucas datas válidas.', 'The date column has too few valid dates.'), repetida: L('Há datas repetidas: a base tem várias unidades por data. Use as variáveis criadas no Construtor.', 'There are repeated dates: the dataset has several units per date. Use created variables in the Builder.'),
  mensal: L('Esta conta precisa de uma linha por mês.', 'This calculation needs one row per month.'), inflacao: L('A inflação não tem valores no período.', 'Inflation has no values in the period.'), vazia: L('A coluna não tem valores.', 'The column has no values.'),
});
async function create() {
  const d = S.data[dates()[0]], x = S.data[st.col], [k, , , tag] = OPS().find(o => o[0] === st.op), name = label(st.col), epoch = S.epoch; let v, base = '';
  if (k === 'ret' || k === 'log') v = step(d, x, k === 'log');
  else if (k === 'a12') v = yearly(d, x);
  else if (k === 'ac12') v = rolling12(d, x);
  else if (k === 'b100') v = base100(d, x);
  else {
    let infl;
    if (st.infl) infl = d.map((t, i) => [t, S.data[st.infl][i]]);
    else {
      const lo = Math.min(...d.map(parseDate).filter(t => t !== null)), h = new Date(), p = q => String(q).padStart(2, '0');
      showToast(L('Baixando o IPCA…', 'Downloading IPCA…'), 'info');
      infl = (await fetchSgs({ codes: ['433'], from: `01/${p(Math.floor(lo / 100) % 100)}/${Math.floor(lo / 10000)}`, to: `${p(h.getDate())}/${p(h.getMonth() + 1)}/${h.getFullYear()}` }))[0].rows;
    }
    const r = deflate(d, x, infl); v = r.values; base = r.base;
  }
  if (epoch !== S.epoch) return;
  const n = v.filter(q => q !== null).length; if (!n) throw new Error(L('A conta não gerou nenhum valor.', 'The calculation produced no values.'));
  const undo = undoData(), title = `${name} (${tag}${base ? ` ${base}` : ''})`, gap = x.filter(q => q !== null).length - n;
  addColumn(`${st.col}_${k}`, title, v);
  showToast(L(`Coluna criada: ${title}.${gap > 0 ? ` ${gap} linha(s) sem valor.` : ''}`, `Column created: ${title}.${gap > 0 ? ` ${gap} row(s) with no value.` : ''}`), 'ok', undo && { label: L('Desfazer', 'Undo'), run: () => { undo(); document.dispatchEvent(new Event('slope:base')); } });
}
export function initPreparar(root) {
  root.addEventListener('change', e => { const k = e.target.dataset.pk; if (!k) return; st[k] = e.target.value; const b = document.getElementById('md-prep'); drawPreparar(b); b.querySelector(`[data-pk=${k}]`).focus({ preventScroll: true }); });
  root.addEventListener('click', e => { const b = e.target.closest('[data-pgo]'); if (!b) return; b.disabled = true; create().catch(x => showToast(SAY()[x.message] || x.message, 'err')).finally(() => { b.disabled = false; }); });
}
