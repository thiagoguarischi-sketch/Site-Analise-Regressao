'use strict';

// Tabelas opcionais (seguranca/3-comentarios-e-relatos.sql). O site só mostra o recurso quando a tabela existe.
const { supabase } = require('../middleware/auth');

const TABELAS = { comentarios: 'share_comments', relatos: 'problem_reports' };
const sabe = {}; // o "sim" vale para sempre; o "não" é conferido de novo depois de um minuto
async function tem(recurso) {
  const s = sabe[recurso];
  if (s && (s.ok || Date.now() - s.em < 60 * 1000)) return s.ok;
  let ok = false;
  try { const { error } = await supabase.from(TABELAS[recurso]).select('id').limit(1); ok = !error; } catch { /* banco fora do ar conta como não */ }
  sabe[recurso] = { ok, em: Date.now() };
  return ok;
}
const recursos = async () => { const [comentarios, relatos] = await Promise.all([tem('comentarios'), tem('relatos')]); return { comentarios, relatos }; };

const MAX_RELATOS = 2000; // protege o espaço do banco
const corta = (v, n) => { const s = typeof v === 'string' ? v.trim().slice(0, n) : ''; return s || null; };
async function saveReport(userId, b) {
  const falha = (msg, status) => Object.assign(new Error(msg), { status });
  const message = corta(b.message, 2000);
  if (!message) throw falha('Escreva o que aconteceu.', 400);
  if (!await tem('relatos')) throw falha('Os relatos não estão disponíveis agora.', 503);
  const { count, error: ce } = await supabase.from('problem_reports').select('id', { count: 'exact', head: true });
  if (ce) throw ce;
  if (count >= MAX_RELATOS) throw falha('Os relatos não estão disponíveis agora.', 503);
  const { error } = await supabase.from('problem_reports').insert({ user_id: userId || null, message, screen: corta(b.screen, 60), version: corta(b.version, 40), browser: corta(b.browser, 300), last_error: corta(b.last_error, 500) });
  if (error) throw error;
}
module.exports = { recursos, tem, saveReport };
