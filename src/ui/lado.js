// Dados e resultado lado a lado (computador): a coluna da esquerda guarda os dados e os botões; à direita fica o resultado.
import { L } from '../core/utils.js';

const KEY = 'slope-lado', wide = window.matchMedia('(min-width:1180px)');
export const wants = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const remember = on => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* sem armazenamento, vale só agora */ } };
export const fits = () => wide.matches;
export const isSide = p => p.classList.contains('lado');
export const onWidth = f => wide.addEventListener('change', f);

export function setSide(p, on, run) {
  if (on === isSide(p)) return;
  const bar = p.querySelector(':scope > .res-bar');
  if (on) {
    const col = document.createElement('div'), kids = []; col.className = 'lado-in';
    for (let e = p.firstElementChild; e && e !== run; e = e.nextElementSibling) if (e !== bar) kids.push(e);
    p.prepend(bar); bar.after(col); col.append(...kids, run);
  } else {
    const col = p.querySelector(':scope > .lado-in'), kids = [...col.children].filter(e => e !== run);
    col.replaceWith(...kids, bar, run);
  }
  p.classList.toggle('lado', on); stale(p, false);
}
// Os dados mudaram: o resultado ao lado ainda é o anterior
export function stale(p, on) {
  p.classList.toggle('velho', on);
  let n = p.querySelector('.lado-aviso');
  if (!on) { n?.remove(); return; }
  if (n) return;
  n = document.createElement('div'); n.className = 'alert alert-warn lado-aviso'; n.setAttribute('role', 'status');
  n.innerHTML = `<span>${L('Os dados mudaram. O resultado ainda é o anterior.', 'The data changed. The result is still the previous one.')}</span><button type="button" class="btn-primary" data-again>${L('Calcular de novo', 'Run again')}</button>`;
  p.querySelector(':scope > .lado-in').after(n);
}

const st = document.createElement('style');
st.textContent = `.main-area:has(.panel.active.lado){max-width:1680px}#content-area:has(.panel.active.lado){overflow:visible;overflow-x:clip;min-width:0}.lado-in{float:left;width:400px;position:sticky;top:72px;max-height:calc(100vh - 84px);overflow-y:auto;overscroll-behavior:contain;padding-right:6px;scrollbar-width:thin}.panel.lado::after{content:"";display:block;clear:both}
.panel.lado>:not(.lado-in):not(.res-bar){margin-left:420px!important}body:has(.panel.active.lado) .res-edit{display:none}.lado-in :is(.data-row,.data-header){grid-template-columns:28px minmax(0,1fr) minmax(0,1fr)}.lado-in .data-input{min-width:0;width:100%}.lado-in :is(#m-table-wrap,#lg-table-wrap,#rr-table-wrap.multi) :is(.data-input,.data-header-label){min-width:76px}.lado-in .card{padding:16px}.lado-aviso{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.lado-aviso span{flex:1;min-width:180px}
.panel.velho>:not(.lado-in):not(.res-bar):not(.lado-aviso){opacity:.45}@media(max-width:1179px){.res-nav [data-lado]{display:none!important}}@media(max-width:640px){.pc-only{display:none!important}}`;
document.head.appendChild(st);
