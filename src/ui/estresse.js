// Subaba "Estresse" do Risco de Crédito: liga o calote à economia, monta cenários e refaz PD, perda e capital.
// O cálculo roda no servidor (/api/credito/estresse). As séries econômicas são públicas; nenhum dado de cliente é exibido.

import { esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { toNum, isMiss, numReader } from './econometria.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 2) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const sn = (x, d = 1) => (ok(x) ? `${x > 0 ? '+' : ''}${nf(x, d)}`.replace('-', '−') : '–');
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const pf = (p) => (!ok(p) ? '–' : p < 0.001 ? '&lt;0,001' : nf(p, 3));
const money = (x) => (!ok(x) ? '–' : Math.abs(x) >= 1e9 ? `${nf(x / 1e9)} bi` : Math.abs(x) >= 1e6 ? `${nf(x / 1e6)} mi` : int(x));
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const KINDS = { dif: 'variação em 12 meses (p.p.)', cresc: 'crescimento em 12 meses (%)', nivel: 'valor do período' };
const FREQ = { 12: 'mensal', 4: 'trimestral', 1: 'anual' };
const DEFTYPES = { 21082: 'total', 21084: 'pessoas físicas', 21083: 'pessoas jurídicas' };
const MAX_T = 600;

/* ───────── configuração ───────── */
export const stressDefaults = (s) => {
  const o = { mode: 'series', src: '', table: null, target: '', vars: {}, k: 12, lag: 0, custom: {}, multAdv: 1.5, multSev: 2, lgdAdd: 10, bcb: '21082' };
  if (!s || typeof s !== 'object') return o;
  if (s.mode === 'hipotese') o.mode = 'hipotese';
  ['multAdv', 'multSev', 'lgdAdd', 'lag'].forEach((q) => { if (ok(s[q])) o[q] = s[q]; });
  if (FREQ[s.k]) o.k = s.k;
  if (typeof s.src === 'string') o.src = s.src.slice(0, 200);
  if (Object.prototype.hasOwnProperty.call(DEFTYPES, s.bcb)) o.bcb = s.bcb;
  const t = s.table;
  if (t && Array.isArray(t.labels) && Array.isArray(t.cols) && t.labels.length <= MAX_T) {
    o.table = { labels: t.labels.map((v) => String(v).slice(0, 30)), cols: t.cols.filter((c) => c && typeof c.name === 'string' && Array.isArray(c.values)).map((c) => ({ name: c.name.slice(0, 80), values: c.values.map((v) => (ok(v) ? v : null)) })) };
    const names = o.table.cols.map((c) => c.name);
    if (names.includes(s.target)) o.target = s.target;
    Object.entries(s.vars || {}).forEach(([n, k]) => { if (names.includes(n) && KINDS[k]) o.vars[n] = k; });
    Object.entries(s.custom || {}).forEach(([n, v]) => { if (names.includes(n) && ok(v)) o.custom[n] = v; });
  }
  return o;
};

const guessKind = (name) => { const p = plain(name); return /(_|\b)12m|cresc|var(_|iac)/.test(p) && !/calote|inadimpl/.test(p) ? 'nivel' : /ibc|indice|\bpib\b/.test(p) ? 'cresc' : 'dif'; };
const guessFreq = (labels) => { const s = labels[Math.min(1, labels.length - 1)] || ''; if (/[tq]\s*[1-4]|[1-4]\s*[ºo°]?\s*tri/i.test(s)) return 4; return /^\d{4}$/.test(s.trim()) ? 1 : 12; };

// Tabela com período na primeira coluna e séries nas demais
export function stressTable(rows, src, cfg) {
  rows = rows.filter((r) => r && r.some((v) => !isMiss(v)));
  if (rows.length < 12) throw new Error('A tabela precisa de cabeçalho e pelo menos 11 períodos.');
  if (rows.length - 1 > MAX_T) throw new Error(`Máximo de ${MAX_T} períodos.`);
  const body = rows.slice(1), labels = body.map((r, i) => (r[0] instanceof Date ? r[0].toISOString().slice(0, 7) : isMiss(r[0]) ? String(i + 1) : String(r[0]).trim()));
  const used = new Set(), cols = rows[0].slice(1).map((h, j) => {
    let name = String(h ?? '').trim().slice(0, 60) || `série ${j + 1}`; while (used.has(name)) name += "'"; used.add(name);
    const read = numReader(body.map((r) => r[j + 1])); return { name, values: body.map((r) => { const v = isMiss(r[j + 1]) ? NaN : read(r[j + 1]); return ok(v) ? v : null; }) };
  }).filter((c) => c.values.filter((v) => v !== null).length > 10);
  if (cols.length < 2) throw new Error('São necessárias a série de calote e ao menos uma série econômica, com números.');
  const target = (cols.find((c) => /calote|inadimpl|default|perda|npl/.test(plain(c.name))) || cols[0]).name;
  const vars = {}; cols.filter((c) => c.name !== target).slice(0, 4).forEach((c) => { vars[c.name] = guessKind(c.name); });
  return { ...cfg, mode: 'series', src, table: { labels, cols }, target, vars, k: guessFreq(labels), lag: 0, custom: {} };
}

// Séries mensais do Banco Central (SGS), alinhadas por mês. fetchSgs(código, de, até) → [[data, valor], ...]
export async function bcbTable(fetchSgs, cfg, now = new Date()) {
  const pad = (v) => String(v).padStart(2, '0'), to = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
  const list = [[cfg.bcb, `inadimplencia (${DEFTYPES[cfg.bcb]})`], ['24369', 'desemprego'], ['4189', 'juros Selic'], ['24364', 'IBC-Br (atividade)']];
  const got = await Promise.all(list.map(([c]) => fetchSgs(c, '01/03/2011', to)));
  const maps = got.map((rows, i) => { const m = new Map(); rows.forEach(([d, v]) => { const q = String(d).match(/^\d{2}\/(\d{2})\/(\d{4})$/), x = toNum(v); if (q && ok(x)) m.set(`${q[2]}-${q[1]}`, x); }); if (m.size < 24) throw new Error(`A série ${list[i][0]} veio vazia ou incompleta.`); return m; });
  const months = [...maps[0].keys()].sort();
  const out = stressTable([['mês', ...list.map((l) => l[1])], ...months.map((m) => [m, ...maps.map((q) => q.get(m) ?? null)])], `Banco Central do Brasil, SGS ${list.map((l) => l[0]).join(', ')}`, cfg);
  out.vars = { desemprego: 'dif', 'juros Selic': 'dif', 'IBC-Br (atividade)': 'cresc' }; out.k = 12;
  return out;
}

export function stressParams(root, cur) {
  const o = { ...cur, vars: { ...cur.vars }, custom: {} }, q = (s) => root.querySelector(s);
  const num = (s, l, lo, hi) => { const e = q(s); if (!e) return undefined; const v = toNum(e.value); if (!(v >= lo && v <= hi)) throw new Error(`${l}: informe um valor de ${nf(lo, 0)} a ${nf(hi, 0)}.`); return v; };
  const set = (k, v) => { if (v !== undefined) o[k] = v; };
  set('lgdAdd', num('[data-st="lgdAdd"]', 'Acréscimo da LGD', 0, 100));
  set('multAdv', num('[data-st="multAdv"]', 'Multiplicador adverso', 1, 20)); set('multSev', num('[data-st="multSev"]', 'Multiplicador severo', 1, 20));
  root.querySelectorAll('[data-stc]').forEach((e) => { if (e.value.trim() === '') return; const v = toNum(e.value.replace('−', '-')); if (!ok(v)) throw new Error(`Valor inválido em "${e.dataset.stc}".`); o.custom[e.dataset.stc] = v; });
  return o;
}

export function stressRequest(el, cfg, cap) {
  const at = (a) => el.idx.map((i) => a[i]), dados = { pd: el.pd, lgd: el.lgd, ead: el.ead, y: at(el.y), isTest: at(el.isTest), group: at(el.group) };
  const params = { mode: cfg.mode, lgdAdd: cfg.lgdAdd / 100, rhoMode: cap.rhoMode, rho: cap.rho / 100, conf: cap.conf, implied: el.recalibration === 1 };
  if (cfg.mode === 'hipotese') return { dados, params: { ...params, multAdv: cfg.multAdv, multSev: cfg.multSev } };
  if (!cfg.table) throw new Error('Carregue as séries ou use o modo por hipótese.');
  const names = Object.keys(cfg.vars), col = (n) => cfg.table.cols.find((c) => c.name === n);
  if (!names.length) throw new Error('Marque ao menos uma série econômica.');
  const filled = names.filter((n) => ok(cfg.custom[n]));
  if (filled.length && filled.length < names.length) throw new Error('No cenário próprio, preencha todas as séries marcadas ou nenhuma.');
  dados.series = { labels: cfg.table.labels, y: col(cfg.target).values, x: names.map((n) => ({ name: n, kind: cfg.vars[n], values: col(n).values })) };
  return { dados, params: { ...params, k: cfg.k, lag: cfg.lag, ...(filled.length ? { custom: names.map((n) => cfg.custom[n]) } : {}) } };
}

/* ───────── tela ───────── */
const unit = (k) => (k === 'nivel' ? '' : k === 'cresc' ? '%' : ' p.p.');
const opt = (v, cur, t) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`;
const dec = (v) => String(v).replace('.', ',');

function seriesForm(c) {
  const t = c.table;
  const src = `<div class="eco-row"><button class="btn-ghost" data-act="st-bcb">Buscar no Banco Central</button>
      <label class="f" style="min-width:170px">Inadimplência de<select data-st="bcb">${Object.entries(DEFTYPES).map(([k, l]) => opt(k, c.bcb, l)).join('')}</select></label>
      <button class="btn-ghost" data-act="st-us">Usar séries dos EUA (SBA)</button><button class="btn-ghost" data-act="st-file">Importar Excel ou CSV</button><input type="file" id="st-file" accept=".xlsx,.xls,.csv,.txt" style="display:none"></div>
    <div class="eco-note">Arquivo próprio: período na primeira coluna, depois calote em % e as séries econômicas.</div>`;
  if (!t) return src;
  return `${src}<div class="eco-note" style="margin:10px 0"><b>${int(t.labels.length)} períodos</b>, de ${esc(t.labels[0])} a ${esc(t.labels[t.labels.length - 1])}. Fonte: ${esc(c.src)}.</div>
    <div class="eco-grid2"><label class="f">Série de calote<select data-st="target">${t.cols.map((q) => opt(q.name, c.target, q.name)).join('')}</select></label>
      <label class="f">Frequência<select data-st="k">${Object.entries(FREQ).map(([k, l]) => opt(k, c.k, l)).join('')}</select></label>
      <label class="f">Defasagem do efeito<select data-st="lag">${[0, ...(c.k === 12 ? [3, 6, 9, 12] : c.k === 4 ? [1, 2, 3, 4] : [1])].map((l) => opt(l, c.lag, l ? `${l} ${{ 12: 'meses', 4: l > 1 ? 'trimestres' : 'trimestre', 1: 'ano' }[c.k]}` : 'nenhuma')).join('')}</select></label></div>
    <h4 class="eco-h">Séries econômicas</h4>
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Usar</th><th>Série</th><th>Como entra</th><th>Cenário próprio (opcional)</th></tr></thead><tbody>
    ${t.cols.filter((q) => q.name !== c.target).map((q) => { const on = !!c.vars[q.name]; return `<tr><td><input type="checkbox" data-stv="${esc(q.name)}" aria-label="Usar ${esc(q.name)}"${on ? ' checked' : ''}></td><td>${esc(q.name)}</td>
      <td>${on ? `<select data-stk="${esc(q.name)}" aria-label="Transformação de ${esc(q.name)}">${Object.entries(KINDS).map(([k, l]) => opt(k, c.vars[q.name], l)).join('')}</select>` : '–'}</td>
      <td>${on ? `<input type="text" inputmode="decimal" style="width:90px" data-stc="${esc(q.name)}" aria-label="Valor de ${esc(q.name)} no cenário próprio" value="${ok(c.custom[q.name]) ? dec(c.custom[q.name]) : ''}">${unit(c.vars[q.name])}` : '–'}</td></tr>`; }).join('')}</tbody></table></div>`;
}

const xText = (link, x) => arr(link && link.vars).map((v, j) => `${v.name}: ${v.kind === 'nivel' ? nf(x[j], 1).replace('-', '−') : sn(x[j]) + unit(v.kind)}`).join('; ');

// Choque severo comparado ao que faltou à PD no teste (em log-chance)
const coverText = (im) => (!(im.shift > 0.02) || !ok(im.cover) ? '' : im.cover >= 1 ? ' O cenário severo cobre essa diferença.' : ` O cenário severo cobre só ${pc(im.cover, 0)} da diferença; o resto veio de outros fatores.`);

function resultCards(st, live) {
  const L = st.link, S = arr(st.scenarios), b = st.base, sev = S.find((s) => s.key === 'sev'), own = S.find((s) => s.key === 'own'), adv = S.find((s) => s.key === 'adv'), im = st.implied, up = own || sev;
  const cols = [{ name: 'Normal', ...b }, ...S], row = (l, f) => `<tr><td>${l}</td>${cols.map((s) => `<td>${f(s)}</td>`).join('')}</tr>`;
  const vs = (s, k) => (s === cols[0] || !b[k] ? '' : ` <span style="color:var(--txt2)">(${s[k] / b[k] >= 1 ? '+' : ''}${nf(100 * (s[k] / b[k] - 1), 0).replace('-', '−')}%)</span>`);
  const read = [];
  if (up) read.push(`${up === own ? 'No cenário próprio' : `No cenário severo${L ? ` (${esc(L.worst.label)})` : ''}`}${L ? `, com ${esc(xText(L, up.x))}` : ''}, a PD média vai de ${pc(b.pd)} para <b>${pc(up.pd)}</b>.`, `A perda esperada vai de ${money(b.el)} para <b>${money(up.el)}</b>. O capital vai de ${money(b.ul)} para ${money(up.ul)}.`);
  if (up && up.lo) read.push(`Pela incerteza do elo com a economia, a PD média desse cenário fica entre ${pc(up.lo.pd)} e ${pc(up.hi.pd)} (IC 95%).`);
  if (up && ok(up.percentile)) read.push(up.percentile > 0.9999 ? 'Pela correlação adotada, um choque assim é quase impossível: a correlação pode estar baixa demais.' : `Pela correlação adotada, só ${pc(1 - up.percentile, up.percentile > 0.99 ? 2 : 0)} dos anos seriam piores que esse.`);
  if (im) read.push(im.shift > 0 ? `No teste, a PD prevista era ${pc(im.pd)} e ocorreram <b>${pc(im.rate)}</b>.${coverText(im)}` : `No teste, ocorreram ${pc(im.rate)} de calotes, abaixo da PD prevista (${pc(im.pd)}).`);
  const B = arr(st.bands);
  return `${card('🧯', 'Resultado por cenário', `
    ${up ? `<div class="eco-kpis">${kpi('Perda esperada no cenário', `<b style="display:inline;font-size:20px;color:var(--txt)">${money(up.el)}</b>`, `${nf(up.el / b.el, 1)}× a normal`)}${kpi('PD média', pc(up.pd), `normal: ${pc(b.pd)}`)}${kpi('Perda total (esperada + capital)', money(up.total), `${pc(up.total / st.ead)} da exposição`)}</div>` : ''}
    <ul class="cr-read">${read.map((q) => `<li>${q}</li>`).join('')}</ul>
    ${arr(st.warnings).map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="cr-chart"><canvas id="st-ch" role="img" aria-label="Perda esperada e capital por cenário"></canvas></div>
    <div class="eco-scroll" style="max-height:none;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Medida</th>${cols.map((s) => `<th>${esc(s.name)}</th>`).join('')}</tr></thead><tbody>
      ${arr(L && L.vars).map((v, j) => row(`${esc(v.name)}${v.kind === 'nivel' ? '' : v.kind === 'cresc' ? ', 12 meses' : ', var. 12 meses'}`, (s) => (s === cols[0] ? nf(v.ref, 1).replace('-', '−') : s.x ? nf(s.x[j], 1).replace('-', '−') : '–'))).join('')}
      ${row('PD média', (s) => pc(s.pd))}${S.some((s) => s.lo) ? row('IC 95% da PD', (s) => (s.lo ? `${pc(s.lo.pd)} a ${pc(s.hi.pd)}` : '–')) : ''}${row('Acréscimo da LGD', (s) => (s.lgdAdd ? `+${nf(100 * s.lgdAdd, 0)} p.p.` : '–'))}
      ${row('<b>Perda esperada</b>', (s) => `<b>${money(s.el)}</b>${vs(s, 'el')}`)}${row('% da exposição', (s) => pc(s.elRate, 2))}${row('Perda inesperada (capital)', (s) => `${money(s.ul)}${vs(s, 'ul')}`)}${row('Perda total', (s) => money(s.total))}</tbody></table></div>
    <div class="eco-note">Adverso: metade do severo. ${L ? 'Severo: o período da amostra com maior efeito sobre o calote.' : ''}${im ? ' "Ocorrido no teste": choque que levaria a PD ao calote observado.' : ''}</div>
    <div class="eco-note">Capital pela fórmula de Vasicek, com a correlação e a confiança da aba 6 (${pc((st.params || {}).conf)}).</div>`)}
  ${L ? card('📉', 'Elo entre a economia e o calote', `
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Série</th><th>Efeito no calote de +1</th><th>Coeficiente</th><th>Erro-padrão</th><th>p-valor</th></tr></thead><tbody>
    ${arr(L.vars).map((v) => `<tr><td>${esc(v.name)}</td><td>${sn(100 * (Math.exp(v.b) - 1), 0)}% na chance</td><td>${nf(v.b, 3).replace('-', '−')}</td><td>${nf(v.se, 3)}</td><td>${pf(v.p)}</td></tr>`).join('')}</tbody></table></div>
    <div class="cr-chart" style="margin-top:12px"><canvas id="st-fit" role="img" aria-label="Calote ocorrido e estimado pela economia"></canvas></div>
    <ul class="cr-read"><li>A economia explica <b>${pc(L.r2, 0)}</b> da variação anual do calote, de ${esc(L.from)} a ${esc(L.to)} (${int(L.n)} períodos).</li><li>É associação histórica, não prova de causa.</li></ul>
    <div class="eco-note">Regressão da variação em 12 meses do calote, em log-chance. Erros-padrão de Newey-West.</div>`) : ''}
  ${B.length ? card('🪜', 'Migração entre faixas de risco', `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Faixa</th><th>PD até</th>${cols.map((s) => `<th>${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${B.map((q, i) => `<tr><td>${esc(q.label)}</td><td>${q.max === null ? 'sem limite' : pc(q.max)}</td>${cols.map((s) => `<td>${pc(arr(s.share)[i], 0)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="eco-note">Parcela dos clientes em cada faixa de PD. Limites no meio do caminho entre as PDs médias de faixas vizinhas.</div>`) : ''}
  ${card('💾', 'Salvar e exportar', `<div class="eco-row">${live ? '<button class="btn-primary" data-act="save">Salvar no histórico</button>' : ''}<button class="btn-ghost" data-act="xlsx">Excel</button></div>
    <div class="eco-note">Cálculo conferido em statsmodels e scipy. O choque é igual para todos os clientes, em escala de log-chance. Exposição fixa. As séries medem calote em 12 meses; se a sua base mede calote em vários anos, o choque é aproximado. Não é teste regulatório.</div>`)}`;
}

export function stressSection({ r, el, st, cfg, live }) {
  const ready = el && Array.isArray(el.pd);
  const form = !ready ? '<div class="eco-note" style="font-size:13px">Calcule antes a perda esperada, na aba 5.</div>' : `
    <div class="eco-grid2"><label class="f">Como definir os cenários<select data-st="mode">${opt('series', cfg.mode, 'pela economia, com séries históricas')}${opt('hipotese', cfg.mode, 'por hipótese sobre a PD')}</select></label>
      <label class="f">Acréscimo da LGD no severo, pontos<input type="text" inputmode="decimal" data-st="lgdAdd" value="${dec(cfg.lgdAdd)}"></label></div>
    <div style="margin-top:14px">${cfg.mode === 'series' ? seriesForm(cfg) : `<div class="eco-grid2"><label class="f">Adverso: PD média multiplicada por<input type="text" inputmode="decimal" data-st="multAdv" value="${dec(cfg.multAdv)}"></label><label class="f">Severo: PD média multiplicada por<input type="text" inputmode="decimal" data-st="multSev" value="${dec(cfg.multSev)}"></label></div>`}</div>
    ${cfg.mode === 'series' && cfg.table ? '<div class="eco-warn">O elo vem do calote agregado das séries, não da sua carteira. Escolha séries do mesmo país e tipo de crédito.</div>' : ''}
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="st"${cfg.mode === 'series' && !cfg.table ? ' disabled' : ''}>Calcular estresse</button><span class="eco-msg" id="st-msg" role="status"></span></div>`;
  const head = live ? card('🌪️', `Teste de estresse${r.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `<div class="eco-note" style="margin:0 0 12px;font-size:12.5px">O que acontece com a carteira se a economia piorar.</div>${form}`) : '';
  if (!st) return head || card('🌪️', 'Teste de estresse', '<div class="eco-note" style="font-size:13px">Este modelo foi salvo sem teste de estresse.</div>');
  return `${head}${resultCards(st, live)}`;
}

export function drawStressCharts(root, st) {
  const out = {}, light = document.documentElement.classList.contains('light'), C = light ? { a: '#2F7DBD', b: '#D13A62', ink: '#55536B' } : { a: '#3F8FD0', b: '#E8557A', ink: '#A5A3C2' };
  const base = { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false } }, tick = { color: C.ink, font: { size: 10 } }, legend = { position: 'bottom', labels: { color: C.ink, boxWidth: 14, boxHeight: 8, font: { size: 11 } } };
  const h = root.querySelector('#st-ch'), f = root.querySelector('#st-fit'), cols = [{ name: 'Normal', ...st.base }, ...arr(st.scenarios)];
  if (h) out.st = new Chart(h, { type: 'bar', data: { labels: cols.map((s) => s.name), datasets: [{ label: 'Perda esperada', data: cols.map((s) => s.el), backgroundColor: C.b, maxBarThickness: 46 }, { label: 'Perda inesperada (capital)', data: cols.map((s) => s.ul), backgroundColor: C.a, borderRadius: 4, maxBarThickness: 46 }] },
    options: { ...base, scales: { x: { stacked: true, ticks: tick, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { ...tick, callback: money }, grid: { color: gridColor() } } }, plugins: { legend, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${money(c.parsed.y)}` } } } } });
  if (f && st.link) { const P = arr(st.link.path), line = (label, key, color, dash) => ({ label, data: P.map((q) => q[key]), borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash, pointRadius: 0 });
    out.fit = new Chart(f, { type: 'line', data: { labels: P.map((q) => q.label), datasets: [line('Calote ocorrido', 'obs', C.a, []), line('Estimado pela economia', 'fit', C.b, [5, 4])] },
      options: { ...base, scales: { x: { ticks: { ...tick, maxTicksLimit: 9, maxRotation: 0 }, grid: { display: false } }, y: { beginAtZero: true, ticks: { ...tick, callback: (v) => pc(v, 1) }, grid: { color: gridColor() } } }, plugins: { legend, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${pc(c.parsed.y, 2)}` } } } } }); }
  return out;
}

/* ───────── salvar, exportar, relatório ───────── */
export const stripStress = (st, cfg) => ({ ...st, cfg });
export const stressSummary = (st) => { const s = arr(st && st.scenarios).find((q) => q.key === 'sev'); return s ? [['Perda esperada no estresse severo', `${money(s.el)} (PD ${pc(s.pd)})`]] : []; };
export function stressSheets(st) {
  const cols = [{ name: 'Normal', ...st.base }, ...arr(st.scenarios)], L = st.link, row = (l, f) => [l, ...cols.map(f)];
  const out = [['Teste de estresse', [['Medida', ...cols.map((s) => s.name)], ...arr(L && L.vars).map((v, j) => row(v.name, (s) => (s === cols[0] ? v.ref : s.x ? s.x[j] : null))), row('Choque (log-chance)', (s) => s.shift), row('PD média', (s) => s.pd), row('PD IC 95% inf.', (s) => (s.lo ? s.lo.pd : null)), row('PD IC 95% sup.', (s) => (s.hi ? s.hi.pd : null)), row('Acréscimo da LGD', (s) => s.lgdAdd), row('Perda esperada', (s) => s.el), row('Perda inesperada', (s) => s.ul), row('Perda total', (s) => s.total),
    ...arr(st.bands).map((b, i) => row(`Clientes na faixa ${String(b.label).replace(/^Faixa /, '')}`, (s) => arr(s.share)[i]))]]];
  if (L) out.push(['Economia e calote', [['Série', 'Coeficiente', 'Erro-padrão', 'p-valor', 'Referência', 'Mínimo', 'Máximo'], ...L.vars.map((v) => [v.name, v.b, v.se, v.p, v.ref, v.min, v.max]), [`R² = ${nf(L.r2, 3)}`], ['Período', 'Calote ocorrido', 'Estimado pela economia'], ...L.path.map((q) => [q.label, q.obs, q.fit])]]);
  return out;
}
// Conteúdo para o relatório: { html, limits }
export function stressReport(st, table) {
  const cols = [{ name: 'Normal', ...st.base }, ...arr(st.scenarios)], L = st.link, im = st.implied, c = st.cfg || {}, row = (l, f) => [l, ...cols.map(f)];
  const how = L ? `Cenários estimados com séries de ${esc(L.from)} a ${esc(L.to)}${c.src ? ` (${esc(c.src)})` : ''}. Regressão da variação em 12 meses do calote, em log-chance, com erros-padrão de Newey-West; R² de ${nf(L.r2, 2)}. Severo: ${esc(L.worst.label)}, o período com maior efeito. Adverso: metade.` : `Cenários por hipótese do autor: PD média multiplicada por ${nf((st.params || {}).multAdv, 1)} e ${nf((st.params || {}).multSev, 1)}.`;
  const html = `<p>${how}</p>${table(['Medida', ...cols.map((s) => esc(s.name))], [...arr(L && L.vars).map((v, j) => row(esc(v.name), (s) => (s === cols[0] ? nf(v.ref, 1) : s.x ? nf(s.x[j], 1) : '–'))), row('PD média', (s) => pc(s.pd)), ...(cols.some((s) => s.lo) ? [row('IC 95% da PD', (s) => (s.lo ? `${pc(s.lo.pd)} a ${pc(s.hi.pd)}` : '–'))] : []), row('Acréscimo da LGD', (s) => (s.lgdAdd ? `+${nf(100 * s.lgdAdd, 0)} p.p.` : '–')), row('<b>Perda esperada</b>', (s) => `<b>${int(s.el)}</b>`), row('Perda inesperada', (s) => int(s.ul)), row('Perda total', (s) => int(s.total))])}
    ${L ? table(['Série', 'Coeficiente', 'Erro-padrão', 'p-valor'], L.vars.map((v) => [`${esc(v.name)}, ${KINDS[v.kind]}`, nf(v.b, 3), nf(v.se, 3), pf(v.p)])) : ''}
    ${im ? `<p>No teste, a PD média era ${pc(im.pd)} e ocorreram ${pc(im.rate)} de calotes.${coverText(im)}</p>` : ''}${arr(st.warnings).map((w) => `<div class="warn">${esc(w)}</div>`).join('')}`;
  return { html, limits: [L ? 'O estresse usa o calote agregado de séries públicas como aproximação da carteira. É associação histórica.' : 'Os cenários de estresse são hipóteses do autor.', 'No estresse, o choque é igual para todos os clientes, com exposição e correlação fixas.', ...(L ? ['As séries medem calote em 12 meses. Se a base mede calote em vários anos, o choque é aproximado.'] : [])] };
}
