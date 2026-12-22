'use strict';
/**
 * Motor econométrico: OLS com fórmula, efeitos fixos (within / TWFE),
 * erros-padrão iid / HC1 / clusterizados (1 ou 2 vias), DiD e Event Study.
 *
 * Convenções (iguais a reghdfe / fixest / xtreg):
 *  - iid e HC1: K = k + (efeitos fixos absorvidos); gl resíduo = n - K; p-valor com t(n-K).
 *  - Cluster : c = G/(G-1) * (n-1)/(n-K'), K' exclui efeitos fixos aninhados nos clusters;
 *              somada 1 se houver aninhados (constante); G = G_min em duas vias; p-valor com t(G_min - 1). Duas vias: V = V1 + V2 - V12 (Cameron-Gelbach-Miller),
 *              com correção PSD (autovalores negativos zerados).
 *  - Com efeitos fixos não há intercepto explícito (absorvido).
 */

const X = require('./expr');
const PanelError = X.ExprError;

const LIMITS = { MAX_N: 100000, MAX_X: 80, MAX_LEVELS: 200, MAX_COLS: 200 };

/* ───────────────────────── funções especiais (alta precisão) ───────────────────────── */
const LG = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = LG[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LG[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function betacf(a, b, x) {
  const MAXIT = 1000, EPS = 1e-15, FPMIN = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

// Beta incompleta regularizada I_x(a, b)
function ibeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2)
    ? bt * betacf(a, b, x) / a
    : 1 - bt * betacf(b, a, 1 - x) / b;
}

// p-valor bicaudal de t com df graus de liberdade
function tPvalue(t, df) {
  if (!Number.isFinite(t) || !(df > 0)) return NaN;
  return ibeta(df / (df + t * t), df / 2, 0.5);
}

// valor crítico bicaudal (ex.: alpha = 0.05 → ~1.96 para df grande)
function tCrit(alpha, df) {
  if (!(df > 0)) return NaN;
  let lo = 0, hi = 1e3;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tPvalue(mid, df) > alpha) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// P(F > f) com (d1, d2) graus de liberdade
// Q(a,x) = Γ(a,x)/Γ(a)  (gama incompleta regularizada superior)
function gammaQ(a, x) {
  if (!(a > 0) || !Number.isFinite(x)) return NaN;
  if (x <= 0) return 1;
  const gln = lgamma(a);
  if (x < a + 1) { // série
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 0; n < 10000; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-16) break; }
    return Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln));
  }
  const tiny = 1e-300; // fração contínua (Lentz)
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}
function chi2Pvalue(x, k) { return gammaQ(k / 2, x / 2); }

function fPvalue(f, d1, d2) {
  if (!Number.isFinite(f) || !(d1 > 0) || !(d2 > 0)) return NaN;
  if (f <= 0) return 1;
  return ibeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2);
}

/* ───────────────────────── dados ───────────────────────── */
function isMissing(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'number') return !Number.isFinite(v);
  if (typeof v === 'string') {
    const s = v.trim();
    return s === '' || /^(na|nan|null|\.)$/i.test(s);
  }
  return false;
}

function toNum(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const raw = v.trim().replace(/\s/g, '');
    let s = raw;
    if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(raw) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(raw)) s = raw.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(raw) || /^-?\d{1,3}(,\d{3}){2,}$/.test(raw)) s = raw.replace(/,/g, '');
    else s = raw.replace(',', '.');
    if (s !== '' && Number.isFinite(Number(s))) return Number(s);
  }
  return NaN;
}

/**
 * columns: { nome: [valores...] }. Coluna é numérica se todo valor não-faltante vira número.
 * Retorna { n, cols: { nome: { num, v } } } — v: Float64Array (num) ou Array de string|null.
 */
function buildDataset(columns) {
  if (!columns || typeof columns !== 'object') throw new PanelError('Dados ausentes.');
  const names = Object.keys(columns);
  if (!names.length) throw new PanelError('Nenhuma coluna de dados.');
  if (names.length > LIMITS.MAX_COLS) throw new PanelError(`Máximo de ${LIMITS.MAX_COLS} colunas.`);
  const n = columns[names[0]].length;
  if (n > LIMITS.MAX_N) throw new PanelError(`Máximo de ${LIMITS.MAX_N} linhas.`);
  const cols = {};
  for (const name of names) {
    const raw = columns[name];
    if (!Array.isArray(raw) || raw.length !== n) throw new PanelError(`Coluna "${name}" com tamanho diferente das demais.`);
    let allNum = true;
    for (let i = 0; i < n; i++) {
      if (!isMissing(raw[i]) && !Number.isFinite(toNum(raw[i]))) { allNum = false; break; }
    }
    if (allNum) {
      const v = new Float64Array(n);
      for (let i = 0; i < n; i++) v[i] = isMissing(raw[i]) ? NaN : toNum(raw[i]);
      cols[name] = { num: true, v };
    } else {
      const v = new Array(n);
      for (let i = 0; i < n; i++) v[i] = isMissing(raw[i]) ? null : String(raw[i]).trim();
      cols[name] = { num: false, v };
    }
  }
  return { n, cols };
}

function keyAt(col, i) {
  if (col.num) { const x = col.v[i]; return Number.isFinite(x) ? String(x) : null; }
  return col.v[i];
}

/* ───────────────────────── fórmula ───────────────────────── */
function splitTop(s, ch) {
  const out = []; let depth = 0, cur = '';
  for (const c of s) {
    if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ch && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const GROUP = /^[A-Za-z_]\w*(\s*[:^]\s*[A-Za-z_]\w*)*$/; // uf ou uf:ano (combinação)

function parseFormula(formula) {
  if (typeof formula !== 'string' || !formula.trim()) throw new PanelError('Fórmula vazia.');
  const parts = splitTop(formula, '|').map(s => s.trim());
  if (parts.length > 3) throw new PanelError('Use no máximo 3 partes:  y ~ x1 + x2 | efeitos fixos | cluster');
  const tilde = splitTop(parts[0], '~');
  if (tilde.length !== 2) throw new PanelError('A fórmula deve ter a forma  y ~ x1 + x2 | efeitos fixos | cluster');
  const lhs = tilde[0].trim();
  if (!lhs) throw new PanelError('Informe a variável dependente antes do "~".');

  let noint = false;
  const terms = [];
  for (const tok of splitTop(tilde[1], '+')) {
    let t = tok.trim();
    if (!t) continue;
    const m = t.match(/^(.*?)\s*-\s*1$/);
    if (m) { noint = true; t = m[1].trim(); if (!t) continue; }
    if (t === '0') { noint = true; continue; }
    if (t === '1') continue;
    if (splitTop(t, '-').length > 1) throw new PanelError(`Termo inválido "${t}". Use "+" para somar variáveis. Para uma conta, use I( ), como em I(a - b).`);
    terms.push(t);
  }
  if (!terms.length) throw new PanelError('Informe ao menos uma variável independente.');

  const list = (s) => {
    if (!s || s === '0') return [];
    const out = splitTop(s, '+').map(x => x.trim()).filter(Boolean);
    for (const name of out) {
      if (!GROUP.test(name)) throw new PanelError(`"${name}" deve ser o nome de uma coluna, ou uma combinação como uf:ano (efeitos fixos e cluster não aceitam funções).`);
    }
    return out.map(x => x.replace(/\s*[:^]\s*/g, ':'));
  };
  const fe = list(parts[1]);
  const cluster = list(parts[2]);
  if (cluster.length > 2) throw new PanelError('Cluster: no máximo 2 variáveis (clusterização em duas vias).');
  return { lhs, terms, noint, fe, cluster };
}

function needCol(ds, name) {
  const c = Object.prototype.hasOwnProperty.call(ds.cols, name) ? ds.cols[name] : null;
  if (!c) throw new PanelError(`Variável "${name}" não encontrada nos dados.`);
  return c;
}

// Chaves de grupo de "uf" ou da combinação "uf:ano"
function groupKeys(ds, name) {
  const cols = name.split(':').map(nm => needCol(ds, nm)), keys = new Array(ds.n);
  for (let i = 0; i < ds.n; i++) {
    const k = cols.map(c => keyAt(c, i));
    keys[i] = k.includes(null) ? null : k.join('\u0001');
  }
  return { name, keys };
}

// Só as categorias que existem na amostra filtrada
function sortedLevels(col, keep) {
  const set = new Set();
  for (let i = 0; i < col.v.length; i++) if (!keep || keep[i]) { const k = keyAt(col, i); if (k !== null) set.add(k); }
  const arr = [...set];
  if (col.num) arr.sort((a, b) => Number(a) - Number(b)); else arr.sort((a, b) => a.localeCompare(b));
  return arr;
}

// full: inclui também a 1ª categoria (no fim, para ser ela a descartada se houver colinearidade)
function dummyColumns(ds, name, full = false) {
  const col = needCol(ds, name);
  const levels = col.levels || sortedLevels(col, ds.keep);
  if (levels.length > LIMITS.MAX_LEVELS + 1) throw new PanelError(`"${name}" tem ${levels.length} categorias; use-a como efeito fixo (parte | da fórmula) em vez de dummies.`);
  const out = [];
  for (const lv of full && levels.length > 1 ? [...levels.slice(1), levels[0]] : levels.slice(1)) {
    const v = new Float64Array(ds.n);
    for (let i = 0; i < ds.n; i++) {
      const k = keyAt(col, i);
      v[i] = k === null ? NaN : (k === lv ? 1 : 0);
    }
    out.push({ name: `${name}[${lv}]`, v });
  }
  if (!out.length) throw new PanelError(`"${name}" tem uma única categoria.`);
  return out;
}

// Faixas (…a], (a–b], (b…): dummies como as de uma categoria; a 1ª faixa é a base
function bandColumns(ds, label, x, cuts, full) {
  const f = v => String(Number(v.toPrecision(5))), k = cuts.length;
  const names = [`≤${f(cuts[0])}`, ...cuts.slice(1).map((c, i) => `${f(cuts[i])}–${f(c)}`), `>${f(cuts[k - 1])}`];
  const band = v => { let b = 0; while (b < k && v > cuts[b]) b++; return b; };
  const seen = new Set();
  for (let i = 0; i < ds.n; i++) if (!Number.isNaN(x[i]) && (!ds.keep || ds.keep[i])) seen.add(band(x[i]));
  const bands = names.map((_, b) => b).filter(b => seen.has(b));
  if (bands.length < 2) throw new PanelError(`"${label}": todos os valores caem em uma única faixa.`);
  return (full ? [...bands.slice(1), bands[0]] : bands.slice(1)).map(b => ({ name: `${label}[${names[b]}]`, v: Float64Array.from(x, v => (Number.isNaN(v) ? NaN : +(band(v) === b))) }));
}

const powName = (x, p) => (p === 1 ? x : `${IDENT.test(x) ? x : `(${x})`}^${p}`);

function numericExpr(ds, text) {
  const r = X.evaluate(X.parse(text), ds, { strict: true, keyAt });
  if (!r.num) throw new PanelError(`"${text}" não é numérica.`);
  return r.v;
}

function atomColumns(ds, atomRaw, full = false) {
  const atom = atomRaw.trim().replace(/\s+/g, ' ');
  let m;
  if ((m = atom.match(/^i\.([A-Za-z_]\w*)$/)) || (m = atom.match(/^(?:factor|C)\(\s*([A-Za-z_]\w*)\s*\)$/))) return dummyColumns(ds, m[1], full);
  if (IDENT.test(atom)) {
    const col = needCol(ds, atom);
    return col.num ? [{ name: atom, v: col.v }] : dummyColumns(ds, atom, full);
  }
  // L(1/4).x: várias defasagens de uma vez
  if ((m = atom.match(/^([LF])\(\s*(\d+)\s*\/\s*(\d+)\s*\)\.(.+)$/))) {
    const a = Number(m[2]), b = Number(m[3]);
    if (b < a || b - a > 23) throw new PanelError(`"${atom}": use de 1 a 24 defasagens, em ordem crescente.`);
    return Array.from({ length: b - a + 1 }, (_, i) => a + i).map(k => { const nm = k === 0 ? m[4] : `${m[1]}${k === 1 ? '' : k}.${m[4]}`; return { name: nm, v: numericExpr(ds, nm) }; });
  }
  if ((m = atom.match(/^(poly|bin|cut)\((.*)\)$/))) {
    const args = splitTop(m[2], ',').map(x => x.trim()), x = numericExpr(ds, args[0]), nums = args.slice(1).map(Number);
    if (!nums.length || nums.some(v => !Number.isFinite(v))) throw new PanelError(`"${atom}": faltam números. Exemplos: poly(x, 2) · bin(x, 4) · cut(x, 18, 65).`);
    if (m[1] === 'poly') {
      const k = nums[0];
      if (nums.length > 1 || !(Number.isInteger(k) && k >= 1 && k <= 6)) throw new PanelError('poly(x, k): o grau k vai de 1 a 6.');
      return Array.from({ length: k }, (_, p) => ({ name: powName(args[0], p + 1), v: Float64Array.from(x, v => v ** (p + 1)) }));
    }
    let cuts = nums;
    if (m[1] === 'bin') {
      const k = nums[0];
      if (nums.length > 1 || !(Number.isInteger(k) && k >= 2 && k <= 20)) throw new PanelError('bin(x, k): o número de faixas k vai de 2 a 20.');
      const v = Array.from(x).filter((z, i) => !Number.isNaN(z) && (!ds.keep || ds.keep[i])).sort((p, q) => p - q);
      if (!v.length) throw new PanelError(`"${args[0]}" não tem valores na amostra.`);
      cuts = [...new Set(Array.from({ length: k - 1 }, (_, j) => X.quantile(v, (j + 1) / k)))];
    } else if (cuts.some((v, i) => i && v <= cuts[i - 1])) throw new PanelError(`"${atom}": os cortes devem estar em ordem crescente.`);
    (ds.cuts ||= {})[atom.replace(/\s/g, '')] = cuts;
    return bandColumns(ds, args[0], x, cuts, full);
  }
  if (/^[\d.]+$/.test(atom)) throw new PanelError(`Termo não reconhecido: "${atom}". Para multiplicar por um número, use I( ), como em I(2 * x).`);
  const v = numericExpr(ds, atom);
  let d = 0, end = -1; // I( ) em volta do termo inteiro sai do nome
  if (atom.startsWith('I(')) for (let i = 1; i < atom.length && end < 0; i++) { d += (atom[i] === '(') - (atom[i] === ')'); if (!d) end = i; }
  return [{ name: end === atom.length - 1 ? atom.slice(2, -1).trim() : atom.replace(/\s*\^\s*/g, '^'), v }];
}

function interactionColumns(ds, atoms, full = []) {
  let cols = atomColumns(ds, atoms[0], full[0]);
  for (let a = 1; a < atoms.length; a++) {
    const next = atomColumns(ds, atoms[a], full[a]);
    const prod = [];
    for (const c1 of cols) for (const c2 of next) {
      const v = new Float64Array(ds.n);
      for (let i = 0; i < ds.n; i++) v[i] = c1.v[i] * c2.v[i];
      prod.push({ name: `${c1.name}:${c2.name}`, v });
    }
    cols = prod;
  }
  return cols;
}

// "a*b" → a, b, a:b ; "a:b" → a:b ; demais → termo simples
function expandTerm(term) {
  const stars = splitTop(term, '*').map(s => s.trim());
  const descriptors = [];
  if (stars.length > 1) {
    if (stars.length > 4) throw new PanelError('Interações com "*" aceitam até 4 variáveis.');
    const m = stars.length;
    for (let mask = 1; mask < (1 << m); mask++) {
      const atoms = [];
      for (let b = 0; b < m; b++) if (mask & (1 << b)) atoms.push(...splitTop(stars[b], ':').map(s => s.trim()));
      descriptors.push(atoms);
    }
  } else {
    descriptors.push(splitTop(term, ':').map(s => s.trim()));
  }
  return descriptors;
}

// Termos → colunas sem repetição. Em x:i.g sem x no modelo, cada categoria de g recebe a sua inclinação,
// inclusive a primeira (regra do R e do Stata); sem isso, a inclinação da 1ª categoria seria forçada a zero.
function regressorColumns(ds, terms) {
  const all = terms.flatMap(expandTerm);
  const key = (atoms) => atoms.map(a => a.replace(/\s/g, '')).sort().join(':');
  const has = new Set(all.map(key));
  const out = [], seen = new Set();
  for (const atoms of all) {
    const full = atoms.map((_, i) => atoms.length > 1 && !has.has(key(atoms.filter((__, j) => j !== i))));
    for (const c of interactionColumns(ds, atoms, full)) if (!seen.has(c.name)) { seen.add(c.name); out.push(c); }
  }
  return out;
}

/* ───────────────────────── álgebra linear ───────────────────────── */
function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

// Gram-Schmidt modificado com reortogonalização; detecta colineares.
function qrDecompose(cols) {
  const Q = [], Rcols = [], kept = [], dropped = [];
  for (let j = 0; j < cols.length; j++) {
    const v = Float64Array.from(cols[j]);
    const orig = Math.sqrt(dot(v, v));
    const r = new Array(Q.length + 1).fill(0);
    for (let pass = 0; pass < 2; pass++) {
      for (let q = 0; q < Q.length; q++) {
        const c = dot(Q[q], v);
        r[q] += c;
        const Qq = Q[q];
        for (let i = 0; i < v.length; i++) v[i] -= c * Qq[i];
      }
    }
    const nrm = Math.sqrt(dot(v, v));
    if (!(orig > 0) || nrm <= 1e-9 * orig) { dropped.push(j); continue; }
    r[Q.length] = nrm;
    for (let i = 0; i < v.length; i++) v[i] /= nrm;
    Q.push(v); Rcols.push(r); kept.push(j);
  }
  return { Q, Rcols, kept, dropped };
}

function invUpperFromCols(Rcols) {
  const p = Rcols.length;
  const R = Array.from({ length: p }, () => new Float64Array(p));
  for (let c = 0; c < p; c++) for (let r = 0; r <= c; r++) R[r][c] = Rcols[c][r];
  const inv = Array.from({ length: p }, () => new Float64Array(p));
  for (let c = 0; c < p; c++) {
    inv[c][c] = 1 / R[c][c];
    for (let r = c - 1; r >= 0; r--) {
      let s = 0;
      for (let k = r + 1; k <= c; k++) s += R[r][k] * inv[k][c];
      inv[r][c] = -s / R[r][r];
    }
  }
  return { R, inv };
}

function symMatMul(A, B, p) { // A·B (p×p)
  const out = Array.from({ length: p }, () => new Float64Array(p));
  for (let i = 0; i < p; i++) for (let k = 0; k < p; k++) {
    const a = A[i][k];
    if (a === 0) continue;
    for (let j = 0; j < p; j++) out[i][j] += a * B[k][j];
  }
  return out;
}

function gaussInverse(M, p) {
  const A = M.map((r, i) => { const row = new Float64Array(2 * p); for (let j = 0; j < p; j++) row[j] = r[j]; row[p + i] = 1; return row; });
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-300) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c];
    for (let j = 0; j < 2 * p; j++) A[c][j] /= d;
    for (let r = 0; r < p; r++) if (r !== c) {
      const f = A[r][c];
      if (f !== 0) for (let j = 0; j < 2 * p; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map(r => Float64Array.from(r.slice(p)));
}

// Autovalores/vetores de matriz simétrica (Jacobi) — usado na correção PSD de 2 vias.
function jacobiEigen(S, p) {
  const A = S.map(r => Float64Array.from(r));
  const V = Array.from({ length: p }, (_, i) => { const r = new Float64Array(p); r[i] = 1; return r; });
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < p; i++) for (let j = i + 1; j < p; j++) off += A[i][j] * A[i][j];
    if (off < 1e-24) break;
    for (let a = 0; a < p; a++) for (let b = a + 1; b < p; b++) {
      if (Math.abs(A[a][b]) < 1e-300) continue;
      const theta = (A[b][b] - A[a][a]) / (2 * A[a][b]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < p; k++) {
        const akp = A[k][a], akq = A[k][b];
        A[k][a] = c * akp - s * akq; A[k][b] = s * akp + c * akq;
      }
      for (let k = 0; k < p; k++) {
        const apk = A[a][k], aqk = A[b][k];
        A[a][k] = c * apk - s * aqk; A[b][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < p; k++) {
        const vkp = V[k][a], vkq = V[k][b];
        V[k][a] = c * vkp - s * vkq; V[k][b] = s * vkp + c * vkq;
      }
    }
  }
  return { values: Array.from({ length: p }, (_, i) => A[i][i]), vectors: V };
}

function makePSD(Vm, p) {
  const sym = Vm.map((r, i) => Float64Array.from(r.map((x, j) => (x + Vm[j][i]) / 2)));
  const { values, vectors } = jacobiEigen(sym, p);
  if (Math.min(...values) >= 0) return { V: sym, fixed: false };
  const out = Array.from({ length: p }, () => new Float64Array(p));
  for (let k = 0; k < p; k++) {
    const lam = Math.max(values[k], 0);
    if (lam === 0) continue;
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) out[i][j] += lam * vectors[i][k] * vectors[j][k];
  }
  return { V: out, fixed: true };
}

/* ───────────────────────── efeitos fixos ───────────────────────── */
function encode(keys) {
  const map = new Map();
  const codes = new Int32Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    let c = map.get(keys[i]);
    if (c === undefined) { c = map.size; map.set(keys[i], c); }
    codes[i] = c;
  }
  return { codes, G: map.size };
}

// Absorve os efeitos fixos. Coluna que só varia entre os níveis (ex.: atributo fixo da unidade) vira zero
// exato: o resto de arredondamento (~1e-17) não pode virar regressor. qrDecompose descarta colunas nulas.
function absorbInPlace(vec, fe, w) {
  let before = 0, after = 0;
  for (let i = 0; i < vec.length; i++) before += vec[i] * vec[i];
  const ok = demeanInPlace(vec, fe, w);
  for (let i = 0; i < vec.length; i++) after += vec[i] * vec[i];
  if (after <= 1e-18 * before) vec.fill(0);
  return ok;
}
function demeanInPlace(vec, fe, w) {
  const W = w ? (i) => w[i] : () => 1;
  const n = vec.length;
  if (fe.length === 1) {
    const { codes, G } = fe[0];
    const sum = new Float64Array(G), cnt = new Float64Array(G);
    for (let i = 0; i < n; i++) { sum[codes[i]] += W(i) * vec[i]; cnt[codes[i]] += W(i); }
    for (let i = 0; i < n; i++) vec[i] -= sum[codes[i]] / cnt[codes[i]];
    return true;
  }
  let scale = 0;
  for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(vec[i]));
  const tol = 1e-12 * scale;
  if (!(scale > 0)) return true;
  for (let it = 0; it < 20000; it++) {
    let maxChg = 0;
    for (const { codes, G } of fe) {
      const sum = new Float64Array(G), cnt = new Float64Array(G);
      for (let i = 0; i < n; i++) { sum[codes[i]] += W(i) * vec[i]; cnt[codes[i]] += W(i); }
      for (let i = 0; i < n; i++) {
        const d = sum[codes[i]] / cnt[codes[i]];
        vec[i] -= d;
        if (Math.abs(d) > maxChg) maxChg = Math.abs(d);
      }
    }
    if (maxChg < tol) return true;
  }
  return false;
}

function connectedComponents(feList) { // 2 efeitos: componentes do grafo bipartido
  const [a, b] = feList;
  const parent = Array.from({ length: a.G + b.G }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < a.codes.length; i++) {
    const ra = find(a.codes[i]), rb = find(a.G + b.codes[i]);
    if (ra !== rb) parent[ra] = rb;
  }
  const roots = new Set();
  for (let x = 0; x < parent.length; x++) roots.add(find(x));
  return roots.size;
}

function isNested(feCodes, clusterCodes) { // cada nível de FE cai em um único cluster
  const map = new Int32Array(feCodes.G).fill(-1);
  for (let i = 0; i < feCodes.codes.length; i++) {
    const f = feCodes.codes[i], c = clusterCodes.codes[i];
    if (map[f] === -1) map[f] = c; else if (map[f] !== c) return false;
  }
  return true;
}

/* ───────────────────────── ajuste central ───────────────────────── */
/**
 * y: Float64Array; xNames/xCols: regressores (sem intercepto);
 * feKeys: [{name, keys[]}], clusterKeys: [{name, keys[]}] — todas com n linhas, sem faltantes.
 * w: pesos (MQP), já com média 1. O ajuste é o MQO de √w·y em √w·X, como aweight/pweight do Stata.
 */
/* Erros-padrão com dependência no tempo, núcleo de Bartlett.
 *   nw  Newey-West: correlação entre períodos da mesma unidade
 *   dk  Driscoll-Kraay: também entre unidades, no mesmo período e em períodos próximos (com defasagem 0, é cluster por tempo)
 * hac = { kind, lag, unit, t }: unit e t são códigos por linha; a distância é medida no tempo, então período ausente não vira vizinho. */
function hacMeat(cols, e, hac) {
  const p = cols.length, n = e.length, L = hac.lag, M = Array.from({ length: p }, () => new Float64Array(p));
  const add = (u, v, k) => { for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) M[a][b] += k * (u[a] * v[b] + (u === v ? 0 : v[a] * u[b])); };
  const rows = new Map(), dk = hac.kind === 'dk';
  for (let i = 0; i < n; i++) {
    const key = dk ? hac.t[i] : hac.unit[i] * 1e7 + hac.t[i]; let r = rows.get(key);
    if (!r) rows.set(key, r = new Float64Array(p));
    for (let a = 0; a < p; a++) r[a] += cols[a][i] * e[i];
  }
  for (const [key, r] of rows) {
    add(r, r, 1);
    const t = dk ? key : key % 1e7;
    for (let l = 1; l <= L && l <= t; l++) { const q = rows.get(key - l); if (q) add(r, q, 1 - l / (L + 1)); }
  }
  return M;
}
const autoLag = T => Math.floor(4 * (T / 100) ** (2 / 9)); // regra de Newey e West (1994), a mesma do xtscc
// Lê o pedido de erro-padrão e prepara os códigos; devolve null quando não é nw nem dk
function hacOf(ds, params, f, mask) {
  const kind = params.se; if ((kind !== 'nw' && kind !== 'dk') || f.cluster.length) return null;
  const p = params.panel || {}, nm = kind === 'nw' ? 'Newey-West' : 'Driscoll-Kraay';
  if (!p.time) throw new PanelError(`${nm} precisa da coluna de tempo. Escolha ao lado do erro-padrão.`);
  const info = kind === 'nw' ? ds.panel() : null, idx = info ? info.idx : X.timeIndex(needCol(ds, p.time), p.time).idx, uk = kind === 'nw' && p.id ? groupKeys(ds, p.id).keys : null;
  const t = compress([idx], mask)[0], unit = uk ? encode(compress([uk], mask)[0]).codes : new Uint32Array(t.length);
  if (t.some(v => Number.isNaN(v))) throw new PanelError(`"${p.time}" tem valores faltantes nas linhas usadas. ${nm} precisa do período de cada linha.`);
  let T; if (kind === 'dk') T = new Set(t).size; else { const c = new Map(); for (const u of unit) c.set(u, (c.get(u) || 0) + 1); T = Math.max(...c.values()); }
  if (T < 3) throw new PanelError(`${nm} precisa de ao menos 3 períodos.`);
  const raw = params.lag, auto = raw === null || raw === undefined || raw === '', lag = auto ? autoLag(T) : Number(raw);
  if (!Number.isInteger(lag) || lag < 0 || lag >= T) throw new PanelError(`O número de defasagens deve ser inteiro, de 0 a ${T - 1}.`);
  return { kind, lag, auto, T, unit, t, name: p.time, unitName: p.id || '' };
}
const hacInfo = h => (h ? { se_unit: h.unitName, se_time: h.name, se_lag: h.lag, se_lag_auto: h.auto, se_periods: h.T, ...(h.kind === 'dk' && h.T < 20 ? { se_warning: `Driscoll-Kraay foi feito para muitos períodos. Aqui há só ${h.T}: use com cautela.` } : {}) } : {});

function fit({ depName, y, xNames, xCols, noint = false, feKeys = [], clusterKeys = [], se = 'iid', nMissingDropped = 0, w = null, hac = null }) {
  const n = y.length;
  if (n < 3) throw new PanelError('Observações insuficientes.');
  const hasFE = feKeys.length > 0;
  const hasInt = !hasFE && !noint;

  // efeitos fixos
  const fe = feKeys.map(f => ({ name: f.name, ...encode(f.keys) }));
  let dofFE = 0;
  if (hasFE) {
    const sumG = fe.reduce((s, f) => s + f.G, 0);
    if (fe.length === 1) dofFE = fe[0].G;
    else if (fe.length === 2) dofFE = sumG - connectedComponents(fe);
    else dofFE = sumG - (fe.length - 1);
  }

  // totais de y (antes de absorver)
  const wt = w ? (i) => w[i] : () => 1;
  let ymean = 0;
  for (let i = 0; i < n; i++) ymean += wt(i) * y[i];
  ymean /= n;
  let tssTotal = 0;
  if (hasInt || hasFE) { for (let i = 0; i < n; i++) tssTotal += wt(i) * (y[i] - ymean) ** 2; }
  else { for (let i = 0; i < n; i++) tssTotal += wt(i) * y[i] * y[i]; }

  // colunas de trabalho
  let yw = Float64Array.from(y);
  const xw = xCols.map(c => Float64Array.from(c));
  let converged = true;
  if (hasFE) {
    converged = absorbInPlace(yw, fe, w) && converged;
    for (const col of xw) converged = absorbInPlace(col, fe, w) && converged;
  }
  const sw = w ? Float64Array.from(w, Math.sqrt) : null;
  if (w) for (const col of [yw, ...xw]) for (let i = 0; i < n; i++) col[i] *= sw[i];
  let tssWithin = 0;
  for (let i = 0; i < n; i++) tssWithin += yw[i] * yw[i];

  const names = [];
  const work = [];
  if (hasInt) { names.push('(Intercept)'); work.push(sw || new Float64Array(n).fill(1)); }
  xNames.forEach((nm, i) => { names.push(nm); work.push(xw[i]); });

  const { Q, Rcols, kept, dropped } = qrDecompose(work);
  const p = kept.length;
  if (!p) throw new PanelError('Todas as variáveis independentes são colineares ou constantes após absorver os efeitos fixos.');
  const keptNames = kept.map(j => names[j]);
  const droppedNames = dropped.map(j => names[j]);

  // coeficientes: R b = Q'y
  const qty = Q.map(q => dot(q, yw));
  const { inv: Rinv } = invUpperFromCols(Rcols);
  const b = new Float64Array(p);
  for (let i = 0; i < p; i++) { let s = 0; for (let j = i; j < p; j++) s += Rinv[i][j] * qty[j]; b[i] = s; }

  // resíduos e SQR
  const e = Float64Array.from(yw);
  for (let q = 0; q < p; q++) { const Qq = Q[q], c = qty[q]; for (let i = 0; i < n; i++) e[i] -= c * Qq[i]; }
  let rss = 0;
  for (let i = 0; i < n; i++) rss += e[i] * e[i];

  // (X'X)^-1 = Rinv Rinv'
  const B = Array.from({ length: p }, () => new Float64Array(p));
  for (let i = 0; i < p; i++) for (let j = i; j < p; j++) {
    let s = 0;
    for (let k = Math.max(i, j); k < p; k++) s += Rinv[i][k] * Rinv[j][k];
    B[i][j] = s; B[j][i] = s;
  }
  const Xk = kept.map(j => work[j]);

  const K = p + (hasFE ? dofFE : 0) + (hasInt ? 0 : 0); // intercepto já está em p quando existe
  const dfResid = n - K;
  if (dfResid <= 0) throw new PanelError(`Graus de liberdade insuficientes (n = ${n}, parâmetros = ${K}).`);

  const sandwich = (meat) => { const BM = symMatMul(B, meat, p); return symMatMul(BM, B, p); };
  const meatHC = () => {
    const M = Array.from({ length: p }, () => new Float64Array(p));
    for (let i = 0; i < n; i++) {
      const e2 = e[i] * e[i];
      for (let a = 0; a < p; a++) {
        const xa = Xk[a][i] * e2;
        if (xa === 0) continue;
        for (let c = a; c < p; c++) M[a][c] += xa * Xk[c][i];
      }
    }
    for (let a = 0; a < p; a++) for (let c = 0; c < a; c++) M[a][c] = M[c][a];
    return M;
  };
  const meatCluster = (codes, G) => {
    const S = new Float64Array(G * p);
    for (let i = 0; i < n; i++) { const g = codes[i] * p; for (let a = 0; a < p; a++) S[g + a] += Xk[a][i] * e[i]; }
    const M = Array.from({ length: p }, () => new Float64Array(p));
    for (let g = 0; g < G; g++) for (let a = 0; a < p; a++) {
      const sa = S[g * p + a];
      if (sa === 0) continue;
      for (let c = 0; c < p; c++) M[a][c] += sa * S[g * p + c];
    }
    return M;
  };
  const scaleM = (M, f) => M.map(r => r.map(x => x * f));

  let adjUsed = n / (n - K), V, seType = se, dfInf = dfResid, clusterInfo = [], psdFixed = false, nestedFE = [];
  if (hac) {
    seType = hac.kind;
    let f = n / (n - K);
    if (hac.kind === 'dk') { f = hac.T / (hac.T - 1) * ((n - 1) / (n - K)); dfInf = hac.T - 1; } // mesmo ajuste do fixest
    adjUsed = f;
    const psd = makePSD(sandwich(scaleM(hacMeat(Xk, e, hac), f)), p); V = psd.V; psdFixed = psd.fixed;
  } else if (clusterKeys.length) {
    seType = clusterKeys.length === 1 ? 'cluster' : 'cluster2';
    const cl = clusterKeys.map(c => ({ name: c.name, keys: c.keys, ...encode(c.keys) }));
    for (const c of cl) if (c.G < 2) throw new PanelError(`Cluster "${c.name}" tem apenas 1 grupo.`);
    // FE aninhados nos clusters não contam em K'
    let dofCounted = hasFE ? dofFE : 0;
    if (hasFE) {
      for (const f of fe) if (cl.some(c => isNested(f, c))) { dofCounted -= f.G; nestedFE.push(f.name); }
      if (dofCounted < 0) dofCounted = 0;
      if (nestedFE.length) dofCounted++; // a constante absorvida continua contando (reghdfe, fixest, xtreg)
    }
    const Kc = p + dofCounted;
    if (n - Kc <= 0) throw new PanelError('Graus de liberdade insuficientes para o ajuste de cluster.');
    const Gmin = Math.min(...cl.map(c => c.G)); // duas vias: menor número de grupos nas três parcelas (reghdfe, fixest)
    const adj = () => (Gmin / (Gmin - 1)) * ((n - 1) / (n - Kc));
    adjUsed = adj();
    clusterInfo = cl.map(c => ({ name: c.name, groups: c.G }));
    if (cl.length === 1) {
      V = sandwich(scaleM(meatCluster(cl[0].codes, cl[0].G), adj(cl[0].G)));
    } else {
      const inter = encode(cl[0].keys.map((k, i) => `${k}\u0001${cl[1].keys[i]}`));
      const V1 = sandwich(scaleM(meatCluster(cl[0].codes, cl[0].G), adj(cl[0].G)));
      const V2 = sandwich(scaleM(meatCluster(cl[1].codes, cl[1].G), adj(cl[1].G)));
      const V12 = sandwich(scaleM(meatCluster(inter.codes, inter.G), adj(inter.G)));
      const Vsum = V1.map((r, i) => r.map((x, j) => x + V2[i][j] - V12[i][j]));
      const psd = makePSD(Vsum, p);
      V = psd.V; psdFixed = psd.fixed;
    }
    dfInf = Math.min(...cl.map(c => c.G)) - 1;
  } else if (se === 'hc1') {
    V = sandwich(scaleM(meatHC(), n / (n - K)));
    seType = 'hc1';
  } else {
    const s2 = rss / (n - K);
    V = B.map(r => r.map(x => x * s2));
    seType = 'iid';
  }

  const tc = tCrit(0.05, dfInf);
  const coefs = [];
  for (let i = 0; i < p; i++) {
    const sei = Math.sqrt(Math.max(V[i][i], 0));
    const t = b[i] / sei;
    coefs.push({ name: keptNames[i], coef: b[i], se: sei, t, p: tPvalue(t, dfInf), ci_low: b[i] - tc * sei, ci_high: b[i] + tc * sei });
  }

  // R²
  const dfc = (hasInt || hasFE) ? n - 1 : n;
  const r2 = tssTotal > 0 ? 1 - rss / tssTotal : NaN;
  const r2adj = tssTotal > 0 ? 1 - (1 - r2) * dfc / dfResid : NaN;
  let r2Within = null, r2AdjWithin = null;
  if (hasFE) {
    r2Within = tssWithin > 0 ? 1 - rss / tssWithin : NaN;
    r2AdjWithin = 1 - (1 - r2Within) * (n - dofFE) / dfResid;
  }

  // Wald conjunto (todos os coeficientes exceto intercepto)
  const idx = keptNames.map((nm, i) => (nm === '(Intercept)' ? -1 : i)).filter(i => i >= 0);
  let F = null;
  if (idx.length) F = waldF(b, V, idx, dfInf);

  // Breusch-Pagan (Koenker): n·R² de e² sobre os regressores (só sem efeitos fixos, com intercepto)
  let bp = null;
  if (!hasFE && hasInt && !w) {
    const nonint = [];
    keptNames.forEach((nm, i) => { if (nm !== '(Intercept)') nonint.push(Xk[i]); });
    if (nonint.length) {
      const e2 = new Float64Array(n);
      let m2 = 0;
      for (let i = 0; i < n; i++) { e2[i] = e[i] * e[i]; m2 += e2[i]; }
      m2 /= n;
      const qq = qrDecompose([new Float64Array(n).fill(1), ...nonint]);
      let ess = 0;
      for (const q of qq.Q) { const c = dot(q, e2); ess += c * c; }
      let tss2 = 0;
      for (let i = 0; i < n; i++) tss2 += (e2[i] - m2) ** 2;
      const exp2 = ess - n * m2 * m2; // SQ explicada em torno da média
      const r2bp = tss2 > 0 ? Math.max(0, exp2 / tss2) : 0;
      const dfbp = qq.Q.length - 1;
      if (dfbp > 0) bp = { lm: n * r2bp, df: dfbp, p: chi2Pvalue(n * r2bp, dfbp) };
    }
  }

  return {
    depvar: depName, n, k: p, k_fe: hasFE ? dofFE : 0, df_resid: dfResid, df_inference: dfInf,
    intercept: hasInt, se_type: seType,
    fe: fe.map(f => ({ name: f.name, levels: f.G, nested_in_cluster: nestedFE.includes(f.name) })),
    fe_dof_approx: fe.length > 2,
    cluster: clusterInfo,
    coefs, dropped: droppedNames,
    r2, r2_adj: r2adj, r2_within: r2Within, r2_adj_within: r2AdjWithin,
    f_stat: F ? F.f : null, f_df1: F ? F.df1 : null, f_df2: F ? F.df2 : null, f_p: F ? F.p : null,
    rss, sigma: Math.sqrt(rss / dfResid),
    missing_dropped: nMissingDropped, psd_corrected: psdFixed, fe_converged: converged,
    bp_test: bp,
    _names: keptNames, _b: b, _V: V, _Xk: Xk, _B: B, _adj: adjUsed, _e: w ? e.map((v, i) => v / sw[i]) : e,
  };
}

function waldF(b, V, idx, df2) {
  const q = idx.length;
  const sub = idx.map(i => idx.map(j => V[i][j]));
  const inv = gaussInverse(sub, q);
  if (!inv) return { f: NaN, df1: q, df2, p: NaN };
  let w = 0;
  for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) w += b[idx[i]] * inv[i][j] * b[idx[j]];
  const f = w / q;
  return { f, df1: q, df2, p: fPvalue(f, q, df2) };
}

/* ───────────────────────── entrada pública: estimate ───────────────────────── */
function stripPrivate(res) {
  const out = {};
  for (const k of Object.keys(res)) if (!k.startsWith('_')) out[k] = res[k];
  return out;
}

function compress(arrays, mask) { // mantém linhas onde mask[i]
  return arrays.map(a => {
    const out = Array.isArray(a) ? new Array(mask.count) : new Float64Array(mask.count);
    let j = 0;
    for (let i = 0; i < mask.keep.length; i++) if (mask.keep[i]) out[j++] = a[i];
    return out;
  });
}

function buildMask(n, numericArrays, keyArrays, sample) {
  const keep = sample ? Uint8Array.from(sample) : new Uint8Array(n).fill(1);
  for (const a of numericArrays) for (let i = 0; i < n; i++) if (Number.isNaN(a[i])) keep[i] = 0;
  for (const a of keyArrays) for (let i = 0; i < n; i++) if (a[i] === null) keep[i] = 0;
  let count = 0;
  for (let i = 0; i < n; i++) count += keep[i];
  return { keep, count };
}

/**
 * Base do construtor. params.gen: [{ name, expr }] variáveis criadas, em ordem; params.filter: expressão da amostra;
 * params.weight: coluna ou expressão; params.panel: { id, time } para L. F. D. S.
 * Defasagens e variáveis criadas usam a base inteira; o filtro só decide quais linhas entram na estimação.
 */
function prepare(dados, params = {}) {
  const ds = buildDataset(dados && dados.columns);
  const p = params.panel || {};
  let panel = null;
  ds.panel = () => {
    if (!p.time) throw new PanelError('Defasagens e diferenças (L. F. D. S.) precisam da coluna de tempo. Escolha em "Amostra, pesos e tempo".');
    return (panel ||= X.buildPanel(ds, p.id || '', p.time, keyAt));
  };
  ds.genInfo = [];
  for (const g of (Array.isArray(params.gen) ? params.gen : []).slice(0, 100)) {
    if (!g || !IDENT.test(g.name)) throw new PanelError('Nome de variável inválido. Use letras, números e "_".');
    let r;
    try { r = X.evaluate(X.parse(g.expr), ds, { keyAt }); } catch (e) { if (e instanceof PanelError) throw new PanelError(`${g.name}: ${e.message}`); throw e; }
    ds.cols[g.name] = { num: r.num, v: r.v };
    ds.genInfo.push({ name: g.name, invalid: r.invalid });
  }
  ds.kept = ds.n;
  if (typeof params.filter === 'string' && params.filter.trim()) {
    const r = X.evaluate(X.parse(params.filter), ds, { keyAt });
    if (!r.num) throw new PanelError('O filtro deve ser uma condição, como ano >= 2015.');
    ds.keep = Uint8Array.from(r.v, v => (v && !Number.isNaN(v) ? 1 : 0));
    ds.kept = ds.keep.reduce((a, b) => a + b, 0);
    if (!ds.kept) throw new PanelError('O filtro não deixou nenhuma linha.');
  }
  if (typeof params.weight === 'string' && params.weight.trim()) {
    const v = numericExpr(ds, params.weight.trim());
    for (let i = 0; i < ds.n; i++) if (v[i] < 0 && (!ds.keep || ds.keep[i])) throw new PanelError(`Peso negativo encontrado (${v[i]}).`);
    ds.w = Float64Array.from(v, x => (x > 0 ? x : NaN)); // peso zero: fora da amostra, como no Stata
  }
  ds.sample = (used) => ({ total: ds.n, kept: ds.kept, filter: ds.keep ? params.filter.trim() : null, weight: ds.w ? params.weight.trim() : null, missing: ds.kept - used,
    panel: panel ? { id: panel.id, time: panel.time, kind: panel.kind, step: panel.step, periods: panel.periods, units: panel.units } : null });
  return ds;
}
// Pesos da amostra final, com média 1
function unitMean(w) { let s = 0; for (const v of w) s += v; return Float64Array.from(w, v => v * w.length / s); }

// Variáveis criadas, contagem do filtro e índice do tempo, para a tela e para os scripts
function transform(dados, params = {}) {
  const ds = prepare(dados, params), info = params.index ? ds.panel() : null;
  return {
    n: ds.n, kept: ds.kept,
    gen: ds.genInfo.map(({ name, invalid }) => {
      const c = ds.cols[name], values = Array.from(c.v, v => (v === null || Number.isNaN(v) ? null : v));
      return { name, num: c.num, invalid, missing: values.filter(v => v === null).length, values };
    }),
    index: info ? Array.from(info.idx, v => (Number.isNaN(v) ? null : v)) : null, panel: ds.sample(0).panel,
  };
}

const estimate = (dados, params) => stripPrivate(estimateFull(dados, params));
// Com as peças internas (_…) que posest.js usa; nunca vai direto para a resposta
function estimateFull(dados, params = {}) {
  const ds = prepare(dados, params);
  const f = parseFormula(params.formula);

  // dependente
  const dep = atomColumns(ds, f.lhs);
  if (dep.length !== 1) throw new PanelError('A variável dependente deve ser uma única coluna numérica.');
  const yFull = dep[0].v;

  // regressores
  const xs = regressorColumns(ds, f.terms);
  if (xs.length > LIMITS.MAX_X) throw new PanelError(`Máximo de ${LIMITS.MAX_X} regressores (após expandir dummies).`);

  const feFull = f.fe.map(nm => groupKeys(ds, nm)), clFull = f.cluster.map(nm => groupKeys(ds, nm));

  const mask = buildMask(ds.n, [yFull, ...xs.map(c => c.v), ...(ds.w ? [ds.w] : [])], [...feFull.map(x => x.keys), ...clFull.map(x => x.keys)], ds.keep);
  const [y, ...xc] = compress([yFull, ...xs.map(c => c.v)], mask);
  const feKeys = feFull.map(x => ({ name: x.name, keys: compress([x.keys], mask)[0] }));
  const clKeys = clFull.map(x => ({ name: x.name, keys: compress([x.keys], mask)[0] }));

  let se = params.se === 'hc1' ? 'hc1' : 'iid';
  const w = ds.w ? unitMean(compress([ds.w], mask)[0]) : null, hac = hacOf(ds, params, f, mask);
  const res = fit({
    depName: f.lhs, y, xNames: xs.map(c => c.name), xCols: xc, noint: f.noint,
    feKeys, clusterKeys: clKeys, se, nMissingDropped: ds.kept - mask.count, w, hac,
  });
  Object.assign(res, hacInfo(hac));
  Object.assign(res, { _ds: ds, _f: f, _mask: mask, _terms: f.terms, _y: y, _w: w, _feKeys: feKeys, _clKeys: clKeys, _yFull: yFull, _hac: hac });
  res.sample = ds.sample(mask.count);
  if (ds.cuts) res.cuts = ds.cuts;
  res.formula = f.lhs + ' ~ ' + f.terms.join(' + ') + (f.noint ? ' - 1' : '') +
    (f.fe.length || f.cluster.length ? ' | ' + (f.fe.length ? f.fe.join(' + ') : '0') : '') +
    (f.cluster.length ? ' | ' + f.cluster.join(' + ') : '');
  return res;
}

/* ───────────────────────── DiD e Event Study ───────────────────────── */
function estimateDiD(dados, params = {}) {
  const ds = buildDataset(dados && dados.columns);
  const {
    outcome, unit = null, time, treat, treatMode = 'group', treatPeriod = null,
    ref = -1, minRel = null, maxRel = null, controls = [], cluster = null,
  } = params;
  if (!outcome || !time || !treat) throw new PanelError('Informe resultado, tempo e variável de tratamento.');
  const unitName = unit || null;
  const outCol = needCol(ds, outcome);
  if (!outCol.num) throw new PanelError(`"${outcome}" deve ser numérica.`);
  const tCol = needCol(ds, time);
  const trCol = needCol(ds, treat);
  if (treatMode === 'adoption' && !unitName) throw new PanelError('O modo "período de adoção" exige a variável de unidade.');

  // tempo → índice numérico (valor real se numérico; posição ordenada se categórico)
  const tKeys = Array.from({ length: ds.n }, (_, i) => keyAt(tCol, i));
  const levels = sortedLevels(tCol);
  const tIdx = new Float64Array(ds.n);
  const levelPos = new Map(levels.map((l, i) => [l, i]));
  for (let i = 0; i < ds.n; i++) tIdx[i] = tKeys[i] === null ? NaN : (tCol.num ? Number(tKeys[i]) : levelPos.get(tKeys[i]));
  const toTime = (val) => {
    if (val === null || val === undefined || val === '') return NaN;
    if (tCol.num) return toNum(val);
    const pos = levelPos.get(String(val).trim());
    return pos === undefined ? NaN : pos;
  };

  // adoção por observação
  const g = new Float64Array(ds.n).fill(NaN); // NaN = nunca tratado
  if (treatMode === 'group') {
    if (!trCol.num) throw new PanelError(`"${treat}" deve ser 0/1.`);
    const T0 = toTime(treatPeriod);
    if (!Number.isFinite(T0)) throw new PanelError('Informe um período de início do tratamento que exista na coluna de tempo.');
    for (let i = 0; i < ds.n; i++) {
      const d = trCol.v[i];
      if (Number.isNaN(d)) { g[i] = NaN; continue; }
      if (d !== 0 && d !== 1) throw new PanelError(`"${treat}" deve conter apenas 0 e 1.`);
      g[i] = d === 1 ? T0 : NaN;
    }
  } else {
    for (let i = 0; i < ds.n; i++) {
      const raw = trCol.num ? (Number.isNaN(trCol.v[i]) ? null : trCol.v[i]) : trCol.v[i];
      // 0 = nunca tratada (convenção usual, igual ao DiD moderno), salvo se 0 for um período dos dados
      g[i] = raw === null || (Number(raw) === 0 && !levelPos.has('0')) ? NaN : toTime(raw);
    }
  }
  const everTreated = new Float64Array(ds.n);
  for (let i = 0; i < ds.n; i++) everTreated[i] = Number.isNaN(g[i]) ? 0 : 1;
  const rawRel = new Float64Array(ds.n);
  for (let i = 0; i < ds.n; i++) rawRel[i] = everTreated[i] ? tIdx[i] - g[i] : NaN;

  const lo = (minRel === null || minRel === '' || minRel === undefined) ? -Infinity : Number(minRel);
  const hi = (maxRel === null || maxRel === '' || maxRel === undefined) ? Infinity : Number(maxRel);
  const relC = new Float64Array(ds.n);
  for (let i = 0; i < ds.n; i++) relC[i] = everTreated[i] ? Math.min(Math.max(rawRel[i], lo), hi) : NaN;

  // controles
  const ctrl = [];
  for (const c of controls) for (const col of atomColumns(ds, c)) ctrl.push(col);

  const feFullKeys = unitName ? [{ name: unitName, keys: Array.from({ length: ds.n }, (_, i) => keyAt(needCol(ds, unitName), i)) }] : [];
  feFullKeys.push({ name: time, keys: tKeys });
  const clusterName = cluster || null;
  const clFull = clusterName ? [{ name: clusterName, keys: Array.from({ length: ds.n }, (_, i) => keyAt(needCol(ds, clusterName), i)) }] : [];

  // máscara: faltantes em qualquer insumo
  const trMissing = new Float64Array(ds.n);
  for (let i = 0; i < ds.n; i++) {
    const miss = treatMode === 'group' ? Number.isNaN(trCol.v[i]) : false;
    trMissing[i] = miss ? NaN : 0;
  }
  const mask = buildMask(ds.n, [outCol.v, tIdx, trMissing, ...ctrl.map(c => c.v)], [...feFullKeys.map(f => f.keys), ...clFull.map(f => f.keys)]);
  const sel = (arr) => compress([arr], mask)[0];
  const y = sel(outCol.v);
  const relS = sel(relC), rawS = sel(rawRel), evS = sel(everTreated), tS = sel(tIdx), gS = sel(g);
  const ctrlS = ctrl.map(c => ({ name: c.name, v: sel(c.v) }));
  const feS = feFullKeys.map(f => ({ name: f.name, keys: compress([f.keys], mask)[0] }));
  const clS = clFull.map(f => ({ name: f.name, keys: compress([f.keys], mask)[0] }));
  const n = y.length;

  // períodos relativos observados (entre tratados)
  const present = new Map();
  for (let i = 0; i < n; i++) if (evS[i]) present.set(relS[i], (present.get(relS[i]) || 0) + 1);
  if (!present.size) throw new PanelError('Nenhuma observação tratada na amostra.');
  const periods = [...present.keys()].sort((a, b) => a - b);
  const refK = Number(ref);
  if (!present.has(refK)) throw new PanelError(`O período de referência (${refK}) não aparece entre as unidades tratadas. Períodos disponíveis: ${periods[0]} a ${periods[periods.length - 1]}.`);
  const kList = periods.filter(k => k !== refK);
  if (!kList.length) throw new PanelError('Só existe o período de referência; nada a estimar.');
  const everCtrl = evS.reduce((s, v) => s + (1 - v), 0);
  if (everCtrl === 0) throw new PanelError('Sem unidades de controle (nunca tratadas) na amostra.');

  const adoptSet = new Set();
  for (let i = 0; i < n; i++) if (evS[i]) adoptSet.add(gS[i]);
  const warnings = [];
  if (adoptSet.size > 1) warnings.push('Adoção escalonada: o TWFE com event study pode ser viesado por efeitos heterogêneos (ver Sun & Abraham 2021; Callaway & Sant\'Anna 2021).');
  if (lo !== -Infinity || hi !== Infinity) warnings.push('Períodos fora da janela foram agrupados (binned) nos extremos.');

  const seType = clS.length ? 'cluster' : (params.se === 'iid' ? 'iid' : 'hc1');
  const feForES = unitName ? feS : [feS[feS.length - 1]];

  // ── event study
  const esNames = [], esCols = [];
  for (const k of kList) {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = (evS[i] && relS[i] === k) ? 1 : 0;
    esNames.push(`rel[${k}]`); esCols.push(v);
  }
  if (!unitName) { esNames.push('tratado'); esCols.push(Float64Array.from(evS)); }
  for (const c of ctrlS) { esNames.push(c.name); esCols.push(c.v); }
  const es = fit({
    depName: outcome, y, xNames: esNames, xCols: esCols, noint: false,
    feKeys: feForES, clusterKeys: clS, se: seType, nMissingDropped: ds.n - n,
  });

  const idxOf = new Map(es._names.map((nm, i) => [nm, i]));
  const tc = tCrit(0.05, es.df_inference);
  const periodsOut = [];
  for (const k of periods) {
    if (k === refK) { periodsOut.push({ k, coef: 0, se: 0, ci_low: 0, ci_high: 0, p: null, ref: true, n_treated_obs: present.get(k) }); continue; }
    const i = idxOf.get(`rel[${k}]`);
    if (i === undefined) { periodsOut.push({ k, coef: null, se: null, ci_low: null, ci_high: null, p: null, dropped: true, n_treated_obs: present.get(k) }); continue; }
    const se_ = Math.sqrt(Math.max(es._V[i][i], 0)), c = es._b[i];
    periodsOut.push({ k, coef: c, se: se_, ci_low: c - tc * se_, ci_high: c + tc * se_, p: tPvalue(c / se_, es.df_inference), n_treated_obs: present.get(k) });
  }
  // teste conjunto de pré-tendências
  const preIdx = kList.filter(k => k < 0).map(k => idxOf.get(`rel[${k}]`)).filter(i => i !== undefined);
  const preTest = preIdx.length ? waldF(es._b, es._V, preIdx, es.df_inference) : null;

  // ── DiD estático
  let did;
  const treatedPost = new Float64Array(n);
  for (let i = 0; i < n; i++) treatedPost[i] = (evS[i] && rawS[i] >= 0) ? 1 : 0;
  if (unitName) {
    const names = ['did', ...ctrlS.map(c => c.name)];
    const cols = [treatedPost, ...ctrlS.map(c => c.v)];
    did = fit({ depName: outcome, y, xNames: names, xCols: cols, noint: false, feKeys: feS, clusterKeys: clS, se: seType, nMissingDropped: ds.n - n });
  } else {
    const post = new Float64Array(n);
    const T0 = toTime(treatPeriod);
    for (let i = 0; i < n; i++) post[i] = tS[i] >= T0 ? 1 : 0;
    const names = ['tratado', 'pos', 'did', ...ctrlS.map(c => c.name)];
    const cols = [Float64Array.from(evS), post, treatedPost, ...ctrlS.map(c => c.v)];
    did = fit({ depName: outcome, y, xNames: names, xCols: cols, noint: false, feKeys: [], clusterKeys: clS, se: seType, nMissingDropped: ds.n - n });
  }
  const didCoef = did.coefs.find(c => c.name === 'did') || null;

  const nTreatedUnits = unitName ? new Set(feS[0].keys.filter((_, i) => evS[i])).size : null;
  const nControlUnits = unitName ? new Set(feS[0].keys.filter((_, i) => !evS[i])).size : null;

  return {
    did: { ...stripPrivate(did), key: didCoef },
    event_study: {
      ref: refK, periods: periodsOut,
      pre_test: preTest ? { f: preTest.f, df1: preTest.df1, df2: preTest.df2, p: preTest.p } : null,
      model: stripPrivate(es),
    },
    meta: {
      n, unit: unitName, time, outcome, treat_mode: treatMode,
      treated_units: nTreatedUnits, control_units: nControlUnits,
      adoption_periods: [...adoptSet].sort((a, b) => a - b), warnings,
    },
  };
}

module.exports = {
  PanelError, estimate, estimateFull, transform, estimateDiD, parseFormula, buildDataset,
  // exportados para testes
  _internals: { toNum, isMissing, tPvalue, tCrit, fPvalue, ibeta, lgamma, fit, chi2Pvalue, LIMITS, dot, qrDecompose, invUpperFromCols, gaussInverse, symMatMul, makePSD, encode, absorbInPlace, isNested, connectedComponents, waldF, stripPrivate, compress, buildMask, atomColumns, regressorColumns, expandTerm, interactionColumns, needCol, keyAt, splitTop, prepare, groupKeys, unitMean, gammaQ, jacobiEigen, hacMeat, hacOf, hacInfo, autoLag, sortedLevels },
};
