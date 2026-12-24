// Relatório com prévia + registro de execuções. Tudo local (localStorage + download); nada é enviado a terceiros.
// O texto segue a aba de origem: geral no Construtor, parecer no Antitruste.

import { plainBlock } from './conclusaoEco.js';
import { saveAnalysisRequest } from '../services/analysisService.js';
import { buildDocx, buildLatex, toBlocks } from './parecer.js';
import { CAUSAL_SOURCES } from './causal.js';
import { POST_SOURCES } from './leitura.js';
import { ptText, enHtml, enDeep } from '../core/en.js';
import { apiRequest, askLogin, work } from '../services/supabaseService.js';

const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOG_KEY = 'slope_eco_log_v1';
export const APP_VERSION = 'Slope econometria 1.0';

/* ── log de auditoria ── */
export function loadLog() { try { return JSON.parse(work.get(LOG_KEY) || '[]'); } catch (_) { return []; } }
function saveLog(l) { try { work.set(LOG_KEY, JSON.stringify(l.slice(-200))); } catch (_) { /* opcional */ } }
export async function sha256(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) { return 'indisponível'; }
}
function trimParams(p) {
  try { return JSON.parse(JSON.stringify(p || {}, (k, v) => (Array.isArray(v) && v.length > 30 ? `[${v.length} itens]` : v))); } catch (_) { return {}; }
}
export async function logRun(path, body, ok, err) {
  if (path === '/transform') return; // contagem do filtro e variáveis criadas não são análises
  try {
    const cols = (body && body.dados && body.dados.columns) || {};
    const names = Object.keys(cols);
    const rows = names.length ? (cols[names[0]] || []).length : 0;
    const hash = await sha256(JSON.stringify(cols));
    const l = loadLog();
    l.push({ t: new Date().toISOString(), path, params: trimParams(body && body.params), rows, cols: names, hash, ok: !!ok, err: err ? String(err).slice(0, 200) : undefined, v: APP_VERSION });
    saveLog(l);
  } catch (_) { /* log nunca interrompe análise */ }
}
export async function datasetHash(S) {
  const o = {}; for (const c of S.cols) o[c] = S.data[c];
  return sha256(JSON.stringify(o));
}

/* ── captura de resultados da tela ── */
// m: aparece no Construtor (as demais, só no Antitruste) · k: assunto, para escolher notas, ressalvas e referências
const SOURCES = [
  { sel: '#eco-regout', title: 'Modelo estimado', m: 1, k: 'reg' },
  ...POST_SOURCES.map(([sel, title]) => ({ sel, title, m: 1, k: 'post' })),
  { sel: '#eco-cmp-body', title: 'Comparação de modelos', m: 1, k: 'reg', cmp: 1 },
  { sel: '#eco-didout', title: 'Diferenças em diferenças e estudo de evento', m: 1, k: 'did' },
  { sel: '#md-did-out', title: 'Diferenças em diferenças com adoção escalonada', m: 1, k: 'cs' },
  ...CAUSAL_SOURCES.map(([sel, title, k]) => ({ sel, title, m: 1, k })),
  { sel: '#md-sc-out', title: 'Controle sintético', m: 1, k: 'sc' },
  { sel: '#aw-out', title: 'Análise rápida', k: 'hhi' },
  { sel: '#at-hhi-out', title: 'Concentração (HHI)', k: 'hhi' },
  { sel: '#at-guppi-out', title: 'Pressão de preços (GUPPI, UPP e CMCR)', k: 'upp' },
  { sel: '#at-cl-out', title: 'Perda crítica', k: 'hhi' },
  { sel: '#at-mk-out', title: 'Concentração por mercado', k: 'hhi' },
  { sel: '#dm-out', title: 'Demanda, BLP e simulação de fusão', k: 'dem' },
  { sel: '#mk-out', title: 'Mercado relevante — testes', k: 'mkt' },
  { sel: '#eh-out', title: 'Mercado relevante — Elzinga-Hogarty', k: 'mkt' },
  { sel: '#geo-out', title: 'Mercado geográfico por distância', k: 'mkt' },
  { sel: '#en-out1', title: 'Entrada: provável, tempestiva e suficiente', k: 'ent' },
  { sel: '#en-out2', title: 'Reposicionamento e oferta rival elástica', k: 'ent' },
  { sel: '#en-out3', title: 'Poder de compra (monopsônio)', k: 'ent' },
  { sel: '#ca-out', title: 'Triagem de cartel', k: 'car' },
];
// Gráfico do tema escuro tem texto claro: inverte a luz e mantém as cores, para ler em papel branco
export function chartImage(cv) {
  const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
  const g = out.getContext('2d'), dark = !document.documentElement.classList.contains('light');
  if (dark && 'filter' in g) { g.filter = 'invert(1) hue-rotate(180deg)'; g.drawImage(cv, 0, 0); g.filter = 'none'; } else { if (dark) { g.fillStyle = '#12121c'; g.fillRect(0, 0, out.width, out.height); } g.drawImage(cv, 0, 0); }
  g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
function capture(sel) {
  const el = document.querySelector(sel); if (!el) return null;
  const txt = ptText(el).replace(/\s+/g, ' ').trim();
  if (!txt && !el.querySelector('canvas')) return null;
  if ((/^(Estimando|Analisando|Calculando|Simulando|Carregue|Nenhum)/.test(txt) || /Nenhum modelo salvo/.test(txt)) && txt.length < 200) return null;
  const clone = el.cloneNode(true);
  const o = [...el.querySelectorAll('canvas')], c = [...clone.querySelectorAll('canvas')];
  o.forEach((cv, i) => { try { if (!cv.width || !cv.height) throw 0; const img = document.createElement('img'); img.src = chartImage(cv); img.style.maxWidth = '100%'; const w = parseFloat(cv.style.width); if (w) { img.dataset.w = w; img.style.width = `${w}px`; } c[i].replaceWith(img); } catch (_) { c[i].remove(); } });
  clone.querySelectorAll('.eco-help,.eco-helpbox').forEach((n) => n.remove());
  clone.querySelectorAll('.eco-row').forEach((n) => { if (n.querySelector('button') && !n.querySelector('table,.eco-kpis,.eco-warn')) n.remove(); });
  clone.querySelectorAll('details').forEach((n) => { const o = n.querySelector('#eco-robout'); if (o && !o.innerHTML.trim()) n.remove(); else n.open = true; }); // em papel não há o que abrir; teste não rodado não aparece
  clone.querySelectorAll('[data-tela]').forEach((n) => n.remove()); // só faz sentido na tela
  clone.querySelectorAll('.pe-item .eco-err').forEach((n) => n.parentElement.remove()); if (!clone.textContent.trim() && !clone.querySelector('img')) return null;
  clone.querySelectorAll('.eco-modelrow,label').forEach((n) => n.remove());
  clone.querySelectorAll('details').forEach((n) => { if (n.querySelector('pre') && !n.querySelector('table')) n.remove(); });
  clone.querySelectorAll('button,select,input,label.f,.eco-row,[data-dm],[data-md],[data-mk]').forEach((n) => { if (n.tagName === 'SELECT' || n.tagName === 'INPUT' || n.tagName === 'BUTTON') n.remove(); });
  return plainBlock(el) + clone.innerHTML;
}
const available = (mode, compare) => SOURCES.filter((x) => mode === 'a' || x.m).map((x) => ({ ...x, html: x.cmp ? compare() : capture(x.sel) })).filter((x) => x.html).map((x) => ({ ...x, k: x.k !== 'reg' ? x.k : /IV \/ 2SLS/.test(x.html) ? 'iv' : /data-fam="qreg"/.test(x.html) ? 'qr' : /data-fam="tobit"/.test(x.html) ? 'tob' : /data-fam="re"/.test(x.html) ? 're' : /data-fam="gmm"/.test(x.html) ? 'gmm' : /data-fam=/.test(x.html) ? 'glm' : 'reg' }));

const CSS = `:root{--txt:#111;--txt2:#444;--txt3:#666;--brd:#ccc;--brd2:#bbb;--bg2:#fff;--bg3:#f3f3f5;--x:#4a52d8;--y:#00806a;--acc:#c0304f;--acc2:#8a5a00}
body{font:13px/1.5 "Segoe UI",Arial,sans-serif;color:#111;max-width:900px;margin:24px auto;padding:0 18px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px;border-bottom:2px solid #222;padding-bottom:3px}h3,h4{font-size:13px;margin:14px 0 4px}h2,h3,h4{break-after:avoid}img{break-inside:avoid}
table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-size:12px}th,td{border:1px solid #bbb;padding:3px 7px;text-align:right}th:first-child,td:first-child{text-align:left}
th{background:#eee}.meta td{border:none;text-align:left;padding:1px 8px 1px 0;vertical-align:top}.meta td:first-child{font-weight:600;white-space:nowrap;width:1%}.note,.eco-note{color:#444;font-size:11.5px;margin:4px 0}
.eco-kpis{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}.eco-kpi{border:1px solid #bbb;padding:4px 9px}.eco-kpi b{display:block;font-size:10.5px;color:#444;font-weight:600}
.eco-warn,.eco-err{border-left:3px solid #c80;background:#fff6e5;padding:4px 8px;margin:6px 0}.mono{font-family:Consolas,monospace}small{color:#555}.card-title-icon{display:none}.card-title{font-weight:600;margin:4px 0}
.log td,.log th{font-size:10.5px;text-align:left}.draft{color:#666;font-style:italic;margin:0 0 10px}.empty{color:#666;border:1px dashed #bbb;padding:14px;text-align:center;margin-top:20px}
details>summary{list-style:none;font-weight:600;font-size:12px;margin-top:8px}.foot{margin-top:30px;font-size:11px;color:#555;border-top:1px solid #bbb;padding-top:6px}
@media print{body{margin:0;max-width:none}h2{break-after:avoid}tr,img{break-inside:avoid}}`;

/* ── textos de cada aba ── */
const MODES = {
  m: {
    title: 'Relatório econométrico', file: 'relatorio', who: 'Autor',
    top: [['caso', 'Projeto', 'Ex.: TCC, artigo, trabalho'], ['autor', 'Autor', ''], ['orgao', 'Instituição', '']],
    texts: [['resumo', 'Resumo', ''], ['objeto', 'Pergunta', 'O que você quer explicar, medir ou prever?'], ['mercado', 'Dados e contexto', 'Fonte, período e o que é cada linha da base'], ['conclusao', 'Conclusão', '']],
  },
  a: {
    title: 'Parecer técnico econômico', file: 'parecer', draft: true,
    top: [['caso', 'Processo / caso', 'Ato de Concentração nº …'], ['partes', 'Partes', 'Requerentes / representadas'], ['autor', 'Elaborado por', ''], ['orgao', 'Órgão / escritório', '']],
    texts: [['resumo', 'Sumário executivo', ''], ['objeto', 'Objeto da operação', 'Descreva a operação, as partes e os produtos/serviços sobrepostos.'], ['mercado', 'Mercado relevante', 'Produto e geografia'], ['conclusao', 'Conclusão', '']],
    rec: ['Aprovação sem restrições', 'Aprovação com restrições (remédios)', 'Reprovação', 'Aprofundar a instrução (não conclusivo)'],
  },
};
// Cada item vale para os assuntos em k (ausente: sempre) e para a aba em m (ausente: as duas)
const pick = (list, mode, ks, html = '') => list.filter((x) => (!x.m || x.m === mode) && (!x.h || x.h.test(html)) && (!x.k || x.k.some((k) => ks.has(k)))).map((x) => x.t);
const NOTES = [
  { k: ['reg', 'iv', 'did'], t: 'Erros-padrão: homocedásticos, robustos (HC1) ou agrupados, conforme indicado em cada resultado; efeitos fixos absorvidos com correção de graus de liberdade ao estilo reghdfe/fixest.' },
  { k: ['glm', 'tob'], t: 'Máxima verossimilhança: erros-padrão pela Hessiana observada, robustos ou por cluster, conforme indicado; testes z. Efeitos fixos, quando há, foram absorvidos.' },
  { k: ['qr'], t: 'Regressão quantílica: erros clássicos supõem densidade igual para todos; os robustos usam o núcleo de Powell. Janela de Hall-Sheather.' },
  { k: ['post'], t: 'Efeitos e previsões são médias sobre a amostra, com erro-padrão pelo método delta. Eles usam o mesmo tipo de erro-padrão do modelo.' },
  { k: ['re'], t: 'Efeitos aleatórios: MQG factível de Swamy-Arora, com média harmônica de T em painel desbalanceado. Hausman compara com efeitos fixos; Mundlak testa a mesma hipótese com cluster pela unidade.' },
  { k: ['reg', 'iv'], t: 'Newey-West e Driscoll-Kraay, quando indicados, usam o núcleo de Bartlett. O número entre parênteses é o de defasagens.', h: /Newey-West|Driscoll-Kraay/ },
  { k: ['gmm'], t: 'GMM dinâmico: instrumentos são valores passados de Y e das variáveis endógenas. Matriz inicial igual à do xtabond2; em dois passos, erros-padrão com a correção de Windmeijer.' },
  { k: ['rd'], t: 'Regressão descontínua: polinômio local, janela que minimiza o erro quadrático médio, intervalo e p-valor robustos à correção de viés, variância por vizinhos mais próximos ou por cluster.' },
  { k: ['pm'], t: 'Pareamento com reposição e empates incluídos, erros-padrão de Abadie e Imbens. Ponderação e duplamente robusto: erros-padrão que incluem a estimação do escore.' },
  { k: ['iv'], t: 'IV/2SLS: F do 1º estágio, Durbin-Wu-Hausman e Sargan/Hansen J reportados quando aplicável.' },
  { k: ['did'], t: 'DiD e estudo de evento: efeitos fixos de unidade e de tempo; efeitos medidos em relação ao período de referência.' },
  { k: ['cs'], t: 'Adoção escalonada: cada grupo é comparado só com unidades ainda não tratadas ou nunca tratadas.' },
  { k: ['sc'], t: 'Controle sintético: inferência por placebos, aplicando o mesmo método às unidades não tratadas.' },
  { k: ['dem'], t: 'Demanda: logit/nested logit (Berry, 1994) e BLP com coeficientes aleatórios (GMM, sorteios de Halton); simulações de fusão assumem concorrência de Bertrand-Nash com produtos diferenciados.' },
  { k: ['hhi', 'upp'], t: 'Classificações de concentração seguem o Guia H (CADE) e as Diretrizes de Fusões dos EUA (2023), conforme rotuladas.' },
];
const LIMITS = [
  { t: 'Os cálculos foram conferidos com pacotes de referência. Isso não valida o modelo para os seus dados.', m: 'm' },
  { t: 'Os cálculos reproduzem pacotes de referência (statsmodels, linearmodels, pyblp, csdid, scipy); validação numérica não é validação do modelo para o mercado em exame.', m: 'a' },
  { t: 'Os resultados dependem da especificação, da amostra e da qualidade dos dados.', m: 'm' },
  { t: 'Associação não é causa. A leitura causal depende das hipóteses de cada método.', m: 'm' },
  { k: ['glm'], t: 'Em logit, probit e modelos de contagem, o coeficiente não é o efeito direto sobre Y. O efeito depende do ponto em que é medido.' },
  { k: ['tob'], t: 'O Tobit supõe erros normais com variância constante. Se isso falhar, os coeficientes ficam enviesados.' },
  { k: ['re'], t: 'Efeitos aleatórios supõem que as características próprias de cada unidade não têm relação com X. Se tiverem, os coeficientes ficam enviesados.' },
  { k: ['gmm'], t: 'O GMM dinâmico depende de erros sem correlação de ordem 2 e de instrumentos válidos. O GMM em sistema também supõe que as unidades partem perto do seu nível de longo prazo.' },
  { k: ['rd'], t: 'O efeito vale para quem está perto do corte. Supõe que ninguém controla com precisão de que lado fica e que nada mais muda no corte.' },
  { k: ['pm'], t: 'O pareamento supõe que todas as diferenças relevantes entre os grupos estão nas características usadas. Isso não é testável.' },
  { k: ['iv'], t: 'Instrumentos precisam afetar a variável endógena e não podem afetar o resultado por outro caminho. A segunda condição não é testável por completo.' },
  { k: ['did', 'cs'], t: 'DiD supõe que, sem a mudança, os grupos teriam seguido a mesma tendência. O teste de pré-tendência ajuda, mas não prova.' },
  { k: ['sc'], t: 'O controle sintético só é confiável com bom ajuste antes do tratamento.' },
  { m: 'a', k: ['dem', 'hhi', 'upp', 'mkt'], t: 'Resultados dependem do mercado relevante e do tamanho de mercado assumidos, das margens, da diversão e dos instrumentos empregados.' },
  { m: 'a', k: ['hhi', 'upp'], t: 'A triagem estrutural (HHI, ΔHHI) e os indicadores de pressão de preço (GUPPI, UPP) não substituem a análise de rivalidade, entrada, poder de compra e eficiências.' },
  { m: 'a', k: ['car', 'dem'], t: 'Triagem de cartel e efeitos coordenados indicam padrões e incentivos; não provam conluio.' },
  { m: 'a', k: ['hhi', 'upp'], t: 'Limiares do Guia H e das diretrizes dos EUA estão fixos no programa; confira a versão vigente.' },
  { t: 'Antes de uso formal, confira os dados de origem.' },
];
const REFS = [
  { k: ['reg', 'iv', 'glm', 'tob', 're'], t: 'Wooldridge, J. M. Econometric Analysis of Cross Section and Panel Data. 2nd ed. MIT Press, 2010.' },
  { k: ['re'], t: 'Hausman, J. A. Specification Tests in Econometrics. Econometrica, 46(6), 1978.' },
  { k: ['re'], t: 'Mundlak, Y. On the Pooling of Time Series and Cross Section Data. Econometrica, 46(1), 1978.' },
  { k: ['reg', 'iv'], t: 'Newey, W. K.; West, K. D. A Simple, Positive Semi-definite, Heteroskedasticity and Autocorrelation Consistent Covariance Matrix. Econometrica, 55(3), 1987.', h: /Newey-West/ },
  { k: ['reg', 'iv'], t: 'Driscoll, J. C.; Kraay, A. C. Consistent Covariance Matrix Estimation with Spatially Dependent Panel Data. Review of Economics and Statistics, 80(4), 1998.', h: /Driscoll-Kraay/ },
  { k: ['gmm'], t: 'Arellano, M.; Bond, S. Some Tests of Specification for Panel Data. Review of Economic Studies, 58(2), 1991.' },
  { k: ['gmm'], t: 'Blundell, R.; Bond, S. Initial Conditions and Moment Restrictions in Dynamic Panel Data Models. Journal of Econometrics, 87(1), 1998.' },
  { k: ['gmm'], t: 'Windmeijer, F. A Finite Sample Correction for the Variance of Linear Efficient Two-Step GMM Estimators. Journal of Econometrics, 126(1), 2005.' },
  { k: ['rd'], t: 'Calonico, S.; Cattaneo, M. D.; Titiunik, R. Robust Nonparametric Confidence Intervals for Regression-Discontinuity Designs. Econometrica, 82(6), 2014.' },
  { k: ['rd'], t: 'Cattaneo, M. D.; Jansson, M.; Ma, X. Simple Local Polynomial Density Estimators. Journal of the American Statistical Association, 115(531), 2020.' },
  { k: ['pm'], t: 'Abadie, A.; Imbens, G. W. Large Sample Properties of Matching Estimators for Average Treatment Effects. Econometrica, 74(1), 2006.' },
  { k: ['pm'], t: 'Rosenbaum, P. R.; Rubin, D. B. The Central Role of the Propensity Score in Observational Studies for Causal Effects. Biometrika, 70(1), 1983.' },
  { k: ['qr'], t: 'Koenker, R.; Bassett, G. Regression Quantiles. Econometrica, 46(1), 1978.' },
  { k: ['iv'], t: 'Anderson, T. W.; Rubin, H. Estimation of the Parameters of a Single Equation in a Complete System of Stochastic Equations. Annals of Mathematical Statistics, 20(1), 1949.' },
  { k: ['cs'], t: 'Callaway, B.; Sant\'Anna, P. Difference-in-Differences with Multiple Time Periods. Journal of Econometrics, 225(2), 2021.' },
  { k: ['did', 'cs'], t: 'Sun, L.; Abraham, S. Estimating Dynamic Treatment Effects in Event Studies with Heterogeneous Treatment Effects. Journal of Econometrics, 225(2), 2021.' },
  { k: ['sc'], t: 'Abadie, A.; Diamond, A.; Hainmueller, J. Synthetic Control Methods for Comparative Case Studies. Journal of the American Statistical Association, 105(490), 2010.' },
  { m: 'a', t: 'CADE. Guia de Análise de Atos de Concentração Horizontal (Guia H). Brasília: CADE, 2016.' },
  { m: 'a', t: 'U.S. Department of Justice; Federal Trade Commission. Merger Guidelines. 2023.' },
  { m: 'a', t: 'Lei nº 12.529, de 30 de novembro de 2011 (Lei de Defesa da Concorrência).' },
  { k: ['dem'], t: 'Berry, S. Estimating Discrete-Choice Models of Product Differentiation. RAND Journal of Economics, 25(2), 1994.' },
  { k: ['dem'], t: 'Berry, S.; Levinsohn, J.; Pakes, A. Automobile Prices in Market Equilibrium. Econometrica, 63(4), 1995.' },
  { k: ['upp'], t: 'Farrell, J.; Shapiro, C. Antitrust Evaluation of Horizontal Mergers: An Economic Alternative to Market Definition. B.E. Journal of Theoretical Economics, 10(1), 2010.' },
];
const RUN = { '/estimate': 'Regressão', '/iv': 'Regressão com IV', '/glm': 'Modelo não linear ou quantílica', '/did': 'DiD', '/did-cs': 'DiD (Callaway-Sant\'Anna)', '/did-sa': 'DiD (Sun-Abraham)', '/synth': 'Controle sintético', '/wild': 'Bootstrap wild', '/post': 'Testes e leitura', '/rd': 'Regressão descontínua', '/match': 'Pareamento', '/demand': 'Demanda', '/blp': 'BLP', '/market': 'Mercado relevante', '/screens': 'Triagem de cartel', '/import-url': 'Importação' };
const runName = (p) => RUN[p] || p;
const TEXTS = ['resumo', 'objeto', 'mercado', 'conclusao'];
const lang = () => document.documentElement.lang || 'pt-BR';

/* ── documento: a mesma lista de seções alimenta a prévia, o PDF, o Word e o LaTeX ── */
function compose(mode, F, items, S, hash, log) {
  const M = MODES[mode], ks = new Set(items.map((x) => x.k)), all = items.filter((x) => x.k !== 'post').map((x) => x.html).join(''), secs = [], num = (x) => x.toLocaleString(lang());
  const id = [...M.top.filter(([k]) => F[k].trim()).map(([k, l]) => [l, F[k].trim()]), ['Data', new Date().toLocaleDateString(lang(), { day: '2-digit', month: 'long', year: 'numeric' })]];
  if (S.n) id.push(['Dados', `${num(S.n)} linhas × ${S.cols.length} colunas`]);
  secs.push({ title: 'Identificação', kv: id });
  const text = (i) => { const [k, l] = M.texts[i]; if (F[k].trim()) secs.push({ title: l, text: F[k].trim() }); };
  text(0); text(1); text(2);
  items.forEach((x) => secs.push({ title: x.title, html: x.html }));
  if (F.conclusao.trim() || (M.rec && F.rec)) secs.push({ title: 'Conclusão', text: [M.rec && F.rec ? `Recomendação: ${F.rec}.` : '', F.conclusao.trim()].filter(Boolean).join('\n') });
  if (F.metodo) { const l = pick(NOTES, mode, ks, all); if (l.length) secs.push({ title: 'Notas metodológicas', list: l }); }
  if (F.limites) secs.push({ title: 'Limitações', list: pick(LIMITS, mode, ks) });
  if (F.refs) { const l = pick(REFS, mode, ks, all); if (l.length) secs.push({ title: 'Referências', list: l }); }
  if (F.log) {
    secs.push({ title: 'Reprodutibilidade', kv: [['Software', APP_VERSION], ['SHA-256 dos dados', S.n ? hash : '—']],
      table: log.length ? [['Data/hora', 'Análise', 'Linhas', 'SHA-256 (8)', 'Status'], ...log.slice(-30).reverse().map((e) => [new Date(e.t).toLocaleString(lang()), runName(e.path), String(e.rows), String(e.hash).slice(0, 8), e.ok ? 'ok' : 'erro'])] : null });
  }
  return { titulo: F.titulo.trim() || M.title, minuta: !!M.draft, secs };
}
const DRAFT = 'MINUTA — sujeita à revisão técnica e jurídica antes de qualquer uso formal.';
export function toHtml(doc, empty) {
  const row = (r, tag = 'td') => `<tr>${r.map((x) => `<${tag}>${esc(x)}</${tag}>`).join('')}</tr>`;
  let n = 0;
  const body = doc.secs.map((x, i) => (i ? `<h2>${++n}. <span>${esc(x.title)}</span></h2>` : '')
    + (x.kv ? `<table class="meta"${i ? '' : ' style="margin-bottom:14px"'}>${x.kv.map((r) => row(r)).join('')}</table>` : '')
    + (x.text ? x.text.split('\n').filter((t) => t.trim()).map((t) => `<p>${esc(t)}</p>`).join('') : '')
    + (x.list ? `<ul>${x.list.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '')
    + (x.table ? `<table class="log"><thead>${row(x.table[0], 'th')}</thead><tbody>${x.table.slice(1).map((r) => row(r)).join('')}</tbody></table>` : '') + (x.html || '')).join('');
  return enHtml(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(doc.titulo)}</title><style>${CSS}</style></head><body><h1>${esc(doc.titulo)}</h1>${doc.minuta ? `<p class="draft">${DRAFT}</p>` : ''}${body}${empty ? '<div class="empty">Nenhum resultado ainda. Rode uma análise e volte aqui.</div>' : ''}<div class="foot"><span>Gerado por</span> ${esc(APP_VERSION)}. <span>Confira os números com os dados de origem.</span></div></body></html>`);
}

/* ── tela ── */
const blank = (m) => ({ titulo: MODES[m].title, caso: '', partes: '', autor: '', orgao: '', resumo: '', objeto: '', mercado: '', conclusao: '', rec: '', metodo: true, limites: true, refs: true, log: m === 'a', others: false, savedId: '' });
// Rascunho dos textos: guardado neste navegador a cada mudança; na conta, só ao clicar em Salvar
const DRAFT_KEY = 'slope_eco_report_v1';
const fill = (m, o) => { const f = blank(m); Object.keys(f).forEach((k) => { if (o && typeof o[k] === typeof f[k]) f[k] = typeof f[k] === 'string' ? o[k].slice(0, 20000) : o[k]; }); return f; };
let stored = {}; try { stored = JSON.parse(work.get(DRAFT_KEY) || '{}') || {}; } catch (_) { /* rascunho ilegível */ }
const forms = { m: fill('m', stored.m), a: fill('a', stored.a) }, off = new Set(); // off: seções desmarcadas
document.addEventListener('slope:demo-conta', () => { // campos vazios recebem o rascunho da conta; o que foi escrito no demo fica
  let mine = {}; try { mine = JSON.parse(work.get(DRAFT_KEY) || '{}') || {}; } catch (_) { /* rascunho ilegível */ }
  for (const k of ['m', 'a']) { const b = blank(k), c = fill(k, mine[k]); for (const f of Object.keys(b)) if (forms[k][f] === b[f]) forms[k][f] = c[f]; }
  keepDraft();
});
const kept = { m: [], a: [] }; // resultados de um relatório reaberto do histórico
const keepDraft = () => { try { work.set(DRAFT_KEY, JSON.stringify(forms)); } catch (_) { /* sem espaço: segue só na tela */ } };

// Relatório salvo é HTML: sai tudo que possa executar
function clean(html) {
  const d = new DOMParser().parseFromString(String(html || ''), 'text/html');
  d.querySelectorAll('script,iframe,object,embed,link,meta,base,form').forEach((n) => n.remove());
  d.querySelectorAll('*').forEach((n) => [...n.attributes].forEach((x) => { if (/^on/i.test(x.name) || (/^(src|href|xlink:href)$/i.test(x.name) && !/^(data:image\/|https?:|#)/i.test(x.value))) n.removeAttribute(x.name); }));
  return d.body.innerHTML;
}
export function loadReport(a) {
  const d = a.dados || {}, m = d.mode === 'a' ? 'a' : 'm';
  forms[m] = { ...fill(m, d.form), savedId: a.id || '' };
  kept[m] = (Array.isArray(d.items) ? d.items : []).map((x) => { const src = SOURCES.find((q) => q.sel === x.sel); return src && { ...src, k: ['iv', 'qr', 'tob', 'glm', 're', 'gmm'].includes(x.k) ? x.k : src.k, html: clean(x.html), kept: true }; }).filter(Boolean);
  off.clear(); keepDraft();
  window.segGo(m === 'a' ? 'antitruste' : 'econometria');
  window.slopeEco.showSub('rel');
}
export const reportSummary = (d) => [['Tipo', d.mode === 'a' ? 'Parecer' : 'Relatório'], ['Resultados', (d.items || []).map((x) => (SOURCES.find((q) => q.sel === x.sel) || {}).title).filter(Boolean).join('; ') || '—'], ...(d.form && d.form.resumo ? [['Resumo', String(d.form.resumo).slice(0, 300)]] : [])];
const RCSS = `.rl{display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);gap:16px;align-items:start}.rl .card{margin:0}.rl-form{display:flex;flex-direction:column;gap:10px}
.rl-form textarea{min-height:56px;font-family:inherit;font-size:13px}.rl-ck{display:flex;gap:7px;align-items:center;font-size:12.5px;margin:4px 0;color:var(--txt)}
#rl-frame{width:100%;height:78vh;min-height:520px;border:1px solid var(--brd2);border-radius:8px;background:#fff}.rl-side{position:sticky;top:64px}@media(max-width:900px){.rl{grid-template-columns:minmax(0,1fr)}.rl-side{position:static}}`;

export function mountRelatorio(root, ctx) {
  if (!root) return;
  if (root._draw) { root._draw(); return; }
  let av = [], timer = null, turn = 0;
  const mode = () => ctx.mode(), F = () => forms[mode()];
  const items = () => av.filter((x) => !off.has(x.sel));
  const make = async () => { const S = ctx.getS(); return compose(mode(), F(), items(), S, F().log && S.n ? await datasetHash(S) : '', loadLog()); };
  const preview = async () => {
    const t = ++turn, doc = await make(), f = $('#rl-frame', root); if (!f || t !== turn) return;
    const y = f.contentWindow ? f.contentWindow.scrollY : 0; // a prévia não volta ao topo enquanto se escreve
    f.onload = () => { f.onload = null; f.contentWindow.scrollTo(0, y); };
    f.srcdoc = toHtml(doc, !items().length);
  };
  const draw = () => {
    const m = mode(), M = MODES[m], f = F(), log = loadLog();
    const live = available(m, () => ctx.compare(f.others)), has = new Set(live.map((x) => x.sel)), nOther = ctx.otherModels();
    // sem base carregada, o relatório reaberto aparece como foi salvo
    const old = ctx.getS().cols.length ? kept[m].filter((x) => !has.has(x.sel)) : kept[m], hid = new Set(old.map((x) => x.sel));
    av = [...live.filter((x) => !hid.has(x.sel)), ...old].sort((x, y) => SOURCES.findIndex((q) => q.sel === x.sel) - SOURCES.findIndex((q) => q.sel === y.sel));
    const inp = ([k, l, ph]) => `<label class="f"><span>${l}</span><input type="text" data-rf="${k}" value="${esc(f[k])}" placeholder="${esc(ph)}"></label>`;
    const ck = (k, l) => `<label class="rl-ck"><input type="checkbox" data-rf="${k}"${f[k] ? ' checked' : ''}> <span>${l}</span></label>`;
    root.innerHTML = `<style>${RCSS}</style><div class="rl"><div class="card rl-form">
        <div class="card-title" style="margin:0"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">📄</div><span>${m === 'a' ? 'Parecer' : 'Relatório'}</span></div>
        ${inp(['titulo', 'Título', M.title])}
        <div><h4 class="eco-h" style="margin:0 0 4px">Resultados</h4>${av.map((x) => `<label class="rl-ck"><input type="checkbox" data-rs="${x.sel}"${off.has(x.sel) ? '' : ' checked'}> <span>${esc(x.title)}</span>${x.kept ? ' <span class="eco-note" style="margin:0">salvo</span>' : ''}</label>`).join('') || '<div class="eco-note" style="margin:0">Nenhum resultado ainda. Rode uma análise e volte aqui.</div>'}${nOther ? `<label class="rl-ck"><input type="checkbox" data-rf="others"${f.others ? ' checked' : ''}> <span>Incluir modelos de outra base (${nOther})</span></label>` : ''}</div>
        <details${M.top.some(([k]) => f[k]) ? ' open' : ''}><summary>Identificação</summary><div class="rl-form" style="margin-top:8px">${M.top.map(inp).join('')}</div></details>
        <details${M.texts.some(([k]) => f[k]) ? ' open' : ''}><summary>Seus textos</summary><div class="rl-form" style="margin-top:8px">${M.texts.map(([k, l, ph]) => `<label class="f"><span>${l}</span><textarea data-rf="${k}" placeholder="${esc(ph)}">${esc(f[k])}</textarea></label>`).join('')}
          ${M.rec ? `<label class="f"><span>Recomendação</span><select data-rf="rec"><option value="">— não indicar —</option>${M.rec.map((x) => `<option value="${esc(x)}"${f.rec === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}</div></details>
        <details><summary>O que incluir no fim</summary>${ck('metodo', 'Notas metodológicas')}${ck('limites', 'Limitações')}${ck('refs', 'Referências')}${ck('log', 'Registro de execuções')}</details>
        <div class="eco-row"><button class="btn-primary" data-rl="print">PDF</button><button class="btn-ghost" data-rl="docx">Word</button><button class="btn-ghost" data-rl="tex">LaTeX</button><button class="btn-ghost" data-rl="html">HTML</button></div>
        <div class="eco-row" style="border-top:1px solid var(--brd);padding-top:10px"><button class="btn-ghost" data-rl="save">${f.savedId ? 'Atualizar no histórico' : 'Salvar no histórico'}</button><button class="eb-link" data-rl="new">Novo</button></div>
        <div class="eco-note" style="margin:0">Os textos ficam guardados neste navegador. Para ter textos e resultados na sua conta, salve.</div>
      </div>
      <div class="card rl-side"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">👁️</div><span>Prévia</span></div><iframe id="rl-frame" title="Prévia do relatório" sandbox="allow-same-origin allow-modals"></iframe></div></div>
    <div class="card" style="margin-top:16px"><details><summary>Registro de execuções (${log.length})</summary>
      <div class="eco-note" style="margin:8px 0">Guarda a análise, os parâmetros e o SHA-256 dos dados de cada execução. Fica só neste navegador (últimas 200).</div>
      <div class="eco-row" style="margin-bottom:8px"><button class="btn-ghost" data-rl="logcsv">Exportar CSV</button><button class="btn-ghost" data-rl="logclear">Limpar registro</button></div>
      <div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Data/hora</th><th>Análise</th><th>Linhas</th><th>SHA-256 (8)</th><th>Status</th></tr></thead><tbody>${log.slice(-40).reverse().map((e) => `<tr><td>${esc(new Date(e.t).toLocaleString(lang()))}</td><td>${esc(runName(e.path))}</td><td>${e.rows}</td><td class="mono">${esc(String(e.hash).slice(0, 8))}</td><td>${e.ok ? 'ok' : esc(e.err || 'erro')}</td></tr>`).join('') || '<tr><td colspan="5">Sem execuções registradas.</td></tr>'}</tbody></table></div></details></div>`;
    preview();
  };
  root._draw = draw;
  // Salva na conta pelo servidor. Atualizar = gravar o novo e só então apagar o anterior
  const save = async (btn) => {
    const m = mode(), f = F(), its = items(); btn.disabled = true;
    try {
      if (!its.length && !TEXTS.some((k) => f[k].trim())) throw new Error('rode uma análise ou escreva um texto antes.');
      if (await askLogin(() => save(btn))) return;
      const { savedId, ...form } = f, pack = (g) => ({ v: 1, mode: m, form, items: its.map((x) => ({ sel: x.sel, k: x.k, html: g(x.html) })) });
      let dados = pack((h) => h), small = false;
      if (new Blob([JSON.stringify(dados)]).size > 900000) { small = true; dados = pack((h) => h.replace(/<img[^>]*>/g, '')); }
      if (new Blob([JSON.stringify(dados)]).size > 900000) throw new Error('relatório grande demais. Desmarque algum resultado.');
      const { id } = await saveAnalysisRequest({ nome: f.titulo.trim() || MODES[m].title, tipo: 'relatorio', dados });
      if (savedId) await apiRequest(`/analysis/${encodeURIComponent(savedId)}`, 'DELETE').catch(() => { /* já apagado no histórico */ });
      f.savedId = String(id || ''); keepDraft(); draw();
      ctx.toast(small ? 'Relatório salvo sem os gráficos, por causa do tamanho.' : 'Relatório salvo.');
      window.loadHistory?.(); window.updateProfileStats?.();
    } catch (e) { ctx.toast(`Erro ao salvar: ${e.message}`, 'err'); } finally { btn.disabled = false; }
  };
  {
    const edit = (e) => {
      const d = e.target.dataset;
      if (d.rs) { if (e.target.checked) off.delete(d.rs); else off.add(d.rs); } else if (d.rf) F()[d.rf] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; else return;
      keepDraft();
      if (d.rf === 'others') { draw(); return; }
      clearTimeout(timer); timer = setTimeout(preview, 300);
    };
    root.addEventListener('input', edit);
    const visible = () => root.offsetParent !== null;
    window.addEventListener('eco-mode', () => { if (visible()) root._draw(); });
    window.addEventListener('slope:lang', () => { if (visible()) root._draw(); });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rl]'); if (!b) return; const a = b.dataset.rl;
      if (a === 'logclear') { saveLog([]); draw(); ctx.toast('Registro limpo.'); return; }
      if (a === 'logcsv') {
        const l = loadLog(); const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        ctx.download('registro_execucoes.csv', '\ufeff' + 'data_hora;modulo;linhas;sha256;status;parametros\r\n' + l.map((e2) => [e2.t, e2.path, e2.rows, e2.hash, e2.ok ? 'ok' : 'erro', JSON.stringify(e2.params)].map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8'); return;
      }
      if (a === 'save') { save(b); return; }
      if (a === 'new') {
        if (TEXTS.some((k) => F()[k].trim()) && !window.confirm('Limpar os textos e começar outro relatório?')) return;
        forms[mode()] = blank(mode()); kept[mode()] = []; off.clear(); keepDraft(); draw(); return;
      }
      const f = F(), doc = await make(), has = items().length || TEXTS.some((k) => f[k].trim());
      if (!has) { ctx.toast('Rode uma análise ou escreva um texto antes.', 'err'); return; }
      const name = `${MODES[mode()].file}_${(f.caso || f.titulo).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 40)}`;
      if (a === 'html') ctx.download(`${name}.html`, toHtml(doc), 'text/html;charset=utf-8');
      else if (a === 'docx') ctx.download(`${name}.docx`, buildDocx(enDeep(toBlocks(doc))));
      else if (a === 'tex') { const { tex, zip } = buildLatex(enDeep(toBlocks(doc)), f); if (zip) { ctx.download(`${name}_latex.zip`, zip); ctx.toast('ZIP com o texto e os gráficos. No Overleaf: Novo projeto → Carregar projeto.'); } else ctx.download(`${name}.tex`, tex, 'application/x-tex;charset=utf-8'); }
      else if (a === 'print') { const fr = $('#rl-frame', root); turn++; fr.onload = () => { fr.onload = null; fr.contentWindow.focus(); fr.contentWindow.print(); }; fr.srcdoc = toHtml(doc); }
    });
  }
  draw();
}
