// Uso: node validacao/score_gen.js && python validacao/score_cmp.py
const fs = require('fs'), path = require('path');
const { fitScorecard } = require('../server/compute/scorecard');
let s = 77; const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
const g = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
const cases = [];
for (const [n, b0, mis, extra] of [[2000, -2, 0, {}], [5000, -3, 0.1, { maxBins: 4, pdo: 30, baseOdds: 20 }], [8000, -1, 0.05, { maxBins: 7, monotonic: false, cuts: [{ name: 'x1', cuts: [900, 1000, 1200] }], ratingCuts: [520, 560] }]]) {
  const C = { y: [], x1: [], x2: [], ruido: [], c: [] };
  for (let i = 0; i < n; i++) {
    const a = g(), b = g(), k = Math.floor(u() * 6), q = 'ABCDEF'[k];
    C.y.push(u() < 1 / (1 + Math.exp(-(b0 + 0.9 * a - 0.6 * b + 0.25 * k))) ? 1 : 0);
    C.x1.push(u() < mis ? null : +(1000 + 300 * a).toFixed(1)); C.x2.push(Math.round(5 + 2 * b)); C.ruido.push(+g().toFixed(3)); C.c.push(q);
  }
  const columns = Object.keys(C).map(name => ({ name, type: name === 'c' ? 'cat' : 'num', values: C[name] }));
  cases.push({ columns, res: fitScorecard({ columns }, { target: 'y', event: '1', vars: ['x1', 'x2', 'ruido', 'c'], testFrac: 0.3, seed: 42, ...extra }) });
}
fs.writeFileSync(path.join(__dirname, 'score_js.json'), JSON.stringify(cases));
