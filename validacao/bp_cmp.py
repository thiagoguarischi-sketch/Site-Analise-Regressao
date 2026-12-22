# Compara qui-quadrado (scipy) e Breusch-Pagan (statsmodels) com o site. Uso: python validacao/bp_cmp.py
import json, os, subprocess, numpy as np, statsmodels.api as sm
from scipy import stats
from statsmodels.stats.diagnostic import het_breuschpagan
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); g = np.random.default_rng(3)
ch = [[float(x), k] for k in (1, 2, 5, 20, 60) for x in (0, 1e-6, .01, .5, 1, 2, 3.84, 10, 30, 60, 100, 250, 300, 400, 900, 5000)]
D = []
for n, h in ((30, 0), (200, .3), (5000, 0), (5000, 1)):
    X = np.abs(g.standard_normal((3, n))) + .1; D.append(dict(Xs=X.tolist(), Y=(1 + X.sum(0) + g.standard_normal(n) * X[0] ** h).tolist()))
js = '''const d=JSON.parse(require('fs').readFileSync(0)),s=require(process.argv[1]+'/server/compute/statistics.js'),l=require(process.argv[1]+'/server/compute/linear.js');
console.log(JSON.stringify({c:d.ch.map(([x,k])=>1-s.chiCDF(x,k)),s:d.D.map(q=>l.compute(q.Xs[0],q.Y).bp),m:d.D.map(q=>l.computeMultiple(q.Xs,q.Y).bp)}))'''
o = json.loads(subprocess.run(['node', '-e', js, R], input=json.dumps(dict(ch=ch, D=D)), capture_output=True, text=True, check=True).stdout)
print('qui-quadrado: erro máx =', max(abs(a - stats.chi2.sf(x, k)) for a, (x, k) in zip(o['c'], ch)))
for nm, f in (('s', lambda q: np.array(q['Xs'][:1])), ('m', lambda q: np.array(q['Xs']))):
    for r, q in zip(o[nm], D):
        X = sm.add_constant(f(q).T); b = het_breuschpagan(sm.OLS(q['Y'], X).fit().resid, X)
        print({'s': 'simples ', 'm': 'múltipla'}[nm], f"n={len(q['Y'])} LM site={r['stat']:.4f} ref={b[0]:.4f} | p site={r['p']:.4g} ref={b[1]:.4g}")
