import { note } from './conclusaoEco.js';
import { brNum } from './antitruste.js';
// Mercado relevante: correlação de preços, raiz unitária (ADF), cointegração (Engle-Granger),
// razão de preços e Elzinga-Hogarty. Séries: uma coluna numérica por produto/região, em ordem cronológica.

const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 3) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const pf = (p) => (!Number.isFinite(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));

export function elzingaHogarty({ production, consumption, imports, exports }) {
  const lifo = (consumption - imports) / consumption; // pouco vindo de fora (LIFO)
  const lofi = (production - exports) / production;   // pouco saindo (LOFI)
  const min = Math.min(lifo, lofi);
  const verdict = min >= 0.9 ? 'forte' : min >= 0.75 ? 'fraca' : 'não é mercado relevante';
  return { lifo, lofi, verdict };
}

function exampleSeries() {
  let s = 2024; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const rows = [['mes', 'preco_A', 'preco_B', 'preco_C']]; let c = 0, x = 0;
  for (let t = 1; t <= 120; t++) { c += 0.03 * norm(); x += 0.03 * norm(); rows.push([t, +(10 * Math.exp(c + 0.004 * norm())).toFixed(3), +(8.5 * Math.exp(c + 0.004 * norm())).toFixed(3), +(12 * Math.exp(x)).toFixed(3)]); }
  return rows;
}

const heat = (r) => { const a = Math.min(1, Math.abs(r)); return r >= 0 ? `background:rgba(0,212,160,${(a * 0.45).toFixed(2)})` : `background:rgba(255,107,138,${(a * 0.45).toFixed(2)})`; };

export function mountMercado(root, ctx) {
  if (!root || root.dataset.mkReady) return; root.dataset.mkReady = '1';
  root.innerHTML = `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">🗺️</div><span>Mercado relevante: testes com séries de preços</span></div>
  <div class="eco-note" style="margin:0 0 8px">Preços do mesmo mercado tendem a se mover juntos e a manter razão estável (lei do preço único). Escolha 2 ou mais colunas de preço (produtos ou regiões), em ordem cronológica. Os testes são indicativos: não substituem o teste do monopolista hipotético.</div>
  <div class="eco-row"><button class="btn-ghost" data-mk="example">Carregar exemplo (3 séries mensais)</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
  <label class="f" style="margin-top:10px">Séries de preço (Ctrl/Cmd para várias)<select id="mk-series" multiple size="6"></select></label>
  <div class="eco-row" style="margin-top:8px"><label class="f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="mk-log" checked> usar logaritmo (se todos os preços &gt; 0)</label>
  <button class="btn-primary" data-mk="run">Analisar</button></div>
</div>
<div id="mk-out"></div>
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">🚚</div><span>Elzinga-Hogarty (fluxos de comércio)</span></div>
  <div class="eco-grid2">
    <label class="f">Produção na área (unidades)<input id="eh-p" type="text" value="1000"></label>
    <label class="f">Consumo na área<input id="eh-c" type="text" value="1100"></label>
    <label class="f">Importações (vindas de fora)<input id="eh-m" type="text" value="150"></label>
    <label class="f">Exportações (enviadas para fora)<input id="eh-x" type="text" value="80"></label>
  </div>
  <div id="eh-out"></div>
  <p class="eco-note">LIFO = 1 − importações/consumo; LOFI = 1 − exportações/produção. Ambos ≥ 90%: área forte; ≥ 75%: fraca; abaixo: não é mercado geográfico relevante.</p>
</div>`;
  const num = (id) => brNum($(id, root).value);
  const eh = () => {
    const o = $('#eh-out', root); const v = { production: num('#eh-p'), consumption: num('#eh-c'), imports: num('#eh-m'), exports: num('#eh-x') };
    if (!(v.production > 0 && v.consumption > 0 && v.imports >= 0 && v.exports >= 0)) { o.innerHTML = ''; return; }
    const r = elzingaHogarty(v);
    o.innerHTML = `<div class="eco-kpis"><div class="eco-kpi"><b>LIFO</b><span>${nf(100 * r.lifo, 1)}%</span></div><div class="eco-kpi"><b>LOFI</b><span>${nf(100 * r.lofi, 1)}%</span></div><div class="eco-kpi"><b>Conclusão</b><span>${esc(r.verdict)}</span></div></div>`; note(o, 'fluxo', r);
  };
  const refresh = () => {
    const S = ctx.getS(); const nums = S.cols.filter((c) => S.types[c] === 'num');
    const el = $('#mk-series', root); const sel = new Set([...el.selectedOptions].map((o) => o.value).filter((v) => nums.includes(v)));
    el.innerHTML = nums.map((c) => `<option ${sel.has(c) || /^preco|price/i.test(c) && !sel.size ? 'selected' : ''}>${esc(c)}</option>`).join('');
  };
  const matrix = (names, m, title) => `<h4 class="eco-h">${title}</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${names.map((n, i) => `<tr><td>${esc(n)}</td>${m[i].map((c, j) => `<td style="${heat(c.r)}">${i === j ? '—' : nf(c.r, 3)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const verdict = (p, ok) => {
    const c = ok && p.eg.p < 0.05, r = p.ratio_adf && p.ratio_adf.p < 0.05;
    if (!ok) return r ? ['Parcial', 'Cointegração não se aplica (série estacionária em nível), mas a razão de preços é estacionária.'] : ['Fraca', 'Cointegração não se aplica (série estacionária em nível) e a razão não é estacionária.'];
    if (c && r) return ['Forte', 'Cointegradas e razão de preços estacionária: mesmo mercado provável.'];
    if (c || r) return ['Parcial', c ? 'Cointegradas, mas a razão de preços não é estacionária.' : 'Razão estacionária, mas sem cointegração.'];
    return ['Fraca', 'Sem evidência de ligação de longo prazo entre os preços.'];
  };
  const run = async () => {
    const out = $('#mk-out', root); const S = ctx.getS();
    const series = [...$('#mk-series', root).selectedOptions].map((o) => o.value);
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo.</div>'; return; }
    if (series.length < 2) { out.innerHTML = '<div class="eco-err">Escolha ao menos 2 séries de preço.</div>'; return; }
    out.innerHTML = '<div class="eco-note">Analisando…</div>';
    try {
      const r = await ctx.api('/market', { dados: { columns: ctx.columnsPayload(series) }, params: { series, log: $('#mk-log', root).checked } });
      const seen = [];
      let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span>Resultado (${r.n} observações)</span></div><div class="eco-note">${esc(r.note)}</div>`;
      h += matrix(r.series, r.corr_diffs, 'Correlação das variações (mais confiável: evita correlação espúria de tendências)') + matrix(r.series, r.corr_levels, 'Correlação em níveis');
      h += '<h4 class="eco-h">Raiz unitária (ADF, com constante)</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Série</th><th>ADF nível</th><th>p-valor</th><th>Lags</th><th>ADF 1ª diferença</th><th>p-valor</th><th>Leitura</th></tr></thead><tbody>' +
        r.adf.map((a) => `<tr><td>${esc(a.name)}</td><td>${nf(a.level.stat, 3)}</td><td>${pf(a.level.p)}</td><td>${a.level.lags}</td><td>${nf(a.diff.stat, 3)}</td><td>${pf(a.diff.p)}</td><td>${a.level.p >= 0.05 && a.diff.p < 0.05 ? 'I(1): tem raiz unitária' : a.level.p < 0.05 ? 'Estacionária em nível' : 'Inconclusivo'}</td></tr>`).join('') + '</tbody></table></div>';
      h += '<h4 class="eco-h">Pares: cointegração e razão de preços</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Par</th><th>Corr. variações</th><th>Engle-Granger</th><th>p-valor</th><th>ADF razão</th><th>p-valor</th><th>Evidência</th></tr></thead><tbody>' +
        r.pairs.map((p) => { const i1 = (n) => { const a = r.adf.find((x) => x.name === n); return a.level.p >= 0.05; }; const ok = i1(p.a) && i1(p.b); const v = verdict(p, ok); seen.push({ a: p.a, b: p.b, v: v[0] }); return `<tr><td>${esc(p.a)} × ${esc(p.b)}</td><td>${nf(p.corr_diff, 3)}</td><td>${ok ? nf(p.eg.stat, 3) : 'n/a'}</td><td>${ok ? pf(p.eg.p) : '–'}</td><td>${p.ratio_adf ? nf(p.ratio_adf.stat, 3) : '–'}</td><td>${p.ratio_adf ? pf(p.ratio_adf.p) : '–'}</td><td title="${esc(v[1])}"><b>${v[0]}</b></td></tr>`; }).join('') + '</tbody></table></div>';
      h += '<div class="eco-note">Cointegração de Engle-Granger (só faz sentido se as duas séries são I(1); resíduo com ADF sem constante, valor-p de MacKinnon) e ADF da razão log(A/B). Se os preços são I(1), a correlação em níveis pode ser espúria; prefira as variações e a cointegração. Evidência estatística de co-movimento não prova substituibilidade: combine com o teste do monopolista hipotético e com evidências de demanda.</div></div>';
      out.innerHTML = h; note(out, 'precos', { pairs: seen });
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mk]'); if (!b) return;
    if (b.dataset.mk === 'example') { ctx.setTable(exampleSeries()); refresh(); ctx.toast('Exemplo carregado: A e B cointegradas; C independente.'); }
    else if (b.dataset.mk === 'run') run();
  });
  root.addEventListener('input', (e) => { if (e.target.id && e.target.id.startsWith('eh-')) eh(); });
  root._mkRefresh = refresh; refresh(); eh();
}
