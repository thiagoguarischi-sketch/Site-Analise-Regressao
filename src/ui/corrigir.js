// "Corrigir isso": do aviso de um teste para a correção, com o antes e o depois. Nada é apagado sozinho.
import { analyze } from '../services/computeService.js';
import { S } from './econometria.js';
import { applySpec, resetBuilder } from './construtor.js';
import { shareTable, tableSource } from './base.js';
import { snapshot, restore } from './fluxo.js';
import { closeSheet, folha, guard, sheet } from './folha.js';
import { showToast } from './notifications.js';
import { dec, esc, fmt, L, timeOrdered } from '../core/utils.js';

// Abre o Construtor já montado. run: calcula em seguida
export async function openBuilder(spec, run) {
  window.segGo('econometria'); resetBuilder(); await applySpec(spec); window.slopeEco.showSub('reg'); scrollTo(0, 0);
  if (run) await window.slopeEco.runReg();
}
const get = {}; // painel → função que devolve o último resultado
export const fixResult = (panel, f) => { get[panel] = f; };
// Um formato só para a simples e a múltipla
function view(panel, r = get[panel]?.()) {
  if (!r) return null;
  return panel === 'multipla' ? { ...r, names: r.varNames, y: r.labelY, crit: r.t_crit }
    : { ...r, names: [r.labelX], y: r.labelY, Xs: [r.xs], Y: r.ys, k: 1, beta: [r.b0, r.b1], se_beta: [r.se_b0, r.se_b1], crit: r.t95, classic: r.classic && { ...r.classic, se_beta: [r.classic.se_b0, r.classic.se_b1] } };
}
const btn = (panel, kind, text) => `<div style="margin-top:8px"><button type="button" class="btn-ghost" style="font-size:12px;padding:6px 12px" data-fix="${kind}" data-panel="${panel}">${text}</button></div>`;
export const fixBtn = {
  nw: p => btn(p, 'nw', L('Corrigir com Newey-West', 'Fix with Newey-West')),
  vif: p => btn(p, 'vif', L('Corrigir isso', 'Fix this')),
  infl: p => btn(p, 'infl', L('Comparar com e sem eles', 'Compare with and without them')),
};
// Quando a normalidade importa: depende do número de linhas e do uso do resultado
export const normTip = n => `<details style="margin-top:8px"><summary style="cursor:pointer">${L('Isso importa aqui?', 'Does this matter here?')}</summary><div style="margin-top:6px;line-height:1.55">${n >= 30
  ? L(`Com ${n} linhas, em geral pouco para os coeficientes e os p-valores, salvo caudas muito pesadas.`, `With ${n} rows, usually little for coefficients and p-values, unless tails are very heavy.`)
  : L(`Com só ${n} linhas, sim: p-valores e margens ficam menos confiáveis.`, `With only ${n} rows, yes: p-values and margins are less reliable.`)} ${L('Importa sempre no intervalo de previsão de um caso novo. Veja antes se há pontos influentes ou uma curva. Se Y tem cauda longa, teste o log de Y ou a quantílica.', 'It always matters for the prediction interval of a new case. First check for influential points or a curve. If Y has a long tail, try the log of Y or quantile regression.')}</div></details>`;

/* ───────── antes e depois ───────── */
const sig = (b, se, crit) => (se > 0 && Math.abs(b / se) > crit ? L('sim', 'yes') : L('não', 'no'));
const table = (head, rows) => `<div class="tbl-wrap fix-tbl"><table class="data-table"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
export function robustBox(panel, res) {
  const v = view(panel, res); if (!v?.seType || !v.classic?.se_beta) return '';
  return `<details open class="fix-box"><summary>${L('Antes e depois dos erros robustos', 'Before and after robust errors')}</summary>${table(['', L('Erro-padrão antes', 'Std. error before'), L('Depois', 'After'), L('Significativo a 5% antes', 'Significant at 5% before'), L('Depois', 'After')],
    v.names.map((n, j) => [esc(n), fmt(v.classic.se_beta[j + 1]), fmt(v.se_beta[j + 1]), sig(v.beta[j + 1], v.classic.se_beta[j + 1], v.crit), sig(v.beta[j + 1], v.se_beta[j + 1], v.crit)]))}</details>`;
}
// a: antes; b: depois; keep: índice em a de cada variável de b
function compare(a, b, keep) {
  const pc = (x, y) => (x ? dec((100 * (y - x) / Math.abs(x)).toFixed(0)) + '%' : '—');
  return table(['', L('Coef. antes', 'Coef. before'), L('Depois', 'After'), L('Mudança', 'Change'), L('Signif. a 5% antes', 'Signif. at 5% before'), L('Depois', 'After')],
    b.names.map((n, j) => { const i = keep[j] + 1, x = a.beta[i], y = b.beta[j + 1]; return [esc(n), fmt(x), fmt(y), pc(x, y), sig(x, a.se_beta[i], a.crit), sig(y, b.se_beta[j + 1], b.crit)]; })) +
    `<p class="hist-count">${L('R² ajustado', 'Adjusted R²')}: ${fmt(a.r2adj)} → ${fmt(b.r2adj)}. ${L('Linhas', 'Rows')}: ${a.n} → ${b.n}.</p>`;
}

/* ───────── correções ───────── */
async function influential(panel) {
  const a = view(panel), cut = 4 / a.n, out = a.cooks_d.map((c, i) => (c > cut ? i : -1)).filter(i => i >= 0), stay = a.Y.map((_, i) => i).filter(i => !out.includes(i));
  if (!out.length) return;
  if (stay.length < a.k + 3) throw new Error(L('Sobrariam poucas linhas para comparar.', 'Too few rows would remain to compare.'));
  const pick = c => stay.map(i => c[i]), Xs = a.Xs.map(pick), Y = pick(a.Y), se = a.seType || 'classic';
  const raw = panel === 'multipla' ? { ...await analyze('multiple', { se }, { Xs, Y }), varNames: a.names, labelY: a.y } : { ...await analyze('linear', { se }, { xs: Xs[0], ys: Y }), labelX: a.names[0], labelY: a.y };
  const b = view(panel, raw), turn = a.names.filter((_, j) => { const s = m => m.se_beta[j + 1] > 0 && Math.abs(m.beta[j + 1] / m.se_beta[j + 1]) > m.crit; return s(a) !== s(b) || (s(a) && Math.sign(a.beta[j + 1]) !== Math.sign(b.beta[j + 1])); });
  folha(`<p class="hist-count">${L(`${out.length} ponto(s) com distância de Cook acima de 4/n. Linhas`, `${out.length} point(s) with Cook's distance above 4/n. Rows`)}: ${out.slice(0, 12).map(i => i + 1).join(', ')}${out.length > 12 ? '…' : ''}.</p>${compare(a, b, a.names.map((_, j) => j))}
    <p class="hist-count"><b>${turn.length ? L(`A conclusão muda sem eles: ${turn.map(esc).join(', ')}.`, `The conclusion changes without them: ${turn.map(esc).join(', ')}.`) : L('O sinal e a significância se mantêm sem eles.', 'The sign and significance hold without them.')}</b> ${L('Nada foi apagado. Só tire um ponto se ele for erro de registro; se for real, relate os dois resultados.', 'Nothing was deleted. Only remove a point if it is a recording error; if it is real, report both results.')}</p>`, L('Com e sem os pontos influentes', 'With and without influential points')).firstElementChild.classList.add('fix-wide');
}
async function dropVar(j) {
  const a = view('multipla'), s = snapshot('multipla'), worst = Math.max(...a.vif);
  window.mRemoveVar(j); await window.runMultiple();
  const now = view('multipla'); if (!now || now.k !== a.k - 1) { restore('multipla', s); return; }
  const cap = v => (v >= 9999 ? '>999' : dec(v.toFixed(2)));
  const box = folha(`<p class="hist-count">${L('Saiu', 'Removed')}: <b>${esc(a.names[j])}</b>. ${L('Maior VIF', 'Highest VIF')}: ${cap(worst)} → ${cap(Math.max(...now.vif))}.</p>${compare(a, now, a.names.map((_, i) => i).filter(i => i !== j))}
    <p class="hist-count">${L('Os coeficientes que ficaram agora também carregam parte do efeito da variável que saiu.', 'The remaining coefficients now also carry part of the effect of the removed variable.')}</p><button type="button" class="btn-primary" data-back>${L('Desfazer', 'Undo')}</button>`, L('Antes e depois', 'Before and after'));
  box.firstElementChild.classList.add('fix-wide');
  box.querySelector('[data-back]').addEventListener('click', () => { closeSheet(); restore('multipla', s); });
}
async function ridge() {
  const a = view('multipla'), { loadRegularizedAnalysis } = await import('../regressions/regularizedRegression.js');
  await loadRegularizedAnalysis({ nome: document.getElementById('m-analysis-name').value, dados: { varNames: a.names, Xs: a.Xs, Y: a.Y, labelY: a.y, type: 'ridge' } });
}
function collinear() {
  const a = view('multipla'), high = a.vif.map((v, j) => [v, j]).filter(([v]) => v > 10).sort((x, y) => y[0] - x[0]);
  const items = a.k > 1 ? high.map(([v, j]) => ['➖', L(`Tirar ${a.names[j]}`, `Remove ${a.names[j]}`), () => dropVar(j), false, `VIF ${v >= 9999 ? '>999' : dec(v.toFixed(1))}`]) : [];
  sheet(L('Variáveis que dizem quase o mesmo', 'Variables that say almost the same'), [...items, ['🧲', L('Manter todas e usar Ridge', 'Keep all and use Ridge'), ridge]], L('Tire a que importa menos para a sua pergunta, não só a de VIF maior. Se o objetivo é prever, o Ridge mantém todas.', 'Remove the one that matters least to your question, not just the highest VIF. If the goal is prediction, Ridge keeps them all.'));
}
// O Construtor usa a base; se a tabela não veio dela sem tratamento, vira uma base nova (com desfazer)
async function neweyWest(panel) {
  const a = view(panel), src = tableSource(panel); let xs, y;
  if (src && src.miss === 'drop' && src.out === 'keep' && [...src.xs, src.y].every(c => S.cols.includes(c))) { xs = src.xs; y = src.y; }
  else { if (!shareTable([[...a.names, a.y], ...a.Y.map((v, i) => [...a.Xs.map(x => x[i]), v])], L('tabela da regressão', 'regression table'))) return; xs = S.cols.slice(0, -1); y = S.cols[S.cols.length - 1]; }
  const t = a.names.findIndex((n, j) => timeOrdered([n], [a.Xs[j]]));
  await openBuilder({ dep: y, terms: xs, se: 'nw', time: xs[t] || '' }, true);
  showToast(L('Mesmos coeficientes, com erros que aceitam autocorrelação.', 'Same coefficients, with errors that allow autocorrelation.'), 'ok');
}
const DO = { nw: neweyWest, vif: collinear, infl: influential };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-fix]'); if (!b || b.disabled) return;
  b.disabled = true; guard(async () => { if (get[b.dataset.panel]?.()) await DO[b.dataset.fix](b.dataset.panel); }).finally(() => { b.disabled = false; });
});
