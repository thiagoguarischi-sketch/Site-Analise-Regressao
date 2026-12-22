// Roda os motores básicos do site sobre basico_in.json e grava basico_out.json (chamado por basico_cmp.py)
const fs = require('fs'), path = require('path');
const C = path.join(__dirname, '..', 'server', 'compute');
const L = require(C + '/linear'), P = require(C + '/polynomial'), Q = require(C + '/quantile'), R = require(C + '/regularized'), T = require(C + '/timeSeries'), S = require(C + '/statistics'), SA = require(C + '/sarima');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'basico_in.json')));
const o = { lin: L.compute(D.x, D.y), mul: L.computeMultiple([D.x, D.x2, D.x3], D.y), col: L.computeMultiple([D.x, D.x.map(v => v * 0.3 + 1.7)], D.y) };
for (const k of ['x', 'ano', 'mini']) for (const d of [2, 3, 5]) o[`poli_${k}_${d}`] = P.computePolynomial(D[k], D.y, d);
o.quant = Q.computeAllQuantiles(D.hx, D.hy, [0.05, 0.1, 0.25, 0.5, 0.75, 0.9]);
o.ridge = R.computeRidge(D.x, D.y, 7); o.lasso = R.computeLasso(D.x, D.y, 0.3);
for (const [n, p, d, q] of D.arima) o[`arima_${n}_${p}${d}${q}`] = SA.sarimaCompute(D[n], { p, d, q }, 6);
o.garch = T.garchCompute(D.g, 3); o.var = T.varCompute(D.V, [], 2, 3);
o.dist = [1, 2, 5, 8, 21, 118, 4999].flatMap(d => [0.9, 0.975, 0.995].map(p => [p, d, S.tQ(p, d), S.tP2(1.7, d), S.fSF(2.3, 3, d)]));
fs.writeFileSync(path.join(__dirname, 'basico_out.json'), JSON.stringify(o));
