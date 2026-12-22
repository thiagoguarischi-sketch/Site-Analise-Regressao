// Expressões do Construtor, lado da tela: análise (igual à de server/compute/expr.js) e leitura de nomes.
// O cálculo é sempre feito no servidor.

class ExprError extends Error {}
const MATH = { log: 1, ln: 1, log10: 1, exp: 1, sqrt: 1, sq: 1, abs: 1, asinh: 1, round: 1, floor: 1 };
export const AGG = new Set(['mean', 'sd', 'median', 'min', 'max', 'sum', 'count']);
const SCALE = new Set(['std', 'center', 'winsor']);
export const isFn = f => Object.prototype.hasOwnProperty.call(MATH, f) || AGG.has(f) || SCALE.has(f) || f === 'if';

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

export function parse(src) {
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

/* ───────── nomes e termos ───────── */
// Partes de um texto separadas por ch, fora de parênteses e de aspas
export function splitTop(s, ch) {
  const out = []; let depth = 0, cur = '', q = '';
  for (const c of s) {
    if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ch && depth === 0 && !q) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}
// Colunas citadas em uma fórmula ou expressão (sem funções, prefixos L. D. i. e textos entre aspas)
export function identsOf(str) {
  const s = String(str || '').replace(/"[^"]*"|'[^']*'/g, ' ').replace(/(^|[^\w.])(?:[LF]\(\s*\d+\s*\/\s*\d+\s*\)|[LFDS]\d*|i)\.(?=[A-Za-z_(])/g, '$1 ').replace(/(^|[^\w.])[LFDS]\d*\.(?=[A-Za-z_(])/g, '$1 ');
  return [...s.matchAll(/(?<![\w.])[A-Za-z_]\w*(?!\w|\s*\()/g)].map(m => m[0]);
}

/* Termo simples ⇄ peças do menu: { v, form, k, op, m }
   form: nivel log sqrt sq asinh std poly bin cat · k: grau ou nº de faixas · op: '' L F D S · m: períodos */
export function readTerm(t) {
  t = t.trim();
  let m;
  if ((m = t.match(/^(?:i\.|(?:factor|C)\(\s*)([A-Za-z_]\w*)\s*\)?$/))) return { v: m[1], form: 'cat', k: 0, op: '', m: 1 };
  const p = { v: '', form: 'nivel', k: 0, op: '', m: 1 };
  if ((m = t.match(/^(poly|bin)\(\s*(.+?)\s*,\s*(\d+)\s*\)$/))) { p.form = m[1]; p.k = +m[3]; t = m[2]; }
  if ((m = t.match(/^([LFDS])(\d*)\.(.+)$/))) { p.op = m[1]; p.m = m[2] === '' ? 1 : +m[2]; t = m[3]; }
  if (p.form === 'nivel' && (m = t.match(/^(log|ln|sqrt|sq|asinh|std)\(\s*([A-Za-z_]\w*)\s*\)$/))) { p.form = m[1] === 'ln' ? 'log' : m[1]; t = m[2]; }
  if (!/^[A-Za-z_]\w*$/.test(t)) return null;
  p.v = t;
  return p;
}
export function writeTerm(p) {
  if (p.form === 'cat') return `i.${p.v}`;
  const time = x => (p.op ? `${p.op}${p.m === 1 ? '' : p.m}.${x}` : x);
  if (p.form === 'poly' || p.form === 'bin') return `${p.form}(${time(p.v)}, ${p.k})`;
  return time(p.form === 'nivel' ? p.v : `${p.form}(${p.v})`);
}
// (x ~ z1 + z2) → { endo, inst } ou null
export function readIV(t) {
  t = t.trim();
  if (!(t.startsWith('(') && t.endsWith(')'))) return null;
  const p = splitTop(t.slice(1, -1), '~');
  if (p.length !== 2) return null;
  const list = s => splitTop(s, '+').map(x => x.trim()).filter(Boolean);
  return { endo: list(p[0]), inst: list(p[1]) };
}
