// Análises salvas lado a lado: medidas e coeficientes, com aviso quando os números não se comparam.
import { coefsOf, modelOf } from './recalculo.js';
import { download } from './econometria.js';
import { esc, fmt, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
const ok = v => typeof v === 'number' && Number.isFinite(v);
// [rótulo, valor em cada análise, qual é melhor: 1 maior, -1 menor, 0 não se aplica]
const ROWS = () => [
  [L('Linhas (n)', 'Rows (n)'), ({ kind, res: r }) => r.n ?? r.T ?? r.Y?.length ?? (kind === 'quantilica' || kind === 'regularizada' ? r.xs?.length : null), 0, 0],
  ['R²', ({ kind, res: r }) => (['nova', 'multipla', 'polinomial'].includes(kind) ? r.r2 : null), 0],
  [L('R² ajustado', 'Adjusted R²'), ({ kind, res: r }) => (['nova', 'multipla', 'polinomial'].includes(kind) ? r.r2adj : null), 1],
  [L('Erro padrão do modelo', 'Model standard error'), ({ kind, res: r }) => (['nova', 'multipla', 'polinomial'].includes(kind) ? r.se : null), -1],
  [L('Erro fora da amostra', 'Out-of-sample error'), ({ kind, res: r }) => (kind === 'regularizada' ? r.cv?.[r.type === 'both' ? (r.cv.lasso < r.cv.ridge ? 'lasso' : 'ridge') : r.type] : null), -1],
  ['R² McFadden', ({ kind, res: r }) => (kind === 'logistica' ? r.mcFaddenR2 : null), 0],
  ['AUC', ({ kind, res: r }) => (kind === 'logistica' ? r.auc : null), 1],
  ['AIC', ({ kind, res: r }) => (kind === 'logistica' || (kind === 'serie' && r.model !== 'classic') ? r.aic : null), -1],
  ['BIC', ({ kind, res: r }) => (kind === 'logistica' || (kind === 'serie' && r.model !== 'classic') ? r.bic : null), -1],
  [L('Tendência por período', 'Trend per period'), ({ kind, res: r }) => (kind === 'serie' && r.model === 'classic' ? r.b1 : null), 0],
  [L('Próximo período', 'Next period'), ({ kind, res: r }) => (kind === 'serie' ? { arima: r.forecastY, classic: r.projValues }[r.model]?.[0] : null), 0],
];
const yOf = ({ kind, res: r }) => (kind === 'serie' ? (r.model === 'var' ? r.varNames.join(', ') : r.labelY) : r.labelY || r.ly);
const yData = ({ res: r }) => r.Y || r.ys || r.values || r.matrix?.flat() || [];
const stars = p => (p == null ? '' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : p < 0.1 ? '†' : '');
let last = null;

export function compareSaved(items) {
  last = items;
  const rows = ROWS().map(([t, get, dir, dec]) => ({ t, dir, dec, v: items.map(get) })).filter(r => r.v.some(ok));
  const ref = yData(items[0]), sameY = items.every(x => { const y = yData(x); return y.length === ref.length && y.every((v, i) => v === ref[i]); }), sameName = new Set(items.map(yOf)).size === 1;
  // AIC só se compara dentro da mesma família; ARIMA com diferenças distintas também não
  const fam = x => (x.kind === 'serie' ? `${x.res.model}|${x.res.d}|${x.res.D}|${x.res.log}` : x.kind), sameFam = new Set(items.map(fam)).size === 1;
  const best = r => (sameY && r.dir && r.v.filter(ok).length > 1 && (!/IC$/.test(r.t) || sameFam) ? (r.dir > 0 ? Math.max : Math.min)(...r.v.filter(ok)) : null);
  const coefs = items.map(coefsOf), names = [...new Set(coefs.flatMap(c => c.map(x => x.name)))], one = L('Intercepto', 'Intercept');
  names.sort((a, b) => a.startsWith(one) - b.startsWith(one));
  const logit = items.some(x => x.kind === 'logistica') && items.some(x => x.kind !== 'logistica'), warn = [
    !sameY && (sameName ? L('Os dados não são os mesmos. R², erro e AIC não apontam o melhor; compare os coeficientes.', 'The data are not the same. R², error and AIC do not point to the best; compare the coefficients.') : L('O Y ou os dados mudam entre as análises. As medidas não apontam a melhor.', 'Y or the data differ between analyses. The measures do not point to the best.')),
    sameY && !sameFam && rows.some(r => /IC$/.test(r.t)) && L('AIC e BIC só se comparam entre modelos do mesmo tipo.', 'AIC and BIC are only comparable between models of the same type.'),
    logit && L('Na logística, o coeficiente muda o logaritmo da chance. Não se compara com os demais.', 'In logistic regression, the coefficient changes the log-odds. It is not comparable with the others.')].filter(Boolean);
  const cell = c => (c ? `${fmt(c.b)}${stars(c.p)}${c.se != null ? `<br><small>(${fmt(c.se)})</small>` : ''}` : '—');
  const row = (t, v) => `<tr><td>${t}</td>${v.map(x => `<td>${x}</td>`).join('')}</tr>`, sep = t => `<tr class="sep"><td colspan="${items.length + 1}">${t}</td></tr>`;
  const box = $('hist-cmp');
  box.innerHTML = `<div class="hist-proj"><b>🏁 ${L('Análises lado a lado', 'Analyses side by side')}</b>
    <div class="tbl-wrap" style="margin-top:10px"><table class="data-table"><thead><tr><th></th>${items.map(x => `<th>${esc(x.a.nome)}</th>`).join('')}</tr></thead><tbody>
    ${row(L('Modelo', 'Model'), items.map(x => esc(modelOf(x))))}${row('Y', items.map(x => esc(yOf(x))))}
    ${rows.map(r => { const b = best(r); return row(r.t, r.v.map(v => (ok(v) ? `${v === b ? '<b>' : ''}${fmt(v, r.dec ?? 4)}${v === b ? ' ✓</b>' : ''}` : '—'))); }).join('')}
    ${names.length ? sep(L('Coeficientes', 'Coefficients')) + names.map(n => row(esc(n), coefs.map(c => cell(c.find(x => x.name === n))))).join('') : ''}</tbody></table></div>
    ${names.length ? `<div class="pred-hint">${L('Entre parênteses, o erro-padrão. *** p < 0,001; ** p < 0,01; * p < 0,05; † p < 0,1.', 'Standard error in parentheses. *** p < 0.001; ** p < 0.01; * p < 0.05; † p < 0.1.')}${rows.some(r => best(r) !== null) ? ` ✓ ${L('marca o melhor de cada linha, nos mesmos dados.', 'marks the best in each row, on the same data.')}` : ''}</div>` : ''}
    ${warn.map(w => `<div class="pred-note pred-out">⚠️ ${w}</div>`).join('')}
    <div class="base-row" style="margin-top:10px"><button type="button" class="btn-ghost" data-c="csv">CSV</button><button type="button" class="btn-ghost" data-c="close">${L('Fechar', 'Close')}</button></div></div>`;
  box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  box.onclick = e => { const k = e.target.dataset.c; if (k === 'close') { box.innerHTML = ''; last = null; } else if (k === 'csv') csv(rows, names, coefs); };
}
function csv(rows, names, coefs) {
  const q = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; }, n = v => (ok(v) ? String(v).replace('.', document.documentElement.lang.startsWith('pt') ? ',' : '.') : '');
  const out = [['', ...last.map(x => x.a.nome)].map(q), [L('Modelo', 'Model'), ...last.map(modelOf)].map(q), ['Y', ...last.map(yOf)].map(q), ...rows.map(r => [q(r.t), ...r.v.map(n)]),
    ...names.flatMap(name => { const c = coefs.map(l => l.find(x => x.name === name)); return [[q(name), ...c.map(x => n(x?.b))], ...(c.some(x => x?.se != null) ? [[q(`${name} (${L('erro-padrão', 'standard error')})`), ...c.map(x => n(x?.se))], [q(`${name} (p)`), ...c.map(x => n(x?.p))]] : [])]; })];
  download('comparacao_analises.csv', '\ufeff' + out.map(l => l.join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}
