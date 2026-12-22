"""Confere o que faltava: validação cruzada do Ridge e do Lasso, série clássica e logística com separação (Firth). Uso: python resto_cmp.py"""
import json, os, subprocess
import numpy as np, statsmodels.api as sm
from scipy.optimize import minimize
from sklearn.linear_model import Ridge, Lasso
from pmdarima.datasets import load_airpassengers
os.chdir(os.path.dirname(os.path.abspath(__file__))); g = json.load(open('nist_dados.json'))['Longley']; x, y = np.array(g['X'][1]), np.array(g['y']); a = np.asarray(load_airpassengers(), float); bad = 0
sx, sy = np.arange(1., 9), np.array([0, 0, 0, 0, 1, 1, 1, 1.])
J = "const q=JSON.parse(require('fs').readFileSync(0)),R=require('../server/compute/regularized'),T=require('../server/compute/timeSeries'),L=require('../server/compute/logistic');console.log(JSON.stringify({cv:R.crossValidate(q.x,q.y,.5),s:T.stCompute(q.a,12,6),f:L.computeLogistic([q.sx],q.sy)}))"
o = json.loads(subprocess.run(['node', '-e', J], input=json.dumps(dict(x=x.tolist(), y=y.tolist(), a=a.tolist(), sx=sx.tolist(), sy=sy.tolist())), capture_output=True, text=True, check=True).stdout)
def chk(n, u, v, tol):
    global bad
    d = np.max(np.abs(np.ravel(u) - np.ravel(v)) / np.maximum(1e-9, np.abs(np.ravel(v)))); ok = d < tol; bad += not ok; print('ok ' if ok else 'VER', f'{n:48} dif. {d:.1e}')
def cv(mk):
    e = []
    for i in range(len(x)):
        k = np.arange(len(x)) != i; X, Y = x[k], y[k]; m = mk().fit(((X - X.mean()) / X.std())[:, None], (Y - Y.mean()) / Y.std()); e.append(y[i] - (Y.mean() + Y.std() * m.predict([[(x[i] - X.mean()) / X.std()]])[0]))
    return np.sqrt(np.mean(np.square(e)))
chk('validação cruzada: MQO, Ridge e Lasso', [o['cv'][k] for k in ('ols', 'ridge', 'lasso')], [cv(lambda: Ridge(alpha=1e-13)), cv(lambda: Ridge(alpha=.5)), cv(lambda: Lasso(alpha=.25, tol=1e-14))], 1e-8)
t = np.arange(1, len(a) + 1); m = sm.OLS(a, sm.add_constant(t)).fit(); r = m.resid; s = np.array([r[i::12].mean() for i in range(12)]); s -= s.mean(); f = np.arange(145, 151)
chk('série clássica: tendência, sazonal e projeção', [o['s']['b0'], o['s']['b1'], *o['s']['seasonal'][:12], *o['s']['projValues']], [*m.params, *s, *(m.params[0] + m.params[1] * f + s[(f - 1) % 12])], 1e-8)
X = np.c_[np.ones(8), sx]; pen = lambda b: -(np.sum(sy * (X @ b) - np.logaddexp(0, X @ b)) + .5 * np.linalg.slogdet(X.T @ (X * (lambda p: p * (1 - p))(1 / (1 + np.exp(-X @ b)))[:, None]))[1])
q = minimize(pen, [0, 0], method='Nelder-Mead', options=dict(xatol=1e-10, fatol=1e-14, maxiter=5000)).x; chk('logística com separação (Firth)', o['f']['beta'], q, 1e-5)
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER'); raise SystemExit(bool(bad))
