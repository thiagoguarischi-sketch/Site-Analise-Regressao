// Leitores de tela: liga cada campo ao seu rótulo, dá nome às células das tabelas de dados e descreve os gráficos em texto.
// Não muda nada do que se vê. Os campos dos módulos novos já trazem aria-label; aqui entram os das telas mais antigas.
import { L } from '../core/utils.js';

const limpa = t => (t || '').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();
const FORA = ':not([type=hidden]):not([type=file])', CAMPOS = `input${FORA},select,textarea`;
let conta = 0;
const MODELO = ['yf-pair-model', 'bcb-pair-model', 'cross-model']; // listas sem título na tela
const modelos = () => MODELO.forEach(id => document.getElementById(id)?.setAttribute('aria-label', L('Modelo', 'Model')));

/* ───────── campos ───────── */
const semNome = e => !e.labels?.length && !e.hasAttribute('aria-label') && !e.hasAttribute('aria-labelledby') && !e.title;
// Célula de tabela: "Linha 3, Horas de Estudo". O nome vem do cabeçalho, que muda com as variáveis
function celula(e) {
  if (e.dataset.r !== undefined && e.dataset.c !== undefined) { // base do Construtor
    const th = e.closest('table')?.querySelectorAll('thead th'), cab = th?.[e.closest('td').cellIndex];
    return [+e.dataset.r + 1, limpa(cab?.querySelector('input')?.value || cab?.firstChild?.textContent || cab?.textContent)];
  }
  const linha = e.parentElement, n = linha?.querySelector(':scope > .data-row-n'); if (!n) return null;
  let cab = linha.parentElement.previousElementSibling; // o cabeçalho pode estar dentro de outra caixa
  while (cab && cab.children.length === 1) cab = cab.firstElementChild;
  const c = cab?.children[[...linha.children].indexOf(e)];
  return [n.textContent.trim(), limpa(c?.querySelector('input')?.value || c?.textContent)];
}
const nomeia = (e, [n, nome]) => { e.setAttribute('aria-label', L(`Linha ${n}`, `Row ${n}`) + (nome ? `, ${nome}` : '')); e._celula = true; };
function campo(e) {
  const c = celula(e); if (c) { nomeia(e, c); return; }
  const pai = e.parentElement, antes = pai.previousElementSibling;
  const rot = pai.querySelector(':scope > label') || (antes?.tagName === 'LABEL' ? antes : null);
  if (rot && !rot.htmlFor && !rot.contains(e)) { rot.htmlFor = e.id ||= `campo-${++conta}`; return; }
  // Sem <label>: usa o texto de dentro do campo ou o título logo acima
  const irmao = e.previousElementSibling, resumo = pai.tagName === 'DETAILS' && pai.querySelector(':scope > summary');
  const titulo = resumo || (irmao && /^(DIV|SPAN)$/.test(irmao.tagName) && limpa(irmao.textContent) ? irmao : null)
    || (e.placeholder ? null : antes && !antes.querySelector(CAMPOS) && limpa(antes.textContent) ? antes : pai.parentElement?.previousElementSibling);
  if (titulo && !titulo.querySelector?.(CAMPOS) && limpa(titulo.textContent) && limpa(titulo.textContent).length < 90) e.setAttribute('aria-labelledby', titulo.id ||= `campo-${++conta}`);
  // sem outra pista, o texto de exemplo do próprio campo já serve de nome e muda com o idioma
}
function campos() { document.querySelectorAll(CAMPOS).forEach(e => { if (semNome(e)) campo(e); }); }

/* ───────── gráficos ───────── */
const TIPO = () => ({ line: L('Gráfico de linhas', 'Line chart'), bar: L('Gráfico de barras', 'Bar chart'), scatter: L('Gráfico de dispersão', 'Scatter plot') });
const num = v => new Intl.NumberFormat(document.documentElement.lang || 'pt-BR', { maximumSignificantDigits: 4 }).format(v);
function tituloDe(cv) {
  if (cv.dataset.titulo) return cv.dataset.titulo;
  for (let e = cv, i = 0; e && i < 4 && !e.matches('.panel'); e = e.parentElement, i++) { // título mais próximo, subindo
    const t = [...(e.parentElement?.children || [])].filter(x => x !== e && x.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)
      .map(x => (x.matches('.card-title,.diag-title,h3,h4,h5') ? x : x.querySelector('.card-title,.diag-title,h3,h4,h5'))).filter(Boolean).pop();
    if (t && limpa(t.textContent)) return limpa(t.textContent);
  }
  return '';
}
function descreve(chart) {
  const cv = chart.canvas; if (!cv || (cv.hasAttribute('aria-label') && !cv._descrito)) return;
  const ds = chart.data.datasets.filter((d, i) => chart.isDatasetVisible(i) && d.data?.length), nomes = ds.map(d => limpa(String(d.label || ''))).filter(Boolean);
  const eixo = k => limpa([].concat(chart.options.scales?.[k]?.title?.text || '').join(' '));
  const series = ds.slice(0, 4).map(d => {
    let lo = Infinity, hi = -Infinity, n = 0;
    for (const p of d.data) { const v = p !== null && typeof p === 'object' ? (Array.isArray(p) ? p[1] : p.y) : p; if (v === null || v === '' || !Number.isFinite(+v)) continue; n++; if (+v < lo) lo = +v; if (+v > hi) hi = +v; }
    return n ? `${limpa(String(d.label || '')) || L('Valores', 'Values')}: ${n} ${n === 1 ? L('ponto', 'point') : L('pontos', 'points')}, ${L('de', 'from')} ${num(lo)} ${L('a', 'to')} ${num(hi)}` : '';
  }).filter(Boolean);
  const x = eixo('x'), y = eixo('y');
  cv.setAttribute('role', 'img'); cv._descrito = true;
  cv.setAttribute('aria-label', [tituloDe(cv), TIPO()[chart.config.type || ds[0]?.type] || L('Gráfico', 'Chart'), x && `${L('Eixo X', 'X axis')}: ${x}`, y && `${L('Eixo Y', 'Y axis')}: ${y}`, ...series, nomes.length > 4 && L(`Mais ${nomes.length - 4} séries`, `${nomes.length - 4} more series`)].filter(Boolean).join('. '));
}

export function initAcessivel() {
  document.getElementById('galaxy-bg')?.setAttribute('aria-hidden', 'true');
  document.querySelectorAll('.pw-toggle').forEach(b => b.setAttribute('aria-label', L('Mostrar ou ocultar a senha', 'Show or hide password')));
  document.querySelectorAll('canvas:not([aria-hidden]):not([aria-label])').forEach(cv => { cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', tituloDe(cv) || L('Gráfico', 'Chart')); cv._descrito = true; });
  window.Chart?.register({ id: 'acessivel', afterUpdate: descreve });
  modelos(); campos();
  let timer = 0; // telas e linhas criadas depois
  new MutationObserver(l => { if (!timer && l.some(m => m.addedNodes.length)) timer = setTimeout(() => { timer = 0; campos(); }, 400); }).observe(document.body, { childList: true, subtree: true });
  // Linhas mudam de número e variáveis mudam de nome: confere ao entrar na célula
  document.addEventListener('focusin', e => { if (e.target._celula || (e.target.matches?.(CAMPOS) && semNome(e.target))) { const c = celula(e.target); if (c) nomeia(e.target, c); } }, true);
  window.addEventListener('slope:lang', () => {
    modelos();
    document.querySelectorAll(CAMPOS).forEach(e => { if (e._celula) { const c = celula(e); if (c) nomeia(e, c); } });
    document.querySelectorAll('.pw-toggle').forEach(b => b.setAttribute('aria-label', L('Mostrar ou ocultar a senha', 'Show or hide password')));
    document.querySelectorAll('canvas').forEach(cv => { const g = cv._descrito && window.Chart?.getChart(cv); if (g) descreve(g); });
  });
}
