// Mercado: CAPM, Carteira e Evento. Usa os ativos carregados no Mercado ou uma base própria com datas e preços.
// O cálculo é do servidor (tipos capm, carteira e evento); aqui ficam as escolhas, os gráficos e o Excel.
import { S, fetchSgs } from './econometria.js';
import { hasBase } from './base.js';
import { isDate, isId } from './raiox.js';
import { yfGetLoadedSeries } from './yahooFinance.js';
import { alignSeries } from './alinhar.js';
import { parseDate } from './datas.js';
import { freqOf } from '../core/juntar.js';
import { loadXLSX } from '../core/excel.js';
import { analyze } from '../services/computeService.js';
import { S as XS, buildWS, cell } from '../services/exportService.js';
import { showToast } from './notifications.js';
import { C, axis, gridColor, legendStyle, tickColor } from '../charts/baseChart.js';
import { dec, esc, fmt, fmtP, L } from '../core/utils.js';

const $ = id => document.getElementById(id);
const st = { tab: 'capm', src: '', y: '', x: '', rf: 'selic', rate: '10', win: '', off: {}, w: {}, cap: '100', date: '', pre: '5', post: '5', est: '120', gap: '5' };
let last = null, charts = [], demo = null, busy = 0;
const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : dec((100 * v).toFixed(d)) + '%');
const rfYear = r => (1 + r.rf_year / r.perYear) ** r.perYear - 1; // composta, como a taxa é anunciada
const two = v => (v == null || !Number.isFinite(v) ? '—' : dec(v.toFixed(2)));
const iso = d => `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6)}`;
const show = d => (localStorage.getItem('slope-lang') === 'en' ? d : String(d).split('-').reverse().join('/'));
const number = v => { const t = String(v).trim(); return t === '' ? NaN : Number(t.replace(',', '.')); };

/* ───────── séries ───────── */
// Preços fictícios para conhecer a tela: um fator de mercado e um salto no dia do evento
function sample() {
  if (demo) return demo;
  let s = 20240; const u = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, z = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  const days = []; for (let t = Date.UTC(2023, 0, 2); days.length < 420; t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) days.push(new Date(t).toISOString().slice(0, 10));
  const spec = [[L('Banco', 'Bank'), 1.1, 0.0004, 0.009], [L('Energia', 'Utility'), 0.55, 0.0003, 0.008], [L('Varejo', 'Retail'), 1.6, 0.0001, 0.018], [L('Mineradora', 'Mining'), 0.9, 0.0005, 0.014], [L('Telefonia', 'Telecom'), 0.7, 0.0002, 0.01]], p = spec.map(() => 50), m = [100], rows = spec.map(() => []), idx = [];
  days.forEach((date, i) => { const r = i ? 0.0004 + 0.0095 * z() : 0; m[0] *= 1 + r; idx.push({ date, v: m[0] }); spec.forEach(([, b, a, e], j) => { if (i) p[j] *= 1 + a + b * r + e * z() + (j === 2 && i === 320 ? 0.09 : 0); rows[j].push({ date, v: p[j] }); }); });
  return demo = [...spec.map(([label], j) => ({ id: `ex${j}`, label, rows: rows[j] })), { id: 'exm', label: L('Índice', 'Index'), rows: idx }];
}
const market = () => yfGetLoadedSeries().map(s => ({ id: s.id, label: s.label, rows: s.rows.map(r => ({ date: r.date, v: r.adjclose ?? r.close })) }));
function fromBase() {
  if (!hasBase()) return [];
  const date = S.cols.find(isDate); if (!date) return [];
  const t = S.data[date].map(parseDate), u = t.filter(v => v !== null); if (new Set(u).size !== u.length) return []; // data repetida: base em painel
  return S.cols.filter(c => c !== date && S.types[c] === 'num' && !isDate(c) && !isId(c)).map(c => ({ id: c, label: S.labels?.[c] || c, rows: S.data[c].map((v, i) => ({ date: t[i] === null ? '' : iso(t[i]), v })).filter(r => r.date && typeof r.v === 'number' && Number.isFinite(r.v)) })).filter(s => s.rows.length > 12 && s.rows.every(r => r.v > 0));
}
const SRC = { mercado: market, base: fromBase, exemplo: sample };
const isIndex = s => /^\^|ibov|bvsp|[ií]ndice|\bindex\b|s&p|mercado|market/i.test(`${s.id} ${s.label}`);
const series = () => SRC[st.src]();
function choose() {
  if (!st.src || (st.src !== 'exemplo' && !series().length)) st.src = market().length ? 'mercado' : fromBase().length > 1 ? 'base' : 'exemplo';
  const l = series(), has = id => l.some(s => s.id === id), idx = l.find(isIndex) || l[l.length - 1];
  if (!has(st.x)) st.x = idx?.id || '';
  if (!has(st.y) || st.y === st.x) st.y = l.find(s => s.id !== st.x)?.id || '';
}
const PER = { d: 252, s: 52, m: 12, t: 4, a: 1 };
function align(ids) {
  const l = series(), rows = alignSeries(ids.map(id => ({ rows: l.find(s => s.id === id).rows, col: 'v' })));
  const freq = rows.length > 1 ? freqOf(rows.map(r => parseDate(r.date))) : 'd';
  if (rows.length < 14) throw new Error(L('Há poucas datas em comum entre as séries.', 'The series have too few dates in common.'));
  return { rows, freq, perYear: PER[freq] || 252 };
}

/* ───────── taxa livre de risco ───────── */
const selic = new Map();
const br = d => d.split('-').reverse().join('/');
// Selic diária (SGS 11), composta entre uma data e a seguinte. O Banco Central aceita até 10 anos por consulta
async function selicOf(dates) {
  const from = dates[0], to = dates[dates.length - 1], key = `${from}|${to}`;
  if (!selic.has(key)) {
    const got = [];
    try { for (let a = from; a <= to;) { const y = Number(a.slice(0, 4)) + 9, e = `${y}-12-31` < to ? `${y}-12-31` : to; got.push(...(await fetchSgs({ codes: ['11'], from: br(a), to: br(e) }))[0].rows); a = `${y + 1}-01-01`; } }
    catch (e) { throw new Error(L(`Selic: ${e.message} Você pode usar uma taxa fixa.`, `Selic: ${e.message} You can use a fixed rate.`)); }
    selic.set(key, got.map(([d, v]) => [iso(parseDate(d)), v]).filter(r => Number.isFinite(r[1])).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }
  const r = selic.get(key), out = []; let i = 0; while (i < r.length && r[i][0] < from) i++;
  for (let k = 1; k < dates.length; k++) { let f = 1, q = 0; while (i < r.length && r[i][0] < dates[k]) { f *= 1 + r[i][1] / 100; i++; q++; } if (!q && (Date.parse(dates[k]) - Date.parse(dates[k - 1])) / 864e5 > 6) throw new Error(L('A Selic não cobre todo o período. Use uma taxa fixa.', 'Selic does not cover the whole period. Use a fixed rate.')); out.push(f - 1); }
  return out;
}
async function riskFree(dates, perYear) {
  if (st.rf === 'selic') return selicOf(dates);
  const y = st.rf === 'zero' ? 0 : number(st.rate) / 100;
  if (!(y > -0.5 && y < 5)) throw new Error(L('Digite a taxa livre de risco ao ano, em %.', 'Enter the yearly risk-free rate, in %.'));
  return new Array(dates.length - 1).fill((1 + y) ** (1 / perYear) - 1);
}

/* ───────── campos ───────── */
const opt = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const field = (t, html) => `<label class="base-f"><span>${t}</span>${html}</label>`;
const pick = (k, list) => `<select data-fk="${k}">${opt(list, st[k])}</select>`;
const box = (k, mode = 'decimal', ph = '') => `<input type="text" inputmode="${mode}" data-fk="${k}" value="${esc(st[k])}" placeholder="${ph}">`;
const names = () => series().map(s => [s.id, s.label]);
const rfFields = () => field(L('Taxa livre de risco', 'Risk-free rate'), pick('rf', [['selic', 'Selic (Banco Central)'], ['fixa', L('Taxa fixa ao ano', 'Fixed yearly rate')], ['zero', L('Zero', 'Zero')]])) + (st.rf === 'fixa' ? field(L('Taxa ao ano (%)', 'Yearly rate (%)'), box('rate')) : '');
const HEAD = () => ({
  capm: ['📐', L('CAPM: risco de mercado de um ativo', 'CAPM: market risk of an asset'), L('Quanto o ativo se move quando o mercado se move (beta) e quanto rendeu além disso (alfa).', 'How much the asset moves when the market moves (beta) and how much it returned beyond that (alpha).')],
  carteira: ['🥧', L('Carteira: fronteira eficiente', 'Portfolio: efficient frontier'), L('A menor oscilação possível para cada retorno, só com compras.', 'The lowest possible volatility for each return, long positions only.')],
  evento: ['📣', L('Estudo de evento', 'Event study'), L('O que o preço fez além do esperado em torno de uma data: fusão, balanço, decisão regulatória.', 'What the price did beyond expectations around a date: merger, earnings, regulatory decision.')],
});
const FORM = {
  capm: () => field(L('Ativo', 'Asset'), pick('y', names())) + field(L('Índice de mercado', 'Market index'), pick('x', names())) + rfFields() + field(L('Janela do beta móvel (períodos)', 'Rolling beta window (periods)'), box('win', 'numeric', L('automática', 'automatic'))),
  carteira: () => { const on = ids(); return `<div class="base-f base-wide"><span>${L(`Ativos (${on.length}, de 2 a 15)`, `Assets (${on.length}, from 2 to 15)`)}</span><div class="base-x">${names().map(([k, t]) => `<button type="button" class="base-chip${on.includes(k) ? ' on' : ''}" aria-pressed="${on.includes(k)}" data-fa="${esc(k)}">${esc(t)}</button>`).join('')}</div></div>${field(L('Peso máximo por ativo (%)', 'Maximum weight per asset (%)'), box('cap'))}${rfFields()}
    <details class="base-wide fin-own"${on.some(k => st.w[k]) ? ' open' : ''}><summary>${L('Comparar com a minha carteira', 'Compare with my portfolio')}</summary><div class="base-fields">${on.map(k => field(`${esc(names().find(n => n[0] === k)[1])} (%)`, `<input type="text" inputmode="decimal" data-fw="${esc(k)}" value="${esc(st.w[k] || '')}">`)).join('')}</div></details>`; },
  evento: () => { const y = series().find(s => s.id === st.y), r = y?.rows; if (r?.length && !(st.date > r[0].date && st.date <= r[r.length - 1].date)) st.date = st.src === 'exemplo' ? r[320].date : r[Math.floor(r.length * 0.75)].date;
    return field(L('Ativo', 'Asset'), pick('y', names())) + field(L('Índice de mercado', 'Market index'), pick('x', names())) + field(L('Data do evento', 'Event date'), `<input type="date" data-fk="date" value="${esc(st.date)}" min="${r?.[0].date || ''}" max="${r?.[r.length - 1].date || ''}">`) + field(L('Dias antes', 'Days before'), box('pre', 'numeric')) + field(L('Dias depois', 'Days after'), box('post', 'numeric')) + field(L('Dias para estimar o normal', 'Days to estimate the normal'), box('est', 'numeric')) + field(L('Folga antes da janela', 'Gap before the window'), box('gap', 'numeric')); },
};
const ids = () => series().filter(s => (st.off[s.id] === undefined ? !isIndex(s) : !st.off[s.id])).slice(0, 15).map(s => s.id); // índices ficam fora, salvo escolha

export function renderFin(tab) {
  if (tab) st.tab = tab;
  const root = $('mf-fin-section'); if (!root) return;
  clear(); choose();
  if (st.tab === 'evento' && st.src === 'exemplo' && !st.seen) { st.seen = true; st.y = 'ex2'; } // o salto do exemplo está no Varejo
  const [i, t, d] = HEAD()[st.tab], l = series(), src = [['mercado', L('Ativos do Mercado', 'Market assets'), market().length], ['base', L('Minha base', 'My dataset'), fromBase().length], ['exemplo', L('Exemplo fictício', 'Fictitious example'), 1]];
  root.innerHTML = `<div class="card"><div class="card-title">${i} ${t}</div><p class="base-msg" style="margin:0 0 12px">${d}</p>
    <div class="base-x" role="group" aria-label="${L('De onde vêm os preços', 'Where prices come from')}">${src.map(([k, n, q]) => `<button type="button" class="base-chip${st.src === k ? ' on' : ''}" aria-pressed="${st.src === k}" data-fs="${k}"${q ? '' : ' disabled'}>${n}${k !== 'exemplo' ? ` (${q})` : ''}</button>`).join('')}</div>
    <p class="base-info">${{ mercado: L('Preços ajustados por proventos.', 'Prices adjusted for dividends and splits.'), base: L('A base precisa de uma coluna de data e uma coluna de preço por ativo. Use preços, não retornos.', 'The dataset needs a date column and one price column per asset. Use prices, not returns.'), exemplo: L('Dados inventados, só para conhecer a tela. Para dados reais, carregue ativos no Yahoo Finance ou uma planilha em Dados.', 'Made-up data, just to explore this screen. For real data, load assets from Yahoo Finance or a spreadsheet under Data.') }[st.src]}</p>
    ${l.length < 2 ? `<p class="base-msg">${L('São necessárias ao menos duas séries: um ativo e um índice.', 'At least two series are needed: an asset and an index.')}</p>` : `<div class="base-fields">${FORM[st.tab]()}</div><div class="base-row"><button type="button" class="btn-primary" data-fgo>${L('Calcular', 'Calculate')}</button></div>`}</div><div id="fin-out" aria-live="polite"></div>`;
}
function clear() { busy++; charts.forEach(c => c.destroy()); charts = []; last = null; const o = $('fin-out'); if (o) o.innerHTML = ''; }

/* ───────── resultados ───────── */
const metric = (v, t, c = '') => `<div class="metric"><div class="metric-val ${c}">${v}</div><div class="metric-lab">${t}</div></div>`;
const card = (t, html) => `<div class="card"><div class="card-title">${t}</div>${html}</div>`;
const canvas = (id, h = 300) => `<div class="chart-wrap" style="height:${h}px"><canvas id="${id}"></canvas></div>`;
const table = (head, rows) => `<div class="tbl-wrap"><table class="data-table"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const plain = l => `<div class="card plain-card"><div class="card-title">💬 ${L('Em poucas palavras', 'In a few words')}</div><ul class="fin-plain">${l.filter(Boolean).map(t => `<li>${t}</li>`).join('')}</ul></div>`;
const PAST = () => L('O passado não garante o futuro. Isto é uma conta, não uma recomendação de investimento.', 'Past performance does not guarantee future results. This is a calculation, not investment advice.');
const foot = extra => `<p class="base-info">${extra ? `${extra} ` : ''}${PAST()}</p><div class="base-row"><button type="button" class="btn-ghost" data-fxls>${L('Baixar Excel', 'Download Excel')}</button></div>`;
const noun = f => (({ d: L('pregões', 'trading days'), s: L('semanas', 'weeks'), m: L('meses', 'months'), t: L('trimestres', 'quarters'), a: L('anos', 'years') })[f] || L('períodos', 'periods'));
const name = id => series().find(s => s.id === id).label;
function draw(id, datasets, o = {}) {
  const lab = o.labels;
  charts.push(new Chart($(id), { type: o.type || 'line', data: { labels: o.cats, datasets }, options: { responsive: true, maintainAspectRatio: false, animation: false, indexAxis: o.horizontal ? 'y' : 'x', plugins: { legend: o.legend === false ? { display: false } : { ...legendStyle(11), labels: { ...legendStyle(11).labels, filter: i => i.text } }, tooltip: o.tooltip ? { callbacks: o.tooltip } : {} },
    scales: { x: { ...axis(o.x || ''), ...(o.cats ? {} : { type: 'linear' }), ...(o.span ? { min: o.span[0], max: o.span[1] } : {}), title: { display: !!o.x, text: o.x, color: tickColor(), font: { size: 10 } }, ticks: { color: tickColor(), font: { size: 10 }, maxTicksLimit: o.horizontal ? undefined : 8, ...(lab ? { callback: v => (lab[Math.round(v)] && Number.isInteger(v) ? show(lab[v]) : '') } : o.xfmt ? { callback: o.xfmt } : {}) }, grid: { color: gridColor() } }, y: { ...axis(o.y || ''), title: { display: !!o.y, text: o.y, color: tickColor(), font: { size: 10 } }, ticks: { color: tickColor(), font: { size: 10 }, ...(o.yfmt ? { callback: o.yfmt } : {}) } } } } }));
}
const asPct = v => dec(Number((100 * v).toFixed(2))) + '%';
const dated = labels => ({ title: l => show(labels[l[0].parsed.x] || '') });

const RUN = {
  async capm() {
    if (st.x === st.y) throw new Error(L('Escolha um ativo e um índice diferentes.', 'Choose a different asset and index.'));
    const { rows, freq, perYear } = align([st.y, st.x]), dates = rows.map(r => r.date), n = rows.length - 1, auto = Math.min({ d: 126, s: 52, m: 24 }[freq] || 12, Math.floor(n / 2)), window = st.win.trim() ? number(st.win) : auto >= 10 ? auto : null;
    const r = await analyze('capm', { perYear, window }, { ys: rows.map(v => v.values[0]), xs: rows.map(v => v.values[1]), values: await riskFree(dates, perYear) });
    return { r, dates: dates.slice(1), freq, a: name(st.y), m: name(st.x) };
  },
  async carteira() {
    const on = ids(); if (on.length < 2) throw new Error(L('Escolha ao menos 2 ativos.', 'Choose at least 2 assets.'));
    const { rows, freq, perYear } = align(on), dates = rows.map(r => r.date), rf = await riskFree(dates, perYear), own = on.map(k => (String(st.w[k] || '').trim() ? number(st.w[k]) : 0)), cap = number(st.cap) / 100;
    if (!own.every(v => v >= 0)) throw new Error(L('Os seus pesos precisam ser números sem sinal negativo.', 'Your weights must be numbers with no negative sign.'));
    const r = await analyze('carteira', { cap, rf: rf.reduce((a, b) => a + b, 0) / rf.length, perYear, train: 0.7, ...(own.some(v => v > 0) ? { weights: own } : {}) }, { matrix: rows.map(v => v.values) });
    return { r, dates: dates.slice(1), freq, names: on.map(name), own };
  },
  async evento() {
    if (st.x === st.y) throw new Error(L('Escolha um ativo e um índice diferentes.', 'Choose a different asset and index.'));
    const { rows, freq } = align([st.y, st.x]); if (freq !== 'd') throw new Error(L('O estudo de evento precisa de preços diários.', 'The event study needs daily prices.'));
    // sem conta há limite de linhas: vão só as datas que a conta usa
    const [pre, post, est, gap] = ['pre', 'post', 'est', 'gap'].map(k => number(st[k])), at = rows.findIndex(r => r.date >= st.date), cut = at < 0 || ![pre, post, est, gap].every(Number.isInteger) ? rows : rows.slice(Math.max(0, at - pre - est - gap - 1), at + post + 1);
    const r = await analyze('evento', { date: st.date, pre, post, est, gap }, { ys: cut.map(v => v.values[0]), xs: cut.map(v => v.values[1]), labels: cut.map(v => v.date) });
    return { r, a: name(st.y), m: name(st.x) };
  },
};
const LABEL = () => ({ minvar: L('Menor risco', 'Lowest risk'), top: L('Maior Sharpe', 'Highest Sharpe'), equal: L('Pesos iguais', 'Equal weights'), own: L('Minha carteira', 'My portfolio') });
const INK = { minvar: C.y, top: C.acc2, equal: '#4FC3F7', own: C.acc };
const VIEW = {
  capm({ r, dates, freq, a, m }) {
    const A = esc(a), M = esc(m), mov = r.ci_beta[0] > 1 ? L('mais que o mercado', 'more than the market') : r.ci_beta[1] < 1 ? L('menos que o mercado', 'less than the market') : L('parecido com o mercado', 'about as much as the market'), roll = r.rolling.filter(Boolean).map(v => v[0]);
    $('fin-out').innerHTML = plain([L(`Quando ${M} sobe 1%, <b>${A}</b> sobe ${two(r.beta)}%, em média: ${mov}.`, `When ${M} rises 1%, <b>${A}</b> rises ${two(r.beta)}% on average: ${mov}.`).replace(/(sobe|rises) (-|−)([\d.,]+)%/, (_, v, s, q) => (v === 'sobe' ? `cai ${q}%` : `falls ${q}%`)),
      r.p_alpha < 0.05 ? L(`Rendeu ${pct(r.alpha_year)} ao ano ${r.alpha > 0 ? 'além' : 'em relação'} ao que o risco de mercado explica. Evidência estatística a 5%.`, `It returned ${pct(r.alpha_year)} a year ${r.alpha > 0 ? 'beyond' : 'relative to'} what market risk explains. Statistical evidence at 5%.`) : L('Sem evidência de retorno além do que o risco de mercado explica (alfa).', 'No evidence of return beyond what market risk explains (alpha).'),
      L(`O mercado explica ${pct(r.r2, 0)} da oscilação do ativo. O resto é próprio dele.`, `The market explains ${pct(r.r2, 0)} of the asset's variation. The rest is its own.`), roll.length > 1 && L(`O beta móvel foi de ${two(Math.min(...roll))} a ${two(Math.max(...roll))} no período.`, `The rolling beta ranged from ${two(Math.min(...roll))} to ${two(Math.max(...roll))}.`)])
      + card(`📐 ${A} × ${M}`, `<div class="metrics-grid">${metric(two(r.beta), 'Beta', 'metric-x')}${metric(pct(r.alpha_year), L('Alfa ao ano', 'Yearly alpha'), 'metric-y')}${metric(two(r.r2), 'R²')}${metric(pct(r.vol_asset), L('Volatilidade ao ano', 'Yearly volatility'), 'metric-g')}${metric(pct(rfYear(r)), L('Livre de risco ao ano', 'Yearly risk-free'))}${metric(r.n, noun(freq))}</div>
        ${table(['', L('Estimativa', 'Estimate'), L('Erro-padrão', 'Std. error'), L('IC 95%', '95% CI'), L('p-valor', 'p-value')], [['Beta', fmt(r.beta), fmt(r.se_beta), `[${two(r.ci_beta[0])}; ${two(r.ci_beta[1])}]`, `${fmtP(r.p_beta1)} (beta = 1)`], [L('Alfa ao ano', 'Yearly alpha'), pct(r.alpha_year, 2), pct(r.se_alpha * r.perYear, 2), `[${pct(r.ci_alpha_year[0])}; ${pct(r.ci_alpha_year[1])}]`, `${fmtP(r.p_alpha)} (${L('alfa', 'alpha')} = 0)`]])}${canvas('fin-c1')}`)
      + (roll.length > 1 ? card(`🌊 ${L('Beta móvel', 'Rolling beta')}`, `<p class="base-msg" style="margin:0 0 10px">${L(`Cada ponto usa os ${r.window} ${noun(freq)} anteriores. A faixa é o intervalo de 95%.`, `Each point uses the previous ${r.window} ${noun(freq)}. The band is the 95% interval.`)}</p>${canvas('fin-c2')}`) : '')
      + `<div class="card">${foot(L(`Retornos acima da taxa livre de risco, com erros robustos (${r.seType.toUpperCase()}).`, `Returns above the risk-free rate, with robust errors (${r.seType.toUpperCase()}).`))}</div>`;
    const lo = r.x.reduce((p, v) => Math.min(p, v), Infinity), hi = r.x.reduce((p, v) => Math.max(p, v), -Infinity);
    draw('fin-c1', [{ type: 'scatter', label: L('Dados', 'Data'), data: r.x.map((x, i) => ({ x, y: r.y[i] })), backgroundColor: C.scatter, pointRadius: r.n > 400 ? 2 : 3.5 }, { type: 'line', label: `Beta ${two(r.beta)}`, data: [lo, hi].map(x => ({ x, y: r.alpha + r.beta * x })), borderColor: C.y, borderWidth: 2, pointRadius: 0 }], { x: `${m} (${L('excesso de retorno', 'excess return')})`, y: a, xfmt: asPct, yfmt: asPct, tooltip: { title: i => (i[0].datasetIndex ? '' : show(dates[i[0].dataIndex])), label: i => `${asPct(i.parsed.x)} → ${asPct(i.parsed.y)}` } });
    if (roll.length > 1) { const at = (k, q) => r.rolling.map((v, i) => v && { x: i + r.window - 1, y: v[q] }).filter(Boolean); draw('fin-c2', [{ label: '', data: at(0, 2), borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: 'rgba(124,131,253,.18)' }, { label: '', data: at(0, 1), borderWidth: 0, pointRadius: 0 }, { label: 'Beta', data: at(0, 0), borderColor: C.x, borderWidth: 2, pointRadius: 0 }, { label: 'Beta = 1', data: [{ x: r.window - 1, y: 1 }, { x: r.n - 1, y: 1 }], borderColor: tickColor(), borderDash: [5, 4], borderWidth: 1, pointRadius: 0 }], { labels: dates, span: [r.window - 1, r.n - 1], y: 'Beta', tooltip: { ...dated(dates), label: i => (i.dataset.label === 'Beta' ? `Beta ${two(i.parsed.y)}` : null) } }); }
  },
  carteira({ r, dates, freq, names: N }) {
    const T = LABEL(), keys = Object.keys(r.picks), P = r.picks, best = P.top || P.minvar, big = best.w.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]).filter(v => v[0] > 0.005).slice(0, 3), t = r.test, win = t && Object.entries(t.picks).sort((a, b) => b[1].after.sharpe - a[1].after.sharpe)[0];
    $('fin-out').innerHTML = plain([P.top ? L(`A melhor relação entre retorno e risco no período: ${big.map(([w, i]) => `<b>${esc(N[i])}</b> ${pct(w, 0)}`).join(', ')}.`, `The best return for the risk in the period: ${big.map(([w, i]) => `<b>${esc(N[i])}</b> ${pct(w, 0)}`).join(', ')}.`) : L('Nenhuma combinação rendeu mais que a taxa livre de risco no período. Só a de menor risco faz sentido.', 'No combination beat the risk-free rate in the period. Only the lowest-risk one makes sense.'),
      L(`A de menor risco oscila ${pct(P.minvar.vol)} ao ano, contra ${pct(P.equal.vol)} com pesos iguais.`, `The lowest-risk one varies ${pct(P.minvar.vol)} a year, against ${pct(P.equal.vol)} with equal weights.`), P.own && L(`A sua carteira: retorno de ${pct(P.own.ret)} e oscilação de ${pct(P.own.vol)} ao ano.`, `Your portfolio: ${pct(P.own.ret)} return and ${pct(P.own.vol)} volatility a year.`),
      t && L(`Fora da amostra, quem teve o melhor Sharpe foi: ${T[win[0]].toLowerCase()}.`, `Out of sample, the best Sharpe was: ${T[win[0]].toLowerCase()}.`)])
      + card(`🥧 ${L('Fronteira eficiente', 'Efficient frontier')}`, `${canvas('fin-c1', 340)}${table(['', L('Retorno ao ano', 'Yearly return'), L('Volatilidade ao ano', 'Yearly volatility'), 'Sharpe'], [...keys.map(k => [`<b>${T[k]}</b>`, pct(P[k].ret), pct(P[k].vol), two(P[k].sharpe)]), ...r.assets.map((s, i) => [esc(N[i]), pct(s.ret), pct(s.vol), two(s.sharpe)])])}`)
      + card(`⚖️ ${L('Pesos', 'Weights')}`, `${canvas('fin-c2', Math.max(220, 60 + 18 * keys.length * N.length / 1.6))}${table(['', ...keys.map(k => T[k])], N.map((n, i) => [esc(n), ...keys.map(k => pct(P[k].w[i]))]))}`)
      + (t ? card(`🔭 ${L('Teste fora da amostra', 'Out-of-sample test')}`, `<p class="base-msg" style="margin:0 0 10px">${L(`Os pesos saem dos primeiros ${t.cut} ${noun(freq)} e são medidos nos ${t.n} seguintes. É o teste mais honesto: a carteira ótima do passado costuma perder força.`, `Weights come from the first ${t.cut} ${noun(freq)} and are measured on the next ${t.n}. This is the most honest test: the optimal past portfolio usually weakens.`)}</p>${canvas('fin-c3')}${table(['', L('Sharpe antes', 'Sharpe before'), L('Sharpe depois', 'Sharpe after'), L('Retorno depois', 'Return after'), L('Volatilidade depois', 'Volatility after')], Object.entries(t.picks).map(([k, p]) => [T[k], two(p.before.sharpe), two(p.after.sharpe), pct(p.after.ret), pct(p.after.vol)]))}`) : `<div class="card"><p class="base-msg">${L('Poucos dados para o teste fora da amostra.', 'Too little data for the out-of-sample test.')}</p></div>`)
      + `<div class="card">${foot(L(`${r.n} ${noun(freq)}. Livre de risco: ${pct(rfYear(r))} ao ano. Pesos refeitos a cada período, sem custos nem impostos. Os retornos médios são incertos: trate os pesos como referência.`, `${r.n} ${noun(freq)}. Risk-free: ${pct(rfYear(r))} a year. Weights reset every period, with no costs or taxes. Average returns are uncertain: treat the weights as a reference.`))}</div>`;
    const dot = (k, x, y) => ({ type: 'scatter', label: k, data: [{ x, y }] });
    draw('fin-c1', [{ label: L('Fronteira', 'Frontier'), data: r.frontier.map(([x, y]) => ({ x, y })), borderColor: C.x, borderWidth: 2.5, pointRadius: 0, tension: 0 }, { type: 'scatter', label: L('Ativos', 'Assets'), data: r.assets.map(s => ({ x: s.vol, y: s.ret })), backgroundColor: tickColor(), pointRadius: 4 }, ...keys.map(k => ({ ...dot(T[k], P[k].vol, P[k].ret), backgroundColor: INK[k], pointRadius: 7, pointStyle: 'rectRot' }))],
      { x: L('Volatilidade ao ano', 'Yearly volatility'), y: L('Retorno ao ano', 'Yearly return'), xfmt: asPct, yfmt: asPct, tooltip: { title: () => '', label: i => `${i.datasetIndex === 1 ? N[i.dataIndex] : i.dataset.label}: ${asPct(i.parsed.y)} · ${asPct(i.parsed.x)}` } });
    draw('fin-c2', keys.map(k => ({ label: T[k], data: P[k].w, backgroundColor: INK[k] })), { type: 'bar', horizontal: true, cats: N.map(n => (n.length > 18 ? n.slice(0, 17) + '…' : n)), xfmt: asPct, tooltip: { label: i => `${i.dataset.label}: ${pct(i.parsed.x)}` } });
    if (t) { const d = dates.slice(t.cut - 1); draw('fin-c3', Object.entries(t.picks).map(([k, p]) => ({ label: T[k], data: p.path.map((y, x) => ({ x, y })), borderColor: INK[k], borderWidth: 2, pointRadius: 0 })), { labels: d, span: [0, d.length - 1], y: L('Base 100', 'Base 100'), tooltip: { ...dated(d), label: i => `${i.dataset.label}: ${two(i.parsed.y)}` } }); }
  },
  evento({ r, a }) {
    const f = r.windows[0], z = r.windows.find(w => !w.lo && !w.hi) || f, A = esc(a), say = w => (w.p < 0.05 ? L('Difícil de explicar pelo acaso.', 'Hard to explain by chance.') : L('Pode ser só oscilação normal.', 'It may be just normal variation.')), win = w => (w.lo === w.hi ? L(`dia ${w.lo}`, `day ${w.lo}`) : L(`${w.lo} a ${w.hi}`, `${w.lo} to ${w.hi}`));
    $('fin-out').innerHTML = plain([L(`No dia do evento, <b>${A}</b> rendeu ${pct(z.car)} ${z.car < 0 ? 'abaixo' : 'acima'} do esperado. ${say(z)}`, `On the event day, <b>${A}</b> returned ${pct(z.car)} ${z.car < 0 ? 'below' : 'above'} expectations. ${say(z)}`).replace(/-(?=[\d.,]+% (abaixo|below))/, ''), L(`Na janela de ${win(f)}, o acumulado foi ${pct(f.car)}. ${say(f)}`, `Over days ${win(f)}, the total was ${pct(f.car)}. ${say(f)}`), r.moved && L(`Não houve pregão em ${show(st.date)}: vale ${show(r.event)}.`, `There was no trading on ${show(st.date)}: ${show(r.event)} is used.`)])
      + card(`📣 ${L('Retorno anormal acumulado', 'Cumulative abnormal return')}`, `<p class="base-msg" style="margin:0 0 10px">${L('Diferença entre o retorno do ativo e o que o mercado faria prever. Dia 0 é o evento; a faixa é o intervalo de 95%.', 'Difference between the asset return and what the market would predict. Day 0 is the event; the band is the 95% interval.')}</p>${canvas('fin-c1', 320)}${table([L('Janela (dias)', 'Window (days)'), L('Acumulado', 'Cumulative'), L('IC 95%', '95% CI'), 't', L('p-valor', 'p-value')], r.windows.map(w => [win(w), pct(w.car, 2), `[${pct(w.ci[0])}; ${pct(w.ci[1])}]`, two(w.t), fmtP(w.p)]))}`)
      + card(`📅 ${L('Dia a dia', 'Day by day')}`, table([L('Dia', 'Day'), L('Data', 'Date'), L('Ativo', 'Asset'), L('Índice', 'Index'), L('Anormal', 'Abnormal'), L('p-valor', 'p-value'), L('Acumulado', 'Cumulative')], r.rows.map(v => [v.t, show(v.date), pct(v.ret, 2), pct(v.index, 2), v.p < 0.05 ? `<b>${pct(v.ar, 2)}</b>` : pct(v.ar, 2), fmtP(v.p), pct(v.car, 2)])))
      + `<div class="card">${foot(L(`Normal estimado de ${show(r.est_from)} a ${show(r.est_to)}: beta ${two(r.beta)}, R² ${two(r.r2)}. Uma empresa só dá um teste fraco: notícias do mesmo dia entram na conta, e reação antecipada pode ficar fora da janela.`, `Normal estimated from ${show(r.est_from)} to ${show(r.est_to)}: beta ${two(r.beta)}, R² ${two(r.r2)}. A single company gives a weak test: other news on the same day is included, and early reactions may fall outside the window.`))}<div class="base-row"><button type="button" class="btn-ghost" onclick="segGo('antitruste')">${L('É uma fusão? Abrir o Antitruste', 'Is it a merger? Open Antitrust')}</button></div></div>`;
    const line = k => r.rows.map(v => ({ x: v.t, y: v[k] }));
    draw('fin-c1', [{ label: '', data: line('car_hi'), borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: 'rgba(124,131,253,.18)' }, { label: '', data: line('car_lo'), borderWidth: 0, pointRadius: 0 }, { label: L('Acumulado', 'Cumulative'), data: line('car'), borderColor: C.x, borderWidth: 2.5, pointRadius: 3 }, { type: 'bar', label: L('Anormal do dia', 'Abnormal on the day'), data: line('ar'), backgroundColor: 'rgba(0,212,160,.55)', barThickness: Math.min(16, 260 / r.rows.length) }],
      { span: [-r.pre - 0.5, r.post + 0.5], xfmt: v => (Number.isInteger(v) ? v : ''), x: L('Dias em relação ao evento', 'Days relative to the event'), yfmt: asPct, tooltip: { title: i => show(r.rows[i[0].dataIndex].date), label: i => (i.dataset.label ? `${i.dataset.label}: ${pct(i.parsed.y, 2)}` : null) } });
  },
};
async function calculate(b) {
  clear(); const turn = busy, tab = st.tab; b.disabled = true; $('fin-out').innerHTML = `<div class="card"><p class="base-msg">${L('Calculando…', 'Calculating…')}</p></div>`;
  try {
    const got = await RUN[tab](); if (turn !== busy) return;
    last = { tab, ...got }; VIEW[tab](last);
    const o = $('fin-out'); scrollTo({ top: scrollY + o.getBoundingClientRect().top - 70, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  } catch (e) { if (turn === busy) { $('fin-out').innerHTML = ''; showToast(e.message, 'err'); } } finally { b.disabled = false; }
}

/* ───────── Excel ───────── */
const SHEETS = {
  capm: ({ r, dates, a, m }) => [['CAPM', [[L('Medida', 'Measure'), L('Valor', 'Value')], [L('Ativo', 'Asset'), a], [L('Índice', 'Index'), m], ['Beta', r.beta], [L('Erro-padrão do beta', 'Beta std. error'), r.se_beta], [L('Beta, IC 95% inferior', 'Beta, 95% CI low'), r.ci_beta[0]], [L('Beta, IC 95% superior', 'Beta, 95% CI high'), r.ci_beta[1]], [L('p-valor (beta = 1)', 'p-value (beta = 1)'), r.p_beta1], [L('Alfa ao ano', 'Yearly alpha'), r.alpha_year], [L('p-valor (alfa = 0)', 'p-value (alpha = 0)'), r.p_alpha], ['R²', r.r2], [L('Volatilidade ao ano', 'Yearly volatility'), r.vol_asset], [L('Livre de risco ao ano', 'Yearly risk-free'), rfYear(r)], [L('Períodos', 'Periods'), r.n], [PAST(), '']]],
    [L('Retornos', 'Returns'), [[L('Data', 'Date'), `${m} (${L('excesso', 'excess')})`, `${a} (${L('excesso', 'excess')})`, L('Beta móvel', 'Rolling beta'), L('IC inferior', 'CI low'), L('IC superior', 'CI high')], ...dates.map((d, i) => [d, r.x[i], r.y[i], ...(r.rolling[i - r.window + 1] || ['', '', ''])])]]],
  carteira: ({ r, dates, names: N }) => { const T = LABEL(), k = Object.keys(r.picks), t = r.test; return [[L('Carteiras', 'Portfolios'), [['', ...k.map(x => T[x])], [L('Retorno ao ano', 'Yearly return'), ...k.map(x => r.picks[x].ret)], [L('Volatilidade ao ano', 'Yearly volatility'), ...k.map(x => r.picks[x].vol)], ['Sharpe', ...k.map(x => r.picks[x].sharpe)], ...N.map((n, i) => [n, ...k.map(x => r.picks[x].w[i])]), [PAST(), ...k.map(() => '')]]],
    [L('Fronteira', 'Frontier'), [[L('Volatilidade', 'Volatility'), L('Retorno', 'Return')], ...r.frontier]], [L('Ativos', 'Assets'), [['', L('Retorno', 'Return'), L('Volatilidade', 'Volatility'), 'Sharpe', ...N], ...r.assets.map((s, i) => [N[i], s.ret, s.vol, s.sharpe, ...r.corr[i]])]],
    ...(t ? [[L('Fora da amostra', 'Out of sample'), [[L('Data', 'Date'), ...Object.keys(t.picks).map(x => T[x])], ...dates.slice(t.cut - 1).map((d, i) => [d, ...Object.values(t.picks).map(p => p.path[i])])]]] : [])]; },
  evento: ({ r, a, m }) => [[L('Janelas', 'Windows'), [[L('De', 'From'), L('Até', 'To'), L('Acumulado', 'Cumulative'), L('Erro-padrão', 'Std. error'), 't', L('p-valor', 'p-value'), L('IC inferior', 'CI low'), L('IC superior', 'CI high')], ...r.windows.map(w => [w.lo, w.hi, w.car, w.se, w.t, w.p, ...w.ci]), [`${a} × ${m}`, r.event, '', '', '', '', '', '']]],
    [L('Dia a dia', 'Day by day'), [[L('Dia', 'Day'), L('Data', 'Date'), a, m, L('Anormal', 'Abnormal'), L('Erro-padrão', 'Std. error'), L('p-valor', 'p-value'), L('Acumulado', 'Cumulative')], ...r.rows.map(v => [v.t, v.date, v.ret, v.index, v.ar, v.se, v.p, v.car])]]],
};
async function excel() {
  if (!last) return; await loadXLSX();
  const wb = XLSX.utils.book_new();
  for (const [title, rows] of SHEETS[last.tab](last)) XLSX.utils.book_append_sheet(wb, buildWS(rows.map((r, i) => r.map((v, j) => (typeof v === 'number' ? cell(v, i % 2 ? XS.even : XS.odd, Number.isInteger(v) ? '0' : '0.0000') : cell(v, i ? (i % 2 ? XS.evenL : XS.oddL) : XS.hPurple)))), rows[0].map((_, j) => (j ? 18 : 26))), title.slice(0, 31));
  XLSX.writeFile(wb, `slope_${last.tab}.xlsx`);
}

export function openFinancas(tab) { window.switchTab('yahoo', $('btn-yahoo')); window.mfSetSource(tab); scrollTo(0, 0); }
export function initFinancas() {
  const root = $('mf-fin-section'), open = () => root.style.display !== 'none' && $('panel-yahoo').classList.contains('active');
  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.fs) { st.src = d.fs; renderFin(); root.querySelector(`[data-fs=${d.fs}]`).focus(); }
    else if (d.fa !== undefined) { const on = ids().includes(d.fa); if (!on && ids().length >= 15) { showToast(L('O limite é de 15 ativos.', 'The limit is 15 assets.'), 'err'); return; } st.off[d.fa] = on; renderFin(); root.querySelector(`[data-fa="${CSS.escape(d.fa)}"]`)?.focus({ preventScroll: true }); }
    else if (d.fgo !== undefined) calculate(b);
    else if (d.fxls !== undefined) excel().catch(x => showToast(x.message, 'err'));
  });
  root.addEventListener('input', e => { const { fk, fw } = e.target.dataset; if (fk) st[fk] = e.target.value; else if (fw) st.w[fw] = e.target.value; if (fk || fw) clear(); });
  root.addEventListener('change', e => { if (e.target.dataset.fk === 'rf') { renderFin(); root.querySelector('[data-fk=rf]').focus({ preventScroll: true }); } });
  document.addEventListener('slope:base', () => { if (open()) renderFin(); });
  window.addEventListener('slope:lang', () => { demo = null; if (open()) renderFin(); });
}
