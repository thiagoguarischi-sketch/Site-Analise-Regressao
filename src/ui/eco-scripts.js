// Gera scripts reprodutíveis (Stata e R) a partir das fórmulas dos modelos do Slope.
// Funções puras: sem DOM. Convenções de EP do Slope = reghdfe / fixest (ssc "nested").
// Termos simples ficam na própria fórmula; contas, defasagens, faixas e médias viram variáveis antes da estimação.
// As defasagens usam slope_t, o índice inteiro do tempo que vai no dados.csv.

import { AGG, identsOf, parse, splitTop } from '../core/expr.js';

export function parseSpec(formula) {
  const parts = splitTop(formula, '|').map((s) => s.trim());
  const tilde = splitTop(parts[0], '~');
  if (tilde.length !== 2) throw new Error('fórmula inválida');
  const dep = tilde[0].trim();
  let noint = false; const exog = []; const iv = { endo: [], inst: [] };
  for (const tok of splitTop(tilde[1], '+')) {
    let t = tok.trim(); if (!t) continue;
    const m = t.match(/^(.*?)\s*-\s*1$/);
    if (m) { noint = true; t = m[1].trim(); if (!t) continue; }
    if (t === '0') { noint = true; continue; }
    if (t === '1') continue;
    if (t.startsWith('(') && t.endsWith(')') && splitTop(t.slice(1, -1), '~').length === 2) {
      const [l, r] = splitTop(t.slice(1, -1), '~');
      iv.endo.push(...splitTop(l, '+').map((x) => x.trim()).filter(Boolean));
      iv.inst.push(...splitTop(r, '+').map((x) => x.trim()).filter(Boolean));
    } else exog.push(t);
  }
  const list = (s) => (!s || s === '0') ? [] : splitTop(s, '+').map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\s*[:^]\s*/g, ':'));
  return { dep, exog, iv, noint, fe: list(parts[1]), cluster: list(parts[2]) };
}


const IDENT = /^[A-Za-z_]\w*$/;
const safe = (s) => (s.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'v_') || 'v').slice(0, 28);
const num = (v) => String(v);
const str = (v) => `"${String(v).replace(/"/g, '')}"`;

/* Um termo → lista de peças { s, cat }: contínua ou categórica, já com o nome usado no script.
   put(nome, linhas) registra uma variável auxiliar uma única vez. */
function atoms(a, ctx) {
  a = a.trim();
  let m;
  if ((m = a.match(/^i\.([A-Za-z_]\w*)$/)) || (m = a.match(/^(?:factor|C)\(\s*([A-Za-z_]\w*)\s*\)$/))) return [ctx.cat(m[1])];
  if (IDENT.test(a)) return [ctx.types[a] === 'cat' ? ctx.cat(a) : { s: a }];
  if ((m = a.match(/^([LF])\(\s*(\d+)\s*\/\s*(\d+)\s*\)\.(.+)$/))) {
    const out = [];
    for (let k = +m[2]; k <= +m[3]; k++) out.push(...atoms(k ? `${m[1]}${k === 1 ? '' : k}.${m[4]}` : m[4], ctx));
    return out;
  }
  if ((m = a.match(/^(poly|bin|cut)\((.*)\)$/))) {
    const args = splitTop(m[2], ',').map((x) => x.trim()), base = ctx.value(args[0]);
    if (m[1] === 'poly') return Array.from({ length: +args[1] }, (_, i) => (i ? ctx.power(base, i + 1) : { s: base }));
    return [ctx.bands(base, (ctx.cuts || {})[a.replace(/\s/g, '')] || args.slice(1).map(Number))];
  }
  return [ctx.term(a)];
}

/* ───────────── Stata ───────────── */
function stataCtx(md, types) {
  const pre = new Map(), if_ = md.filter ? stataFilter(md.filter) : '';
  const put = (nm, lines) => { if (!pre.has(nm)) pre.set(nm, lines); return nm; };
  const gen = (nm, ex, vars = []) => put(nm, [`gen double ${nm} = ${ex}${vars.length ? ` if !missing(${vars.join(', ')})` : ''}`]);
  const hold = (n) => (n.t === 'id' ? n.v : value(n)); // L. e egen pedem uma variável, não uma conta
  const value = (n) => { const e = ex(n); return IDENT.test(e) ? e : gen(safe(show(n)), e, logic(n) ? [...ids(n)] : []); };
  const by = (g) => (g.length ? `, by(${g.map((x) => x.v).join(' ')})` : '');
  const egen = (fn, x, g, opt = '') => put(safe(`${fn}_${x}_${g.map((k) => k.v).join('_')}${opt.replace(/\D/g, '')}`), [`egen double ${safe(`${fn}_${x}_${g.map((k) => k.v).join('_')}${opt.replace(/\D/g, '')}`)} = ${fn}(${x})${if_ ? ` if ${if_}` : ''}${opt ? `, ${opt}` : by(g)}`]);
  const ex = (n) => {
    if (n.t === 'num') return num(n.v);
    if (n.t === 'str') return str(n.v);
    if (n.t === 'id') return n.v;
    if (n.t === 'ts') return `${n.o}${n.k === 1 ? '' : n.k}.${hold(n.a)}`;
    if (n.t === 'un') return `${n.o}(${ex(n.a)})`;
    if (n.t === 'in') return `inlist(${ex(n.a)}, ${n.list.map(ex).join(', ')})`;
    if (n.t === 'bin') return `(${ex(n.a)} ${n.o} ${ex(n.b)})`;
    const [x, ...g] = n.args;
    if (n.f === 'if') return `cond(${n.args.map(ex).join(', ')})`;
    if (AGG.has(n.f)) return egen({ sum: 'total' }[n.f] || n.f, hold(x), n.f === 'count' && !g.length ? [x] : g);
    if (n.f === 'center') return `(${ex(x)} - ${egen('mean', hold(x), g)})`;
    if (n.f === 'std') return `((${ex(x)} - ${egen('mean', hold(x), g)}) / ${egen('sd', hold(x), g)})`;
    if (n.f === 'winsor') { const v = hold(x), p = g[0].v; return `cond(missing(${v}), ., max(${egen('pctile', v, [], `p(${p})`)}, min(${egen('pctile', v, [], `p(${100 - p})`)}, ${v})))`; }
    if (n.f === 'sq') return `(${ex(x)}^2)`;
    return `${n.f === 'log' ? 'ln' : n.f}(${ex(x)})`;
  };
  const code = (v) => (types[v] === 'cat' ? put(`${v}_c`, [`egen ${v}_c = group(${v})`]) : v); // i.x e absorb() não aceitam texto
  const ctx = {
    types, cuts: md.cuts, pre, if_, uses: () => /(^|[^\w.])[LFDS]\d*\.[A-Za-z_]/.test([...pre.values()].flat().join('\n')),
    cat: (v) => ({ s: code(v), cat: true }),
    value: (t) => value(parse(t)),
    power: (b, p) => ({ s: gen(`${b}_p${p}`.slice(0, 32), `${b}^${p}`) }),
    bands: (b, cuts) => ({ s: put(safe(`bin_${b}`), [`gen byte ${safe(`bin_${b}`)} = ${cuts.map((c) => `(${b} > ${c})`).join(' + ')} if !missing(${b})`]), cat: true }),
    term: (t) => { const n = parse(t); return n.t === 'fn' && ['log', 'ln', 'sqrt', 'exp'].includes(n.f) && n.args[0].t === 'id' ? { s: gen(`${n.f === 'log' ? 'ln' : n.f}_${n.args[0].v}`, ex(n)) } : { s: value(n) }; },
    binary: (v) => { const nm = safe(`${v}_bin`); return (ctx.late ||= new Map()).set(nm, [`egen ${nm} = group(${v})`, `replace ${nm} = ${nm} - 1`]) && nm; },
    group: (v) => (v.includes(':') ? put(safe(v), [`egen ${safe(v)} = group(${v.split(':').join(' ')})`]) : code(v)),
  };
  return ctx;
}
const logic = (n) => !!n && typeof n === 'object' && ((n.t === 'bin' && ['==', '!=', '>', '>=', '<', '<=', '&', '|'].includes(n.o)) || n.t === 'in' || n.f === 'if' || ['a', 'b'].some((k) => logic(n[k])) || (n.args || []).some(logic));
// Colunas citadas na conta
const ids = (n, out = new Set()) => { if (n && typeof n === 'object') { if (n.t === 'id') out.add(n.v); [n.a, n.b, ...(n.args || [])].forEach((k) => ids(k, out)); } return out; };
// Texto da conta, só para dar nome à variável auxiliar
function show(n) {
  if (n.t === 'num' || n.t === 'id') return String(n.v);
  if (n.t === 'str') return `"${n.v}"`;
  if (n.t === 'ts') return `${n.o}${n.k === 1 ? '' : n.k}_${show(n.a)}`;
  if (n.t === 'un') return `neg ${show(n.a)}`;
  if (n.t === 'in') return `${show(n.a)} in`;
  if (n.t === 'bin') return `${show(n.a)} ${{ '/': 'div', '*': 'x', '-': 'minus', '+': 'plus', '>': 'gt', '>=': 'ge', '<': 'lt', '<=': 'le', '==': 'eq' }[n.o] || ' '} ${show(n.b)}`;
  return `${n.f}_${n.args.map(show).join('_')}`;
}
// No Stata, faltante é maior que qualquer número: o filtro precisa excluí-lo
function stataFilter(f) {
  const w = (n) => {
    if (n.t === 'num') return num(n.v); if (n.t === 'str') return str(n.v); if (n.t === 'id') return n.v;
    if (n.t === 'un') return `${n.o}(${w(n.a)})`; if (n.t === 'in') return `inlist(${w(n.a)}, ${n.list.map(w).join(', ')})`;
    if (n.t === 'ts') return `${n.o}${n.k === 1 ? '' : n.k}.${w(n.a)}`;
    if (n.t === 'bin') return `(${w(n.a)} ${n.o} ${w(n.b)})`;
    return `${{ log: 'ln', if: 'cond' }[n.f] || n.f}(${n.args.map(w).join(', ')})`;
  };
  return `${w(parse(f))} & !missing(${[...new Set(identsOf(f))].join(', ')})`;
}

function stataTerm(term, ctx) {
  const part = (t, prefix) => splitTop(t, ':').map((x) => { const l = atoms(x, ctx).map((p) => (p.cat ? `i.${p.s}` : prefix ? `c.${p.s}` : p.s)); return l.length > 1 && prefix ? `(${l.join(' ')})` : l.join(' '); }).join('#');
  const stars = splitTop(term, '*').map((x) => x.trim());
  if (stars.length > 1) return stars.map((x) => part(x, true)).join('##');
  return part(term, splitTop(term, ':').length > 1);
}

export function stataCode(models, types, dataFile = 'dados.csv') {
  const L = [], stored = []; types = types || {};
  L.push('* Script gerado pelo Slope — reprodução das estimações', '* Requer: ssc install reghdfe ftools ivreg2 ivreghdfe ppmlhdfe estout', '', `import delimited "${dataFile}", clear delimiter(",") varnames(1) case(preserve)`, '');
  let set = '';
  const made = new Map(); // auxiliar já criada em um modelo anterior não é refeita (apagar a do xtset o desfaria)
  const emit = (nm, lines) => { const t = lines.join('\n'); if (made.get(nm) !== t) { made.set(nm, t); L.push(`capture drop ${nm}`, ...lines); } };
  models.forEach((md, k) => {
    let spec, ctx, exog, endo, inst, dep, fe, cl;
    try {
      spec = parseSpec(md.formula); ctx = stataCtx(md, types);
      exog = spec.exog.map((t) => stataTerm(t, ctx)); endo = spec.iv.endo.map((t) => stataTerm(t, ctx)); inst = spec.iv.inst.map((t) => stataTerm(t, ctx)); dep = stataTerm(spec.dep, ctx);
      fe = spec.fe.map(ctx.group); cl = spec.cluster.map(ctx.group);
    } catch (_) { L.push(`* (${k + 1}) ${md.name || ''}: modelo sem fórmula reproduzível (${md.formula}).`, ''); return; }
    const w = md.weight ? ctx.value(md.weight) : '';
    L.push(`* (${k + 1}) ${md.name && md.name !== `(${k + 1})` ? md.name + ' — ' : ''}${md.formula}`);
    if (md.family === 'gmm' || (md.se_type === 'nw' || md.se_type === 'dk' || ctx.uses() || /(^|[^\w.])[LFDS]\d*\./.test(ctx.if_))) {
      const pid = (md.panel && md.panel.id) || md.se_unit || md.unit, id = pid ? ctx.group(pid) : '', cmd = id ? `xtset ${id} slope_t` : 'tsset slope_t';
      if (cmd !== set) { if (id && ctx.pre.has(id)) emit(id, ctx.pre.get(id)); L.push(cmd); set = cmd; }
    }
    for (const [nm, lines] of ctx.pre) emit(nm, lines);
    if (/winsor/.test(md.formula)) L.push('* percentis do Stata usam outra regra de interpolação: winsor() pode diferir um pouco');
    const isIV = endo.length > 0, hasFE = fe.length > 0;
    const se = cl.length ? `cluster(${cl.join(' ')})` : (md.se_type === 'hc1' ? 'robust' : '');
    const vce = se ? ` vce(${cl.length ? 'cluster ' + cl.join(' ') : 'robust'})` : '';
    const nocons = spec.noint && !hasFE ? ' noconstant' : '';
    const sample = `${ctx.if_ ? ` if ${ctx.if_}` : ''}${w ? ` [aweight=${w}]` : ''}`;
    let cmd;
    const fam = md.family, bw = (md.se_lag || 0) + 1, hac = md.se_type === 'nw' ? ` bw(${bw}) kernel(bartlett) robust` : md.se_type === 'dk' ? ` dkraay(${bw})` : '';
    if (fam === 'gmm') {
      const u = ctx.group(md.unit), lags = `lag(${md.lag_min} ${md.lag_max ?? '.'})`, col = md.collapse ? ' collapse' : '', strip = (t) => t.replace(/\s/g, ''), endo = new Set((md.gmm_endo || []).map(strip)), pred = new Set((md.gmm_pred || []).map(strip)), role = spec.exog.map((t) => (endo.has(strip(t)) ? 'endo' : pred.has(strip(t)) ? 'pred' : /^L(\d*|\(\d+\/\d+\))\./.test(strip(t)) && strip(t).replace(/^L(\d*|\(\d+\/\d+\))\./, '') === strip(spec.dep) ? 'ylag' : 'exog'));
      if (ctx.pre.has(u)) emit(u, ctx.pre.get(u)); const cmd0 = `xtset ${u} slope_t`; if (cmd0 !== set) { L.push(cmd0); set = cmd0; } for (const [nm, lines] of ctx.pre) if (nm !== u) emit(nm, lines);
      const of = (r) => exog.filter((_, i) => role[i] === r).join(' '), pl = `lag(${Math.max(1, md.lag_min - 1)} ${md.lag_max ? md.lag_max - 1 : '.'})`;
      L.push('* Requer: ssc install xtabond2');
      cmd = `xi: xtabond2 ${dep} ${exog.join(' ')}${ctx.if_ ? ` if ${ctx.if_}` : ''}, gmm(${dep}${of('endo') ? ` ${of('endo')}` : ''}, ${lags}${col})${of('pred') ? ` gmm(${of('pred')}, ${pl}${col})` : ''}${of('exog') ? ` iv(${of('exog')})` : ''}${md.steps === 2 ? ' twostep' : ''} robust${md.system ? '' : ' noleveleq'}`;
    } else if (fam === 're') {
      const u = ctx.group(md.unit), X = exog.join(' '); if (ctx.pre.has(u)) emit(u, ctx.pre.get(u));
      const cmd0 = `xtset ${u}${/[LFDS]\d*\./.test(md.formula) ? ' slope_t' : ''}`; if (cmd0 !== set && !(set === `${cmd0} slope_t`)) { L.push(cmd0); set = cmd0; }
      if (md.se_type === 'hc1') L.push('* no Stata, vce(robust) aqui é cluster pela unidade: o erro-padrão difere do robusto do Slope');
      if (cl.length === 2) L.push('* cluster duplo não existe neste comando do Stata: usado só o primeiro');
      L.push(`xtreg ${dep} ${X}${ctx.if_ ? ` if ${ctx.if_}` : ''}, fe`, `estimates store fe${k + 1}`, `xtreg ${dep} ${X}${ctx.if_ ? ` if ${ctx.if_}` : ''}, re`, `estimates store re${k + 1}`, `hausman fe${k + 1} re${k + 1}`, `estimates restore re${k + 1}`, 'xttest0');
      cmd = `xtreg ${dep} ${X}${ctx.if_ ? ` if ${ctx.if_}` : ''}, re${cl.length ? ` vce(cluster ${cl[0]})` : md.se_type === 'hc1' ? ' vce(robust)' : ''}`;
    } else if (fam) {
      const X = exog.join(' '), dum = fe.map((v) => ` i.${v}`).join(''), wt = w ? ` [pweight=${w}]` : '', smp = `${ctx.if_ ? ` if ${ctx.if_}` : ''}${wt}`, ex = md.exposure ? ` exposure(${md.exposure})` : '', two = cl.length === 2;
      const y = (fam === 'logit' || fam === 'probit') && types[spec.dep] === 'cat' ? ctx.binary(spec.dep) : dep.replace(/^i\./, '');
      if (two && fam !== 'poisson') L.push('* cluster duplo não existe neste comando do Stata: usado só o primeiro');
      const v1 = two && fam !== 'poisson' ? ` vce(cluster ${cl[0]})` : vce;
      if (ctx.late) { for (const [nm, lines] of ctx.late) emit(nm, lines); }
      if (fam === 'poisson' && (hasFE || two)) cmd = `ppmlhdfe ${y} ${X}${smp}, ${hasFE ? `absorb(${fe.join(' ')}) keepsingletons` : 'noabsorb'}${vce}${ex}`;
      else if (fam === 'qreg') { if (cl.length) L.push('* qreg não aceita cluster: use o pacote qreg2'); cmd = `qreg ${y} ${X}${smp.replace('pweight', 'pweight')}, quantile(${md.tau})${md.se_type === 'iid' ? '' : ' vce(robust, kernel(gaussian))'}`; }
      else cmd = `${fam === 'nbreg' ? 'nbreg' : fam} ${y} ${X}${dum}${smp},${fam === 'tobit' ? `${md.lower === null ? '' : ` ll(${md.lower})`}${md.upper === null ? '' : ` ul(${md.upper})`}` : ''}${v1}${ex}${nocons}`.replace(/,$/, '');
    } else if (isIV) {
      const core = `${dep} ${exog.join(' ')} (${endo.join(' ')} = ${inst.join(' ')})${sample}`;
      cmd = hasFE ? `ivreghdfe ${core}, absorb(${fe.join(' ')}) small${se ? ' ' + se : ''}${hac}` : `ivreg2 ${core}, small${se ? ' ' + se : ''}${hac}${nocons}`;
    } else if (md.se_type === 'nw') cmd = hasFE ? `ivreghdfe ${dep} ${exog.join(' ')}${sample}, absorb(${fe.join(' ')}) small${hac}` : `newey ${dep} ${exog.join(' ')}${sample}, lag(${bw - 1}) force${nocons}`;
    else if (md.se_type === 'dk') cmd = `reghdfe ${dep} ${exog.join(' ')}${sample}, ${hasFE ? `absorb(${fe.join(' ')}) keepsingletons` : 'noabsorb'} vce(dkraay ${bw})`;
    else if (hasFE) cmd = `reghdfe ${dep} ${exog.join(' ')}${sample}, absorb(${fe.join(' ')}) keepsingletons${vce}`;
    else if (cl.length === 2) cmd = `reghdfe ${dep} ${exog.join(' ')}${sample}, noabsorb${vce}`;
    else cmd = `regress ${dep} ${exog.join(' ')}${sample}${vce || nocons ? ',' : ''}${vce}${nocons}`;
    L.push(cmd, `estimates store m${k + 1}`);
    if (md.family && !['qreg', 're', 'gmm'].includes(md.family)) L.push('* efeitos marginais médios (variáveis 0/1 entram como contínuas; escreva i.x para a mudança de 0 para 1)', `margins, dydx(*)${md.family === 'tobit' ? ` predict(ystar(${md.lower === null ? '.' : md.lower},${md.upper === null ? '.' : md.upper}))` : ''}`);
    L.push(''); stored.push(`m${k + 1}`);
  });
  if (stored.length > 1) L.push(`esttab ${stored.join(' ')}, se star(* 0.10 ** 0.05 *** 0.01) b(4) se(4) r2 ar2 obslast`);
  return L.join('\r\n') + '\r\n';
}

/* ───────────── R (fixest) ───────────── */
function rCtx(md, types) {
  const pre = new Map(), id = md.panel && md.panel.id ? md.panel.id : '1', F = md.filter ? rExpr(parse(md.filter), id, '') : '';
  const put = (nm, e) => { if (!pre.has(nm)) pre.set(nm, `df$${nm} <- with(df, ${e})`); return nm; };
  const val = (t) => (IDENT.test(t) ? t : put(safe(show(parse(t))), rExpr(parse(t), id, F)));
  return {
    types, cuts: md.cuts, pre, F, id,
    cat: (v) => ({ s: `factor(${v})` }),
    value: val,
    power: (b, p) => ({ s: `I(${b}^${p})` }),
    bands: (b, cuts) => ({ s: put(safe(`bin_${b}`), `cut(${b}, c(-Inf, ${cuts.join(', ')}, Inf))`) }),
    term: (t) => {
      const n = parse(t);
      if (n.t === 'fn' && ['log', 'ln', 'sqrt', 'exp'].includes(n.f) && n.args[0].t === 'id') return { s: `${n.f === 'ln' ? 'log' : n.f}(${n.args[0].v})` };
      if (n.t === 'bin' && n.o === '^' && n.a.t === 'id' && n.b.t === 'num') return { s: `I(${n.a.v}^${n.b.v})` };
      return { s: val(t) };
    },
  };
}
function rExpr(n, id, F) {
  const w = (x) => rExpr(x, id, F), kept = (e) => (F ? `ifelse((${F}) %in% TRUE, ${e}, NA)` : e);
  if (n.t === 'num') return num(n.v);
  if (n.t === 'str') return str(n.v);
  if (n.t === 'id') return n.v;
  if (n.t === 'un') return `(${n.o}${w(n.a)})`;
  if (n.t === 'in') return `ifelse(is.na(${w(n.a)}), NA, ${w(n.a)} %in% c(${n.list.map(w).join(', ')}))`;
  if (n.t === 'bin') return `(${w(n.a)} ${n.o} ${w(n.b)})`;
  if (n.t === 'ts') {
    const lag = (e, k) => `slope_lag(${e}, ${k}, ${id}, slope_t)`;
    if (n.o === 'L' || n.o === 'F') return lag(w(n.a), n.o === 'L' ? n.k : -n.k);
    if (n.o === 'S') return `(${w(n.a)} - ${lag(w(n.a), n.k)})`;
    let e = w(n.a); for (let k = 0; k < n.k; k++) e = `(${e} - ${lag(e, 1)})`;
    return e;
  }
  const [x, ...g] = n.args;
  const agg = (fn, e, gs) => (gs.length ? `ave(${kept(e)}, ${gs.map((q) => q.v).join(', ')}, FUN = function(z) ${fn}(z, na.rm = TRUE))` : `${fn}(${kept(e)}, na.rm = TRUE)`);
  if (n.f === 'if') return `ifelse(${n.args.map(w).join(', ')})`;
  if (n.f === 'count') return `ave(${kept(g.length ? `as.numeric(!is.na(${w(x)}))` : 'rep(1, length(slope_t))')}, ${(g.length ? g : [x]).map((q) => q.v).join(', ')}, FUN = function(z) sum(z, na.rm = TRUE))`.replace('length(slope_t)', `length(${x.v || g[0].v})`);
  if (AGG.has(n.f)) return agg(n.f, w(x), g);
  if (n.f === 'center') return `(${w(x)} - ${agg('mean', w(x), g)})`;
  if (n.f === 'std') return `((${w(x)} - ${agg('mean', w(x), g)}) / ${agg('sd', w(x), g)})`;
  if (n.f === 'winsor') { const q = (p) => `quantile(${kept(w(x))}, ${p}, na.rm = TRUE)`; return `pmin(pmax(${w(x)}, ${q(g[0].v / 100)}), ${q(1 - g[0].v / 100)})`; }
  if (n.f === 'sq') return `(${w(x)})^2`;
  return `${n.f === 'ln' ? 'log' : n.f}(${w(x)})`;
}
function rTerm(term, ctx) {
  const part = (t) => splitTop(t, ':').map((x) => { const l = atoms(x, ctx).map((p) => p.s); return l.length > 1 ? `(${l.join(' + ')})` : l[0]; }).join(':');
  const s = splitTop(term, '*').map((x) => part(x)).join(' * ');
  return s.startsWith('(') && !/[*:]/.test(s) ? s.slice(1, -1) : s;
}
export function rCode(models, types, dataFile = 'dados.csv') {
  types = types || {};
  const L = ['# Script gerado pelo Slope — reprodução das estimações', '# install.packages(c("fixest", "modelsummary"))', 'library(fixest)', '', `df <- read.csv("${dataFile}", stringsAsFactors = FALSE)`], body = [], names = [];
  models.forEach((md, k) => {
    let spec, ctx, exog, dep, iv = '';
    try {
      spec = parseSpec(md.formula); ctx = rCtx(md, types);
      exog = spec.exog.map((t) => rTerm(t, ctx)); dep = rTerm(spec.dep, ctx);
      if (spec.iv.endo.length) iv = `${spec.iv.endo.map((t) => rTerm(t, ctx)).join(' + ')} ~ ${spec.iv.inst.map((t) => rTerm(t, ctx)).join(' + ')}`;
    } catch (_) { body.push(`# (${k + 1}) ${md.name || ''}: modelo sem fórmula reproduzível (${md.formula}).`, ''); return; }
    const w = md.weight ? ctx.value(md.weight) : '', combo = (v) => v.replace(/:/g, '^');
    let f = `${dep} ~ ${(exog.length ? exog.join(' + ') : '1') + (spec.noint && !spec.fe.length ? ' - 1' : '')}`;
    if (spec.fe.length || iv) f += ` | ${spec.fe.length ? spec.fe.map(combo).join(' + ') : '0'}`;
    if (iv) f += ` | ${iv}`;
    const vc = spec.cluster.length ? `~${spec.cluster.map(combo).join(' + ')}` : (md.se_type === 'nw' ? `NW(${md.se_lag}) ~ ${(md.panel && md.panel.id) || md.se_unit || 'slope_u'} + slope_t` : md.se_type === 'dk' ? `DK(${md.se_lag}) ~ slope_t` : md.se_type === 'hc1' ? '"hetero"' : '"iid"');
    const pid = (md.panel && md.panel.id) || md.se_unit || '';
    body.push(`# (${k + 1}) ${md.name && md.name !== `(${k + 1})` ? md.name + ' — ' : ''}${md.formula}`, ...ctx.pre.values());
    if (md.family === 'gmm') {
      const D = ctx.F ? `df[which(with(df, ${ctx.F})), ]` : 'df', strip = (t) => t.replace(/\s/g, ''), endo = new Set((md.gmm_endo || []).map(strip)), pred = new Set((md.gmm_pred || []).map(strip)), isL = (t) => strip(t).match(/^L(\d*|\((\d+)\/(\d+)\))\.(.+)$/), yl = spec.exog.map(isL).filter((m) => m && m[4] === strip(spec.dep)), nl = Math.max(...yl.map((m) => Number(m[3] || m[1] || 1))), keep = spec.exog.map((t, i) => [t, exog[i]]).filter(([t]) => !(isL(t) && isL(t)[4] === strip(spec.dep))), hi = md.lag_max ?? 99;
      body.push('library(plm)', ...(md.system ? ['# o pgmm em sistema usa outra matriz inicial: um passo difere, dois passos ficam perto'] : []), `p${k + 1} <- pdata.frame(${D}, index = c("${md.unit}", "slope_t"))`,
        `m${k + 1} <- pgmm(${dep} ~ lag(${dep}, 1:${nl})${keep.map(([, r]) => ` + ${r}`).join('')} | lag(${dep}, ${md.lag_min}:${hi})${keep.filter(([t]) => endo.has(strip(t))).map(([, r]) => ` + lag(${r}, ${md.lag_min}:${hi})`).join('')}${keep.filter(([t]) => pred.has(strip(t))).map(([, r]) => ` + lag(${r}, ${Math.max(1, md.lag_min - 1)}:${hi === 99 ? 99 : hi - 1})`).join('')}${keep.some(([t]) => !endo.has(strip(t)) && !pred.has(strip(t))) ? ` | ${keep.filter(([t]) => !endo.has(strip(t)) && !pred.has(strip(t))).map(([, r]) => r).join(' + ')}` : ''},`,
        `  data = p${k + 1}, effect = "individual", model = "${md.steps === 2 ? 'twosteps' : 'onestep'}", transformation = "${md.system ? 'ld' : 'd'}", collapse = ${md.collapse ? 'TRUE' : 'FALSE'})`, `summary(m${k + 1}, robust = TRUE)`, '');
      return;
    }
    if (md.family === 're') {
      const D = ctx.F ? `df[which(with(df, ${ctx.F})), ]` : 'df';
      body.push('library(plm)  # em painel desbalanceado, o plm calcula σu por outra regra', `p${k + 1} <- pdata.frame(${D}, index = "${md.unit}")`, `m${k + 1} <- plm(${f.split(' | ')[0]}, data = p${k + 1}, model = "random")`, spec.cluster.length ? `summary(m${k + 1}, vcov = vcovHC(m${k + 1}, type = "sss", cluster = "group"))  # cluster pela unidade` : md.se_type === 'hc1' ? `summary(m${k + 1}, vcov = vcovHC(m${k + 1}, method = "white1", type = "HC1"))` : `summary(m${k + 1})`, `phtest(plm(${f.split(' | ')[0]}, data = p${k + 1}, model = "within"), m${k + 1})`, '');
      return;
    }
    if (md.se_type === 'nw' && !pid) body.push('df$slope_u <- 1');
    if (md.se_type === 'nw') body.push('# o ajuste para amostra pequena difere na ordem de 1/n');
    if (md.family) {
      const base = f.split(' | ')[0], D = ctx.F ? `df[which(with(df, ${ctx.F})), ]` : 'df', wt = w ? `, weights = ~${w}` : '', off = md.exposure ? `, offset = ~log(${md.exposure})` : '';
      const y2 = types[spec.dep] === 'cat' ? base.replace(dep, `(as.integer(factor(${spec.dep})) - 1)`) : base, tail = f.slice(base.length), vv = spec.cluster.length ? vc : md.se_type === 'iid' ? '"iid"' : '"hetero"';
      const fx = (fn, y, extra = '') => `m${k + 1} <- ${fn}(${y}${tail}, data = ${D}${extra}${wt}${off}, vcov = ${vv}, ssc = ssc(adj = FALSE))`;
      if (md.family === 'logit') body.push(fx('feglm', y2, ', family = binomial("logit")'));
      else if (md.family === 'probit') body.push('# o fixest usa a Hessiana esperada: o erro-padrão do probit difere um pouco do Slope e do Stata', fx('feglm', y2, ', family = binomial("probit")'));
      else if (md.family === 'poisson') body.push(fx('fepois', base));
      else if (md.family === 'nbreg') body.push(w ? '# fenegbin não aceita pesos' : fx('fenegbin', base));
      else if (md.family === 'tobit') body.push('library(survival)', `d_t <- ${D}; y_t <- with(d_t, ${dep})`, `lo_t <- ${md.lower === null ? 'y_t' : `ifelse(y_t <= ${md.lower}, NA, y_t)`}; hi_t <- ${md.upper === null ? 'y_t' : `ifelse(y_t >= ${md.upper}, NA, y_t)`}`, `${md.lower === null ? '' : `hi_t[y_t <= ${md.lower}] <- ${md.lower}; `}${md.upper === null ? '' : `lo_t[y_t >= ${md.upper}] <- ${md.upper}`}`, `m${k + 1} <- survreg(Surv(lo_t, hi_t, type = "interval2") ~ ${base.split(' ~ ')[1]}, data = d_t, dist = "gaussian"${w ? `, weights = ${w}` : ''}${spec.cluster.length ? `, cluster = ${spec.cluster[0]}` : md.se_type === 'iid' ? '' : ', robust = TRUE'})`, `summary(m${k + 1})`);
      else body.push('library(quantreg)', `m${k + 1} <- rq(${base}, tau = ${md.tau}, data = ${D}${w ? `, weights = ${w}` : ''})`, `summary(m${k + 1}, se = "${md.se_type === 'iid' ? 'iid' : 'ker'}")${spec.cluster.length ? '  # sem cluster: veja summary(..., se = "boot", cluster = ...)' : ''}`);
      if (['logit', 'probit', 'poisson', 'nbreg'].includes(md.family) && !(md.family === 'nbreg' && w)) body.push(`# efeitos marginais médios: marginaleffects::avg_slopes(m${k + 1})`);
      body.push(''); if (!['tobit', 'qreg'].includes(md.family) && !(md.family === 'nbreg' && w)) names.push(`m${k + 1}`);
      return;
    }
    body.push(`m${k + 1} <- feols(${f}, data = ${ctx.F ? `df[which(with(df, ${ctx.F})), ]` : 'df'}, vcov = ${vc}${md.se_type === 'nw' ? ', ssc = ssc(adj = TRUE, cluster.adj = FALSE, fixef.K = "full")' : ''}${w ? `, weights = ~${w}` : ''})`, '');
    names.push(`m${k + 1}`);
  });
  if (body.join('').includes('slope_lag(')) L.push('', '# defasagem pelo tempo, não pela linha: período ausente vira NA', 'slope_lag <- function(x, k, id, t) x[match(paste(id, t - k), paste(id, t))]');
  L.push('', ...body);
  if (names.length) L.push(`etable(${names.join(', ')}, digits = 4)`, `# modelsummary::modelsummary(list(${names.join(', ')}), stars = TRUE)`);
  return L.join('\n') + '\n';
}

export function dataCSV(cols, data, n) {
  const q = (v) => {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number') return String(v);
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [cols.join(',')];
  for (let i = 0; i < n; i++) rows.push(cols.map((c) => q(data[c][i])).join(','));
  return rows.join('\n') + '\n';
}
