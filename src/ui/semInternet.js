// Sem conexão: faixa de aviso e cópia das últimas análises para ler depois (dados em services/guardado.js).
import { back, isAuthenticated, net, noNet, setOff } from '../services/supabaseService.js';
import { fetchAnalyses } from '../services/analysisService.js';
import { canKeep, keptDates } from '../services/guardado.js';
import { result } from './celular.js';
import { showToast } from './notifications.js';
import { L } from '../core/utils.js';

const LAST = 10; let bar = null, timer = 0;
async function draw() {
  document.documentElement.classList.toggle('sem-rede', net.off);
  if (!net.off) { bar?.remove(); bar = null; clearInterval(timer); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'rede-aviso'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); bar.addEventListener('click', e => { if (e.target.closest('button')) retry(true); }); clearInterval(timer); timer = setInterval(() => retry(false), 20000); }
  bar.innerHTML = `<span>${await isAuthenticated() ? L('Sem conexão. Você lê as análises guardadas neste aparelho.', 'Offline. You are reading the analyses kept on this device.') : L('Sem conexão. Calcular e salvar voltam com a internet.', 'Offline. Running and saving return with the connection.')}</span><button type="button">${L('Tentar de novo', 'Try again')}</button>`;
}
async function retry(asked) {
  const had = !!net.user;
  if (!await back()) { if (asked) showToast(L('Ainda sem conexão.', 'Still offline.'), 'info'); return; }
  showToast(L('Conexão de volta.', 'Back online.'), 'ok');
  if (had && !await isAuthenticated()) { showToast(L('Conexão de volta. Entre de novo na sua conta.', 'Back online. Log in again.'), 'info'); return; }
  const p = document.querySelector('.panel.active')?.id.slice(6); if (['guia', 'analises', 'historico'].includes(p)) window.switchTab(p, document.querySelector('.sidebar-btn.active'));
}
// Guarda as últimas análises com o resultado pronto, sem pressa e só o que mudou
let done = false;
async function keepLatest() {
  if (done || net.off || !await isAuthenticated()) return;
  done = true;
  try {
    const { user } = await net.who(), had = await keptDates(user);
    for (const a of (await fetchAnalyses()).filter(canKeep).slice(0, LAST)) { if (net.off) return; if (had.get(String(a.id)) !== a.created_at) await result(String(a.id)).catch(() => {}); }
  } catch (e) { done = false; console.warn('leitura sem internet:', e.message); }
}
export function initSemInternet() {
  const st = document.createElement('style');
  st.textContent = `#rede-aviso{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:95;display:flex;align-items:center;gap:12px;max-width:calc(100vw - 24px);width:max-content;background:var(--bg2);border:1px solid var(--acc2);border-radius:12px;padding:9px 14px;font-size:13px;line-height:1.4;color:var(--txt);box-shadow:var(--shadow-card)}#rede-aviso button{flex:none;background:none;border:0;color:var(--x);font:inherit;font-weight:700;cursor:pointer;padding:6px}
@media(max-width:640px){#rede-aviso{bottom:calc(84px + env(safe-area-inset-bottom));width:calc(100vw - 24px);justify-content:space-between}}`;
  document.head.appendChild(st);
  document.addEventListener('slope:net', draw); window.addEventListener('slope:lang', () => { if (bar) draw(); });
  window.addEventListener('offline', () => { if (noNet()) setOff(true); }); window.addEventListener('online', () => { if (net.off) retry(false); });
  document.addEventListener('slope:tab', () => setTimeout(keepLatest, 6000));
  if (noNet()) setOff(true);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw:', e.message));
}
