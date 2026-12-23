// Demanda logit / nested logit com IV, elasticidades, diversão e simulação de fusão.
// O cálculo roda no servidor local (/api/econometria/demand).

import { note } from './conclusaoEco.js';
import { fillPick, watchPicks } from '../core/utils.js';
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 3) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const pf = (p) => (!Number.isFinite(p) ? '–' : p < 0.001 ? '<0,001' : nf(p, 3));
const stars = (p) => (p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');
const list = (s) => String(s || '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);

function exampleDemand() {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const alpha = 1.2, sigma = 0.4, J = 5, M = 10000;
  const firms = ['Alfa', 'Beta', 'Gama', 'Delta', 'Eps'], nest = [0, 0, 1, 1, 1];
  const rows = [['mercado', 'produto', 'empresa', 'ninho', 'quantidade', 'preco', 'qualidade', 'custo_insumo', 'tamanho']];
  for (let t = 1; t <= 80; t++) {
    const x = [], xi = [], p = [], z = [];
    for (let j = 0; j < J; j++) {
      z.push(norm()); xi.push(0.3 * norm()); x.push(norm());
      p.push(1 + 0.5 * z[j] + 0.2 * Math.abs(norm()) + 0.4 + 0.3 * xi[j] + 0.2 * rnd());
    }
    const delta = x.map((xj, j) => 1 + 0.5 * xj - alpha * p[j] + xi[j]);
    const e = delta.map((d) => Math.exp(d / (1 - sigma)));
    const D = [0, 1].map((g) => e.reduce((s, v, j) => s + (nest[j] === g ? v : 0), 0));
    const den = 1 + D.reduce((s, v) => s + Math.pow(v, 1 - sigma), 0);
    for (let j = 0; j < J; j++) {
      const s = e[j] * Math.pow(D[nest[j]], -sigma) / den;
      rows.push([t, `P${j + 1}`, firms[j], nest[j], Math.round(s * M), +p[j].toFixed(3), +x[j].toFixed(3), +z[j].toFixed(3), M]);
    }
  }
  return rows;
}

function skeleton() {
  return `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🛒</div><span>Demanda por produtos diferenciados (logit / nested logit)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Modelo de Berry (1994): <span class="mono">ln(s<sub>jt</sub>) − ln(s<sub>0t</sub>) = x'β − α·preço + σ·ln(s<sub>j|g</sub>) + ξ</span>. Cada linha = produto em um mercado. Com instrumentos, preço (e σ) são tratados como endógenos (2SLS).</div>
  <div class="eco-row"><button class="btn-ghost" data-dm="example">Carregar exemplo (80 mercados × 5 produtos)</button><span class="eco-note" style="margin:0">Substitui os dados carregados.</span></div>
  <div class="eco-grid2" style="margin-top:10px">
    <label class="f">Modelo<select id="dm-model"><option value="logit">Logit / nested logit (2SLS)</option><option value="blp">BLP — coeficientes aleatórios (GMM)</option></select></label>
    <label class="f">Mercado (loja, cidade, período)<select id="dm-market"></select></label>
    <label class="f">Produto<select id="dm-product"></select></label>
    <label class="f">Quantidade vendida<select id="dm-qty"></select></label>
    <label class="f">Preço<select id="dm-price"></select></label>
    <label class="f">Tamanho de mercado (coluna)<select id="dm-size"></select></label>
    <label class="f">… ou múltiplo do total vendido (ex.: 1,5)<input id="dm-mult" type="text" value="1.5"></label>
    <label class="f">Ninho (opcional → nested logit)<select id="dm-nest"></select></label>
    <label class="f">Empresa (opcional; padrão = produto)<select id="dm-firm"></select></label>
    <label class="f">Controles x (separados por vírgula)<input id="dm-controls" type="text" placeholder="qualidade, i.marca"></label>
    <label class="f">Instrumentos para o preço<input id="dm-inst" type="text" placeholder="custo_insumo"></label>
    <label class="f">Efeitos fixos<input id="dm-fe" type="text" placeholder="produto, mercado"></label>
    <label class="f">Cluster<input id="dm-cl" type="text" placeholder="mercado"></label>
    <label class="f">Erros-padrão<select id="dm-se"><option value="hc1">Robustos (HC1)</option><option value="iid">Homocedásticos</option></select></label>
    <label class="f blp-only">BLP: características com coef. aleatório<input id="dm-rc" type="text" placeholder="qualidade, const"></label>
    <label class="f blp-only">BLP: sorteios (50–2000)<input id="dm-draws" type="text" value="300"></label>
    <label class="f blp-only">BLP: instrumentos automáticos<select id="dm-aiv"><option value="both">BLP + Gandhi-Houde</option><option value="blp">BLP (somas)</option><option value="gh">Gandhi-Houde (diferenças)</option><option value="none">Só os meus instrumentos</option></select></label>
    <label class="f blp-only" style="flex-direction:row;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" id="dm-2s" checked> GMM em 2 etapas</label>
    <label class="f" style="flex-direction:row;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" id="dm-auto" checked> instrumentos automáticos para σ (nº de produtos no ninho e no mercado)</label>
  </div>
  <div class="eco-row" style="margin-top:12px"><button class="btn-primary" data-dm="run">Estimar demanda</button></div>
  <div class="eco-note">Sem instrumentos, o preço é tratado como exógeno (OLS) e α tende a ser subestimado. Use um instrumento (custo de insumo, preço em outros mercados, características de rivais).</div>
</div>
<div id="dm-out"></div>`;
}

function matrixHTML(title, names, m, fmtFn, extra) {
  const n = Math.min(names.length, 12);
  let h = `<h4 class="eco-h">${title}</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th></th>${names.slice(0, n).map((x) => `<th>${esc(x)}</th>`).join('')}${extra ? `<th>${extra.head}</th>` : ''}</tr></thead><tbody>`;
  for (let j = 0; j < n; j++) h += `<tr><td>${esc(names[j])}</td>${m[j].slice(0, n).map((v, k) => `<td${j === k ? ' style="color:var(--x);font-weight:600"' : ''}>${fmtFn(v, j, k)}</td>`).join('')}${extra ? `<td>${extra.vals[j]}</td>` : ''}</tr>`;
  return h + '</tbody></table></div>' + (names.length > n ? `<div class="eco-note">Mostrando ${n} de ${names.length} produtos.</div>` : '');
}

export function mountDemanda(root, ctx) {
  if (!root || root.dataset.dmReady) return;
  root.dataset.dmReady = '1';
  root.innerHTML = skeleton();
  let last = null, simFirms = ['', ''], simEff = 0, simMarket = '';
  let lastRem = null, remSel = [], remBuyer = '', remCap = '', lastCoord = null, lastMerger = null, lastHmt = null, lastGrid = null, lastSens = null, hmtSel = [], hmtX = 5, wantSens = false;

  const refreshSelects = (reset) => {
    const S = ctx.getS(); const cols = S.cols;
    const nums = cols.filter((c) => S.types[c] === 'num');
    const opt = (l, none) => (none ? `<option value="">${none}</option>` : '') + l.map((c) => `<option>${esc(c)}</option>`).join('');
    const set = (id, html, re, pool) => fillPick($(id, root), html, (pool || cols).find((c) => re && re.test(c)), reset);
    set('#dm-market', opt(cols), /^(mercado|market|loja|cidade)/i);
    set('#dm-product', opt(cols), /^(produto|product|marca|sku)/i);
    set('#dm-qty', opt(nums), /^(quant|qty|vend|q$)/i, nums);
    set('#dm-price', opt(nums), /^(preco|price|p$)/i, nums);
    set('#dm-size', opt(nums, '— usar múltiplo —'), /^(tamanho|size|M$)/i, nums);
    set('#dm-nest', opt(cols, '— nenhum (logit simples) —'), /^(ninho|nest|segmento)/i);
    set('#dm-firm', opt(cols, '— igual ao produto —'), /^(empresa|firma|firm)/i);
  };

  const params = (extra = {}) => ({
    market: $('#dm-market', root).value, product: $('#dm-product', root).value, qty: $('#dm-qty', root).value, price: $('#dm-price', root).value,
    size: $('#dm-size', root).value || undefined, sizeMult: Number(String($('#dm-mult', root).value).replace(',', '.')),
    nest: $('#dm-nest', root).value || undefined, firm: $('#dm-firm', root).value || undefined,
    controls: list($('#dm-controls', root).value), instruments: list($('#dm-inst', root).value), fe: list($('#dm-fe', root).value), cluster: list($('#dm-cl', root).value),
    se: $('#dm-se', root).value, autoInst: $('#dm-auto', root).checked,
    ...(isBLP() ? { rc: list($('#dm-rc', root).value), draws: Number($('#dm-draws', root).value) || 300, autoIV: $('#dm-aiv', root).value, twoStep: $('#dm-2s', root).checked } : {}), ...extra,
  });
  const isBLP = () => $('#dm-model', root).value === 'blp';
  const syncModel = () => { root.querySelectorAll('.blp-only').forEach((el) => { el.style.display = isBLP() ? '' : 'none'; }); };

  const needed = (p) => [...(p.rc || []).filter((x) => x !== 'const'), p.market, p.product, p.qty, p.price, p.size, p.nest, p.firm, ...p.fe, ...p.cluster, ...p.controls.concat(p.instruments).flatMap((t) => (t.match(/[A-Za-z_]\w*/g) || []))];

  const render = (res) => {
    const out = $('#dm-out', root);
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    let h = `<div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">✅</div><span>${esc(res.model)} — ${esc(res.estimator)}</span></div>
      <div class="eco-kpis">${kp('Observações', res.n.toLocaleString(document.documentElement.lang || 'pt-BR'))}${kp('Mercados', res.markets)}${kp('α (sensib. ao preço)', `${nf(res.alpha, 4)} <small>EP ${nf(res.alpha_se, 4)}</small>`)}
      ${(res.sigmas || []).map((s) => kp(`σ aleatório — ${esc(s.name)}`, `${nf(s.value, 4)} <small>EP ${nf(s.se, 4)}</small>`)).join('')}${res.j_stat ? kp('Estatística J (sobreid.)', `${nf(res.j_stat.stat, 2)} <small>gl ${res.j_stat.df} · p ${pf(res.j_stat.p)}</small>`) : ''}${res.sigma !== null && res.sigma !== undefined ? kp('σ (correlação no ninho)', `${nf(res.sigma, 4)} <small>EP ${nf(res.sigma_se, 4)}</small>`) : ''}
      ${kp('Elasticidade própria média', nf(res.elasticity.own_mean, 3))}${kp('Elasticidade própria mediana', nf(res.elasticity.own_median, 3))}${kp('Obs. com |ε| < 1', nf(100 * res.elasticity.inelastic_share, 1) + '%')}</div>`;
    h += res.warnings.map((w) => `<div class="eco-warn">${esc(w)}</div>`).join('');
    if (res.elasticity.inelastic_share > 0.05) h += '<div class="eco-warn">Parte das observações tem demanda inelástica (|ε| &lt; 1): incompatível com maximização de lucro (markup acima do preço). Sinal de preço endógeno sem instrumento forte ou mercado mal definido.</div>';
    h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Variável</th><th>Coef.</th><th>EP</th><th>t</th><th>p-valor</th></tr></thead><tbody>` +
      res.coefs.map((c) => `<tr><td>${esc(c.name)}${c.endogenous ? ' (endógena)' : ''}</td><td>${nf(c.coef, 4)}<i class="st">${stars(c.p)}</i></td><td>${nf(c.se, 4)}</td><td>${nf(c.t, 2)}</td><td>${pf(c.p)}</td></tr>`).join('') + '</tbody></table></div>';
    h += `<div class="eco-note">Fórmula estimada: <span class="mono">${esc(res.formula)}</span> · α = −coef. do preço.</div>`;
    if (res.first_stage) {
      h += '<h4 class="eco-h">Diagnósticos de IV</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Teste</th><th>Estatística</th><th>p-valor</th><th>Leitura</th></tr></thead><tbody>' +
        res.first_stage.map((s) => `<tr><td>1º estágio — ${esc(s.endogenous)} (F)</td><td>${nf(s.f, 2)}</td><td>${pf(s.p)}</td><td>${s.f < 10 ? 'Instrumentos fracos' : 'Relevantes'}</td></tr>`).join('') +
        (res.wu_hausman ? `<tr><td>Durbin-Wu-Hausman</td><td>${nf(res.wu_hausman.f, 2)}</td><td>${pf(res.wu_hausman.p)}</td><td>${res.wu_hausman.p < 0.05 ? 'Preço endógeno: IV necessário' : 'Exogeneidade não rejeitada'}</td></tr>` : '') +
        (res.overid ? `<tr><td>${esc(res.overid.test)}</td><td>${nf(res.overid.stat, 2)}</td><td>${pf(res.overid.p)}</td><td>${res.overid.p < 0.05 ? 'Instrumento(s) possivelmente inválido(s)' : 'Consistentes entre si'}</td></tr>` : '') +
        '</tbody></table></div>';
    }
    // por produto
    if (res.products.length) {
      h += '<h4 class="eco-h">Elasticidade-preço própria média por produto</h4><div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Produto</th><th>Obs.</th><th>Preço médio</th><th>Participação média</th><th>Elasticidade própria</th></tr></thead><tbody>' +
        res.products.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.n}</td><td>${nf(p.price, 2)}</td><td>${nf(100 * p.share, 2)}%</td><td>${nf(p.own_elasticity, 3)}</td></tr>`).join('') + '</tbody></table></div>';
    }
    // mercado
    const d = res.market_detail;
    if (d) {
      const firmsU = [...new Set(d.firms)];
      if (!simFirms[0] || !firmsU.includes(simFirms[0])) simFirms = [firmsU[0] || '', firmsU[1] || ''];
      h += `<h4 class="eco-h">Mercado em detalhe</h4><div class="eco-row"><label class="f" style="min-width:200px">Mercado<select id="dm-simmkt">${res.markets_list.map((m) => `<option ${String(m) === String(d.market) ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label></div>`;
      h += matrixHTML('Elasticidades (linha j: variação % da quantidade de j quando o preço da coluna k sobe 1%)', d.products, d.elasticities, (v) => nf(v, 3),
        { head: 'Preço', vals: d.prices.map((p) => nf(p, 2)) });
      h += matrixHTML('Razões de diversão (fração das vendas perdidas por j que vai para k)', d.products, d.diversion, (v, j, k) => (j === k ? '—' : nf(100 * v, 1) + '%'),
        { head: 'Bem externo', vals: d.diversion_outside.map((v) => nf(100 * v, 1) + '%') });
      h += `<h4 class="eco-h">Simulação de fusão (Bertrand-Nash)</h4>
        <div class="eco-note" style="margin:0 0 6px">Custos marginais implícitos pelas condições de primeira ordem pré-fusão; pós-fusão, preços de equilíbrio com propriedade conjunta.</div>
        <div class="eco-row"><label class="f">Empresa 1<select id="dm-f1">${firmsU.map((f) => `<option ${f === simFirms[0] ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
        <label class="f">Empresa 2<select id="dm-f2">${firmsU.map((f) => `<option ${f === simFirms[1] ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
        <label class="f">Eficiência: redução de custo (%)<input id="dm-eff" type="text" value="${simEff}" style="width:90px"></label>
        <button class="btn-primary" data-dm="sim" style="margin-top:18px">Simular fusão</button></div>
        <div id="dm-simout">${(res.merger || lastMerger) ? mergerHTML(res.merger || lastMerger) : ''}</div>`;
      h += `<h4 class="eco-h">Mercado relevante — teste do monopolista hipotético (SSNIP)</h4>
        <div class="eco-note" style="margin:0 0 6px">Marque os produtos do mercado candidato. O teste verifica se um monopolista hipotético desse conjunto lucraria ao aumentar os preços em X% (demais preços fixos). Em seguida, amplia o conjunto pelo produto de maior diversão até o teste ser satisfeito.</div>
        <div class="eco-row" style="flex-wrap:wrap">${d.products.map((nm) => `<label style="display:flex;gap:4px;align-items:center;margin-right:10px"><input type="checkbox" class="dm-hp" value="${esc(nm)}" ${hmtSel.includes(nm) ? 'checked' : ''}> ${esc(nm)} <small>(${esc(d.firms[d.products.indexOf(nm)])})</small></label>`).join('')}</div>
        <div class="eco-row"><label class="f">Aumento X (%)<input id="dm-hx" type="text" value="${hmtX}" style="width:80px"></label><button class="btn-primary" data-dm="hmt" style="margin-top:18px">Testar SSNIP</button></div>
        <div id="dm-hmtout">${lastHmt ? hmtHTML(lastHmt) : ''}</div>
        <h4 class="eco-h">Eficiências, repasse e bem-estar da fusão</h4>
        <div class="eco-note" style="margin:0 0 6px">Usa as empresas escolhidas em "Simulação de fusão". Varre reduções de custo e mostra preço, bem-estar do consumidor e do produtor, repasse de custo e a eficiência necessária para neutralizar o aumento de preço.</div>
        <div class="eco-row"><label class="f" style="flex-direction:row;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" id="dm-ws" ${wantSens ? 'checked' : ''}> incluir sensibilidade à elasticidade (α ±20%)</label><button class="btn-primary" data-dm="grid" style="margin-top:18px">Calcular eficiências</button></div>
        <div id="dm-gridout">${lastGrid ? gridHTML(lastGrid, lastSens) : ''}</div>
        <h4 class="eco-h">Efeitos coordenados — incentivo à coordenação</h4>
        <div class="eco-note" style="margin:0 0 6px">Compara, antes e depois da fusão (empresas e eficiência escolhidas acima), o <b>fator de desconto crítico</b> δ* = (π<sub>desvio</sub> − π<sub>colusão</sub>) / (π<sub>desvio</sub> − π<sub>Nash</sub>) de cada empresa, com estratégia de gatilho (Friedman). O conluio é sustentável se o fator de desconto efetivo ≥ δ*. Quanto menor δ*, mais fácil coordenar. A divisão do lucro coletivo segue o lucro de Nash de cada empresa.</div>
        <div class="eco-row"><button class="btn-primary" data-dm="coord">Analisar coordenação</button></div>
        <div id="dm-coordout">${lastCoord ? coordHTML(lastCoord) : ''}</div>
        <h4 class="eco-h">Remédios — comparação de cenários</h4>
        <div class="eco-note" style="margin:0 0 6px">Usa as empresas e a eficiência escolhidas em "Simulação de fusão". Compara: fusão sem remédio, eficiência declarada, <b>desinvestimento</b> (produtos marcados passam a outro dono) e <b>teto de preço</b> (produtos da fusionada não sobem mais que X% sobre o pré-fusão). Comprador = nome de um rival do mercado ou de um novo entrante. Custos e demanda seguem os mesmos; o comprador não ganha eficiência nem muda a qualidade dos produtos.</div>
        <div class="eco-row" style="flex-wrap:wrap">${d.products.map((nm) => `<label style="display:flex;gap:4px;align-items:center;margin-right:10px"><input type="checkbox" class="dm-rv" value="${esc(nm)}" ${remSel.includes(nm) ? 'checked' : ''}> ${esc(nm)} <small>(${esc(d.firms[d.products.indexOf(nm)])})</small></label>`).join('')}</div>
        <div class="eco-row"><label class="f">Comprador do desinvestimento<input id="dm-rbuy" type="text" value="${esc(remBuyer)}" placeholder="vazio = novo entrante" style="width:200px"></label>
        <label class="f">Teto de preço (+% sobre o pré)<input id="dm-rcap" type="text" value="${esc(remCap)}" placeholder="vazio = sem teto" style="width:150px"></label>
        <button class="btn-primary" data-dm="rem" style="margin-top:18px">Comparar remédios</button></div>
        <div id="dm-remout">${lastRem ? remHTML(lastRem) : ''}</div>`;
    }
    h += '</div>';
    out.innerHTML = h; note(out, 'demanda', { res, merger: res.merger || lastMerger, hmt: lastHmt, grid: lastGrid, coord: lastCoord, rem: lastRem });
  };

  function remHTML(r) {
    const f = (v, d = 2) => (Number.isFinite(v) ? nf(v, d) : '—');
    const col = (v) => `<b style="color:${v > 0.05 ? '#ff6b8a' : '#00d4a0'}">${f(v)}%</b>`;
    let h = `<div class="eco-note">Partes: <b>${esc(r.firms.join(' + '))}</b>${r.divest.length ? ` · desinvestimento: ${esc(r.divest.join(', '))} → ${esc(r.buyer)}` : ''}${r.cap_pct !== null ? ` · teto +${f(r.cap_pct, 1)}%` : ''} · mercado ${esc(r.market)} (tamanho ${nf(r.market_size, 0)})</div>`;
    h += '<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Cenário</th><th>Preço das partes</th><th>Preço médio (todos)</th><th>ΔCS</th><th>ΔPS</th><th>ΔBem-estar total</th><th>% do dano ao consumidor evitado</th><th>HHI depois</th></tr></thead><tbody>' +
      `<tr><td>Sem fusão</td><td>0,00%</td><td>0,00%</td><td>0</td><td>0</td><td>0</td><td>—</td><td>${nf(r.hhi_pre, 0)}</td></tr>` +
      r.rows.map((x) => `<tr><td>${esc(x.name)}${x.cap_binding ? ` <small>(teto vale em ${x.cap_binding} produto(s))</small>` : ''}${x.converged ? '' : ' <small>(não convergiu)</small>'}</td><td>${col(x.price_change_parties_pct)}</td><td>${col(x.price_change_all_pct)}</td><td>${nf(x.delta_cs, 1)}</td><td>${nf(x.delta_ps, 1)}</td><td>${nf(x.delta_ts, 1)}</td><td>${x.key === 'none' ? '—' : (x.cs_recovered_pct === null ? '—' : f(x.cs_recovered_pct, 1) + '%')}</td><td>${nf(x.hhi_post, 0)}</td></tr>`).join('') + '</tbody></table></div>';
    h += '<div class="eco-note">ΔCS e ΔPS em unidades monetárias do mercado (tamanho informado). Teto de preço: simulado como restrição estática; não representa monitoramento, deterioração de qualidade nem duração limitada. Desinvestimento: pressupõe comprador apto e ativos equivalentes. Remédios comportamentais têm limites práticos de fiscalização.</div>';
    return h;
  }
  function coordHTML(c) {
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const f = (v) => (Number.isFinite(v) ? nf(v, 3) : '—');
    const post = c.post;
    let h = `<div class="eco-kpis">${kp('δ* médio ponderado — antes', f(c.pre.avg_delta))}${post ? kp('δ* médio ponderado — depois', f(post.avg_delta)) : ''}${post ? kp('Variação', `<b style="color:${post.avg_delta < c.pre.avg_delta ? '#ff6b8a' : '#00d4a0'}">${nf(post.avg_delta - c.pre.avg_delta, 3)}</b>`) : ''}${kp('Preço coletivo vs. atual', nf(c.pre.cartel_price_change_pct, 1) + '%')}</div>`;
    const tbl = (title, reg) => `<h5 style="margin:10px 0 4px">${title}</h5><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Empresa</th><th>Participação</th><th>π Nash</th><th>π colusão</th><th>π desvio</th><th>δ*</th></tr></thead><tbody>` +
      reg.rows.map((r) => `<tr><td>${esc(r.firm)}</td><td>${nf(r.share_pct, 1)}%</td><td>${nf(r.profit_nash, 4)}</td><td>${nf(r.profit_collusive, 4)}</td><td>${nf(r.profit_deviation, 4)}</td><td>${f(r.critical_delta)}</td></tr>`).join('') + '</tbody></table></div>';
    h += tbl('Antes da fusão', c.pre) + (post ? tbl(`Depois da fusão (${c.merged.map(esc).join(' + ')})`, post) : '');
    const verdict = post ? (post.avg_delta < c.pre.avg_delta - 0.02 ? 'A fusão reduz o δ* médio: coordenação mais fácil de sustentar.' : post.avg_delta > c.pre.avg_delta + 0.02 ? 'A fusão aumenta o δ* médio: coordenação mais difícil (menos empresas simétricas ou maior assimetria).' : 'δ* médio quase inalterado.') : '';
    h += `<div class="eco-note">${verdict} Lucros em unidade monetária por consumidor do mercado. Modelo estático de colusão tácita: ignora detecção, punição imperfeita, estabilidade da demanda e frequência de interação. δ* próximo de 1 indica coordenação improvável; δ* abaixo de ~0,5 sugere facilidade. Heterogeneidade extrema (empresas muito pequenas com δ* alto) limita a sustentabilidade do grupo.</div>`;
    return h.replace(/colusão/g, 'colusão');
  }
  function hmtHTML(r) {
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const t = r.test, e = r.expansion;
    let h = `<div class="eco-kpis">${kp('Mercado candidato', esc(r.candidate.join(' + ')))}${kp('Participação no mercado total', nf(r.candidate_share_pct, 1) + '%')}${kp(`SSNIP ${nf(t.x_pct, 1)}%`, t.profitable ? '<b style="color:#00d4a0">lucrativo → mercado bem definido</b>' : '<b style="color:#ff6b8a">não lucrativo → mercado estreito demais</b>')}</div>`;
    h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Conjunto testado</th><th>Margem</th><th>Perda real</th><th>Perda crítica</th><th>Δ lucro</th><th>SSNIP</th><th>Próximo produto (diversão)</th></tr></thead><tbody>` +
      e.steps.map((s) => `<tr><td>${esc(s.products.join(' + '))}</td><td>${nf(s.margin_pct, 1)}%</td><td>${nf(s.actual_loss_pct, 2)}%</td><td>${nf(s.critical_loss_pct, 2)}%</td><td>${nf(s.profit_change_pct, 2)}%</td><td>${s.profitable ? 'satisfeito' : 'não'}</td><td>${s.next_added ? esc(s.next_added) + ' (' + nf(s.next_diversion_pct, 1) + '%)' : '—'}</td></tr>`).join('') + '</tbody></table></div>';
    h += `<div class="eco-note"><b>Menor mercado encontrado:</b> ${esc(e.market.join(' + '))}${e.satisfied ? '' : ' — o teste não é satisfeito nem com todos os produtos da base: o mercado inclui bens fora dos dados.'} Perda real &lt; perda crítica ⇒ aumento lucrativo. Margens e custos são os implícitos pelo equilíbrio de Bertrand-Nash atual. O resultado depende da demanda estimada (IIA no logit; padrões de substituição do nested logit/BLP).</div>`;
    return h;
  }
  function gridHTML(g, sens) {
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const need = (v) => (v === null ? 'acima de 90%' : nf(v, 1) + '%');
    let h = `<div class="eco-kpis">${kp('Eficiência para neutralizar o preço', need(g.eff_required_price_pct))}${kp('Eficiência para neutralizar o dano ao consumidor', need(g.eff_required_cs_pct))}${kp('Consumidores no mercado', nf(g.market_size, 0))}</div>`;
    h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Redução de custo</th><th>Δ preço (produtos da fusão)</th><th>Δ preço (todos)</th><th>Δ bem-estar consumidor</th><th>Δ lucro (produtor)</th><th>Δ total</th><th>Repasse</th></tr></thead><tbody>` +
      g.rows.map((r) => `<tr><td>${nf(r.eff_pct, 1)}%</td><td>${nf(r.price_change_merging_pct, 2)}%</td><td>${nf(r.price_change_all_pct, 2)}%</td><td>${nf(r.delta_cs, 0)}</td><td>${nf(r.delta_ps, 0)}</td><td>${nf(r.delta_ts, 0)}</td><td>${r.pass_through === null || !Number.isFinite(r.pass_through) ? '—' : nf(100 * r.pass_through, 0) + '%'}</td></tr>`).join('') + '</tbody></table></div>';
    h += `<div class="eco-note">Valores monetários = diferença por consumidor × número de consumidores do mercado (unidade do preço). Repasse = parcela da redução de custo que chega ao preço dos produtos da fusão. Δ total = Δ consumidor + Δ produtor (padrão de bem-estar total; o CADE também pode adotar padrão de bem-estar do consumidor).</div>`;
    if (sens && sens.length) {
      const effs = (sens.find((x) => x.cells) || { cells: [] }).cells.map((c) => c.eff_pct);
      h += `<h4 class="eco-h">Sensibilidade à elasticidade (Δ preço dos produtos da fusão)</h4><div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Escala de α</th><th>α</th>${effs.map((e) => `<th>Efic. ${nf(e, 0)}%</th>`).join('')}</tr></thead><tbody>` +
        sens.map((x) => (x.error ? `<tr><td>${nf(x.scale, 2)}</td><td colspan="${effs.length + 1}">${esc(x.error)}</td></tr>` : `<tr><td>${nf(x.scale, 2)}×</td><td>${nf(x.alpha, 3)}</td>${x.cells.map((c) => `<td>${nf(c.price_change_merging_pct, 2)}%</td>`).join('')}</tr>`)).join('') + '</tbody></table></div><div class="eco-note">Demanda mais inelástica (α menor) ⇒ fusão mais danosa. Reestima os custos implícitos a cada α.</div>';
    }
    return h;
  }

  function mergerHTML(m) {
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    let h = `<div class="eco-kpis">${kp('Variação média de preço', nf(m.avg_price_change_pct, 2) + '%')}${kp('HHI antes → depois', `${nf(m.hhi_pre, 0)} → ${nf(m.hhi_post, 0)}`)}${kp('Δ bem-estar do consumidor (por consumidor)', nf(m.delta_cs_per_consumer, 4))}${kp('Participação do bem externo', `${nf(100 * m.outside_share_pre, 1)}% → ${nf(100 * m.outside_share_post, 1)}%`)}</div>`;
    if (!m.converged) h += `<div class="eco-warn">O cálculo de equilíbrio não convergiu (resíduo ${m.residual.toExponential(2).replace('.', document.documentElement.lang.startsWith('en') ? '.' : ',')}). Interprete com cautela.</div>`;
    h += '<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Produto</th><th>Empresa</th><th>Preço antes</th><th>Preço depois</th><th>Δ preço</th><th>Participação antes</th><th>Participação depois</th><th>Custo marg. implícito</th></tr></thead><tbody>' +
      m.products.map((x) => `<tr${x.merging ? ' style="font-weight:600"' : ''}><td>${esc(x.name)}</td><td>${esc(x.firm)}</td><td>${nf(x.price_pre, 3)}</td><td>${nf(x.price_post, 3)}</td><td>${nf(x.price_change_pct, 2)}%</td><td>${nf(100 * x.share_pre, 2)}%</td><td>${nf(100 * x.share_post, 2)}%</td><td>${nf(x.marginal_cost, 3)}</td></tr>`).join('') + '</tbody></table></div>';
    return h + `<div class="eco-note">Em negrito: produtos das empresas que se fundem (${m.firms_merged.map(esc).join(' + ')}). Eficiência: ${nf(m.efficiency_pct, 1)}% de redução do custo marginal. ${esc(m.market_size_note)}. A simulação depende da especificação logit (padrões de substituição restritos por IIA, dentro dos ninhos) e do tamanho de mercado assumido.</div>`;
  }

  let lastSig = '', lastData = null;
  const run = async (extra = {}) => {
    const out = $('#dm-out', root); const p = params(extra);
    const S = ctx.getS();
    if (!S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados (aba 1) ou use o exemplo acima.</div>'; return; }
    // modelo ou dados mudaram: simulações anteriores não valem para a nova estimação
    const sig = JSON.stringify([isBLP(), params()]);
    if (sig !== lastSig || S.data !== lastData) { lastRem = lastCoord = lastMerger = lastHmt = lastGrid = lastSens = null; lastSig = sig; lastData = S.data; }
    out.innerHTML = '<div class="eco-note">Estimando…</div>';
    try {
      const res = await ctx.api(isBLP() ? '/blp' : '/demand', { dados: { columns: ctx.columnsPayload([...new Set(needed(p).filter(Boolean))]) }, params: p });
      last = res; if (res.merger) lastMerger = res.merger; if (res.hmt) lastHmt = res.hmt; if (res.coord) lastCoord = res.coord; if (res.remedies) lastRem = res.remedies; if (res.merger_grid) lastGrid = res.merger_grid; if (res.alpha_sens) lastSens = res.alpha_sens; render(res);
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dm]'); if (!b) return;
    if (b.dataset.dm === 'example') { ctx.setTable(exampleDemand()); refreshSelects(true); $('#dm-fe', root).value = ''; $('#dm-cl', root).value = ''; $('#dm-controls', root).value = 'qualidade'; $('#dm-inst', root).value = 'custo_insumo'; $('#dm-rc', root).value = 'qualidade'; ctx.toast('Exemplo de demanda carregado (nested logit, α = 1,2; σ = 0,4).'); }
    else if (b.dataset.dm === 'run') { simMarket = ''; simFirms = ['', '']; lastRem = lastCoord = lastMerger = lastHmt = lastGrid = lastSens = null; hmtSel = []; run(); }
    else if (b.dataset.dm === 'hmt') {
      hmtSel = [...root.querySelectorAll('.dm-hp:checked')].map((c) => c.value); hmtX = Number(String($('#dm-hx', root).value).replace(',', '.')) || 5;
      if (!hmtSel.length) { ctx.toast('Marque ao menos um produto.', 'err'); return; }
      run({ simMarket: $('#dm-simmkt', root).value, hmt: { products: hmtSel, x: hmtX } });
    }
    else if (b.dataset.dm === 'coord') {
      simFirms = [$('#dm-f1', root).value, $('#dm-f2', root).value]; simEff = Number(String($('#dm-eff', root).value).replace(',', '.')) || 0;
      run({ simMarket: $('#dm-simmkt', root).value, coord: { firms: simFirms, efficiency: simEff } });
    }
    else if (b.dataset.dm === 'rem') {
      simFirms = [$('#dm-f1', root).value, $('#dm-f2', root).value]; simEff = Number(String($('#dm-eff', root).value).replace(',', '.')) || 0;
      remSel = [...root.querySelectorAll('.dm-rv:checked')].map((c) => c.value); remBuyer = $('#dm-rbuy', root).value.trim(); remCap = $('#dm-rcap', root).value.trim();
      const cap = remCap === '' ? undefined : Number(remCap.replace(',', '.'));
      if (remCap !== '' && !Number.isFinite(cap)) { ctx.toast('Teto de preço inválido.', 'err'); return; }
      if (!remSel.length && cap === undefined && !simEff) { ctx.toast('Marque produtos a desinvestir, informe um teto ou uma eficiência.', 'err'); return; }
      run({ simMarket: $('#dm-simmkt', root).value, remedies: { firms: simFirms, efficiency: simEff, divest: remSel, buyer: remBuyer, ...(cap !== undefined ? { cap } : {}) } });
    }
    else if (b.dataset.dm === 'grid') {
      simFirms = [$('#dm-f1', root).value, $('#dm-f2', root).value]; wantSens = $('#dm-ws', root).checked;
      run({ simMarket: $('#dm-simmkt', root).value, mergerGrid: { firms: simFirms }, ...(wantSens ? { alphaSens: {} } : {}) });
    }
    else if (b.dataset.dm === 'sim') {
      simFirms = [$('#dm-f1', root).value, $('#dm-f2', root).value]; simEff = Number(String($('#dm-eff', root).value).replace(',', '.')) || 0;
      run({ simMarket: $('#dm-simmkt', root).value, merge: { firms: simFirms, efficiency: simEff } });
    }
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'dm-simmkt') { simFirms = ['', '']; lastRem = lastCoord = lastMerger = lastHmt = lastGrid = lastSens = null; hmtSel = []; run({ simMarket: e.target.value }); } });
  root.addEventListener('change', (e) => { if (e.target.id === 'dm-model') syncModel(); });
  watchPicks(root);
  syncModel();
  root._dmRefresh = () => refreshSelects();
  refreshSelects();
}
