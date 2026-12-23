// Hospedagem gratuita dorme sem uso: acorda o servidor ao abrir o site (e ao voltar depois de um tempo parado)
// e avisa enquanto ele não responde. No uso local não faz nada.
import { API_BASE } from '../config/constants.js';
import { L } from '../core/utils.js';

const IDLE = 14 * 60 * 1000, PATIENCE = 2500, LIMIT = 120 * 1000;
const url = new URL(API_BASE, location.href), local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const health = url.href.replace(/\/api\/?$/, '') + '/health';
let last = 0, busy = false, bar = null;

function say(text) {
  if (!text) { bar?.remove(); bar = null; return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'server-note'; bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:1200;max-width:92vw;background:var(--bg2);color:var(--txt);border:1px solid var(--acc2);border-radius:10px;padding:10px 16px;font-size:13px;box-shadow:var(--shadow-card)';
    document.body.appendChild(bar);
  }
  bar.textContent = text;
}

async function wake() {
  if (busy || !navigator.onLine) return; // sem internet: aviso próprio (semInternet.js)
  busy = true;
  const t0 = Date.now(), timer = setTimeout(() => say(L('Servidor iniciando. Pode levar até 1 minuto.', 'Server starting. It may take up to 1 minute.')), PATIENCE);
  let ok = false;
  while (!ok && Date.now() - t0 < LIMIT) {
    try { ok = (await fetch(health, { cache: 'no-store' })).ok; } catch (_) { /* ainda fora do ar */ }
    if (!ok) await new Promise(r => setTimeout(r, 3000));
  }
  clearTimeout(timer);
  last = ok ? Date.now() : 0;
  if (ok) say(''); else { say(L('O servidor não respondeu. Tente de novo em alguns minutos.', 'The server did not respond. Try again in a few minutes.')); setTimeout(() => say(''), 10000); }
  busy = false;
}

if (!local) {
  wake();
  document.addEventListener('click', () => { if (Date.now() - last > IDLE) wake(); }, true);
}
