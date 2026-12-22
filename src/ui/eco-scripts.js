// Gera scripts reprodutíveis (Stata e R) a partir das fórmulas dos modelos do Slope.
// Funções puras: sem DOM. Convenções de EP do Slope = reghdfe / fixest (ssc "nested").

function splitTop(s, ch) {
  const out = []; let d = 0, cur = '';
  for (const c of s) {
    if (c === '(') d++; else if (c === ')') d--;
    if (c === ch && d === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}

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
  const list = (s) => (!s || s === '0') ? [] : splitTop(s, '+').map((x) => x.trim()).filter(Boolean);
  return { dep, exog, iv, noint, fe: list(parts[1]), cluster: list(parts[2]) };
}

/* ───────────── Stata ───────────── */
function stataAtom(a, types, gens) {
  a = a.trim();
  let m = a.match(/^I\((.*)\)$/); if (m) a = m[1].trim();
  // i.x não aceita texto no Stata: cria código numérico na mesma ordem alfabética
  const cat = (v) => { if (!(types && types[v] === 'cat')) return { s: `i.${v}`, cont: false }; gens.set(`${v}_c`, `=group(${v})`); return { s: `i.${v}_c`, cont: false }; };
  if ((m = a.match(/^i\.([A-Za-z_]\w*)$/)) || (m = a.match(/^(?:factor|C)\(\s*([A-Za-z_]\w*)\s*\)$/))) return cat(m[1]);
  if ((m = a.match(/^(log|ln|sqrt|sq|exp)\(\s*([A-Za-z_]\w*)\s*\)$/))) {
    const fn = m[1] === 'log' ? 'ln' : m[1], nm = `${fn === 'sq' ? 'sq' : fn}_${m[2]}`;
    const expr = fn === 'sq' ? `${m[2]}^2` : `${fn}(${m[2]})`;
    gens.set(nm, expr); return { s: nm, cont: true };
  }
  if ((m = a.match(/^([A-Za-z_]\w*)\s*\^\s*(\d+)$/))) { const nm = `${m[1]}_p${m[2]}`; gens.set(nm, `${m[1]}^${m[2]}`); return { s: nm, cont: true }; }
  if (/^[A-Za-z_]\w*$/.test(a)) return types && types[a] === 'cat' ? cat(a) : { s: a, cont: true };
  return { s: a, cont: true };
}
function stataTerm(term, types, gens) {
  const stars = splitTop(term, '*').map((x) => x.trim());
  const one = (t) => splitTop(t, ':').map((x) => stataAtom(x, types, gens)).map((x, _, arr) => (arr.length > 1 ? (x.cont ? `c.${x.s}` : x.s) : x.s)).join('#');
  if (stars.length > 1) return stars.map((s) => splitTop(s, ':').map((x) => stataAtom(x, types, gens)).map((x) => (x.cont ? `c.${x.s}` : x.s)).join('#')).join('##');
  return one(term);
}

export function stataCode(models, types, dataFile = 'dados.csv') {
  const L = []; const stored = [];
  L.push('* Script gerado pelo Slope — reprodução das estimações', '* Requer: ssc install reghdfe ftools ivreg2 ivreghdfe estout', '', `import delimited "${dataFile}", clear delimiter(",") varnames(1) case(preserve)`, '');
  models.forEach((md, k) => {
    let spec;
    try { spec = parseSpec(md.formula); } catch (_) { L.push(`* (${k + 1}) ${md.name || ''}: modelo sem fórmula reproduzível (${md.formula}).`, ''); return; }
    const gens = new Map();
    const exog = spec.exog.map((t) => stataTerm(t, types, gens));
    const endo = spec.iv.endo.map((t) => stataTerm(t, types, gens));
    const inst = spec.iv.inst.map((t) => stataTerm(t, types, gens));
    const dep = stataTerm(spec.dep, types, gens);
    const code = (v) => { if (!(types && types[v] === 'cat')) return v; gens.set(`${v}_c`, `=group(${v})`); return `${v}_c`; };
    spec.fe = spec.fe.map(code); spec.cluster = spec.cluster.map(code);
    L.push(`* (${k + 1}) ${md.name && md.name !== `(${k + 1})` ? md.name + ' — ' : ''}${md.formula}`);
    for (const [nm, ex] of gens) L.push(`capture drop ${nm}`, ex[0] === '=' ? `egen ${nm} = ${ex.slice(1)}` : `gen ${nm} = ${ex}`);
    const isIV = endo.length > 0, hasFE = spec.fe.length > 0, cl = spec.cluster;
    const se = cl.length ? `cluster(${cl.join(' ')})` : (md.se_type === 'hc1' ? 'robust' : '');
    const nocons = spec.noint && !hasFE ? ' noconstant' : '';
    let cmd;
    if (isIV) {
      const core = `${dep} ${exog.join(' ')} (${endo.join(' ')} = ${inst.join(' ')})`;
      cmd = hasFE ? `ivreghdfe ${core}, absorb(${spec.fe.join(' ')}) small${se ? ' ' + se : ''}`
        : `ivreg2 ${core}, small${se ? ' ' + se : ''}${nocons}`;
    } else if (hasFE) {
      cmd = `reghdfe ${dep} ${exog.join(' ')}, absorb(${spec.fe.join(' ')})${se ? ' vce(' + (cl.length ? 'cluster ' + cl.join(' ') : 'robust') + ')' : ''}`;
    } else if (cl.length === 2) {
      cmd = `reghdfe ${dep} ${exog.join(' ')}, noabsorb vce(cluster ${cl.join(' ')})`;
    } else {
      cmd = `regress ${dep} ${exog.join(' ')}${se || nocons ? ',' : ''}${se ? ' vce(' + (cl.length ? 'cluster ' + cl.join(' ') : 'robust') + ')' : ''}${nocons}`;
    }
    L.push(cmd.replace(/\s+/g, ' ').replace(/ ,/g, ','), `estimates store m${k + 1}`, ''); stored.push('m' + (k + 1));
  });
  if (stored.length > 1) L.push(`esttab ${stored.join(' ')}, se star(* 0.10 ** 0.05 *** 0.01) b(4) se(4) r2 ar2 obslast`);
  return L.join('\r\n') + '\r\n';
}

/* ───────────── R (fixest) ───────────── */
function rTerm(t) {
  return t.trim()
    .replace(/\bln\(/g, 'log(')
    .replace(/\bsq\(\s*([A-Za-z_]\w*)\s*\)/g, 'I($1^2)')
    .replace(/(^|[^\w.(])([A-Za-z_]\w*)\s*\^\s*(\d+)/g, (m0, pre, v, p) => (/^I\(/.test(t.trim()) ? m0 : `${pre}I(${v}^${p})`))
    .replace(/(^|[^\w.])i\.([A-Za-z_]\w*)/g, '$1factor($2)');
}
export function rCode(models, dataFile = 'dados.csv') {
  const L = ['# Script gerado pelo Slope — reprodução das estimações', '# install.packages(c("fixest", "modelsummary"))', 'library(fixest)', '', `df <- read.csv("${dataFile}", stringsAsFactors = FALSE)`, ''];
  const names = [];
  models.forEach((md, k) => {
    let spec;
    try { spec = parseSpec(md.formula); } catch (_) { L.push(`# (${k + 1}) ${md.name || ''}: modelo sem fórmula reproduzível (${md.formula}).`, ''); return; }
    const exog = spec.exog.map(rTerm);
    const rhs = (exog.length ? exog.join(' + ') : '1') + (spec.noint && !spec.fe.length ? ' - 1' : '');
    const iv = spec.iv.endo.length ? `${spec.iv.endo.map(rTerm).join(' + ')} ~ ${spec.iv.inst.map(rTerm).join(' + ')}` : '';
    let f = `${rTerm(spec.dep)} ~ ${rhs}`;
    if (spec.fe.length || iv) f += ` | ${spec.fe.length ? spec.fe.join(' + ') : '0'}`;
    if (iv) f += ` | ${iv}`;
    const vc = spec.cluster.length ? `~${spec.cluster.join(' + ')}` : (md.se_type === 'hc1' ? '"hetero"' : '"iid"');
    L.push(`# (${k + 1}) ${md.name && md.name !== `(${k + 1})` ? md.name + ' — ' : ''}${md.formula}`, `m${k + 1} <- feols(${f}, data = df, vcov = ${vc})`, '');
    names.push(`m${k + 1}`);
  });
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
