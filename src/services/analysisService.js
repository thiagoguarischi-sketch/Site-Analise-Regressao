// Camada HTTP-fina para o BFF — listar, salvar e excluir análises.

import { apiRequest, net } from './supabaseService.js';
import { dropItem, keepList, readItem, readList } from './guardado.js';
import { API_BASE } from '../config/constants.js';
import { fSF } from '../core/statistics.js';
import { L } from '../core/utils.js';

// Completa o que vai para a conta (reusar.js guarda a origem dos dados do Banco Central)
let onSave = null;
export const setOnSave = fn => { onSave = fn; };

let over = null; // salvar.js: a próxima gravação atualiza esta análise em vez de criar outra
export const setOver = id => { over = id; };

export async function saveAnalysisRequest(payload, project, id = over) {
  over = null;
  payload = { ...payload, dados: { ...payload.dados, ...onSave?.(payload) } };
  const p = id ? '' : project || getProject(); // ao atualizar, o servidor mantém o projeto
  if (p) payload = { ...payload, dados: { ...payload.dados, projeto: p } };
  const r = id ? await apiRequest(`/analysis/${id}`, 'PUT', payload) : await apiRequest('/save-analysis', 'POST', payload);
  document.dispatchEvent(new CustomEvent('slope:saved', { detail: { ...payload, id: r?.id, over: !!id } }));
  return r;
}

// Projeto atual: o que for salvo entra nele. Só a escolha fica no navegador; o projeto em si está na conta.
const KEY = 'slope-projeto';
export function getProject() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }
export function setProject(name) { try { if (name) localStorage.setItem(KEY, name); else localStorage.removeItem(KEY); } catch { /* sem armazenamento: vale só o que está na conta */ } }

export const patchAnalysis = (id, patch) => apiRequest(`/analysis/${id}`, 'PATCH', patch);
export const duplicateAnalysis = id => apiRequest(`/analysis/${id}/duplicate`, 'POST', { sufixo: L('copia', 'copy') });
// Link público: quem tem o código lê a análise, sem conta; cancelar apaga o código
export const createLink = async id => (await apiRequest(`/analysis/${id}/link`, 'POST')).token;
export const cancelLink = id => apiRequest(`/analysis/${id}/link`, 'DELETE');
export async function fetchPublic(token) {
  const r = await fetch(`${API_BASE}/public/${encodeURIComponent(token)}`), j = await r.json().catch(() => ({}));
  if (r.status === 404) throw new Error(L('Este link não existe ou foi cancelado.', 'This link does not exist or was canceled.'));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return fixPF(j.analysis);
}
export const renameProject = (de, para) => apiRequest('/project', 'PATCH', { de, para });

// Análises salvas até a versão 9 guardaram o p-valor do teste F invertido (1 − p).
// O valor correto é refeito a partir de F e dos graus de liberdade.
export function fixPF(a) {
  const d = a.dados;
  const k = { simples: 1, multipla: d?.k, polinomial: d?.degree }[a.tipo];
  if (d && k > 0 && Number.isFinite(d.Fstat) && d.n > k + 1) d.pF = fSF(d.Fstat, k, d.n - k - 1);
  return a;
}

// Uma análise com os dados completos; a lista traz só o resumo
export async function fetchAnalysis(id) {
  try { return fixPF((await apiRequest(`/analysis/${id}`)).analysis); }
  catch (e) {
    if (!e.off) throw e;
    const i = await readItem((await net.who()).user, id); if (i) return i.a;
    throw new Error(L('Esta análise não está guardada neste aparelho. Abra com internet.', 'This analysis is not kept on this device. Open it while online.'));
  }
}

export async function fetchAnalyses() {
  let analyses;
  try { ({ analyses } = await apiRequest('/analyses')); }
  catch (e) { const l = e.off && await readList((await net.who()).user); if (l) return l; throw e; }
  const list = (analyses || []).map(fixPF);
  net.who().then(w => keepList(w.user, list));
  return list;
}

export async function deleteAnalysisRequest(id) {
  const r = await apiRequest(`/analysis/${id}`, 'DELETE');
  net.who().then(w => dropItem(w.user, id));
  document.dispatchEvent(new CustomEvent('slope:deleted', { detail: id }));
  return r;
}

export async function deleteAccountRequest() {
  return apiRequest('/account', 'DELETE');
}
