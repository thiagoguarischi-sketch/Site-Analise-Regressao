// Antitruste: concentração (HHI, ΔHHI, CRk), efeitos unilaterais (GUPPI, UPP, CMCR) e perda crítica.
// Cálculo 100% local no navegador (aritmética pura, sem envio de dados). As funções puras são exportadas para teste.

/* ───────────────────────── cálculo (puro) ───────────────────────── */
import { note } from './conclusaoEco.js';
export function toShares(values) {
  const tot = values.reduce((s, v) => s + v, 0);
  if (!(tot > 0)) throw new Error('A soma dos valores deve ser positiva.');
  return values.map((v) => (100 * v) / tot);
}
export const hhi = (sh) => sh.reduce((s, x) => s + x * x, 0);
export function crk(sh, k) { return [...sh].sort((a, b) => b - a).slice(0, k).reduce((s, x) => s + x, 0); }
export function mergerHHI(sh, i, j) {
  if (i === j) throw new Error('Escolha duas empresas diferentes.');
  const pre = hhi(sh), delta = 2 * sh[i] * sh[j];
  return { pre, post: pre + delta, delta, merged_share: sh[i] + sh[j] };
}
// Guia H do CADE (2016): níveis 1.500 / 2.500; ΔHHI 100 / 200
export function classifyCADE(post, delta) {
  const nivel = post < 1500 ? 'não concentrado' : post <= 2500 ? 'moderadamente concentrado' : 'altamente concentrado';
  let leitura;
  if (post < 1500) leitura = 'HHI pós-operação < 1.500: em regra, sem análise adicional.';
  else if (delta < 100) leitura = 'ΔHHI < 100: improvável afetar a concorrência.';
  else if (post <= 2500) leitura = 'Moderadamente concentrado e ΔHHI > 100: maior probabilidade de preocupação; análise adicional.';
  else if (delta <= 200) leitura = 'Altamente concentrado e ΔHHI entre 100 e 200: provável preocupação; análise adicional recomendada.';
  else leitura = 'Altamente concentrado e ΔHHI > 200: provável aumento de poder de mercado (presunção refutável).';
  return { nivel, leitura, flag: post >= 1500 && delta >= 100 };
}
// Merger Guidelines (EUA, 2023): HHI > 1.800 e Δ > 100, ou participação > 30% e Δ > 100
export function classifyUS2023(post, delta, mergedShare) {
  const a = post > 1800 && delta > 100, b = mergedShare > 30 && delta > 100;
  return { presumption: a || b, via_hhi: a, via_share: b };
}
export function guppi({ D, m, pRatio = 1 }) { return D * m * pRatio; }
export function upp({ D, pB, cB, e = 0, cA }) { return D * (pB - cB) - e * cA; }
// CMCR (Werden, 1996): redução de custo dos DOIS produtos que mantém os preços pré-fusão. Leva em conta que
// baratear um produto também aumenta o ganho de desviar vendas para ele (termo D_AB·D_BA).
export const cmcr = ({ mA, mB, dAB, dBA, pRatio = 1 }) => (dAB * dBA >= 1 ? NaN : (mA * dAB * dBA + mB * dAB * pRatio) / ((1 - mA) * (1 - dAB * dBA)));
export const criticalLoss = (t, m) => t / (t + m);
export const proportionalDiversion = (sB, sA) => sB / (1 - sA); // participações em fração (0-1)

/* ───────────────────────── interface ───────────────────────── */
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
// Campos digitados em português: 1.234,5 · 1.100 (mil e cem) · 1.234.567 · 1,5 · 1.5
export const brNum = (x) => { const t = String(x ?? '').replace(/[\s%]/g, ''); return t === '' ? NaN : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t); };
// Coluna colada: se algum valor só faz sentido com ponto decimal (12.5), nenhum ponto é milhar
export const brCol = (list) => { const en = list.some((x) => /^-?\d+\.(\d{1,2}|\d{4,})$|^-?0\.\d+$/.test(String(x ?? '').replace(/[\s%]/g, ''))); return list.map((x) => (en && !String(x).includes(',') ? (String(x ?? '').trim() === '' ? NaN : Number(String(x).replace(/[\s%]/g, ''))) : brNum(x))); };
const num = (id) => brNum($(id).value);

// Caso público: Kroton/Estácio (CADE, AC 08700.006185/2016-56), mercado de graduação a distância (EAD).
// Publicado: Kroton 37% antes; 46% depois (→ Estácio ≈ 9 p.p., por diferença). Participações dos demais NÃO são públicas:
// as nove linhas "Outras" (6% cada) são premissa ilustrativa. O ΔHHI (666) não depende dessa premissa.
const OUTRAS = Array.from({ length: 9 }, (_, i) => `Outras ${i + 1} (premissa);6`);
const EX_FIRMS = ['Kroton;37', 'Estácio;9', ...OUTRAS].join('\n');
const CASE_HTML = `<div class="card" id="at-case">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">📚</div><span>Caso público de exemplo: Kroton / Estácio (CADE, 2017)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Ato de Concentração nº 08700.006185/2016-56: aquisição da Estácio Participações S.A. pela Kroton Educacional S.A. Notificado em 31/08/2016; parecer da Superintendência-Geral em fev/2017; julgado em 28/06/2017 e <b>reprovado</b> pelo Tribunal (cinco votos contrários; a relatora, Cristiane Alkmin Junqueira Schmidt, votou por aprovar com remédios mais rigorosos).</div>
  <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Dado</th><th>Valor</th><th>Origem</th></tr></thead><tbody>
    <tr><td>Participação da Kroton no EAD (antes)</td><td>37%</td><td>Publicado (CADE)</td></tr>
    <tr><td>Participação conjunta no EAD (depois)</td><td>46%</td><td>Publicado (CADE)</td></tr>
    <tr><td>Participação da Estácio no EAD</td><td>≈ 9%</td><td>Derivado: 46% − 37%</td></tr>
    <tr><td>ΔHHI no EAD = 2 × 37 × 9</td><td>666</td><td>Calculado (independe das demais empresas)</td></tr>
    <tr><td>Mercados presenciais com problema concorrencial</td><td>8 municípios</td><td>Publicado (CADE)</td></tr>
    <tr><td>Participação de cada rival; preços; margens; diversão</td><td>não publicados</td><td>Dados restritos (confidenciais nos autos)</td></tr>
    <tr><td>Linhas "Outras (premissa)"</td><td>9 × 6%</td><td>Premissa ilustrativa: altera o HHI antes/depois, não o ΔHHI</td></tr>
  </tbody></table></div>
  <div class="eco-warn">Este exemplo usa só números públicos. Margens (40%) e preços (100) nos formulários abaixo são <b>placeholders</b>: não vêm do caso. Para análise real, use os dados dos autos.</div>
  <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-at="case">Carregar o caso nos formulários</button></div>
  <div class="eco-note">Fontes: <a style="color:#9aa0ff;text-decoration:underline" href="https://www.gov.br/cade/pt-br/assuntos/noticias/aquisicao-da-estacio-pela-kroton-e-vetada-pelo-cade" target="_blank" rel="noopener noreferrer">CADE — Aquisição da Estácio pela Kroton é vetada</a>; <a style="color:#9aa0ff;text-decoration:underline" href="https://www.gov.br/cade/en/matters/news/cade2019s-general-superintendence-concludes-opinion-about-transaction-between-kroton-and-estacio" target="_blank" rel="noopener noreferrer">CADE — parecer da Superintendência-Geral</a>; <a style="color:#9aa0ff;text-decoration:underline" href="https://exame.com/negocios/3-pontos-que-levaram-o-cade-a-barrar-a-fusao-da-kroton-e-estacio/" target="_blank" rel="noopener noreferrer">Exame</a> (participações 37% → 46%). Confira os números nos autos públicos (SEI/CADE) antes de citar.</div>
</div>`;

function parseFirms(text) {
  const firms = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim(); if (!s) continue;
    const m = s.match(/^(.*?)[;\t](-?[\d.,]+)\s*%?$/);
    if (!m) throw new Error(`Linha inválida: "${s}". Use  Nome;valor`);
    firms.push({ name: m[1].trim() || `Empresa ${firms.length + 1}`, raw: m[2] });
  }
  brCol(firms.map((f) => f.raw)).forEach((v, i) => { if (!Number.isFinite(v) || v < 0) throw new Error(`Valor inválido em: "${firms[i].name}".`); firms[i].v = v; });
  if (firms.length < 2) throw new Error('Informe ao menos 2 empresas.');
  return firms;
}

function skeletonHTML() {
  return CASE_HTML + `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,107,138,.15)">🏢</div><span>Concentração: HHI, ΔHHI e fusão</span></div>
  <div class="eco-grid2">
    <label class="f">Empresas e participações (um por linha: <span class="mono">Nome;valor</span> — vendas ou %)
      <textarea id="at-firms" style="min-height:130px" spellcheck="false">${EX_FIRMS}</textarea></label>
    <div>
      <div class="eco-grid2">
        <label class="f">Parte da fusão 1<select id="at-a"></select></label>
        <label class="f">Parte da fusão 2<select id="at-b"></select></label>
      </div>
      <div class="eco-note">Os valores são normalizados para 100%. Sem mercado "outros": inclua todas as empresas.</div>
    </div>
  </div>
  <div id="at-hhi-out"></div>
  <details style="margin-top:12px"><summary>HHI por mercado a partir dos dados carregados</summary>
    <div class="eco-grid2" style="margin-top:8px">
      <label class="f">Coluna de mercado<select id="at-mk"></select></label>
      <label class="f">Coluna de empresa<select id="at-fm"></select></label>
      <label class="f">Coluna de vendas / participação<select id="at-val"></select></label>
      <label class="f">Coluna de período (opcional)<select id="at-tm"></select></label>
    </div>
    <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-at="mk">Calcular por mercado</button></div>
    <div id="at-mk-out"></div>
  </details>
</div>

<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">⚖️</div><span>Efeitos unilaterais: GUPPI, UPP e CMCR</span></div>
  <div class="eco-note" style="margin:0 0 8px">GUPPI<sub>A</sub> = D<sub>AB</sub> · m<sub>B</sub> · (p<sub>B</sub>/p<sub>A</sub>). UPP<sub>A</sub> = D<sub>AB</sub>(p<sub>B</sub> − c<sub>B</sub>) − e<sub>A</sub>·c<sub>A</sub>. CMCR<sub>A</sub> = (m<sub>A</sub>·D<sub>AB</sub>·D<sub>BA</sub> + GUPPI<sub>A</sub>)/((1 − m<sub>A</sub>)(1 − D<sub>AB</sub>·D<sub>BA</sub>)).</div>
  <div class="eco-grid2">
    <label class="f">Produto A — participação (%)<input id="g-sA" type="text" value="37"></label>
    <label class="f">Produto B — participação (%)<input id="g-sB" type="text" value="9"></label>
    <label class="f">Preço de A<input id="g-pA" type="text" value="100"></label>
    <label class="f">Preço de B<input id="g-pB" type="text" value="100"></label>
    <label class="f">Margem de A (%) = (p − c)/p<input id="g-mA" type="text" value="40"></label>
    <label class="f">Margem de B (%)<input id="g-mB" type="text" value="40"></label>
    <label class="f">Diversão A→B (%)<input id="g-dAB" type="text" placeholder="vazio = proporcional às participações"></label>
    <label class="f">Diversão B→A (%)<input id="g-dBA" type="text" placeholder="vazio = proporcional às participações"></label>
    <label class="f">Eficiência: redução de custo de A (%)<input id="g-eA" type="text" value="0"></label>
    <label class="f">Eficiência: redução de custo de B (%)<input id="g-eB" type="text" value="0"></label>
  </div>
  <div id="at-guppi-out"></div>
</div>

<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">📉</div><span>Perda crítica (teste do monopolista hipotético)</span></div>
  <div class="eco-grid2">
    <label class="f">Aumento de preço (SSNIP, %)<input id="cl-t" type="text" value="5"></label>
    <label class="f">Margem do produto (%)<input id="cl-m" type="text" value="40"></label>
    <label class="f">Elasticidade-preço da demanda (opcional, valor absoluto)<input id="cl-e" type="text" placeholder="ex.: 1,5"></label>
  </div>
  <div id="at-cl-out"></div>
  <p class="eco-note">Perda crítica = t/(t + m) (margem em fração, t = aumento de preço). Se a perda estimada (elasticidade × t) é menor que a crítica, o aumento é lucrativo: o mercado candidato é relevante.</p>
</div>`;
}

const WIZ_EX = EX_FIRMS;
function wizHTML() {
  return `<div class="card" id="at-wiz">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🧭</div><span>Assistente rápido: só tenho participações e preços</span></div>
  <div class="eco-note" style="margin:0 0 8px">Cole uma linha por empresa, direto do Excel: <span class="mono">Empresa;participação (%);preço;margem (%)</span>. Preço e margem são opcionais (sem eles, só a parte estrutural). Em um passo: HHI, ΔHHI, classificação CADE/EUA, GUPPI, CMCR e perda crítica.</div>
  <div class="eco-grid2">
    <label class="f">Dados (um por linha)<textarea id="aw-data" style="min-height:130px" spellcheck="false">${WIZ_EX}</textarea></label>
    <div>
      <div class="eco-grid2">
        <label class="f">Parte da fusão 1<select id="aw-a"></select></label>
        <label class="f">Parte da fusão 2<select id="aw-b"></select></label>
        <label class="f">SSNIP (%)<input id="aw-t" type="text" value="5"></label>
        <label class="f">Eficiência: redução de custo (%)<input id="aw-e" type="text" value="0"></label>
      </div>
      <div class="eco-note">A diversão é proporcional às participações (aproximação). Para diversão estimada, use "Demanda e fusão".</div>
    </div>
  </div>
  <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-aw="run">Analisar tudo</button><button class="btn-ghost" data-aw="apply">Aplicar nos formulários abaixo</button><button class="btn-ghost" data-aw="copy">Copiar resumo</button></div>
  <div id="aw-out"></div>
</div>`;
}

export function mountAntitruste(root, getState) {
  if (!root || root.dataset.atReady) return;
  root.dataset.atReady = '1';
  root.innerHTML = wizHTML() + skeletonHTML();
  let firms = [];

  const fillMarketSelects = () => {
    const S = getState ? getState() : null;
    const cols = S ? S.cols : [];
    const o = (list, opt) => (opt ? '<option value="">— nenhum —</option>' : '') + list.map((c) => `<option>${esc(c)}</option>`).join('');
    const nums = cols.filter((c) => S.types[c] === 'num');
    const keep = (id, html, def) => { const el = $(id, root), prev = el.value; el.innerHTML = html; if (prev && [...el.options].some((x) => x.value === prev)) el.value = prev; else if (def) el.value = def; };
    const guess = (re, list) => list.find((c) => re.test(c));
    keep('#at-mk', o(cols), guess(/mercado|market|setor|regiao|cidade/i, cols));
    keep('#at-fm', o(cols), guess(/empresa|firma|firm|produto|marca/i, cols));
    keep('#at-val', o(nums), guess(/vendas|venda|sales|receita|share|part/i, nums));
    keep('#at-tm', o(cols, true), '');
  };

  const renderHHI = () => {
    const out = $('#at-hhi-out', root);
    let shares;
    try { firms = parseFirms($('#at-firms', root).value); shares = toShares(firms.map((f) => f.v)); } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; return; }
    const sa = $('#at-a', root), sb = $('#at-b', root);
    const pa = sa.value, pb = sb.value;
    const opts = firms.map((f, i) => `<option value="${i}">${esc(f.name)} (${nf(shares[i])}%)</option>`).join('');
    if (sa.dataset.sig !== opts) { sa.innerHTML = opts; sb.innerHTML = opts; sa.dataset.sig = opts; sa.value = pa && +pa < firms.length ? pa : 0; sb.value = pb && +pb < firms.length ? pb : 1; }
    const H = hhi(shares);
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    let info = null;
    let h = '<div class="eco-kpis">' + kp('HHI atual', nf(H, 0)) + kp('Nº equivalente de empresas', nf(10000 / H, 2)) + kp('CR2', nf(crk(shares, 2)) + '%') + kp('CR4', nf(crk(shares, 4)) + '%') + kp('Empresas', firms.length) + '</div>';
    try {
      const m = mergerHHI(shares, +sa.value, +sb.value);
      const c = classifyCADE(m.post, m.delta), u = classifyUS2023(m.post, m.delta, m.merged_share);
      info = { m, c, u, a: firms[+sa.value].name, z: firms[+sb.value].name };
      h += `<h4 class="eco-h">Fusão: ${esc(firms[+sa.value].name)} + ${esc(firms[+sb.value].name)}</h4>
        <div class="eco-kpis">${kp('HHI antes', nf(m.pre, 0))}${kp('HHI depois', nf(m.post, 0))}${kp('ΔHHI', nf(m.delta, 0))}${kp('Participação conjunta', nf(m.merged_share) + '%')}</div>
        <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Referência</th><th>Resultado</th></tr></thead><tbody>
          <tr><td>CADE — Guia H (2016): mercado ${esc(c.nivel)}</td><td>${esc(c.leitura)}</td></tr>
          <tr><td>EUA — Merger Guidelines 2023 (HHI &gt; 1.800 e Δ &gt; 100, ou parte &gt; 30% e Δ &gt; 100)</td><td>${u.presumption ? 'Presunção de ilegalidade' + (u.via_hhi ? ' (via HHI)' : '') + (u.via_share ? ' (via participação)' : '') : 'Sem presunção estrutural'}</td></tr>
        </tbody></table></div>
        <div class="eco-note">Critério estrutural é só triagem: ele não substitui definição de mercado relevante, efeitos unilaterais, entrada e eficiências.</div>`;
    } catch (e) { h += `<div class="eco-warn">${esc(e.message)}</div>`; }
    out.innerHTML = h; if (info) note(out, 'hhi', info);
  };

  const renderMarkets = () => {
    const out = $('#at-mk-out', root); const S = getState ? getState() : null;
    if (!S || !S.cols.length) { out.innerHTML = '<div class="eco-err">Carregue dados na aba "1 · Dados".</div>'; return; }
    const mk = $('#at-mk', root).value, fm = $('#at-fm', root).value, val = $('#at-val', root).value, tm = $('#at-tm', root).value;
    if (!mk || !fm || !val) { out.innerHTML = '<div class="eco-err">Escolha mercado, empresa e vendas.</div>'; return; }
    const groups = new Map();
    for (let i = 0; i < S.n; i++) {
      const v = S.data[val][i], m = S.data[mk][i], f = S.data[fm][i];
      if (v === null || v === undefined || m === null || f === null || !Number.isFinite(+v) || +v < 0) continue;
      const key = tm ? `${m}\u0001${S.data[tm][i]}` : String(m);
      if (!groups.has(key)) groups.set(key, new Map());
      const g = groups.get(key); g.set(String(f), (g.get(String(f)) || 0) + +v);
    }
    const rows = [];
    for (const [key, g] of groups) {
      const vals = [...g.values()]; if (vals.reduce((a, b) => a + b, 0) <= 0) continue;
      const sh = toShares(vals); const [mm, tt] = key.split('\u0001');
      rows.push({ mm, tt, N: vals.length, H: hhi(sh), cr4: crk(sh, 4), neq: 10000 / hhi(sh), c: classifyCADE(hhi(sh), 0).nivel });
    }
    rows.sort((a, b) => (a.mm === b.mm ? String(a.tt).localeCompare(String(b.tt), undefined, { numeric: true }) : String(a.mm).localeCompare(String(b.mm), undefined, { numeric: true })));
    out.innerHTML = rows.length ? `<div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Mercado</th>${tm ? '<th>Período</th>' : ''}<th>Empresas</th><th>HHI</th><th>Nº equiv.</th><th>CR4 (%)</th><th>Nível (CADE)</th></tr></thead><tbody>` +
      rows.map((r) => `<tr><td>${esc(r.mm)}</td>${tm ? `<td>${esc(r.tt)}</td>` : ''}<td>${r.N}</td><td>${nf(r.H, 0)}</td><td>${nf(r.neq, 2)}</td><td>${nf(r.cr4)}</td><td>${esc(r.c)}</td></tr>`).join('') + '</tbody></table></div>' : '<div class="eco-err">Nenhum mercado com dados válidos.</div>';
    note(out, 'mercados', rows);
  };

  const renderGuppi = () => {
    const out = $('#at-guppi-out', root);
    const sA = num('#g-sA') / 100, sB = num('#g-sB') / 100, pA = num('#g-pA'), pB = num('#g-pB');
    const mA = num('#g-mA') / 100, mB = num('#g-mB') / 100, eA = (num('#g-eA') || 0) / 100, eB = (num('#g-eB') || 0) / 100;
    let dAB = num('#g-dAB') / 100, dBA = num('#g-dBA') / 100;
    const need = [sA, sB, pA, pB, mA, mB];
    if (need.some((x) => !Number.isFinite(x)) || pA <= 0 || pB <= 0 || mA <= 0 || mA >= 1 || mB <= 0 || mB >= 1) { out.innerHTML = '<div class="eco-note">Preencha participações, preços e margens (0 &lt; margem &lt; 100%).</div>'; return; }
    const prop = !Number.isFinite(dAB) || !Number.isFinite(dBA);
    if (!Number.isFinite(dAB)) dAB = proportionalDiversion(sB, sA);
    if (!Number.isFinite(dBA)) dBA = proportionalDiversion(sA, sB);
    if (dAB < 0 || dAB > 1 || dBA < 0 || dBA > 1) { out.innerHTML = '<div class="eco-err">Diversão deve estar entre 0 e 100%.</div>'; return; }
    const cA = pA * (1 - mA), cB = pB * (1 - mB);
    const gA = guppi({ D: dAB, m: mB, pRatio: pB / pA }), gB = guppi({ D: dBA, m: mA, pRatio: pA / pB });
    const uA = upp({ D: dAB, pB, cB, e: eA, cA }), uB = upp({ D: dBA, pB: pA, cB: cA, e: eB, cA: cB });
    const net = (g, e, m) => g - e * (1 - m);
    const row = (nm, d, g, gn, u, uPct, cm) => `<tr><td>${nm}</td><td>${nf(d * 100)}%</td><td>${nf(g * 100, 2)}%</td><td>${nf(gn * 100, 2)}%</td><td>${nf(u, 2)}</td><td>${nf(uPct * 100, 2)}%</td><td>${nf(cm * 100, 2)}%</td></tr>`;
    out.innerHTML = `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Produto</th><th>Diversão</th><th>GUPPI</th><th>GUPPI líquido de eficiência</th><th>UPP (unid. de preço)</th><th>UPP (% do preço)</th><th>CMCR (% do custo)</th></tr></thead><tbody>
      ${row('A', dAB, gA, net(gA, eA, mA), uA, uA / pA, cmcr({ mA, mB, dAB, dBA, pRatio: pB / pA }))}${row('B', dBA, gB, net(gB, eB, mB), uB, uB / pB, cmcr({ mA: mB, mB: mA, dAB: dBA, dBA: dAB, pRatio: pA / pB }))}</tbody></table></div>
      ${prop ? '<div class="eco-note">Diversão proporcional às participações (D<sub>AB</sub> = s<sub>B</sub>/(1 − s<sub>A</sub>)) onde o campo está vazio.</div>' : ''}
      <div class="eco-note">Leitura: GUPPI líquido &gt; 5% é referência usual de preocupação com aumento unilateral de preço (não é regra legal). UPP &gt; 0 indica incentivo a elevar preço após a fusão. CMCR (Werden, 1996) é a redução de custo, nos dois produtos, que mantém os preços pré-fusão.</div>
      ${(Math.max(gA, gB) > 0.05) ? '<div class="eco-warn">GUPPI acima de 5% em ao menos um produto, antes de eficiências.</div>' : ''}`;
    note(out, 'press', { a: 'A', z: 'B', gA, gB, nA: net(gA, eA, mA), nB: net(gB, eB, mB) });
  };

  const renderCL = () => {
    const out = $('#at-cl-out', root);
    const t = num('#cl-t') / 100, m = num('#cl-m') / 100, e = num('#cl-e');
    if (!(t > 0) || !(m > 0) || m >= 1) { out.innerHTML = ''; return; }
    const cl = criticalLoss(t, m);
    let loss = null, h = `<div class="eco-kpis"><div class="eco-kpi"><b>Perda crítica</b><span>${nf(cl * 100, 2)}%</span></div>`;
    if (Number.isFinite(e) && e > 0) {
      loss = Math.min(1, e * t);
      h += `<div class="eco-kpi"><b>Perda estimada</b><span>${nf(loss * 100, 2)}%</span></div></div><div class="eco-note">${loss < cl ? 'Perda estimada &lt; crítica: o aumento seria lucrativo; mercado candidato pode ser relevante.' : 'Perda estimada ≥ crítica: o aumento não é lucrativo; o mercado candidato é estreito demais (incluir substitutos).'}</div>`;
    } else h += '</div>';
    out.innerHTML = h; note(out, 'perda', { cl, loss, t });
  };

  /* ── assistente ── */
  let wiz = [], wizText = '';
  const wizParse = () => {
    const rows = [];
    for (const line of $('#aw-data', root).value.split(/\r?\n/)) {
      const s2 = line.trim(); if (!s2) continue; const c = s2.split(/[;\t]/);
      rows.push({ name: c[0].trim() || `Empresa ${rows.length + 1}`, c, line: s2 });
    }
    const [v, p, m] = [1, 2, 3].map((k) => brCol(rows.map((r) => r.c[k])));
    rows.forEach((r, i) => { if (!Number.isFinite(v[i]) || v[i] < 0) throw new Error(`Linha inválida: "${r.line}". Use Empresa;participação;preço;margem.`); Object.assign(r, { v: v[i], p: p[i], m: m[i] / 100 }); });
    if (rows.length < 2) throw new Error('Informe ao menos 2 empresas.');
    return rows;
  };
  const wizSync = () => {
    try { wiz = wizParse(); } catch (_) { return; }
    const a = $('#aw-a', root), b = $('#aw-b', root), pa = a.value, pb = b.value;
    const sig = wiz.map((w) => w.name).join('|');
    if (a.dataset.sig !== sig) { const o = wiz.map((w, i) => `<option value="${i}">${esc(w.name)}</option>`).join(''); a.innerHTML = o; b.innerHTML = o; a.dataset.sig = sig; a.value = pa && +pa < wiz.length ? pa : 0; b.value = pb && +pb < wiz.length ? pb : 1; }
  };
  const wizRun = () => {
    const out = $('#aw-out', root);
    try { wiz = wizParse(); } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; return; }
    wizSync(); const i = +$('#aw-a', root).value, j = +$('#aw-b', root).value;
    if (i === j) { out.innerHTML = '<div class="eco-err">Escolha duas empresas diferentes.</div>'; return; }
    const sh = toShares(wiz.map((w) => w.v)); const H = hhi(sh); const m = mergerHHI(sh, i, j); const c = classifyCADE(m.post, m.delta), u = classifyUS2023(m.post, m.delta, m.merged_share);
    const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
    const A = wiz[i], B = wiz[j]; const sA = sh[i] / 100, sB = sh[j] / 100; const eA = (num('#aw-e') || 0) / 100;
    let h = `<div class="eco-kpis">${kp('HHI antes', nf(m.pre, 0))}${kp('HHI depois', nf(m.post, 0))}${kp('ΔHHI', nf(m.delta, 0))}${kp('Participação conjunta', nf(m.merged_share) + '%')}${kp('Nº equivalente', nf(10000 / H, 2))}</div>
      <div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><tbody><tr><td>CADE — Guia H: mercado ${esc(c.nivel)}</td><td>${esc(c.leitura)}</td></tr>
      <tr><td>EUA — Diretrizes 2023</td><td>${u.presumption ? 'Presunção de ilegalidade' + (u.via_hhi ? ' (via HHI)' : '') + (u.via_share ? ' (via participação)' : '') : 'Sem presunção estrutural'}</td></tr></tbody></table></div>`;
    let txt = `Fusão ${A.name} + ${B.name}: HHI ${nf(m.pre, 0)} → ${nf(m.post, 0)} (Δ ${nf(m.delta, 0)}); participação conjunta ${nf(m.merged_share)}%. CADE: mercado ${c.nivel}; ${c.leitura} EUA 2023: ${u.presumption ? 'presunção estrutural' : 'sem presunção estrutural'}.`;
    let g = null;
    const ok = [A.p, B.p, A.m, B.m].every((x) => Number.isFinite(x)) && A.p > 0 && B.p > 0 && A.m > 0 && A.m < 1 && B.m > 0 && B.m < 1;
    if (ok) {
      const dAB = proportionalDiversion(sB, sA), dBA = proportionalDiversion(sA, sB);
      const gA = guppi({ D: dAB, m: B.m, pRatio: B.p / A.p }), gB = guppi({ D: dBA, m: A.m, pRatio: A.p / B.p });
      const gAn = gA - eA * (1 - A.m), gBn = gB - eA * (1 - B.m); g = { a: A.name, z: B.name, gA, gB, nA: gAn, nB: gBn };
      const cA = A.p * (1 - A.m), cB = B.p * (1 - B.m); const uA = upp({ D: dAB, pB: B.p, cB, e: eA, cA }), uB = upp({ D: dBA, pB: A.p, cB: cA, e: eA, cA: cB });
      const t = (num('#aw-t') || 5) / 100; const mm = (A.m * sA + B.m * sB) / (sA + sB); const cl = criticalLoss(t, mm);
      h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Produto</th><th>Diversão (prop.)</th><th>GUPPI</th><th>GUPPI líq. efic.</th><th>UPP</th><th>CMCR</th></tr></thead><tbody>
        <tr><td>${esc(A.name)}</td><td>${nf(dAB * 100)}%</td><td>${nf(gA * 100, 2)}%</td><td>${nf(gAn * 100, 2)}%</td><td>${nf(uA, 2)}</td><td>${nf(cmcr({ mA: A.m, mB: B.m, dAB, dBA, pRatio: B.p / A.p }) * 100, 2)}%</td></tr>
        <tr><td>${esc(B.name)}</td><td>${nf(dBA * 100)}%</td><td>${nf(gB * 100, 2)}%</td><td>${nf(gBn * 100, 2)}%</td><td>${nf(uB, 2)}</td><td>${nf(cmcr({ mA: B.m, mB: A.m, dAB: dBA, dBA: dAB, pRatio: A.p / B.p }) * 100, 2)}%</td></tr></tbody></table></div>
        <div class="eco-kpis">${kp(`Perda crítica (SSNIP ${nf(t * 100, 0)}%)`, nf(cl * 100, 2) + '%')}${kp('Margem média das partes', nf(mm * 100, 1) + '%')}</div>`;
      if (Math.max(gA, gB) > 0.05) h += '<div class="eco-warn">GUPPI acima de 5% em ao menos um produto (referência usual de preocupação unilateral), antes de eficiências.</div>';
      txt += ` GUPPI: ${A.name} ${nf(gA * 100, 2)}%, ${B.name} ${nf(gB * 100, 2)}% (diversão proporcional às participações). Perda crítica para SSNIP de ${nf(t * 100, 0)}% e margem média de ${nf(mm * 100, 1)}%: ${nf(cl * 100, 2)}%.`;
    } else h += '<div class="eco-note">Sem preço e margem válidos (margem entre 0 e 100%) para as duas partes: GUPPI, UPP e perda crítica foram omitidos.</div>';
    h += '<div class="eco-note">Triagem. Diversão proporcional é uma aproximação; para diversão estimada e simulação de preços, use a aba "Demanda e fusão".</div>';
    out.innerHTML = h; wizText = txt; note(out, 'hhi', { m, c, u, a: A.name, z: B.name, g });
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-aw]'); if (!b) return;
    if (b.dataset.aw === 'run') wizRun();
    else if (b.dataset.aw === 'apply') {
      try { wiz = wizParse(); } catch (err) { $('#aw-out', root).innerHTML = `<div class="eco-err">${esc(err.message)}</div>`; return; }
      wizSync(); const i = +$('#aw-a', root).value, j = +$('#aw-b', root).value;
      $('#at-firms', root).value = wiz.map((w) => `${w.name};${String(w.v).replace('.', ',')}`).join('\n'); renderHHI(); $('#at-a', root).value = i; $('#at-b', root).value = j; renderHHI();
      const A = wiz[i], B = wiz[j]; const sh = toShares(wiz.map((w) => w.v));
      const set = (id, v) => { $(id, root).value = Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6).replace('.', ',') : ''; };
      set('#g-sA', sh[i]); set('#g-sB', sh[j]); set('#g-pA', A.p); set('#g-pB', B.p); set('#g-mA', A.m * 100); set('#g-mB', B.m * 100); set('#g-eA', num('#aw-e') || 0); set('#g-eB', num('#aw-e') || 0);
      renderGuppi(); $('#cl-t', root).value = $('#aw-t', root).value; $('#cl-m', root).value = String(Math.round(((A.m * sh[i] + B.m * sh[j]) / (sh[i] + sh[j])) * 1e6) / 1e4).replace('.', ','); renderCL();
    } else if (b.dataset.aw === 'copy') {
      if (!wizText) wizRun(); if (!wizText) return;
      try { navigator.clipboard.writeText(wizText); b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar resumo'; }, 1500); } catch (_) { $('#aw-out', root).insertAdjacentHTML('beforeend', `<pre class="mono" style="white-space:pre-wrap">${esc(wizText)}</pre>`); }
    }
  });
  root.addEventListener('input', (e) => { if (e.target.id === 'aw-data') wizSync(); });
  setTimeout(wizSync, 0);

  root.addEventListener('input', (e) => {
    if (e.target.id === 'at-firms') renderHHI();
    else if (e.target.id.startsWith('g-')) renderGuppi();
    else if (e.target.id.startsWith('cl-')) renderCL();
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'at-a' || e.target.id === 'at-b') renderHHI(); });
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-at="mk"]'); if (b) renderMarkets(); });
  root.addEventListener('click', (e) => {
    if (!e.target.closest('[data-at="case"]')) return;
    $('#at-firms', root).value = EX_FIRMS; renderHHI(); $('#at-a', root).value = 0; $('#at-b', root).value = 1; renderHHI();
    $('#aw-data', root).value = EX_FIRMS; wizSync(); $('#aw-a', root).value = 0; $('#aw-b', root).value = 1;
    const set = (id, v) => { $(id, root).value = String(v); };
    set('#g-sA', 37); set('#g-sB', 9); set('#g-pA', 100); set('#g-pB', 100); set('#g-mA', 40); set('#g-mB', 40); set('#g-eA', 0); set('#g-eB', 0); set('#g-dAB', ''); set('#g-dBA', '');
    renderGuppi(); renderCL();
    const w = $('#at-wiz', root); if (w) w.querySelector('[data-aw="run"]').click();
  });

  root._atRefresh = () => { fillMarketSelects(); };
  fillMarketSelects(); renderHHI(); renderGuppi(); renderCL();
}
