// "Estudar série", em Meus dados: ajuste sazonal (STL) e quebra estrutural. O cálculo é do servidor (tipos sazonal e quebra).
import { S, addColumn, undoData } from './econometria.js';
import { hasBase } from './base.js';
import { isDate, isId } from './raiox.js';
import { timeline } from '../core/series.js';
import { analyze } from '../services/computeService.js';
import { C, axis, gridColor, legendStyle, tickColor } from '../charts/baseChart.js';
import { showToast } from './notifications.js';
import { dec, esc, fmt, fmtP, L } from '../core/utils.js';

const st = { tab: 'sazonal', col: '', log: 'auto', robust: '1', xs: [], at: '', hac: '1', epoch: -1 };
let charts = [], turn = 0, last = null;
const $ = id => document.getElementById(id), label = c => S.labels?.[c] || c;
const nums = () => S.cols.filter(c => S.types[c] === 'num' && !isDate(c) && !isId(c));
const date = () => S.cols.find(isDate);
const opt = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const field = (t, html, c = '') => `<label class="base-f${c}"><span>${t}</span>${html}</label>`;
const pick = (k, list) => `<select data-ek="${k}">${opt(list, st[k])}</select>`;
const nf = v => (Number.isFinite(v) ? Number(v.toPrecision(5)).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 6 }) : '—');
const iso = d => `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6)}`;
const PER = { m: 12, t: 4, s: 52 };
function when(d, f) { const [y, m, k] = d.split('-'); return f === 'a' ? y : f === 't' ? `${L('T', 'Q')}${Math.floor((m - 1) / 3) + 1}/${y}` : f === 'm' ? `${m}/${y}` : L(`${k}/${m}/${y}`, d); }

// Linhas em ordem de data, sem vazios nas colunas pedidas
function rowsOf(cols) {
  let t; try { t = timeline(S.data[date()]); } catch (e) { throw new Error(e.message === 'repetida' ? L('Há datas repetidas: a base tem várias unidades por data. Escolha uma base com uma linha por data.', 'There are repeated dates: the dataset has several units per date. Use a dataset with one row per date.') : L('A coluna de data tem poucas datas válidas.', 'The date column has too few valid dates.')); }
  const ok = i => cols.every(c => typeof S.data[c][i] === 'number' && Number.isFinite(S.data[c][i])); let o = t.o; while (o.length && !ok(o[0])) o = o.slice(1); while (o.length && !ok(o[o.length - 1])) o = o.slice(0, -1);
  return { o, ok, freq: t.freq, days: o.map(i => iso(t.t[i])), t: t.t };
}
// Mensal e trimestral: nenhum período pode faltar no meio
function noGaps({ o, ok, freq, t }) {
  if (!o.every(ok)) throw new Error(L('A série tem períodos sem valor no meio. O ajuste sazonal precisa de todos.', 'The series has missing periods in the middle. Seasonal adjustment needs them all.'));
  const m = i => Math.floor(t[i] / 10000) * 12 + Math.floor(t[i] / 100) % 100, step = { m: 1, t: 3 }[freq];
  const ms = i => Date.UTC(Math.floor(t[i] / 10000), Math.floor(t[i] / 100) % 100 - 1, t[i] % 100) / 864e5;
  if (o.some((r, k) => k && (step ? m(r) - m(o[k - 1]) !== step : Math.abs(ms(r) - ms(o[k - 1]) - 7) > 3))) throw new Error(L('Faltam períodos no meio da série. O ajuste sazonal precisa de todos.', 'Periods are missing in the middle of the series. Seasonal adjustment needs them all.'));
}

/* ───────── tela ───────── */
const FORM = {
  sazonal: () => field(L('Coluna', 'Column'), pick('col', nums().map(c => [c, label(c)]))) + field(L('Efeito da época do ano', 'Effect of the time of year'), pick('log', [['auto', L('Escolher sozinho', 'Choose automatically')], ['0', L('Soma um valor fixo', 'Adds a fixed amount')], ['1', L('Proporcional ao nível', 'Proportional to the level')]])) + field(L('Valores extremos', 'Extreme values'), pick('robust', [['1', L('Reduzir o peso deles', 'Reduce their weight')], ['0', L('Tratar como os outros', 'Treat like the others')]])),
  quebra: () => field(L('Coluna', 'Column'), pick('col', nums().map(c => [c, label(c)]))) + field(L('Data suspeita (opcional)', 'Suspected date (optional)'), `<input type="date" data-ek="at" value="${esc(st.at)}">`) + field(L('Erros ligados ao período anterior', 'Errors linked to the previous period'), pick('hac', [['1', L('Aceitar (recomendado)', 'Allow (recommended)')], ['0', L('Supor que não há', 'Assume none')]]))
    + (nums().length > 1 ? `<div class="base-f base-wide"><span>${L('Testar a relação com (nenhuma: testa só a média)', 'Test the relationship with (none: tests only the mean)')}</span><div class="base-x">${nums().filter(c => c !== st.col).slice(0, 40).map(c => `<button type="button" class="base-chip${st.xs.includes(c) ? ' on' : ''}" aria-pressed="${st.xs.includes(c)}" data-ex="${esc(c)}">${esc(label(c))}</button>`).join('')}</div></div>` : ''),
};
const WHAT = () => ({ sazonal: L('Separa a tendência do que se repete todo ano, como Natal e safra, e cria a coluna sem esse efeito.', 'Separates the trend from what repeats every year, such as Christmas and harvests, and creates the column without that effect.'), quebra: L('Procura a data em que o comportamento da série mudou: crise, reforma, fusão, mudança de método.', 'Looks for the date when the behavior of the series changed: crisis, reform, merger, change of method.') });
const clear = () => { turn++; charts.forEach(c => c.destroy()); charts = []; last = null; const o = $('est-out'); if (o) o.innerHTML = ''; };
export function drawEstudar(box) {
  if (!box) return; const keep = last; clear();
  const n = hasBase() ? nums() : []; if (!n.length || !date()) { box.innerHTML = ''; return; }
  if (!n.includes(st.col)) st.col = n[0]; st.xs = st.xs.filter(c => n.includes(c) && c !== st.col);
  box.innerHTML = `<div class="card"><div class="card-title">🔬 ${L('Estudar série', 'Study series')}</div><div class="base-x" role="tablist">${[['sazonal', L('Sazonalidade', 'Seasonality')], ['quebra', L('Quebra estrutural', 'Structural break')]].map(([k, t]) => `<button type="button" role="tab" aria-selected="${st.tab === k}" class="base-chip${st.tab === k ? ' on' : ''}" data-et="${k}">${t}</button>`).join('')}</div>
    <p class="base-info">${WHAT()[st.tab]}</p><div class="base-fields">${FORM[st.tab]()}</div><div class="base-row"><button type="button" class="btn-primary" data-ego>${L('Calcular', 'Calculate')}</button></div><div id="est-out" aria-live="polite"></div></div>`;
  if (keep && keep.epoch === S.epoch && keep.rev === S.rev && keep.tab === st.tab) { last = keep; VIEW[keep.tab](keep); } // outra parte da tela mudou: o resultado continua valendo
}
const plain = l => `<div class="interp-box" style="margin-top:14px"><ul class="fin-plain" style="font-size:13.5px">${l.filter(Boolean).map(t => `<li>${t}</li>`).join('')}</ul></div>`;
const canvas = (id, t, h = 260) => `<div class="card-title" style="margin-top:16px;font-size:13px">${t}</div><div class="chart-wrap" style="height:${h}px"><canvas id="${id}"></canvas></div>`;
function draw(id, datasets, { labels, cats, y = '', legend = true, tip } = {}) {
  charts.push(new Chart($(id), { type: cats ? 'bar' : 'line', data: { labels: cats, datasets }, options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: legend ? { ...legendStyle(11), labels: { ...legendStyle(11).labels, filter: i => i.text } } : { display: false }, tooltip: { filter: i => !!i.dataset.label, callbacks: { ...(labels ? { title: i => labels[Math.round(i[0]?.parsed.x)] || '' } : {}), label: tip || (i => `${i.dataset.label}: ${nf(i.parsed.y)}`) } } },
    scales: { x: { ...(cats ? {} : { type: 'linear', min: 0, max: labels.length - 1 }), ticks: { color: tickColor(), font: { size: 10 }, maxTicksLimit: 8, ...(labels ? { callback: v => (Number.isInteger(v) ? labels[v] || '' : '') } : {}) }, grid: { color: gridColor() } }, y: { ...axis(y) } } } }));
}
const line = (name, v, color, o = {}) => ({ label: name, data: v.map((y, x) => ({ x: x + (o.from || 0), y })), borderColor: color, borderWidth: o.w || 2, borderDash: o.dash, pointRadius: 0, pointHitRadius: 6 });
const mark = (x, lo, hi, name) => ({ label: name, data: [{ x, y: lo }, { x, y: hi }], borderColor: C.acc, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, pointHitRadius: 0 });
const range = v => [v.reduce((a, b) => Math.min(a, b), Infinity), v.reduce((a, b) => Math.max(a, b), -Infinity)];

const RUN = {
  async sazonal() {
    const g = rowsOf([st.col]), period = PER[g.freq]; if (!period) throw new Error(L('O ajuste sazonal vale para séries mensais, trimestrais ou semanais.', 'Seasonal adjustment works for monthly, quarterly or weekly series.')); noGaps(g);
    const values = g.o.map(i => S.data[st.col][i]), go = log => analyze('sazonal', { period, log, robust: st.robust === '1' }, { values }), up = values.every(v => v > 0) && values.length >= 3 * period;
    let r; if (st.log !== 'auto') r = await go(st.log === '1'); else { // fica a forma em que o padrão muda menos de um ano para o outro
      const a = await go(false); r = a; if (up) { const b = await go(true), moves = q => { const s = q.season.map(v => (q.log ? Math.log(v) : v)); let d = 0, t = 0; s.forEach((v, i) => { t += v * v; if (i >= period) d += (v - s[i - period]) ** 2; }); return d / (t || 1); }; if (moves(b) < moves(a)) r = b; }
    }
    return { r, g, values, col: st.col };
  },
  async quebra() {
    const cols = [st.col, ...st.xs], g = rowsOf(cols), use = g.o.filter(g.ok), days = use.map(i => iso(g.t[i])), Y = use.map(i => S.data[st.col][i]);
    const at = st.at ? days.findIndex(d => d >= st.at) : null; if (st.at && (at < 1 || st.at < days[0])) throw new Error(L('A data suspeita está fora do período dos dados.', 'The suspected date is outside the data period.'));
    const r = await analyze('quebra', { hac: st.hac === '1', at }, { Y, Xs: st.xs.map(c => use.map(i => S.data[c][i])) });
    return { r, days, Y, freq: g.freq, col: st.col, xs: [...st.xs], gaps: g.o.length - use.length };
  },
};
const VIEW = {
  sazonal({ r, g, values, col }) {
    const n = esc(label(col)), f = r.strength, lab = g.days.map(d => when(d, g.freq)), slot = i => (g.freq === 's' ? Math.min(12, Number(g.days[i].slice(5, 7))) : g.freq === 't' ? Math.floor((Number(g.days[i].slice(5, 7)) - 1) / 3) + 1 : Number(g.days[i].slice(5, 7))), k = g.freq === 't' ? 4 : 12;
    const from = Math.max(0, values.length - 3 * r.period), sum = new Array(k).fill(0), q = new Array(k).fill(0); for (let i = from; i < values.length; i++) { sum[slot(i) - 1] += r.log ? r.season[i] - 1 : r.season[i]; q[slot(i) - 1]++; } // padrão dos 3 últimos anos
    const pat = sum.map((v, i) => (q[i] ? v / q[i] * (r.log ? 100 : 1) : 0)), names = Array.from({ length: k }, (_, i) => (k === 4 ? `${L('T', 'Q')}${i + 1}` : new Date(Date.UTC(2020, i, 15)).toLocaleDateString(document.documentElement.lang, { month: 'short', timeZone: 'UTC' }).replace('.', ''))), hi = pat.indexOf(Math.max(...pat)), lo = pat.indexOf(Math.min(...pat)), show = v => (r.log ? `${v > 0 ? '+' : ''}${dec(v.toFixed(1))}%` : `${v > 0 ? '+' : ''}${nf(v)}`);
    $('est-out').innerHTML = plain([f >= 0.6 ? L(`<b>${n}</b> tem sazonalidade forte (${dec(f.toFixed(2))} de 1).`, `<b>${n}</b> has strong seasonality (${f.toFixed(2)} out of 1).`) : f >= 0.3 ? L(`<b>${n}</b> tem sazonalidade moderada (${dec(f.toFixed(2))} de 1).`, `<b>${n}</b> has moderate seasonality (${f.toFixed(2)} out of 1).`) : L(`<b>${n}</b> quase não tem sazonalidade (${dec(f.toFixed(2))} de 1). O ajuste muda pouco.`, `<b>${n}</b> has almost no seasonality (${f.toFixed(2)} out of 1). The adjustment changes little.`),
      f >= 0.3 && L(`Pico em ${names[hi]} (${show(pat[hi])}) e piso em ${names[lo]} (${show(pat[lo])}), na média dos três últimos anos.`, `Peak in ${names[hi]} (${show(pat[hi])}) and low in ${names[lo]} (${show(pat[lo])}), on average over the last three years.`), f >= 0.3 && (r.log ? L('O efeito cresce com o nível da série.', 'The effect grows with the level of the series.') : L('O efeito é um valor fixo, em qualquer nível.', 'The effect is a fixed amount at any level.'))])
      + canvas('est-1', L('Original, sem sazonalidade e tendência', 'Original, seasonally adjusted and trend'), 300) + canvas('est-2', L(`Efeito de cada ${k === 4 ? 'trimestre' : 'mês'}`, `Effect of each ${k === 4 ? 'quarter' : 'month'}`), 200)
      + `<div class="base-row"><button type="button" class="btn-primary" data-ec="adj">${L('Criar coluna sem sazonalidade', 'Create seasonally adjusted column')}</button><button type="button" class="btn-ghost" data-ec="trend">${L('Criar coluna da tendência', 'Create trend column')}</button></div><p class="base-info">${L('Método STL. O IBGE usa outro (X-13): os números ficam próximos, não iguais. Os últimos meses podem mudar quando entrarem dados novos.', 'STL method. IBGE uses another one (X-13): numbers are close, not equal. The latest months may change when new data comes in.')}</p>`;
    draw('est-1', [line(L('Original', 'Original'), values, C.txt2, { w: 1.2 }), line(L('Sem sazonalidade', 'Seasonally adjusted'), r.adjusted, C.x), line(L('Tendência', 'Trend'), r.trend, C.y, { dash: [6, 4] })], { labels: lab });
    draw('est-2', [{ label: L('Efeito', 'Effect'), data: pat, backgroundColor: pat.map(v => (v < 0 ? C.acc : C.y)) }], { cats: names, legend: false, y: r.log ? '%' : '', tip: i => show(i.parsed.y) });
  },
  quebra({ r, days, Y, freq, col, xs, gaps }) {
    const n = esc(label(col)), s = r.sup, d = when(days[s.at], freq), c = r.cusum, both = s.p < 0.05 && c.p < 0.05, one = s.p < 0.05 || c.p < 0.05, lab = days.map(x => when(x, freq)), X = xs.map(x => esc(label(x))), trend = r.rho > 0.85;
    const m = [r.before, r.after], mean = i => (xs.length ? null : m[i].beta[0]);
    $('est-out').innerHTML = plain([trend && one ? L(`<b>Não dá para afirmar uma quebra.</b> A maior diferença fica por volta de ${d}, mas a série parece ter tendência ou memória longa, e nesse caso o teste acusa quebra que não existe. Teste a variação: crie a coluna em "Preparar série" e volte aqui.`, `<b>A break cannot be confirmed.</b> The largest difference is around ${d}, but the series seems to have a trend or long memory, and in that case the test flags breaks that do not exist. Test the change instead: create the column in "Prepare series" and come back.`) : both ? L(`<b>Quebra clara</b>, por volta de <b>${d}</b>. Os dois testes concordam.`, `<b>Clear break</b>, around <b>${d}</b>. Both tests agree.`) : one ? L(`<b>Sinal de quebra</b>, com data mais provável em <b>${d}</b>, mas só um dos dois testes acusa. Procure um fato que explique a data.`, `<b>Sign of a break</b>, most likely around <b>${d}</b>, but only one of the two tests flags it. Look for an event that explains the date.`) : L('<b>Sem evidência de quebra.</b> A data abaixo é só a de maior diferença.', '<b>No evidence of a break.</b> The date below is just the one with the largest difference.'),
      !xs.length && one && !trend && L(`A média de ${n} foi de ${nf(mean(0))} para ${nf(mean(1))}.`, `The mean of ${n} went from ${nf(mean(0))} to ${nf(mean(1))}.`), xs.length > 0 && one && !trend && L(`O que muda é a relação com ${X.join(', ')}: veja os coeficientes antes e depois.`, `What changes is the relationship with ${X.join(', ')}: see the coefficients before and after.`),
      r.chow && (r.chow.p < 0.05 ? L(`Na data que você indicou (${when(days[r.chow.at], freq)}), há mudança (p ${fmtP(r.chow.p)}).`, `On the date you gave (${when(days[r.chow.at], freq)}), there is a change (p ${fmtP(r.chow.p)}).`) : L(`Na data que você indicou (${when(days[r.chow.at], freq)}), não há evidência de mudança (p ${fmtP(r.chow.p)}).`, `On the date you gave (${when(days[r.chow.at], freq)}), there is no evidence of a change (p ${fmtP(r.chow.p)}).`))])
      + canvas('est-1', xs.length ? L('Série e ajuste antes e depois', 'Series and fit before and after') : L('Série e média antes e depois', 'Series and mean before and after'), 280)
      + `<div class="tbl-wrap"><table class="data-table"><thead><tr><th>${L('Teste', 'Test')}</th><th>${L('Data', 'Date')}</th><th>${L('Estatística', 'Statistic')}</th><th>${L('Limite a 5%', '5% limit')}</th><th>${L('p-valor', 'p-value')}</th></tr></thead><tbody><tr><td>${L('Data desconhecida (sup-Wald)', 'Unknown date (sup-Wald)')}</td><td>${d}</td><td>${fmt(s.stat, 2)}</td><td>${fmt(r.crit, 2)}</td><td>${s.p < 0.001 ? dec('<0.001') : fmtP(s.p)}</td></tr><tr><td>CUSUM</td><td>—</td><td>${fmt(c.max, 2)}</td><td>${fmt(c.crit, 2)}</td><td>${fmtP(c.p)}</td></tr>${r.chow ? `<tr><td>${L('Data indicada (Chow)', 'Given date (Chow)')}</td><td>${when(days[r.chow.at], freq)}</td><td>${fmt(r.chow.stat, 2)}</td><td>—</td><td>${fmtP(r.chow.p)}</td></tr>` : ''}</tbody></table></div>
      ${xs.length ? `<div class="tbl-wrap" style="margin-top:12px"><table class="data-table"><thead><tr><th>${L('Coeficiente', 'Coefficient')}</th><th>${L('Antes', 'Before')}</th><th>${L('Depois', 'After')}</th></tr></thead><tbody>${[L('Intercepto', 'Intercept'), ...X].map((t, j) => `<tr><td>${t}</td><td>${fmt(m[0].beta[j])}</td><td>${fmt(m[1].beta[j])}</td></tr>`).join('')}</tbody></table></div>` : ''}`
      + canvas('est-2', L('CUSUM: erros acumulados de um modelo só', 'CUSUM: cumulative errors of a single model'), 200)
      + `<p class="base-info">${L('Acima do limite, ou fora da faixa, há sinal de mudança. O teste procura uma quebra só, longe das pontas (15% de cada lado), e indica a data provável, não a causa.', 'Above the limit, or outside the band, there is a sign of change. The test looks for a single break, away from the ends (15% on each side), and gives the likely date, not the cause.')}${gaps ? L(` ${gaps} data(s) sem valor ficaram de fora.`, ` ${gaps} date(s) with no value were left out.`) : ''}</p>`;
    const [lo, hi] = range([...Y, ...m[0].fit, ...m[1].fit]);
    draw('est-1', [line(n.length ? label(col) : 'Y', Y, C.x, { w: 1.6 }), line(L('Antes', 'Before'), m[0].fit, C.y, { w: 2.2 }), line(L('Depois', 'After'), m[1].fit, C.acc2, { from: s.at, w: 2.2 }), mark(s.at, lo, hi, L('Data provável', 'Likely date')), ...(r.chow ? [{ ...mark(r.chow.at, lo, hi, L('Data indicada', 'Given date')), borderColor: tickColor() }] : [])], { labels: lab });
    const flat = v => ({ label: '', data: [{ x: 0, y: v }, { x: Y.length - 1, y: v }], borderColor: C.acc, borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0, pointHitRadius: 0 });
    draw('est-2', [line('CUSUM', c.path, C.x), flat(c.crit), flat(-c.crit)], { labels: lab, legend: false });
  },
};
async function calculate(b) {
  clear(); const now = turn, tab = st.tab, key = { epoch: S.epoch, rev: S.rev }; b.disabled = true; $('est-out').innerHTML = `<p class="base-msg">${L('Calculando…', 'Calculating…')}</p>`;
  try { const got = await RUN[tab](); if (now !== turn) return; last = { tab, ...key, ...got }; VIEW[tab](last); } catch (e) { if (now === turn) { $('est-out').innerHTML = ''; showToast(e.message, 'err'); } } finally { b.disabled = false; }
}
function create(kind) {
  const { r, g, col } = last, v = new Array(S.n).fill(null), src = kind === 'adj' ? r.adjusted : r.trend; g.o.forEach((row, i) => { v[row] = src[i]; });
  const undo = undoData(), title = `${label(col)} (${kind === 'adj' ? L('sem sazonalidade', 'seasonally adjusted') : L('tendência', 'trend')})`;
  addColumn(`${col}_${kind === 'adj' ? 'dessaz' : 'tend'}`, title, v);
  showToast(L(`Coluna criada: ${title}.`, `Column created: ${title}.`), 'ok', undo && { label: L('Desfazer', 'Undo'), run: () => { undo(); document.dispatchEvent(new Event('slope:base')); } });
}
export function initEstudar(root) {
  root.addEventListener('change', e => { const k = e.target.dataset.ek; if (!k) return; st[k] = e.target.value; clear(); if (k === 'col') { drawEstudar($('md-est')); root.querySelector('[data-ek=col]').focus({ preventScroll: true }); } });
  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.et) { st.tab = d.et; clear(); drawEstudar($('md-est')); root.querySelector(`[data-et=${d.et}]`).focus({ preventScroll: true }); }
    else if (d.ex) { const on = st.xs.includes(d.ex); if (!on && st.xs.length >= 5) { showToast(L('Use até 5 variáveis no teste de quebra.', 'Use up to 5 variables in the break test.'), 'err'); return; } st.xs = on ? st.xs.filter(c => c !== d.ex) : [...st.xs, d.ex]; clear(); b.classList.toggle('on', !on); b.setAttribute('aria-pressed', String(!on)); }
    else if (d.ego !== undefined) calculate(b);
    else if (d.ec && last) create(d.ec);
  });
}
