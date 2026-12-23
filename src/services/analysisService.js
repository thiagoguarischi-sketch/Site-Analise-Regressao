// Camada HTTP-fina para o BFF — listar, salvar e excluir análises.

import { apiRequest } from './supabaseService.js';
import { fSF } from '../core/statistics.js';
import { L } from '../core/utils.js';

// Completa o que vai para a conta (reusar.js guarda a origem dos dados do Banco Central)
let onSave = null;
export const setOnSave = fn => { onSave = fn; };

export async function saveAnalysisRequest(payload, project) {
  payload = { ...payload, dados: { ...payload.dados, ...onSave?.(payload) } };
  const p = project || getProject();
  if (p) payload = { ...payload, dados: { ...payload.dados, projeto: p } };
  const r = await apiRequest('/save-analysis', 'POST', payload);
  document.dispatchEvent(new CustomEvent('slope:saved', { detail: { ...payload, id: r?.id } }));
  return r;
}

// Projeto atual: o que for salvo entra nele. Só a escolha fica no navegador; o projeto em si está na conta.
const KEY = 'slope-projeto';
export function getProject() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }
export function setProject(name) { try { if (name) localStorage.setItem(KEY, name); else localStorage.removeItem(KEY); } catch { /* sem armazenamento: vale só o que está na conta */ } }

export const patchAnalysis = (id, patch) => apiRequest(`/analysis/${id}`, 'PATCH', patch);
export const duplicateAnalysis = id => apiRequest(`/analysis/${id}/duplicate`, 'POST', { sufixo: L('copia', 'copy') });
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
  return fixPF((await apiRequest(`/analysis/${id}`)).analysis);
}

export async function fetchAnalyses() {
  const { analyses } = await apiRequest('/analyses');
  return (analyses || []).map(fixPF);
}

export async function deleteAnalysisRequest(id) {
  return apiRequest(`/analysis/${id}`, 'DELETE');
}

export async function deleteAccountRequest() {
  return apiRequest('/account', 'DELETE');
}
