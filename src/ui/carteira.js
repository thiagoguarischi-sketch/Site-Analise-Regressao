// Subaba "Carteira Nova" do Risco de Crédito: aplica o modelo a clientes sem histórico de calote.
// O cálculo roda no servidor (/api/credito/pontuar). A carteira fica só na memória da página.

import { esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { toNum } from './econometria.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 3) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const vf = (x) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { maximumFractionDigits: Math.abs(x) >= 100 ? 0 : 2 }) : '–');
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const money = (x) => (!ok(x) ? '–' : Math.abs(x) >= 1e9 ? `${nf(x / 1e9, 2)} bi` : Math.abs(x) >= 1e6 ? `${nf(x / 1e6, 2)} mi` : int(x));
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;
const psiWord = (x) => (!ok(x) ? '' : x < 0.1 ? 'estável' : x < 0.25 ? 'mudança moderada' : 'mudança forte');
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const modelVars = (r, sc) => { const o = new Map(arr(r.spec).map((s) => [s.name, s.type])); arr(sc && sc.vars).filter((v) => v.used).forEach((v) => { if (!o.has(v.name)) o.set(v.name, v.type); }); return [...o].map(([name, type]) => ({ name, type })); };
export function newConfig(cols, r, sc, idName) {
  const used = new Set(), map = modelVars(r, sc).map((v) => { const c = cols.find((q) => q.name === v.name) || cols.find((q) => plain(q.name) === plain(v.name) && !used.has(q.name)); if (c) used.add(c.name); return { var: v.name, col: c ? c.name : '' }; });
  const id = cols.find((c) => c.name === idName) || cols.find((c) => /^(id|cod|codigo|cpf|cnpj|nome|cliente|contrato|matricula)([^a-z]|$)/i.test(c.name));
  return { map, id: id ? id.name : '', source: sc ? 'score' : 'pd', cut: 10 };
}
// Colunas de exposição seguem a aba 5; sem coluna de LGD na carteira nova, usa a LGD padrão
export function newLossCfg(cfg) {
  if (!cfg.ead) return null;
  const o = { ...cfg, source: 'pd', target: null, seg: '' };
  if ((o.lgdMode === 'cat' && !o.lgdCat) || (o.lgdMode === 'col' && !o.lgdCol)) o.lgdMode = 'fixed';
  return o;
}
export function newParams(root, cur) {
  const o = { ...cur, map: cur.map.map((m) => ({ ...m })) };
  root.querySelectorAll('select[data-map]').forEach((el) => { const m = o.map.find((q) => q.var === el.dataset.map); if (m) m.col = el.value; });
  root.querySelectorAll('select[data-np]').forEach((el) => { o[el.dataset.np] = el.value; });
  return o;
}
export function newRequest(np, r, sc, k) {
  const miss = np.cfg.map.filter((m) => !m.col).map((m) => m.var); if (miss.length) throw new Error(`Indique a coluna de: ${miss.join(', ')}.`);
  const cols = [...new Set(np.cfg.map.map((m) => m.col))];
  return { dados: { columns: np.cols.filter((c) => cols.includes(c.name)) }, params: { model: { coef: r.coef, spec: r.spec, bands: arr(r.train && r.train.bands) }, map: np.cfg.map, recalibration: k,
    ...(sc ? { scorecard: { vars: sc.vars, factor: sc.factor, offset: sc.offset, ratings: sc.ratings } } : {}) } };
}
export const newPd = (np) => (np.cfg.source === 'score' && np.res.pdScore ? np.res.pdScore : np.res.pd);
const decide = (p, cut) => (p === null ? 'revisar' : p <= cut / 100 ? 'aprovar' : 'recusar');
const idOf = (np, i) => { const c = np.cols.find((q) => q.name === np.cfg.id); return c && c.values[i] !== null ? String(c.values[i]) : `linha ${i + 1}`; };
const elAt = (np) => (np.el ? new Map(np.el.idx.map((q, i) => [np.el.rows[q], i])) : null);

export function newSection({ r, sc, np }) {
  const opt = (v, cur, t = v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const demo = r.demo ? '<button class="btn-ghost" data-act="np-example">Usar carteira fictícia</button>' : '';
  const head = card('🆕', `Carteira nova${np && np.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Importe clientes sem histórico de calote. O modelo atual${sc ? ' e o scorecard calculam' : ' calcula'} o risco de cada um.</div>
    <div class="eco-row"><button class="btn-primary" data-act="np-file">Importar Excel ou CSV</button>${demo}<input type="file" id="np-file" accept=".xlsx,.xls,.csv,.txt" style="display:none"></div>
    <div class="eco-warn" role="note">🔒 <b>Por segurança, a carteira nova não é salva no Supabase.</b> Ela pode conter dados sensíveis de clientes. Fica só nesta página e some ao recarregar. Para guardar, exporte em Excel ou CSV.</div>${sc ? '' : '<div class="eco-note">Gere o scorecard na aba 4 para ter pontos e rating.</div>'}`);
  if (!np) return head;
  const vars = modelVars(r, sc), c = np.cfg, L = np.loss, typeOf = new Map(vars.map((v) => [v.name, v.type]));
  const conf = card('🔗', 'Colunas', `<div class="eco-note" style="margin:0 0 10px;font-size:12.5px">${int(np.n)} clientes carregados. Confira qual coluna alimenta cada variável do modelo.</div>
    <div class="eco-grid2">${c.map.map((m) => `<label class="f">${esc(m.var)}<select data-map="${esc(m.var)}"${m.col ? '' : ' style="border-color:var(--acc)"'}>${opt('', m.col, 'escolha a coluna')}${np.cols.filter((q) => typeOf.get(m.var) !== 'num' || q.type === 'num').map((q) => opt(q.name, m.col)).join('')}</select></label>`).join('')}
      <label class="f">Identificação<select data-np="id">${opt('', c.id, 'número da linha')}${np.cols.map((q) => opt(q.name, c.id)).join('')}</select></label>
      ${sc ? `<label class="f">PD para a decisão<select data-np="source">${opt('score', c.source, 'scorecard')}${opt('pd', c.source, 'modelo de PD')}</select></label>` : ''}</div>
    <div class="eco-note" style="margin-top:8px">${L ? `Exposição: coluna <b>${esc(L.ead)}</b>${L.limit ? ` e limite <b>${esc(L.limit)}</b>` : ''}. LGD: ${L.lgdMode === 'cat' ? `por <b>${esc(L.lgdCat)}</b>` : L.lgdMode === 'col' ? `coluna <b>${esc(L.lgdCol)}</b>` : `${vf(L.lgd)}% para todos`}. Regras da aba 5.` : 'Sem coluna de saldo reconhecida: a perda esperada não será calculada.'}</div>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="np-run">Pontuar carteira</button><span class="eco-msg" id="np-msg" role="status"></span></div>`);
  const x = np.res; if (!x) return head + conf;
  const p = newPd(np), good = p.filter((v) => v !== null), mean = good.reduce((s, v) => s + v, 0) / good.length, t = np.el && np.el.total, dev = (c.source === 'score' && sc ? sc.train : r.train) || {};
  const ord = p.map((_, i) => i).sort((a, b) => (p[b] === null ? 2 : p[b]) - (p[a] === null ? 2 : p[a])).slice(0, 50);
  return `${head}${conf}
  ${card('📋', 'Resumo', `<div class="eco-kpis">${kpi('Clientes com PD', `${int(good.length)} de ${int(x.n)}`)}${kpi('PD média', pc(mean, 2), `estimação: ${pc(dev.pdMean, 2)}`)}${kpi(x.score ? 'PSI dos ratings' : 'PSI da PD', nf(x.psi), psiWord(x.psi))}${x.score ? kpi('Pontuação média', int(x.score.reduce((s, v) => s + v, 0) / x.n)) : ''}${t ? kpi('Perda esperada', money(t.el), `${pc(t.elRate, 2)} de ${money(t.ead)}`) : ''}</div>
    ${[...arr(x.warnings), ...arr(np.el && np.el.warnings)].map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="eco-note">PSI: até 0,10 estável; acima de 0,25, reveja o modelo. Convenção usual. Sem calotes observados, o acerto ainda não pode ser medido.</div>`)}
  ${card('🚦', 'Decisão', `<label class="f" style="max-width:280px">PD máxima para aprovar, %<input type="text" inputmode="decimal" id="np-cut" value="${String(c.cut).replace('.', document.documentElement.lang === 'en' ? '.' : ',')}"></label><div id="np-dec" style="margin-top:12px" aria-live="polite"></div><div class="eco-note">Regra só de risco. Não considera preço, política interna nem fraude.</div>`)}
  ${x.ratings ? card('🏷️', 'Ratings: antes e agora', `<div class="cr-chart"><canvas id="np-ch" role="img" aria-label="Distribuição dos ratings na estimação e na carteira nova"></canvas></div>
    <div class="eco-scroll" style="max-height:none;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Rating</th><th>Clientes</th><th>Carteira nova</th><th>Estimação</th><th>PD média</th></tr></thead><tbody>${x.ratings.map((g) => `<tr><td><b>${esc(g.grade)}</b></td><td>${int(g.n)}</td><td>${pc(g.share)}</td><td>${pc(g.shareDev)}</td><td>${pc(g.pd, 2)}</td></tr>`).join('')}</tbody></table></div>`) : ''}
  ${card('🔎', 'Mudança por variável', `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>PSI</th><th>Média antes</th><th>Média agora</th><th>Sem informação</th><th>Categoria nova</th><th>Fora da faixa</th></tr></thead><tbody>${arr(x.drift).slice().sort((a, b) => (b.csi || 0) - (a.csi || 0)).map((d) => `<tr><td>${esc(d.name)}</td><td>${ok(d.csi) ? `${nf(d.csi)} <span class="eco-note" style="display:inline">${psiWord(d.csi)}</span>` : '–'}</td><td>${vf(d.meanDev)}</td><td>${vf(d.meanNew)}</td><td>${int(d.missing)}</td><td>${int(d.unseen)}</td><td>${int(d.outside)}</td></tr>`).join('')}</tbody></table></div>${x.score ? '' : '<div class="eco-note">O PSI por variável exige o scorecard.</div>'}`)}
  ${card('👥', 'Clientes', `<div class="eco-scroll" style="max-height:360px"><table class="eco-tbl"><thead><tr><th>Cliente</th><th>PD</th>${x.score ? '<th>Pontos</th><th>Rating</th>' : ''}<th>Decisão</th><th style="text-align:left">Alertas</th></tr></thead><tbody id="np-rows" data-ord="${ord.join(',')}"></tbody></table></div><div class="eco-note">Até 50: primeiro os sem PD, depois os de maior risco. A lista completa sai no Excel ou CSV.</div>
    <div class="eco-row" style="margin-top:12px"><button class="btn-primary" data-act="np-xlsx">Excel</button><button class="btn-ghost" data-act="np-csv">CSV</button></div>`)}`;
}

// Recalcula a decisão sem ir ao servidor. Devolve false se o corte digitado for inválido.
export function renderDecision(root, np) {
  const inp = root.querySelector('#np-cut'), out = root.querySelector('#np-dec'); if (!inp || !out) return false;
  const v = toNum(inp.value); if (!(v >= 0 && v <= 100)) { out.innerHTML = '<div class="eco-err">Informe um valor entre 0 e 100.</div>'; return false; }
  np.cfg.cut = v;
  const p = newPd(np), d = p.map((q) => decide(q, v)), ap = d.filter((q) => q === 'aprovar').length, rv = d.filter((q) => q === 'revisar').length, at = elAt(np);
  const pa = p.filter((q, i) => d[i] === 'aprovar'), elOf = (k) => { let s = 0; d.forEach((q, i) => { const j = at.get(i); if (q === k && j !== undefined) s += np.el.el[j]; }); return s; };
  out.innerHTML = `<div class="eco-kpis" style="margin:0">${kpi('Aprovar', int(ap), pc(ap / p.length))}${kpi('Recusar', int(p.length - ap - rv), pc((p.length - ap - rv) / p.length))}${rv ? kpi('Revisar', int(rv), 'sem PD') : ''}${kpi('PD média dos aprovados', pc(pa.reduce((s, q) => s + q, 0) / pa.length, 2))}${at ? kpi('Perda esperada dos aprovados', money(elOf('aprovar'))) : ''}</div>`;
  const tb = root.querySelector('#np-rows'), x = np.res;
  tb.innerHTML = tb.dataset.ord.split(',').map(Number).map((i) => `<tr><td>${esc(idOf(np, i))}</td><td>${p[i] === null ? 'sem PD' : pc(p[i], 2)}</td>${x.score ? `<td>${int(x.score[i])}</td><td>${esc(x.grade[i])}</td>` : ''}<td>${d[i]}</td><td style="text-align:left;white-space:normal">${esc(arr(x.alerts[i]).join('; ')) || '–'}</td></tr>`).join('');
  return true;
}

export function newRows(np) {
  const x = np.res, p = newPd(np), at = elAt(np), nul = (v) => (v === null || v === undefined ? '' : v);
  return [['Cliente', 'PD do modelo', ...(x.score ? ['PD do scorecard', 'Pontos', 'Rating'] : []), ...(at ? ['LGD', 'EAD', 'Perda esperada'] : []), 'Decisão', 'Alertas'],
    ...p.map((q, i) => { const j = at ? at.get(i) : undefined, z = (a) => (j === undefined ? '' : a[j]); return [idOf(np, i), nul(x.pd[i]), ...(x.score ? [x.pdScore[i], x.score[i], x.grade[i]] : []), ...(at ? [z(np.el.lgd), z(np.el.ead), z(np.el.el)] : []), decide(q, np.cfg.cut), arr(x.alerts[i]).join('; ')]; })];
}
export function newSheets(np) {
  const x = np.res;
  return [['Clientes', newRows(np)], ['Variáveis', [['Variável', 'PSI', 'Média antes', 'Média agora', 'Sem informação', 'Categoria nova', 'Fora da faixa'], ...arr(x.drift).map((d) => [d.name, d.csi, d.meanDev, d.meanNew, d.missing, d.unseen, d.outside])]],
    ...(x.ratings ? [['Ratings', [['Rating', 'Clientes', 'Carteira nova', 'Estimação', 'PD média'], ...x.ratings.map((g) => [g.grade, g.n, g.share, g.shareDev, g.pd])]]] : [])];
}

export function drawNewChart(root, np) {
  const h = root.querySelector('#np-ch'); if (!h || !np.res || !np.res.ratings) return {};
  const light = document.documentElement.classList.contains('light'), C = light ? { a: '#5A62F0', t: '#00916D', ink: '#55536B' } : { a: '#7C83FD', t: '#00A87F', ink: '#A5A3C2' }, R = np.res.ratings, tk = { color: C.ink, font: { size: 10 } };
  const bar = (label, data, color) => ({ label, data, backgroundColor: color, borderRadius: 4, maxBarThickness: 24 });
  return { np: new Chart(h, { type: 'bar', data: { labels: R.map((g) => g.grade), datasets: [bar('Estimação', R.map((g) => g.shareDev), C.a), bar('Carteira nova', R.map((g) => g.share), C.t)] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false }, scales: { x: { title: { display: true, text: 'Rating (A = menor risco)', color: C.ink, font: { size: 11 } }, ticks: tk, grid: { display: false } }, y: { min: 0, ticks: { ...tk, callback: (v) => pc(v, 0) }, grid: { color: gridColor() } } },
      plugins: { legend: { position: 'bottom', labels: { color: C.ink, boxWidth: 14, boxHeight: 8, font: { size: 11 } } }, tooltip: { callbacks: { title: (i) => (i.length ? `Rating ${i[0].label}` : ''), label: (c) => `${c.dataset.label}: ${pc(c.parsed.y)}` } } } } }) };
}
