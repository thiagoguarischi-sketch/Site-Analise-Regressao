const { createClient } = require('@supabase/supabase-js');

function _client(accessToken) {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// Lista do histórico: só os números que os cartões mostram. As linhas de dados vêm ao abrir (getAnalysis).
const LIGHT = ['r2', 'r2adj', 'mcFaddenR2', 'auc', 'Fstat', 'pF', 'n', 'k', 'degree', 'lambda', 'modelo', 'aic', 'cv', 'p', 'd', 'q', 'P', 'D', 'Q', 's', 'drift', 'log', 'labelX', 'labelY', 'mode', 'kind', 'models', 'pinballLosses', 'quantisSalvos'];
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

module.exports = { listAnalyses, getAnalysis, getAnalyses, countAnalyses, saveAnalysis, deleteAnalysis };
