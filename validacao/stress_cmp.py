"""Refaz o teste de estresse do site em Python (statsmodels e scipy). Uso: python stress_cmp.py"""
import csv, json, os, subprocess, warnings
import numpy as np, statsmodels.api as sm
from scipy import stats
from scipy.optimize import brentq
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
base = next(p for p in ('../Site RL/dados', '../dados') if os.path.isdir(p)); eco = list(csv.DictReader(open(f'{base}/economia_eua.csv')))
col = lambda k: [float(r[k]) for r in eco]; r = np.random.default_rng(4); n = 1500
pd = 1 / (1 + np.exp(-r.normal(-2.2, 1, n))); ead = r.lognormal(9, 1, n); lgd = r.uniform(.2, .7, n); y = (r.uniform(size=n) < 1 / (1 + np.exp(-(np.log(pd / (1 - pd)) + .8)))).astype(int); test = (np.arange(n) % 3 == 0).astype(int)
port = dict(pd=pd.tolist(), ead=ead.tolist(), lgd=lgd.tolist(), y=y.tolist(), isTest=test.tolist(), group=np.array(list('ABCDE'))[np.digitize(pd, np.quantile(pd, [.2, .4, .6, .8]))].tolist())
def ibge(m=170):  # série mensal simulada, com lacuna
    u = 9 + np.cumsum(r.normal(0, .25, m)); j = 10 + np.cumsum(r.normal(0, .3, m)); a = 100 * np.exp(np.cumsum(r.normal(.001, .008, m))); l = -3.3 + .05 * u + .04 * j + np.cumsum(r.normal(0, .03, m)); c = (100 / (1 + np.exp(-l))).tolist(); c[60] = None; return c, u.tolist(), j.tolist(), a.tolist()
M = ibge(); X = lambda *v: [dict(name=a, kind=b, values=c) for a, b, c in v]
cases = [(dict(y=col('calote_12m_pct'), x=X(('PIB', 'nivel', col('pib_real_12m_pct')))), dict(mode='series', k=4, lag=0, rhoMode='empresas', custom=[-5.0])),
         (dict(y=col('calote_12m_pct'), x=X(('Desemprego', 'dif', col('desemprego_pct')), ('PIB', 'nivel', col('pib_real_12m_pct')))), dict(mode='series', k=4, lag=1, rhoMode='varejo')),
         (dict(y=M[0], x=X(('Desemprego', 'dif', M[1]), ('Juros', 'dif', M[2]), ('IBC', 'cresc', M[3]))), dict(mode='series', k=12, lag=3, rhoMode='fixa', rho=.1, lgdAdd=.2)), (None, dict(mode='hipotese', multAdv=1.4, multSev=2.5))]
js = "const {stressTest:f}=require('../server/compute/stress');const D=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(D.c.map(([s,p])=>f({...D.p,series:s},p))))"
out = json.loads(subprocess.run(['node', '-e', js], input=json.dumps(dict(p=port, c=cases)), capture_output=True, text=True, check=True).stdout); bad = 0
lg = lambda p: np.log(p / (1 - p)); iv = lambda z: 1 / (1 + np.exp(-z)); rel = lambda a, b: float(np.max(np.abs(np.array(a, float) - np.array(b, float)) / np.maximum(1e-9, np.abs(np.array(b, float)))))
def rho(p, o):
    mix = lambda lo, hi, k: lo * (w := (1 - np.exp(-k * p)) / (1 - np.exp(-k))) + hi * (1 - w)
    return {'varejo': mix(.03, .16, 35), 'empresas': mix(.12, .24, 50), 'fixa': np.full(n, o.get('rho', 0))}[o.get('rhoMode', 'varejo')]
def ev(s, add, o):
    p = iv(lg(pd) + s); sev = ead * np.minimum(1, lgd + add); R = rho(p, o); w = stats.norm.cdf((stats.norm.ppf(p) + np.sqrt(R) * stats.norm.ppf(.999)) / np.sqrt(1 - R)); return p.mean(), (p * sev).sum(), (sev * (w - p)).sum()
for (s, o), b in zip(cases, out):
    add = o.get('lgdAdd', .1); sh = {}; w = 0
    if s:
        k, L = o['k'], o['lag']; Y = np.array([np.nan if v is None else v for v in s['y']]) / 100; d = lambda v: np.r_[np.full(k, np.nan), v[k:] - v[:-k]]; Z = []
        for v in s['x']: a = np.array(v['values']); q = {'dif': lambda: d(a), 'nivel': lambda: a, 'cresc': lambda: np.r_[np.full(k, np.nan), 100 * (a[k:] / a[:-k] - 1)]}[v['kind']](); Z.append(np.r_[np.full(L, np.nan), q[:len(q) - L]])
        Z = np.array(Z).T; dy = d(lg(Y)); ok = ~np.isnan(dy) & ~np.isnan(Z).any(1); 
        XX = sm.add_constant(Z[ok]); m = sm.OLS(dy[ok], XX).fit(cov_type='HAC', cov_kwds=dict(maxlags=k, use_correction=True), use_t=True); V = np.asarray(m.cov_params())
        if not np.all(np.diff(np.where(ok)[0]) == 1):  # com lacuna, a distância é a do calendário
            t = np.where(ok)[0]; e = m.resid; W = np.maximum(0, 1 - np.abs(t[:, None] - t[None]) / (k + 1)); G = XX * e[:, None]; A = np.linalg.inv(XX.T @ XX); V = A @ G.T @ W @ G @ A * len(t) / (len(t) - XX.shape[1])
        se = np.sqrt(np.diag(V)); lk = b['link']; w = max(w, rel([v['b'] for v in lk['vars']], m.params[1:]), rel([v['se'] for v in lk['vars']], se[1:]), rel(lk['r2'], m.rsquared), rel([v['p'] for v in lk['vars']], 2 * stats.t.sf(np.abs(m.params[1:] / se[1:]), ok.sum() - XX.shape[1])))
        ref = np.array([0 if v['kind'] == 'dif' else Z[ok][:, j].mean() for j, v in enumerate(s['x'])]); H = (Z[ok] - ref) @ m.params[1:]; sh = dict(sev=H.max(), adv=H.max() / 2)
        if 'custom' in o: sh['own'] = (np.array(o['custom']) - ref) @ m.params[1:]
        x = Z[ok][H.argmax()] - ref; w = max(w, rel(next(c for c in b['scenarios'] if c['key'] == 'sev')['se'], np.sqrt(x @ V[1:, 1:] @ x)))
    else: sh = {q: brentq(lambda z: iv(lg(pd) + z).mean() - pd.mean() * o[f], -9, 9, xtol=1e-13) for q, f in (('adv', 'multAdv'), ('sev', 'multSev'))}
    T = test == 1; sh['obs'] = brentq(lambda z: iv(lg(pd[T]) + z).mean() - y[T].mean(), -9, 9, xtol=1e-13)
    for c in b['scenarios']:
        A = dict(adv=add / 2, obs=0).get(c['key'], add); P = ev(sh[c['key']], A, o); w = max(w, abs(c['shift'] - sh[c['key']]), rel([c['pd'], c['el'], c['ul']], P))
        if c['percentile'] and c['percentile'] < 1: R = rho(pd, o); z = stats.norm.ppf(c['percentile']); w = max(w, rel(stats.norm.cdf((stats.norm.ppf(pd) + np.sqrt(R) * z) / np.sqrt(1 - R)).mean(), P[0]))
    ok = w < 1e-6; bad += not ok; print('ok ' if ok else 'VER', o['mode'], f"dif. {w:.1e}", {c['key']: f"PD {c['pd']:.1%}" for c in b['scenarios']}, b['link'] and [(v['name'], round(v['b'], 3), round(v['p'], 3)) for v in b['link']['vars']])
print('\nTUDO OK' if not bad else 'PARA VER'); raise SystemExit(bool(bad))
