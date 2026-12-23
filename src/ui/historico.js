// Histórico: busca, filtro por modelo, renomear, duplicar e projetos.
// Projeto é um nome gravado em cada item da conta (dados.projeto): base, análises e relatórios com o mesmo nome formam o grupo.
import { S } from './econometria.js';
import { hasBase, shareTable } from './base.js';
import { modelReport } from './relatorioModelos.js';
import { detailPairs, kindName } from './modals.js';
import { showToast } from './notifications.js';
import { canRecalc, recalc, sectionHTML } from './recalculo.js';
import { compareSaved } from './compararSalvas.js';
import { reuse, refreshSaved } from './reusar.js';
import { presentSaved } from './apresentar.js';
import { isFresh } from './avisos.js';
import { duplicateAnalysis, fetchAnalysis, getProject, patchAnalysis, renameProject, saveAnalysisRequest, setProject } from '../services/analysisService.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
const MAX = 900000, REPORT = 40;
const NEW = '\u0001novo';
const f = { text: '', kind: '', proj: null }; // proj: null = todos, '' = sem projeto
let list = null;
const chosen = new Set(); // análises marcadas para comparar

const KINDS = () => ({ simples: L('Linear', 'Linear'), multipla: L('Múltipla', 'Multiple'), logistica: L('Logística', 'Logistic'), polinomial: L('Polinomial', 'Polynomial'), serie: L('Séries temporais', 'Time series'), quantilica: L('Quantílica', 'Quantile'), regularizada: L('Regularizada', 'Regularized'), construtor: L('Construtor', 'Builder'), risco_credito: L('Risco de Crédito', 'Credit Risk'), relatorio: L('Relatório', 'Report'), base: L('Base de dados', 'Dataset') });
const projOf = a => (typeof a.dados?.projeto === 'string' ? a.dados.projeto : '');
const projects = () => [...new Set([...(list || []).map(projOf), getProject()])].filter(Boolean).sort((a, b) => a.localeCompare(b));
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const opt = (v, t, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
const fail = e => showToast(e.message || String(e), 'err');
const reload = () => { window.loadHistory(); window.updateProfileStats(); };

export function mountHistory(items) {
  list = items;
  const bar = $('history-bar');
  if (!bar) return;
  if (!items) { bar.innerHTML = ''; return; }
  if (f.proj && !projects().includes(f.proj)) f.proj = null;
  items.forEach(a => { const p = projOf(a); if (p) $(`hitem-${a.id}`)?.querySelector('.history-date')?.insertAdjacentHTML('beforeend', `<span class="hist-tag">📁 ${esc(p)}</span>`); });
  for (const a of items) {
    const act = $(`hitem-${a.id}`)?.querySelector('.history-actions'), more = act?.querySelector('[data-h=more]');
    if (!more) continue;
    if (Array.isArray(a.dados?.fonte?.codes)) more.insertAdjacentHTML('beforebegin', `<button class="btn-ghost" style="font-size:12px;padding:6px 14px" data-h="fresh">🔄 ${L('Atualizar dados', 'Update data')}</button>`);
    if (canRecalc(a)) act.insertAdjacentHTML('beforeend', `<label class="hist-pick"><input type="checkbox" data-h="pick"> ${L('Comparar', 'Compare')}</label>`);
  }
  for (const id of chosen) { const e = $(`hitem-${id}`)?.querySelector('[data-h=pick]'); if (e) e.checked = true; else chosen.delete(id); }
  tagNews(); drawBar(); filter();
}
function tagNews() { for (const a of list || []) { const b = $(`hitem-${a.id}`)?.querySelector('[data-h=fresh]'), d = isFresh(a.id); if (!b) continue; b.parentElement.querySelector('.hist-novo')?.remove(); if (d) b.insertAdjacentHTML('afterend', `<span class="hist-tag hist-novo">🔔 ${L('dado novo até', 'new data up to')} ${d.split('-').reverse().join('/')}</span>`); } }
document.addEventListener('slope:aviso', tagNews);
export function forget(id) { chosen.delete(id); if (list) { list = list.filter(a => a.id !== id); drawBar(); filter(); } }

function drawBar() {
  const K = KINDS(), used = [...new Set(list.map(a => a.tipo))], P = projects();
  if (f.kind && !used.includes(f.kind)) f.kind = '';
  $('history-bar').innerHTML = `<div class="hist-tools">
    <label>${L('Buscar', 'Search')}<input type="search" data-h="text" value="${esc(f.text)}" placeholder="${L('Nome, variável ou projeto', 'Name, variable or project')}"></label>
    <label>${L('Tipo', 'Type')}<select data-h="kind">${opt('', L('Todos', 'All'))}${used.map(k => opt(k, K[k] || k, k === f.kind)).join('')}</select></label>
    <label>${L('Projeto', 'Project')}<select data-h="proj">${opt('*', L('Todos', 'All'), f.proj === null)}${opt('', L('Sem projeto', 'No project'), f.proj === '')}${P.map(p => opt(p, p, p === f.proj)).join('')}${opt(NEW, L('+ Novo projeto', '+ New project'))}</select></label></div>
    <div id="hist-new"></div>${box()}<div id="hist-sel"></div><p class="hist-count" role="status"></p>`;
}
// Quadro do projeto escolhido
function box() {
  const cur = getProject(), b = (h, t, main, off) => `<button type="button" class="${main ? 'btn-primary' : 'btn-ghost'}" data-h="${h}"${off ? ' disabled' : ''}>${t}</button>`;
  if (!f.proj) return cur ? `<div class="hist-proj">${L('O que você salvar entra no projeto', 'What you save goes into the project')} <b>${esc(cur)}</b>. <span class="base-row" style="display:inline-flex;margin:0 0 0 6px">${b('goto', L('Ver projeto', 'See project'))}${b('leave', L('Parar', 'Stop'))}</span></div>` : '';
  const it = list.filter(a => projOf(a) === f.proj), n = k => it.filter(k).length, bases = n(a => a.tipo === 'base'), reps = n(a => a.tipo === 'relatorio'), on = cur === f.proj, any = it.length - bases > 0;
  return `<div class="hist-proj"><b>📁 ${esc(f.proj)}</b> · ${bases} ${L('base(s)', 'dataset(s)')} · ${it.length - bases - reps} ${L('análise(s)', 'analysis(es)')} · ${reps} ${L('relatório(s)', 'report(s)')}
    <div class="base-row" style="margin-top:8px">${b('report', L('Relatório do projeto', 'Project report'), any, !any)}${b('base', L('Salvar a base aqui', 'Save the dataset here'), !any, !hasBase())}</div>
    <details><summary>${L('Mais opções do projeto', 'More project options')}</summary>
      <div>${on ? L('O que você salvar entra neste projeto.', 'What you save goes into this project.') : L('Novas análises não entram neste projeto.', 'New analyses do not go into this project.')}</div>
      <div class="base-row">${on ? b('leave', L('Parar de salvar aqui', 'Stop saving here')) : b('join', L('Salvar novas análises aqui', 'Save new analyses here'))}${b('pname', L('Renomear', 'Rename'))}${it.length ? b('undo', L('Desfazer projeto', 'Ungroup project')) : ''}</div>
      <div class="pred-hint">${hasBase() ? L(`Base aberta: ${esc(S.fileName || 'dados do Construtor')}, ${S.n} linhas. Ao salvar, todas as linhas vão para a sua conta.`, `Open dataset: ${esc(S.fileName || 'Builder data')}, ${S.n} rows. Saving sends every row to your account.`) : L('Para guardar uma base, abra os dados antes, em Dados.', 'To store a dataset, open the data first, under Data.')}</div></details><div id="hist-pname"></div></div>`;
}

function drawSel() {
  const n = chosen.size;
  $('hist-sel').innerHTML = n ? `<div class="hist-proj hist-sel">${n < 2 ? L('1 análise marcada. Marque outra para comparar.', '1 analysis selected. Select another to compare.') : L(`${n} análises marcadas.`, `${n} analyses selected.`)} <span class="base-row" style="display:inline-flex;margin:0 0 0 6px"><button type="button" class="btn-primary" data-h="cmp"${n < 2 ? ' disabled' : ''}>${L('Comparar lado a lado', 'Compare side by side')}</button><button type="button" class="btn-ghost" data-h="unpick">${L('Limpar', 'Clear')}</button></span></div>` : '';
}
function filter() {
  drawSel();
  const words = plain(f.text).split(/\s+/).filter(Boolean), K = KINDS(); let shown = 0;
  for (const a of list) {
    const e = $(`hitem-${a.id}`); if (!e) continue;
    const d = a.dados || {}, hay = plain([a.nome, a.label_x, a.label_y, d.labelX, d.labelY, projOf(a), K[a.tipo], (Array.isArray(d.cols) ? d.cols : []).join(' ')].join(' '));
    const ok = (!f.kind || a.tipo === f.kind) && (f.proj === null || projOf(a) === f.proj) && words.every(w => hay.includes(w));
    e.style.display = ok ? '' : 'none'; if (ok) shown++;
  }
  const c = $('history-bar').querySelector('.hist-count');
  if (c) c.textContent = shown === list.length ? L(`${shown} item(ns)`, `${shown} item(s)`) : shown ? L(`${shown} de ${list.length}`, `${shown} of ${list.length}`) : list.length ? L('Nada com esse filtro.', 'Nothing matches this filter.') : '';
}

/* ───────── ações ───────── */
const form = (id, label, value, go) => `<div class="hist-edit"><input type="text" id="${id}" maxlength="${go === 'rename' ? 120 : 60}" value="${esc(value)}" aria-label="${label}" placeholder="${label}"><button type="button" class="btn-primary" data-h="${go}">${L('Salvar', 'Save')}</button><button type="button" class="btn-ghost" data-h="cancel">${L('Cancelar', 'Cancel')}</button></div>`;
const focus = id => { const e = $(id); e.focus(); e.select(); };

async function saveBase() {
  const cell = v => (v === null || v === undefined ? '' : v), cols = S.cols.map(c => S.labels?.[c] || c);
  const dados = { cols, rows: Array.from({ length: S.n }, (_, i) => S.cols.map(c => cell(S.data[c][i]))), n: S.n, file: S.fileName || '' };
  if (new Blob([JSON.stringify(dados)]).size > MAX) throw new Error(L('Base grande demais para a conta (limite de 0,9 MB). Tire linhas ou colunas.', 'Dataset too large for the account (0.9 MB limit). Remove rows or columns.'));
  await saveAnalysisRequest({ nome: S.fileName || L('Base de dados', 'Dataset'), tipo: 'base', dados }, f.proj);
  showToast(L('Base salva no projeto.', 'Dataset saved to the project.'), 'ok');
  reload();
}
export function openBase(a) {
  const d = a.dados || {};
  if (!Array.isArray(d.rows) || !Array.isArray(d.cols)) throw new Error('base');
  if (shareTable([d.cols, ...d.rows.filter(Array.isArray)], d.file || a.nome)) window.openMeusDados();
}

// Uma análise como parte de relatório; x é o resultado já recalculado, quando existe
export async function sectionFor(a, x) {
  const html = await sectionHTML(a, x), kv = detailPairs(a).filter(r => !(html.includes('<table') && /^β/.test(r[0])) && !/^(Modelo|Model)$/.test(r[0])); // coeficientes já estão na tabela
  return { title: a.nome, kv: [[L('Modelo', 'Model'), kindName(a).replace(/&amp;/g, '&')], [L('Salva em', 'Saved on'), new Date(a.created_at).toLocaleDateString(document.documentElement.lang)], ...kv], html };
}
async function report() {
  const it = list.filter(a => projOf(a) === f.proj).reverse(), work = it.filter(a => !['base', 'relatorio'].includes(a.tipo)), name = f.proj;
  if (!work.length) { showToast(L('O projeto ainda não tem análises.', 'The project has no analyses yet.'), 'err'); return; }
  showToast(L('Montando o relatório…', 'Building the report…'), 'info');
  const full = [];
  for (let i = 0; i < Math.min(work.length, REPORT); i += 5) full.push(...await Promise.all(work.slice(i, Math.min(i + 5, REPORT)).map(a => fetchAnalysis(a.id))));
  const names = k => it.filter(a => a.tipo === k).map(a => a.nome).join('; ');
  const secs = [];
  for (const a of full) secs.push(await sectionFor(a));
  modelReport({
    name, secs,
    id: [[L('Bases', 'Datasets'), names('base')], [L('Relatórios', 'Reports'), names('relatorio')], [L('Análises', 'Analyses'), work.length > REPORT ? L(`${REPORT} primeiras de ${work.length}`, `first ${REPORT} of ${work.length}`) : String(work.length)]].filter(r => r[1]),
  });
}

const PANEL = {
  goto: () => { f.proj = getProject(); drawBar(); filter(); },
  leave: () => { setProject(''); if (f.proj && !projects().includes(f.proj)) f.proj = null; drawBar(); filter(); },
  join: () => { setProject(f.proj); drawBar(); filter(); },
  base: saveBase, report,
  unpick: () => { chosen.clear(); document.querySelectorAll('#history-list [data-h=pick]').forEach(e => { e.checked = false; }); drawSel(); },
  cmp: async () => { showToast(L('Comparando…', 'Comparing…'), 'info'); const l = []; for (const id of chosen) l.push(await recalc(await fetchAnalysis(id))); compareSaved(l); },
  pname: () => { $('hist-pname').innerHTML = form('hist-pn', L('Novo nome do projeto', 'New project name'), f.proj, 'prename'); focus('hist-pn'); },
  prename: async () => { const v = $('hist-pn').value.trim(); if (!v) { fail(L('Escreva um nome.', 'Enter a name.')); return; } if (v !== f.proj && projects().includes(v) && !confirm(L(`Já existe "${v}". Juntar os dois projetos?`, `"${v}" already exists. Merge the two projects?`))) return; await renameProject(f.proj, v); if (getProject() === f.proj) setProject(v); f.proj = v; reload(); },
  undo: async () => { if (!confirm(L('Desfazer o projeto? As análises continuam salvas, sem grupo.', 'Ungroup the project? Its analyses stay saved, without a group.'))) return; await renameProject(f.proj, ''); if (getProject() === f.proj) setProject(''); f.proj = null; reload(); },
  pnew: () => { const v = $('hist-np').value.trim().slice(0, 60); if (!v) { fail(L('Escreva um nome.', 'Enter a name.')); return; } setProject(v); f.proj = v; drawBar(); filter(); },
  cancel: () => { drawBar(); filter(); },
};
async function onBar(e) {
  const b = e.target.closest('button[data-h]'); if (!b) return;
  b.disabled = true;
  try { await PANEL[b.dataset.h](); } catch (err) { fail(err); } finally { b.disabled = b.dataset.h === 'base' && !hasBase(); }
}
function onField(e) {
  const k = e.target.dataset.h, v = e.target.value;
  if (k === 'text') f.text = v; else if (k === 'kind') f.kind = v;
  else if (k === 'proj' && e.type === 'change') {
    if (v === NEW) { $('hist-new').innerHTML = form('hist-np', L('Nome do projeto', 'Project name'), '', 'pnew'); focus('hist-np'); return; }
    f.proj = v === '*' ? null : v; drawBar();
  } else return;
  filter();
}
async function onList(e) {
  const b = e.target.closest('[data-h]'), card = b?.closest('.history-item'); if (!b || b.matches('select,input')) return;
  if (b.dataset.h === 'pick') return;
  const id = card.id.slice(6), a = list.find(x => x.id === id), box = card.querySelector('.hist-edit'), k = b.dataset.h;
  const show = html => { box?.remove(); card.insertAdjacentHTML('beforeend', html); };
  try {
    if (k === 'more') {
      b.setAttribute('aria-expanded', String(!box)); if (box) { box.remove(); return; }
      show(`<div class="hist-edit"><button type="button" class="btn-ghost" data-h="name">${L('Renomear', 'Rename')}</button><button type="button" class="btn-ghost" data-h="copy">${L('Duplicar', 'Duplicate')}</button><button type="button" class="btn-ghost" data-h="move">${projOf(a) ? L('Mudar de projeto', 'Change project') : L('Pôr em um projeto', 'Add to a project')}</button>${['base', 'relatorio'].includes(a.tipo) ? '' : `<button type="button" class="btn-ghost" data-h="link">${a.dados?.linkPublico ? L('🔗 Link ativo', '🔗 Active link') : L('🔗 Criar link', '🔗 Create link')}</button><button type="button" class="btn-ghost pc-only" data-h="show">${L('▶ Apresentar', '▶ Present')}</button>`}${canRecalc(a) ? `<button type="button" class="btn-ghost" data-h="reuse"${hasBase() ? '' : ' disabled'}>${L('Usar com a base atual', 'Use with current dataset')}</button>${hasBase() ? '' : `<span class="pred-hint">${L('Para usar com outros dados, abra a base antes, em Dados.', 'To use it with other data, open the dataset first, under Data.')}</span>`}` : ''}</div>`);
    } else if (k === 'cancel') { box.remove(); card.querySelector('[data-h=more]').setAttribute('aria-expanded', 'false'); }
    else if (k === 'name') { show(form('hist-n', L('Nome', 'Name'), a.nome, 'rename')); focus('hist-n'); }
    else if (k === 'move') { show(`<div class="hist-edit"><input type="text" id="hist-m" list="hist-ps" maxlength="60" value="${esc(projOf(a) || getProject())}" aria-label="${L('Projeto', 'Project')}" placeholder="${L('Nome do projeto (vazio tira)', 'Project name (empty removes)')}"><datalist id="hist-ps">${projects().map(p => opt(p, p)).join('')}</datalist><button type="button" class="btn-primary" data-h="moved">${L('Salvar', 'Save')}</button><button type="button" class="btn-ghost" data-h="cancel">${L('Cancelar', 'Cancel')}</button></div>`); focus('hist-m'); }
    else if (k === 'link') window.copyShareLink(id);
    else if (k === 'show') { b.disabled = true; try { await presentSaved(id); } finally { b.disabled = false; } }
    else {
      b.disabled = true;
      if (k === 'reuse' || k === 'fresh') { try { await (k === 'reuse' ? reuse : refreshSaved)(await fetchAnalysis(id)); } finally { b.disabled = false; } return; }
      if (k === 'rename') { const v = $('hist-n').value.trim(); if (!v) throw new Error(L('Escreva um nome.', 'Enter a name.')); await patchAnalysis(id, { nome: v }); showToast(L('Nome alterado.', 'Renamed.'), 'ok'); }
      else if (k === 'copy') { await duplicateAnalysis(id); showToast(L('Cópia criada.', 'Copy created.'), 'ok'); }
      else if (k === 'moved') { const v = $('hist-m').value.trim(); await patchAnalysis(id, { projeto: v }); showToast(v ? L(`Está no projeto ${v}.`, `Now in project ${v}.`) : L('Fora de projetos.', 'Not in any project.'), 'ok'); }
      reload();
    }
  } catch (err) { b.disabled = false; fail(err); }
}
const enter = e => { if (e.key === 'Enter' && e.target.matches('.hist-edit input')) { e.preventDefault(); e.target.closest('.hist-edit').querySelector('.btn-primary').click(); } };

for (const [id, click] of [['history-bar', onBar], ['history-list', onList]]) { const e = $(id); e.addEventListener('click', click); e.addEventListener('keydown', enter); }
$('history-list').addEventListener('change', e => {
  if (e.target.dataset.h !== 'pick') return;
  const id = e.target.closest('.history-item').id.slice(6);
  if (e.target.checked && chosen.size >= 5) { e.target.checked = false; showToast(L('Compare até 5 por vez.', 'Compare up to 5 at a time.'), 'err'); return; }
  if (e.target.checked) chosen.add(id); else chosen.delete(id);
  drawSel();
});
for (const ev of ['input', 'change']) $('history-bar').addEventListener(ev, onField);
document.addEventListener('slope:base', () => { if (list && $('panel-historico').classList.contains('active')) { drawBar(); filter(); } });
