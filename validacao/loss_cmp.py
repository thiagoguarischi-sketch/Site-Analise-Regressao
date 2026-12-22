# Reimplementa a perda esperada em pandas e o desvio-padrão por simulação. Uso: python validacao/loss_cmp.py
import json, os, subprocess, numpy as np, pandas as pd
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); g = np.random.default_rng(5); n = 4000; W = {}
def chk(k, a, b): W[k] = max(W.get(k, 0), float(np.max(np.abs(np.asarray(a, float) - np.asarray(b, float)) / np.maximum(1e-9, np.abs(np.asarray(b, float))))))
def run(d, p): return json.loads(subprocess.run(['node', '-e', "const {expectedLoss:f}=require(process.argv[1]+'/server/compute/loss.js');const q=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify({r:f(q.d,q.p)}))", R], input=json.dumps(dict(d=d, p=p)), capture_output=True, text=True, check=True).stdout)['r']
N = lambda s: [None if pd.isna(v) else v for v in s]
for case in range(4):
    D = pd.DataFrame(dict(pd=g.beta(1, 12, n), ead=g.lognormal(8, 1, n), seg=g.choice(['imóvel', 'veículo', 'sem'], n), group=g.choice(list('ABCDE'), n), isTest=(g.random(n) < .3).astype(int)))
    D['y'] = (g.random(n) < D.pd).astype(int); D['limit'] = D.ead * g.uniform(.9, 3, n); D['lgdc'] = g.uniform(0, 100, n)
    D.loc[g.random(n) < .03, 'ead'] = np.nan; D.loc[g.random(n) < .03, 'lgdc'] = np.nan; D.loc[g.random(n) < .03, 'seg'] = None
    M = {'imóvel': .2, 'veículo': .4, 'sem': .65}; t = .03 if case == 3 else None
    d = {k: N(D[k]) for k in ('pd', 'y', 'isTest', 'ead', 'group')}; d['seg'] = N(D.seg); p = dict(ccf=.6, lgd=.45, stressPd=1.7, stressLgd=.12)
    E = D.ead.copy(); L = pd.Series(.45, D.index); P = D.pd.copy()
    if case in (1, 3): d['limit'] = N(D.limit); E += .6 * (D.limit - D.ead).clip(lower=0)
    if case == 1: d['lgd'] = N(D.lgdc); L = (D.lgdc / 100).fillna(.45)
    if case >= 2: d['lgdCat'] = N(D.seg); p['lgdMap'] = [dict(level=a, lgd=b) for a, b in M.items()]; L = D.seg.map(M).astype(float).fillna(.45)
    if t: p['targetRate'] = t; m = D.y.mean(); o = D.pd / (1 - D.pd) * (t / (1 - t)) / (m / (1 - m)); P = o / (1 + o)
    r = run(d, p); K = E.notna(); E, L, P, Q = E[K], L[K], P[K], D[K]; el = P * L * E
    chk('EL por cliente', r['el'], el); chk('EL total', r['total']['el'], el.sum()); chk('EAD', r['total']['ead'], E.sum()); chk('EL/EAD', r['total']['elRate'], el.sum() / E.sum())
    for nm, key in (('groups', Q.group), ('segments', Q.seg.fillna('sem informação'))):
        a = pd.DataFrame(r[nm]).set_index('label'); b = pd.DataFrame(dict(el=el, ead=E, pe=P * E, s=L * E * Q.y)).groupby(key.values).sum().loc[a.index]
        chk(nm, a[['el', 'ead', 'realized']], b[['el', 'ead', 's']]); chk(nm + ' PD', a.pd, b.pe / b.ead)
    chk('estresse', [r['stress'][k] for k in ('onlyPd', 'onlyLgd', 'both')], [((P * a).clip(upper=1) * (L + c).clip(0, 1) * E).sum() for a, c in ((1.7, 0), (1, .12), (1.7, .12))])
    chk('top 10', [r['concentration']['top10Ead'], r['concentration']['top10El']], [E.nlargest(10).sum() / E.sum(), el.nlargest(10).sum() / el.sum()])
    if not t:
        T = Q.isTest == 1; chk('previsto/ocorrido', [r['backtest']['expected'], r['backtest']['realized']], [el[T].sum(), (L * E * Q.y)[T].sum()])
        sim = (g.random((4000, T.sum())) < P[T].to_numpy()) @ (L * E)[T].to_numpy(); W['desvio-padrão x simulação'] = max(W.get('desvio-padrão x simulação', 0), abs(r['backtest']['sd'] / sim.std() - 1))
    print(case, r['warnings'])
for k, v in W.items(): print(f'{k:28s} diferença relativa máx = {v:.1e}')
