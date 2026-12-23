// Mercado geográfico por distância: áreas locais ao redor de cada estabelecimento, HHI local por raio,
// sobreposição entre as partes e raio de influência (percentis de deslocamento dos clientes).
// Cálculo 100% local no navegador. A distância é em linha reta (círculo máximo); não é tempo de viagem.
import { note } from './conclusaoEco.js';
import { classifyCADE } from './antitruste.js';

/* ───────────── cálculo (puro) ───────────── */
const R_TERRA = 6371.0088; // km (raio médio)
export function haversine(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R_TERRA * Math.asin(Math.min(1, Math.sqrt(a)));
}
// stores: [{id, firm, lat, lon, w}]
export function distMatrix(stores, factor = 1) {
  const n = stores.length, D = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = factor * haversine(stores[i].lat, stores[i].lon, stores[j].lat, stores[j].lon); D[i][j] = d; D[j][i] = d; }
  return D;
}
// Área local ao redor da loja c com raio R: todas as lojas a distância ≤ R (inclui a própria).
export function localArea(stores, D, c, R) {
  const by = new Map(); let tot = 0, n = 0;
  for (let j = 0; j < stores.length; j++) if (D[c][j] <= R + 1e-9) { by.set(stores[j].firm, (by.get(stores[j].firm) || 0) + stores[j].w); tot += stores[j].w; n++; }
  const sh = new Map([...by].map(([f, v]) => [f, tot > 0 ? (100 * v) / tot : 0]));
  let H = 0; sh.forEach((s) => { H += s * s; });
  return { n, tot, sh, H };
}
export function analyzeRadius(stores, D, A, B, R) {
  const rows = [];
  stores.forEach((s, c) => {
    if (s.firm !== A && s.firm !== B) return;
    const a = localArea(stores, D, c, R);
    const sA = a.sh.get(A) || 0, sB = a.sh.get(B) || 0;
    const overlap = sA > 0 && sB > 0, delta = 2 * sA * sB, post = a.H + delta;
    const cl = overlap ? classifyCADE(post, delta) : null;
    rows.push({ id: s.id, firm: s.firm, n: a.n, sA, sB, H: a.H, post, delta, overlap, flag: !!(cl && cl.flag), nivel: cl ? cl.nivel : '—', w: s.w });
  });
  const wParties = rows.reduce((t, r) => t + r.w, 0);
  const ov = rows.filter((r) => r.overlap), fl = rows.filter((r) => r.flag);
  return {
    R, rows,
    n_areas: rows.length, n_overlap: ov.length, n_flag: fl.length,
    pct_overlap: rows.length ? (100 * ov.length) / rows.length : 0,
    pct_flag: rows.length ? (100 * fl.length) / rows.length : 0,
    pct_w_flag: wParties > 0 ? (100 * fl.reduce((t, r) => t + r.w, 0)) / wParties : 0,
    maxDelta: ov.length ? Math.max(...ov.map((r) => r.delta)) : 0,
    meanDelta: ov.length ? ov.reduce((t, r) => t + r.delta, 0) / ov.length : 0,
  };
}
// Percentil ponderado: menor distância cujo peso acumulado alcança q·total.
export function wQuantile(vals, ws, q) {
  const idx = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const tot = ws.reduce((s, x) => s + x, 0); if (!(tot > 0)) return NaN;
  let cum = 0; for (const i of idx) { cum += ws[i]; if (cum >= q * tot - 1e-12) return vals[i]; }
  return vals[idx[idx.length - 1]];
}
// clientes: [{lat, lon, id (loja escolhida), w}]
export function catchment(stores, clients, factor = 1, qs = [0.5, 0.8, 0.9, 0.95]) {
  const byId = new Map(stores.map((s) => [String(s.id), s]));
  const per = new Map(); const all = { d: [], w: [] }; let skipped = 0;
  clients.forEach((c) => {
    const s = byId.get(String(c.id)); if (!s) { skipped++; return; }
    const d = factor * haversine(c.lat, c.lon, s.lat, s.lon);
    if (!per.has(s.id)) per.set(s.id, { d: [], w: [] });
    const p = per.get(s.id); p.d.push(d); p.w.push(c.w); all.d.push(d); all.w.push(c.w);
  });
  const stat = (o) => ({ n: o.d.length, w: o.w.reduce((s, x) => s + x, 0), mean: o.w.reduce((s, x, i) => s + x * o.d[i], 0) / o.w.reduce((s, x) => s + x, 0), q: qs.map((q) => wQuantile(o.d, o.w, q)) });
  return { qs, pooled: all.d.length ? stat(all) : null, per: [...per].map(([id, o]) => ({ id, firm: byId.get(String(id)).firm, ...stat(o) })), skipped };
}

/* ───────────── interface ───────────── */
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const PAL = ['#7c83fd', '#00d4a0', '#ffc254', '#ff6b8a', '#5ac8fa', '#c084fc', '#a3e635', '#fb923c', '#94a3b8'];

// Dados sintéticos (não reais): 5 redes em 40 pontos; clientes escolhem a loja com ruído.
export function exampleGeo() {
  let s = 77; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const nrm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const firms = ['Rede A', 'Rede B', 'Rede C', 'Rede D', 'Rede E'];
  const stores = [['id', 'empresa', 'lat', 'lon', 'vendas']];
  const pts = [];
  for (let i = 0; i < 40; i++) {
    const f = i < 10 ? 0 : i < 18 ? 1 : i < 27 ? 2 : i < 34 ? 3 : 4;
    const lat = -22.9 + 0.12 * nrm(), lon = -43.2 + 0.12 * nrm();
    const v = Math.round(800 + 600 * rnd());
    stores.push([`L${i + 1}`, firms[f], +lat.toFixed(5), +lon.toFixed(5), v]); pts.push({ id: `L${i + 1}`, lat, lon });
  }
  const cl = ['lat;lon;loja_id;peso'];
  for (let k = 0; k < 700; k++) {
    const lat = -22.9 + 0.13 * nrm(), lon = -43.2 + 0.13 * nrm();
    let best = null, bu = -1e9;
    pts.forEach((p) => { const d = haversine(lat, lon, p.lat, p.lon); const u = -d + 1.5 * -Math.log(-Math.log(Math.min(rnd(), 0.999999) + 1e-12)); if (u > bu) { bu = u; best = p; } });
    cl.push(`${lat.toFixed(5)};${lon.toFixed(5)};${best.id};1`);
  }
  return { stores, clients: cl.join('\n') };
}
function parseClients(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim(); if (!s || /^lat/i.test(s)) continue;
    const p = s.split(/[;\t]/).map((x) => x.trim());
    if (p.length < 3) throw new Error(`Linha inválida: "${s}". Use  lat;lon;loja_id;peso`);
    const lat = Number(p[0].replace(',', '.')), lon = Number(p[1].replace(',', '.')), w = p[3] ? Number(p[3].replace(',', '.')) : 1;
    if (![lat, lon, w].every(Number.isFinite) || w < 0 || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error(`Valores inválidos em: "${s}".`);
    out.push({ lat, lon, id: p[2], w });
  }
  return out;
}

function mapSVG(stores, A, B, center, R, factor) {
  const w = 560, h = 380, pad = 16;
  const lat0 = stores.reduce((s, x) => s + x.lat, 0) / stores.length, k = Math.cos(lat0 * Math.PI / 180) * 111.32, kl = 110.57;
  const X = stores.map((s) => s.lon * k), Y = stores.map((s) => -s.lat * kl);
  const rr = (R / factor), on = center !== null && center !== undefined; // a posição 0 também é válida
  const minX = Math.min(...X, on ? X[center] - rr : Infinity), maxX = Math.max(...X, on ? X[center] + rr : -Infinity);
  const minY = Math.min(...Y, on ? Y[center] - rr : Infinity), maxY = Math.max(...Y, on ? Y[center] + rr : -Infinity);
  const sc = Math.min((w - 2 * pad) / (maxX - minX || 1), (h - 2 * pad) / (maxY - minY || 1));
  const px = (x) => pad + (x - minX) * sc, py = (y) => pad + (y - minY) * sc;
  const firms = [...new Set(stores.map((s) => s.firm))]; const col = (f) => (f === A ? PAL[0] : f === B ? PAL[3] : PAL[2 + (firms.indexOf(f) % 6)]);
  let g = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto;background:rgba(255,255,255,.03);border-radius:8px">`;
  if (on) g += `<circle cx="${px(X[center]).toFixed(1)}" cy="${py(Y[center]).toFixed(1)}" r="${(rr * sc).toFixed(1)}" fill="rgba(124,131,253,.10)" stroke="#7c83fd" stroke-dasharray="4 3"/>`;
  stores.forEach((s, i) => { const big = s.firm === A || s.firm === B; g += `<circle cx="${px(X[i]).toFixed(1)}" cy="${py(Y[i]).toFixed(1)}" r="${big ? 4.5 : 3.2}" fill="${col(s.firm)}" opacity="${big ? 1 : .7}"><title>${esc(s.id)} — ${esc(s.firm)}</title></circle>`; });
  g += '</svg>';
  const leg = firms.map((f) => `<span style="margin-right:12px;white-space:nowrap"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${col(f)};margin-right:4px"></span>${esc(f)}${f === A ? ' (parte 1)' : f === B ? ' (parte 2)' : ''}</span>`).join('');
  return g + `<div class="eco-note" style="margin:4px 0">${leg}</div>`;
}

export function mountGeo(root, ctx) {
  if (!root || root.dataset.geoReady) return; root.dataset.geoReady = '1';
  root.innerHTML = `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(90,200,250,.15)">📍</div><span>Mercado geográfico por distância</span></div>
  <div class="eco-note" style="margin:0 0 8px">Cada linha = um estabelecimento (loja, agência, hospital…) com coordenadas. O programa define uma <b>área local</b> ao redor de cada estabelecimento das partes (todos os concorrentes até R km), calcula HHI e ΔHHI em cada área e mostra onde há sobreposição e preocupação (Guia H). A distância é em linha reta; o fator de rota converte para uma estimativa de percurso.</div>
  <div class="eco-row"><button class="btn-ghost" data-geo="example">Carregar exemplo sintético (40 lojas, 5 redes, 700 clientes)</button><span class="eco-note" style="margin:0">Dados fictícios. Substitui os dados carregados.</span></div>
  <div class="eco-grid2" style="margin-top:10px">
    <label class="f">Identificador do estabelecimento<select id="geo-id"></select></label>
    <label class="f">Empresa<select id="geo-firm"></select></label>
    <label class="f">Latitude (graus)<select id="geo-lat"></select></label>
    <label class="f">Longitude (graus)<select id="geo-lon"></select></label>
    <label class="f">Peso: vendas / capacidade (vazio = nº de estabelecimentos)<select id="geo-w"></select></label>
    <label class="f">Parte da fusão 1<select id="geo-a"></select></label>
    <label class="f">Parte da fusão 2<select id="geo-b"></select></label>
    <label class="f">Raios a testar (km, separados por vírgula)<input id="geo-r" type="text" value="2, 5, 10, 20"></label>
    <label class="f">Fator de rota (distância real ÷ reta)<input id="geo-f" type="text" value="1"></label>
  </div>
  <details style="margin-top:10px"><summary>Raio de influência a partir de dados de clientes (opcional)</summary>
    <div class="eco-note" style="margin:6px 0">Cole uma linha por cliente (ou grupo): <span class="mono">lat;lon;loja_id;peso</span>, em que loja_id é o estabelecimento realmente usado (cartão de fidelidade, CEP de origem, prontuários). O programa calcula quanto os clientes se deslocam: o raio que captura 80% deles é uma referência usual de área de influência.</div>
    <textarea id="geo-cli" style="min-height:110px;width:100%" spellcheck="false" placeholder="-22.91;-43.18;L3;1"></textarea>
  </details>
  <div class="eco-row" style="margin-top:10px"><button class="btn-primary" data-geo="run">Calcular</button><button class="btn-ghost" data-geo="csv">Exportar CSV (por área)</button></div>
  <div id="geo-out"></div>
</div>`;
  let last = null;
  const fill = () => {
    const S = ctx.getS(); const cols = S.cols;
    const o = (list, opt) => (opt ? '<option value="">— nenhum —</option>' : '') + list.map((c) => `<option>${esc(c)}</option>`).join('');
    const nums = cols.filter((c) => S.types[c] === 'num');
    const keep = (id, html, def) => { const el = $(id, root), prev = el.value; el.innerHTML = html; if (prev && [...el.options].some((x) => x.value === prev)) el.value = prev; else if (def !== undefined) el.value = def; };
    const g = (re, l) => l.find((c) => re.test(c)) || '';
    keep('#geo-id', o(cols), g(/^id$|loja|estab|unidade|codigo/i, cols) || cols[0]);
    keep('#geo-firm', o(cols), g(/empresa|rede|firma|firm|marca/i, cols));
    keep('#geo-lat', o(nums), g(/^lat/i, nums)); keep('#geo-lon', o(nums), g(/^lon|^lng/i, nums));
    keep('#geo-w', o(nums, true), g(/vendas|venda|sales|capac|receita/i, nums));
    const fs = S.cols.includes($('#geo-firm', root).value) ? [...new Set(S.data[$('#geo-firm', root).value].map(String))].sort() : [];
    const pa = $('#geo-a', root).value, pb = $('#geo-b', root).value, fo = fs.map((f) => `<option>${esc(f)}</option>`).join('');
    $('#geo-a', root).innerHTML = fo; $('#geo-b', root).innerHTML = fo;
    $('#geo-a', root).value = fs.includes(pa) ? pa : fs[0] || ''; $('#geo-b', root).value = fs.includes(pb) ? pb : fs[1] || '';
  };
  const readStores = () => {
    const S = ctx.getS(); const id = $('#geo-id', root).value, fm = $('#geo-firm', root).value, la = $('#geo-lat', root).value, lo = $('#geo-lon', root).value, wc = $('#geo-w', root).value;
    if (!id || !fm || !la || !lo) throw new Error('Escolha identificador, empresa, latitude e longitude.');
    const st = []; let bad = 0;
    for (let i = 0; i < S.n; i++) {
      const val = (col) => { const v = S.data[col][i]; return v === null || v === undefined || v === '' ? NaN : +v; }; // vazio não é zero
      const lat = val(la), lon = val(lo), w = wc ? val(wc) : 1;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !Number.isFinite(w) || w < 0) { bad++; continue; }
      st.push({ id: String(S.data[id][i]), firm: String(S.data[fm][i]), lat, lon, w });
    }
    if (st.length < 2) throw new Error('Poucos estabelecimentos válidos.');
    return { st, bad };
  };
  const run = () => {
    const out = $('#geo-out', root); const S = ctx.getS();
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo.</div>'; return; }
    let st, bad; try { ({ st, bad } = readStores()); } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; return; }
    const A = $('#geo-a', root).value, B = $('#geo-b', root).value;
    if (!A || !B || A === B) { out.innerHTML = '<div class="eco-err">Escolha duas empresas diferentes.</div>'; return; }
    const factor = Number(String($('#geo-f', root).value).replace(',', '.')) || 1;
    const radii = String($('#geo-r', root).value).split(/[;,\s]+/).map((x) => Number(x.replace(',', '.'))).filter((x) => x > 0).sort((a, b) => a - b);
    if (!radii.length) { out.innerHTML = '<div class="eco-err">Informe ao menos um raio (km).</div>'; return; }
    const ids = new Set(); const dup = st.some((s) => (ids.has(s.id) ? true : (ids.add(s.id), false)));
    const D = distMatrix(st, factor);
    const res = radii.map((R) => analyzeRadius(st, D, A, B, R));
    let cat = null, catErr = '';
    const ctext = $('#geo-cli', root).value.trim();
    if (ctext) { try { cat = catchment(st, parseClients(ctext), factor); } catch (e) { catErr = e.message; } }
    last = { res, A, B, factor };
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const cntA = st.filter((s) => s.firm === A).length, cntB = st.filter((s) => s.firm === B).length;
    let h = `<div class="eco-kpis">${kp('Estabelecimentos', st.length)}${kp(esc(A), cntA)}${kp(esc(B), cntB)}${kp('Peso total', nf(st.reduce((t, s) => t + s.w, 0), 0))}</div>`;
    if (bad) h += `<div class="eco-warn">${bad} linha(s) ignorada(s) por coordenadas ou peso inválidos.</div>`;
    if (dup) h += '<div class="eco-warn">Há identificadores repetidos; use ids únicos.</div>';
    h += `<h4 class="eco-h">Sobreposição e concentração por raio</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Raio (km)</th><th>Áreas das partes</th><th>Com sobreposição</th><th>% com sobreposição</th><th>Com preocupação (Guia H)</th><th>% do peso das partes em áreas com preocupação</th><th>ΔHHI médio (sobrepostas)</th><th>ΔHHI máximo</th></tr></thead><tbody>
      ${res.map((r) => `<tr><td>${nf(r.R, r.R % 1 ? 1 : 0)}</td><td>${r.n_areas}</td><td>${r.n_overlap}</td><td>${nf(r.pct_overlap)}%</td><td>${r.n_flag}</td><td>${nf(r.pct_w_flag)}%</td><td>${nf(r.meanDelta, 0)}</td><td>${nf(r.maxDelta, 0)}</td></tr>`).join('')}</tbody></table></div>
      <div class="eco-note">Preocupação = HHI pós-operação ≥ 1.500 e ΔHHI ≥ 100 na área local (critério estrutural do Guia H, 2016). Área local: concorrentes a até R km (em linha reta × fator de rota) de cada estabelecimento das partes. O resultado é sensível ao raio: reporte vários.</div>`;
    const sel = res[Math.min(1, res.length - 1)];
    const worst = sel.rows.filter((r) => r.overlap).sort((a, b) => b.delta - a.delta).slice(0, 15);
    h += `<h4 class="eco-h">Áreas com maior ΔHHI (raio ${nf(sel.R, sel.R % 1 ? 1 : 0)} km, até 15)</h4>`;
    h += worst.length ? `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Estabelecimento</th><th>Empresa</th><th>Lojas na área</th><th>Part. ${esc(A)}</th><th>Part. ${esc(B)}</th><th>HHI antes</th><th>HHI depois</th><th>ΔHHI</th><th>Leitura</th></tr></thead><tbody>${worst.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.firm)}</td><td>${r.n}</td><td>${nf(r.sA)}%</td><td>${nf(r.sB)}%</td><td>${nf(r.H, 0)}</td><td>${nf(r.post, 0)}</td><td>${nf(r.delta, 0)}</td><td>${esc(r.nivel)}${r.flag ? ' ⚠' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="eco-note">Nenhuma sobreposição nesse raio.</div>';
    const c0 = worst[0] ? st.findIndex((s) => s.id === worst[0].id) : null;
    h += `<h4 class="eco-h">Mapa${c0 !== null ? ` (área do estabelecimento ${esc(st[c0].id)}, raio ${nf(sel.R, sel.R % 1 ? 1 : 0)} km)` : ''}</h4>${mapSVG(st, A, B, c0, sel.R, factor)}`;
    if (catErr) h += `<div class="eco-err">${esc(catErr)}</div>`;
    if (cat && cat.pooled) {
      h += `<h4 class="eco-h">Deslocamento dos clientes (raio de influência)</h4><div class="eco-kpis">${cat.qs.map((q, i) => kp(`Raio de ${Math.round(q * 100)}% dos clientes`, nf(cat.pooled.q[i], 2) + ' km')).join('')}${kp('Deslocamento médio', nf(cat.pooled.mean, 2) + ' km')}${kp('Clientes (peso)', nf(cat.pooled.w, 0))}</div>`;
      h += `<div class="eco-scroll" style="max-height:260px"><table class="eco-tbl"><thead><tr><th>Estabelecimento</th><th>Empresa</th><th>Clientes (peso)</th><th>Média (km)</th>${cat.qs.map((q) => `<th>P${Math.round(q * 100)} (km)</th>`).join('')}</tr></thead><tbody>${cat.per.sort((a, b) => b.w - a.w).map((p) => `<tr><td>${esc(p.id)}</td><td>${esc(p.firm)}</td><td>${nf(p.w, 0)}</td><td>${nf(p.mean, 2)}</td>${p.q.map((v) => `<td>${nf(v, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      if (cat.skipped) h += `<div class="eco-warn">${cat.skipped} cliente(s) ignorado(s): loja_id não encontrado na tabela de estabelecimentos.</div>`;
      h += '<div class="eco-note">Os raios de 80%/90% resumem de onde vêm os clientes observados; não definem, sozinhos, o mercado relevante. Compare com os raios testados acima e com o teste do monopolista hipotético.</div>';
    }
    h += '<div class="eco-note">Limitações: distância em linha reta (use o fator de rota ou dados de tempo de viagem para corrigir); sem diferenciação de qualidade, preço ou capacidade além do peso informado; não considera barreiras geográficas (rios, vias) nem entrada. É triagem de sobreposição local, não prova de efeito anticompetitivo.</div>';
    out.innerHTML = h; note(out, 'geo', { res, A, B, cat });
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-geo]'); if (!b) return; const a = b.dataset.geo;
    if (a === 'example') {
      const ex = exampleGeo(); ctx.setTable(ex.stores); fill(); $('#geo-cli', root).value = ex.clients;
      $('#geo-id', root).value = 'id'; $('#geo-firm', root).value = 'empresa'; fill(); $('#geo-a', root).value = 'Rede A'; $('#geo-b', root).value = 'Rede B';
      ctx.toast('Exemplo sintético carregado (dados fictícios).'); run();
    } else if (a === 'run') run();
    else if (a === 'csv') {
      if (!last) { run(); } if (!last) return;
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = ['raio_km;estabelecimento;empresa;lojas_na_area;part_parte1;part_parte2;hhi_antes;hhi_depois;delta_hhi;sobreposicao;preocupacao'];
      last.res.forEach((r) => r.rows.forEach((x) => rows.push([r.R, x.id, x.firm, x.n, ...[x.sA.toFixed(4), x.sB.toFixed(4), x.H.toFixed(2), x.post.toFixed(2), x.delta.toFixed(2)].map((v) => v.replace('.', ',')), x.overlap ? 1 : 0, x.flag ? 1 : 0].map(q).join(';'))));
      ctx.download('mercado_geografico.csv', '\ufeff' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    }
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'geo-firm') fill(); });
  root._geoRefresh = fill;
  fill();
}
