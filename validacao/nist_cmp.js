// Confere a regressão linear, múltipla e polinomial contra os valores certificados do NIST StRD.
// Uso: node validacao/nist_cmp.js
const D = require('./nist_dados.json'), L = require('../server/compute/linear'), P = require('../server/compute/polynomial');
let bad = 0;
// Casas significativas em comum com o certificado (critério do próprio NIST: LRE)
const lre = (a, b) => (a === b ? 15 : Math.min(15, -Math.log10(Math.abs(a - b) / (b === 0 ? 1 : Math.abs(b)))));
const min = (a, b) => Math.min(...a.map((v, i) => lre(v, b[i])));
function show(name, r, c, need) {
  if (!r) { bad++; return console.log('ERRO', name, 'recusado'); }
  const b = r.beta || [r.b0, r.b1], s = r.se_beta || [r.se_b0, r.se_b1], v = [min(b, c.beta), min(s, c.se), lre(r.r2, c.r2)];
  if (c.mse) v.push(lre(r.MSE, c.mse), lre(r.SSE, c.sse));
  const ok = Math.min(...v) >= need; bad += !ok;
  console.log(ok ? 'ok  ' : 'ERRO', name.padEnd(26), 'casas certas: coef', v[0].toFixed(1), '| EP', v[1].toFixed(1), '| R²', v[2].toFixed(1), ...(c.mse ? ['| MSE', v[3].toFixed(1), '| SSE', v[4].toFixed(1)] : []));
}
show('Norris (simples)', L.compute(D.Norris.X[0], D.Norris.y), D.Norris, 9);
show('Norris (múltipla, 1 X)', L.computeMultiple(D.Norris.X, D.Norris.y), D.Norris, 9);
show('Longley (6 X)', L.computeMultiple(D.Longley.X, D.Longley.y), D.Longley, 9);
for (const k of ['Wampler1', 'Wampler2', 'Wampler3', 'Wampler4', 'Filip']) {
  const c = D[k]; show(`${k} (polinomial ${c.grau})`, P.computePolynomial(c.x, c.y, c.grau), c, 6);
}
for (const k of ['Wampler3', 'Wampler4']) { const c = D[k]; show(`${k} (múltipla, 5 X)`, L.computeMultiple([1, 2, 3, 4, 5].map(j => c.x.map(x => x ** j)), c.y), c, 6); }
console.log(bad ? `\n${bad} DIFERENÇAS` : '\nTUDO OK'); process.exit(bad ? 1 : 0);
