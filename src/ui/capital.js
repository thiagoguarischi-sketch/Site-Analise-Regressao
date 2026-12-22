// Subaba "Perda Inesperada" do Risco de Crédito: modelo de um fator (Vasicek), fórmula e simulação.
// O cálculo roda no servidor (/api/credito/capital).

import { esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { toNum } from './econometria.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 2) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const qf = (x) => (ok(x) ? `${(100 * x).toLocaleString(document.documentElement.lang || 'pt-BR', { maximumFractionDigits: 2 })}%` : '–');
const money = (x) => (!ok(x) ? '–' : Math.abs(x) >= 1e9 ? `${nf(x / 1e9)} bi` : Math.abs(x) >= 1e6 ? `${nf(x / 1e6)} mi` : int(x));
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;

const MODES = { varejo: 'varejo em geral (3% a 16%)', rotativo: 'cartão rotativo (4%)', imobiliario: 'imobiliário (15%)', empresas: 'empresas (12% a 24%)', fixa: 'definir valor' };
const has = (m) => Object.prototype.hasOwnProperty.call(MODES, m);
export function capDefaults(s) {
  const o = { conf: 0.999, rhoMode: 'varejo', rho: 10 };
  if (s && typeof s === 'object') { if (s.conf >= 0.9 && s.conf <= 0.9999) o.conf = s.conf; if (has(s.rhoMode)) o.rhoMode = s.rhoMode; if (s.rho >= 0 && s.rho <= 90) o.rho = s.rho; }
  return o;
}
export function capParams(root, cur) {
  const o = { ...cur }; root.querySelectorAll('select[data-cap]').forEach((el) => { o[el.dataset.cap] = el.dataset.cap === 'conf' ? Number(el.value) : el.value; });
  const r = root.querySelector('input[data-cap="rho"]'); if (r) { const v = toNum(r.value); if (!(v >= 0 && v <= 90)) throw new Error('A correlação deve ficar entre 0% e 90%.'); o.rho = v; }
  return o;
}
export const capRequest = (el, cfg) => ({ dados: { pd: el.pd, lgd: el.lgd, ead: el.ead, y: el.idx.map((i) => el.y[i]), isTest: el.idx.map((i) => el.isTest[i]), group: el.idx.map((i) => el.group[i]) },
  params: { conf: cfg.conf, rhoMode: cfg.rhoMode, rho: cfg.rho / 100, backtest: el.recalibration === 1 } });

export function capSection({ r, el, cap, cfg, live }) {
  const opt = (v, cur, t) => `<option value="${v}"${v === String(cur) ? ' selected' : ''}>${t}</option>`;
  const head = live ? card('🌩️', `Perda inesperada${r.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Quanto a carteira pode perder além do esperado em um cenário extremo. A crise atinge muitos clientes ao mesmo tempo: a correlação mede essa força.</div>
    ${el ? `<div class="eco-grid2">
      <label class="f">Nível de confiança<select data-cap="conf">${[0.95, 0.99, 0.995, 0.999].map((c) => opt(String(c), cfg.conf, qf(c))).join('')}</select></label>
      <label class="f">Correlação entre clientes<select data-cap="rhoMode">${Object.entries(MODES).map(([k, t]) => opt(k, cfg.rhoMode, t)).join('')}</select></label>
      ${cfg.rhoMode === 'fixa' ? `<label class="f">Correlação, %<input type="text" inputmode="decimal" data-cap="rho" value="${String(cfg.rho).replace('.', ',')}"></label>` : ''}</div>
    <div class="eco-warn">A correlação é hipótese, não estimativa da sua base. Os tipos seguem as fórmulas de Basileia.</div>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="cap">Calcular perda inesperada</button><span class="eco-msg" id="cap-msg" role="status"></span></div>` : '<div class="eco-note" style="font-size:13px">Calcule antes a perda esperada, em <b>5 · Perda Esperada</b>.</div>'}`) : '';
  if (!cap) return head || card('🌩️', 'Perda inesperada', '<div class="eco-note" style="font-size:13px">Este modelo foi salvo sem perda inesperada.</div>');
  const f = cap.formula || {}, m = cap.mc, p = cap.params || {}, b = cap.backtest, main = m || f, gap = m ? m.ul / f.ul - 1 : NaN;
  const inside = b && b.realized >= b.lo && b.realized <= b.hi;
  return `${head}
  ${card('🏛️', 'Resultado', `
    <div class="eco-kpis">${kpi('Perda inesperada', `<b style="display:inline;font-size:20px;color:var(--txt)">${money(main.ul)}</b>`, `${pc(main.ulRate, 2)} da exposição`)}${kpi('Perda esperada', money(cap.el), 'coberta por preço e provisão')}${kpi(`Perda no cenário de ${qf(p.conf)}`, money(main.var), 'esperada + inesperada')}${m ? kpi('Média além desse cenário', money(m.es), 'perda média na cauda') : ''}${kpi('Correlação média', pc(cap.rhoMean), 'ponderada pela EAD')}</div>
    <ul class="cr-read"><li>Em ${qf(p.conf)} dos cenários, a perda não passa de <b>${money(main.var)}</b>.</li><li>O capital para o excedente é <b>${money(main.ul)}</b>, ou ${nf(main.ul / cap.el, 1)}× a perda esperada.</li>${m ? `<li>${!(f.ul > 1e-9 * cap.ead) ? 'Sem correlação, toda a perda inesperada vem do tamanho limitado da carteira.' : gap > 0.05 ? `A concentração eleva a perda inesperada em ${pc(gap, 0)}, frente a uma carteira pulverizada.` : 'A simulação fica próxima da fórmula. A concentração pesa pouco.'}</li>` : ''}</ul>
    ${arr(cap.warnings).map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="eco-note">${m ? `Valores da simulação, com ${int(m.sims)} cenários. A 99,9%, espere erro de simulação de 1% a 2%.` : 'Valores da fórmula.'}</div>`)}
  ${card('📈', 'Distribuição das perdas', `${m ? '<div class="cr-chart"><canvas id="cap-ch" role="img" aria-label="Distribuição simulada das perdas da carteira"></canvas></div>' : ''}
    <div class="eco-scroll" style="max-height:none;margin-top:10px"><table class="eco-tbl"><thead><tr><th>Confiança</th>${m ? '<th>Simulação</th>' : ''}<th>Fórmula</th><th>% da EAD</th></tr></thead><tbody>${arr(cap.levels).map((l) => `<tr><td>${qf(l.q)}</td>${m ? `<td>${money(l.mc)}</td>` : ''}<td>${money(l.formula)}</td><td>${pc((m ? l.mc : l.formula) / cap.ead, 2)}</td></tr>`).join('')}</tbody></table></div>
    <div class="eco-note">A fórmula supõe carteira muito pulverizada. A simulação usa a carteira real.</div>`)}
  ${card('🪜', 'Capital por grupo', `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Grupo</th><th>Clientes</th><th>EAD</th><th>Correlação</th><th>Perda esperada</th><th>Perda inesperada</th><th>% da EAD</th><th>% do capital</th></tr></thead><tbody>
    ${arr(cap.groups).map((g) => `<tr><td>${esc(g.label)}</td><td>${int(g.n)}</td><td>${money(g.ead)}</td><td>${pc(g.rho)}</td><td>${money(g.el)}</td><td>${money(g.ul)}</td><td>${pc(g.ulRate, 2)}</td><td>${pc(g.share, 0)}</td></tr>`).join('')}
    <tr><td><b>Total</b></td><td>${int(cap.n)}</td><td>${money(cap.ead)}</td><td>${pc(cap.rhoMean)}</td><td>${money(cap.el)}</td><td><b>${money(f.ul)}</b></td><td>${pc(f.ulRate, 2)}</td><td>100%</td></tr></tbody></table></div><div class="eco-note">Pela fórmula, que permite somar os clientes.</div>`)}
  ${card('🎚️', 'Peso da correlação', `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Correlação</th><th>Perda inesperada</th><th>% da EAD</th></tr></thead><tbody>${arr(cap.sens).map((s) => `<tr><td>${pc(s.rho, 0)}</td><td>${money(s.ul)}</td><td>${pc(s.ul / cap.ead, 2)}</td></tr>`).join('')}</tbody></table></div><div class="eco-note">Fórmula, com a mesma correlação para todos.</div>`)}
  ${b ? card('🔍', `Previsto e ocorrido, com correlação (${esc(b.sample)})`, `<div class="eco-kpis">${kpi('Perda esperada', money(b.expected), `${int(b.n)} clientes`)}${kpi('Perda ocorrida', money(b.realized), `percentil ${int(100 * b.pct)} dos cenários`)}${kpi('Intervalo de 95%', `${money(b.lo)} a ${money(b.hi)}`)}</div><ul class="cr-read"><li>A perda ocorrida está <b>${inside ? 'dentro' : 'fora'}</b> do intervalo.</li><li>Substitui o intervalo da aba 5, que supõe calotes independentes.</li></ul>`) : ''}
  ${card('💾', 'Salvar e exportar', `<div class="eco-row">${live ? '<button class="btn-primary" data-act="save">Salvar no histórico</button>' : ''}<button class="btn-ghost" data-act="xlsx">Excel</button>${live ? '<button class="btn-ghost" data-act="csv">CSV por cliente</button>' : ''}</div>
    <div class="eco-note">Fórmula conferida em scipy. Simulação conferida contra a distribuição exata e simulação independente.</div>
    <div class="eco-note">LGD e exposição fixas, um período e um só fator econômico. Não é capital regulatório.</div>`)}`;
}

export function drawCapChart(root, cap) {
  const h = root.querySelector('#cap-ch'); if (!h || !cap.mc) return {};
  const light = document.documentElement.classList.contains('light'), C = light ? { b: '#2F7DBD', v: '#D13A62', ink: '#55536B' } : { b: '#3F8FD0', v: '#E8557A', ink: '#A5A3C2' };
  const H = arr(cap.mc.hist), top = Math.max(...H.map((q) => q.p)), max = Math.max(H.length ? H[H.length - 1].to : 1, cap.mc.var * 1.02), tk = { color: C.ink, font: { size: 10 } };
  const mark = (label, x, color, dash) => ({ type: 'line', label, data: [{ x, y: 0 }, { x, y: top }], borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash, pointRadius: 0 });
  // histograma como área em degraus, em eixo numérico, para posicionar as marcas com exatidão
  const steps = H.flatMap((q) => [{ x: q.from, y: q.p }, { x: q.to, y: q.p }]);
  return { cap: new Chart(h, { type: 'line', data: { datasets: [mark(`Perda esperada: ${money(cap.el)}`, cap.el, C.ink, [4, 4]), mark(`Cenário de ${qf(cap.params.conf)}: ${money(cap.mc.var)}`, cap.mc.var, C.v, []), { type: 'line', label: 'Cenários simulados', data: steps, borderColor: C.b, backgroundColor: `${C.b}55`, fill: 'origin', borderWidth: 2, pointRadius: 0, tension: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', axis: 'x', intersect: false }, scales: { x: { type: 'linear', min: 0, max, title: { display: true, text: 'Perda da carteira', color: C.ink, font: { size: 11 } }, ticks: { ...tk, maxTicksLimit: 7, maxRotation: 0, callback: (v) => money(v) }, grid: { display: false } }, y: { min: 0, title: { display: true, text: 'Parcela dos cenários', color: C.ink, font: { size: 11 } }, ticks: { ...tk, callback: (v) => pc(v, 0) }, grid: { color: gridColor() } } },
      plugins: { legend: { position: 'bottom', labels: { color: C.ink, boxWidth: 14, boxHeight: 8, font: { size: 11 } } }, tooltip: { filter: (c) => c.datasetIndex === 2, callbacks: { title: () => '', label: (c) => { const q = H[Math.floor(c.dataIndex / 2)]; return q ? `${money(q.from)} a ${money(q.to)}: ${pc(q.p)} dos cenários` : ''; } } } } } }) };
}

export const stripCap = (c, cfg) => { const { capital, ...rest } = c; return { ...rest, cfg }; };
export const capSummary = (c) => (c && c.formula ? [['Perda inesperada', `${money((c.mc || c.formula).ul)} (${qf((c.params || {}).conf)})`]] : []);
export function capSheets(c) {
  return [['Perda inesperada', [['Grupo', 'Clientes', 'EAD', 'Correlação', 'Perda esperada', 'Perda inesperada', '% da EAD', '% do capital'], ...arr(c.groups).map((g) => [g.label, g.n, g.ead, g.rho, g.el, g.ul, g.ulRate, g.share]), ['Total (fórmula)', c.n, c.ead, c.rhoMean, c.el, c.formula.ul, c.formula.ulRate, 1]]],
    ['Cenários', [['Confiança', 'Perda pela fórmula', 'Perda simulada'], ...arr(c.levels).map((l) => [l.q, l.formula, l.mc])]]];
}
