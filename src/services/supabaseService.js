// Cliente Supabase, BFF (apiRequest com Bearer) e storage com fallback localStorage.

import { L } from '../core/utils.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, API_BASE, USERS_KEY, SESSION_KEY, STORAGE_KEY } from '../config/constants.js';

const { createClient } = window.supabase;

/* ───────── modo demo ───────── */
// Vale só nesta aba do navegador. A conta conectada, se houver, continua guardada, mas o demo não a enxerga:
// nada é lido nem salvo nela. Entrar com uma conta (o Supabase grava a sessão) encerra o demo.
const DEMO = 'slope-demo', SESSAO = /-auth-token$/;
const aba = f => { try { return f(sessionStorage); } catch { return null; } };
let demo = new URLSearchParams(location.search).has('demo')
  || (aba(s => s.getItem(DEMO)) === '1' && performance.getEntriesByType('navigation')[0]?.type !== 'navigate'); // F5 e Voltar mantêm; abrir de novo, não
export const inDemo = () => demo;
export function setDemo(on) { demo = on; aba(s => (on ? s.setItem(DEMO, '1') : s.removeItem(DEMO))); }
setDemo(demo);
const cofre = {
  getItem: k => (demo && SESSAO.test(k) ? null : localStorage.getItem(k)),
  setItem: (k, v) => { if (SESSAO.test(k)) setDemo(false); localStorage.setItem(k, v); },
  removeItem: k => { if (!demo) localStorage.removeItem(k); },
};
export const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { storage: cofre } });
// Conta conectada neste navegador, para oferecer a volta a ela
export const savedAccount = () => { try { return JSON.parse(localStorage.getItem(db.auth.storageKey))?.user || null; } catch { return null; } };

const hasCloudStorage =
  typeof window !== 'undefined' &&
  window.storage &&
  typeof window.storage.get === 'function';

/* ───────── conexão ───────── */
// off: o servidor não responde; user: conta lembrada neste aparelho, só para ler o que está guardado
export const LOCAL = /^(localhost|127\.|\[::1\])/.test(location.hostname);
const remembered = () => (demo ? null : savedAccount());
export const net = { off: false, user: null, who: async () => { const { data: { session } } = await safeSession(); return { user: (session?.user || net.user)?.id || '' }; } };
export function setOff(on) { if (net.off === on) return; net.off = on; if (on) net.user = remembered(); else net.user = null; document.dispatchEvent(new CustomEvent('slope:net')); }
const offline = () => Object.assign(new Error(L('Sem conexão com o servidor. Tente de novo quando a internet voltar.', 'No connection to the server. Try again when you are back online.')), { off: true });
export async function reach(url, opts) { // fetch que percebe a falta de conexão
  let r; try { r = await fetch(url, opts); } catch (e) { if (e.name !== 'AbortError') setOff(true); throw e; }
  if (net.off && navigator.onLine) setOff(false);
  return r;
}
// Sem rede, o cliente do Supabase insiste por até meio minuto para renovar a sessão: não espera por ele
const safeSession = async () => (net.off ? { data: { session: null } } : db.auth.getSession());
export async function back() { if (!navigator.onLine) return false; try { await fetch(API_BASE.replace(/\/api\/?$/, '') + '/health', { cache: 'no-store' }); setOff(false); return true; } catch { return false; } }
// No uso local, calcular não depende da internet; só a conta depende
export const noNet = () => !navigator.onLine && (!LOCAL || !!remembered());
// Abertura sem internet: entra com a conta lembrada, em modo leitura
export async function startUser() {
  if (net.off || noNet()) { setOff(true); return net.user; }
  const token = remembered(), late = new Promise(ok => setTimeout(() => ok({ late: true }), 8000));
  const r = await (token ? Promise.race([db.auth.getSession(), late]) : db.auth.getSession()), session = r.data?.session; // com a sessão vencida e sem resposta, não espera
  if (session || !token || !(r.late || /Retryable/.test(r.error?.name || ''))) return session?.user || null;
  setOff(true); return net.user;
}

export async function apiRequest(path, method = 'GET', body = null) {
  if (net.off) throw offline();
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

  let res; try { res = await reach(`${API_BASE}${path}`, opts); } catch { throw offline(); }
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
  const { data: { session } } = await safeSession();
  return session ? { Authorization: `Bearer ${session.access_token}` } : {};
}

// True só quando há sessão Supabase real (login por e-mail). O modo demo
// nunca cria sessão, então retorna false — usado para gating visual da UI.
export async function isAuthenticated() {
  const { data: { session } } = await safeSession();
  return !!(session || net.user);
}

// O servidor pediu login para um cálculo: abre a entrada e, depois, refaz o mesmo pedido
export const loginThen = (retry, reason) => new Promise((ok, no) => window.dispatchEvent(new CustomEvent('slope:login', { detail: {
  reason, resume: () => retry().then(ok, no), cancel: () => no(new Error(L('Entre com sua conta para continuar.', 'Log in to continue.'))),
} })));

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
// No demo, o mesmo trabalho fica em chaves próprias e só nesta aba: não se mistura com o da conta
export const work = {
  get: k => (demo ? sessionStorage.getItem(`${k}_demo`) : localStorage.getItem(k)),
  set: (k, v) => (demo ? sessionStorage.setItem(`${k}_demo`, v) : localStorage.setItem(k, v)),
};
export const DEMO_WORK = ['slope_rascunho_v1', 'slope_rascunho_eco_v1', ...LOCAL_WORK].map(k => `${k}_demo`);
export function hasLocalWork() {
  try { return !['', '[]', '{}'].includes(work.get(LOCAL_WORK[0]) || '') || !!work.get(LOCAL_WORK[1]); } catch (_) { return false; }
}
export function clearLocalWork() {
  try { [...LOCAL_WORK, 'slope-projeto'].forEach(k => localStorage.removeItem(k)); ['rl_pending_share', 'slope_rascunho_v1', 'slope_rascunho_eco_v1', ...DEMO_WORK].forEach(k => sessionStorage.removeItem(k)); } catch (_) { /* armazenamento bloqueado */ }
}
export async function clearSession()              { await cloudDel(SESSION_KEY, false); }
export async function getUserAnalyses(uid)        { return (await cloudGet(STORAGE_KEY(uid), false)) || []; }
export async function setUserAnalyses(uid, list)  { return await cloudSet(STORAGE_KEY(uid), list, false); }
