'use strict';

// Camada de dados de amigos / mensagens / compartilhamentos.
// Toda autorização é feita AQUI, explicitamente, a partir do userId
// autenticado (vindo do JWT) — nunca de campos do corpo da requisição.
// Usa a service-role key: a RLS é irrelevante, a fronteira de segurança
// é este código (revisável), e não policies fora do repositório.

const { supabase } = require('../middleware/auth');
const { tem } = require('./recursosService');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = v => typeof v === 'string' && UUID_RE.test(v);

function _err(msg, status) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

// ── Helpers ────────────────────────────────────────────────────────────────

// Verifica se dois usuários são amigos aceitos. u1/u2 devem ser UUIDs.
async function _areFriends(u1, u2) {
  const { data, error } = await supabase
    .from('friendships')
    .select('id')
    .eq('status', 'accepted')
    .or(`and(requester_id.eq.${u1},addressee_id.eq.${u2}),and(requester_id.eq.${u2},addressee_id.eq.${u1})`)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

// Busca perfis por id, devolve um mapa id → { id, full_name, email }.
async function _profiles(ids) {
  const uniq = [...new Set(ids)].filter(isUuid);
  if (!uniq.length) return {};
  const { data, error } = await supabase
    .from('profiles').select('id, full_name, email').in('id', uniq);
  if (error) throw error;
  return Object.fromEntries((data || []).map(p => [p.id, p]));
}

// E-mail é dado pessoal: quem ainda não é amigo vê só uma parte
function _mask(email) {
  const [u, d] = String(email || '').split('@');
  return d ? `${u.slice(0, 2)}•••@${d}` : null;
}

// ── Busca de usuários ───────────────────────────────────────────────────────

async function searchProfiles(userId, rawQ) {
  // Sanitiza no servidor também — allowlist de caracteres impede injeção de
  // metacaracteres no filtro PostgREST .or() abaixo.
  const q = String(rawQ || '').replace(/[^\p{L}\p{N}@._\- ]/gu, '').slice(0, 60);
  if (q.length < 2) return [];

  // E-mail só pelo endereço completo; parte dele permitiria listar os usuários do site
  const base = supabase.from('profiles').select('id, full_name, email').neq('id', userId);
  const { data: users, error } = await (q.includes('@')
    ? base.eq('email', q.trim().toLowerCase())
    : base.ilike('full_name', `%${q.replace(/_/g, '\\_')}%`)).limit(8);
  if (error) throw error;
  if (!users || !users.length) return [];

  const { data: rels } = await supabase
    .from('friendships')
    .select('id, requester_id, addressee_id, status')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);

  const relMap = {};
  (rels || []).forEach(f => {
    const other = f.requester_id === userId ? f.addressee_id : f.requester_id;
    relMap[other] = { id: f.id, status: f.status, isMine: f.requester_id === userId };
  });

  return users.map(u => ({
    id: u.id, full_name: u.full_name, email: (relMap[u.id] || {}).status === 'accepted' ? u.email : _mask(u.email), rel: relMap[u.id] || null,
  }));
}

// ── Amigos ──────────────────────────────────────────────────────────────────

async function listFriends(userId) {
  const { data: rows, error } = await supabase
    .from('friendships')
    .select('id, requester_id, addressee_id, created_at')
    .eq('status', 'accepted')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const friends = rows || [];

  const { data: unreadRows } = await supabase
    .from('messages').select('sender_id').eq('receiver_id', userId).eq('read', false);
  const unread = {};
  (unreadRows || []).forEach(m => { unread[m.sender_id] = (unread[m.sender_id] || 0) + 1; });

  const otherIds = friends.map(f => f.requester_id === userId ? f.addressee_id : f.requester_id);
  const profiles = await _profiles(otherIds);

  return friends.map(f => {
    const otherId = f.requester_id === userId ? f.addressee_id : f.requester_id;
    const p = profiles[otherId] || {};
    return {
      friendshipId: f.id,
      since: f.created_at,
      unread: unread[otherId] || 0,
      friend: { id: otherId, full_name: p.full_name || null, email: p.email || null },
    };
  });
}

async function listRequests(userId) {
  const { data: rows, error } = await supabase
    .from('friendships')
    .select('id, requester_id, addressee_id, created_at')
    .eq('status', 'pending')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);
  if (error) throw error;
  const pending = rows || [];

  const ids = pending.flatMap(f => [f.requester_id, f.addressee_id]).filter(id => id !== userId);
  const profiles = await _profiles(ids);
  const shape = (f, otherId, hide) => {
    const p = profiles[otherId] || {};
    return {
      id: f.id, created_at: f.created_at,
      user: { id: otherId, full_name: p.full_name || null, email: hide ? _mask(p.email) : p.email || null },
    };
  };

  const received = pending.filter(f => f.addressee_id === userId).map(f => shape(f, f.requester_id));
  const sent     = pending.filter(f => f.requester_id === userId).map(f => shape(f, f.addressee_id, true));

  const { count } = await supabase
    .from('messages').select('id', { count: 'exact', head: true })
    .eq('receiver_id', userId).eq('read', false);

  return { received, sent, unreadCount: count || 0 };
}

async function sendRequest(userId, addresseeId) {
  if (!isUuid(addresseeId)) throw _err('Destinatário inválido.', 400);
  if (addresseeId === userId) throw _err('Não é possível adicionar a si mesmo.', 400);
  // Vale nos dois sentidos: evita um segundo pedido quando o outro já convidou
  const { data: existing, error: ee } = await supabase.from('friendships').select('id')
    .or(`and(requester_id.eq.${userId},addressee_id.eq.${addresseeId}),and(requester_id.eq.${addresseeId},addressee_id.eq.${userId})`)
    .limit(1);
  if (ee) throw ee;
  if (existing && existing.length) throw _err('Já existe amizade ou pedido entre vocês.', 409);
  const { count } = await supabase.from('friendships').select('id', { count: 'exact', head: true })
    .eq('requester_id', userId).eq('status', 'pending');
  if (count >= 50) throw _err('Você já tem 50 pedidos sem resposta. Cancele algum antes.', 429);
  const { error } = await supabase.from('friendships').insert({
    requester_id: userId, addressee_id: addresseeId, status: 'pending',
  });
  if (error) {
    if (error.code === '23505') throw _err('Pedido de amizade já existe.', 409);
    throw error;
  }
}

async function acceptRequest(userId, friendshipId) {
  if (!isUuid(friendshipId)) throw _err('ID inválido.', 400);
  const { data: f, error: fe } = await supabase
    .from('friendships').select('id, addressee_id, status').eq('id', friendshipId).single();
  if (fe || !f) throw _err('Pedido não encontrado.', 404);
  // Apenas o DESTINATÁRIO do pedido pode aceitá-lo.
  if (f.addressee_id !== userId || f.status !== 'pending') throw _err('Sem permissão.', 403);
  const { error } = await supabase
    .from('friendships').update({ status: 'accepted' }).eq('id', friendshipId);
  if (error) throw error;
}

// Remove uma amizade/pedido. expectedStatus garante que "rejeitar" só apague
// pendentes e "remover amigo" só apague aceitos.
async function deleteFriendship(userId, friendshipId, expectedStatus) {
  if (!isUuid(friendshipId)) throw _err('ID inválido.', 400);
  const { data: f, error: fe } = await supabase
    .from('friendships').select('id, requester_id, addressee_id, status').eq('id', friendshipId).single();
  if (fe || !f) throw _err('Não encontrado.', 404);
  // Apenas quem participa da relação pode removê-la.
  if (f.requester_id !== userId && f.addressee_id !== userId) throw _err('Sem permissão.', 403);
  if (expectedStatus && f.status !== expectedStatus) throw _err('Operação inválida.', 400);
  const { error } = await supabase.from('friendships').delete().eq('id', friendshipId);
  if (error) throw error;
}

// ── Mensagens ───────────────────────────────────────────────────────────────

async function getMessages(userId, friendId) {
  if (!isUuid(friendId)) throw _err('ID inválido.', 400);
  // Só é possível ler a conversa com um amigo aceito — sem isto, qualquer
  // usuário autenticado leria mensagens privadas conhecendo só o UUID alvo.
  if (!(await _areFriends(userId, friendId))) throw _err('Vocês não são amigos.', 403);
  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, content, created_at')
    .or(`and(sender_id.eq.${userId},receiver_id.eq.${friendId}),and(sender_id.eq.${friendId},receiver_id.eq.${userId})`)
    .order('created_at', { ascending: false }) // as 200 mais recentes
    .limit(200);
  if (error) throw error;
  // Marca como lidas as mensagens recebidas deste amigo.
  await supabase.from('messages').update({ read: true })
    .eq('sender_id', friendId).eq('receiver_id', userId).eq('read', false);
  return (data || []).reverse().map(m => ({
    id: m.id, content: m.content, created_at: m.created_at, mine: m.sender_id === userId,
  }));
}

async function sendMessage(userId, receiverId, content) {
  if (!isUuid(receiverId)) throw _err('Destinatário inválido.', 400);
  const text = String(content == null ? '' : content).trim();
  if (!text) throw _err('Mensagem vazia.', 400);
  if (text.length > 2000) throw _err('Mensagem muito longa.', 400);
  // Só é possível enviar mensagem para um amigo aceito.
  if (!(await _areFriends(userId, receiverId))) throw _err('Vocês não são amigos.', 403);
  const { data, error } = await supabase.from('messages').insert({
    sender_id: userId, receiver_id: receiverId, content: text,
  }).select('id, content, created_at').single();
  if (error) throw error;
  return { id: data.id, content: data.content, created_at: data.created_at, mine: true };
}

async function markRead(userId, friendId) {
  if (!isUuid(friendId)) throw _err('ID inválido.', 400);
  const { error } = await supabase.from('messages').update({ read: true })
    .eq('sender_id', friendId).eq('receiver_id', userId).eq('read', false);
  if (error) throw error;
}

// ── Compartilhamentos ───────────────────────────────────────────────────────

const VALID_TIPOS = ['simples', 'multipla', 'logistica', 'polinomial', 'serie', 'quantilica', 'regularizada', 'risco_credito'];

async function listShares(userId) {
  const { data: rows, error } = await supabase
    .from('friend_shares')
    .select('id, sender_id, analysis_nome, analysis_tipo, analysis_dados, label_x, label_y, created_at')
    .eq('receiver_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const shares = rows || [];
  const [profiles, notes] = await Promise.all([_profiles(shares.map(s => s.sender_id)), _countComments(userId, shares.map(s => s.id))]);
  return shares.map(s => {
    const p = profiles[s.sender_id] || {};
    return {
      id: s.id,
      ...notes(s.id),
      sender: { full_name: p.full_name || null, email: p.email || null },
      analysis_nome: s.analysis_nome,
      analysis_tipo: s.analysis_tipo,
      analysis_dados: s.analysis_dados,
      label_x: s.label_x,
      label_y: s.label_y,
      created_at: s.created_at,
    };
  });
}

// Quantos comentários há em cada envio, e quantos são da outra pessoa. Sem a tabela: { comments: null }
async function _countComments(userId, ids) {
  if (!ids.length || !(await tem('comentarios'))) return () => ({ comments: null, comments_others: 0 });
  const { data, error } = await supabase.from('share_comments').select('share_id, author_id').in('share_id', ids.slice(0, 200)).limit(5000);
  if (error) throw error;
  return id => { const l = (data || []).filter(c => c.share_id === id); return { comments: l.length, comments_others: l.filter(c => c.author_id !== userId).length }; };
}

async function listSent(userId) {
  const { data, error } = await supabase
    .from('friend_shares')
    .select('id, receiver_id, analysis_nome, analysis_tipo, created_at')
    .eq('sender_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const rows = data || [], [profiles, notes] = await Promise.all([_profiles(rows.map(s => s.receiver_id)), _countComments(userId, rows.map(s => s.id))]);
  return rows.map(({ receiver_id, ...s }) => { const p = profiles[receiver_id] || {}; return { ...s, receiver: { full_name: p.full_name || null, email: p.email || null }, ...notes(s.id) }; });
}

// ── Comentários de um envio ─────────────────────────────────────────────────
const MAX_COMMENTS = 200;

// Só quem enviou e quem recebeu alcançam a conversa
async function _shareOf(userId, shareId) {
  if (!isUuid(shareId)) throw _err('ID inválido.', 400);
  if (!(await tem('comentarios'))) throw _err('Os comentários não estão disponíveis agora.', 503);
  const { data, error } = await supabase.from('friend_shares').select('id, sender_id, receiver_id').eq('id', shareId).maybeSingle();
  if (error) throw error;
  if (!data || (data.sender_id !== userId && data.receiver_id !== userId)) throw _err('Compartilhamento não encontrado.', 404);
  return data;
}

async function listComments(userId, shareId) {
  await _shareOf(userId, shareId);
  const { data, error } = await supabase.from('share_comments').select('id, author_id, content, created_at')
    .eq('share_id', shareId).order('created_at', { ascending: true }).limit(MAX_COMMENTS);
  if (error) throw error;
  const profiles = await _profiles((data || []).map(c => c.author_id));
  return (data || []).map(c => ({ id: c.id, content: c.content, created_at: c.created_at, mine: c.author_id === userId, author: (profiles[c.author_id] || {}).full_name || null }));
}

async function addComment(userId, shareId, content) {
  const share = await _shareOf(userId, shareId), text = String(content == null ? '' : content).trim();
  if (!text) throw _err('Comentário vazio.', 400);
  if (text.length > 1000) throw _err('Comentário muito longo.', 400);
  if (!(await _areFriends(share.sender_id, share.receiver_id))) throw _err('Vocês não são amigos.', 403);
  const { count, error: ce } = await supabase.from('share_comments').select('id', { count: 'exact', head: true }).eq('share_id', shareId);
  if (ce) throw ce;
  if (count >= MAX_COMMENTS) throw _err(`Limite de ${MAX_COMMENTS} comentários nesta análise.`, 409);
  const { data, error } = await supabase.from('share_comments').insert({ share_id: shareId, author_id: userId, content: text }).select('id, content, created_at').single();
  if (error) throw error;
  return { ...data, mine: true, author: null };
}

async function deleteComment(userId, id) {
  if (!isUuid(id)) throw _err('ID inválido.', 400);
  if (!(await tem('comentarios'))) throw _err('Os comentários não estão disponíveis agora.', 503);
  // Só apaga o próprio
  const { data, error } = await supabase.from('share_comments').delete().eq('id', id).eq('author_id', userId).select('id');
  if (error) throw error;
  if (!data || !data.length) throw _err('Comentário não encontrado.', 404);
}

async function sendShare(userId, receiverId, analysis) {
  if (!isUuid(receiverId)) throw _err('Destinatário inválido.', 400);
  if (!analysis || typeof analysis !== 'object') throw _err('Análise inválida.', 400);
  if (!VALID_TIPOS.includes(analysis.tipo)) throw _err('Tipo de análise inválido.', 400);
  if (analysis.dados == null || typeof analysis.dados !== 'object') throw _err('Dados inválidos.', 400);
  if (!(await _areFriends(userId, receiverId))) throw _err('Vocês não são amigos.', 403);
  const { count } = await supabase.from('friend_shares').select('id', { count: 'exact', head: true })
    .eq('sender_id', userId).eq('receiver_id', receiverId);
  if (count >= 100) throw _err('Limite de 100 análises enviadas a este amigo. Peça que ele apague as antigas.', 429);
  const { error } = await supabase.from('friend_shares').insert({
    sender_id: userId,
    receiver_id: receiverId,
    analysis_nome: String(analysis.nome == null ? 'Análise' : analysis.nome).slice(0, 200),
    analysis_tipo: analysis.tipo,
    analysis_dados: analysis.dados,
    label_x: analysis.label_x != null ? String(analysis.label_x).slice(0, 120) : null,
    label_y: analysis.label_y != null ? String(analysis.label_y).slice(0, 120) : null,
  });
  if (error) throw error;
}

async function getShare(userId, shareId) {
  if (!isUuid(shareId)) throw _err('ID inválido.', 400);
  const { data, error } = await supabase
    .from('friend_shares')
    .select('id, receiver_id, analysis_nome, analysis_tipo, analysis_dados, label_x, label_y, created_at')
    .eq('id', shareId).single();
  if (error || !data) throw _err('Compartilhamento não encontrado.', 404);
  // Apenas o destinatário pode abrir o compartilhamento.
  if (data.receiver_id !== userId) throw _err('Sem permissão.', 403);
  return {
    analysis_nome: data.analysis_nome,
    analysis_tipo: data.analysis_tipo,
    analysis_dados: data.analysis_dados,
    label_x: data.label_x,
    label_y: data.label_y,
    created_at: data.created_at,
  };
}

async function deleteShare(userId, shareId) {
  if (!isUuid(shareId)) throw _err('ID inválido.', 400);
  const { data, error: fe } = await supabase
    .from('friend_shares').select('id, receiver_id').eq('id', shareId).single();
  if (fe || !data) throw _err('Não encontrado.', 404);
  // Apenas o destinatário pode apagar o compartilhamento que recebeu.
  if (data.receiver_id !== userId) throw _err('Sem permissão.', 403);
  const { error } = await supabase.from('friend_shares').delete().eq('id', shareId);
  if (error) throw error;
}

module.exports = {
  searchProfiles, listFriends, listRequests, sendRequest, acceptRequest, deleteFriendship,
  getMessages, sendMessage, markRead, listShares, listSent, sendShare, getShare, deleteShare, listComments, addComment, deleteComment,
};
