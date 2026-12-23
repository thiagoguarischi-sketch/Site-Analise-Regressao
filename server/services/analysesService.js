const { randomBytes } = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { supabase: admin } = require('../middleware/auth');

function _client(accessToken) {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// Lista do histórico: só os números que os cartões mostram. As linhas de dados vêm ao abrir (getAnalysis).
const LIGHT = ['r2', 'r2adj', 'mcFaddenR2', 'auc', 'Fstat', 'pF', 'n', 'k', 'degree', 'lambda', 'modelo', 'aic', 'cv', 'p', 'd', 'q', 'P', 'D', 'Q', 's', 'drift', 'log', 'labelX', 'labelY', 'mode', 'kind', 'models', 'pinballLosses', 'quantisSalvos', 'projeto', 'cols', 'fonte', 'linkPublico'];
const NESTED = { ridge: 'r2', test: 'auc', train: 'auc' };
const LIST_COLS = 'id, nome, tipo, label_x, label_y, created_at';
const LIGHT_COLS = [LIST_COLS, ...LIGHT.map(k => `v_${k}:dados->${k}`), ...Object.entries(NESTED).map(([a, b]) => `v_${a}:dados->${a}->${b}`)].join(', ');

function fromLight(row, items) {
  const dados = {};
  for (const k of LIGHT) if (row[`v_${k}`] != null) dados[k] = row[`v_${k}`];
  for (const [a, b] of Object.entries(NESTED)) if (row[`v_${a}`] != null) dados[a] = { [b]: row[`v_${a}`] };
  if (items.has(row.id)) dados.items = new Array(items.get(row.id)).fill(0); // o cartão do relatório mostra só a quantidade
  return Object.assign(Object.fromEntries(LIST_COLS.split(', ').map(k => [k, row[k]])), { dados });
}

async function listAnalyses(userId, accessToken) {
  const sb = _client(accessToken);
  const { data, error } = await sb.from('analises').select(LIGHT_COLS).eq('user_id', userId).order('created_at', { ascending: false });
  if (error) { console.error('[lista leve]', error.message); return getAnalyses(userId, accessToken); } // o histórico não pode sumir
  const items = new Map();
  if (data.some(r => r.tipo === 'relatorio')) {
    const { data: reps } = await sb.from('analises').select('id, items:dados->items').eq('user_id', userId).eq('tipo', 'relatorio');
    (reps || []).forEach(r => items.set(r.id, Array.isArray(r.items) ? r.items.length : 0));
  }
  return data.map(r => fromLight(r, items));
}

async function getAnalysis(userId, analysisId, accessToken) {
  const { data, error } = await _client(accessToken).from('analises').select(`${LIST_COLS}, dados`).eq('id', analysisId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

async function getAnalyses(userId, accessToken) {
  const sb = _client(accessToken);
  const { data, error } = await sb
    .from('analises')
    .select('id, nome, tipo, label_x, label_y, created_at, dados')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data;
}

async function countAnalyses(userId, accessToken) {
  const { count, error } = await _client(accessToken).from('analises').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  if (error) throw error;
  return count || 0;
}

async function saveAnalysis(userId, payload, accessToken) {
  const sb = _client(accessToken);
  const { nome, tipo, label_x, label_y, dados } = payload;
  const { data, error } = await sb
    .from('analises')
    .insert([{ user_id: userId, nome, tipo, label_x, label_y, dados }])
    .select('id')
    .single();

  if (error) throw error;
  return data;
}

// Nome e projeto. As regras do banco não dão ao usuário permissão de alterar: a mudança sai pela chave do servidor,
// sempre presa ao dono (userId vem do token já conferido).
async function updateAnalysis(userId, id, { nome, projeto }) {
  const set = {};
  if (nome !== undefined) set.nome = nome;
  if (projeto !== undefined) {
    const { data, error } = await admin.from('analises').select('dados').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!data) return false;
    set.dados = withProject(data.dados, projeto);
  }
  const { data, error } = await admin.from('analises').update(set).eq('id', id).eq('user_id', userId).select('id');
  if (error) throw error;
  return data.length > 0;
}
// Troca os dados de uma análise já salva. O projeto e o link público continuam os mesmos.
async function replaceAnalysis(userId, id, { nome, tipo, label_x, label_y, dados }) {
  const { data: old, error } = await admin.from('analises').select('tipo, dados').eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!old || old.tipo !== tipo) return false;
  const keep = {}; for (const k of ['projeto', 'linkPublico']) if (old.dados?.[k]) keep[k] = old.dados[k];
  const { data, error: err } = await admin.from('analises').update({ nome, label_x, label_y, dados: { ...dados, ...keep }, created_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select('id');
  if (err) throw err;
  return data.length > 0;
}

// Link público: um código sorteado, guardado na própria análise. Apagar o código cancela o link.
const SHAREABLE = ['simples', 'multipla', 'logistica', 'polinomial', 'serie', 'quantilica', 'regularizada', 'risco_credito', 'construtor'];
async function setLink(userId, id, on) {
  const { data: a, error } = await admin.from('analises').select('tipo, dados').eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!a || (on && !SHAREABLE.includes(a.tipo))) return null;
  if (on && a.dados?.linkPublico) return a.dados.linkPublico;
  const { linkPublico: _, ...dados } = a.dados || {}, token = on ? randomBytes(18).toString('base64url') : '';
  const { error: err } = await admin.from('analises').update({ dados: on ? { ...dados, linkPublico: token } : dados }).eq('id', id).eq('user_id', userId);
  if (err) throw err;
  return token;
}
const isToken = t => typeof t === 'string' && /^[A-Za-z0-9_-]{24}$/.test(t);
async function byLink(token, cols = `${LIST_COLS}, dados`) {
  if (!isToken(token)) return null;
  const { data, error } = await admin.from('analises').select(cols).eq('dados->>linkPublico', token).limit(1);
  if (error) throw error;
  return data[0] || null;
}
// O que sai para quem tem o link: sem dono, projeto, origem dos dados, linhas de clientes nem texto do parecer
async function getPublic(token) {
  const a = await byLink(token);
  if (!a || !SHAREABLE.includes(a.tipo)) return null;
  const { projeto, linkPublico, fonte, columns, report, ...dados } = a.dados || {};
  return { nome: a.nome, tipo: a.tipo, label_x: a.label_x, label_y: a.label_y, created_at: a.created_at, dados };
}
const linkExists = async token => !!await byLink(token, 'id');

const withProject = (dados, projeto) => { const { projeto: _, ...rest } = dados || {}; return projeto ? { ...rest, projeto } : rest; };

// Troca o nome do projeto em tudo que está nele; sem nome novo, só desfaz o grupo
async function renameProject(userId, from, to) {
  const { data, error } = await admin.from('analises').select('id').eq('user_id', userId).eq('dados->>projeto', from);
  if (error) throw error;
  for (const { id } of data) await updateAnalysis(userId, id, { projeto: to });
  return data.length;
}

async function deleteAnalysis(userId, analysisId, accessToken) {
  const sb = _client(accessToken);

  const { data: existing, error: fetchErr } = await sb
    .from('analises')
    .select('id')
    .eq('id', analysisId)
    .eq('user_id', userId)
    .single();

  if (fetchErr || !existing) {
    const err = new Error('Análise não encontrada ou sem permissão.');
    err.status = 404;
    throw err;
  }

  const { error } = await sb
    .from('analises')
    .delete()
    .eq('id', analysisId)
    .eq('user_id', userId);

  if (error) throw error;
}

module.exports = { listAnalyses, getAnalysis, getAnalyses, countAnalyses, saveAnalysis, updateAnalysis, replaceAnalysis, setLink, getPublic, linkExists, renameProject, deleteAnalysis };
