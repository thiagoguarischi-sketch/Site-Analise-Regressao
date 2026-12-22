"""Confere regressões e séries do site contra statsmodels, scikit-learn, scipy e arch.
Uso: pip install statsmodels scikit-learn scipy arch; python basico_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, statsmodels.api as sm
from scipy import stats
from scipy.optimize import linprog
from sklearn.linear_model import Lasso, Ridge
from statsmodels.stats.diagnostic import het_breuschpagan
from statsmodels.stats.outliers_influence import OLSInfluence, variance_inflation_factor
from statsmodels.tsa.api import VAR
from statsmodels.tsa.arima.model import ARIMA
from arch import arch_model
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
r = np.random.default_rng(3); n = 120
x = r.uniform(10, 90, n).round(2); y = (5 + .8 * x + r.normal(0, 6, n)).round(3); x2 = r.normal(50, 10, n); x3 = r.normal(0, 1, n)
hx = r.uniform(0, 100, 200); hy = 20 + .5 * hx + (1 + .1 * hx) * r.standard_t(4, 200)
def arma(p, t, m, c=0):
    e = r.normal(0, 1, m + 100); w = np.zeros(m + 100)
    for i in range(2, m + 100): w[i] = sum(a * w[i-1-j] for j, a in enumerate(p)) + e[i] + sum(b * e[i-1-j] for j, b in enumerate(t))
    return c + w[100:]
h, g = 1., []
for i in range(1200):
    e = np.sqrt(h) * r.normal(); g.append(e); h = .05 + .15 * e * e + .8 * h
g = np.array(g[200:]); V = np.zeros((160, 2)); A = np.array([[.5, .2], [0, .4]])
for i in range(1, 160): V[i] = [1, 2] + A @ V[i-1] + r.normal(0, 1, 2)
D = dict(x=x, y=y, x2=x2, x3=x3, ano=1990 + np.arange(n) * .25, mini=x * 1e-4, hx=hx, hy=hy, g=g, V=V, ar=arma([.6], [], 150, 100), ma=arma([], [.7], 150, 50), rw=200 + np.cumsum(arma([.4], [.3], 200)))
orders = [('ar', 1, 0, 0), ('ar', 2, 0, 1), ('ma', 0, 0, 1), ('rw', 1, 1, 1), ('rw', 0, 1, 1), ('rw', 2, 1, 0)]
json.dump({**{k: v.tolist() for k, v in D.items()}, 'arima': orders}, open('basico_in.json', 'w'))
subprocess.run(['node', 'basico_gen.js'], check=True); o = json.load(open('basico_out.json')); bad = 0
def chk(name, a, b, tol):
    global bad
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); d = np.max(np.abs(a - b) / np.maximum(1e-8, np.maximum(np.abs(b), tol if tol > 1e-6 else 0)))
    ok = d <= tol; bad += not ok; print(f"{'ok ' if ok else 'ERRO'} {name:34s} dif. relativa {d:.1e}")
def ols(name, a, X):
    m = sm.OLS(y, X).fit(); ci = m.conf_int(); inf = OLSInfluence(m)
    if 'beta' in a: b, se, p, lo, hi = a['beta'], a['se_beta'], a['p_beta'], a['ci_lo'], a['ci_hi']
    else: b, se, p = [a['b0'], a['b1']], [a['se_b0'], a['se_b1']], [a['p_b0'], a['p_b1']]; lo, hi = [np.array(b) + s * a['t95'] * np.array(se) for s in (-1, 1)]
    chk(name + ' coef./EP/IC', [b, se, lo, hi], [m.params, m.bse, ci[:, 0], ci[:, 1]], 1e-8); chk(name + ' p-valores t e F', [*p, a['pF']], [*m.pvalues, m.f_pvalue], 1e-7)
    chk(name + ' resíduo padr./alavancagem', [a['resid_std'], a['hi']], [inf.resid_studentized_internal, inf.hat_matrix_diag], 1e-7)
    if 'cooks_d' in a: chk(name + ' Cook/BP/Shapiro', [*a['cooks_d'], a['bp']['p'], a['sw']['W']], [*inf.cooks_distance[0], het_breuschpagan(m.resid, X)[1], stats.shapiro(m.resid)[0]], 1e-6)
ols('linear', o['lin'], sm.add_constant(x)); Xm = sm.add_constant(np.c_[x, x2, x3]); ols('múltipla', o['mul'], Xm)
chk('múltipla VIF', o['mul']['vif'], [variance_inflation_factor(Xm, i) for i in (1, 2, 3)], 1e-9); print('ok ' if o['col'] is None else 'ERRO', 'colinearidade perfeita recusada'); bad += o['col'] is not None
for k in ('x', 'ano', 'mini'):
    for d in (2, 3, 5):
        a = o[f'poli_{k}_{d}']; z = D[k]; u = (z - a['center']) / a['scale']; m = sm.OLS(y, np.vander(u, d + 1, increasing=True)).fit()
        chk(f'polinomial {k} grau {d}', [*a['yhat'], a['r2'], a['se'], a['pF'], *a['betaU']], [*m.fittedvalues, m.rsquared, m.mse_resid ** .5, m.f_pvalue, *m.params], 1e-7)
for t, a in o['quant'].items():
    T, N = float(t), len(hx); L = linprog(np.r_[0, 0, np.full(N, T), np.full(N, 1 - T)] / N, A_eq=np.c_[np.ones(N), hx, np.eye(N), -np.eye(N)], b_eq=hy, bounds=[(None, None)] * 2 + [(0, None)] * (2 * N))
    chk(f'quantílica {t}', [a['b0'], a['b1'], a['pinballLoss']], [*L.x[:2], L.fun], 1e-7)
zx, zy = (x - x.mean()) / x.std(), (y - y.mean()) / y.std(); k = y.std() / x.std()
chk('ridge', o['ridge']['b1'], Ridge(alpha=7).fit(zx[:, None], zy).coef_ * k, 1e-9); chk('lasso', o['lasso']['b1'], Lasso(alpha=.15, tol=1e-14).fit(zx[:, None], zy).coef_ * k, 1e-9)
for s, p, d, q in orders:
    a = o[f'arima_{s}_{p}{d}{q}']; m = ARIMA(D[s], order=(p, d, q)).fit(method_kwargs=dict(maxiter=500)); f = m.get_forecast(6); ci = f.conf_int()
    chk(f'ARIMA({p},{d},{q}) veros./AIC/BIC', [a['ll'], a['aic'], a['bic']], [m.llf, m.aic, m.bic], 1e-5); chk(f'ARIMA({p},{d},{q}) previsão e IC', [a['forecastY'], a['ciLower'], a['ciUpper']], [f.predicted_mean, ci[:, 0], ci[:, 1]], 1e-3)
a = o['garch']; m = arch_model(g, mean='Constant', vol='GARCH', p=1, q=1).fit(disp='off')
chk('GARCH α, β, veros. (início difere)', [a['alpha'], a['beta'], a['ll']], [*m.params.values[2:], m.loglikelihood], .05)
a = o['var']; m = VAR(V).fit(2); chk('VAR coef./AIC/BIC/previsão', [*np.ravel(a['A']), *a['cVec'], a['aic'], a['bic'], *np.ravel(a['forecast'])], [*m.coefs.ravel(), *m.intercept, m.aic, m.bic, *m.forecast(V[-2:], 3).ravel()], 1e-8)
for c in a['granger']: chk(f"Granger F {c['from']}→{c['to']}", c['fStat'], m.test_causality(c['to'], c['from']).test_statistic, 1e-8)
z = np.array(o['dist']); chk('t e F: quantil e p-valor', z[:, 2:], np.c_[stats.t.ppf(z[:, 0], z[:, 1]), 2 * stats.t.sf(1.7, z[:, 1]), stats.f.sf(2.3, 3, z[:, 1])], 1e-9)
os.remove('basico_in.json'); os.remove('basico_out.json'); print('\nTUDO OK' if not bad else f'\n{bad} DIFERENÇAS'); raise SystemExit(bool(bad))
