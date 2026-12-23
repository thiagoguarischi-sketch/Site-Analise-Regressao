// Cliente Supabase, BFF (apiRequest com Bearer) e storage com fallback localStorage.

import { L } from '../core/utils.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, API_BASE, USERS_KEY, SESSION_KEY, STORAGE_KEY } from '../config/constants.js';

const { createClient } = window.supabase;
export const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const hasCloudStorage =
  typeof window !== 'undefined' &&
  window.storage &&
  typeof window.storage.get === 'function';

export async function apiRequest(path, method = 'GET', body = null) {
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error(L('Entre com sua conta para usar este recurso.', 'Log in to use this feature.'));

  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${API_BASE}${path}`, opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json;
}

// Cabeçalho Authorization (Bearer) para chamadas ao BFF que exigem login
// mas não usam apiRequest (ex.: proxies Yahoo/BCB). Retorna {} sem sessão —
// o backend então responde 401 e a UI exibe a mensagem de erro.
export async function authHeaders() {
  const { data: { session } } = await db.auth.getSession();
  return session ? { Authorization: `Bearer ${session.access_token}` } : {};
}

// True só quando há sessão Supabase real (login por e-mail). O modo demo
// nunca cria sessão, então retorna false — usado para gating visual da UI.
export async function isAuthenticated() {
  const { data: { session } } = await db.auth.getSession();
  return !!session;
}

// Salvar sem conta (modo demo ou sessão vencida): abre a tela de entrada e devolve true.
// `resume` termina o salvamento depois do login; a tela ouve o evento em ui/dashboard.js.
export async function askLogin(resume, reason = 'salvar') {
  if (await isAuthenticated()) return false;
  window.dispatchEvent(new CustomEvent('slope:login', { detail: { resume, reason } }));
  return true;
}

export async function cloudGet(key, shared = false) {
  try {
    if (hasCloudStorage) {
      const result = await window.storage.get(key, shared);
      return result?.value ? JSON.parse(result.value) : null;
    }
    const local = localStorage.getItem(key);
    return local ? JSON.parse(local) : null;
  } catch (error) {
    console.error('Erro ao ler storage:', error);
    return null;
  }
}

export async function cloudSet(key, value, shared = false) {
  try {
    if (hasCloudStorage) {
      await window.storage.set(key, JSON.stringify(value), shared);
    } else {
      localStorage.setItem(key, JSON.stringify(value));
    }
    return true;
  } catch (error) {
    console.error('Erro ao salvar storage:', error);
    return false;
  }
}

export async function cloudDel(key, shared = false) {
  try {
    if (hasCloudStorage) {
      await window.storage.delete(key, shared);
    } else {
      localStorage.removeItem(key);
    }
    return true;
  } catch (error) {
    console.error('Erro ao remover storage:', error);
    return false;
  }
}

export async function getUsers()                  { return (await cloudGet(USERS_KEY, true)) || {}; }
export async function setUsers(users)             { return await cloudSet(USERS_KEY, users, true); }
export async function getSession()                { return await cloudGet(SESSION_KEY, false); }
export async function setSession(user)            { await cloudSet(SESSION_KEY, user, false); }
// Trabalho guardado só neste navegador (tabela comparativa, textos do relatório, registro de execuções).
// Sai junto com a conta: em computador compartilhado, a próxima pessoa não pode ver.
const LOCAL_WORK = ['slope_eco_models_v1', 'slope_eco_report_v1', 'slope_eco_log_v1'];
export function hasLocalWork() {
  try { return !['', '[]', '{}'].includes(localStorage.getItem(LOCAL_WORK[0]) || '') || !!localStorage.getItem(LOCAL_WORK[1]); } catch (_) { return false; }
}
export function clearLocalWork() {
  try { [...LOCAL_WORK, 'slope-projeto'].forEach(k => localStorage.removeItem(k)); ['rl_pending_share', 'slope_rascunho_v1', 'slope_rascunho_eco_v1'].forEach(k => sessionStorage.removeItem(k)); } catch (_) { /* armazenamento bloqueado */ }
}
export async function clearSession()              { await cloudDel(SESSION_KEY, false); }
export async function getUserAnalyses(uid)        { return (await cloudGet(STORAGE_KEY(uid), false)) || []; }
export async function setUserAnalyses(uid, list)  { return await cloudSet(STORAGE_KEY(uid), list, false); }
