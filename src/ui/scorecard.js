// Subaba "Scorecard" do Risco de Crédito: apresentação de WoE, IV, pontos e ratings.
// O cálculo roda no servidor (/api/credito/scorecard).

import { esc } from '../core/utils.js';
import { gridColor } from '../charts/baseChart.js';
import { toNum } from './econometria.js';

const ok = Number.isFinite;
const arr = (v) => (Array.isArray(v) ? v : []);
const nf = (x, d = 3) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const vf = (x) => (ok(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { maximumFractionDigits: 4 }) : '–');
const int = (x) => (ok(x) ? Math.round(x).toLocaleString(document.documentElement.lang || 'pt-BR') : '–');
const pc = (x, d = 1) => (ok(x) ? `${nf(100 * x, d)}%` : '–');
const pf = (p) => (!ok(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));
// Campos digitados em pt-BR: "3.000" é três mil
const ptNum = (s) => toNum(/^\s*-?\d{1,3}(\.\d{3})+\s*$/.test(s) ? s.replace(/\./g, '') : s);
const kpi = (b, v, note = '') => `<div class="eco-kpi"><b>${b}</b><span>${v}</span>${note ? `<div class="eco-note" style="margin-top:3px">${note}</div>` : ''}</div>`;
const card = (icon, title, body) => `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(63,143,208,.15)">${icon}</div><span>${title}</span></div>${body}</div>`;

const DEF = { maxBins: 5, monotonic: true, minIV: 0.02, baseScore: 600, baseOdds: 50, pdo: 20, cuts: [], ratingCuts: [] };
export function scoreDefaults(p = {}) {
  const o = { ...DEF };
  ['maxBins', 'minIV', 'baseScore', 'baseOdds', 'pdo'].forEach((k) => { if (ok(p[k])) o[k] = p[k]; });
  if (p.monotonic === false) o.monotonic = false;
  o.cuts = arr(p.cuts).filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name, cuts: arr(c.cuts).filter(ok) }));
  o.ratingCuts = arr(p.ratingCuts).filter(ok);
  return o;
}
export const scoreRequest = (r, cfg) => ({ target: r.target, event: r.event, vars: r.vars, testFrac: r.testFrac, seed: r.seed, ...(r.cut ? { dateCol: r.dateCol, cut: r.cut } : {}), ...cfg });

function parseList(text, what) {
  const out = text.split(';').map((s) => s.trim()).filter(Boolean).map(ptNum);
  if (out.some((v) => !ok(v))) throw new Error(`Cortes inválidos em ${what}. Separe por ponto e vírgula.`);
  return out;
}
const joinList = (a) => arr(a).map((v) => String(v).replace('.', ',')).join('; ');
// Lê a configuração da tela. Um corte só vira manual quando o usuário altera o campo.
export function scoreParams(root, cur) {
  const o = { ...cur }, q = (k) => root.querySelector(`[data-sc="${k}"]`);
  ['maxBins', 'minIV', 'baseScore', 'baseOdds', 'pdo'].forEach((k) => { const el = q(k); if (el) { o[k] = ptNum(el.value); if (!ok(o[k])) throw new Error('Há um parâmetro inválido.'); } });
  if (q('monotonic')) o.monotonic = q('monotonic').checked;
  const cuts = new Map(cur.cuts.map((c) => [c.name, c.cuts]));
  root.querySelectorAll('[data-cuts]').forEach((el) => {
    if (el.value.trim() === el.dataset.orig) return;
    const v = parseList(el.value, el.dataset.cuts); if (v.length) cuts.set(el.dataset.cuts, v); else cuts.delete(el.dataset.cuts);
  });
  o.cuts = [...cuts].map(([name, c]) => ({ name, cuts: c }));
  const rt = root.querySelector('#sc-rating-cuts');
  if (rt && rt.value.trim() !== rt.dataset.orig) o.ratingCuts = parseList(rt.value, 'ratings');
  return o;
}

const binLabel = (v, b) => (b.missing ? 'sem informação' : v.type === 'cat' ? arr(b.levels).join(', ') : !ok(b.lo) && !ok(b.hi) ? 'todos' : !ok(b.lo) ? `até ${vf(b.hi)}` : !ok(b.hi) ? `acima de ${vf(b.lo)}` : `${vf(b.lo)} a ${vf(b.hi)}`);
const ivWord = (x) => (x < 0.02 ? 'irrelevante' : x < 0.1 ? 'fraco' : x < 0.3 ? 'médio' : x <= 0.5 ? 'forte' : 'muito alto');
const main = (s) => s.test || s.train || {};

export function scoreSection({ r, sc, cfg, live }) {
  const inp = (k, l, v) => `<label class="f">${l}<input type="text" inputmode="decimal" data-sc="${k}" value="${esc(String(v).replace('.', document.documentElement.lang === 'en' ? '.' : ','))}"></label>`;
  const config = live ? card('🎯', `Scorecard${r.demo ? ' <span class="eco-badge cat">dados fictícios</span>' : ''}`, `
    <div class="eco-note" style="margin:0 0 10px;font-size:12.5px">Transforma o risco em pontos. Mais pontos, menor risco. Usa as variáveis e as amostras da aba 1.</div>
    <div class="eco-grid2">
      ${inp('baseScore', 'Pontuação-base', cfg.baseScore)}${inp('baseOdds', 'Bons por mau na pontuação-base', cfg.baseOdds)}${inp('pdo', 'Pontos para dobrar a chance (PDO)', cfg.pdo)}
      ${inp('maxBins', 'Máximo de faixas por variável', cfg.maxBins)}${inp('minIV', 'IV mínimo para entrar', cfg.minIV)}
    </div>
    <label style="display:inline-flex;gap:8px;align-items:center;font-size:12.5px;margin-top:12px;cursor:pointer"><input type="checkbox" data-sc="monotonic"${cfg.monotonic ? ' checked' : ''}>Exigir risco crescente ou decrescente nas variáveis numéricas</label>
    <div class="eco-row" style="margin-top:14px"><button class="btn-primary" data-act="score">${sc ? 'Recalcular' : 'Gerar scorecard'}</button>${sc && (cfg.cuts.length || cfg.ratingCuts.length) ? '<button class="btn-ghost" data-act="score-auto">Voltar aos cortes automáticos</button>' : ''}<span class="eco-msg" id="sc-msg" role="status"></span></div>`) : '';
  if (!sc) return config || card('🎯', 'Scorecard', '<div class="eco-note" style="font-size:13px">Este modelo foi salvo sem scorecard.</div>');
  const m = main(sc), pm = main(r), t = !!sc.test, used = arr(sc.vars).filter((v) => v.used), p = sc.params || {};
  const same = ok(m.n) && m.n === pm.n;
  return `${config}
  ${card('🏁', `Resultado${t ? ' (teste)' : ''}`, `
    <div class="eco-kpis">
      ${kpi('AUC do scorecard', nf(m.auc), `modelo de PD: ${nf(pm.auc)}`)}
      ${kpi('Gini', nf(m.gini))}${kpi('KS', pc(m.ks))}
      ${kpi('Faixa de pontuação', `${int(sc.scoreMin)} a ${int(sc.scoreMax)}`, 'mínimo e máximo possíveis')}
      ${kpi('Variáveis usadas', `${int(used.length)} de ${int(arr(sc.vars).length)}`)}
      ${ok(sc.psi) ? kpi('PSI entre amostras', nf(sc.psi), sc.psi < 0.1 ? 'estável' : sc.psi < 0.25 ? 'mudança moderada' : 'mudança forte') : ''}
    </div>
    ${arr(sc.warnings).map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('')}
    <div class="eco-note">${same ? '' : 'As amostras do scorecard e da PD diferem, pois o scorecard aproveita dados faltantes. '}${sc.split === 'periodo' ? 'O PSI compara o período de estimação com o de teste.' : 'O PSI aqui compara amostras sorteadas. Para monitorar, compare períodos.'}</div>`)}
  ${card('📊', 'Poder de cada variável', `
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>IV</th><th>Força</th><th>β</th><th>p-valor</th>${live ? '<th style="text-align:left">Cortes</th>' : ''}</tr></thead><tbody>
    ${arr(sc.vars).slice().sort((a, b) => b.iv - a.iv).map((v) => `<tr${v.used ? '' : ' style="opacity:.65"'}><td>${esc(v.name)}${v.used ? '' : ' (fora)'}</td><td>${nf(v.iv)}</td><td>${v.leak ? 'vazamento?' : ivWord(v.iv)}</td><td>${nf(v.beta)}</td><td>${pf(v.p)}</td>${live ? `<td style="text-align:left">${v.type === 'num' ? `<input type="text" data-cuts="${esc(v.name)}" data-orig="${esc(joinList(v.cuts))}" value="${esc(joinList(v.cuts))}" aria-label="Cortes de ${esc(v.name)}" style="width:min(260px,60vw)">${v.manual ? ' <span class="eco-badge num">manual</span>' : ''}` : 'por categoria'}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>
    ${live ? '<div class="eco-row" style="margin-top:10px"><button class="btn-ghost" data-act="score">Aplicar cortes</button><span class="eco-note" style="margin:0">Separe por ponto e vírgula. Vazio volta ao automático.</span></div>' : ''}
    <div class="eco-note">IV: fraco até 0,1; médio até 0,3; forte até 0,5. Convenção usual. β negativo é o esperado.</div>`)}
  ${card('🧾', 'Tabela de pontos', `
    <div class="eco-scroll" style="max-height:560px"><table class="eco-tbl"><thead><tr><th>Variável</th><th style="text-align:left">Faixa</th><th>Clientes</th><th>Inadimplência</th><th>WoE</th><th>Pontos</th></tr></thead><tbody>
    ${used.map((v) => arr(v.bins).map((b, i) => `<tr><td>${i ? '' : `<b>${esc(v.name)}</b>`}</td><td style="text-align:left;white-space:normal">${esc(binLabel(v, b))}</td><td>${int(b.n)}</td><td>${pc(b.rate)}</td><td>${nf(b.woe)}</td><td><b>${int(b.points)}</b></td></tr>`).join('')).join('')}
    </tbody></table></div>
    <div class="eco-note">Amostra de estimação. O corte superior pertence à faixa. WoE positivo indica risco abaixo da média.</div>`)}
  ${card('🏷️', 'Ratings', `
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Rating</th><th>Pontuação</th><th>Clientes${t ? ' (teste)' : ''}</th><th>PD média</th><th>Observada</th><th>Observada na estimação</th></tr></thead><tbody>
    ${arr(sc.ratings).map((g) => { const e = g.test || g.train || {}; return `<tr><td><b>${esc(g.grade)}</b></td><td>${!ok(g.min) && !ok(g.max) ? 'todas' : !ok(g.min) ? `abaixo de ${int(g.max)}` : !ok(g.max) ? `${int(g.min)} ou mais` : `${int(g.min)} a ${int(g.max - 1)}`}</td><td>${int(e.n)} (${pc(e.share, 0)})</td><td>${pc(e.pdMean)}</td><td>${pc(e.rate)}</td><td>${pc((g.train || {}).rate)}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${live ? `<div class="eco-row" style="margin-top:10px"><label class="f" style="flex:1;min-width:220px">Pontuação mínima de cada rating, do melhor ao pior<input type="text" id="sc-rating-cuts" data-orig="${esc(joinList(sc.ratingCuts))}" value="${esc(joinList(sc.ratingCuts))}"></label><button class="btn-ghost" data-act="score" style="align-self:flex-end">Aplicar ratings</button></div>` : ''}
    <div class="eco-note">${arr(p.ratingCuts).length ? 'Cortes definidos manualmente.' : 'Automático: cinco grupos de tamanho parecido na estimação.'} Não equivale a rating de agência.</div>`)}
  ${card('📈', 'Gráficos', `<div class="cr-charts">
    <div><h4 class="eco-h">Pontuação de bons e maus${t ? ' (teste)' : ''}</h4><div class="cr-chart"><canvas id="sc-hist" role="img" aria-label="Distribuição da pontuação de bons e maus"></canvas></div></div>
    <div><h4 class="eco-h">Inadimplência por rating${t ? ' (teste)' : ''}</h4><div class="cr-chart"><canvas id="sc-rat" role="img" aria-label="PD prevista e inadimplência observada por rating"></canvas></div></div>
  </div>`)}
  ${card('🧮', 'Pontuar um cliente', `<div class="eco-grid2">${used.map((v, i) => { const q = arr(v.bins).filter((b) => !b.missing), miss = arr(v.bins).some((b) => b.missing); return `<label class="f">${esc(v.name)}${v.type === 'cat'
    ? `<select data-ssim="${i}">${q.flatMap((b) => arr(b.levels)).map((l) => `<option value="v${esc(l)}">${esc(l)}</option>`).join('')}${miss ? '<option value="">sem informação</option>' : ''}</select>`
    : `<input type="text" inputmode="decimal" data-ssim="${i}" value="${esc(String(v.median ?? '').replace('.', document.documentElement.lang === 'en' ? '.' : ','))}">`}</label>`; }).join('')}</div><div id="sc-sim" style="margin-top:12px" aria-live="polite"></div>`)}
  ${card('💾', 'Salvar e exportar', `<div class="eco-row">${live ? '<button class="btn-primary" data-act="save">Salvar no histórico</button>' : ''}<button class="btn-ghost" data-act="xlsx">Excel</button>${live ? '<button class="btn-ghost" data-act="csv">CSV com pontuação</button>' : ''}</div>
    <div class="eco-note">Salva junto com o modelo de PD, com o nome da aba 2. Clientes sem algum dado não entram na lista exportada.</div>
    <div class="eco-note">Conferido contra optbinning, statsmodels e scikit-learn, em 3 bases simuladas. Fator ${nf(sc.factor, 4)}; deslocamento ${nf(sc.offset, 2)}; ${int(p.baseScore)} pontos = ${vf(p.baseOdds)} bons por mau.</div>`)}`;
}

export function simulateScore(root, sc) {
  const out = root.querySelector('#sc-sim'); if (!out) return;
  const used = arr(sc.vars).filter((v) => v.used), parts = [];
  for (const el of root.querySelectorAll('[data-ssim]')) {
    const v = used[el.dataset.ssim]; let b;
    if (el.value.trim() === '') b = v.bins.find((q) => q.missing);
    else if (v.type === 'cat') b = v.bins.find((q) => arr(q.levels).includes(el.value.slice(1)));
    else { const x = ptNum(el.value); if (!ok(x)) { out.innerHTML = `<div class="eco-err">Valor inválido em ${esc(v.name)}.</div>`; return; } b = v.bins.find((q) => !q.missing && (!ok(q.hi) || x <= q.hi)); }
    parts.push({ v, label: b ? binLabel(v, b) : 'sem informação (neutro)', pts: b ? b.points : v.neutral, top: Math.max(...v.bins.map((q) => q.points)) });
  }
  const s = parts.reduce((a, q) => a + q.pts, 0), pd = 1 / (1 + Math.exp((s - sc.offset) / sc.factor));
  const g = arr(sc.ratings).find((q) => !ok(q.min) || s >= q.min) || {};
  const lost = parts.filter((q) => q.top > q.pts).sort((a, b) => (b.top - b.pts) - (a.top - a.pts)).slice(0, 3);
  out.innerHTML = `<div class="eco-kpis" style="margin:0 0 10px">${kpi('Pontuação', `<b style="display:inline;font-size:22px;color:var(--txt)">${int(s)}</b>`)}${kpi('Rating', esc(g.grade ?? '–'))}${kpi('PD', pc(pd, 2))}</div>
    <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th style="text-align:left">Faixa</th><th>Pontos</th><th>Máximo</th></tr></thead><tbody>${parts.map((q) => `<tr><td>${esc(q.v.name)}</td><td style="text-align:left">${esc(q.label)}</td><td>${int(q.pts)}</td><td>${int(q.top)}</td></tr>`).join('')}</tbody></table></div>
    ${lost.length ? `<div class="eco-note">Mais pontos perdidos: ${lost.map((q) => `${esc(q.v.name)} (−${int(q.top - q.pts)})`).join(', ')}.</div>` : ''}`;
}

export function drawScoreCharts(root, sc) {
  const h = root.querySelector('#sc-hist'), q = root.querySelector('#sc-rat'); if (!h || !q) return {};
  const light = document.documentElement.classList.contains('light');
  const C = light ? { a: '#5A62F0', t: '#00916D', bad: '#D13A62', good: '#2F7DBD', ink: '#55536B' } : { a: '#7C83FD', t: '#00A87F', bad: '#E8557A', good: '#3F8FD0', ink: '#A5A3C2' };
  const opts = (x, y, title) => ({ responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
    scales: { x: { title: { display: true, text: x, color: C.ink, font: { size: 11 } }, ticks: { color: C.ink, font: { size: 10 }, maxRotation: 0 }, grid: { display: false } }, y: { min: 0, title: { display: true, text: y, color: C.ink, font: { size: 11 } }, ticks: { color: C.ink, font: { size: 10 }, callback: (v) => pc(v, 0) }, grid: { color: gridColor() } } },
    plugins: { legend: { position: 'bottom', labels: { color: C.ink, boxWidth: 14, boxHeight: 8, font: { size: 11 } } }, tooltip: { callbacks: { title, label: (c) => `${c.dataset.label}: ${pc(c.parsed.y)}` } } } });
  const H = arr(sc.hist), R = arr(sc.ratings), e = R.map((g) => g.test || g.train || {});
  const bar = (label, data, color) => ({ type: 'bar', label, data, backgroundColor: color, borderRadius: 4, maxBarThickness: 24 });
  return {
    hist: new Chart(h, { type: 'bar', data: { labels: H.map((b) => int(b.from)), datasets: [bar('Bons', H.map((b) => b.good), C.good), bar('Maus', H.map((b) => b.bad), C.bad)] }, options: opts('Pontuação (início da faixa)', 'Parcela de cada grupo', (i) => (i.length ? `${int(H[i[0].dataIndex].from)} a ${int(H[i[0].dataIndex].to - 1)} pontos` : '')) }),
    rat: new Chart(q, { data: { labels: R.map((g) => g.grade), datasets: [{ type: 'line', label: 'PD prevista', data: e.map((g) => g.pdMean), borderColor: C.ink, backgroundColor: C.ink, borderWidth: 2, pointRadius: 4, order: 0 }, { ...bar('Inadimplência observada', e.map((g) => g.rate), sc.test ? C.t : C.a), order: 1 }] }, options: opts('Rating (A = menor risco)', 'Taxa', (i) => (i.length ? `Rating ${i[0].label}` : '')) }),
  };
}

export const stripScore = (sc) => { const { rows, y, pd, isTest, score, grade, ...rest } = sc; return rest; };
export function scoreSummary(sc) {
  if (!sc || typeof sc !== 'object') return [];
  const m = main(sc);
  return [['AUC do scorecard', nf(m.auc)], ['Pontuação', `${int(sc.scoreMin)} a ${int(sc.scoreMax)}`], ['Ratings', String(arr(sc.ratings).length)]];
}
export function scoreSheets(sc) {
  return [
    ['Scorecard', [['Variável', 'Faixa', 'Clientes', 'Bons', 'Maus', 'Inadimplência', 'WoE', 'IV da faixa', 'Pontos'], ...arr(sc.vars).filter((v) => v.used).flatMap((v) => arr(v.bins).map((b) => [v.name, binLabel(v, b), b.n, b.good, b.bad, b.rate, b.woe, b.iv, b.points]))]],
    ['IV', [['Variável', 'IV', 'Força', 'Usada', 'Beta', 'p-valor'], ...arr(sc.vars).map((v) => [v.name, v.iv, ivWord(v.iv), v.used ? 'sim' : 'não', v.beta, v.p])]],
    ['Ratings', [['Rating', 'Pontuação mínima', 'Clientes', 'Parcela', 'PD média', 'Observada', 'Observada na estimação'], ...arr(sc.ratings).map((g) => { const e = g.test || g.train; return [g.grade, g.min, e.n, e.share, e.pdMean, e.rate, g.train.rate]; })]],
  ];
}
