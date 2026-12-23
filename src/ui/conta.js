// Modelos do Construtor na conta: salvar, listar, reabrir e excluir, sempre pelo servidor (BFF).
// Vão a especificação (fórmula, amostra, variáveis criadas) e os resultados agregados. As linhas da base nunca são enviadas.

import { dec } from '../core/utils.js';
import { askLogin } from '../services/supabaseService.js';
import { saveAnalysisRequest, deleteAnalysisRequest, fetchAnalyses, fetchAnalysis } from '../services/analysisService.js';
import { exportSpec, applySpec, missingCols } from './construtor.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lang = () => document.documentElement.lang || 'pt-BR';
const TIPO = 'construtor', MAX = 900000;
let C = null; // { getS, toast, getModels, addModels, tableHTML, famName, showSub }
let opened = null; // modelo reaberto: { id, name, date, spec, rec, state, missing, same }
let list = null, listErr = '';

export const setupConta = (ctx) => { C = ctx; };

/* ───────── limpeza do que volta da conta ───────── */
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : typeof v === 'number' ? String(v) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strs = (v) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).slice(0, 200) : []);
function cleanRec(m) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.coefs)) return null;
  const o = {};
  ['formula', 'depvar', 'se_type', 'se_time', 'se_unit', 'unit', 'time', 'weight', 'exposure', 'base', 'family', 'label', 'filter'].forEach((k) => { if (m[k] !== undefined && m[k] !== null) o[k] = str(m[k], 2000); });
  ['r2', 'r2_adj', 'r2_within', 'pseudo_r2', 'll', 'tau', 'lower', 'upper', 'se_lag', 'steps', 'lag_min', 'lag_max'].forEach((k) => { if (m[k] !== undefined) o[k] = num(m[k]); });
  ['system', 'collapse'].forEach((k) => { if (m[k] !== undefined) o[k] = !!m[k]; });
  ['gmm_endo', 'gmm_pred'].forEach((k) => { if (m[k] !== undefined) o[k] = strs(m[k]); });
  return { filter: '', weight: '', ...o, id: num(m.id) ?? Date.now() + Math.random(), name: str(m.name, 120), n: num(m.n) ?? 0, fe: strs(m.fe), cluster: strs(m.cluster),
    panel: m.panel && typeof m.panel === 'object' ? { id: str(m.panel.id), time: str(m.panel.time) } : null, cuts: m.cuts && typeof m.cuts === 'object' ? m.cuts : null,
    coefs: m.coefs.slice(0, 5000).map((c) => ({ name: str(c && c.name), coef: num(c && c.coef), se: num(c && c.se), p: num(c && c.p) })) };
}

/* ───────── salvar ───────── */
const autoName = (rec) => (/^(\(\d+\))?$/.test(rec.name.trim()) ? `${C.famName(rec)} · ${rec.depvar}` : rec.name.trim());
async function send(nome, dados, label_y) {
  if (new Blob([JSON.stringify(dados)]).size > MAX) throw new Error('modelo grande demais para a conta. Use menos categorias.');
  const { id } = await saveAnalysisRequest({ nome, tipo: TIPO, label_y, dados });
  list = null; refreshLists(); window.loadHistory?.(); window.updateProfileStats?.();
  return String(id || '');
}
async function guard(btn, fn) {
  if (await askLogin(() => guard(btn, fn))) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { C.toast(`Erro ao salvar: ${e.message}`, 'err'); } finally { btn.disabled = false; }
}
export const saveModel = (btn, rec, spec) => guard(btn, async () => {
  const nome = autoName(rec);
  await send(nome, { v: 1, kind: 'modelo', spec, models: [{ ...rec, name: nome }] }, rec.depvar);
  C.toast('Modelo salvo na conta.');
});
// Atualizar = gravar o novo e só então apagar o anterior
export const updateModel = (btn, rec, spec) => guard(btn, async () => {
  const o = opened; if (!o) return;
  const id = await send(o.name, { v: 1, kind: 'modelo', spec, models: [{ ...rec, name: o.name }] }, rec.depvar);
  await deleteAnalysisRequest(o.id).catch(() => { /* já apagado no histórico */ });
  Object.assign(o, { id, spec, rec: cleanRec({ ...rec, name: o.name }), date: new Date().toISOString() });
  list = null; refreshLists(); window.loadHistory?.(); checkSaved(rec, spec);
  C.toast('Modelo atualizado na conta.');
});
export const saveTable = (btn, name) => guard(btn, async () => {
  const ms = C.getModels(); if (!ms.length) return;
  await send(name.trim() || 'Tabela de modelos', { v: 1, kind: 'tabela', models: ms }, ms[0].depvar);
  C.toast('Tabela salva na conta.');
});

/* ───────── reabrir ───────── */
export async function openSaved(a) {
  const d = a.dados || {}, ms = (Array.isArray(d.models) ? d.models : []).map(cleanRec).filter(Boolean);
  if (!ms.length) throw new Error('modelo salvo ilegível.');
  if (d.kind === 'tabela') { C.addModels(ms); C.showSub('cmp'); return; }
  opened = { id: String(a.id || ''), name: str(a.nome, 120), date: a.created_at, spec: d.spec || {}, rec: ms[0], state: 'wait', missing: [], same: null };
  C.showSub('reg');
  await dataLoaded(true);
  $('#eco-saved')?.scrollIntoView({ block: 'nearest' });
}
export async function dataLoaded(now = false) {
  if (!opened) return;
  const o = opened, has = C.getS().cols.length > 0;
  o.same = null; o.missing = has ? missingCols(o.spec) : [];
  o.state = !has ? 'wait' : o.missing.length ? 'miss' : 'ok';
  if (o.state === 'ok') { try { await applySpec(o.spec); if (now) C.clear(); } catch (e) { o.state = 'err'; o.err = e.message; } }
  drawOpened();
}
// unidade e tempo só contam quando o modelo os usa
const cmpKey = (s) => { const on = (c) => ((s.cols || []).includes(c) ? c : ''); return JSON.stringify({ ...s, cols: 0, id: on(s.id), time: on(s.time) }); };
// Depois de estimar a mesma especificação, diz se o resultado bate com o salvo
export function checkSaved(rec, spec) {
  if (!opened) return;
  const a = opened.rec, near = (x, y) => x === y || (x === null && y === undefined) || Math.abs(x - y) <= 1e-6 * Math.max(1e-8, Math.abs(x), Math.abs(y));
  opened.same = cmpKey(spec) !== cmpKey(opened.spec) ? null : a.n === rec.n && a.coefs.length === rec.coefs.length && a.coefs.every((c, i) => c.name === rec.coefs[i].name && near(c.coef, rec.coefs[i].coef) && near(c.se, rec.coefs[i].se));
  drawOpened();
}
export function forgetSame() { if (opened) { opened.same = null; drawOpened(); } }
export const isOpened = () => !!opened;
export function drawOpened() {
  const el = $('#eco-saved'); if (!el) return;
  if (!opened) { el.innerHTML = ''; return; }
  const o = opened, msg = o.state === 'wait' ? '<div class="eco-warn">Carregue a base em Dados para estimar de novo. As linhas não ficam na conta.</div>'
    : o.state === 'miss' ? `<div class="eco-warn"><span>Faltam colunas na base carregada:</span> <span class="mono">${o.missing.map(esc).join(', ')}</span></div>`
      : o.state === 'err' ? `<div class="eco-err">${esc(o.err)}</div>`
        : o.same === true ? '<div class="eco-note">✓ O novo resultado é igual ao salvo.</div>' : o.same === false ? '<div class="eco-warn">O novo resultado é diferente do salvo. Os dados mudaram.</div>' : '<div class="eco-note">Modelo montado abaixo. Clique em Estimar modelo.</div>';
  el.innerHTML = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">☁️</div><span><span>Modelo salvo</span> — <span class="mono">${esc(o.name)}</span></span></div>
    ${msg}<details${o.state === 'ok' ? '' : ' open'}><summary>Resultado salvo</summary><div class="eco-scroll" style="max-height:none;padding:8px">${C.tableHTML([o.rec])}</div></details>
    <div class="eco-row" style="margin-top:10px"><button class="btn-ghost" data-act="acc-tocmp">Adicionar à tabela comparativa</button><button class="btn-ghost" data-act="acc-close">Fechar</button></div></div>`;
}

/* ───────── lista ───────── */
const listHTML = () => {
  if (listErr) return `<div class="eco-err">${esc(listErr)}</div>`;
  if (!list) return '<div class="eco-note">Carregando…</div>';
  if (!list.length) return '<div class="eco-note">Nenhum modelo na conta ainda.</div>';
  return `<div class="eco-scroll" style="margin-top:8px"><table class="eco-tbl"><thead><tr><th>Nome</th><th>Tipo</th><th>Y</th><th>N</th><th>Salvo em</th><th></th></tr></thead><tbody>${list.map((a) => {
    const [t, y, n] = shortInfo(a.dados);
    return `<tr><td>${esc(a.nome)}</td><td>${esc(t)}</td><td>${esc(y)}</td><td>${n}</td><td>${esc(new Date(a.created_at).toLocaleDateString(lang()))}</td><td style="white-space:nowrap"><button class="eb-link" data-act="acc-open" data-id="${esc(a.id)}">Abrir</button> · <button class="eb-link" data-act="acc-del" data-id="${esc(a.id)}">Excluir</button></td></tr>`;
  }).join('')}</tbody></table></div>`;
};
const shortInfo = (d) => {
  const ms = (Array.isArray(d?.models) ? d.models : []).map(cleanRec).filter(Boolean);
  return d?.kind === 'tabela' ? [`Tabela com ${ms.length} modelos`, [...new Set(ms.map((m) => m.depvar))].join(', '), '–'] : ms[0] ? [C.famName(ms[0]), ms[0].depvar, ms[0].n.toLocaleString(lang())] : ['–', '–', '–'];
};
export const listBox = () => '<details data-acc><summary>Modelos salvos na conta</summary><div data-acc-body></div></details>';
function refreshLists() { document.querySelectorAll('#eco-root details[data-acc]').forEach((d) => { if (d.open) load(d); }); }
async function load(d) {
  const body = $('[data-acc-body]', d);
  if (!list) {
    listErr = ''; body.innerHTML = listHTML();
    try { list = (await fetchAnalyses()).filter((a) => a.tipo === TIPO); } catch (e) { listErr = e.message; }
  }
  body.innerHTML = listHTML();
}
export function watchLists(host) {
  host.addEventListener('toggle', (e) => { if (e.target.matches?.('details[data-acc]') && e.target.open) { list = null; load(e.target); } }, true);
}

export async function onContaClick(act, btn) {
  if (act === 'acc-close') { opened = null; drawOpened(); C.redraw(); return; }
  if (act === 'acc-tocmp') { if (opened) C.addModels([{ ...opened.rec, id: Date.now() + Math.random() }]); return; }
  const a = (list || []).find((x) => String(x.id) === btn.dataset.id); if (!a) return;
  if (act === 'acc-open') { try { await openSaved(await fetchAnalysis(a.id)); } catch (e) { C.toast(`Erro ao abrir: ${e.message}`, 'err'); } return; }
  if (act === 'acc-del') {
    if (!confirm(C.t('Excluir este modelo da conta?'))) return;
    try {
      await deleteAnalysisRequest(a.id);
      if (opened && opened.id === String(a.id)) { opened = null; drawOpened(); C.redraw(); }
      list = null; refreshLists(); window.loadHistory?.(); window.updateProfileStats?.(); C.toast('Modelo excluído da conta.');
    } catch (e) { C.toast(`Erro ao excluir: ${e.message}`, 'err'); }
  }
}

/* ───────── histórico geral ───────── */
export function savedSummary(d) {
  const [t, y, n] = shortInfo(d), m = (Array.isArray(d?.models) ? d.models : []).map(cleanRec).filter(Boolean);
  return [['Modelo', t], ['Y', y], ['n', n], ...(d?.kind === 'tabela' ? m.map((x) => [x.name, C.famName(x)]) : m[0] ? [['Fórmula', m[0].formula], ...m[0].coefs.slice(0, 30).map((c) => [c.name, c.coef === null ? '–' : dec(c.coef.toFixed(4))])] : [])];
}
export const savedKind = (d) => shortInfo(d);
