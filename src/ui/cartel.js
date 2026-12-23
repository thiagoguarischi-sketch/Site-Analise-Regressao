// Triagem de cartel: nível de preço, dispersão, volatilidade, sincronia e estabilidade de participações.
// Cálculo no servidor local (/api/econometria/screens). Triagem não é prova de conluio.

import { note } from './conclusaoEco.js';
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 3) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const pf = (p) => (!Number.isFinite(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));

function exampleCartel() {
  let s = 31; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const nrm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const rows = [['empresa', 'mes', 'preco', 'participacao']];
  for (let t = 1; t <= 48; t++) for (let f = 0; f < 4; f++) {
    const cart = t > 24; const p = (cart ? 116 : 100) * (1 + (cart ? 0.012 : 0.06) * nrm());
    rows.push([`Emp${'ABCD'[f]}`, t, +p.toFixed(2), +(25 + 0.8 * nrm()).toFixed(2)]);
  }
  return rows;
}

function spark(vals, labels, title, fmt) {
  const w = 520, h = 120, pad = 26; const ok = vals.map((v) => (Number.isFinite(v) ? v : null));
  const fin = ok.filter((v) => v !== null); if (fin.length < 2) return '';
  const lo = Math.min(...fin), hi = Math.max(...fin), rg = hi - lo || 1;
  const X = (i) => pad + (i * (w - 2 * pad)) / (vals.length - 1), Y = (v) => h - 18 - ((v - lo) / rg) * (h - 34);
  let d = ''; ok.forEach((v, i) => { if (v !== null) d += (d ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); });
  return `<div style="min-width:260px;flex:1"><div class="eco-note" style="margin:6px 0 0"><b>${esc(title)}</b></div><svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto"><path d="${d}" fill="none" stroke="var(--x,#7c83fd)" stroke-width="2"/>
    <text x="${pad}" y="${h - 3}" font-size="10" fill="currentColor">${esc(labels[0])}</text><text x="${w - pad}" y="${h - 3}" font-size="10" text-anchor="end" fill="currentColor">${esc(labels[labels.length - 1])}</text>
    <text x="2" y="12" font-size="10" fill="currentColor">${fmt(hi)}</text><text x="2" y="${h - 20}" font-size="10" fill="currentColor">${fmt(lo)}</text></svg></div>`;
}

export function mountCartel(root, ctx) {
  if (!root || root.dataset.caReady) return; root.dataset.caReady = '1';
  root.innerHTML = `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,107,138,.15)">🕵️</div><span>Triagem de cartel (screens de preços)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Cada linha = empresa em um período (e mercado, se houver). Um padrão típico de conluio: <b>preço sobe, dispersão entre empresas e volatilidade caem, participações ficam estáveis</b>. Triagem estatística — não prova conluio (choques comuns de custo geram padrões parecidos).</div>
  <div class="eco-row"><button class="btn-ghost" data-ca="example">Carregar exemplo (4 empresas × 48 meses, cartel a partir do mês 25)</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
  <div class="eco-grid2" style="margin-top:10px">
    <label class="f">Empresa<select id="ca-firm"></select></label>
    <label class="f">Período (ordenável)<select id="ca-time"></select></label>
    <label class="f">Preço<select id="ca-price"></select></label>
    <label class="f">Mercado (opcional)<select id="ca-mkt"></select></label>
    <label class="f">Participação (opcional)<select id="ca-share"></select></label>
    <label class="f">Data da quebra (primeiro período "depois")<input id="ca-break" type="text" placeholder="ex.: 25"></label>
  </div>
  <div class="eco-row" style="margin-top:8px"><label class="f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="ca-scan"> varrer todas as datas possíveis (exploratório; sujeito a viés de seleção)</label><button class="btn-primary" data-ca="run">Analisar</button></div>
</div>
<div id="ca-out"></div>`;

  const refresh = () => {
    const S = ctx.getS(); const cols = S.cols, nums = cols.filter((c) => S.types[c] === 'num');
    const set = (id, list, re, none) => { const el = $(id, root), prev = el.value; el.innerHTML = (none ? '<option value="">— nenhum —</option>' : '') + list.map((c) => `<option>${esc(c)}</option>`).join(''); if (prev && [...el.options].some((o) => o.value === prev)) el.value = prev; else if (re) { const g = list.find((c) => re.test(c)); if (g) el.value = g; } };
    set('#ca-firm', cols, /empresa|firma|firm|vendedor/i); set('#ca-time', cols, /mes|periodo|data|time|ano|t$/i);
    set('#ca-price', nums, /preco|price|p$/i); set('#ca-mkt', cols, /mercado|market|regiao/i, true); set('#ca-share', nums, /particip|share/i, true);
  };

  const render = (r) => {
    const out = $('#ca-out', root); const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const T = r.per_period; const lbl = T.map((x) => x.t);
    let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span>Resultado da triagem</span></div>
      <div class="eco-kpis">${kp('Empresas', r.n_firms)}${kp('Mercados', r.n_markets)}${kp('Períodos', r.n_periods)}${kp('Correlação média de Δln preço', nf(r.avg_corr_dlnp, 2))}</div>`;
    h += r.flags.map((f) => `<div class="eco-warn">${esc(f)}</div>`).join('') || '<div class="eco-note">Nenhum sinal automático acionado.</div>';
    h += `<div class="eco-row" style="flex-wrap:wrap">${spark(T.map((x) => x.price), lbl, 'Preço médio', (v) => nf(v, 1))}${spark(T.map((x) => x.cv), lbl, 'Dispersão entre empresas (CV)', (v) => nf(v, 3))}${spark(T.map((x) => x.vol), lbl, 'Volatilidade (desvio-padrão de Δln preço)', (v) => nf(v, 3))}${r.has_share ? spark(T.map((x) => x.share_change), lbl, 'Mudança média absoluta de participação', (v) => nf(v, 2)) : ''}</div>`;
    if (r.test) {
      const t = r.test; const row = (nm, x, d = 4) => (x ? `<tr><td>${nm}</td><td>${nf(x.mean_before ?? x.var_before, d)}</td><td>${nf(x.mean_after ?? x.var_after, d)}</td><td>${nf(x.diff ?? x.ratio, d)}</td><td>${nf(x.t ?? x.ratio, 2)}</td><td>${pf(x.p)}</td></tr>` : '');
      h += `<h4 class="eco-h">Antes × depois de ${esc(t.break_time)}</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Medida</th><th>Antes</th><th>Depois</th><th>Diferença / razão</th><th>Estatística</th><th>p-valor</th></tr></thead><tbody>
        ${row('ln do preço médio', t.price_ln)}${row('Dispersão entre empresas (CV)', t.cv)}${row('Volatilidade por período', t.vol_levels)}${row('Variância de Δln preço (razão depois/antes, teste F bilateral)', t.variance)}</tbody></table></div>`;
    }
    if (r.scan) h += `<h4 class="eco-h">Varredura de datas (exploratória)</h4><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Data</th><th>Δ ln preço</th><th>p</th><th>Δ CV</th><th>p</th><th>Razão de variâncias</th><th>p</th></tr></thead><tbody>${r.scan.map((s) => `<tr><td>${esc(s.t)}</td><td>${nf(s.dp, 4)}</td><td>${pf(s.p_price)}</td><td>${nf(s.dcv, 4)}</td><td>${pf(s.p_cv)}</td><td>${nf(s.var_ratio, 3)}</td><td>${pf(s.p_var)}</td></tr>`).join('')}</tbody></table></div><div class="eco-note">Escolher a data com melhor resultado infla falsos positivos; use só para localizar candidatas e depois justifique a data por evidência externa.</div>`;
    h += `<div class="eco-note">${esc(r.note)} Testes t de Welch sobre séries por período; o teste de variância trata Δln preço entre empresas como independentes (aproximação).</div></div>`;
    out.innerHTML = h; note(out, 'cartel', r);
  };

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ca]'); if (!b) return;
    if (b.dataset.ca === 'example') { ctx.setTable(exampleCartel()); refresh(); $('#ca-break', root).value = '25'; ctx.toast('Exemplo de triagem carregado.'); return; }
    const S = ctx.getS(); const out = $('#ca-out', root);
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo.</div>'; return; }
    const p = { firm: $('#ca-firm', root).value, time: $('#ca-time', root).value, price: $('#ca-price', root).value, market: $('#ca-mkt', root).value || undefined, share: $('#ca-share', root).value || undefined, breakTime: $('#ca-break', root).value.trim(), scan: $('#ca-scan', root).checked };
    out.innerHTML = '<div class="eco-note">Analisando…</div>';
    try { render(await ctx.api('/screens', { dados: { columns: ctx.columnsPayload([...new Set([p.firm, p.time, p.price, p.market, p.share].filter(Boolean))]) }, params: p })); }
    catch (err) { out.innerHTML = `<div class="eco-err">${esc(err.message)}</div>`; }
  });
  root._caRefresh = refresh; refresh();
}
