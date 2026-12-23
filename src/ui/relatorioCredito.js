// Subaba "Relatório" do Risco de Crédito: documento do modelo, autocontido, para imprimir (PDF) ou baixar em HTML.
// Só apresenta o que já foi calculado nas outras abas; o parecer é sempre do autor, nunca automático.

import { ecoBlock } from './conclusaoEco.js';
import { esc } from '../core/utils.js';
import { stressReport } from './estresse.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 3) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const sg = (x) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { maximumSignificantDigits: 4 }) : '–');
// Razão de chances muito perto de 1 ganha casas até mostrar 2 algarismos do efeito
const orx = (x) => (!ok(x) ? '–' : x !== 1 && Math.abs(x - 1) < 0.01 ? nf(x, Math.min(9, Math.ceil(-Math.log10(Math.abs(x - 1))) + 1)) : nf(x, 3));
const nw = (s) => `<span style="white-space:nowrap">${s}</span>`;
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const pf = (p) => (!ok(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));
const main = (r) => r.test || r.train || {};
const C = { a: '#5A62F0', t: '#00916D', ink: '#55536B', grid: '#DDDDE6' };

export const OPINIONS = { '': 'não informado', ok: 'adequado ao uso descrito', cond: 'adequado com ressalvas', no: 'não adequado ao uso descrito' };
export const repDefaults = (s) => { const o = { author: '', purpose: '', notes: '', opinion: '', model: '' }; if (s && typeof s === 'object') Object.keys(o).forEach((k) => { if (typeof s[k] === 'string') o[k] = s[k].slice(0, 3000); }); if (!Object.prototype.hasOwnProperty.call(OPINIONS, o.opinion)) o.opinion = ''; return o; };

// Identificador do modelo: muda se coeficientes, variáveis ou amostras mudarem (FNV-1a, 32 bits)
export function modelId(r) {
  const s = JSON.stringify([r.target, r.event, r.vars, r.n, r.events, r.seed, r.testFrac, r.cut || null, arr(r.coef).map((c) => [c.label, ok(c.b) ? c.b.toPrecision(10) : null])]);
  let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/* ───────── gráficos em SVG ───────── */
const W = 330, H = 230, L = 40, B = 34, T = 12, R = 10;
const frame = (yMax, xt, yt, inner, xTicks) => { const y = (v) => T + (H - T - B) * (1 - v / yMax);
  const g = [0, 0.25, 0.5, 0.75, 1].map((q) => `<line x1="${L}" x2="${W - R}" y1="${y(q * yMax)}" y2="${y(q * yMax)}" stroke="${C.grid}"/><text x="${L - 5}" y="${y(q * yMax) + 3}" text-anchor="end">${pc(q * yMax, 0)}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(yt)} por ${esc(xt)}">${g}${xTicks}${inner(y)}<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">${esc(xt)}</text><text transform="translate(9 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(yt)}</text></svg>`; };
const legend = (items) => `<div class="lg">${items.map(([t, c, l]) => `<span><i style="background:${c}${l ? ';height:2px' : ''}"></i>${esc(t)}</span>`).join('')}</div>`;
function rocSvg(r) {
  const x = (v) => L + (W - L - R) * v, path = (e, y) => arr(e.curve).map((p, i) => `${i ? 'L' : 'M'}${x(p.good).toFixed(1)} ${y(p.bad).toFixed(1)}`).join('');
  const s = [...(r.test ? [[r.test, C.t, `Teste (AUC ${nf(r.test.auc)})`]] : []), [r.train, C.a, `Estimação (AUC ${nf(r.train.auc)})`]];
  return `<figure><figcaption>Curva ROC</figcaption>${frame(1, 'Bons classificados como maus', 'Maus identificados', (y) => `<line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="${C.ink}" stroke-dasharray="4 4"/>${s.map(([e, c]) => `<path d="${path(e, y)}" fill="none" stroke="${c}" stroke-width="2"/>`).join('')}`, [0, 0.5, 1].map((v) => `<text x="${x(v)}" y="${H - B + 13}" text-anchor="middle">${pc(v, 0)}</text>`).join(''))}${legend(s.map(([, c, t]) => [t, c, 1]))}</figure>`;
}
function barsSvg(title, xt, rows, legendBars) { // rows: { label, obs, pred, color }
  const top = Math.max(0.01, ...rows.flatMap((q) => [q.obs || 0, q.pred || 0])), step = [0.02, 0.04, 0.08, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1].find((v) => v >= top) || 1;
  const w = (W - L - R) / rows.length, cx = (i) => L + w * (i + 0.5), bw = Math.min(22, w * 0.6), every = Math.ceil(rows.length / 12);
  return `<figure><figcaption>${esc(title)}</figcaption>${frame(step, xt, 'Taxa', (y) => rows.map((q, i) => (ok(q.obs) ? `<rect x="${cx(i) - bw / 2}" y="${y(q.obs)}" width="${bw}" height="${y(0) - y(q.obs)}" fill="${q.color}" rx="2"/>` : '')).join('') + `<path d="${rows.filter((q) => ok(q.pred)).map((q, i) => `${i ? 'L' : 'M'}${cx(rows.indexOf(q))} ${y(q.pred)}`).join('')}" fill="none" stroke="${C.ink}" stroke-width="2"/>` + rows.map((q, i) => (ok(q.pred) ? `<circle cx="${cx(i)}" cy="${y(q.pred)}" r="3" fill="${C.ink}" stroke="#fff"/>` : '')).join(''), rows.map((q, i) => (i % every ? '' : `<text x="${cx(i)}" y="${H - B + 13}" text-anchor="middle">${esc(q.label)}</text>`)).join(''))}${legend([['Previsto', C.ink, 1], ...legendBars])}</figure>`;
}

/* ───────── documento ───────── */
const table = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const ul = (a) => (a.length ? `<ul>${a.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
const para = (s) => esc(s).split(/\n+/).filter(Boolean).map((p) => `<p>${p}</p>`).join('');
const CSS = `@page{size:A4;margin:17mm 16mm}*{box-sizing:border-box}body{font:11pt/1.5 "Segoe UI",Arial,sans-serif;color:#1d1c2b;max-width:800px;margin:0 auto;padding:28px 24px;background:#fff}h1{font-size:21pt;line-height:1.2;margin:0 0 4px}h2{font-size:14pt;margin:26px 0 8px;padding-bottom:4px;border-bottom:1.5px solid #5A62F0;break-after:avoid}h3{font-size:11.5pt;margin:16px 0 6px;break-after:avoid}p{margin:6px 0}ul{margin:6px 0;padding-left:20px}.sub{color:#55536B}.tag{display:inline-block;border:1px solid #B26B00;color:#8A5200;border-radius:4px;padding:1px 8px;font-size:9.5pt;margin-top:6px}table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:8px 0 12px;font-variant-numeric:tabular-nums}th,td{padding:4px 7px;text-align:right;border-bottom:1px solid #DDDDE6;vertical-align:top}th{background:#F1F1F8;font-weight:600}th:first-child,td:first-child,.txt td,.txt th,.l2 td:nth-child(2),.l2 th:nth-child(2){text-align:left}thead{display:table-header-group}tr{break-inside:avoid}.figs{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:8px 0;break-inside:avoid}figcaption{font-weight:600;font-size:10pt;margin-bottom:2px}svg{width:100%;height:auto}svg text{font:8.5px "Segoe UI",Arial,sans-serif;fill:#55536B}.lg{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:9pt;color:#55536B}.lg i{display:inline-block;width:14px;height:9px;margin-right:5px;vertical-align:middle}.warn{border-left:3px solid #B26B00;background:#FFF8EC;padding:6px 10px;margin:6px 0;break-inside:avoid}.note{font-size:9.5pt;color:#55536B}@media(max-width:600px){.figs{grid-template-columns:1fr}body{padding:16px 12px}table{display:block;overflow-x:auto}}@media print{body{padding:0;max-width:none}}`;

export function buildReport({ r, sc, el, cap, st, elCfg, rep, name, coefReading, valReading, date = new Date() }) {
  const a = r.train || {}, t = r.test, m = main(r), f = r.fit || {}, time = r.split === 'periodo', id = modelId(r);
  const src = r.sba ? 'Amostra real e pública da U.S. Small Business Administration (EUA)' : r.demo ? 'Dados fictícios, gerados para demonstração' : 'Base importada pelo usuário';
  const how = time ? `Por período: estimação antes de ${esc(r.cutLabel)}, teste de ${esc(r.cutLabel)} em diante (coluna ${esc(r.dateCol)})` : t ? `Sorteio estratificado de ${pc(r.testFrac, 0)} para teste (semente ${esc(r.seed)})` : 'Sem amostra de teste';
  let n = 0; const h2 = (s) => `<h2>${++n}. ${s}</h2>`; const S = [];

  S.push(`<header><h1>${esc(name || 'Modelo de PD')}</h1><div class="sub">Relatório de modelo de risco de crédito</div>
    ${r.demo ? '<div class="tag">Dados fictícios: não use para decisão real</div>' : ''}
    ${table(['Campo', 'Informação'], [['Autor', esc(rep.author) || 'não informado'], ['Data', date.toLocaleDateString(document.documentElement.lang || 'pt-BR')], ['Identificador do modelo', id], ['Fonte dos dados', src], ['Parecer do autor', `<b>${esc(OPINIONS[rep.opinion])}</b>`]], 'txt')}</header>`);
  S.push(ecoBlock('credito', { r, el, cap }).replace(/h4>/g, 'h3>'));
  S.push(h2('Resumo') + ul([
    `O modelo estima a probabilidade de <b>${esc(r.target)} = ${esc(r.event)}</b> com ${int(arr(r.vars).length)} variáveis e ${int(r.n)} clientes.`, ...valReading,
    ...(sc ? [`O scorecard tem AUC de ${nf(main(sc).auc)} ${t ? 'no teste' : 'na estimação'}, contra ${nf(m.auc)} do modelo de PD.`] : []),
    ...(el && el.total ? [`A perda esperada é de ${int(el.total.el)}, ou ${pc(el.total.elRate, 2)} da exposição.`] : []),
    ...(cap && cap.formula ? [`A perda inesperada, com ${pc((cap.params || {}).conf)} de confiança, é de ${int((cap.mc || cap.formula).ul)}.`] : [])]));
  S.push(h2('Finalidade') + (rep.purpose.trim() ? para(rep.purpose) : '<p class="note">Não informada pelo autor.</p>'));

  S.push(h2('Dados') + table(['Item', 'Valor'], [['Clientes usados', int(r.n)], ['Excluídos por dado faltante', int(r.nDropped)], ['Inadimplentes', `${int(r.events)} (${pc(r.rate, 2)})`], ['Separação das amostras', how], ['Estimação', `${int(a.n)} clientes, ${int(a.events)} inadimplentes`], ...(t ? [['Teste', `${int(t.n)} clientes, ${int(t.events)} inadimplentes`]] : [])], 'txt')
    + '<h3>Variáveis explicativas</h3>' + table(['Variável', 'Tipo', 'Resumo na estimação'], arr(r.spec).map((s) => [esc(s.name), s.type === 'cat' ? 'categoria' : 'número', s.type === 'cat' ? `referência: ${esc(s.ref)}; ${int(arr(s.levels).length)} categorias` : `média ${sg(s.mean)}; mínimo ${sg(s.min)}; máximo ${sg(s.max)}`]), 'txt')
    + (r.sba ? '<p class="note">Fonte: U.S. Small Business Administration; Li, Mickel e Taylor (2018). Contratos aprovados de 2003 a 2007. Calote: baixa por perda em até 5 anos da aprovação. A base só tem contratos encerrados. O prazo foi excluído por indício de alteração posterior ao calote.</p>' : ''));

  S.push(h2('Modelo') + `<p>Regressão logística, ${r.method === 'firth' ? 'com estimação penalizada de Firth, por haver separação perfeita' : 'por máxima verossimilhança'}. R² de McFadden: ${nf(f.mcFadden)}. Teste global: χ²(${int(f.df)}) = ${nf(f.chi2, 1)}, p ${pf(f.p).startsWith('<') ? pf(f.p) : `= ${pf(f.p)}`}. AIC: ${nf(f.aic, 1)}.</p>`
    + table(['Variável', 'β', nw('Erro-padrão'), nw('p-valor'), 'Razão de chances', 'IC 95%', 'VIF'], arr(r.coef).map((c) => [esc(c.label), sg(c.b), sg(c.se), pf(c.p), c.var ? orx(c.or) : '–', c.var ? nw(`${orx(c.orLo)} a ${orx(c.orHi)}`) : '–', nf(c.vif, 2)]))
    + '<h3>Leitura</h3>' + ul(coefReading) + '<p class="note">Associação estatística, não causa. Chance = PD ÷ (1 − PD).</p>' + arr(r.warnings).map((w) => `<div class="warn">${esc(w)}</div>`).join(''));

  const row = (l, fn) => [l, fn(a), ...(t ? [fn(t)] : [])], bandColor = t ? C.t : C.a;
  S.push(h2('Validação') + table(['Métrica', 'Estimação', ...(t ? ['Teste'] : [])], [row('AUC', (e) => nf(e.auc)), row('IC 95% da AUC (DeLong)', (e) => `${nf(e.aucLo)} a ${nf(e.aucHi)}`), row('Gini', (e) => nf(e.gini)), row('KS', (e) => pc(e.ks)), row('Brier', (e) => nf(e.brier, 4)), row('Brier sem modelo', (e) => nf(e.brierRef, 4)), row('Hosmer-Lemeshow (p)', (e) => pf((e.hl || {}).p)), row('PD média prevista', (e) => pc(e.pdMean, 2)), row('Inadimplência observada', (e) => pc(e.rate, 2))])
    + `<div class="figs">${rocSvg(r)}${barsSvg(`Calibração por faixa${t ? ' (teste)' : ''}`, 'Faixa (1 = maior risco)', arr(m.bands).map((b) => ({ label: b.band, obs: b.rate, pred: b.pdMean, color: bandColor })), [['Observado', bandColor]])}</div>`
    + (arr(r.periods).length ? `<h3>Desempenho por período</h3><div class="figs">${barsSvg('Previsto e observado', 'Período', r.periods.map((q) => ({ label: q.period, obs: q.rate, pred: q.pdMean, color: q.sample === 'teste' ? C.t : C.a })), [['Observado na estimação', C.a], ['Observado no teste', C.t]])}<div>${table(['Período', 'Amostra', 'PD', 'Observado', 'AUC'], r.periods.map((q) => [esc(q.period), esc(q.sample), pc(q.pdMean), pc(q.rate), nf(q.auc)]))}</div></div>` : '')
    + '<h3>Faixas de risco</h3>' + table(['Faixa', 'Clientes', 'PD média', 'Observada', 'Inadimplentes', 'Captura acumulada', 'Lift'], arr(m.bands).map((b) => [int(b.band), int(b.n), pc(b.pdMean), pc(b.rate), int(b.events), pc(b.capture, 0), nf(b.lift, 2)])));

  if (sc) {
    const p = sc.params || {}, used = arr(sc.vars).filter((v) => v.used), lab = (v, b) => (b.missing ? 'sem informação' : v.type === 'cat' ? arr(b.levels).map(esc).join(', ') : !ok(b.lo) && !ok(b.hi) ? 'todos' : !ok(b.lo) ? `até ${sg(b.hi)}` : !ok(b.hi) ? `acima de ${sg(b.lo)}` : `${sg(b.lo)} a ${sg(b.hi)}`);
    S.push(h2('Scorecard') + `<p>Escala: ${int(p.baseScore)} pontos equivalem a ${sg(p.baseOdds)} bons por mau; ${sg(p.pdo)} pontos dobram essa chance. IV mínimo: ${sg(p.minIV)}. ${p.monotonic === false ? 'Sem exigência de' : 'Com exigência de'} risco monotônico. ${arr(p.cuts).length ? `Cortes manuais em: ${p.cuts.map((c) => esc(c.name)).join(', ')}.` : 'Cortes automáticos.'}</p>`
      + table(['Métrica', 'Estimação', ...(sc.test ? ['Teste'] : [])], [['AUC', nf(sc.train.auc), ...(sc.test ? [nf(sc.test.auc)] : [])], ['KS', pc(sc.train.ks), ...(sc.test ? [pc(sc.test.ks)] : [])]]) + (ok(sc.psi) ? `<p>PSI entre ${time ? 'períodos' : 'amostras'}: ${nf(sc.psi)}.</p>` : '')
      + '<h3>Poder das variáveis</h3>' + table(['Variável', 'IV', 'Usada'], arr(sc.vars).slice().sort((x, y) => y.iv - x.iv).map((v) => [esc(v.name), nf(v.iv), v.used ? 'sim' : 'não']))
      + '<h3>Tabela de pontos</h3>' + table(['Variável', 'Faixa', 'Inadimplência', 'WoE', 'Pontos'], used.flatMap((v) => arr(v.bins).map((b, i) => [i ? '' : `<b>${esc(v.name)}</b>`, lab(v, b), pc(b.rate), nf(b.woe), int(b.points)])), 'l2')
      + '<h3>Ratings</h3>' + table(['Rating', 'Pontuação mínima', 'Clientes', 'PD média', 'Observada'], arr(sc.ratings).map((g) => { const e = g.test || g.train || {}; return [esc(g.grade), ok(g.min) ? int(g.min) : 'sem mínimo', int(e.n), pc(e.pdMean), pc(e.rate)]; })) + arr(sc.warnings).map((w) => `<div class="warn">${esc(w)}</div>`).join(''));
  }
  if (el && el.total) {
    const c = elCfg || {}, x = el.total, s = el.stress || {}, b = el.backtest;
    const lgd = c.lgdMode === 'cat' ? `por ${esc(c.lgdCat || 'categoria')}: ${arr(c.lgdMap).map((q) => `${esc(q.level)} ${sg(q.lgd)}%`).join('; ')}` : c.lgdMode === 'col' ? `coluna ${esc(c.lgdCol)}` : `${sg(c.lgd)}% para todos`;
    S.push(h2('Perda esperada') + table(['Hipótese', 'Valor'], [['Origem da PD', c.source === 'score' ? 'scorecard' : 'modelo de PD'], ['Recalibração da PD', ok(c.target) && el.recalibration !== 1 ? `para ${sg(c.target)}%` : 'não'], ['Exposição', c.ead ? `${esc(c.ead)}${c.limit ? ` + ${sg(c.ccf)}% do limite livre (${esc(c.limit)})` : ''}` : 'coluna informada na aba 5'], ['LGD', lgd]], 'txt')
      + table(['Grupo', 'Clientes', 'Exposição', 'PD média', 'LGD média', 'Perda esperada', '% da exposição'], [...arr(el.groups).map((g) => [esc(g.label), int(g.n), int(g.ead), pc(g.pd, 2), pc(g.lgd), int(g.el), pc(g.elRate, 2)]), ['<b>Total</b>', int(x.n), int(x.ead), pc(x.pd, 2), pc(x.lgd), `<b>${int(x.el)}</b>`, pc(x.elRate, 2)]])
      + `<p>Estresse, com PD × ${sg(s.pdMult)} e LGD ${s.lgdAdd < 0 ? '−' : '+'} ${sg(Math.abs(100 * s.lgdAdd))} pontos: perda de <b>${int(s.both)}</b> (${pc(s.both / x.ead, 2)} da exposição).</p>`
      + (b ? `<p>Previsto e ocorrido (${esc(b.sample)}): ${int(b.expected)} previstos e ${int(b.realized)} ocorridos, com a mesma LGD.</p>` : ''));
  }
  if (cap && cap.formula) {
    const p = cap.params || {}, v = cap.mc || cap.formula, b = cap.backtest, M = { varejo: 'Basileia, varejo em geral', rotativo: 'Basileia, rotativo', imobiliario: 'Basileia, imobiliário', empresas: 'Basileia, empresas', fixa: 'valor definido pelo autor' };
    S.push(h2('Perda inesperada') + `<p>Modelo de um fator (Vasicek). Confiança: ${pc(p.conf)}. Correlação: ${M[p.rhoMode] || '–'}, média de ${pc(cap.rhoMean)}. ${cap.mc ? `Simulação com ${int(cap.mc.sims)} cenários.` : 'Fórmula para carteira pulverizada.'}</p>`
      + table(['Medida', 'Valor', '% da exposição'], [['Perda esperada', int(cap.el), pc(cap.el / cap.ead, 2)], ['Perda no cenário extremo', int(v.var), pc(v.var / cap.ead, 2)], ['<b>Perda inesperada</b>', `<b>${int(v.ul)}</b>`, pc(v.ulRate, 2)]]) + (b ? `<p>Perda ocorrida no ${esc(b.sample)}: ${int(b.realized)}. Intervalo de 95% com correlação: ${int(b.lo)} a ${int(b.hi)}.</p>` : ''));
  }
  const str = st && st.base ? stressReport(st, table) : null;
  if (str) S.push(h2('Teste de estresse') + str.html);
  const lim = [];
  if (r.demo) lim.push('Os dados são fictícios. Os resultados não descrevem clientes reais.');
  if (!t) lim.push('Não houve amostra de teste. As métricas são otimistas.'); else if (!time) lim.push('O teste foi sorteado. O desempenho em período posterior não foi avaliado.');
  if (t && m.rate > 1.2 * m.pdMean) lim.push('O modelo subestima o calote no teste. A PD precisa de recalibração antes de ser usada em perda, preço ou provisão.');
  if (t && m.rate < 0.8 * m.pdMean) lim.push('O modelo superestima o calote no teste. A PD precisa de recalibração.');
  if (r.sba) lim.push('A base só tem contratos encerrados, o que tende a elevar a taxa de calote.');
  lim.push('Bases só com clientes aprovados não informam o comportamento dos recusados.');
  if (el) lim.push('LGD, exposição e CCF são hipóteses do autor. A perda não tem desconto a valor presente.');
  if (cap) lim.push('A correlação é hipótese. LGD e exposição ficam fixas no cenário extremo.');
  if (str) lim.push(...str.limits);
  lim.push('Não substitui validação independente nem atende, por si só, a exigências regulatórias (Basileia, IFRS 9 ou Resolução CMN 4.966).');
  const miss = [!sc && 'scorecard', !(el && el.total) && 'perda esperada', !(cap && cap.formula) && 'perda inesperada', !str && 'teste de estresse'].filter(Boolean);
  if (miss.length) lim.push(`Não calculado neste relatório: ${miss.join(', ')}.`);
  S.push(h2('Limitações') + ul(lim));
  S.push(h2('Observações do autor') + (rep.notes.trim() ? para(rep.notes) : '<p class="note">Nenhuma.</p>'));
  S.push(h2('Reprodução') + `<p>O identificador ${id} muda se os coeficientes, as variáveis ou as amostras mudarem. Para refazer: mesma base, mesmas variáveis e a separação descrita na seção Dados.</p><p class="note">Métodos: DeLong et al. (1988), AUC; Hosmer e Lemeshow (1980), calibração; Firth (1993), separação; Siddiqi (2006), scorecard; Vasicek (2002), perda inesperada. Cálculos conferidos em statsmodels, scikit-learn, scipy e pandas. Gerado pelo Slope.</p>`);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name || 'Modelo de PD')} - relatório</title><style>${CSS}</style></head><body>${S.join('\n')}</body></html>`;
}

export function repSection(rep, name, live) {
  return `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">📄</div><span>Relatório do modelo</span></div>
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Reúne o que já foi calculado nas outras abas. Não inclui dados de clientes. O parecer é seu.</div>
    <div class="eco-grid2"><label class="f">Título<input type="text" data-rep="name" maxlength="120" value="${esc(name || 'Modelo de PD')}"></label><label class="f">Autor<input type="text" data-rep="author" maxlength="120" value="${esc(rep.author)}"></label>
      <label class="f">Parecer do autor<select data-rep="opinion">${Object.entries(OPINIONS).map(([k, v]) => `<option value="${k}"${k === rep.opinion ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <div class="eco-grid2" style="margin-top:12px"><label class="f">Finalidade do modelo<textarea data-rep="purpose" maxlength="3000" placeholder="Ex.: apoiar a concessão de crédito a pequenas empresas">${esc(rep.purpose)}</textarea></label><label class="f">Observações<textarea data-rep="notes" maxlength="3000">${esc(rep.notes)}</textarea></label></div>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="rep-print">Imprimir ou salvar em PDF</button><button class="btn-ghost" data-act="rep-html">Baixar HTML</button>${live ? '<button class="btn-ghost" data-act="save">Salvar no histórico</button>' : ''}</div>
    <div class="eco-note">Para PDF, escolha "Salvar como PDF" na janela de impressão.</div></div>
  <div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">👁️</div><span>Prévia</span></div><iframe id="rep-frame" title="Prévia do relatório" style="width:100%;height:760px;border:1px solid var(--brd2);border-radius:8px;background:#fff"></iframe></div>`;
}
