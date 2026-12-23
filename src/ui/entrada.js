// Entrada, reposicionamento (oferta rival elástica) e poder de compra (monopsônio).
// Modelos estilizados com fórmulas fechadas ou equilíbrio numérico simples. Cálculo 100% local; premissas explícitas.
import { note } from './conclusaoEco.js';
import { hhi, guppi, brNum, brCol } from './antitruste.js';

/* ───────────── entrada: suficiência, escala mínima viável, dano durante a defasagem ───────────── */
// HHI com entrante de participação s (fração): demais empresas encolhem proporcionalmente. Hpost em pontos (0-10.000).
export function hhiWithEntry(Hpost, s) { return (1 - s) ** 2 * Hpost + (100 * s) ** 2; }
// Menor participação do entrante (fração) para levar o HHI pós-fusão a no máximo `target`. null se inalcançável.
export function requiredEntryShareHHI(Hpost, target) {
  if (Hpost <= target) return 0;
  const a = Hpost + 10000, b = -2 * Hpost, c = Hpost - target; const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const s = (-b - Math.sqrt(disc)) / (2 * a); return s >= 0 && s < 1 ? s : null;
}
// GUPPI da parte A com diversão proporcional após a entrada de s (todas as participações × (1 − s))
export function guppiWithEntry(sA, sB, mB, pRatio, s) { const a = sA * (1 - s), b = sB * (1 - s); return guppi({ D: b / (1 - a), m: mB, pRatio }); }
// Menor s para GUPPI máximo (A→B e B→A) ≤ alvo; null se inalcançável
export function requiredEntryShareGUPPI(sA, sB, mA, mB, pA, pB, target) {
  const g = (s) => Math.max(guppiWithEntry(sA, sB, mB, pB / pA, s), guppiWithEntry(sB, sA, mA, pA / pB, s));
  if (g(0) <= target) return 0; if (g(0.99) > target) return null;
  let lo = 0, hi = 0.99; for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (g(mid) > target) lo = mid; else hi = mid; } return hi;
}
// Fator de anuidade de 1 por ano, de L+1 até L+T, taxa r
export function annuity(r, L, T) { let s = 0; for (let t = L + 1; t <= L + T; t++) s += 1 / (1 + r) ** t; return s; }
// Participação mínima viável: VPL = s·R·m·A − F·A − K = 0
export function minViableShare({ R, m, F, K, r, L, T }) { const A = annuity(r, L, T); return (K / A + F) / (R * m); }

/* ───────────── oferta rival elástica: Cournot com franja competitiva ───────────── */
// Demanda Q = P^(-eD) (Q0 = P0 = 1); franja com oferta S = sf·P^(eF); firmas dominantes com custo marginal constante.
// FOC de cada firma: (P − c_i)/P = s_i/(eD + eF·sf_atual).
export function lerner(shares, eD, eF, sf) { return shares.map((s) => s / (eD + eF * sf)); }
export function cournotFringe({ shares, sf, eD, eF, merge, eff = 0 }) {
  // shares e sf em fração; soma(shares) + sf = 1
  const n = shares.length; const k = eD + eF * sf;
  const c = shares.map((s) => 1 - s / k);
  if (c.some((x) => !(x > 0))) throw new Error('Custos marginais implícitos não positivos: elasticidades baixas demais para essas participações.');
  const [i, j] = merge; const sm = shares[i] + shares[j];
  const cm = ((shares[i] * c[i] + shares[j] * c[j]) / sm) * (1 - eff);
  const own = shares.map((_, q) => q).filter((q) => q !== i && q !== j);
  const cc = [...own.map((q) => c[q]), cm];
  const Q = (P) => P ** -eD, S = (P) => sf * P ** eF;
  const f = (P) => { const q = Q(P), sfa = S(P) / q, kk = eD + eF * sfa; let sum = S(P); cc.forEach((ci) => { sum += Math.max(0, q * kk * (1 - ci / P)); }); return sum - q; };
  let lo = 0.3, hi = 5; if (f(lo) * f(hi) > 0) throw new Error('Equilíbrio pós-fusão não encontrado no intervalo de preços testado.');
  for (let it = 0; it < 200; it++) { const mid = (lo + hi) / 2; if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid; }
  const P = (lo + hi) / 2, q = Q(P), sfa = S(P) / q, kk = eD + eF * sfa;
  const firmsPost = cc.map((ci) => Math.max(0, q * kk * (1 - ci / P)));
  return {
    price: P, price_change_pct: 100 * (P - 1), quantity_change_pct: 100 * (q - 1), fringe_supply_change_pct: 100 * (S(P) / sf - 1),
    lerner_pre: lerner(shares, eD, eF, sf), lerner_merged_post: (P - cm) / P, cost_pre: c, cost_merged: cm,
    shares_post: [...own.map((_, z) => firmsPost[z] / q), firmsPost[firmsPost.length - 1] / q], own,
  };
}
// Elasticidade de oferta da franja que neutraliza o efeito da fusão sobre a margem média (L = HHI/(eD + eF·sf)), fórmula de primeira ordem
export function neutralizingFringeElasticity({ shares, sf, eD, merge }) {
  const [i, j] = merge; const hPre = shares.reduce((a, s) => a + s * s, 0), hPost = hPre + 2 * shares[i] * shares[j];
  return (eD * (hPost / hPre - 1)) / sf;
}

/* ───────────── poder de compra: monopsônio Cournot (oferta do insumo com elasticidade η) ───────────── */
// Compradores com valor marginal constante v_i; (v_i − w)/w = s_i/η, com s_i participação nas compras.
// Calibração: w0 = 1, X0 = 1  =>  v_i = 1 + s_i/η. Pós-fusão: comprador único com v = média ponderada (× (1 + ganho)).
export function monopsonyMerger({ shares, eta, merge, gain = 0 }) {
  const n = shares.length; const v = shares.map((s) => 1 + s / eta); const [i, j] = merge;
  const vm = ((shares[i] * v[i] + shares[j] * v[j]) / (shares[i] + shares[j])) * (1 + gain);
  const vals = [...shares.map((_, q) => q).filter((q) => q !== i && q !== j).map((q) => v[q]), vm];
  // conjunto ativo: w = Σ v / (m + 1/η); compradores com v ≤ w saem
  let act = vals.map((x, q) => q), w = 0;
  for (let it = 0; it <= vals.length; it++) {
    w = act.reduce((a, q) => a + vals[q], 0) / (act.length + 1 / eta);
    const nx = act.filter((q) => vals[q] > w + 1e-12); if (nx.length === act.length) break; act = nx;
  }
  const X = w ** eta; const s1 = vals.map((x, q) => (act.includes(q) ? (eta * (x - w)) / w : 0));
  const own = shares.map((_, q) => q).filter((q) => q !== i && q !== j);
  return { w, price_change_pct: 100 * (w - 1), quantity_change_pct: 100 * (X - 1), shares_post: s1, markdown_pre: shares.map((s) => s / eta), markdown_post: vals.map((x, q) => (act.includes(q) ? (x - w) / w : NaN)), own, hhi_pre: 10000 * hhi(shares), hhi_post: 10000 * hhi(s1), v, vm };
}

/* ───────────── interface ───────────── */
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 1) => (Number.isFinite(x) ? x.toLocaleString(document.documentElement.lang || 'pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const num = (root, id) => brNum($(id, root).value);
const kp = (b, v) => `<div class="eco-kpi"><b>${b}</b><span>${v}</span></div>`;
const colr = (v) => `<b style="color:${v > 0.05 ? '#ff6b8a' : '#00d4a0'}">${nf(v, 2)}%</b>`;

function parseShares(text, minN = 2) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim(); if (!s) continue;
    const m = s.match(/^(.*?)[;\t](-?[\d.,]+)\s*%?$/); if (!m) throw new Error(`Linha inválida: "${s}". Use  Nome;participação`);
    out.push({ name: m[1].trim() || `Empresa ${out.length + 1}`, raw: m[2] });
  }
  brCol(out.map((x) => x.raw)).forEach((v, i) => { if (!Number.isFinite(v) || v <= 0) throw new Error(`Valor inválido em: "${out[i].name}".`); out[i].v = v; });
  if (out.length < minN) throw new Error(`Informe ao menos ${minN} empresas.`);
  return out;
}

const EX_FIRMS = 'Parte 1;37\nParte 2;9\nRival 1;8\nRival 2;8\nRival 3;8';
const EX_ENT = 'Parte 1;37\nParte 2;9\nRival 1;8\nRival 2;8\nRival 3;8\nOutras;30';
const EX_BUY = 'Comprador 1;30\nComprador 2;20\nComprador 3;20\nComprador 4;15\nComprador 5;15';

export function mountEntrada(root) {
  if (!root || root.dataset.enReady) return; root.dataset.enReady = '1';
  root.innerHTML = `
<div class="card" id="en-c1">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🚪</div><span>Entrada: provável, tempestiva e suficiente</span></div>
  <div class="eco-note" style="margin:0 0 8px">Três perguntas: a entrada é <b>lucrativa</b> (provável)? Ocorre em <b>prazo</b> razoável (tempestiva)? Tem <b>escala</b> para neutralizar o efeito da fusão (suficiente)? Informe participações (%) das partes e dos rivais; a soma deve ser 100% (inclua "outras").</div>
  <div class="eco-grid2">
    <label class="f">Empresas e participações (Nome;%)<textarea id="en-firms" style="min-height:110px" spellcheck="false">${EX_ENT}</textarea></label>
    <div><div class="eco-grid2">
      <label class="f">Parte 1<select id="en-a"></select></label><label class="f">Parte 2<select id="en-b"></select></label>
      <label class="f">Margem das partes (%)<input id="en-m" type="text" value="40"></label>
      <label class="f">Alvo do GUPPI (%)<input id="en-gt" type="text" value="5"></label>
    </div></div>
  </div>
  <h4 class="eco-h">Viabilidade do entrante</h4>
  <div class="eco-grid2">
    <label class="f">Receita anual do mercado (R)<input id="en-R" type="text" value="1000000000"></label>
    <label class="f">Margem de contribuição do entrante (%)<input id="en-me" type="text" value="30"></label>
    <label class="f">Custo fixo anual do entrante<input id="en-F" type="text" value="20000000"></label>
    <label class="f">Investimento irrecuperável (K)<input id="en-K" type="text" value="150000000"></label>
    <label class="f">Horizonte de operação (anos)<input id="en-T" type="text" value="10"></label>
    <label class="f">Taxa de desconto (% a.a.)<input id="en-r" type="text" value="12"></label>
    <label class="f">Defasagem até a entrada (anos)<input id="en-L" type="text" value="3"></label>
    <label class="f">Participação alcançável pelo entrante (%)<input id="en-sa" type="text" value="6"></label>
    <label class="f">Aumento de preço esperado sem entrada (%)<input id="en-dp" type="text" value="5"></label>
  </div>
  <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-en="entry">Avaliar entrada</button></div>
  <div id="en-out1"></div>
</div>

<div class="card" id="en-c2">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">🔁</div><span>Reposicionamento e oferta rival elástica (Cournot com franja)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Rivais que reagem ampliando a oferta limitam o aumento de preço. Modelo: demanda de elasticidade constante; empresas listadas jogam Cournot; o restante do mercado (franja) ajusta a oferta com elasticidade ε<sub>F</sub>. Margem de cada empresa: s<sub>i</sub>/(ε<sub>D</sub> + ε<sub>F</sub>·s<sub>F</sub>).</div>
  <div class="eco-grid2">
    <label class="f">Empresas listadas (Nome;%) — o que faltar para 100% é a franja<textarea id="en-ffirms" style="min-height:100px" spellcheck="false">${EX_FIRMS}</textarea></label>
    <div><div class="eco-grid2">
      <label class="f">Parte 1<select id="en-fa"></select></label><label class="f">Parte 2<select id="en-fb"></select></label>
      <label class="f">Elasticidade-preço da demanda (εD, valor absoluto)<input id="en-eD" type="text" value="1,5"></label>
      <label class="f">Elasticidade de oferta da franja (εF)<input id="en-eF" type="text" value="1"></label>
      <label class="f">Eficiência: redução de custo (%)<input id="en-fe" type="text" value="0"></label>
    </div></div>
  </div>
  <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-en="fringe">Simular</button></div>
  <div id="en-out2"></div>
</div>

<div class="card" id="en-c3">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,107,138,.15)">🛒</div><span>Poder de compra (monopsônio)</span></div>
  <div class="eco-note" style="margin:0 0 8px">Fusão entre <b>compradores</b> de um insumo (varejo, saúde, agro). Cada comprador paga menos que o valor marginal do insumo: (v<sub>i</sub> − w)/w = s<sub>i</sub>/η, com s<sub>i</sub> = participação nas compras e η = elasticidade de oferta do insumo. A fusão reduz o preço pago ao fornecedor e a quantidade comprada.</div>
  <div class="eco-grid2">
    <label class="f">Compradores e participações nas compras (Nome;%) — soma 100%<textarea id="en-bfirms" style="min-height:100px" spellcheck="false">${EX_BUY}</textarea></label>
    <div><div class="eco-grid2">
      <label class="f">Comprador 1 da fusão<select id="en-ba"></select></label><label class="f">Comprador 2 da fusão<select id="en-bb"></select></label>
      <label class="f">Elasticidade de oferta do insumo (η)<input id="en-eta" type="text" value="1"></label>
      <label class="f">Ganho de valor do comprador fusionado (%)<input id="en-bg" type="text" value="0"></label>
    </div></div>
  </div>
  <div class="eco-row" style="margin-top:8px"><button class="btn-primary" data-en="buyer">Simular</button></div>
  <div id="en-out3"></div>
  <div class="eco-note">Premissas: comprador com valor marginal constante, fornecedores competitivos, sem poder compensatório dos fornecedores nem diferenciação. Evidência de poder de compra real exige dados de fornecimento (custos, contratos, alternativas dos fornecedores).</div>
</div>`;

  const fillSel = (textId, a, b) => {
    let list = []; try { list = parseShares($(textId, root).value).map((x) => x.name); } catch (_) { return; }
    const pa = $(a, root).value, pb = $(b, root).value, o = list.map((n) => `<option>${esc(n)}</option>`).join('');
    $(a, root).innerHTML = o; $(b, root).innerHTML = o;
    $(a, root).value = list.includes(pa) ? pa : list[0]; $(b, root).value = list.includes(pb) ? pb : list[1];
  };
  const sync = () => { fillSel('#en-firms', '#en-a', '#en-b'); fillSel('#en-ffirms', '#en-fa', '#en-fb'); fillSel('#en-bfirms', '#en-ba', '#en-bb'); };

  const entry = () => {
    const out = $('#en-out1', root);
    try {
      const f = parseShares($('#en-firms', root).value); const tot = f.reduce((s, x) => s + x.v, 0); const sh = f.map((x) => (100 * x.v) / tot);
      if (Math.abs(tot - 100) > 0.5) throw new Error(`As participações somam ${nf(tot, 1)}%. Ajuste para 100% (inclua "outras").`);
      const ia = f.findIndex((x) => x.name === $('#en-a', root).value), ib = f.findIndex((x) => x.name === $('#en-b', root).value);
      if (ia < 0 || ib < 0 || ia === ib) throw new Error('Escolha duas empresas diferentes.');
      const m = num(root, '#en-m') / 100, gt = num(root, '#en-gt') / 100;
      const Hpre = sh.reduce((a, x) => a + x * x, 0), delta = 2 * sh[ia] * sh[ib], Hpost = Hpre + delta;
      const sH = requiredEntryShareHHI(Hpost, Hpre), sG = requiredEntryShareGUPPI(sh[ia] / 100, sh[ib] / 100, m, m, 1, 1, gt);
      const R = num(root, '#en-R'), me = num(root, '#en-me') / 100, F = num(root, '#en-F'), K = num(root, '#en-K'), T = Math.round(num(root, '#en-T')), r = num(root, '#en-r') / 100, L = Math.round(num(root, '#en-L')), sa = num(root, '#en-sa') / 100, dp = num(root, '#en-dp') / 100;
      if (![R, me, F, K, T, r, L, sa, dp].every(Number.isFinite) || R <= 0 || me <= 0 || T < 1 || L < 0 || r < 0) throw new Error('Preencha os campos de viabilidade com valores válidos.');
      const mvs = minViableShare({ R, m: me, F, K, r, L, T });
      const A = annuity(r, L, T), npv = sa * R * me * A - F * A - K;
      const harm = R * dp * L; // transferência aproximada durante a defasagem (sem peso morto, sem desconto)
      const yes = (b) => (b ? '<b style="color:#00d4a0">atendido</b>' : '<b style="color:#ff6b8a">não atendido</b>');
      const prov = sa >= mvs, temp = L <= 2, suf = (sH === null ? false : sa >= sH) && (sG === null ? false : sa >= sG);
      let h = `<div class="eco-kpis">${kp('HHI antes', nf(Hpre, 0))}${kp('HHI depois (sem entrada)', nf(Hpost, 0))}${kp('ΔHHI', nf(delta, 0))}${kp('Escala mínima viável do entrante', nf(100 * mvs, 2) + '%')}${kp('VPL com a participação alcançável', nf(npv / 1e6, 1) + ' mi')}</div>`;
      h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Critério</th><th>Medida</th><th>Resultado</th></tr></thead><tbody>
        <tr><td>Provável: o entrante lucra?</td><td>alcançável ${nf(100 * sa, 1)}% vs. mínimo viável ${nf(100 * mvs, 2)}%</td><td>${yes(prov)}</td></tr>
        <tr><td>Tempestiva: prazo até a entrada</td><td>${L} ano(s); referência usual: até 2 anos (confira o Guia H vigente)</td><td>${yes(temp)}</td></tr>
        <tr><td>Suficiente (estrutura): devolve o HHI ao nível pré-fusão</td><td>exige ${sH === null ? 'inalcançável' : nf(100 * sH, 2) + '%'} de participação</td><td>${yes(sH !== null && sa >= sH)}</td></tr>
        <tr><td>Suficiente (preço): GUPPI ≤ ${nf(100 * gt, 1)}%</td><td>exige ${sG === null ? 'inalcançável' : nf(100 * sG, 2) + '%'} de participação</td><td>${yes(sG !== null && sa >= sG)}</td></tr></tbody></table></div>`;
      h += `<div class="eco-note"><b>Conclusão mecânica:</b> entrada ${prov && temp && suf ? 'provável, tempestiva e suficiente nesses números' : 'não satisfaz todos os critérios nesses números'}. Dano aproximado durante a defasagem: ${nf(harm / 1e6, 1)} mi (receita × aumento de preço × anos, só transferência). Entrada real depende de barreiras regulatórias, marca, canais e capacidade, que o modelo não vê.</div>`;
      out.innerHTML = h; note(out, 'entrada', { prov, temp, sufH: sH !== null && sa >= sH, sufG: sG !== null && sa >= sG, L, sa, mvs });
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  const fringe = () => {
    const out = $('#en-out2', root);
    try {
      const f = parseShares($('#en-ffirms', root).value); const tot = f.reduce((s, x) => s + x.v, 0);
      if (tot >= 100) throw new Error('As empresas listadas devem somar menos de 100% (o resto é a franja).');
      const sh = f.map((x) => x.v / 100), sf = 1 - tot / 100;
      const ia = f.findIndex((x) => x.name === $('#en-fa', root).value), ib = f.findIndex((x) => x.name === $('#en-fb', root).value);
      if (ia < 0 || ib < 0 || ia === ib) throw new Error('Escolha duas empresas diferentes.');
      const eD = num(root, '#en-eD'), eF = num(root, '#en-eF'), e = (num(root, '#en-fe') || 0) / 100;
      if (!(eD > 0) || !(eF >= 0)) throw new Error('Elasticidades inválidas (ε_D > 0, ε_F ≥ 0).');
      const r = cournotFringe({ shares: sh, sf, eD, eF, merge: [ia, ib], eff: e });
      const noF = cournotFringe({ shares: sh, sf, eD, eF: 0, merge: [ia, ib], eff: e });
      const eStar = neutralizingFringeElasticity({ shares: sh, sf, eD, merge: [ia, ib] });
      const L = lerner(sh, eD, eF, sf);
      let h = `<div class="eco-kpis">${kp('Participação da franja', nf(100 * sf, 1) + '%')}${kp('Preço pós-fusão', colr(r.price_change_pct))}${kp('Quantidade', nf(r.quantity_change_pct, 2) + '%')}${kp('Oferta da franja', nf(r.fringe_supply_change_pct, 2) + '%')}${kp('Margem (Lerner) das partes: antes → depois', `${nf(100 * (sh[ia] * L[ia] + sh[ib] * L[ib]) / (sh[ia] + sh[ib]), 1)}% → ${nf(100 * r.lerner_merged_post, 1)}%`)}</div>`;
      h += `<div class="eco-scroll" style="max-height:none"><table class="eco-tbl"><thead><tr><th>Cenário</th><th>Aumento de preço</th></tr></thead><tbody>
        <tr><td>Com reação da franja (ε<sub>F</sub> = ${nf(eF, 2)})</td><td>${colr(r.price_change_pct)}</td></tr>
        <tr><td>Sem reação da franja (ε<sub>F</sub> = 0)</td><td>${colr(noF.price_change_pct)}</td></tr></tbody></table></div>`;
      h += `<div class="eco-note">Elasticidade de oferta da franja que, em primeira ordem, neutraliza o aumento da margem média do setor: ε<sub>F</sub>* ≈ ${nf(eStar, 2)}. Se a reação plausível dos rivais (capacidade ociosa, reposicionamento de produtos, importações) for menor, o efeito da fusão tende a persistir. Modelo estilizado: produtos homogêneos e custos marginais constantes; para produtos diferenciados, use "Demanda e fusão".</div>`;
      out.innerHTML = h; note(out, 'franja', { r, noF });
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  const buyer = () => {
    const out = $('#en-out3', root);
    try {
      const f = parseShares($('#en-bfirms', root).value); const tot = f.reduce((s, x) => s + x.v, 0);
      if (Math.abs(tot - 100) > 0.5) throw new Error(`As participações somam ${nf(tot, 1)}%. Ajuste para 100%.`);
      const sh = f.map((x) => x.v / tot);
      const ia = f.findIndex((x) => x.name === $('#en-ba', root).value), ib = f.findIndex((x) => x.name === $('#en-bb', root).value);
      if (ia < 0 || ib < 0 || ia === ib) throw new Error('Escolha dois compradores diferentes.');
      const eta = num(root, '#en-eta'), g = (num(root, '#en-bg') || 0) / 100; if (!(eta > 0)) throw new Error('η deve ser positivo.');
      const r = monopsonyMerger({ shares: sh, eta, merge: [ia, ib], gain: g });
      const hPre = 10000 * sh.reduce((a, x) => a + x * x, 0), delta = 2 * 10000 * sh[ia] * sh[ib];
      let h = `<div class="eco-kpis">${kp('HHI de compras antes', nf(hPre, 0))}${kp('ΔHHI (por participação inicial)', nf(delta, 0))}${kp('Preço pago ao fornecedor', `<b style="color:${r.price_change_pct < -0.05 ? '#ff6b8a' : '#00d4a0'}">${nf(r.price_change_pct, 2)}%</b>`)}${kp('Quantidade comprada', nf(r.quantity_change_pct, 2) + '%')}${kp('Margem de compra (markdown) das partes: antes', nf(100 * (sh[ia] + sh[ib]) / 2 / eta, 1) + '%')}</div>`;
      h += `<div class="eco-note">Se o aumento do valor do comprador fusionado (eficiência de compra) for passado ao fornecedor, o preço pago pode subir; ajuste "Ganho de valor" para testar. Resultado sensível a η: fornecedores com muitas alternativas (η alto) limitam o efeito.</div>`;
      out.innerHTML = h; note(out, 'compra', r);
    } catch (e) { out.innerHTML = `<div class="eco-err">${esc(e.message)}</div>`; }
  };

  root.addEventListener('input', (e) => { if (['en-firms', 'en-ffirms', 'en-bfirms'].includes(e.target.id)) sync(); });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-en]'); if (!b) return;
    if (b.dataset.en === 'entry') entry(); else if (b.dataset.en === 'fringe') fringe(); else if (b.dataset.en === 'buyer') buyer();
  });
  sync();
}
