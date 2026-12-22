// Construtor de modelo: lista de variáveis, equação com menus por termo, opções de amostra e fórmula escrita.
// A equação e a fórmula são duas vistas do mesmo estado (B). O cálculo fica no servidor.

import { identsOf, readIV, readTerm, splitTop, writeTerm } from '../core/expr.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const GROUP = /^[A-Za-z_]\w*(:[A-Za-z_]\w*)*$/;
const lang = () => document.documentElement.lang || 'pt-BR';

// se: escolha entre clássico e robusto; byCluster: a linha de cluster está aberta
const fresh = () => ({ dep: '', terms: [], fe: [], cluster: [], noint: false, se: 'iid', byCluster: false, filter: '', weight: '', id: '', time: '', active: 'terms', family: 'ols', tau: 0.5, lower: '0', upper: '', exposure: '', lag: '', gmm: { system: true, steps: 2, collapse: true, min: '2', max: '', role: {} } });
export const B = fresh();
// Tipos de modelo: [código, nome na lista, nome curto, leitura do coeficiente]
export const FAMILIES = {
  ols: ['Linear (MQO)', 'Linear', ''],
  logit: ['Sim ou não · logit', 'Logit', 'Razão de chances: por quanto a chance de Y = 1 é multiplicada quando X aumenta 1.'],
  probit: ['Sim ou não · probit', 'Probit', 'O sinal mostra a direção. O tamanho não é um efeito em pontos percentuais.'],
  poisson: ['Contagem · Poisson', 'Poisson', 'Razão de taxas: por quanto a contagem esperada é multiplicada quando X aumenta 1.'],
  nbreg: ['Contagem com muita dispersão · binomial negativa', 'Binomial negativa', 'Razão de taxas: por quanto a contagem esperada é multiplicada quando X aumenta 1.'],
  tobit: ['Y com limite · Tobit', 'Tobit', 'Efeito sobre a variável sem o corte, não sobre o Y observado.'],
  qreg: ['Quantil em vez da média · quantílica', 'Quantílica', 'Efeito sobre o quantil escolhido de Y, não sobre a média.'],
  re: ['Painel · efeitos aleatórios', 'Efeitos aleatórios', 'Vale se o que é próprio de cada unidade não tem relação com X. Os testes acima checam isso.'],
  gmm: ['Painel dinâmico · GMM (Y defasado em X)', 'GMM', 'Para painéis com muitas unidades e poucos períodos, quando o Y de hoje depende do Y de ontem.'],
};
const GROUPS = [['', ['ols']], ['Y é sim ou não', ['logit', 'probit']], ['Y é contagem', ['poisson', 'nbreg']], ['Painel', ['re', 'gmm']], ['Outros', ['tobit', 'qreg']]];
let C = null; // { getS, api, toast, columnsPayload, onVars }
let syncing = false, menu = null, query = '';
const S = () => C.getS();

/* ───────── estado ───────── */
export function resetBuilder() {
  const { cols, types } = S();
  Object.assign(B, fresh());
  query = '';
  if (!cols.length) return;
  const nums = cols.filter((c) => types[c] === 'num');
  const y = nums.find((c) => /^y$|resultado|outcome|dep/i.test(c)) || nums[nums.length - 1];
  B.dep = y || '';
  B.terms = nums.filter((c) => /^x\d*$/i.test(c) && c !== y).slice(0, 4);
  B.time = cols.find((c) => /^(ano|year|data|date|m[eê]s|month|trimestre|quarter|tempo|time|periodo|t)$/i.test(c)) || '';
  B.id = cols.find((c) => c !== B.time && /^id$|^id_|_id$|unid|entid|firm|empres|munic|pais|estado|ativo|ticker|loja|cidade|^uf$/i.test(c)) || '';
}

export function formulaFromBuilder() {
  if (!B.dep && !B.terms.length) return '';
  let f = `${B.dep || 'y'} ~ ${B.terms.length ? B.terms.join(' + ') : '1'}${B.noint ? ' - 1' : ''}`;
  if (B.fe.length || B.cluster.length) f += ` | ${B.fe.length ? B.fe.join(' + ') : '0'}`;
  if (B.cluster.length) f += ` | ${B.cluster.join(' + ')}`;
  return f;
}

// Amostra, pesos e tempo, enviados junto com a fórmula
export const specParams = () => ({ filter: B.filter, weight: B.weight, panel: { id: B.id, time: B.time }, ...(B.family === 'ols' ? {} : { family: B.family }), ...(B.family === 'qreg' ? { tau: Number(B.tau) } : {}), ...(B.family === 'tobit' ? { lower: numOrNull(B.lower), upper: numOrNull(B.upper) } : {}), ...(COUNT.includes(B.family) && B.exposure ? { exposure: B.exposure } : {}), ...(hac() ? { lag: numOrNull(B.lag) } : {}), ...(B.family === 'gmm' ? { gmm: { system: B.gmm.system, steps: B.gmm.steps, collapse: B.gmm.collapse, min: numOrNull(B.gmm.min) ?? 2, max: numOrNull(B.gmm.max), endo: roleList('endo'), pred: roleList('pred') } } : {}) });
const roleList = (r) => B.terms.filter((t) => B.gmm.role[t] === r);
const isYLag = (t) => { const m = t.replace(/\s/g, '').match(/^L(?:\d*|\(\d+\/\d+\))\.(.+)$/); return !!m && m[1] === B.dep.replace(/\s/g, ''); };
// Newey-West e Driscoll-Kraay: só no modelo linear, sem cluster
const hac = () => B.family === 'ols' && !B.byCluster && (B.se === 'nw' || B.se === 'dk');
const COUNT = ['poisson', 'nbreg'], numOrNull = (v) => (String(v).trim() === '' ? null : Number(String(v).replace(',', '.')));
export const specCols = (formula) => [...new Set([...identsOf(formula), ...identsOf(B.filter), ...identsOf(B.weight), B.id, B.time, COUNT.includes(B.family) ? B.exposure : ''])].filter((x) => S().cols.includes(x));

export function renameInBuilder(old, nn) {
  const re = new RegExp(`(?<![\\w"'])${old}(?![\\w(])`, 'g'); // também dentro de log(x), L.x, i.x e x1*x2
  const f = (x) => x.replace(re, nn);
  ['dep', 'filter', 'weight', 'id', 'time', 'exposure'].forEach((k) => { B[k] = f(B[k]); });
  ['terms', 'fe', 'cluster'].forEach((k) => { B[k] = B[k].map(f); });
  (S().gen || []).forEach((g) => { if (g.name === old) g.name = nn; g.expr = f(g.expr); });
}

/* ───────── modelo salvo na conta ───────── */
// Especificação do modelo: estado da equação, variáveis criadas que ele usa e colunas de origem (só os nomes)
export function exportSpec(formula) {
  const { cols, gen = [] } = S(), { active, ...st } = B, need = new Set(specCols(formula)), used = [];
  // unidade e tempo são sugeridos pelo nome da coluna: só são exigidos se o modelo os usa
  const byName = new Set([...identsOf(formula), ...identsOf(B.filter), ...identsOf(B.weight)]), panel = ['re', 'gmm'].includes(B.family) || hac();
  for (let i = gen.length - 1; i >= 0; i--) if (need.has(gen[i].name)) { used.unshift({ name: gen[i].name, expr: gen[i].expr }); identsOf(gen[i].expr).forEach((x) => { if (cols.includes(x)) need.add(x); }); }
  used.forEach((g) => identsOf(g.expr).forEach((x) => byName.add(x)));
  if (!panel && !/(^|[^\w.])[LDFS]\d*(\(\d+\/\d+\))?\./.test([formula, B.filter, ...used.map((g) => g.expr)].join(' '))) [B.id, B.time].forEach((c) => { if (!byName.has(c)) need.delete(c); });
  return JSON.parse(JSON.stringify({ ...st, gen: used, cols: cols.filter((c) => need.has(c) && !gen.some((g) => g.name === c)) }));
}
const specGen = (sp) => (Array.isArray(sp.gen) ? sp.gen : []).filter((g) => g && IDENT.test(g.name) && typeof g.expr === 'string');
export const missingCols = (sp) => (Array.isArray(sp.cols) ? sp.cols : []).filter((c) => typeof c === 'string' && !S().cols.includes(c));
export async function applySpec(sp) {
  const s = S(), gen = s.gen || [], add = [], f = fresh();
  for (const g of specGen(sp)) {
    const e = gen.find((x) => x.name === g.name);
    if (e ? e.expr !== g.expr : s.cols.includes(g.name)) throw new Error(`Já existe uma coluna "${g.name}" com outra conta. Renomeie a coluna na base.`);
    if (!e) add.push({ name: g.name, expr: g.expr });
  }
  // só entram campos conhecidos e do mesmo tipo
  const take = (to, from) => Object.keys(to).forEach((k) => { const v = from && from[k]; if (Array.isArray(to[k])) { if (Array.isArray(v)) to[k] = v.filter((x) => typeof x === 'string'); } else if (k === 'role') { if (v && typeof v === 'object') to.role = Object.fromEntries(Object.entries(v).filter(([, r]) => ROLES[r])); } else if (typeof to[k] === 'object') take(to[k], v); else if (typeof v === typeof to[k] || (k === 'tau' && Number(v) > 0)) to[k] = v; });
  take(f, sp); ['id', 'time'].forEach((k) => { if (!s.cols.includes(f[k]) && !add.some((g) => g.name === f[k])) f[k] = ''; }); f.active = 'terms'; if (!Object.hasOwn(FAMILIES, f.family)) f.family = 'ols';
  if (add.length) {
    const keep = [B.id, B.time]; B.id = f.id; B.time = f.time; // defasagens das variáveis criadas usam o painel do modelo
    try { const all = [...gen, ...add]; store(await compute(all)); s.gen = all; } catch (e) { [B.id, B.time] = keep; throw e; }
  }
  Object.assign(B, f); C.onVars();
}

function parseFormulaClient(str) {
  const parts = splitTop(str, '|').map((s) => s.trim());
  if (parts.length > 3) throw new Error('Use no máximo 3 partes:  y ~ x1 + x2 | efeitos fixos | cluster');
  const tilde = splitTop(parts[0], '~');
  if (tilde.length !== 2) throw new Error('Formato esperado:  y ~ x1 + x2 | efeitos fixos | cluster');
  const dep = tilde[0].trim();
  if (!dep) throw new Error('Falta a variável dependente antes do "~".');
  let noint = false; const terms = [];
  for (const tok of splitTop(tilde[1], '+')) {
    let t = tok.trim(); if (!t) continue;
    const m = t.match(/^(.*?)\s*-\s*1$/);
    if (m) { noint = true; t = m[1].trim(); if (!t) continue; }
    if (t === '0') { noint = true; continue; }
    if (t === '1') continue;
    terms.push(t);
  }
  const list = (s) => (!s || s === '0') ? [] : splitTop(s, '+').map((x) => x.trim().replace(/\s*[:^]\s*/g, ':')).filter(Boolean);
  return { dep, terms, noint, fe: list(parts[1]), cluster: list(parts[2]) };
}

function onFormulaInput() {
  if (syncing) return;
  const str = $('#eco-formula').value, msg = $('#eco-formula-msg');
  const say = (t, c = '') => { msg.textContent = t; msg.className = `eco-msg ${c}`; };
  if (!str.trim()) { say(''); return; }
  try {
    const p = parseFormulaClient(str);
    Object.assign(B, p);
    if (B.cluster.length) B.byCluster = true; else B.byCluster = false;
    closeMenu(); renderSlots(); renderVars();
    const unknown = [...new Set(identsOf(str).filter((x) => !S().cols.includes(x)))];
    if (unknown.length) say(`Variável(is) não encontrada(s) nos dados: ${unknown.join(', ')}`, 'err'); else say('✓ Fórmula válida.', 'ok');
  } catch (e) { say(e.message, 'err'); }
}

function changed() {
  syncing = true;
  const inp = $('#eco-formula'); if (inp) inp.value = formulaFromBuilder();
  syncing = false;
  const msg = $('#eco-formula-msg'); if (msg) { msg.textContent = ''; msg.className = 'eco-msg'; }
  renderSlots(); renderVars();
}

export function addToSlot(slot, value) {
  value = (value || '').trim();
  if (!value) return;
  if (slot === 'dep') B.dep = value;
  else if (slot === 'terms') { if (!B.terms.includes(value)) B.terms.push(value); }
  else {
    if (!GROUP.test(value) || value.split(':').some((x) => !S().cols.includes(x))) { C.toast('Use o nome de uma coluna (sem funções).', 'err'); return; }
    if (slot === 'cluster' && B.cluster.length >= 2 && !B.cluster.includes(value)) { C.toast('Cluster: no máximo 2 variáveis.', 'err'); return; }
    if (!B[slot].includes(value)) B[slot].push(value);
  }
  if (slot === 'dep' && B.active === 'dep') B.active = 'terms'; // Y escolhido: o próximo clique vai para X
  changed();
}
function replaceIn(slot, old, value) {
  value = (value || '').trim();
  if (slot === 'dep') B.dep = value;
  else {
    const i = B[slot].indexOf(old); if (i < 0) return;
    if (!value || (value !== old && B[slot].includes(value))) B[slot].splice(i, 1); else B[slot][i] = value;
  }
  changed();
}

/* ───────── aparência ───────── */
export const BUILDER_CSS = `
.eb{position:relative}
.eb-cols{display:grid;grid-template-columns:210px minmax(0,1fr);gap:18px;align-items:start}
.eb-vars{border-right:1px solid var(--brd);padding-right:16px}
.eb-h{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;color:var(--txt2);margin-bottom:8px;min-height:24px}
.eb-link{background:none;border:none;color:var(--x);font:inherit;font-size:12px;cursor:pointer;padding:2px 0}.eb-link:hover{text-decoration:underline}
.eb-vars input[type=search]{width:100%;margin-bottom:8px;background:var(--bg3);border:1px solid var(--brd2);color:var(--txt);border-radius:var(--r-md);padding:6px 9px;font-size:12px;font-family:inherit}
.eb-list{display:flex;flex-direction:column;gap:1px;max-height:330px;overflow:auto}
.eb-var{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:7px;font-size:13px;cursor:pointer;user-select:none;color:var(--txt)}
.eb-var:hover,.eb-var:focus-visible{background:var(--bg3);outline:none}.eb-var .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-var.used .nm{color:var(--txt2)}.eb-var.used::after{content:'✓';font-size:10px;color:var(--txt3)}
.eb-ty{font-size:10px;width:26px;text-align:center;border-radius:5px;padding:1px 0;background:rgba(124,131,253,.15);color:var(--x)}.eb-ty.cat{background:rgba(255,194,84,.15);color:var(--acc2)}
.eb-x{background:none;border:none;color:var(--txt3);cursor:pointer;font-size:15px;line-height:1;padding:0 2px}.eb-x:hover{color:var(--acc)}
.eb-new{background:var(--bg3);border:1px solid var(--brd2);border-radius:var(--r-md);padding:10px;margin-bottom:10px;display:flex;flex-direction:column;gap:7px}
.eb-new input{width:100%}.eb-new .eco-msg{margin:0;min-height:0}
.eco-slot{display:grid;grid-template-columns:118px minmax(0,1fr);gap:10px;align-items:center;padding:8px 10px;border-radius:10px;border:1px solid transparent;cursor:pointer;min-height:46px}
.eco-slot+.eco-slot{margin-top:2px}.eco-slot.on{background:var(--bg2);border-color:var(--brd2)}.eco-slot.over{border-color:var(--x);background:rgba(124,131,253,.08)}
.eco-slot-h{font-size:12px;font-weight:600;color:var(--txt2)}.eco-slot.on .eco-slot-h{color:var(--x)}
.eb-fam{cursor:default}.eb-role{background:var(--bg3);border:1px solid var(--brd2);border-radius:8px;color:var(--txt2);padding:4px 9px;font-size:12px;cursor:pointer}.eb-role .mono{color:var(--txt)}.eb-role.endo{border-color:var(--acc2)}.eb-role.pred{border-color:var(--x)}.eb-in{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--txt2)}.eb-in input{width:64px}
.eb-hint{font-size:12px;color:var(--txt3)}
.eb-chip{display:inline-flex;align-items:center;border-radius:8px;border:1px solid var(--brd2);background:var(--bg3);font-size:13px;overflow:hidden}
.eb-chip.bad{border-color:var(--acc);color:var(--acc)}
.eb-chip button{background:none;border:none;color:inherit;font:inherit;cursor:pointer;padding:5px 9px}.eb-chip button:hover{background:rgba(124,131,253,.14)}
.eb-chip .tm{font-family:ui-monospace,Consolas,monospace;font-size:12.5px}.eb-chip .tm::after{content:'▾';font-size:9px;opacity:.55;margin-left:6px}
.eb-chip .eb-x{padding:5px 8px 5px 2px}
.eb-more{border-top:1px solid var(--brd);margin-top:10px!important;padding-top:10px}.eb-more>summary b{font-weight:500;color:var(--x);margin-left:8px;font-family:ui-monospace,Consolas,monospace;font-size:11.5px}
.eb-foot{border-top:1px solid var(--brd);margin-top:14px;padding-top:14px;display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}
.eb-foot>div:first-child{flex:1;min-width:240px}.eb-foot #eco-formula{width:100%}
.eb-menu{position:absolute;z-index:60;width:min(330px,calc(100% - 16px));background:var(--bg4);border:1px solid var(--brd2);border-radius:12px;padding:12px;box-shadow:0 12px 34px rgba(0,0,0,.35);font-size:12px}
.eb-menu h5{margin:10px 0 5px;font-size:11px;font-weight:600;color:var(--txt2)}.eb-menu h5:first-child{margin-top:0}
.eb-opts{display:flex;flex-wrap:wrap;gap:5px}
.eb-opts button{background:var(--bg3);border:1px solid var(--brd2);color:var(--txt);border-radius:7px;padding:5px 9px;font:inherit;cursor:pointer}.eb-opts button:hover{border-color:var(--x)}
.eb-opts button.on{background:rgba(124,131,253,.2);border-color:var(--x);color:var(--x)}
.eb-menu .eco-row{gap:6px;margin-top:6px;flex-wrap:nowrap}.eb-menu .eco-row>select,.eb-menu .eco-row>input[type=text]{flex:1;width:100%}.eb-menu input[type=number]{width:64px}
.eb-menu .end{display:flex;justify-content:space-between;margin-top:12px;border-top:1px solid var(--brd);padding-top:9px}
.eb-empty{text-align:center;padding:26px 10px;color:var(--txt2);font-size:13px}.eb-empty .eco-row{justify-content:center;margin-top:12px}
@media(max-width:760px){.eb-cols{grid-template-columns:minmax(0,1fr)}.eb-vars{border-right:none;padding-right:0;border-bottom:1px solid var(--brd);padding-bottom:12px}.eb-list{max-height:170px}.eco-slot{grid-template-columns:minmax(0,1fr);gap:6px}}
`;

const EXAMPLES = [['margem', 'lucro / receita'], ['log_vendas', 'log(vendas + 1)'], ['media_uf', 'mean(renda, uf)'], ['jovem', 'idade < 30']];

export const builderHTML = () => `
    <div class="card eb" id="eb">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🧮</div><span>Construtor de modelo</span></div>
      <div class="eb-empty" id="eb-empty">Carregue uma base para montar o modelo.<div class="eco-row"><button class="btn-primary" data-sub="dados">Ir para Dados</button><button class="btn-ghost" data-act="example">Usar exemplo</button></div></div>
      <div class="eb-cols" id="eb-body">
        <div class="eb-vars">
          <div class="eb-h"><span>Variáveis</span><button type="button" class="eb-link" data-eb="new">+ Criar</button></div>
          <div id="eb-newbox"></div>
          <input type="search" id="eb-q" placeholder="Buscar variável" aria-label="Buscar variável">
          <div id="eco-palette" class="eb-list"></div>
        </div>
        <div>
          <div id="eco-slots"></div>
          <details class="eb-more" id="eb-more"><summary><span>Amostra, pesos e tempo</span><b id="eb-more-sum"></b></summary><div id="eb-opts"></div></details>
          <div class="eb-foot">
            <div><input type="text" id="eco-formula" class="mono" placeholder="y ~ x1 + x2 | id + ano | id" spellcheck="false" autocomplete="off" aria-label="Fórmula">
              <div id="eco-formula-msg" class="eco-msg"></div></div>
            <button class="btn-primary" data-act="estimate">Estimar modelo</button>
          </div>
          <details><summary>Sintaxe aceita</summary><div class="eco-scroll" style="margin-top:8px"><table class="eco-tbl"><tbody>${[
    ['log(x) · sqrt(x) · std(x) · I(a / b)', 'Transformações e contas livres'], ['poly(x, 2) · bin(x, 4) · cut(x, 18, 65)', 'Polinômio, faixas de mesmo tamanho e faixas com cortes'],
    ['L.x · L2.x · L(1/4).x · F.x', 'Defasagens e avanço'], ['D.x · D2.x · S12.x', 'Diferença, segunda diferença e diferença sazonal'], ['i.setor', 'Uma dummy por categoria'],
    ['x:z · x*z', 'Interação; com * entram também os efeitos de cada uma'], ['(preco ~ z1 + z2)', 'Variável instrumental: endógena ~ instrumentos'],
    ['- 1', 'Sem intercepto'], ['| uf + ano | uf', 'Efeitos fixos e cluster; uf:ano combina as duas'], ['ano >= 2015 & setor in ("a", "b")', 'Filtro: & (e), | (ou), ! (não)'],
    ['mean · sd · median · sum · min · max · count', 'Por grupo: mean(x, uf)'], ['if(x > 0, 1, 0) · winsor(x, 1)', 'Condição; corte de 1% em cada ponta']].map(([a, b]) => `<tr><td class="mono">${esc(a)}</td><td style="text-align:left">${b}</td></tr>`).join('')}</tbody></table></div></details>
        </div>
      </div>
    </div>`;

/* ───────── desenho ───────── */
const options = (list, sel, blank) => `<option value="">${blank}</option>` + list.map((c) => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(c)}</option>`).join('');

function renderVars() {
  const el = $('#eco-palette'); if (!el) return;
  const { cols, types, gen = [] } = S();
  const used = new Set(identsOf([B.dep, ...B.terms, ...B.fe, ...B.cluster].join(' + '))), q = query.trim().toLowerCase();
  $('#eb-q').style.display = cols.length > 10 ? '' : 'none';
  el.innerHTML = cols.filter((c) => !q || c.toLowerCase().includes(q)).map((c) => {
    const g = gen.find((x) => x.name === c);
    return `<div class="eb-var eco-chip-src${used.has(c) ? ' used' : ''}" role="button" tabindex="0" draggable="true" data-col="${esc(c)}"${g ? ` title="${esc(`${c} = ${g.expr}`)}"` : ''}><span class="eb-ty ${types[c]}">${g ? 'ƒ' : types[c] === 'num' ? '123' : 'abc'}</span><span class="nm">${esc(c)}</span>${g ? `<button type="button" class="eb-x" data-eb="gen-rm" data-v="${esc(c)}" title="Apagar variável criada">×</button>` : ''}</div>`;
  }).join('') || '<span class="eb-hint">Nenhuma variável encontrada.</span>';
}

function chip(slot, v) {
  const bad = identsOf(v).some((x) => !S().cols.includes(x));
  return `<span class="eb-chip${bad ? ' bad' : ''}"><button type="button" class="tm" data-eb="menu" data-slot="${slot}" data-v="${esc(v)}" aria-haspopup="dialog">${esc(v)}</button><button type="button" class="eb-x" data-eb="rm" data-slot="${slot}" data-v="${esc(v)}" title="Remover">×</button></span>`;
}

function hacRow() {
  const sel = (k, l, none) => `<label class="eb-in"><span>${l}</span><select data-bk="${k}">${options(S().cols, B[k], none)}</select></label>`;
  return `${sel('time', 'Tempo', 'escolher')}${B.se === 'nw' ? sel('id', 'Unidade', 'série única') : ''}<label class="eb-in" title="Até quantos períodos de distância os erros se relacionam"><span>Defasagens</span><input type="text" inputmode="numeric" id="eb-lag" value="${esc(B.lag)}" placeholder="auto"></label>`;
}
// Sugere o tipo quando os valores de Y pedem outro modelo
function hint() {
  if (B.family !== 'ols' || !IDENT.test(B.dep) || !S().data[B.dep]) return '';
  const v = S().data[B.dep].filter((x) => x !== null && x !== undefined && x !== ''), u = new Set(v.slice(0, 5000));
  const two = u.size === 2 && (S().types[B.dep] === 'cat' || (u.has(0) && u.has(1)));
  const count = !two && u.size > 2 && v.every((x) => Number.isInteger(x) && x >= 0) && v.filter((x) => x === 0).length > 0.05 * v.length;
  return two || count ? `<span class="eb-hint">${two ? 'Y só tem dois valores.' : 'Y parece uma contagem.'}</span><button type="button" class="eb-link" data-eb="fam" data-v="${two ? 'logit' : 'poisson'}">${two ? 'Usar logit' : 'Usar Poisson'}</button>` : '';
}
function familyRow() {
  const opt = (k) => `<option value="${k}"${B.family === k ? ' selected' : ''}>${FAMILIES[k][0]}</option>`, nums = S().cols.filter((c) => S().types[c] === 'num');
  const box = (id, l, v, ph) => `<label class="eb-in"><span>${l}</span><input type="text" inputmode="decimal" id="${id}" value="${esc(v)}" placeholder="${ph}"></label>`;
  const bind = (k, l) => `<label class="eb-in"><span>${l}</span><select data-bk="${k}">${options(S().cols, B[k], 'escolher')}</select></label>`;
  const extra = { gmm: bind('id', 'Unidade') + bind('time', 'Tempo'), re: `<label class="eb-in"><span>Unidade</span><select data-bk="id">${options(S().cols, B.id, 'escolher')}</select></label>`, qreg: box('eb-tau', 'Quantil', String(B.tau).replace('.', lang() === 'en' ? '.' : ','), '0,5'), tobit: box('eb-lower', 'Mínimo', B.lower, 'sem') + box('eb-upper', 'Máximo', B.upper, 'sem') }[B.family]
    || (COUNT.includes(B.family) ? `<label class="eb-in" title="Tamanho de cada linha: população, horas, clientes"><span>Exposição</span><select id="eb-exposure">${options(nums, B.exposure, 'nenhuma')}</select></label>` : '');
  return `<div class="eco-slot eb-fam"><div class="eco-slot-h">Tipo de modelo</div><div class="eco-chips" style="align-items:center"><select id="eb-family" aria-label="Tipo de modelo">${GROUPS.map(([g, l]) => (g ? `<optgroup label="${g}">${l.map(opt).join('')}</optgroup>` : l.map(opt).join(''))).join('')}</select>${extra}${hint()}</div></div>${B.family === 'gmm' ? gmmRow() : ''}`;
}
// Opções do GMM: equação, passos, instrumentos e o papel de cada X
const ROLES = { exog: 'exógena', endo: 'endógena', pred: 'predeterminada' };
function gmmRow() {
  const g = B.gmm, sel = (k, l, o) => `<label class="eb-in"><span>${l}</span><select data-gk="${k}">${o.map(([v, t]) => `<option value="${v}"${String(g[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`, inp = (k, l, ph) => `<label class="eb-in"><span>${l}</span><input type="text" inputmode="numeric" data-gk="${k}" value="${esc(g[k])}" placeholder="${ph}" style="width:66px"></label>`;
  const lagged = B.terms.some(isYLag), xs = B.terms.filter((t) => !isYLag(t)), dep = IDENT.test(B.dep) ? `L.${B.dep}` : `L.(${B.dep})`;
  return `<div class="eco-slot eb-fam"><div class="eco-slot-h">GMM</div><div><div class="eco-chips" style="align-items:center">${sel('system', 'Equação', [['true', 'Sistema (Blundell-Bond)'], ['false', 'Diferenças (Arellano-Bond)']])}${sel('steps', 'Passos', [['2', 'Dois'], ['1', 'Um']])}</div>
    <div class="eco-chips" style="align-items:center;margin-top:8px"><span class="eb-hint" title="Valores passados usados como instrumentos">Instrumentos: defasagens</span>${inp('min', 'a partir de', '2')}${inp('max', 'até', 'todas')}<label class="eb-in"><input type="checkbox" data-gk="collapse" style="width:auto"${g.collapse ? ' checked' : ''}><span>Juntar por defasagem</span></label></div>
    ${B.dep && !lagged ? `<div class="eco-chips" style="align-items:center;margin-top:8px"><span class="eb-hint">Falta o Y defasado em X.</span><button type="button" class="eb-link" data-eb="ylag" data-v="${esc(dep)}">Adicionar ${esc(dep)}</button></div>` : ''}
    ${xs.length ? `<div class="eco-chips" style="align-items:center;margin-top:8px"><span class="eb-hint" title="Exógena: não reage a choques em Y. Predeterminada: reage só a choques passados. Endógena: reage também ao choque de hoje.">Papel de cada X (clique para mudar):</span>${xs.map((t) => `<button type="button" class="eb-role ${g.role[t] || 'exog'}" data-eb="role" data-v="${esc(t)}"><span class="mono">${esc(t)}</span> <span>${ROLES[g.role[t] || 'exog']}</span></button>`).join('')}</div>` : ''}</div></div>`;
}


export function renderSlots() {
  const el = $('#eco-slots'); if (!el) return;
  const row = (key, title, items, tip, extra = '') => `<div class="eco-slot${B.active === key ? ' on' : ''}" data-slot="${key}"><div class="eco-slot-h">${title}</div><div class="eco-chips" style="align-items:center">${extra}${items.map((x) => chip(key, x)).join('')}${items.length && B.active !== key ? '' : B.active === key ? `<span class="eb-hint">${items.length ? '+ clique em uma variável' : 'Clique em uma variável ao lado'}</span>` : `<span class="eb-hint">${tip}</span>`}</div></div>`;
  el.innerHTML = familyRow() + row('dep', 'Y · dependente', B.dep ? [B.dep] : [], 'nenhuma')
    + row('terms', 'X · explicativas', B.terms, 'nenhuma')
    + row('fe', 'Efeitos fixos', B.fe, 'nenhum')
    + (B.family === 'gmm' ? '<div class="eco-slot eb-fam"><div class="eco-slot-h">Erros-padrão</div><div class="eco-chips" style="align-items:center"><span class="eb-hint">Robustos por unidade, já incluídos no GMM.</span></div></div>' : '')
    + `<div class="eco-slot${B.active === 'cluster' ? ' on' : ''}" data-slot="cluster"${B.family === 'gmm' ? ' style="display:none"' : ''}><div class="eco-slot-h">Erros-padrão</div><div class="eco-chips" style="align-items:center"><select id="eco-se" aria-label="Erros-padrão"><option value="iid">Clássicos</option><option value="hc1">Robustos (HC1)</option><option value="cluster">Por cluster</option>${B.family === 'ols' ? '<option value="nw">Correlação no tempo (Newey-West)</option><option value="dk">Choques comuns no painel (Driscoll-Kraay)</option>' : ''}</select>${hac() ? hacRow() : ''}${B.byCluster ? B.cluster.map((x) => chip('cluster', x)).join('') + (B.cluster.length < 2 && B.active === 'cluster' ? '<span class="eb-hint">Clique na variável do cluster (até 2)</span>' : '') : ''}</div></div>`;
  $('#eco-se').value = B.byCluster ? 'cluster' : B.se;
}

function renderOptions() {
  const el = $('#eb-opts'); if (!el) return;
  const { cols, types } = S(), nums = cols.filter((c) => types[c] === 'num');
  el.innerHTML = `<div class="eco-grid2" style="margin-top:12px">
      <label class="f" style="grid-column:1/-1"><span>Usar só as linhas em que</span><input type="text" id="eb-filter" class="mono" value="${esc(B.filter)}" placeholder='ano >= 2015 &amp; setor == "agro"' spellcheck="false" autocomplete="off"><span id="eb-filter-msg" class="eco-msg" style="margin:0"></span></label>
      <label class="f"><span>Peso</span><select id="eb-weight">${options(nums.includes(B.weight) || !B.weight ? nums : [B.weight, ...nums], B.weight, 'sem peso')}</select></label>
      <label class="f"><span>Unidade do painel</span><select id="eb-id">${options(cols, B.id, 'série única')}</select></label>
      <label class="f"><span>Tempo</span><select id="eb-time">${options(cols, B.time, '— escolher —')}</select></label>
      <label class="f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="eco-noint"${B.noint ? ' checked' : ''}> <span>Sem intercepto</span></label></div>
    <div class="eco-note">Unidade e tempo servem para defasagens e diferenças. Elas usam a base inteira, mesmo com filtro.</div>`;
  summary();
}
function summary() {
  const el = $('#eb-more-sum'); if (!el) return;
  el.textContent = [B.filter, B.weight && `peso ${B.weight}`, B.noint && 'sem intercepto'].filter(Boolean).join(' · ');
}

export function renderBuilder() {
  if (!$('#eb')) return;
  const has = S().cols.length > 0;
  $('#eb-empty').style.display = has ? 'none' : ''; $('#eb-body').style.display = has ? '' : 'none';
  closeMenu(); renderVars(); renderSlots(); renderOptions();
  syncing = true; $('#eco-formula').value = formulaFromBuilder(); syncing = false;
}

/* ───────── menu do termo ───────── */
const FORMS = [['nivel', 'Original'], ['log', 'log'], ['sqrt', '√'], ['asinh', 'asinh'], ['std', 'Padronizar'], ['poly', 'Polinômio'], ['bin', 'Faixas'], ['cat', 'Categorias']];
const TIMES = [['', 'Atual'], ['L', 'Defasagem'], ['D', 'Diferença'], ['F', 'Avanço'], ['S', 'Dif. sazonal']];

function menuHTML(slot, v) {
  const { cols, types } = S();
  const end = (more = '') => `<h5>Editar</h5><div class="eco-row"><input type="text" class="mono" data-m="edit" value="${esc(v)}" spellcheck="false" aria-label="Editar termo"><button type="button" class="btn-ghost" data-eb="m-edit">OK</button></div>${more}<div class="end"><button type="button" class="eb-link" data-eb="m-rm" style="color:var(--acc)">Remover</button><button type="button" class="eb-link" data-eb="m-close">Fechar</button></div>`;
  if (slot === 'fe' || slot === 'cluster') return `<h5>Combinar com</h5><div class="eco-row"><select data-m="comb">${options(cols.filter((c) => !v.split(':').includes(c)), '', '— escolher —')}</select></div><div class="eco-note">uf:ano cria um grupo para cada par de estado e ano.</div>${end()}`;
  const iv = readIV(v);
  if (iv) {
    return `<h5>Instrumentos de ${esc(iv.endo.join(' + '))}</h5><div class="eb-opts">${iv.inst.map((z) => `<button type="button" class="on" data-eb="m-ivrm" data-v="${esc(z)}" title="Remover">${esc(z)} ×</button>`).join('')}</div>
      <div class="eco-row"><select data-m="ivadd">${options(cols.filter((c) => !iv.inst.includes(c) && !iv.endo.includes(c)), '', '+ instrumento')}</select></div>
      <div class="eb-opts" style="margin-top:8px"><button type="button" data-eb="m-ivoff">Voltar a exógena</button></div>${end()}`;
  }
  const p = readTerm(v), num = p && types[p.v] === 'num';
  let h = '';
  if (p && (num || p.form === 'cat')) {
    const isNum = types[p.v] === 'num', forms = slot === 'dep' ? FORMS.slice(0, 5) : isNum ? FORMS : [];
    if (forms.length) h += `<h5>Forma</h5><div class="eb-opts">${forms.map(([k, l]) => `<button type="button" data-eb="m-form" data-v="${k}" class="${p.form === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    if (p.form === 'poly' || p.form === 'bin') h += `<div class="eco-row"><label class="f" style="flex-direction:row;align-items:center;gap:8px"><span>${p.form === 'poly' ? 'Grau' : 'Número de faixas'}</span><input type="number" data-m="k" min="2" max="${p.form === 'poly' ? 6 : 20}" value="${p.k}"></label></div>`;
    if (isNum && p.form !== 'cat') {
      h += `<h5>Tempo</h5><div class="eb-opts">${TIMES.map(([k, l]) => `<button type="button" data-eb="m-op" data-v="${k}" class="${p.op === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      if (p.op) h += `<div class="eco-row"><label class="f" style="flex-direction:row;align-items:center;gap:8px"><span>${p.op === 'D' ? 'Ordem' : 'Períodos'}</span><input type="number" data-m="m" min="1" max="60" value="${p.m}"></label></div>`;
      if (p.op && !B.time) h += '<div class="eco-warn">Escolha a coluna de tempo em "Amostra, pesos e tempo".</div>';
    }
  }
  if (slot === 'terms') {
    h += `<h5>Interagir com</h5><div class="eco-row"><select data-m="inter">${options(cols.filter((c) => !identsOf(v).includes(c)), '', '— escolher —')}</select></div>`;
    if (num && p.form !== 'cat') h += `<h5>Variável instrumental</h5><div class="eco-row"><select data-m="iv">${options(cols.filter((c) => c !== p.v), '', 'Tornar endógena, com o instrumento…')}</select></div>`;
  }
  return h + end();
}

function openMenu(btn) {
  const { slot, v } = btn.dataset;
  closeMenu();
  const box = $('#eb'), el = document.createElement('div');
  el.className = 'eb-menu'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', v); el.innerHTML = menuHTML(slot, v);
  box.appendChild(el);
  menu = { el, slot, v };
  place(btn);
}
function place(btn) {
  const b = $('#eb').getBoundingClientRect(), r = btn.getBoundingClientRect();
  menu.el.style.top = `${r.bottom - b.top + 6}px`;
  menu.el.style.left = `${Math.max(8, Math.min(r.left - b.left, b.width - menu.el.offsetWidth - 8))}px`;
}
export function closeMenu() { if (menu) { menu.el.remove(); menu = null; } }
// Troca o termo e mantém o menu aberto, já com o novo valor
function setTerm(value) {
  const { slot, v } = menu;
  if (value === v) return;
  replaceIn(slot, v, value);
  const btn = [...document.querySelectorAll('#eco-slots [data-eb=menu]')].find((x) => x.dataset.slot === slot && x.dataset.v === value.trim());
  if (!btn) { closeMenu(); return; }
  menu.v = value.trim(); menu.el.innerHTML = menuHTML(slot, menu.v); place(btn);
}
function patchTerm(d) { const p = readTerm(menu.v); if (p) setTerm(writeTerm({ ...p, ...d })); }

/* ───────── variáveis criadas ───────── */
function newBox(open) {
  const el = $('#eb-newbox'); if (!el) return;
  if (!open) { el.innerHTML = ''; return; }
  const [n, e] = EXAMPLES[0];
  el.innerHTML = `<div class="eb-new"><input type="text" id="eb-name" placeholder="nome, ex.: ${n}" aria-label="Nome da variável" autocomplete="off"><input type="text" id="eb-expr" class="mono" placeholder="${esc(e)}" aria-label="Conta" spellcheck="false" autocomplete="off">
    <div id="eb-new-msg" class="eco-msg"></div><div class="eco-row"><button type="button" class="btn-primary" data-eb="gen-add">Criar</button><button type="button" class="eb-link" data-eb="new-close">Cancelar</button></div>
    <details><summary>Exemplos</summary><div class="eco-note mono" style="line-height:1.8">${EXAMPLES.map(([a, b]) => `${esc(a)} = ${esc(b)}`).join('<br>')}</div></details></div>`;
  $('#eb-name').focus();
}

async function compute(gen) {
  const s = S(), base = s.cols.filter((c) => !gen.some((g) => g.name === c));
  const need = [...new Set([...gen.flatMap((g) => identsOf(g.expr)), B.id, B.time])].filter((c) => base.includes(c));
  return C.api('/transform', { dados: { columns: C.columnsPayload(need.length ? need : base.slice(0, 1)) }, params: { gen, panel: { id: B.id, time: B.time } } });
}
function store(r) {
  const s = S();
  r.gen.forEach((g) => { if (!s.cols.includes(g.name)) s.cols.push(g.name); s.data[g.name] = g.values; s.types[g.name] = g.num ? 'num' : 'cat'; });
}

export async function createVar(name, expr) {
  const s = S(), msg = $('#eb-new-msg'), say = (t) => { if (msg) { msg.textContent = t; msg.className = 'eco-msg err'; } };
  name = name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_'); expr = expr.trim();
  if (!IDENT.test(name)) { say('Dê um nome com letras, números e "_".'); return false; }
  if (s.cols.includes(name)) { say(`Já existe uma coluna "${name}".`); return false; }
  if (!expr) { say('Escreva a conta.'); return false; }
  try {
    const gen = [...(s.gen || []), { name, expr }], r = await compute(gen), g = r.gen[r.gen.length - 1];
    if (g.missing === r.n) { say('A conta não gerou nenhum valor.'); return false; }
    store(r); s.gen = gen;
    newBox(false); C.onVars();
    C.toast(`${name} criada.${g.invalid ? ` ${g.invalid} linha(s) sem valor: conta impossível (log de zero, divisão por zero).` : g.missing ? ` ${g.missing} linha(s) sem valor.` : ''}`);
    return true;
  } catch (e) { say(e.message); return false; }
}

// Dados de origem mudaram: refaz as variáveis criadas
let regen = Promise.resolve(), timer = null;
export function dataEdited() { if (!(S().gen || []).length) return; clearTimeout(timer); timer = setTimeout(refreshVars, 400); }
export function refreshVars() {
  clearTimeout(timer); timer = null;
  const s = S(); if (!(s.gen || []).length) return regen;
  regen = compute(s.gen).then((r) => { store(r); C.onVars(); }).catch((e) => !e.stale && C.toast(`Variável criada desatualizada. ${e.message}`, 'err'));
  return regen;
}
export const varsReady = () => (timer ? refreshVars() : regen);

function removeVar(name) {
  const s = S(), dep = (s.gen || []).filter((g) => g.name !== name && identsOf(g.expr).includes(name));
  if (dep.length) { C.toast(`${name} é usada em ${dep.map((g) => g.name).join(', ')}. Apague primeiro.`, 'err'); return; }
  s.gen = s.gen.filter((g) => g.name !== name); s.cols = s.cols.filter((c) => c !== name); delete s.data[name]; delete s.types[name];
  C.onVars();
}

async function checkFilter() {
  const msg = $('#eb-filter-msg'); if (!msg) return;
  const say = (t, c = '') => { msg.textContent = t; msg.className = `eco-msg ${c}`; };
  if (!B.filter.trim()) { say(''); return; }
  const cols = specCols(''), f = B.filter;
  try {
    const r = await C.api('/transform', { dados: { columns: C.columnsPayload(cols.length ? cols : S().cols.slice(0, 1)) }, params: { filter: f, panel: { id: B.id, time: B.time } } });
    if (f === B.filter) say(`${r.kept.toLocaleString(lang())} de ${r.n.toLocaleString(lang())} linhas`, 'ok');
  } catch (e) { if (f === B.filter) say(e.message, 'err'); }
}

/* ───────── eventos ───────── */
export function setupBuilder(host, ctx) {
  C = ctx;
  $('#eco-formula').addEventListener('input', onFormulaInput);
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-eb]'), act = b && b.dataset.eb;
    if (menu && !menu.el.contains(e.target) && act !== 'menu') closeMenu();
    if (act === 'menu') { const same = menu && menu.slot === b.dataset.slot && menu.v === b.dataset.v; closeMenu(); if (!same) openMenu(b); return; }
    if (act === 'ylag') { if (!B.terms.includes(b.dataset.v)) B.terms.unshift(b.dataset.v); changed(); return; }
    if (act === 'role') { const o = Object.keys(ROLES), t = b.dataset.v; B.gmm.role[t] = o[(o.indexOf(B.gmm.role[t] || 'exog') + 1) % 3]; renderSlots(); return; }
    if (act === 'fam') { B.family = b.dataset.v; renderSlots(); return; }
    if (act === 'rm') { closeMenu(); replaceIn(b.dataset.slot, b.dataset.v, ''); return; }
    if (act === 'new') { newBox(!$('#eb-name')); return; }
    if (act === 'new-close') { newBox(false); return; }
    if (act === 'gen-add') { createVar($('#eb-name').value, $('#eb-expr').value); return; }
    if (act === 'gen-rm') { removeVar(b.dataset.v); return; }
    if (act === 'm-close') { closeMenu(); return; }
    if (act === 'm-rm') { const { slot, v } = menu; closeMenu(); replaceIn(slot, v, ''); return; }
    if (act === 'm-edit') { applyEdit(); return; }
    if (act === 'm-form') { const f = b.dataset.v; patchTerm({ form: f, k: f === 'poly' ? 2 : f === 'bin' ? 4 : 0, ...(f === 'cat' ? { op: '' } : {}) }); return; }
    if (act === 'm-op') { const op = b.dataset.v; patchTerm({ op, m: op === 'S' ? 12 : 1 }); if (op && !B.time) $('#eb-more').open = true; return; }
    if (act === 'm-ivrm') { const iv = readIV(menu.v), z = iv.inst.filter((x) => x !== b.dataset.v); if (z.length) setTerm(`(${iv.endo.join(' + ')} ~ ${z.join(' + ')})`); else C.toast('Deixe ao menos um instrumento.', 'err'); return; }
    if (act === 'm-ivoff') { const iv = readIV(menu.v); setTerm(iv.endo[0]); iv.endo.slice(1).forEach((x) => addToSlot('terms', x)); return; }
    const v = e.target.closest('.eb-var'); if (v) { addToSlot(B.active === 'cluster' && !B.byCluster ? 'terms' : B.active, v.dataset.col); return; }
    const s = e.target.closest('.eco-slot[data-slot]'); if (s && B.active !== s.dataset.slot && !e.target.closest('select')) { B.active = s.dataset.slot; renderSlots(); }
  });
  host.addEventListener('change', (e) => {
    const t = e.target, m = t.dataset ? t.dataset.m : null;
    if (t.id === 'eb-family') { B.family = t.value; if (B.family !== 'ols' && (B.se === 'nw' || B.se === 'dk')) B.se = 'iid'; renderSlots(); }
    else if (t.dataset && t.dataset.bk) { B[t.dataset.bk] = t.value; closeMenu(); renderOptions(); checkFilter(); refreshVars(); renderSlots(); }
    else if (t.dataset && t.dataset.gk) { const k = t.dataset.gk, v = t.value.trim(); if (k === 'collapse') B.gmm.collapse = t.checked; else if (k === 'system') B.gmm.system = v === 'true'; else if (k === 'steps') B.gmm.steps = Number(v); else if (v && !/^\d+$/.test(v)) { t.value = B.gmm[k]; C.toast('Digite um número inteiro ou deixe vazio.', 'err'); } else B.gmm[k] = v; }
    else if (t.id === 'eb-lag') { const v = t.value.trim(); if (v && !/^\d+$/.test(v)) { t.value = B.lag; C.toast('Digite um número inteiro ou deixe vazio.', 'err'); } else B.lag = v; }
    else if (t.id === 'eb-exposure') B.exposure = t.value;
    else if (t.id === 'eb-lower' || t.id === 'eb-upper') { const v = t.value.trim(); if (v && !Number.isFinite(numOrNull(v))) { t.value = B[t.id.slice(3)]; C.toast('Digite um número.', 'err'); } else B[t.id.slice(3)] = v; }
    else if (t.id === 'eb-tau') { const v = numOrNull(t.value); if (v >= 0.01 && v <= 0.99) B.tau = v; else { C.toast('O quantil vai de 0,01 a 0,99.', 'err'); renderSlots(); } }
    else if (t.id === 'eco-se') {
      B.byCluster = t.value === 'cluster';
      if (B.byCluster) B.active = 'cluster'; else { B.se = t.value; B.cluster = []; if (B.active === 'cluster') B.active = 'terms'; }
      changed();
    } else if (t.id === 'eco-noint') { B.noint = t.checked; summary(); changed(); }
    else if (t.id === 'eb-filter') { B.filter = t.value.trim(); summary(); checkFilter(); }
    else if (t.id === 'eb-weight') { B.weight = t.value; summary(); }
    else if (t.id === 'eb-id' || t.id === 'eb-time') { B[t.id.slice(3)] = t.value; closeMenu(); checkFilter(); refreshVars(); renderSlots(); }
    else if (menu && m === 'k') patchTerm({ k: Math.max(+t.min, Math.min(+t.max, Math.round(+t.value) || 2)) });
    else if (menu && m === 'm') patchTerm({ m: Math.max(1, Math.min(60, Math.round(+t.value) || 1)) });
    else if (menu && m === 'inter' && t.value) setTerm(`${menu.v}*${S().types[t.value] === 'cat' ? 'i.' : ''}${t.value}`);
    else if (menu && m === 'comb' && t.value) setTerm(`${menu.v}:${t.value}`);
    else if (menu && m === 'iv' && t.value) setTerm(`(${menu.v} ~ ${t.value})`);
    else if (menu && m === 'ivadd' && t.value) { const iv = readIV(menu.v); setTerm(`(${iv.endo.join(' + ')} ~ ${[...iv.inst, t.value].join(' + ')})`); }
  });
  host.addEventListener('input', (e) => { if (e.target.id === 'eb-q') { query = e.target.value; renderVars(); } else if (e.target.id === 'eb-filter') B.filter = e.target.value.trim(); });
  host.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.classList.contains('eb-var') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.click(); }
    if (e.key !== 'Enter') return;
    if (t.dataset && t.dataset.m === 'edit') { e.preventDefault(); applyEdit(); }
    if (t.id === 'eb-name') { e.preventDefault(); $('#eb-expr').focus(); }
    if (t.id === 'eb-expr') { e.preventDefault(); createVar($('#eb-name').value, t.value); }
    if (['eb-filter', 'eb-lag', 'eb-tau', 'eb-lower', 'eb-upper'].includes(t.id)) { e.preventDefault(); t.blur(); }
  });
  document.addEventListener('click', (e) => { if (menu && !host.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu) closeMenu(); });
  host.addEventListener('dragstart', (e) => { const c = e.target.closest && e.target.closest('.eb-var'); if (!c) return; e.dataTransfer.setData('text/plain', c.dataset.col); e.dataTransfer.effectAllowed = 'copy'; });
  host.addEventListener('dragover', (e) => { const s = e.target.closest('.eco-slot[data-slot]'); if (s) { e.preventDefault(); s.classList.add('over'); } });
  host.addEventListener('dragleave', (e) => { const s = e.target.closest('.eco-slot[data-slot]'); if (s) s.classList.remove('over'); });
  host.addEventListener('drop', (e) => {
    const s = e.target.closest('.eco-slot[data-slot]'); if (!s) return;
    e.preventDefault(); s.classList.remove('over');
    if (s.dataset.slot === 'cluster') B.byCluster = true;
    addToSlot(s.dataset.slot, e.dataTransfer.getData('text/plain'));
  });
}
function applyEdit() { const v = $('[data-m=edit]', menu.el).value.trim(); if (v) setTerm(v); }
