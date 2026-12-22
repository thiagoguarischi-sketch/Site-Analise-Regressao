// Autenticação Supabase + chamada à Edge Function de IA (proxy seguro).

import { db } from './supabaseService.js';
import { AI_EDGE_URL, AI_ENABLED, SUPABASE_ANON_KEY } from '../config/constants.js';
import { esc, L } from '../core/utils.js';

export async function signUp(email, password, name) {
  const { data, error } = await db.auth.signUp({
    email, password,
    options: { data: { full_name: name } },
  });
  if (error) throw error;
  if (!data.session) throw new Error(window.t('err-signup-confirm')); // projeto exige confirmar o e-mail
  return data.user;
}

export async function signIn(email, password) {
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

export async function signOut() {
  // Sem conexão, encerra ao menos a sessão deste navegador
  const { error } = await db.auth.signOut().catch(e => ({ error: e }));
  if (error) await db.auth.signOut({ scope: 'local' }).catch(() => {});
}

// Erros do Supabase chegam em inglês: traduz os mais comuns
export function authMsg(e, fallback) {
  const m = String(e?.message || '');
  const rules = [
    [/invalid login credentials/i, 'E-mail ou senha incorretos.', 'Wrong email or password.'],
    [/email not confirmed/i, 'Confirme seu e-mail pelo link que enviamos.', 'Confirm your email using the link we sent.'],
    [/already registered|already been registered/i, 'Este e-mail já tem conta. Entre ou redefina a senha.', 'This email already has an account. Log in or reset the password.'],
    [/rate limit|security purposes|too many/i, 'Muitas tentativas. Aguarde um minuto e tente de novo.', 'Too many attempts. Wait a minute and try again.'],
    [/different from the old/i, 'A nova senha precisa ser diferente da atual.', 'The new password must differ from the current one.'],
    [/password should|weak password|pwned/i, 'Senha fraca. Use ao menos 8 caracteres, com letras e números.', 'Weak password. Use at least 8 characters, with letters and numbers.'],
    [/session missing|expired|invalid.*token/i, 'O link venceu. Peça outro.', 'The link has expired. Request a new one.'],
    [/valid(ate)? email|email address.*invalid/i, 'E-mail inválido.', 'Invalid email.'],
    [/failed to fetch|network/i, 'Sem conexão com o servidor. Tente de novo.', 'No connection to the server. Try again.'],
  ];
  const r = rules.find(([re]) => re.test(m));
  return r ? L(r[1], r[2]) : m || fallback;
}

export async function getCurrentUser() {
  const { data: { session } } = await db.auth.getSession();
  return session?.user || null;
}

document.documentElement.classList.toggle('ai-on', AI_ENABLED);

export async function callAI(prompt) {
  if (!AI_ENABLED) throw new Error('IA desligada'); // nada é enviado
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error('sem sessão'); // a IA tem custo: só para quem entrou
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const resp = await fetch(AI_EDGE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
        'apikey': SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ prompt: L(prompt, prompt + '\n\nAnswer in English.') }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    const data = await resp.json();
    if (!data.text) throw new Error('Resposta vazia da IA.');
    return data.text;
  } catch (e) {
    clearTimeout(timeout);
    throw e;
  }
}

export function aiLoadingHTML() {
  return `<div class="ai-insight">
    <div class="ai-insight-title">✦ ${L("INTERPRETAÇÃO COM IA", "AI INTERPRETATION")}</div>
    <div class="ai-thinking">
      <div class="ai-thinking-dot"></div>
      <div class="ai-thinking-dot"></div>
      <div class="ai-thinking-dot"></div>
      <span style="margin-left:4px">Analisando resultados...</span>
    </div>
  </div>`;
}

export function aiResultHTML(text) {
  // A resposta da IA é conteúdo não confiável (LLM + dados do usuário no
  // prompt): escapa o HTML antes de aplicar a formatação de parágrafos.
  const safe = esc(text)
    .replace(/\n\n/g, '</p><p style="margin-top:8px">')
    .replace(/\n/g, '<br>');
  return `<div class="ai-insight">
    <div class="ai-insight-title">✦ ${L("INTERPRETAÇÃO COM IA", "AI INTERPRETATION")}</div>
    <div class="ai-insight-text">${safe}</div>
  </div>`;
}

export function aiFallbackHTML(fallback) {
  return `<div class="ai-insight">
    <div class="ai-insight-title">✦ ${L("INTERPRETAÇÃO COM IA", "AI INTERPRETATION")}</div>
    <div class="ai-insight-text" style="color:var(--txt3)">${fallback}</div>
  </div>`;
}
