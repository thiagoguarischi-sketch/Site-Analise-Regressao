// DiD moderno (Callaway-Sant'Anna, Sun-Abraham) e Controle Sintético.
// Cálculo no servidor local (/api/econometria/did-modern e /synth); este módulo monta a interface.

import { note } from './conclusaoEco.js';
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 3) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const pf = (p) => (!Number.isFinite(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));
const stars = (p) => (p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');

/* ───────── exemplos ───────── */
function rngFactory(seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  return { rnd, norm };
}
function exampleStaggered() {
  const { rnd, norm } = rngFactory(99);
  const rows = [['id', 'ano', 'inicio', 'tratado', 'y']];
  for (let i = 1; i <= 240; i++) {
    const u = rnd(); const g = u < 0.3 ? 0 : u < 0.5 ? 2014 : u < 0.75 ? 2016 : 2018;
    const a = norm();
    for (let t = 2010; t <= 2020; t++) {
      const post = g > 0 && t >= g; const eff = post ? 0.6 * (t - g + 1) * (g === 2016 ? 1.3 : 1) : 0;
      rows.push([i, t, g, post ? 1 : 0, +(a + 0.15 * (t - 2010) + eff + 0.7 * norm()).toFixed(3)]);
    }
  }
  return rows;
}
function exampleSynth() {
  const { norm } = rngFactory(31);
  const rows = [['estado', 'ano', 'y']];
  const J = 30, T = 25, T0 = 15; const f = Array.from({ length: T }, () => [norm(), norm(), norm()]);
  for (let j = 0; j <= J; j++) {
    const ld = [norm(), norm(), norm()];
    for (let t = 0; t < T; t++) {
      const y = 50 + f[t][0] * ld[0] + f[t][1] * ld[1] + f[t][2] * ld[2] + 0.4 * t + 0.3 * norm() + (j === 0 && t >= T0 ? -4 : 0);
      rows.push([j === 0 ? 'Tratado' : `E${j}`, 1990 + t, +y.toFixed(3)]);
    }
  }
  return rows;
}

/* ───────── gráficos ───────── */
function themeColors() {
  const css = getComputedStyle(document.documentElement); const v = (n, fb) => css.getPropertyValue(n).trim() || fb;
  return { txt: v('--txt', '#ECEDF8'), grid: v('--brd2', '#282944'), a: v('--x', '#7C83FD'), b: v('--y', '#00D4A0'), mute: v('--txt2', '#8987A8') };
}
function lineChart(cv, cfg) {
  if (typeof Chart === 'undefined' || !cv) return null;
  if (cv._chart) cv._chart.destroy();
  cv._chart = new Chart(cv, cfg); return cv._chart;
}

function skeleton() {
  return `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">🧭</div><span>DiD moderno: adoção escalonada (Callaway-Sant'Anna / Sun-Abraham)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Use quando unidades são tratadas em momentos diferentes. O TWFE comum pode ser enviesado nesses casos; estes estimadores comparam cada coorte só com controles limpos.</div>
  <div class="eco-row"><button class="btn-ghost" data-md="ex-did">Carregar exemplo (240 unidades, 3 coortes)</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
  <div class="eco-grid2" style="margin-top:10px">
    <label class="f">Estimador<select id="md-est"><option value="cs">Callaway &amp; Sant'Anna (2021)</option><option value="sa">Sun &amp; Abraham (2021)</option></select></label>
    <label class="f">Unidade<select id="md-unit"></select></label>
    <label class="f">Tempo (numérico)<select id="md-time"></select></label>
    <label class="f">Resultado (Y)<select id="md-y"></select></label>
    <label class="f">Tratamento definido por<select id="md-mode"><option value="gname">Coluna com o período de início (0 ou vazio = nunca tratada)</option><option value="indicator">Indicador 0/1 absorvente (tratada = 1 após o início)</option></select></label>
    <label class="f">Coluna de tratamento<select id="md-g"></select></label>
    <label class="f" data-cs>Controles<select id="md-ctrl"><option value="nevertreated">Nunca tratadas</option><option value="notyettreated">Ainda não tratadas</option></select></label>
    <label class="f" data-cs>Período-base<select id="md-base"><option value="varying">Varying (placebos pré = ATT t vs t−1)</option><option value="universal">Universal (todos vs g−1)</option></select></label>
    <label class="f">Janela: mínimo relativo (opcional)<input id="md-min" type="number" step="1" placeholder="ex.: -4"></label>
    <label class="f">Janela: máximo relativo (opcional)<input id="md-max" type="number" step="1" placeholder="ex.: 5"></label>
  </div>
  <div class="eco-row" style="margin-top:12px"><button class="btn-primary" data-md="run-did">Estimar</button></div>
</div>
<div id="md-did-out"></div>

<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🧪</div><span>Controle sintético</span></div>
  <div class="eco-note" style="margin:0 0 8px">Uma unidade tratada (um país, estado, empresa) contra uma combinação ponderada de doadores. Inferência por placebos no espaço.</div>
  <div class="eco-row"><button class="btn-ghost" data-md="ex-sc">Carregar exemplo (1 tratado + 30 doadores)</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
  <div class="eco-grid2" style="margin-top:10px">
    <label class="f">Unidade<select id="sc-unit"></select></label>
    <label class="f">Tempo (numérico)<select id="sc-time"></select></label>
    <label class="f">Resultado (Y)<select id="sc-y"></select></label>
    <label class="f">Unidade tratada<select id="sc-tr"></select></label>
    <label class="f">1º período pós-tratamento<select id="sc-t0"></select></label>
    <label class="f">Excluir doadores (separe por vírgula)<input id="sc-ex" type="text" placeholder="ex.: E3, E7"></label>
  </div>
  <div class="eco-row" style="margin-top:12px"><button class="btn-primary" data-md="run-sc">Estimar controle sintético</button></div>
</div>
<div id="md-sc-out"></div>`;
}

export function mountModerno(root, ctx) {
  if (!root || root.dataset.mdReady) return;
  root.dataset.mdReady = '1';
  root.innerHTML = skeleton();
  let lastDid = null, lastSc = null;

  const uniq = (col) => { const S = ctx.getS(); const seen = []; const set = new Set(); (S.data[col] || []).forEach((v) => { if (v !== null && v !== undefined && v !== '' && !set.has(String(v))) { set.add(String(v)); seen.push(String(v)); } }); return seen; };

  const refresh = () => {
    const S = ctx.getS(); const cols = S.cols; const nums = cols.filter((c) => S.types[c] === 'num');
    const opt = (l) => l.map((c) => `<option>${esc(c)}</option>`).join('');
    const set = (id, html, re, pool) => { const el = $(id, root), prev = el.value; el.innerHTML = html; if (prev && [...el.options].some((o) => o.value === prev)) el.value = prev; else { const g = (pool || cols).find((c) => re && re.test(c)); if (g) el.value = g; } };
    set('#md-unit', opt(cols), /^(id|unidade|unit|estado|pais)/i); set('#md-time', opt(nums), /^(ano|year|t$|tempo|periodo)/i, nums); set('#md-y', opt(nums), /^(y$|resultado|outcome)/i, nums);
    set('#md-g', opt(nums), /^(inicio|gname|first|adocao|g$)/i, nums);
    set('#sc-unit', opt(cols), /^(estado|unidade|unit|pais|id)/i); set('#sc-time', opt(nums), /^(ano|year|t$|tempo)/i, nums); set('#sc-y', opt(nums), /^(y$|resultado|outcome)/i, nums);
    refreshSc();
  };
  const refreshSc = () => {
    const S = ctx.getS(); if (!S.cols.length) return;
    const u = $('#sc-unit', root).value, tm = $('#sc-time', root).value;
    const us = u ? uniq(u).slice(0, 2000) : [], ts = tm ? [...new Set((S.data[tm] || []).filter((v) => v !== null && v !== ''))].map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
    const keep = (id, vals, pickFn) => { const el = $(id, root), prev = el.value; el.innerHTML = vals.map((v) => `<option>${esc(v)}</option>`).join(''); if (prev && vals.map(String).includes(prev)) el.value = prev; else if (pickFn) { const x = pickFn(vals); if (x !== undefined) el.value = x; } };
    keep('#sc-tr', us, (v) => v.find((x) => /trat|treated|^tr/i.test(x)));
    keep('#sc-t0', ts, (v) => v[Math.floor(v.length * 0.6)]);
  };
  const syncMode = () => { const cs = $('#md-est', root).value === 'cs'; root.querySelectorAll('[data-cs]').forEach((el) => { el.style.display = cs ? '' : 'none'; }); };

  const didParams = () => ({
    unit: $('#md-unit', root).value, time: $('#md-time', root).value, outcome: $('#md-y', root).value,
    gMode: $('#md-mode', root).value, gname: $('#md-g', root).value, treat: $('#md-g', root).value,
    control: $('#md-ctrl', root).value, base: $('#md-base', root).value,
    minRel: $('#md-min', root).value === '' ? null : Number($('#md-min', root).value), maxRel: $('#md-max', root).value === '' ? null : Number($('#md-max', root).value),
  });

  const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
  const rowCI = (r) => `<td>${nf(r.coef, 4)}<i class="st">${stars(r.p)}</i></td><td>${nf(r.se, 4)}</td><td>${pf(r.p)}</td><td>[${nf(r.ci_low, 4)}; ${nf(r.ci_high, 4)}]</td>`;

  const renderDid = (res) => {
    const out = $('#md-did-out', root);
    let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">📈</div><span>${esc(res.method)}</span></div>
      <div class="eco-kpis">${kp('Unidades', res.n_units)}${kp('Períodos', res.n_periods)}${kp('Nunca tratadas', res.n_never_treated)}${kp('Coortes', res.cohorts.map((c) => `${c.g} (${c.n})`).join(' · '))}
      ${res.overall_att ? kp('ATT médio pós-tratamento', `${nf(res.overall_att.coef, 4)}<i class="st">${stars(res.overall_att.p)}</i> <small>EP ${nf(res.overall_att.se, 4)}</small>`) : ''}
      ${res.pretest ? kp('Teste de pré-tendências (Wald)', `${nf(res.pretest.wald, 2)} <small>gl ${res.pretest.df} · p ${pf(res.pretest.p)}</small>`) : ''}</div>`;
    if (res.dropped_unbalanced) h += `<div class="eco-warn">${res.dropped_unbalanced} unidade(s) com painel incompleto foram descartadas (o estimador exige painel balanceado).</div>`;
    if (res.dropped_always_treated) h += `<div class="eco-warn">${res.dropped_always_treated} unidade(s) já tratadas no primeiro período foram descartadas.</div>`;
    if (res.note) h += `<div class="eco-note">${esc(res.note)}</div>`;
    if (res.pretest && res.pretest.p < 0.05) h += '<div class="eco-warn">O teste rejeita tendências paralelas pré-tratamento (p &lt; 0,05): o efeito estimado pode estar contaminado.</div>';
    h += `<div style="height:360px;margin-top:10px"><canvas id="md-evchart"></canvas></div>
      <div class="eco-row" style="margin-top:8px"><button class="btn-ghost" data-md="ev-png">Baixar gráfico (PNG)</button><button class="btn-ghost" data-md="ev-csv">Baixar coeficientes (CSV)</button></div>
      <div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Período relativo</th><th>Efeito</th><th>EP</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>` +
      res.event_study.periods.map((p) => `<tr${p.ref ? ' style="opacity:.7"' : ''}><td>${p.k}${p.ref ? ' (ref.)' : ''}</td>${p.ref ? '<td>0</td><td colspan="3">referência</td>' : rowCI(p)}</tr>`).join('') + '</tbody></table></div>';
    if (res.by_group && res.by_group.length) {
      h += '<h4 class="eco-h">Efeito por coorte (média dos períodos pós)</h4><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Coorte (início)</th><th>Unidades</th><th>Efeito</th><th>EP</th><th>p-valor</th><th>IC 95%</th></tr></thead><tbody>' +
        res.by_group.map((g) => `<tr><td>${esc(g.group)}</td><td>${g.n_units}</td>${rowCI(g)}</tr>`).join('') + '</tbody></table></div>';
    }
    out.innerHTML = h + '</div>'; note(out, 'cs', res);
    const cv = $('#md-evchart', root);
    if (cv && ctx.chartConfig) lineChart(cv, ctx.chartConfig(res, false));
  };

  const runDid = async () => {
    const out = $('#md-did-out', root); const S = ctx.getS();
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo.</div>'; return; }
    const p = didParams(); const est = $('#md-est', root).value;
    out.innerHTML = '<div class="eco-note">Estimando…</div>';
    try {
      const res = await ctx.api(est === 'cs' ? '/did-cs' : '/did-sa', { dados: { columns: ctx.columnsPayload([p.unit, p.time, p.outcome, p.gname]) }, params: p });
      res._y = p.outcome; lastDid = res; renderDid(res);
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  const renderSc = (r) => {
    const out = $('#md-sc-out', root);
    let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🧪</div><span>Controle sintético — ${esc(r.treated_unit)}</span></div>
      <div class="eco-kpis">${kp('Efeito médio pós (ATT)', nf(r.att, 4))}${kp('RMSPE pré', nf(r.pre_rmspe, 4))}${kp('RMSPE pós', nf(r.post_rmspe, 4))}${kp('Razão pós/pré', nf(r.rmspe_ratio, 2))}
      ${r.placebo.p_value !== null ? kp('p-valor (placebos)', `${nf(r.placebo.p_value, 3)} <small>${r.placebo.n} doadores</small>`) : ''}
      ${r.placebo.p_value_filtered !== null ? kp('p-valor (bons ajustes)', `${nf(r.placebo.p_value_filtered, 3)} <small>${r.placebo.n_filtered} placebos</small>`) : ''}${kp('Doadores / pré / pós', `${r.n_donors} / ${r.n_pre} / ${r.n_post}`)}</div>`;
    if (r.dropped_donors_incomplete) h += `<div class="eco-warn">${r.dropped_donors_incomplete} doador(es) com períodos faltantes foram descartados.</div>`;
    if (r.pre_rmspe > 0 && r.rmspe_ratio < 2) h += '<div class="eco-warn">Razão RMSPE baixa: o efeito pós-tratamento é pequeno diante do erro de ajuste pré-tratamento.</div>';
    h += `<div style="height:300px;margin-top:10px"><canvas id="sc-chart1"></canvas></div><div style="height:300px;margin-top:10px"><canvas id="sc-chart2"></canvas></div>
      <div class="eco-note">Gráfico 2: diferença (tratado − sintético). Linhas cinzas: placebos (doadores tratados como falsos tratados).</div>
      <h4 class="eco-h">Pesos dos doadores</h4><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Doador</th><th>Peso</th></tr></thead><tbody>${r.weights.map((w) => `<tr><td>${esc(w.unit)}</td><td>${nf(w.weight, 4)}</td></tr>`).join('')}</tbody></table></div>
      <div class="eco-row" style="margin-top:8px"><button class="btn-ghost" data-md="sc-csv">Baixar trajetórias (CSV)</button></div></div>`;
    out.innerHTML = h; note(out, 'sc', r);
    const c = themeColors(); const labels = r.times;
    const axes = (yt) => ({ x: { ticks: { color: c.txt }, grid: { color: c.grid }, title: { display: true, text: 'Tempo', color: c.txt } }, y: { ticks: { color: c.txt }, grid: { color: c.grid }, title: { display: !!yt, text: yt, color: c.txt } } });
    const vline = { id: 'tline', afterDraw(ch) { const { ctx: g, scales: { x }, chartArea: a } = ch; const i = labels.indexOf(r.treat_time); if (i < 0) return; const px = x.getPixelForValue(i); g.save(); g.strokeStyle = c.mute; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(px, a.top); g.lineTo(px, a.bottom); g.stroke(); g.restore(); } };
    lineChart($('#sc-chart1', root), { type: 'line', data: { labels, datasets: [{ label: 'Tratado', data: r.treated, borderColor: c.b, backgroundColor: c.b, pointRadius: 2, borderWidth: 2.2 }, { label: 'Sintético', data: r.synthetic, borderColor: c.a, backgroundColor: c.a, borderDash: [6, 4], pointRadius: 2, borderWidth: 2.2 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: c.txt } } }, scales: axes('Resultado') }, plugins: [vline] });
    const pl = r.placebo.units.map((u) => ({ label: u.unit, data: u.gap, borderColor: 'rgba(150,150,170,.35)', borderWidth: 1, pointRadius: 0 }));
    lineChart($('#sc-chart2', root), { type: 'line', data: { labels, datasets: [...pl, { label: 'Tratado − sintético', data: r.gap, borderColor: c.b, borderWidth: 3, pointRadius: 2 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: axes('Diferença') }, plugins: [vline] });
  };

  const runSc = async () => {
    const out = $('#md-sc-out', root); const S = ctx.getS();
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo.</div>'; return; }
    const p = { unit: $('#sc-unit', root).value, time: $('#sc-time', root).value, outcome: $('#sc-y', root).value, treatedUnit: $('#sc-tr', root).value, treatTime: Number($('#sc-t0', root).value), exclude: $('#sc-ex', root).value.split(',').map((x) => x.trim()).filter(Boolean), placebo: true };
    out.innerHTML = '<div class="eco-note">Estimando (inclui placebos)…</div>';
    try { const res = await ctx.api('/synth', { dados: { columns: ctx.columnsPayload([p.unit, p.time, p.outcome]) }, params: p }); lastSc = res; renderSc(res); }
    catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-md]'); if (!b) return; const a = b.dataset.md;
    if (a === 'ex-did') { ctx.setTable(exampleStaggered()); refresh(); $('#md-g', root).value = 'inicio'; ctx.toast('Exemplo escalonado carregado (efeito cresce com o tempo de exposição).'); }
    else if (a === 'ex-sc') { ctx.setTable(exampleSynth()); refresh(); $('#sc-unit', root).value = 'estado'; refreshSc(); $('#sc-tr', root).value = 'Tratado'; $('#sc-t0', root).value = '2005'; ctx.toast('Exemplo de controle sintético carregado (tratado a partir de 2005).'); }
    else if (a === 'run-did') runDid();
    else if (a === 'run-sc') runSc();
    else if (a === 'ev-csv' && lastDid) {
      const rows = [['periodo_relativo', 'efeito', 'erro_padrao', 'p_valor', 'ic95_inf', 'ic95_sup']]; lastDid.event_study.periods.forEach((p) => rows.push([p.k, p.coef, p.se, p.p, p.ci_low, p.ci_high]));
      ctx.download('did_moderno_event_study.csv', '\uFEFF' + rows.map((r) => r.map((x) => (x === null || x === undefined || Number.isNaN(x) ? '' : String(x).replace('.', ','))).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
    } else if (a === 'ev-png' && lastDid && ctx.chartPNG) { const l = document.createElement('a'); l.href = ctx.chartPNG(lastDid); l.download = 'did_moderno_event_study.png'; document.body.appendChild(l); l.click(); l.remove(); }
    else if (a === 'sc-csv' && lastSc) {
      const rows = [['tempo', 'tratado', 'sintetico', 'diferenca']]; lastSc.times.forEach((t, i) => rows.push([t, lastSc.treated[i], lastSc.synthetic[i], lastSc.gap[i]]));
      ctx.download('controle_sintetico.csv', '\uFEFF' + rows.map((r) => r.map((x) => String(x).replace('.', ',')).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
    }
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'md-est') syncMode(); if (e.target.id === 'sc-unit' || e.target.id === 'sc-time') refreshSc(); });
  root._mdRefresh = () => { refresh(); syncMode(); };
  refresh(); syncMode();
}
