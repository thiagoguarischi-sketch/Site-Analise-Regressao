// Roda os motores do site sobre real.json (gerado por real_r.R) e grava a saída. Chamado por real_cmp.py
const fs = require('fs'), C = require('path').join(__dirname, '..', 'server', 'compute') + '/', q = f => require(C + f);
const [, , ent, sai] = process.argv, L = JSON.parse(fs.readFileSync(ent)), tQ = q('statistics').tQ;
const F = {
  logistica: ({ dados: d, p }) => { const { devResid, ...r } = q('logistic').computeLogistic(p.x.map(v => d[v]), d[p.y]); return { ...r, devResid }; },
  polinomial: ({ dados: d, p, ref }) => { const r = q('polynomial').computePolynomial(d.x, d.y, p.g), u = Array.from({ length: p.g + 1 }, (_, j) => ((ref.novo - r.center) / r.scale) ** j); let v = 0; u.forEach((a, i) => u.forEach((b, j) => { v += a * r.Uinv[i][j] * b; })); const y = u.reduce((s, a, j) => s + a * r.betaU[j], 0), h = tQ(.975, r.df_resid) * r.se * Math.sqrt(1 + v); return { ...r, prev: [y, y - h, y + h] }; },
  quantilica: ({ dados: d, p }) => q('quantile').computeAllQuantiles(d.x, d.y, p.taus),
  arima: ({ dados: d, p: { o } }) => q('sarima').sarimaCompute(d.y, { p: o[0], d: o[1], q: o[2], P: o[3], D: o[4], Q: o[5], s: o[6] }, 8),
  var: ({ dados: d, p }) => { const k = Object.keys(d); return q('timeSeries').varCompute(d[k[0]].map((_, i) => k.map(c => d[c][i])), [], p.p, 1); },
  garch: ({ dados: d }) => q('timeSeries').garchCompute(d.y, 5),
  painel: ({ dados: d, p }) => q('panel').estimate({ columns: d }, p), re: ({ dados: d, p }) => q('re').estimateRE({ columns: d }, p), iv: ({ dados: d, p }) => q('iv').estimateIV({ columns: d }, p),
  glm: ({ dados: d, p }) => q('glm').estimateGLM({ columns: d }, p), gmm: ({ dados: d, p }) => q('gmm').estimateGMM({ columns: d }, p), match: ({ dados: d, p }) => q('match').estimateMatch({ columns: d }, p),
};
fs.writeFileSync(sai, JSON.stringify(L.map(c => { try { return F[c.mod](c); } catch (e) { return { erro: e.message }; } })));
