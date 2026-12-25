// Folha de opções: sobe de baixo no celular e abre no centro no computador.
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
let sh, onShut = null, back = null;
const hush = () => $('toast').classList.remove('show'); // o aviso não pode cobrir os botões
export const guard = async f => { try { await f(); } catch (e) { showToast(e.message || String(e), 'err'); } };
export const sheetOpen = () => !!sh?.classList.contains('open');

export function folha(html, name, shut = null) {
  hush();
  if (!sh) {
    sh = document.createElement('div'); sh.id = 'cel-sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); document.body.appendChild(sh);
    sh.addEventListener('click', e => { if (e.target === sh || e.target.closest('[data-x]')) closeSheet(); });
    document.addEventListener('keydown', e => {
      if (!sheetOpen()) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); closeSheet(); }
      else if (e.key === 'Tab') { const l = [...sh.querySelectorAll('button,input,textarea,a')].filter(x => !x.disabled), i = l.indexOf(document.activeElement); if (i === -1 || (e.shiftKey ? i === 0 : i === l.length - 1)) { e.preventDefault(); l[e.shiftKey ? l.length - 1 : 0].focus(); } }
    }, true);
  }
  if (!sheetOpen()) back = document.activeElement;
  const old = onShut; onShut = shut; old?.(); // outra folha entrou no lugar
  sh.setAttribute('aria-label', name);
  sh.innerHTML = `<div class="cs-box"><div class="cs-t history-title">${esc(name)}</div>${html}<button type="button" class="btn-ghost" data-x>${L('Fechar', 'Close')}</button></div>`;
  sh.classList.add('open'); return sh;
}
export function closeSheet() { if (!sheetOpen()) return; sh.classList.remove('open'); const f = onShut; onShut = null; f?.(); back?.focus?.({ preventScroll: true }); }

// itens: [ícone, texto, ação, perigoso?, número?]
export function sheet(name, items, hint = '', shut = null) {
  folha(`${hint ? `<p class="hist-count">${esc(hint)}</p>` : ''}${items.map(([i, t, , bad, n], j) => `<button type="button" class="cs-i${bad ? ' bad' : ''}" data-j="${j}"><span aria-hidden="true">${i}</span><span class="history-title cs-n">${esc(t)}</span>${n ? `<em>${esc(n)}</em>` : ''}</button>`).join('')}`, name, shut);
  sh.querySelectorAll('[data-j]').forEach(b => b.addEventListener('click', () => { onShut = null; closeSheet(); guard(items[b.dataset.j][2]); })); sh.querySelector('button').focus();
}
export function ask(label, value, max, go, options = [], hint = '') {
  folha(`<form><input type="text" class="cel-find" maxlength="${max}" value="${esc(value)}" aria-label="${esc(label)}" list="cs-dl"><datalist id="cs-dl">${options.map(o => `<option value="${esc(o)}">`).join('')}</datalist>${hint ? `<p class="hist-count">${esc(hint)}</p>` : ''}<button type="submit" class="btn-primary">${L('Salvar', 'Save')}</button></form>`, label);
  const f = sh.querySelector('form'), i = f.querySelector('input'); i.focus(); i.select();
  f.addEventListener('submit', e => { e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true; guard(async () => { await go(i.value.trim()); if (f.isConnected) closeSheet(); }).finally(() => { b.disabled = false; }); });
}

const STYLE = `#cel-sheet{position:fixed;inset:0;z-index:910;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;padding:20px}#cel-sheet.open{display:flex}
.cs-box{width:min(430px,100%);max-height:85dvh;overflow:auto;background:var(--bg2);border:1px solid var(--brd2);border-radius:18px;padding:18px 16px;display:flex;flex-direction:column;gap:4px;box-shadow:var(--shadow-card)}
.cs-t{margin:0 4px 8px!important;overflow-wrap:anywhere}.cs-i{display:flex;align-items:center;gap:14px;min-height:48px;padding:8px 10px;border:0;border-radius:10px;background:none;color:var(--txt);font:15px inherit;font-family:inherit;text-align:left;cursor:pointer}.cs-i:hover,.cs-i:active{background:var(--bg3)}.cs-i.bad{color:var(--acc)}.cs-n{font:inherit!important;color:inherit!important;margin:0!important;overflow-wrap:anywhere}.cs-i em{margin-left:auto;font-style:normal;font-size:12px;background:var(--x);color:#fff;border-radius:10px;padding:2px 8px}
.cs-box .btn-ghost,.cs-box .btn-primary{width:100%;padding:12px;margin-top:6px;text-align:center;justify-content:center}.cs-box .hist-count{margin:0 4px 8px;line-height:1.5}
.cel-find{width:100%;background:var(--bg3);border:1px solid var(--brd2);border-radius:10px;color:var(--txt);padding:11px 13px;font:15px inherit;font-family:inherit;margin-bottom:12px}
@media(max-width:640px){#cel-sheet{align-items:flex-end;padding:0}.cs-box{width:100%;border-radius:18px 18px 0 0;padding:16px 14px calc(16px + env(safe-area-inset-bottom))}}`;

const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st); // a busca do celular usa o mesmo campo
