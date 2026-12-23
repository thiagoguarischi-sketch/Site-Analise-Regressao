// Cada aba tem um endereço (#credito, #construtor...): o Voltar do navegador percorre as abas
// em vez de sair da plataforma, e o endereço pode ser guardado nos favoritos.
const ABAS = {
  inicio: 'guia', analises: 'analises', dados: 'importar', mercado: 'yahoo', historico: 'historico', compartilhar: 'compartilhar', amigos: 'amigos', perfil: 'perfil',
  linear: 'nova', multipla: 'multipla', logistica: 'logistica', polinomial: 'polinomial', series: 'serie', quantilica: 'quantilica', regularizada: 'regularizada', comparar: 'comparar',
  construtor: 'econometria', antitruste: 'econometria', credito: 'credito',
};
const NOME = Object.fromEntries(Object.entries(ABAS).map(([nome, painel]) => [painel, nome]));
const CURSO = /^curso-(\w+)$/, MODULO = { construtor: 'econometria', antitruste: 'antitruste', credito: 'credito' };
const conhecido = n => Object.hasOwn(ABAS, n) || CURSO.test(n);
const doLink = () => location.hash.slice(1);

let modo = 'm', pronto = false, esperando = false, marcado = false;
const pedido = conhecido(doLink()) ? doLink() : ''; // endereço com que o site foi aberto

function atual() {
  const p = document.querySelector('.panel.active')?.id.slice(6);
  if (p === 'econometria') return modo === 'a' ? 'antitruste' : 'construtor';
  return p === 'curso' ? `curso-${window._currentCursoModel}` : NOME[p] || '';
}
function anota(trocar) {
  const n = atual();
  if (!n || n === doLink() || /^#(ver|share)=/.test(location.hash)) return; // links de análise têm endereço próprio
  history[trocar ? 'replaceState' : 'pushState'](null, '', `#${n}`);
}
function abre(n) {
  if (n === atual()) return;
  const curso = CURSO.exec(n)?.[1], p = ABAS[n];
  if (curso) window.openCurso(curso);
  else if (MODULO[n]) window.segGo(MODULO[n]);
  else window.switchTab(p, document.querySelector(`#models-subbar .tab-btn[onclick*="'${p}'"], #sidebar .sidebar-btn[onclick*="'${p}'"]`));
}
// Várias trocas seguidas (aba e módulo) contam como uma só
function mudou() {
  if (marcado) return;
  marcado = true;
  setTimeout(() => {
    marcado = false;
    if (esperando) return; // a leitura do celular está fechando: anota quando o Voltar dela terminar
    if (pronto) { anota(false); return; }
    pronto = true; // primeira aba depois de entrar
    if (pedido && !/^#(ver|share)=/.test(location.hash)) abre(pedido);
    anota(true);
  });
}
function voltou() {
  if (esperando) { esperando = false; anota(false); return; }
  if (!pronto) return;
  const h = doLink();
  if (/^cs-/.test(h)) { if (!atual().startsWith('curso-') && window._currentCursoModel) window.openCurso(window._currentCursoModel); return; } // seção do curso
  if (h && !conhecido(h)) return;
  abre(h || 'inicio');
  anota(true); // se a aba pedida não existe nesta tela, fica o endereço da que abriu
}
export function initEndereco() {
  document.addEventListener('slope:tab', mudou);
  window.addEventListener('eco-mode', e => { modo = e.detail; if (pronto) mudou(); });
  document.addEventListener('slope:back', () => { esperando = true; });
  window.addEventListener('popstate', voltou);
}
