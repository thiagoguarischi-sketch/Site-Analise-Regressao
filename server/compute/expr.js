'use strict';
/**
 * Expressões do construtor: variáveis criadas, filtro de amostra e termos da fórmula.
 * Interpretadas por um analisador próprio (nunca eval). O mesmo analisador, sem a parte de cálculo,
 * está em src/core/expr.js, para a tela e os scripts Stata/R.
 *
 *   aritmética  + - * / ^        comparação  == != > >= < <=  in (…)      lógica  & | !
 *   funções     log ln log10 exp sqrt sq abs asinh round floor · std center winsor(x, 1) · if(cond, a, b)
 *   por grupo   mean sd median min max sum count   (ex.: mean(x, uf))
 *   no tempo    L.x L2.x F.x D.x D2.x S4.x   (defasagem, avanço, diferença, diferença sazonal)
 */
class ExprError extends Error {}

const MATH = {
  log: Math.log, ln: Math.log, log10: Math.log10, exp: Math.exp, sqrt: Math.sqrt, sq: x => x * x,
  abs: Math.abs, asinh: Math.asinh, round: Math.round, floor: Math.floor,
};
const DOMAIN = { log: x => x > 0, ln: x => x > 0, log10: x => x > 0, sqrt: x => x >= 0 };
const AGG = new Set(['mean', 'sd', 'median', 'min', 'max', 'sum', 'count']);
const SCALE = new Set(['std', 'center', 'winsor']);
const isFn = f => Object.prototype.hasOwnProperty.call(MATH, f) || AGG.has(f) || SCALE.has(f) || f === 'if';

/* ───────── análise ───────── */
const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|"([^"]*)"|'([^']*)'|([LFDS])(\d*)\.(?=[\p{L}_(])|([\p{L}_][\p{L}\p{N}_]*)|(==|!=|>=|<=|&&|\|\||[-+*/^()<>=&|!,]))/uy;

function tokenize(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (src.slice(at).trim()) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (!m) throw new ExprError(`Não entendi "${src.slice(at).trim().slice(0, 12)}" em "${src}".`);
    at = TOKEN.lastIndex;
    if (m[1] !== undefined) out.push({ t: 'num', v: Number(m[1]) });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: 'str', v: m[2] ?? m[3] });
    else if (m[4]) out.push({ t: 'ts', o: m[4], k: m[5] === '' ? 1 : Number(m[5]) });
    else if (m[6]) out.push({ t: 'id', v: m[6] });
    else out.push({ t: 'op', v: { '&&': '&', '||': '|', '=': '==' }[m[7]] || m[7] });
  }
  return out;
}

function parse(src) {
  if (typeof src !== 'string' || !src.trim()) throw new ExprError('Expressão vazia.');
  if (src.length > 500) throw new ExprError('Expressão longa demais (máximo de 500 caracteres).');
  const tk = tokenize(src);
  let i = 0;
  const is = v => tk[i] && tk[i].t === 'op' && tk[i].v === v;
  const eat = v => { if (!is(v)) throw new ExprError(`Falta "${v}" em "${src}".`); i++; };
  const left = (next, ops) => () => {
    let a = next();
    while (tk[i] && tk[i].t === 'op' && ops.includes(tk[i].v)) { const o = tk[i++].v; a = { t: 'bin', o, a, b: next() }; }
    return a;
  };
  const primary = () => {
    const k = tk[i++];
    if (!k) throw new ExprError(`A expressão "${src}" está incompleta.`);
    if (k.t === 'num' || k.t === 'str') return k;
    if (k.t === 'ts') return { t: 'ts', o: k.o, k: k.k, a: primary() };
    if (k.t === 'id') {
      if (!is('(')) return k;
      if (k.v === 'I') { i++; const a = or(); eat(')'); return a; } // I( ) do R: só agrupa
      if (!isFn(k.v)) throw new ExprError(`Função "${k.v}" não existe.`);
      i++;
      const args = [or()];
      while (is(',')) { i++; args.push(or()); }
      eat(')');
      return { t: 'fn', f: k.v, args };
    }
    if (k.v === '(') { const a = or(); eat(')'); return a; }
    throw new ExprError(`"${k.v}" fora de lugar em "${src}".`);
  };
  const pow = () => { const a = primary(); if (!is('^')) return a; i++; return { t: 'bin', o: '^', a, b: unary() }; };
  const unary = () => { if (is('-') || is('+')) { const o = tk[i++].v; const a = unary(); return o === '-' ? { t: 'un', o: '-', a } : a; } return pow(); };
  const mul = left(unary, ['*', '/']);
  const add = left(mul, ['+', '-']);
  const cmp = () => {
    const a = add();
    if (tk[i] && tk[i].t === 'id' && tk[i].v === 'in') {
      i++; eat('(');
      const list = [];
      do { if (is(',')) i++; const neg = is('-') && ++i; const k = tk[i++]; if (!k || (k.t !== 'num' && k.t !== 'str')) throw new ExprError('A lista do "in" aceita só números e textos entre aspas.'); list.push(neg ? { t: 'num', v: -k.v } : k); } while (is(','));
      eat(')');
      return { t: 'in', a, list };
    }
    if (tk[i] && tk[i].t === 'op' && ['==', '!=', '>', '>=', '<', '<='].includes(tk[i].v)) { const o = tk[i++].v; return { t: 'bin', o, a, b: add() }; }
    return a;
  };
  const not = () => { if (is('!')) { i++; return { t: 'un', o: '!', a: not() }; } return cmp(); };
  const and = left(not, ['&']);
  const or = left(and, ['|']);
  const tree = or();
  if (i < tk.length) throw new ExprError(`Sobrou "${tk[i].v ?? tk[i].o}" em "${src}".`);
  return tree;
}

/* ───────── tempo ───────── */
// Data em texto → [ano, mês, dia] (0 quando não informado) ou null
function readDate(s) {
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[T ].*)?$/))) return [+m[1], +m[2], +(m[3] || 0)];
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) return [+m[3], +m[2], +m[1]];
  if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return [+m[2], +m[1], 0];
  if ((m = s.match(/^(\d{4})\s*[-.]?\s*[TQ]\s*([1-4])$/i))) return [+m[1], 3 * +m[2] - 2, 0];
  if ((m = s.match(/^([1-4])\s*[ºo°]?\s*[TQ]\w*[\s./-]*(\d{4})$/i))) return [+m[2], 3 * +m[1] - 2, 0];
  return null;
}
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

// Índice inteiro do tempo: 1 passo = menor intervalo regular (ano, trimestre, mês…). Datas diárias usam a ordem
// das datas da base, para que o pregão anterior a segunda-feira seja a sexta-feira.
function timeIndex(col, name) {
  const n = col.v.length, raw = new Array(n).fill(null);
  let kind = 'numero';
  const vals = [];
  for (let i = 0; i < n; i++) { const v = col.v[i]; if (v !== null && !Number.isNaN(v)) vals.push(v); }
  if (!vals.length) throw new ExprError(`A coluna de tempo "${name}" está vazia.`);
  const between = (a, b) => vals.every(v => Number.isInteger(v) && v >= a && v <= b);
  let dates = null;
  if (!col.num) {
    dates = col.v.map(v => (v === null ? null : readDate(v)));
    const bad = col.v.find((v, i) => v !== null && (!dates[i] || dates[i][1] < 1 || dates[i][1] > 12 || dates[i][2] > 31));
    if (bad !== undefined) throw new ExprError(`A coluna de tempo "${name}" precisa ter números ou datas (encontrado "${bad}").`);
  } else if (between(190001, 210012) && vals.every(v => v % 100 >= 1 && v % 100 <= 12)) dates = Array.from(col.v, v => (Number.isNaN(v) ? null : [Math.floor(v / 100), v % 100, 0])); // 202403
  else if (between(19000101, 21001231)) dates = Array.from(col.v, v => (Number.isNaN(v) ? null : [Math.floor(v / 1e4), Math.floor(v / 100) % 100, v % 100])); // 20240315
  else if (between(20000, 80000)) dates = Array.from(col.v, v => { if (Number.isNaN(v)) return null; const d = new Date(Math.round((v - 25569) * 864e5)); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; }); // número de série do Excel
  if (dates) {
    const ok = dates.filter(Boolean), perMonth = new Map();
    for (const [y, m, d] of ok) { const k = y * 12 + m; if (!perMonth.has(k)) perMonth.set(k, new Set()); perMonth.get(k).add(d); }
    const monthly = [...perMonth.values()].every(s => s.size === 1) && (new Set(ok.map(d => d[2])).size === 1 || ok.every(d => d[2] >= 26 || d[2] === 0));
    kind = monthly ? 'mes' : 'ordem';
    dates.forEach((d, i) => { if (d) raw[i] = monthly ? d[0] * 12 + d[1] : Date.UTC(d[0], d[1] - 1, d[2]); });
  } else for (let i = 0; i < n; i++) if (!Number.isNaN(col.v[i])) raw[i] = col.v[i];
  const uniq = [...new Set(raw.filter(v => v !== null))].sort((a, b) => a - b);
  let step = 1;
  if (kind !== 'ordem' && uniq.every(Number.isInteger)) step = uniq.slice(1).reduce((g, v, i) => gcd(g, v - uniq[i]), 0) || 1;
  else kind = 'ordem';
  const rank = kind === 'ordem' ? new Map(uniq.map((v, i) => [v, i])) : null;
  const idx = new Float64Array(n);
  for (let i = 0; i < n; i++) idx[i] = raw[i] === null ? NaN : rank ? rank.get(raw[i]) : (raw[i] - uniq[0]) / step;
  return { idx, kind, step, periods: uniq.length };
}

function buildPanel(ds, id, time, keyAt) {
  const tc = Object.prototype.hasOwnProperty.call(ds.cols, time) ? ds.cols[time] : null;
  if (!tc) throw new ExprError(`Variável "${time}" não encontrada nos dados.`);
  const T = timeIndex(tc, time), codes = new Map(), row = new Map(), unit = new Float64Array(ds.n);
  const uc = id ? ds.cols[id] : null;
  if (id && !uc) throw new ExprError(`Variável "${id}" não encontrada nos dados.`);
  for (let i = 0; i < ds.n; i++) {
    const k = uc ? keyAt(uc, i) : 'única';
    if (k === null || Number.isNaN(T.idx[i])) { unit[i] = NaN; continue; }
    if (!codes.has(k)) codes.set(k, codes.size);
    unit[i] = codes.get(k);
    const key = unit[i] * 1e7 + T.idx[i];
    if (row.has(key)) {
      const t = tc.v[i];
      throw new ExprError(id ? `Há mais de uma linha para ${id} = ${k} em ${time} = ${t}. Defasagens exigem uma linha por unidade e período.`
        : `Há mais de uma linha em ${time} = ${t}. Se os dados são um painel, informe a coluna da unidade.`);
    }
    row.set(key, i);
  }
  return { ...T, units: codes.size, id: id || null, time, at: (i, k) => { const r = row.get(unit[i] * 1e7 + T.idx[i] - k); return r === undefined || T.idx[i] - k < 0 ? -1 : r; } };
}

/* ───────── cálculo ───────── */
const quantile = (s, p) => { const h = (s.length - 1) * p, a = Math.floor(h); return s[a] + (h - a) * ((s[a + 1] ?? s[a]) - s[a]); }; // tipo 7 (R, numpy)

function evaluate(node, ds, { strict = false, keyAt } = {}) {
  const n = ds.n, src = { invalid: 0 };
  const kept = i => !ds.keep || ds.keep[i] === 1;
  const num = (x, what) => { if (!x.num) throw new ExprError(`${what} exige valores numéricos.`); return x.v; };
  const map = (f, ...vs) => { const v = new Float64Array(n); for (let i = 0; i < n; i++) v[i] = f(i, ...vs); return { num: true, v }; };
  const groups = args => {
    if (!args.length) return () => 0;
    const cols = args.map(a => { if (a.t !== 'id') throw new ExprError('O grupo deve ser o nome de uma coluna, como em mean(x, uf).'); return column(a.v); });
    return i => { let k = ''; for (const c of cols) { const p = keyAt(c, i); if (p === null) return null; k += p + '\u0001'; } return k; };
  };
  const column = name => {
    if (!Object.prototype.hasOwnProperty.call(ds.cols, name)) throw new ExprError(`Variável "${name}" não encontrada nos dados.`);
    return ds.cols[name];
  };
  const byGroup = (x, g, stat) => {
    const m = new Map(), key = new Array(n);
    for (let i = 0; i < n; i++) {
      key[i] = g(i);
      if (key[i] === null || !kept(i) || Number.isNaN(x[i])) continue;
      if (!m.has(key[i])) m.set(key[i], []);
      m.get(key[i]).push(x[i]);
    }
    const out = new Map([...m].map(([k, a]) => [k, stat(a)]));
    return i => (key[i] === null ? undefined : out.get(key[i]));
  };
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const sd = a => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)) : NaN; };
  const sorted = a => Float64Array.from(a).sort();
  const STAT = {
    mean, sd, median: a => quantile(sorted(a), 0.5), sum: a => a.reduce((s, v) => s + v, 0), count: a => a.length,
    min: a => a.reduce((s, v) => Math.min(s, v), Infinity), max: a => a.reduce((s, v) => Math.max(s, v), -Infinity),
  };
  const lagged = (v, k) => map(i => { if (!Number.isFinite(ds.panel().idx[i])) return NaN; const r = ds.panel().at(i, k); return r < 0 ? NaN : v[r]; }).v;

  const go = (e) => {
    if (e.t === 'num') return { num: true, v: new Float64Array(n).fill(e.v) };
    if (e.t === 'str') return { num: false, lit: true, v: new Array(n).fill(e.v) };
    if (e.t === 'id') return column(e.v);
    if (e.t === 'un') { const a = num(go(e.a), `"${e.o}"`); return e.o === '-' ? map(i => -a[i]) : map(i => (Number.isNaN(a[i]) ? NaN : a[i] ? 0 : 1)); }
    if (e.t === 'in') {
      const a = go(e.a), want = a.num ? 'num' : 'str';
      if (e.list.some(k => k.t !== want)) throw new ExprError(a.num ? 'A lista do "in" deve ter números, porque a variável é numérica.' : 'A lista do "in" deve ter textos entre aspas, porque a variável é de texto.');
      const set = new Set(e.list.map(k => k.v));
      return map(i => { const x = a.v[i]; return x === null || Number.isNaN(x) ? NaN : set.has(x) ? 1 : 0; });
    }
    if (e.t === 'ts') {
      let v = num(go(e.a), `${e.o}.`);
      if (e.o === 'L') v = lagged(v, e.k);
      else if (e.o === 'F') v = lagged(v, -e.k);
      else if (e.o === 'S') { const b = lagged(v, e.k), a = v; v = map(i => a[i] - b[i]).v; } else for (let k = 0; k < e.k; k++) { const b = lagged(v, 1), a = v; v = map(i => a[i] - b[i]).v; }
      return { num: true, v };
    }
    if (e.t === 'bin') {
      const A = go(e.a), B = go(e.b), o = e.o;
      if (['==', '!='].includes(o) && !A.num && !B.num) return map(i => (A.v[i] === null || B.v[i] === null ? NaN : (A.v[i] === B.v[i]) === (o === '==') ? 1 : 0));
      if (A.num !== B.num && ['==', '!='].includes(o)) throw new ExprError('Comparação entre texto e número. Use aspas para textos: setor == "agro".');
      const a = num(A, `"${o}"`), b = num(B, `"${o}"`);
      const miss = i => Number.isNaN(a[i]) || Number.isNaN(b[i]);
      switch (o) {
        case '+': return map(i => a[i] + b[i]);
        case '-': return map(i => a[i] - b[i]);
        case '*': return map(i => a[i] * b[i]);
        case '/': return map(i => (b[i] === 0 ? (src.invalid += !Number.isNaN(a[i]), NaN) : a[i] / b[i]));
        case '^': return map(i => { const r = miss(i) ? NaN : a[i] ** b[i]; if (!Number.isFinite(r) && !miss(i)) { src.invalid++; return NaN; } return r; });
        case '==': return map(i => (miss(i) ? NaN : +(a[i] === b[i])));
        case '!=': return map(i => (miss(i) ? NaN : +(a[i] !== b[i])));
        case '>': return map(i => (miss(i) ? NaN : +(a[i] > b[i])));
        case '>=': return map(i => (miss(i) ? NaN : +(a[i] >= b[i])));
        case '<': return map(i => (miss(i) ? NaN : +(a[i] < b[i])));
        case '<=': return map(i => (miss(i) ? NaN : +(a[i] <= b[i])));
        case '&': return map(i => (a[i] === 0 || b[i] === 0 ? 0 : miss(i) ? NaN : 1));
        default: return map(i => ((a[i] && !Number.isNaN(a[i])) || (b[i] && !Number.isNaN(b[i])) ? 1 : miss(i) ? NaN : 0));
      }
    }
    const { f, args } = e, need = (lo, hi = lo) => { if (args.length < lo || args.length > hi) throw new ExprError(`${f}() recebeu ${args.length} argumento(s).`); };
    if (f === 'if') {
      need(3);
      const c = num(go(args[0]), 'if()'), a = go(args[1]), b = go(args[2]);
      if (a.num !== b.num) throw new ExprError('if(condição, a, b): "a" e "b" devem ser do mesmo tipo.');
      if (a.num) return map(i => (Number.isNaN(c[i]) ? NaN : c[i] ? a.v[i] : b.v[i]));
      return { num: false, v: Array.from(c, (x, i) => (Number.isNaN(x) ? null : x ? a.v[i] : b.v[i])) };
    }
    if (AGG.has(f)) {
      if (f === 'count' && args[0].t === 'id' && args.length === 1) { const g = groups(args), s = byGroup(new Float64Array(n), g, STAT.count); return map(i => s(i) ?? NaN); } // count(uf): linhas do grupo
      const x = num(go(args[0]), `${f}()`), s = byGroup(x, groups(args.slice(1)), STAT[f]);
      return map(i => s(i) ?? NaN);
    }
    if (f === 'winsor') {
      need(2);
      if (args[1].t !== 'num' || !(args[1].v > 0 && args[1].v < 50)) throw new ExprError('winsor(x, p): p é o percentual cortado em cada ponta, entre 0 e 50.');
      const x = num(go(args[0]), 'winsor()'), s = sorted(Array.from(x).filter((v, i) => kept(i) && !Number.isNaN(v)));
      if (!s.length) return map(() => NaN);
      const lo = quantile(s, args[1].v / 100), hi = quantile(s, 1 - args[1].v / 100);
      return map(i => (Number.isNaN(x[i]) ? NaN : Math.min(hi, Math.max(lo, x[i]))));
    }
    if (f === 'std' || f === 'center') {
      const x = num(go(args[0]), `${f}()`), g = groups(args.slice(1)), m = byGroup(x, g, mean);
      if (f === 'center') return map(i => x[i] - (m(i) ?? NaN));
      const s = byGroup(x, g, sd);
      return map(i => { const d = s(i); return d > 0 ? (x[i] - m(i)) / d : NaN; });
    }
    need(1);
    const x = num(go(args[0]), `${f}()`), ok = DOMAIN[f];
    return map(i => {
      if (Number.isNaN(x[i])) return NaN;
      if (ok && !ok(x[i])) {
        if (strict && kept(i)) throw new ExprError(f === 'sqrt' ? `sqrt() exige valores ≥ 0 (encontrado ${x[i]}).` : `${f}() exige valores > 0 (encontrado ${x[i]}).`);
        src.invalid++;
        return NaN;
      }
      const r = MATH[f](x[i]);
      if (!Number.isFinite(r)) { src.invalid++; return NaN; }
      return r;
    });
  };
  const out = go(node);
  return { num: out.num, v: out.v, invalid: src.invalid };
}

module.exports = { ExprError, parse, evaluate, buildPanel, timeIndex, quantile };
