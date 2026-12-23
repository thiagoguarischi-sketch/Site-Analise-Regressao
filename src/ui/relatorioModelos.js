// Relatório das sete regressões: lê os cartões de resultado que estão na tela e monta um documento com prévia.
// PDF pela impressão do navegador, Word e HTML. Nada é enviado: tudo é feito nesta página.
import { chartImage, toHtml } from './relatorio.js';
import { buildDocx, toBlocks } from './parecer.js';
import { download } from './econometria.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';
import { getLastResult, getMLastResult } from '../regressions/linearRegression.js';
import { treatmentOf } from './base.js';
import { compareNote } from './comparar.js';

const $ = id => document.getElementById(id);
const MODELS = {
  nova: [['view-padrao', 'view-avancado', 'diag-inline-section'], 'analysis-name', () => L('Regressão linear', 'Linear regression')],
  multipla: [['m-results'], 'm-analysis-name', () => L('Regressão múltipla', 'Multiple regression')],
  logistica: [['lg-results'], 'lg-analysis-name', () => L('Regressão logística', 'Logistic regression')],
  polinomial: [['po-results'], 'po-analysis-name', () => L('Regressão polinomial', 'Polynomial regression')],
  serie: [['st-results'], 'st-analysis-name', () => L('Séries temporais', 'Time series')],
  quantilica: [['qr-results'], 'qr-analysis-name', () => L('Regressão quantílica', 'Quantile regression')],
  regularizada: [['rr-results'], 'rr-analysis-name', () => L('Regressão regularizada', 'Regularized regression')],
  comparar: [['cmp-results'], '', () => L('Comparação de modelos', 'Model comparison')],
};
const olsNote = r => (r?.seType ? L(`Mínimos quadrados ordinários. Erros-padrão robustos à variância desigual (${r.seType.toUpperCase()}). Intervalos de 95% pela distribuição t.`, `Ordinary least squares. Standard errors robust to unequal variance (${r.seType.toUpperCase()}). 95% intervals from the t distribution.`)
  : L('Mínimos quadrados ordinários. Erros-padrão clássicos, que supõem variância constante. Intervalos de 95% pela distribuição t.', 'Ordinary least squares. Classical standard errors, which assume constant variance. 95% intervals from the t distribution.'));
const NOTES = {
  nova: () => olsNote(getLastResult()),
  multipla: () => olsNote(getMLastResult()),
  comparar: () => L('Todos os modelos usam as mesmas linhas. Erro por validação cruzada em até 10 blocos (uma linha por vez abaixo de 30 linhas); o λ do Ridge e do Lasso é escolhido dentro de cada treino. Indicado: o mais simples a até 1 erro-padrão do menor erro.', 'All models use the same rows. Error from cross-validation with up to 10 folds (one row at a time below 30 rows); the Ridge and Lasso λ is chosen inside each training set. Suggested: the simplest within 1 standard error of the lowest error.'),
  logistica: () => L('Máxima verossimilhança. Testes z e intervalos de 95% pela aproximação normal. Se as variáveis separam os casos, usa o estimador de Firth.', 'Maximum likelihood. z tests and 95% intervals from the normal approximation. When variables separate the cases, the Firth estimator is used.'),
  polinomial: () => L('Mínimos quadrados sobre as potências de X. Erros-padrão clássicos.', 'Least squares on powers of X. Classical standard errors.'),
  serie: () => L('Decomposição clássica por reta e média sazonal; ARIMA por máxima verossimilhança exata; GARCH(1,1) com erros normais; VAR por mínimos quadrados, com teste F de Granger.', 'Classical decomposition with a line and seasonal means; ARIMA by exact maximum likelihood; GARCH(1,1) with normal errors; VAR by least squares, with a Granger F test.'),
  quantilica: () => L('Minimização da perda de quantil (pinball), com solução exata.', 'Quantile (pinball) loss minimization, with an exact solution.'),
  regularizada: () => L('Ridge e Lasso sobre variáveis padronizadas. Erro fora da amostra por validação cruzada.', 'Ridge and Lasso on standardized variables. Out-of-sample error from cross-validation.'),
};
const MAXROWS = 40;
const form = { autor: '', orgao: '', obs: '', diag: true };
let cur = null;

/* ───────── cartão da tela → seção do documento ───────── */
const seen = el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
const clean = t => String(t).replace(/\s+/g, ' ').trim();
const title = t => clean(t).replace(/^[^\p{L}\p{N}]+/u, '');

function inline(el) { // mantém só negrito e quebras
  return [...el.childNodes].map(n => (n.nodeType === 3 ? esc(n.nodeValue) : n.nodeType !== 1 || n.matches('button,input,select,svg') ? '' : n.tagName === 'BR' ? '<br>' : /^(B|STRONG)$/.test(n.tagName) ? `<b>${inline(n)}</b>` : inline(n) + (/^(DIV|P)$/.test(n.tagName) ? ' ' : ''))).join('');
}
function table(t) {
  const row = r => `<tr>${[...r.cells].map(c => `<${c.tagName.toLowerCase()}>${inline(c)}</${c.tagName.toLowerCase()}>`).join('')}</tr>`;
  const head = t.tHead ? [...t.tHead.rows] : [], body = [...t.querySelectorAll('tbody tr')];
  return `<table>${head.length ? `<thead>${head.map(row).join('')}</thead>` : ''}<tbody>${body.slice(0, MAXROWS).map(row).join('')}</tbody></table>${body.length > MAXROWS ? `<p class="note">${L(`Primeiras ${MAXROWS} de ${body.length} linhas.`, `First ${MAXROWS} of ${body.length} rows.`)}</p>` : ''}`;
}
function body(el) {
  let h = '';
  for (const n of el.children) {
    if (!seen(n) || n.matches('.card-title,button,input,select,label,svg,script,.field-group')) continue;
    if (n.tagName === 'TABLE') h += table(n);
    else if (n.tagName === 'CANVAS') { try { if (n.width && n.height) { const w = n.getBoundingClientRect().width; h += `<p><img src="${chartImage(n)}" data-w="${Math.round(w)}" style="width:${Math.round(w)}px;max-width:100%"></p>`; } } catch (_) { /* gráfico ainda não desenhado */ } }
    else if (n.matches('.metrics-grid')) h += `<div class="eco-kpis">${[...n.querySelectorAll('.metric')].map(m => `<div class="eco-kpi"><b>${esc(clean(m.querySelector('.metric-lab')?.textContent || ''))}</b><span>${esc(clean(m.querySelector('.metric-val')?.textContent || ''))}</span></div>`).join('')}</div>`;
    else if (n.tagName === 'UL') h += `<ul>${[...n.children].map(li => `<li>${inline(li)}</li>`).join('')}</ul>`;
    else if (n.matches('.diag-title')) h += `<h4>${esc(title(n.textContent))}</h4>`;
    else if (n.querySelector('table,canvas,ul,.metrics-grid,.alert,.interp-box')) h += body(n);
    else { const t = inline(n).trim(); if (t) h += `<p>${t}</p>`; }
  }
  return h;
}
const isDiag = t => /diagn|res[ií]du|resid|influ|outlier|multicolin|multicollin/i.test(t);

const who = () => [...(form.autor.trim() ? [[L('Autor', 'Author'), form.autor.trim()]] : []), ...(form.orgao.trim() ? [[L('Instituição', 'Institution'), form.orgao.trim()]] : []), [L('Data', 'Date'), new Date().toLocaleDateString(document.documentElement.lang, { day: '2-digit', month: 'long', year: 'numeric' })]];
function composeProject(p) {
  return { titulo: $('mr-title').value.trim() || p.name, secs: [{ title: L('Identificação', 'Identification'), kv: [...(p.one ? [] : [[L('Projeto', 'Project'), p.name]]), ...who(), ...p.id] }, ...p.secs,
    ...(form.obs.trim() ? [{ title: L('Observações', 'Remarks'), text: form.obs.trim() }] : []),
    { title: L('Método e limites', 'Method and limits'), list: [L('Gráficos, coeficientes e conclusões recalculados com os dados salvos em cada análise. Abra a análise para ver os diagnósticos.', 'Charts, coefficients and conclusions recomputed from the data saved in each analysis. Open the analysis to see the diagnostics.'), L('Associação entre variáveis não prova relação de causa.', 'Association between variables does not prove causation.')] }] };
}

function compose(kind) {
  if (kind.secs) return composeProject(kind);
  const [boxes, , name] = MODELS[kind], cards = boxes.flatMap(id => ($(id) && seen($(id)) ? [...$(id).querySelectorAll('.card')].filter(seen) : [])), secs = [];
  const id = [[L('Modelo', 'Model'), name()], ...who()];
  const care = kind === 'comparar' ? compareNote() : treatmentOf(kind);
  if (care) id.push([L('Tratamento dos dados', 'Data treatment'), care]);
  secs.push({ title: L('Identificação', 'Identification'), kv: id });
  for (const c of cards) {
    if (c.matches('.ai-only')) continue;
    const t = title(c.querySelector('.card-title')?.textContent || ''), pred = c.querySelector('[id$="pred-result"], #st-bt-out');
    if (c.querySelector('[onclick*="ExportExcel"], [onclick^="exportExcel"], [onclick^="cmpExport"]') || (pred && !(seen(pred) && pred.textContent.trim()))) continue; // exportar; previsão não feita
    if (!form.diag && isDiag(t)) continue;
    const h = body(pred || c);
    if (h) secs.push({ title: t, html: h });
  }
  if (secs.length < 2) return null;
  if (form.obs.trim()) secs.push({ title: L('Observações', 'Remarks'), text: form.obs.trim() });
  secs.push({ title: L('Método e limites', 'Method and limits'), list: [NOTES[kind](), L('Associação entre variáveis não prova relação de causa.', 'Association between variables does not prove causation.')] });
  return { titulo: $('mr-title').value.trim() || name(), secs };
}

/* ───────── janela ───────── */
const CSS = `#mr-overlay{position:fixed;inset:0;z-index:940;background:rgba(0,0,0,.72);backdrop-filter:blur(4px);display:none;align-items:center;justify-content:center;padding:16px}
#mr-overlay.open{display:flex}.mr-box{background:var(--bg2);border:1px solid var(--brd2);border-radius:16px;width:min(1180px,100%);height:min(860px,94vh);display:grid;grid-template-columns:290px minmax(0,1fr);overflow:hidden}
.mr-side{padding:20px;overflow:auto;display:flex;flex-direction:column;gap:12px;border-right:1px solid var(--brd)}.mr-side h2{font-size:16px;margin:0;color:var(--txt)}
.mr-side label.t{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--txt2)}.mr-side input[type=text],.mr-side textarea{background:var(--bg3);border:1px solid var(--brd2);border-radius:8px;color:var(--txt);padding:8px 10px;font:13px inherit;font-family:inherit}
.mr-side textarea{min-height:90px;resize:vertical}.mr-ck{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--txt2)}.mr-btns{display:flex;flex-direction:column;gap:8px;margin-top:auto}
#mr-frame{width:100%;height:100%;border:0;background:#fff}@media(max-width:760px){.mr-box{grid-template-columns:1fr;grid-template-rows:auto minmax(200px,1fr);height:94vh}.mr-side{border-right:0;border-bottom:1px solid var(--brd);max-height:56vh}}`;

function build() {
  if ($('mr-overlay')) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const o = document.createElement('div'); o.id = 'mr-overlay'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
  document.body.appendChild(o);
  let timer;
  o.addEventListener('input', e => { const k = e.target.dataset.mr; if (k) form[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; clearTimeout(timer); timer = setTimeout(preview, 350); });
  o.addEventListener('click', e => { if (e.target === o) return close(); const a = e.target.closest('[data-do]')?.dataset.do; if (a) act(a); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && o.classList.contains('open')) close(); });
}
function close() { $('mr-overlay').classList.remove('open'); $('mr-frame').srcdoc = ''; cur = null; }
function preview() { if (cur) $('mr-frame').srcdoc = toHtml(compose(cur)); }

export function modelReport(kind) {
  build();
  const o = $('mr-overlay');
  o.setAttribute('aria-label', L('Relatório', 'Report'));
  o.innerHTML = `<div class="mr-box"><div class="mr-side"><h2>📑 ${L('Relatório', 'Report')}</h2>
    <label class="t">${L('Título', 'Title')}<input type="text" id="mr-title" maxlength="120" value="${esc(kind.name || $(MODELS[kind][1])?.value || '')}"></label>
    <label class="t">${L('Autor', 'Author')}<input type="text" data-mr="autor" maxlength="120" value="${esc(form.autor)}"></label>
    <label class="t">${L('Instituição', 'Institution')}<input type="text" data-mr="orgao" maxlength="120" value="${esc(form.orgao)}"></label>
    <label class="t">${L('Observações', 'Remarks')}<textarea data-mr="obs" maxlength="5000">${esc(form.obs)}</textarea></label>
    ${kind.secs ? '' : `<label class="mr-ck"><input type="checkbox" data-mr="diag"${form.diag ? ' checked' : ''}>${L('Incluir diagnósticos', 'Include diagnostics')}</label>`}
    <div class="mr-btns"><button class="btn-primary" data-do="pdf">${L('Salvar em PDF', 'Save as PDF')}</button><button class="btn-ghost" data-do="docx">Word (.docx)</button><button class="btn-ghost" data-do="html">HTML</button><button class="btn-ghost" data-do="close">${L('Fechar', 'Close')}</button></div>
    </div><iframe id="mr-frame" title="${L('Prévia', 'Preview')}"></iframe></div>`;
  if (!compose(kind)) { showToast(L('Gere a análise antes.', 'Run the analysis first.'), 'err'); return; }
  cur = kind; o.classList.add('open'); preview(); $('mr-title').focus();
}
function act(a) {
  if (a === 'close') { close(); return; }
  const doc = compose(cur), file = `relatorio_${doc.titulo.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 40)}`, fr = $('mr-frame');
  if (a === 'html') download(`${file}.html`, toHtml(doc), 'text/html;charset=utf-8');
  else if (a === 'docx') download(`${file}.docx`, buildDocx(toBlocks(doc)));
  else { fr.onload = () => { fr.onload = null; fr.contentWindow.focus(); fr.contentWindow.print(); }; fr.srcdoc = toHtml(doc); }
}
