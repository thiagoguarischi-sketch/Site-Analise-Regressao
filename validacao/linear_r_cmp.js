// Confere a regressão linear do site com o R (lm, confint, predict, shapiro.test...) em dados reais, pela rota da API.
// Uso: cd server && npm ci; cd ..; node validacao/linear_r_cmp.js  (precisa do R instalado)
const { execFileSync } = require('child_process'), path = require('path'), S = path.join(__dirname, '..', 'server');
const pass = (q, r, n) => n();
const stub = (f, e) => { const id = require.resolve(path.join(S, f)); require.cache[id] = { id, filename: id, loaded: true, exports: e }; };
stub('middleware/auth.js', { requireAuth: pass }); stub('middleware/limite.js', () => pass);
const express = require(require.resolve('express', { paths: [S] })), app = express();
app.use(express.json({ limit: '5mb' })); app.use('/c', require(path.join(S, 'routes', 'compute')));
const R = JSON.parse(execFileSync('Rscript', [path.join(__dirname, 'linear_r.R')], { maxBuffer: 1e9 }));
const d = (a, b, abs = 1e-12) => Math.max(...[a].flat().map((v, i) => { const w = [b].flat()[i]; return typeof v !== 'number' || Number.isNaN(v) ? Infinity : Math.abs(v - w) <= abs ? 0 : Math.abs(v - w) / Math.abs(w); }));
const srv = app.listen(0, async () => {
  const url = `http://127.0.0.1:${srv.address().port}/c/analyze`; let bad = 0, tests = 0;
  const call = async (tipo, dados, params = {}) => { const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'x' }, body: JSON.stringify({ tipo, dados, params }) })).json(); if (!r.result) throw new Error(tipo + ': ' + JSON.stringify(r).slice(0, 200)); return r.result; };
  for (const [nome, c] of Object.entries(R)) for (const modo of c.X.length === 1 ? ['linear', 'multiple'] : ['multiple']) {
    const a = await call(modo, modo === 'linear' ? { xs: c.X[0], ys: c.y } : { Xs: c.X, Y: c.y }), L = modo === 'linear';
    const b = L ? [a.b0, a.b1] : a.beta, se = L ? [a.se_b0, a.se_b1] : a.se_beta, k = c.X.length;
    const lo = L ? b.map((v, i) => v - a.t95 * se[i]) : a.ci_lo, hi = L ? b.map((v, i) => v + a.t95 * se[i]) : a.ci_hi;
    const pred = conf => (L ? call('linear_pred', {}, { xNew: c.novo[0], conf, b0: a.b0, b1: a.b1, se: a.se, n: a.n, xm: a.xm, Sxx: a.Sxx }) : call('multiple_pred', {}, { xVals: c.novo, conf, beta: a.beta, se: a.se, df_resid: a.df_resid, XtXinv: a.XtXinv }));
    const p95 = await pred(.95), p90 = await pred(.9), p99 = await pred(.99), ys = Math.max(...c.y.map(Math.abs));
    const t = { coef: d(b, c.beta, 0), EP: d(se, c.se, 0), t: d(L ? [a.t_b0, a.t_b1] : a.t_beta, c.t), p: d(L ? [a.p_b0, a.p_b1] : a.p_beta, c.p, 1e-300), IC: d(b.flatMap((_, i) => [lo[i], hi[i]]), c.ci),
      R2: d([a.r2, a.r2adj], c.r2), sigma: d(a.se, c.sigma, 0), F: d([a.Fstat, a.pF], c.F, 1e-300), alav: d(a.hi, c.hat), rstd: d(a.resid_std, c.rstd, 1e-9), cook: d(a.cooks_d, c.cook, 1e-11), resid: d(a.resid, c.resid, 1e-11 * ys),
      SW: d([a.sw.W, a.sw.p], c.sw), BP: d([a.bp.stat, a.bp.p], c.bp), DW: d(a.dw, c.dw), prev: d([p95.yhat, p95.icLo, p95.icHi, p95.yhat, p95.ipLo, p95.ipHi, p90.icLo, p90.icHi, p99.ipLo, p99.ipHi], [...c.conf95, ...c.prev95, ...c.conf90.slice(1), ...c.prev99.slice(1)], 1e-12 * ys) };
    if (!L) t.VIF = d(a.vif, c.vif); else if (c.curva.length === 2) t.curva = d([a.curve.t, a.curve.p], c.curva, 1e-300);
    const erros = Object.entries(t).filter(([q, v]) => !(v <= (q === 'SW' ? 1e-5 : 1e-7))), pior = Object.entries(t).sort((x, y) => y[1] - x[1])[0];
    tests += Object.keys(t).length; bad += erros.length;
    console.log(erros.length ? 'ERRO' : 'ok  ', `${nome} [${modo}]`.padEnd(36), `k=${k} n=${c.y.length}`.padEnd(13), 'pior:', pior[0], pior[1].toExponential(1), erros.map(([q, v]) => `${q}=${v.toExponential(1)}`).join(' '));
  }
  console.log(`\n${tests} grupos de resultados comparados; ${bad ? bad + ' DIFERENÇAS' : 'TUDO OK'}`); srv.close(); process.exit(bad ? 1 : 0);
});
