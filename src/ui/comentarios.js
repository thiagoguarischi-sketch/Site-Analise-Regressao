// Comentários nas análises enviadas a amigos: só quem enviou e quem recebeu leem e escrevem.
import { fetchComments, postComment, removeComment, fetchSentShares } from '../services/socialService.js';
import { recursos } from '../services/recursosService.js';
import { folha, guard } from './folha.js';
import { esc, L } from '../core/utils.js';

const SEEN = 'slope-coment', when = d => new Date(d).toLocaleString(L('pt-BR', 'en-US'), { dateStyle: 'short', timeStyle: 'short' });
const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN)) || {}; } catch { return {}; } };
const mark = (id, n) => { try { localStorage.setItem(SEEN, JSON.stringify({ ...seen(), [id]: n })); } catch { /* sem armazenamento: o aviso de novo não some */ } };
// others: comentários da outra pessoa. O aviso compara com os já vistos neste navegador
export const commentButton = (id, n, others) => `<button type="button" class="share-btn" data-cm="${esc(id)}">💬 ${L('Comentários', 'Comments')}${n ? ` (${n})` : ''}${others > (seen()[id] || 0) ? ` <b class="cm-new">${L('novo', 'new')}</b>` : ''}</button>`;

async function open(id, name) {
  let list = await fetchComments(id);
  const box = folha(`<div class="cm-list" aria-live="polite"></div><form><textarea class="cel-find" rows="3" maxlength="1000" aria-label="${L('Escreva um comentário', 'Write a comment')}" placeholder="${L('Escreva um comentário', 'Write a comment')}"></textarea><button type="submit" class="btn-primary">${L('Comentar', 'Comment')}</button></form>`, name || L('Comentários', 'Comments'), () => document.dispatchEvent(new Event('slope:comentarios')));
  const out = box.querySelector('.cm-list'), t = box.querySelector('textarea'), send = box.querySelector('[type=submit]');
  const draw = () => {
    out.innerHTML = list.length ? list.map(c => `<div class="cm${c.mine ? ' mine' : ''}"><small><b>${c.mine ? L('Você', 'You') : esc(c.author || L('Usuário', 'User'))}</b> · ${when(c.created_at)}${c.mine ? ` <button type="button" data-rm="${esc(c.id)}">${L('Apagar', 'Delete')}</button>` : ''}</small><p>${esc(c.content)}</p></div>`).join('') : `<p class="hist-count">${L('Nenhum comentário ainda. Só você e a outra pessoa veem o que for escrito aqui.', 'No comments yet. Only you and the other person can see what is written here.')}</p>`;
    out.scrollTop = out.scrollHeight; mark(id, list.filter(c => !c.mine).length);
  };
  draw(); t.focus();
  box.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const v = t.value.trim(); if (!v) return; send.disabled = true; guard(async () => { list = [...list, await postComment(id, v)]; t.value = ''; draw(); }).finally(() => { send.disabled = false; t.focus(); }); });
  out.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; b.disabled = true; guard(async () => { await removeComment(b.dataset.rm); list = list.filter(c => c.id !== b.dataset.rm); draw(); t.focus(); }).finally(() => { b.disabled = false; }); });
}
// "Enviado a amigos": sem esta lista, quem enviou não teria por onde responder
export async function drawSent() {
  const card = document.getElementById('share-sent-card'), box = document.getElementById('share-sent-list'); if (!card) return;
  const on = (await recursos()).comentarios; if (!on) { card.style.display = 'none'; return; }
  let l; try { l = await fetchSentShares(); } catch { l = []; }
  card.style.display = l.length ? '' : 'none';
  box.innerHTML = l.map(s => `<div class="share-card"><div style="font-size:11px;color:var(--txt3);margin-bottom:4px">${L('Para', 'To')} <strong style="color:var(--txt2)">${esc(s.receiver?.full_name || s.receiver?.email || L('Usuário', 'User'))}</strong> · ${when(s.created_at)}</div><div class="history-title">${esc(s.analysis_nome)}</div><div class="share-actions">${commentButton(s.id, s.comments, s.comments_others)}</div></div>`).join('');
}
export function initComentarios() {
  document.getElementById('panel-compartilhar').addEventListener('click', e => { const b = e.target.closest('[data-cm]'); if (!b) return; b.disabled = true; guard(() => open(b.dataset.cm, b.closest('.share-card').querySelector('.history-title')?.textContent)).finally(() => { b.disabled = false; }); });
}
