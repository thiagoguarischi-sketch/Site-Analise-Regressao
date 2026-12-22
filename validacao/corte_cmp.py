"""Confere a regressão descontínua do Slope com rdrobust e o teste de densidade com rddensity (pip install rdrobust rddensity). Uso: python corte_cmp.py"""
import io, json, os, subprocess, warnings
from contextlib import redirect_stdout
import numpy as np, pandas as pd
from rdrobust import rdrobust
from rddensity import rddensity
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const {estimateRD:g}=require('../server/compute/rd');const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,p])=>{try{return g({columns:d},p)}catch(e){return{error:e.message}}})))"
r = np.random.default_rng(4); n = 2000; x = r.normal(size=n) * 8 + 52; t = (x >= 50) * 1; u = (x - 50) / 10
d = pd.DataFrame(dict(x=x, y=1 + .6 * u - .4 * u ** 2 + .8 * t + .5 * r.normal(size=n) * (1 + .3 * abs(u)), z=u + r.normal(size=n), g=np.arange(n) % 60, xi=np.round(x)))
d['tr'] = (r.uniform(size=n) < .15 + .6 * t) * 1; d['yf'] = 1 + .6 * u + .9 * d.tr + .5 * r.normal(size=n); d['tp'] = t * (r.uniform(size=n) < .7); bad = 0
def run(**p):
    o = json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[{k: d[k].tolist() for k in d}, p]]), capture_output=True, text=True, check=True).stdout)[0]
    if 'error' in o: print('VER', p, o['error'])
    return o
def chk(nome, a, b, tol):
    global bad
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); dif = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-8)) if a.shape == b.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:58} dif. {dif:.1e}')
KN = dict(triangular='tri', epanechnikov='epa', uniforme='uni')
def comp(nome, tol=1e-7, **p):
    kw = dict(c=p.get('cutoff'), kernel=KN[p.get('kernel', 'triangular')], p=int(p.get('p', 1)))
    if p.get('fuzzy'): kw['fuzzy'] = d[p['fuzzy']]
    if p.get('cluster'): kw['cluster'] = d[p['cluster']]
    if p.get('h'): kw['h'] = p['h']
    with redirect_stdout(io.StringIO()): m = rdrobust(d[p['y']], d[p['x']], **kw)
    o = run(**p)
    if 'error' in o: global bad; bad += 1; return
    chk(nome + ': janelas', [o['h'], o['b']], m.bws.iloc[:, 0], tol); chk(nome + ': efeito e erros-padrão', [o['conv']['est'], o['conv']['se'], o['rob']['est'], o['rob']['se'], o['rob']['p']], [m.coef.iloc[0, 0], m.se.iloc[0, 0], m.coef.iloc[1, 0], m.se.iloc[2, 0], m.pv.iloc[2, 0]], tol * 10)
    if p.get('fuzzy'): chk(nome + ': 1º estágio', [o['first']['conv']['est'], o['first']['conv']['se'], o['first']['rob']['se']], [m.tau_T.iloc[0, 0], m.se_T.iloc[0, 0], m.se_T.iloc[2, 0]], tol * 10)
B = dict(y='y', x='x', cutoff=50); comp('nítido', **B); comp('epanechnikov', **B, kernel='epanechnikov'); comp('uniforme', **B, kernel='uniforme'); comp('quadrático', **B, p=2); comp('janela escolhida', **B, h=6); comp('cluster', **B, cluster='g')
F = dict(y='yf', x='x', cutoff=50); comp('difuso', **F, fuzzy='tr'); comp('difuso, um lado cumpre', **F, fuzzy='tp'); comp('difuso com cluster', **F, fuzzy='tr', cluster='g'); comp('valores repetidos', y='y', x='xi', cutoff=50)
a, b = run(**B), run(y='y', x='x', cutoff=50, side='below'); chk('tratado abaixo do corte: sinal trocado', -b['conv']['est'], a['conv']['est'], 1e-6)
for v in ('x', 'xi'):
    with redirect_stdout(io.StringIO()): m = rddensity(d[v].values, c=50)
    o = run(y='y', x=v, cutoff=50)['density']; chk(f'densidade ({v}): janelas', o['h'], [m.h['left'], m.h['right']], 1e-6); chk(f'densidade ({v}): t e p', [o['t'], o['p']], [m.test['t_jk'], m.test['p_jk']], 1e-6)
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
