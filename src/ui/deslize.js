// No celular, tabelas e abas largas correm para o lado. Aqui a tela avisa isso:
// a borda some aos poucos onde há mais conteúdo, e a tabela ganha uma linha de aviso.

import { L } from '../core/utils.js';

const phone = window.matchMedia('(max-width:768px)');
const words = () => L('Arraste para o lado para ver o resto →', 'Swipe sideways to see the rest →');
const seen = new WeakMap(); // faixa de abas → aba ativa da última vez

function edges(e) {
  const rest = e.scrollWidth - e.clientWidth, on = phone.matches && rest > 4 && getComputedStyle(e).overflowX !== 'visible';
  e.classList.toggle('sobra-dir', on && e.scrollLeft < rest - 4);
  e.classList.toggle('sobra-esq', on && e.scrollLeft > 4);
  return on;
}
function scan() {
  document.querySelectorAll('.eco-scroll,.tbl-wrap').forEach(e => {
    if (!e.clientWidth) return; // aba fechada
    const on = edges(e), old = e.previousElementSibling?.matches('.desliza') ? e.previousElementSibling : null;
    if (!on) old?.remove();
    else if (!old) { const d = document.createElement('div'); d.className = 'desliza'; d.dataset.tela = ''; d.textContent = words(); e.before(d); }
    else if (old.textContent !== words()) old.textContent = words();
  });
  document.querySelectorAll('.eco-sub').forEach(e => {
    if (!e.clientWidth) return;
    const act = e.querySelector('button.on');
    if (phone.matches && act && seen.get(e) !== act) { e.scrollLeft += act.getBoundingClientRect().left - e.getBoundingClientRect().left - (e.clientWidth - act.offsetWidth) / 2; seen.set(e, act); }
    edges(e);
  });
}

export function initDeslize() {
  let t = 0; const later = () => { clearTimeout(t); t = setTimeout(scan, 120); };
  document.addEventListener('scroll', e => { if (e.target.matches?.('.eco-scroll,.tbl-wrap,.eco-sub')) edges(e.target); }, true);
  document.addEventListener('click', later);
  window.addEventListener('resize', later); window.addEventListener('slope:lang', later);
  new MutationObserver(m => { if (phone.matches && m.some(x => x.target.nodeType === 1 && !x.target.closest('canvas,#app-stars'))) later(); }).observe(document.body, { childList: true, subtree: true });
  later();
}
