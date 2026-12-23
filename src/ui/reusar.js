// A mesma análise com outros dados: com a base aberta, ou com as séries do Banco Central baixadas de novo.
import { S, fetchSgs, joinSeries, undoData } from './econometria.js';
import { colType, extract, findCol, hasBase, markTable, mayReplace, preset, renderBase, sgsSource, tableSource, twoLevels } from './base.js';
import { loadAnalysis } from './modals.js';
import { PANEL } from './recalculo.js';
import { showToast } from './notifications.js';
import { setOnSave } from '../services/analysisService.js';
import { L } from '../core/utils.js';

const br = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const isVar = a => a.tipo === 'serie' && a.dados?.modelo === 'var';
const list = v => (Array.isArray(v) ? v.map(String) : []);

// Troca só os dados: nomes, ajustes e modelo continuam os da análise salva
async function run(a, spec) {
  const panel = PANEL[a.tipo], vs = isVar(a), got = extract(panel, spec, vs);
  if (!got) return null;
  const { backtest, projeto, xs, ys, Xs, Y, ...rest } = a.dados, d = { ...rest, ...(projeto ? { projeto } : {}), ...got.dados };
  if (panel === 'regularizada' && !rest.varNames) { delete d.Xs; delete d.Y; }
  await loadAnalysis({ ...a, dados: d });
  markTable(panel, vs, got.note, spec);
  return { n: got.dados.n, note: got.note };
}

// Nomes da análise salva → colunas da base aberta
function match(a) {
  const d = a.dados || {}, panel = PANEL[a.tipo], vs = isVar(a), lost = [], num = n => { const c = findCol(n); if (!c || colType(c) !== 'num') { lost.push(n); return ''; } return c; };
  const spec = { y: '', xs: [], time: '', one: '' }, y = a.label_y || d.labelY || 'Y', x = a.label_x || d.labelX || 'X';
  if (vs) { spec.xs = list(d.varNames).map(num); spec.time = findCol(d.labelX); }
  else if (panel === 'serie') { spec.y = num(y); spec.time = findCol(d.labelX); }
  else {
    spec.xs = (d.varNames ? list(d.varNames) : [x]).map(num);
    if (panel === 'logistica') {
      const m = /^(.*) = (.+)$/.exec(y); let c = findCol(y), one = '1'; if (!c && m) { c = findCol(m[1]); one = m[2]; }
      const lv = c && twoLevels(c)?.map(String); if (lv?.includes(one)) { spec.y = c; spec.one = one; } else lost.push(y);
    } else spec.y = num(y);
  }
  return { spec, lost };
}
export async function reuse(a) {
  if (!hasBase()) { showToast(L('Abra uma base antes, em Dados.', 'Open a dataset first, under Data.'), 'err'); return; }
  const { spec, lost } = match(a), panel = PANEL[a.tipo];
  if (lost.length) { // abre a análise como foi salva, com a barra pronta para escolher as colunas
    await loadAnalysis(a);
    preset({ ...spec, xs: spec.xs.filter(Boolean) }); renderBase(panel);
    document.querySelector(`#panel-${panel}.folded > .res-bar [data-fold]`)?.click(); // os dados ficam recolhidos depois do cálculo
    setTimeout(() => document.getElementById(`base-${panel}`).scrollIntoView({ block: 'center' }), 700); // depois da rolagem até o resultado
    showToast(L(`A base não tem: ${lost.join(', ')}. Escolha as colunas acima e toque em "Preencher tabela".`, `The dataset lacks: ${lost.join(', ')}. Choose the columns above and tap "Fill table".`), 'info');
    return;
  }
  const r = await run(a, { ...spec, miss: 'drop', out: 'keep' });
  if (r) showToast(L(`Mesma análise com a base atual: ${r.n} linhas. ${r.note} Salve para guardar.`, `Same analysis with the current dataset: ${r.n} rows. ${r.note} Save to keep it.`), 'ok');
}

/* ───────── Banco Central de novo ───────── */
const span = () => { const c = S.cols.find(x => !(S.sgs || []).includes(x)); return { n: S.n, end: String(S.data[c]?.[S.n - 1] || '').slice(0, 10).split('-').reverse().join('/') }; };
async function download({ codes, from, agg }) {
  if (!mayReplace()) return null;
  const undo = undoData();
  showToast(L('Baixando do Banco Central…', 'Downloading from the Central Bank…'), 'info');
  joinSeries(await fetchSgs({ codes, from, to: br(new Date()) }), { agg, add: false });
  return { ...span(), undo };
}
const news = (before, r) => (r.n > before ? L(`${r.n - before} linha(s) nova(s), até ${r.end}.`, `${r.n - before} new row(s), up to ${r.end}.`) : L(`Nenhuma linha nova. Dados até ${r.end}.`, `No new rows. Data up to ${r.end}.`));
export async function refreshBase() {
  const src = sgsSource(), n = S.n; if (!src) return;
  try { const r = await download(src); if (r) showToast(news(n, r), 'ok', r.undo && { label: L('Desfazer', 'Undo'), run: r.undo }); } catch (e) { showToast(e.message, 'err'); }
}
export async function refreshSaved(a) {
  const f = a.dados?.fonte || {}, codes = list(f.codes).filter(c => /^\d{1,6}$/.test(c));
  if (!codes.length || !/^\d\d\/\d\d\/\d{4}$/.test(f.from || '')) throw new Error(L('Esta análise não guarda a origem dos dados.', 'This analysis does not store its data source.'));
  const base = await download({ codes, from: f.from, agg: ['mean', 'last', 'sum'].includes(f.agg) ? f.agg : 'mean' });
  if (!base) return;
  const has = c => S.cols.includes(c), spec = { y: String(f.y || ''), xs: list(f.xs), time: String(f.time || ''), one: '', miss: ['median', 'mean', 'prev', 'interp'].includes(f.miss) ? f.miss : 'drop', out: ['cap', 'drop'].includes(f.out) ? f.out : 'keep' };
  if (![spec.y, spec.time, ...spec.xs].filter(Boolean).every(has)) throw new Error(L('As colunas mudaram. Monte a análise de novo.', 'The columns changed. Build the analysis again.'));
  const old = a.dados.n, r = await run(a, spec);
  if (r) showToast(`${news(old, { n: r.n, end: base.end })} ${L('Salve para guardar.', 'Save to keep it.')}`, 'ok', base.undo && { label: L('Voltar à base anterior', 'Restore previous dataset'), run: base.undo });
}

// Ao salvar, vai junto de onde vieram os dados: códigos, início e colunas. Só quando a tabela é a da base, sem mudanças
setOnSave(p => {
  const panel = PANEL[p.tipo], t = panel && tableSource(panel), src = t && sgsSource();
  return src && [t.y, t.time, ...t.xs].filter(Boolean).every(c => S.cols.includes(c)) ? { fonte: { ...src, ...t } } : {};
});
