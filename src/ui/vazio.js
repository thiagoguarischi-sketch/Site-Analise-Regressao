// Tela sem conteúdo: diz o que aparece ali e oferece o próximo passo.
import { askLogin } from '../services/supabaseService.js';
import { esc, L } from '../core/utils.js';

const GO = {
  login: panel => askLogin(() => window.switchTab(panel, document.getElementById(`btn-${panel}`)), 'ver'),
  sample: () => window.startExample(),
  data: () => window.openMeusDados(),
  start: () => window.switchTab('guia', document.getElementById('btn-guia')),
  search: () => { const e = document.getElementById('friends-search-input'); e.scrollIntoView({ block: 'center' }); e.focus(); },
};
const NAME = { login: () => L('Entrar ou criar conta', 'Log in or sign up'), sample: () => L('Ver um exemplo', 'See an example'), data: () => L('Carregar dados', 'Load data'), start: () => L('Começar uma análise', 'Start an analysis'), search: () => L('Buscar pessoas', 'Search for people') };

export const emptyHTML = (icon, title, text, acts, panel = '') => `<div class="vazio"><div class="vazio-i" aria-hidden="true">${icon}</div><b>${esc(title)}</b><p>${esc(text)}</p>
  <div class="base-row">${acts.map((a, i) => `<button type="button" class="${i ? 'btn-ghost' : 'btn-primary'}" data-go="${a}" data-panel="${panel}">${NAME[a]()}</button>`).join('')}</div></div>`;
document.addEventListener('click', e => { const b = e.target.closest('.vazio [data-go]'); if (b) GO[b.dataset.go](b.dataset.panel); });

export const historyEmpty = logged => (logged
  ? emptyHTML('📚', L('Nenhuma análise salva', 'No saved analyses'), L('Calcule um modelo e toque em "Salvar". Ele aparece aqui, em qualquer aparelho.', 'Run a model and tap "Save". It shows up here, on any device.'), ['start', 'sample', 'data'])
  : emptyHTML('📚', L('Suas análises ficam aqui', 'Your analyses live here'), L('Com uma conta, você salva, reabre e edita suas análises em qualquer aparelho.', 'With an account, you can save, reopen and edit your analyses on any device.'), ['login', 'sample'], 'historico'));
