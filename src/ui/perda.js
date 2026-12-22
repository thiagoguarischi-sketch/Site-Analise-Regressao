// Subaba "Perda Esperada" do Risco de Crédito: EL = PD × LGD × EAD, por cliente e por carteira.
// O cálculo roda no servidor (/api/credito/perda).

import { esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { toNum } from './econometria.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 2) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const money = (x) => (!ok(x) ? '–' : Math.abs(x) >= 1e9 ? `${nf(x / 1e9)} bi` : Math.abs(x) >= 1e6 ? `${nf(x / 1e6)} mi` : int(x));
const ptNum = (s) => toNum(/^\s*-?\d{1,3}(\.\d{3})+\s*$/.test(s) ? s.replace(/\./g, '') : s);
const show = (v) => String(+Number(v).toFixed(6)).replace('.', ',');
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const levels = (c) => [...new Set(arr(c && c.values).filter((v) => v !== null).map(String))].sort();
const MAX_LV = 30;

// Colunas que descrevem a exposição, não o risco: ficam fora das explicativas por padrão
export const isExposure = (name) => /^(ead|lgd|ccf|saldo|exposi|limite_(total|credito))/.test(plain(name));

// Configuração em unidades de tela (percentuais de 0 a 100)
const DEF = { source: 'pd', ead: '', limit: '', ccf: 50, lgdMode: 'fixed', lgd: 45, lgdCol: '', lgdCat: '', lgdMap: [], seg: '', target: null, stressPd: 1.5, stressLgd: 10 };
export function lossDefaults(cols, saved, demo) {
  const o = { ...DEF, lgdMap: [] }, has = (n) => cols.some((c) => c.name === n), find = (re) => (cols.find((c) => c.type === 'num' && re.test(plain(c.name))) || {}).name || '';
  if (saved && typeof saved === 'object') {
    ['ccf', 'lgd', 'stressPd', 'stressLgd'].forEach((k) => { if (ok(saved[k])) o[k] = saved[k]; });
    ['ead', 'limit', 'lgdCol', 'lgdCat', 'seg'].forEach((k) => { if (has(saved[k])) o[k] = saved[k]; });
    if (saved.source === 'score') o.source = 'score';
    if (['fixed', 'col', 'cat'].includes(saved.lgdMode)) o.lgdMode = saved.lgdMode;
    if (ok(saved.target)) o.target = saved.target;
    o.lgdMap = arr(saved.lgdMap).filter((q) => q && ok(q.lgd)).map((q) => ({ level: String(q.level), lgd: q.lgd }));
    return o;
  }
  o.ead = find(/^(ead|saldo|exposi)/); o.limit = find(/^limite/); o.lgdCol = find(/^lgd/);
  if (o.lgdCol) o.lgdMode = 'col';
  const g = cols.find((c) => c.type === 'cat' && /^(garantia|colateral|produto|modalidade)/.test(plain(c.name)) && levels(c).length <= MAX_LV);
  if (g) { o.lgdCat = g.name; o.seg = g.name; }
  if (demo && g) { o.lgdMode = 'cat'; o.lgdMap = [['imóvel', 20], ['veículo', 40], ['sem garantia', 65]].map(([level, lgd]) => ({ level, lgd })); }
  return o;
}
export const lossColumns = (cfg) => [...new Set([cfg.ead, cfg.limit, cfg.lgdMode === 'col' ? cfg.lgdCol : '', cfg.lgdMode === 'cat' ? cfg.lgdCat : '', cfg.seg].filter(Boolean))];

// Lê a tela. strict = false guarda o que já foi digitado sem validar (troca de seletores).
export function lossParams(root, cur, strict = true) {
  const o = { ...cur };
  root.querySelectorAll('select[data-el]').forEach((el) => { o[el.dataset.el] = el.value; });
  const LAB = { ccf: ['CCF', 0, 100], lgd: ['LGD padrão', 0, 100], stressPd: ['Multiplicador da PD', 0.1, 20], stressLgd: ['Acréscimo da LGD', -100, 100] };
  root.querySelectorAll('input[data-el]').forEach((el) => {
    const k = el.dataset.el, t = el.value.trim();
    if (k === 'target') { const v = t ? ptNum(t) : null; if (v !== null && !(v > 0 && v < 100)) { if (strict) throw new Error('A inadimplência da carteira deve ficar entre 0% e 100%.'); return; } o.target = v; return; }
    const v = ptNum(t), [l, a, b] = LAB[k]; if (!(v >= a && v <= b)) { if (strict) throw new Error(`${l} deve ficar entre ${show(a)} e ${show(b)}.`); return; } o[k] = v;
  });
  const m = [...root.querySelectorAll('input[data-lgd]')];
  if (m.length) o.lgdMap = m.map((el) => { const v = ptNum(el.value); if (!(v >= 0 && v <= 100)) { if (strict) throw new Error(`LGD inválida em ${el.dataset.lgd}.`); return null; } return { level: el.dataset.lgd, lgd: v }; }).filter(Boolean);
  if (strict) {
    if (!o.ead) throw new Error('Escolha a coluna de saldo ou exposição.');
    if (o.limit && o.limit === o.ead) throw new Error('Saldo e limite não podem ser a mesma coluna.');
    if (o.lgdMode === 'col' && !o.lgdCol) throw new Error('Escolha a coluna de LGD.');
    if (o.lgdMode === 'cat' && !o.lgdCat) throw new Error('Escolha a categoria da LGD.');
  }
  return o;
}

export function lossRequest(cols, r, sc, cfg) {
  const useSc = cfg.source === 'score' && sc && Array.isArray(sc.score), src = useSc ? sc : r;
  const pick = (name) => { const c = cols.find((q) => q.name === name); return c && src.rows.map((i) => c.values[i]); };
  let group;
  if (sc && Array.isArray(sc.grade)) { const at = new Map(sc.rows.map((q, i) => [q, i])); group = src.rows.map((i) => `Rating ${sc.grade[at.get(i)]}`); } else {
    const ord = src.pd.map((_, i) => i).sort((a, b) => src.pd[b] - src.pd[a]); group = new Array(src.pd.length);
    ord.forEach((i, q) => { group[i] = `Faixa ${Math.min(5, Math.floor((5 * q) / ord.length) + 1)}`; });
  }
  const dados = { pd: src.pd, y: src.y, isTest: src.isTest, ead: pick(cfg.ead), group };
  if (cfg.limit) dados.limit = pick(cfg.limit);
  if (cfg.lgdMode === 'col') dados.lgd = pick(cfg.lgdCol);
  if (cfg.lgdMode === 'cat') dados.lgdCat = pick(cfg.lgdCat);
  if (cfg.seg) dados.seg = pick(cfg.seg);
  const params = { ccf: cfg.ccf / 100, lgd: cfg.lgd / 100, stressPd: cfg.stressPd, stressLgd: cfg.stressLgd / 100, lgdMap: cfg.lgdMode === 'cat' ? cfg.lgdMap.map((q) => ({ level: q.level, lgd: q.lgd / 100 })) : [] };
  if (cfg.target !== null) params.targetRate = cfg.target / 100;
  return { dados, params, rows: src.rows };
}

function configCard(cols, sc, cfg, r) {
  const opt = (v, cur, t = v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const num = cols.filter((c) => c.type === 'num' && c.name !== r.target).map((c) => c.name), cat = cols.filter((c) => c.name !== r.target && levels(c).length <= MAX_LV).map((c) => c.name);
  const sel = (k, l, list, none) => `<label class="f">${l}<select data-el="${k}">${none === undefined ? '' : opt('', cfg[k], none)}${list.map((n) => opt(n, cfg[k])).join('')}</select></label>`;
  const inp = (k, l, v, ph = '') => `<label class="f">${l}<input type="text" inputmode="decimal" data-el="${k}" value="${v === null ? '' : show(v)}" placeholder="${ph}"></label>`;
  const lv = cfg.lgdMode === 'cat' && cfg.lgdCat ? levels(cols.find((c) => c.name === cfg.lgdCat)) : [], at = new Map(cfg.lgdMap.map((q) => [q.level, q.lgd]));
  return card('💸', `Perda esperada${r.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Perda esperada = PD × LGD × EAD. PD: chance de calote. LGD: parte não recuperada. EAD: valor exposto.</div>
    <h4 class="eco-h">PD</h4><div class="eco-grid2">
      <label class="f">Origem da PD<select data-el="source">${opt('pd', cfg.source, 'modelo de PD (aba 2)')}${sc ? opt('score', cfg.source, 'scorecard (aba 4)') : ''}</select></label>
      ${inp('target', 'Inadimplência real da carteira, % (opcional)', cfg.target, `base: ${pc(r.rate)}`)}</div>
    <h4 class="eco-h">EAD</h4><div class="eco-grid2">${sel('ead', 'Saldo ou exposição', num, 'escolha a coluna')}${sel('limit', 'Limite total (opcional)', num, 'não usar')}${cfg.limit ? inp('ccf', 'CCF: uso do limite livre até o calote, %', cfg.ccf) : ''}</div>
    <h4 class="eco-h">LGD</h4><div class="eco-grid2">
      <label class="f">Como informar<select data-el="lgdMode">${opt('fixed', cfg.lgdMode, 'igual para todos')}${opt('cat', cfg.lgdMode, 'por categoria')}${opt('col', cfg.lgdMode, 'coluna da base')}</select></label>
      ${cfg.lgdMode === 'cat' ? sel('lgdCat', 'Categoria', cat, 'escolha a coluna') : cfg.lgdMode === 'col' ? sel('lgdCol', 'Coluna de LGD', num, 'escolha a coluna') : ''}
      ${inp('lgd', cfg.lgdMode === 'fixed' ? 'LGD, %' : 'LGD padrão, se faltar, %', cfg.lgd)}
      ${lv.map((l) => `<label class="f">LGD: ${esc(l)}, %<input type="text" inputmode="decimal" data-lgd="${esc(l)}" value="${show(at.has(l) ? at.get(l) : cfg.lgd)}"></label>`).join('')}</div>
    <h4 class="eco-h">Análise</h4><div class="eco-grid2">${sel('seg', 'Segmento (opcional)', cat, 'nenhum')}${inp('stressPd', 'Estresse: multiplicar a PD por', cfg.stressPd)}${inp('stressLgd', 'Estresse: somar à LGD, pontos', cfg.stressLgd)}</div>
    <div class="eco-warn">LGD e CCF são hipóteses suas, não estimativas. ${r.demo ? 'Os valores do exemplo são ilustrativos.' : 'Troque os valores iniciais pelo histórico de recuperação.'}</div>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="loss">Calcular perda esperada</button><span class="eco-msg" id="el-msg" role="status"></span></div>`);
}

export function lossSection({ cols, r, sc, el, cfg, live, idOf }) {
  const head = live ? configCard(cols, sc, cfg, r) : '';
  if (!el) return head || card('💸', 'Perda esperada', '<div class="eco-note" style="font-size:13px">Este modelo foi salvo sem perda esperada.</div>');
  const t = el.total || {}, b = el.backtest, s = el.stress || {}, c = el.concentration || {};
  const tbl = (title, rows) => `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>${title}</th><th>Clientes</th><th>EAD</th><th>PD média</th><th>LGD média</th><th>Perda esperada</th><th>% da EAD</th><th>% da perda</th></tr></thead><tbody>
    ${arr(rows).map((g) => `<tr><td>${esc(g.label)}</td><td>${int(g.n)}</td><td>${money(g.ead)}</td><td>${pc(g.pd, 2)}</td><td>${pc(g.lgd)}</td><td>${money(g.el)}</td><td>${pc(g.elRate, 2)}</td><td>${pc(g.elShare, 0)}</td></tr>`).join('')}
    <tr><td><b>Total</b></td><td>${int(t.n)}</td><td>${money(t.ead)}</td><td>${pc(t.pd, 2)}</td><td>${pc(t.lgd)}</td><td><b>${money(t.el)}</b></td><td>${pc(t.elRate, 2)}</td><td>100%</td></tr></tbody></table></div>`;
  const inside = b && b.realized >= b.lo && b.realized <= b.hi, st = (l, v) => `<tr><td>${l}</td><td>${money(v)}</td><td>${pc(v / t.ead, 2)}</td><td>${v === t.el ? '–' : `${v > t.el ? '+' : ''}${pc(v / t.el - 1, 0)}`}</td></tr>`;
  return `${head}
  ${card('🏦', 'Carteira', `
    <div class="eco-kpis">${kpi('Perda esperada', `<b style="display:inline;font-size:20px;color:var(--txt)">${money(t.el)}</b>`, `${pc(t.elRate, 2)} da exposição`)}${kpi('Exposição (EAD)', money(t.ead), `${int(t.n)} clientes`)}${kpi('PD média', pc(t.pd, 2), 'ponderada pela EAD')}${kpi('LGD média', pc(t.lgd), 'ponderada pela EAD')}${kpi('10 maiores perdas', pc(c.top10El), 'da perda esperada')}${kpi('Clientes equivalentes', int(t.effective), 'medida de concentração')}</div>
    ${arr(el.warnings).map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="eco-note">Na moeda da base. Horizonte igual ao da inadimplência observada. Sem desconto a valor presente.</div>`)}
  ${card('🪜', 'Por risco', tbl(arr(el.groups).some((g) => /^Rating/.test(g.label)) ? 'Rating' : 'Faixa de PD', el.groups) + `<div class="eco-note">${arr(el.groups).some((g) => /^Rating/.test(g.label)) ? 'Ratings da aba 4.' : 'Faixa 1 = maior risco. Gere o scorecard para ver por rating.'}</div><div class="cr-chart" style="margin-top:12px"><canvas id="el-ch" role="img" aria-label="Parcela da exposição e da perda esperada por faixa de risco"></canvas></div>`)}
  ${arr(el.segments).length ? card('🧩', `Por ${esc(cfg.seg || 'segmento')}`, tbl('Segmento', el.segments)) : ''}
  ${b ? card('🔍', `Previsto e ocorrido (${esc(b.sample)})`, `<div class="eco-kpis">${kpi('Perda esperada', money(b.expected), `${int(b.n)} clientes`)}${kpi('Perda ocorrida', money(b.realized), 'com a mesma LGD')}${kpi('Intervalo de 95%', `${money(b.lo)} a ${money(b.hi)}`)}</div>
    <ul class="cr-read"><li>${inside ? 'A perda ocorrida está <b>dentro</b> do intervalo.' : 'A perda ocorrida está <b>fora</b> do intervalo. Reveja a calibração da PD.'}</li><li>Testa só a PD, pois a LGD é hipótese.</li></ul>
    <div class="eco-note">O intervalo supõe calotes independentes. Em crises eles se concentram. Veja o intervalo corrigido na aba 6.</div>`) : ''}
  ${card('⛈️', 'Estresse', `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Cenário</th><th>Perda</th><th>% da EAD</th><th>Variação</th></tr></thead><tbody>
    ${st('Base', t.el)}${st(`PD × ${nf(s.pdMult, 2)}`, s.onlyPd)}${st(`LGD ${s.lgdAdd < 0 ? '−' : '+'} ${nf(Math.abs(100 * s.lgdAdd), 0)} pontos`, s.onlyLgd)}${st('Os dois', s.both)}</tbody></table></div><div class="eco-note">Cenário escolhido por você. PD e LGD ficam limitadas a 100%.</div>`)}
  ${live && Array.isArray(el.el) ? card('👥', 'Maiores perdas esperadas', `<div class="eco-scroll" style="max-height:320px"><table class="eco-tbl"><thead><tr><th>Cliente</th><th>PD</th><th>LGD</th><th>EAD</th><th>Perda esperada</th></tr></thead><tbody>
    ${el.el.map((_, i) => i).sort((a, q) => el.el[q] - el.el[a]).slice(0, 50).map((i) => `<tr><td>${esc(idOf(el.rows[el.idx[i]]))}</td><td>${pc(el.pd[i], 2)}</td><td>${pc(el.lgd[i])}</td><td>${int(el.ead[i])}</td><td>${int(el.el[i])}</td></tr>`).join('')}</tbody></table></div><div class="eco-note">Até 50 clientes. A lista completa sai no Excel ou CSV.</div>`) : ''}
  ${card('💾', 'Salvar e exportar', `<div class="eco-row">${live ? '<button class="btn-primary" data-act="save">Salvar no histórico</button>' : ''}<button class="btn-ghost" data-act="xlsx">Excel</button>${live ? '<button class="btn-ghost" data-act="csv">CSV por cliente</button>' : ''}</div>
    <div class="eco-note">Salva junto com o modelo de PD, incluindo as colunas de saldo, limite, LGD e segmento usadas.</div><div class="eco-note">Cálculo conferido em pandas, em 4 carteiras simuladas. Não é provisão contábil (IFRS 9 ou Resolução CMN 4.966).</div>`)}`;
}

export function drawLossChart(root, el) {
  const h = root.querySelector('#el-ch'); if (!h) return {};
  const light = document.documentElement.classList.contains('light'), C = light ? { ead: '#2F7DBD', el: '#D13A62', ink: '#55536B' } : { ead: '#3F8FD0', el: '#E8557A', ink: '#A5A3C2' };
  const G = arr(el.groups), bar = (label, data, color) => ({ label, data, backgroundColor: color, borderRadius: 4, maxBarThickness: 24 }), tk = { color: C.ink, font: { size: 10 } };
  return { el: new Chart(h, { type: 'bar', data: { labels: G.map((g) => g.label), datasets: [bar('Parcela da exposição', G.map((g) => g.eadShare), C.ead), bar('Parcela da perda esperada', G.map((g) => g.elShare), C.el)] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false }, scales: { x: { ticks: tk, grid: { display: false } }, y: { min: 0, ticks: { ...tk, callback: (v) => pc(v, 0) }, grid: { color: gridColor() } } },
      plugins: { legend: { position: 'bottom', labels: { color: C.ink, boxWidth: 14, boxHeight: 8, font: { size: 11 } } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${pc(c.parsed.y)}` } } } } }) };
}

export const stripLoss = (e, cfg) => { const { idx, pd, ead, lgd, el, rows, y, isTest, group, ...rest } = e; return { ...rest, cfg }; };
export const lossSummary = (e) => (e && e.total ? [['Perda esperada', money(e.total.el)], ['Perda ÷ exposição', pc(e.total.elRate, 2)]] : []);
export function lossSheets(e) {
  const H = ['Clientes', 'EAD', 'Parcela da EAD', 'PD média', 'LGD média', 'Perda esperada', '% da EAD', 'Parcela da perda', 'Perda ocorrida'], row = (g, l) => [l, g.n, g.ead, g.eadShare, g.pd, g.lgd, g.el, g.elRate, g.elShare, g.realized], s = e.stress || {}, t = e.total;
  return [['Perda esperada', [['Grupo', ...H], ...arr(e.groups).map((g) => row(g, g.label)), ...arr(e.segments).map((g) => row(g, `Segmento: ${g.label}`)), row(t, 'Total')]],
    ['Estresse', [['Cenário', 'Perda', '% da EAD'], ['Base', t.el, t.elRate], [`PD x ${s.pdMult}`, s.onlyPd, s.onlyPd / t.ead], [`LGD + ${nf(100 * s.lgdAdd, 0)} pontos`, s.onlyLgd, s.onlyLgd / t.ead], ['Os dois', s.both, s.both / t.ead]]]];
}
