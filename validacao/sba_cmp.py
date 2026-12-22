# Roda o módulo na amostra real da SBA com validação por período e confere em statsmodels e scikit-learn.
import json, os, subprocess, numpy as np, pandas as pd, statsmodels.api as sm
from sklearn.metrics import roc_auc_score
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = next(p for p in (R + '/Site RL/dados/sba_amostra.csv', R + '/dados/sba_amostra.csv') if os.path.exists(p))
D = pd.read_csv(F, sep=';', decimal=',', keep_default_na=False, na_values=['']); T = D.data_aprovacao.str.replace('-', '').astype(int); Y = D.data_aprovacao.str[:4]
V = [c for c in D if c not in ('contrato', 'data_aprovacao', 'calote_5_anos')]; isnum = lambda c: pd.api.types.is_numeric_dtype(D[c])
cols = [dict(name=c, type='num' if isnum(c) else 'cat', values=[None if pd.isna(v) else v for v in D[c].tolist()]) for c in V + ['calote_5_anos']]
js = "const q=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(require(process.argv[1]+'/server/compute/credit.js').fitPD(q.d,q.p)))"
r = json.loads(subprocess.run(['node', '-e', js, R], input=json.dumps(dict(d=dict(columns=cols, time=T.tolist(), period=Y.tolist()), p=dict(target='calote_5_anos', event='1', vars=V, testFrac=0, cut=20060101))), capture_output=True, text=True, check=True).stdout)
S = D.iloc[r['rows']].reset_index(drop=True); t = np.array(r['isTest']) == 1; y = S.calote_5_anos.to_numpy(); assert (t == (S.data_aprovacao >= '2006-01-01')).all()
X = np.column_stack([np.ones(len(S))] + [(S[c['var']] == c['level']).astype(float) if 'level' in c else S[c['var']] for c in r['coef'][1:]]); X /= np.r_[1, X[:, 1:].std(0)]
p = sm.Logit(y[~t], X[~t]).fit(disp=0, maxiter=100).predict(X); print('PD: diferença máx', abs(p - r['pd']).max(), '| AUC teste', r['test']['auc'], abs(r['test']['auc'] - roc_auc_score(y[t], p[t])))
g = pd.DataFrame(dict(k=S.data_aprovacao.str[:4], y=y, p=p)); print('por período: diferença máx', max(max(abs(q['rate'] - h.y.mean()), abs(q['pdMean'] - h.p.mean()), abs(q['auc'] - roc_auc_score(h.y, h.p))) for q in r['periods'] for h in [g[g.k == q['period']]]))
