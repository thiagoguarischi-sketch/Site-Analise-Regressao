# Reimplementa WoE, IV, regressão, pontos, rating e PSI a partir das faixas do site (pandas, statsmodels, scikit-learn).
import json, os, numpy as np, pandas as pd, statsmodels.api as sm
from sklearn.metrics import roc_auc_score
J = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'score_js.json')))
W = {}
def chk(k, a, b): W[k] = max(W.get(k, 0), float(np.max(np.abs(np.asarray(a, float) - np.asarray(b, float)))))
try: from optbinning import OptimalBinning
except ImportError: OptimalBinning = None
for c in J:
    r = c['res']; p = r['params']; d = pd.DataFrame({k['name']: k['values'] for k in c['columns']}).iloc[r['rows']].reset_index(drop=True)
    te = np.array(r['isTest']) == 1; y = d['y'].to_numpy(); T = d[~te]; yt = y[~te]; G, B = (yt == 0).sum(), (yt == 1).sum(); X = {}; idx = {}
    for v in r['vars']:
        x = d[v['name']]; b = np.full(len(x), -1)
        for i, q in enumerate(v['bins']):
            if q.get('missing'): m = x.isna()
            elif v['type'] == 'cat': m = x.isin(q['levels'])
            else: m = (x > (-np.inf if q['lo'] is None else q['lo'])) & (x <= (np.inf if q['hi'] is None else q['hi']))
            b[m.to_numpy()] = i
        t = pd.crosstab(b[~te], yt).to_numpy(float).copy(); z = (t == 0).any(1); t[z] += .5
        pg, pb = t[:, 0] / G, t[:, 1] / B; w = np.log(pg / pb)
        chk('WoE', [q['woe'] for q in v['bins']], w); chk('IV', v['iv'], ((pg - pb) * w).sum()); idx[v['name']] = b; X[v['name']] = np.where(b < 0, 0, w[b])
        if p['monotonic'] and v['type'] == 'num':
            q = np.array([k['rate'] for k in v['bins'] if not k.get('missing')]); assert (np.diff(q) > 0).all() or (np.diff(q) < 0).all()
        if not v['manual']: assert all(k['n'] >= .05 * len(yt) for k in v['bins'] if not k.get('missing')) and len(v['bins']) <= p['maxBins'] + 1
        if OptimalBinning and v['cuts']:
            o = OptimalBinning(dtype='numerical', user_splits=np.nextafter(v['cuts'], np.inf), user_splits_fixed=[True] * len(v['cuts']), min_bin_size=.001, max_n_bins=20, monotonic_trend=None).fit(T[v['name']].to_numpy(float), yt)
            tab = o.binning_table; tab.build(); chk('IV optbinning', v['iv'], tab.iv)
    U = [v for v in r['vars'] if v['used']]; assert all(v['iv'] >= p['minIV'] for v in U)
    M = np.column_stack([X[v['name']] for v in U]); m = sm.Logit(yt, sm.add_constant(M[~te])).fit(disp=0, method='newton', tol=1e-13)
    chk('beta', [r['intercept']] + [v['beta'] for v in U], m.params); chk('p-valor', [v['p'] for v in U], m.pvalues[1:])
    f = p['pdo'] / np.log(2); o = p['baseScore'] - f * np.log(p['baseOdds']); k = len(U); s = np.zeros(len(d))
    for j, v in enumerate(U):
        pt = lambda w: np.floor(-(m.params[j + 1] * w + m.params[0] / k) * f + o / k + .5)
        chk('pontos', [q['points'] for q in v['bins']], [pt(q['woe']) for q in v['bins']]); s += pt(X[v['name']])
    chk('escore', r['score'], s); chk('PD', r['pd'], 1 / (1 + np.exp((s - o) / f)))
    chk('erro de arredondamento (pontos)', s, o - f * (m.params[0] + M @ m.params[1:]))
    for nm, mk in (('train', ~te), ('test', te)): chk('AUC', r[nm]['auc'], roc_auc_score(y[mk], -s[mk]))
    g = np.array([next((i for i, q in enumerate(r['ratingCuts']) if e >= q), len(r['ratingCuts'])) for e in s]); assert list(r['grade']) == ['ABCDEFGHIJ'[i] for i in g]
    a, b = [np.maximum(np.bincount(g[mk], minlength=len(r['ratings'])) / mk.sum(), 1e-4) for mk in (~te, te)]; chk('PSI', r['psi'], ((b - a) * np.log(b / a)).sum())
    print([(v['name'], round(v['iv'], 3), v['used'], [q['points'] for q in v['bins']] if v['used'] else '') for v in r['vars']], 'AUC teste', round(r['test']['auc'], 3), r['warnings'])
for k, v in W.items(): print(f'{k:34s} diferença absoluta máx = {v:.1e}')
