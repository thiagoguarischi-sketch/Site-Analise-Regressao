# Pontua uma carteira nova com reimplementação em pandas/statsmodels e confere PD, pontos, rating e PSI.
import json, os, subprocess, numpy as np, pandas as pd, statsmodels.api as sm
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); g = np.random.default_rng(12); W = {}
JS = """const q=JSON.parse(require('fs').readFileSync(0)),r=process.argv[1]+'/server/compute/',{fitPD}=require(r+'credit.js'),{fitScorecard}=require(r+'scorecard.js'),{scorePortfolio:f}=require(r+'scoring.js');
const p={target:'y',event:'1',vars:['x1','x2','c'],testFrac:.3,seed:42},m=fitPD({columns:q.dev},p),s=fitScorecard({columns:q.dev},p);
const par=(rec)=>({model:{coef:m.coef,spec:m.spec,bands:m.train.bands},scorecard:s,map:p.vars.map(v=>({var:v,col:'n_'+v})),recalibration:rec}),ren=(c)=>c.filter(k=>k.name!=='y').map(k=>({...k,name:'n_'+k.name}));
console.log(JSON.stringify({m,s,same:f({columns:ren(q.dev)},par(1)),nw:f({columns:ren(q.nw)},par(1)),rec:f({columns:ren(q.nw)},par(.5))}))"""
def make(n, sh, miss=0, extra=False):
    a, b = g.standard_normal((2, n)); D = pd.DataFrame(dict(x1=(1000 + 300 * (a + sh)).round(1), x2=(5 + 2 * b).round(2), c=g.choice(list('ABCD'), n, p=[.4, .3, .2, .1])))
    D['y'] = (g.random(n) < 1 / (1 + np.exp(2 - .9 * a + .5 * b - .4 * (D.c == 'D')))).astype(int)
    if miss: D.loc[g.random(n) < miss, 'x1'] = np.nan; D.loc[g.random(n) < miss, 'c'] = None
    if extra: D.loc[:9, 'c'] = 'NOVA'
    return D
cols = lambda D: [dict(name=k, type='cat' if k == 'c' else 'num', values=[None if pd.isna(v) else v for v in D[k].tolist()]) for k in D]
dev, nw = make(3000, 0), make(1500, .5, .04, True)
o = json.loads(subprocess.run(['node', '-e', JS, R], input=json.dumps(dict(dev=cols(dev), nw=cols(nw))), capture_output=True, text=True, check=True).stdout); m, s = o['m'], o['s']
def chk(k, a, b): W[k] = max(W.get(k, 0), float(np.max(np.abs(np.asarray(a, float) - np.asarray(b, float)))))
chk('mesma base: PD', o['same']['pd'], m['pd']); chk('mesma base: pontos', o['same']['score'], s['score']); assert o['same']['grade'] == s['grade']
tr = np.array(m['isTest']) == 0; X = lambda D: np.column_stack([np.ones(len(D))] + [(D.c == q['level']).astype(float) if 'level' in q else D[q['var']] for q in m['coef'][1:]])
fit = sm.Logit(dev.y[tr], X(dev)[tr]).fit(disp=0, tol=1e-13); r = o['nw']; ok = nw.x1.notna() & nw.c.isin(list('ABCD'))
assert [p is None for p in r['pd']] == (~ok).tolist() and r['noPd'] == (~ok).sum(); P = fit.predict(X(nw[ok])); chk('carteira nova: PD', [p for p in r['pd'] if p is not None], P)
chk('recalibração', [p for p in o['rec']['pd'] if p is not None], (P / (1 - P) * .5) / (1 + P / (1 - P) * .5))
sc = np.zeros(len(nw)); psi = lambda e, a: float(((np.maximum(a, 1e-4) - np.maximum(e, 1e-4)) * np.log(np.maximum(a, 1e-4) / np.maximum(e, 1e-4))).sum())
for v in s['vars']:
    x = nw[v['name']]; b = pd.Series(-1, x.index)
    for i, q in enumerate(v['bins']): b[x.isna() if q.get('missing') else x.isin(q['levels']) if v['type'] == 'cat' else (x > (-np.inf if q['lo'] is None else q['lo'])) & (x <= (np.inf if q['hi'] is None else q['hi']))] = i
    sc += [v['neutral'] if i < 0 else v['bins'][i]['points'] for i in b]; c = np.array([(b == i).sum() for i in range(len(v['bins']))]); e = np.array([q['n'] for q in v['bins']])
    chk('PSI por variável', next(d['csi'] for d in r['drift'] if d['name'] == v['name']), psi(e / e.sum(), c / c.sum()))
chk('carteira nova: pontos', r['score'], sc); G = np.array([next((i for i, k in enumerate(s['ratingCuts']) if z >= k), len(s['ratingCuts'])) for z in sc]); assert r['grade'] == ['ABCDEFGHIJ'[i] for i in G]
e = np.array([q['train']['n'] for q in s['ratings']]); chk('PSI por rating', r['psiRating'], psi(e / e.sum(), np.bincount(G, minlength=len(e)) / len(G)))
edges = [q['pdMin'] for q in m['train']['bands']]; h = np.array([next((i for i, k in enumerate(edges) if p >= k - 1e-12), len(edges) - 1) for p in P]); e = np.array([q['n'] for q in m['train']['bands']]); chk('PSI da PD', r['psiPd'], psi(e / e.sum(), np.bincount(h, minlength=len(e)) / len(h)))
chk('PD do scorecard', r['pdScore'], 1 / (1 + np.exp((sc - s['offset']) / s['factor'])))
for k, v in W.items(): print(f'{k:26s} diferença absoluta máx = {v:.1e}')
print('PSI mesma base', round(o['same']['psi'], 4), '| nova', round(r['psi'], 3), r['warnings'], [a for a in r['alerts'] if a][:3])
