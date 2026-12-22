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
  L.push('* Script gerado pelo Slope — reprodução das estimações', '* Requer: ssc install reghdfe ftools ivreg2 ivreghdfe estout', '', `import delimited "${dataFile}", clear delimiter(",") varnames(1) case(preserve)`, '');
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
    if (ctx.uses() || /(^|[^\w.])[LFDS]\d*\./.test(ctx.if_)) {
      const id = md.panel && md.panel.id ? ctx.group(md.panel.id) : '', cmd = id ? `xtset ${id} slope_t` : 'tsset slope_t';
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
    if (isIV) {
      const core = `${dep} ${exog.join(' ')} (${endo.join(' ')} = ${inst.join(' ')})${sample}`;
      cmd = hasFE ? `ivreghdfe ${core}, absorb(${fe.join(' ')}) small${se ? ' ' + se : ''}` : `ivreg2 ${core}, small${se ? ' ' + se : ''}${nocons}`;
    } else if (hasFE) cmd = `reghdfe ${dep} ${exog.join(' ')}${sample}, absorb(${fe.join(' ')}) keepsingletons${vce}`;
    else if (cl.length === 2) cmd = `reghdfe ${dep} ${exog.join(' ')}${sample}, noabsorb${vce}`;
    else cmd = `regress ${dep} ${exog.join(' ')}${sample}${vce || nocons ? ',' : ''}${vce}${nocons}`;
    L.push(cmd, `estimates store m${k + 1}`, ''); stored.push(`m${k + 1}`);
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
    const vc = spec.cluster.length ? `~${spec.cluster.map(combo).join(' + ')}` : (md.se_type === 'hc1' ? '"hetero"' : '"iid"');
    body.push(`# (${k + 1}) ${md.name && md.name !== `(${k + 1})` ? md.name + ' — ' : ''}${md.formula}`, ...ctx.pre.values());
    body.push(`m${k + 1} <- feols(${f}, data = ${ctx.F ? `df[which(with(df, ${ctx.F})), ]` : 'df'}, vcov = ${vc}${w ? `, weights = ~${w}` : ''})`, '');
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
