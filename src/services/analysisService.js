// Camada HTTP-fina para o BFF — listar, salvar e excluir análises.

import { apiRequest } from './supabaseService.js';
import { fSF } from '../core/statistics.js';

export async function saveAnalysisRequest(payload) {
  return apiRequest('/save-analysis', 'POST', payload);
}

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
