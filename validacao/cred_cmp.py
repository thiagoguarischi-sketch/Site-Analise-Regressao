# Compara o motor de PD do site com statsmodels, scikit-learn e scipy.
import json, os, numpy as np, statsmodels.api as sm, scipy.optimize as so
from scipy import stats
from sklearn.metrics import roc_auc_score, roc_curve, brier_score_loss, log_loss
J = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cred_js.json')))
rel = lambda a, b: float(np.max(np.abs(np.asarray(a, float) - np.asarray(b, float)) / np.maximum(1e-12, np.abs(np.asarray(b, float)))))
def delong(y, p):
    a, b = p[y == 1], p[y == 0]
    M = (a[:, None] > b[None]) + .5 * (a[:, None] == b[None])
    return np.sqrt(M.mean(1).var(ddof=1) / len(a) + M.mean(0).var(ddof=1) / len(b))
worst = {}
def chk(k, a, b): worst[k] = max(worst.get(k, 0), rel(a, b))
for c in J['cases']:
    C = {k['name']: np.array(k['values']) for k in c['columns']}; r = c['res']; t = np.array(r['isTest']) == 1
    cols = [np.ones(len(t))]
    for q in r['coef'][1:]: cols.append(C[q['var']].astype(float) if 'level' not in q else (C[q['var']] == q['level']).astype(float))
    X = np.column_stack(cols); y = C['y'].astype(int)
    m = sm.Logit(y[~t], X[~t]).fit(disp=0, method='newton', tol=1e-14, maxiter=100)
    chk('beta', [q['b'] for q in r['coef']], m.params); chk('ep', [q['se'] for q in r['coef']], m.bse)
    chk('p', [q['p'] for q in r['coef']], m.pvalues); chk('LR', r['fit']['chi2'], m.llr); chk('LR p', r['fit']['p'], m.llr_pvalue)
    chk('McFadden', r['fit']['mcFadden'], m.prsquared); chk('AIC/BIC', [r['fit']['aic'], r['fit']['bic']], [m.aic, m.bic])
    p = m.predict(X); chk('PD', r['pd'], p)
    for nm, mk in (('train', ~t), ('test', t)):
        e, yy, pp = r[nm], y[mk], np.array(r['pd'])[mk]
        chk('AUC', e['auc'], roc_auc_score(yy, pp)); chk('EP DeLong', e['aucSe'], delong(yy, pp))
        f, tp, _ = roc_curve(yy, pp, drop_intermediate=False); chk('KS', e['ks'], (tp - f).max())
        chk('KS scipy', e['ks'], stats.ks_2samp(pp[yy == 1], pp[yy == 0]).statistic)
        chk('Brier', e['brier'], brier_score_loss(yy, pp)); chk('logloss', e['logloss'], log_loss(yy, pp))
        o = np.argsort(-pp, kind='stable'); edges = np.cumsum([0] + [b['n'] for b in e['bands']]); g = [o[a:b] for a, b in zip(edges, edges[1:])]
        hl = sum((yy[q].sum() - pp[q].sum()) ** 2 / (pp[q].sum() * (1 - pp[q].mean())) for q in g)
        chk('HL', e['hl']['stat'], hl); chk('HL p', e['hl']['p'], stats.chi2.sf(hl, len(g) - (2 if nm == 'train' else 0)))
F = J['firth']; D = np.array(F['D']); X = D[:, :3]; mu, sd = X.mean(0), X.std(0, ddof=1); Z = np.c_[np.ones(len(D)), (X - mu) / sd]; y = D[:, 3]
def obj(b):
    e = Z @ b; p = 1 / (1 + np.exp(-e)); return -(y @ e - np.logaddexp(0, e).sum() + .5 * np.linalg.slogdet(Z.T * (p * (1 - p)) @ Z)[1])
b = so.minimize(obj, np.zeros(4), method='Nelder-Mead', options=dict(maxiter=40000, maxfev=40000, xatol=1e-10, fatol=1e-14)).x
chk('Firth', F['beta'][1:], b[1:] / sd); assert F['method'] == 'firth' and F['converged']
for k, v in worst.items(): print(f'{k:10s} diferença relativa máx = {v:.1e}')
print([(c['res']['n'], c['res']['events'], round(c['res']['test']['auc'], 3), c['res']['warnings']) for c in J['cases']])
