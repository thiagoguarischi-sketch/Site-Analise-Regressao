// Gera casos simulados e os resultados do site. Uso: node validacao/cred_gen.js && python validacao/cred_cmp.py
const fs = require('fs'), path = require('path');
const { fitPD } = require('../server/compute/credit');
const { computeLogistic } = require('../server/compute/logistic');
let s = 11; const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
const g = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
const cases = [];
for (const [n, b0, rho] of [[800, -1, 0], [2000, -3, 0.9], [5000, -4.5, 0.9], [3000, -2.5, 0.3]]) {
  const x1 = [], x2 = [], c = [], y = [];
  for (let i = 0; i < n; i++) {
    const a = g(), b = rho * a + Math.sqrt(1 - rho * rho) * g(), q = 'ABC'[Math.floor(u() * u() * 3)];
    x1.push(+(1000 + 300 * a).toFixed(1)); x2.push(+b.toFixed(4)); c.push(q);
    y.push(u() < 1 / (1 + Math.exp(-(b0 + 1.2 * a - 0.8 * b + (q === 'C' ? 0.7 : 0)))) ? 1 : 0);
  }
  const columns = [{ name: 'y', type: 'num', values: y }, { name: 'x1', type: 'num', values: x1 }, { name: 'x2', type: 'num', values: x2 }, { name: 'c', type: 'cat', values: c }];
  cases.push({ columns, res: fitPD({ columns }, { target: 'y', event: '1', vars: ['x1', 'x2', 'c'], testFrac: 0.3, seed: 42 }) });
}
const D = [[25, 3.5, 8, 1], [45, 8.2, 3, 0], [32, 5.1, 12, 1], [28, 4, 15, 1], [55, 12, 2, 0], [38, 6.5, 9, 1], [22, 2.8, 20, 1], [60, 15, 1, 0], [35, 5.8, 11, 1], [48, 9.5, 4, 0]];
const f = computeLogistic([0, 1, 2].map(j => D.map(d => d[j])), D.map(d => d[3]));
fs.writeFileSync(path.join(__dirname, 'cred_js.json'), JSON.stringify({ cases, firth: { D, beta: f.beta, method: f.method, converged: f.converged } }));
