"""Confere o motor de econometria e antitruste do site. Uso: python econometria_cmp.py
Requer: pyfixest linearmodels csdid statsmodels cvxpy pyblp (pip install)"""
import contextlib, io, json, os, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm, statsmodels.formula.api as smf
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
import pyfixest as pf, cvxpy as cp, pyblp
from linearmodels.iv import IV2SLS, IVGMM
from csdid.att_gt import ATTgt
from statsmodels.tsa.stattools import adfuller, coint
pyblp.options.verbose = False
F = dict(estimate='panel.estimate', did='panel.estimateDiD', iv='iv.estimateIV', cs='didmodern.estimateCS', sa='didmodern.estimateSA', synth='synth.estimateSynth', market='market.analyzeMarket', wild='robust.wildClusterBootstrap', blp='blp.estimateBLP')
JS = "const F=%s;const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([f,d,p])=>{const [m,n]=F[f].split('.');try{return require('../server/compute/'+m)[n]({columns:d},p)}catch(e){return{error:e.message}}})))" % json.dumps(F)
def run(f, d, **p): return json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[f, d, p]]), capture_output=True, text=True, check=True).stdout)[0]
bad = 0
def chk(nome, dif, tol):
    global bad
    ok = bool(dif < tol); bad += not ok; print('ok ' if ok else 'VER', f'{nome:46} dif. {dif:.1e}')
rel = lambda a, b: float(np.max(np.abs(np.asarray(a, float) / np.asarray(b, float) - 1)))
r = np.random.default_rng(1); N, T = 40, 8
d = pd.DataFrame([(i, t) for i in range(N) for t in range(T)], columns=['id', 't']); n = len(d); a = r.normal(size=N)[d.id]
d['setor'] = d.id % 5; d['s'] = np.array(list('abcde'))[d.setor]; d['x1'] = r.normal(size=n) + a; d['x2'] = r.normal(size=n) + .3 * d.x1; d['z1'] = r.normal(size=n); d['z2'] = r.normal(size=n) + .2 * d.z1; u = r.normal(size=n)
d['p'] = .6 * d.z1 + .3 * d.z2 + .5 * u + r.normal(size=n); d['y'] = 1 + a + .5 * d.x1 - .2 * d.x2 - d.p + u * (1 + .5 * abs(d.x1)) + .1 * d.t; d['fixo'] = .1 * (d.id % 7) + .1; d['soma'] = d.fixo + .3 * d.t
d = d.sample(frac=.9, random_state=1).reset_index(drop=True); cols = lambda x: {k: x[k].tolist() for k in x}; c = cols(d)
for nome, f, vc, g, se in [('MQO', 'y~x1+x2', 'iid', 'y ~ x1 + x2', 'iid'), ('MQO HC1', 'y~x1+x2', 'HC1', 'y ~ x1 + x2', 'hc1'), ('EF', 'y~x1+x2|id', 'iid', 'y ~ x1 + x2 | id', 'iid'), ('EF duplo, cluster', 'y~x1+x2|id+t', {'CRV1': 'id'}, 'y ~ x1 + x2 | id + t | id', 'iid'),
                           ('EF duplo, cluster em duas vias', 'y~x1+x2|id+t', {'CRV1': 'id+t'}, 'y ~ x1 + x2 | id + t | id + t', 'iid'), ('IV', 'y~x1|p~z1+z2', 'iid', 'y ~ x1 + (p ~ z1 + z2)', 'iid'), ('IV, EF e cluster', 'y~x1|id|p~z1+z2', {'CRV1': 'id'}, 'y ~ x1 + (p ~ z1 + z2) | id | id', 'iid'),
                           ('Variável fixa na unidade (deve ser descartada)', 'y~x1|id+t', 'iid', 'y ~ x1 + fixo + soma | id + t', 'iid')]:
    o = run('iv' if '~' in g.split('~', 1)[1].split('|')[0] else 'estimate', c, formula=g, se=se); t = pf.feols(f, d, vcov=vc).tidy(); q = {{'(Intercept)': 'Intercept'}.get(k['name'], k['name']): k for k in o['coefs']}
    chk(nome, max(rel([q[k]['coef'] for k in t.index], t['Estimate']), rel([q[k]['se'] for k in t.index], t['Std. Error'])) if set(q) == set(t.index) else 1, 1e-7)
for g, f in [('y ~ x1:i.s', 'y~x1:C(s)'), ('y ~ x1*i.s', 'y~x1*C(s)'), ('y ~ x1:s | id', 'y~x1:C(s)+C(id)'), ('y ~ i.s:i.t', 'y~C(s):C(t)')]: chk('Interação ' + g, abs(run('estimate', c, formula=g)['r2'] - smf.ols(f, d).fit().rsquared), 1e-10)
X = sm.add_constant(d[['x1']]); Z = d[['z1', 'z2']]; J = lambda o: o['overid']['stat']; iv = 'y ~ x1 + (p ~ z1 + z2)'
chk('Sargan', rel(J(run('iv', c, formula=iv)), IV2SLS(d.y, X, d[['p']], Z).fit().sargan.stat), 1e-9); chk('Hansen J (GMM em dois passos)', rel(J(run('iv', c, formula=iv, se='hc1')), IVGMM(d.y, X, d[['p']], Z, weight_type='robust').fit(iter_limit=2).j_stat.stat), 1e-9)
chk('Hansen J com cluster', rel(J(run('iv', c, formula=iv + ' | 0 | id')), IVGMM(d.y, X, d[['p']], Z, weight_type='clustered', clusters=d.id).fit(iter_limit=2).j_stat.stat), 1e-9)
# bootstrap: com G = 14 a enumeração completa é o valor exato; o sorteio do site deve ficar no erro de Monte Carlo
e = pd.DataFrame(dict(g=np.repeat(range(14), 12))); e['x'] = r.normal(size=14)[e.g] + .3 * r.normal(size=168); e['y'] = .25 * e.x + .7 * r.normal(size=14)[e.g] + r.normal(size=168)
XX = np.c_[np.ones(168), e.x]; P = np.linalg.inv(XX.T @ XX) @ XX.T; e0 = (e.y - e.y.mean()).values; G = np.eye(14)[e.g]
def tcl(Y): b = P @ Y; R = Y - XX @ b; S = np.stack([G.T @ (XX[:, [k]] * R) for k in (0, 1)]); m = np.einsum('k,kgr->gr', np.linalg.inv(XX.T @ XX)[1], S); return b[1] / np.sqrt((m ** 2).sum(0))
W = np.array([[1 if (k >> j) & 1 else -1 for k in range(2 ** 14)] for j in range(14)]); ex = np.mean(np.abs(tcl(e.y.mean() + (G @ W) * e0[:, None])) >= abs(tcl(e.y.values[:, None]))[0] - 1e-9)
o = run('wild', cols(e), formula='y ~ x | 0 | g', coef='x', B=9999); chk(f"Bootstrap wild sorteado (exato {ex:.3f}, site {o['p_bootstrap']:.3f})", abs(o['p_bootstrap'] - ex), 4 * np.sqrt(ex * (1 - ex) / 9999))
# DiD
d = pd.DataFrame([(i, 2000 + t) for i in range(60) for t in range(9)], columns=['id', 'ano']); d['g'] = np.array([2004, 2006, 0])[d.id % 3]; d['y'] = r.normal(size=60)[d.id] + .1 * (d.ano - 2000) + .7 * r.normal(size=540) + np.where((d.g > 0) & (d.ano >= d.g), 1 + .2 * (d.ano - d.g), 0); d['D'] = ((d.g > 0) & (d.ano >= d.g)).astype(int)
Pp = dict(unit='id', time='ano', outcome='y', gname='g')
for ct in ('nevertreated', 'notyettreated'):
    o = run('cs', cols(d), **Pp, control=ct)
    with contextlib.redirect_stdout(io.StringIO()): m = ATTgt(yname='y', gname='g', idname='id', tname='ano', data=d.copy(), control_group=[ct], xformla='y~1').fit(est_method='reg', bstrap=False); s = m.aggte('simple', bstrap=False).atte; z = m.aggte('dynamic', bstrap=False).atte
    chk(f'Callaway-Sant\'Anna ({ct})', max(rel(o['overall_att']['coef'], s['overall_att']), rel(o['overall_att']['se'], s['overall_se']), rel([q['coef'] for q in o['event_study']['periods']], z['att_egt'])), 1e-9)
o = run('did', cols(d), outcome='y', unit='id', time='ano', treat='g', treatMode='adoption', cluster='id')['did']['key']; m = pf.feols('y~D|id+ano', d, vcov={'CRV1': 'id'}); chk('DiD, adoção com 0 = nunca tratada', max(rel(o['coef'], m.coef()['D']), rel(o['se'], m.se()['D'])), 1e-7)
Y = 10 + np.cumsum(r.normal(size=(20, 3)), 0) @ r.normal(size=(3, 13)) + r.normal(0, .3, (20, 13)); o = run('synth', dict(u=[f'u{j}' for j in range(13) for _ in range(20)], t=list(range(1, 21)) * 13, y=Y.T.ravel().tolist()), unit='u', time='t', outcome='y', treatedUnit='u0', treatTime=15)
w = cp.Variable(12); cp.Problem(cp.Minimize(cp.sum_squares(Y[:14, 0] - Y[:14, 1:] @ w)), [w >= 0, cp.sum(w) == 1]).solve(solver='CLARABEL'); chk('Controle sintético (RMSPE)', rel(o['pre_rmspe'], np.sqrt(np.mean((Y[:14, 0] - Y[:14, 1:] @ w.value) ** 2))), 1e-5)
k = np.cumsum(r.normal(0, .02, 80)); S = dict(a=np.exp(1 + k + r.normal(0, .02, 80)).tolist(), b=np.exp(2 + k + r.normal(0, .02, 80)).tolist()); o = run('market', S, series=['a', 'b']); la, lb = np.log(S['a']), np.log(S['b'])
chk('ADF e Engle-Granger', max(abs(o['adf'][0]['level']['p'] - adfuller(la)[1]), abs(o['pairs'][0]['eg']['p'] - coint(la, lb)[1])), 1e-10)
# BLP, com os sorteios do site
nu = r.normal(size=2000); L = []
for m in range(60):
    x = r.uniform(0, 2, 5); z = r.normal(size=5); xi = r.normal(0, .3, 5); p = 2 + .6 * z + .3 * x + .5 * xi; ee = np.exp(.5 + x - p + xi + 1.2 * x * nu[:, None]); s = (ee / (1 + ee.sum(1, keepdims=True))).mean(0); L += [(f'm{m}', f'p{j}', f'f{j}', s[j], 1., p[j], x[j], z[j], z[j] ** 2) for j in range(5)]
D = pd.DataFrame(L, columns=['mk', 'pr', 'fi', 'q', 'M', 'p', 'x', 'z', 'zz']); D['z1'] = D.groupby('mk').x.transform('sum') - D.x
o = run('blp', cols(D), market='mk', product='pr', qty='q', price='p', size='M', firm='fi', controls=['x'], rc=['x'], instruments=['z', 'zz', 'z1'], autoIV='none', draws=200)
nod = json.loads(subprocess.run(['node', '-e', "console.log(JSON.stringify(require('../server/compute/blp')._internals.normalDraws(200,1).map(a=>a[0])))"], capture_output=True, text=True).stdout)
pr = pyblp.Problem((pyblp.Formulation('1+x+prices'), pyblp.Formulation('0+x')), pd.DataFrame(dict(market_ids=D.mk, shares=D.q, prices=D.p, x=D.x, firm_ids=D.fi, clustering_ids=D.mk, demand_instruments0=D.z, demand_instruments1=D.zz, demand_instruments2=D.z1)), agent_data=pd.DataFrame([dict(market_ids=m, weights=1 / 200, nodes0=v) for m in D.mk.unique() for v in nod]))
q = pr.solve(sigma=.5, W_type='clustered', se_type='clustered', method='2s', center_moments=False, optimization=pyblp.Optimization('l-bfgs-b', {'gtol': 1e-12})); chk('BLP em duas etapas', max(rel([v['coef'] for v in o['coefs']], q.beta.ravel()), rel([v['se'] for v in o['coefs']], q.beta_se.ravel()), rel(o['sigmas'][0]['value'], q.sigma[0, 0])), 1e-5); chk('BLP, estatística J', rel(o['j_stat']['stat'], q.run_hansen_test()), 1e-5)
print('\nTUDO OK' if not bad else 'PARA VER'); raise SystemExit(bool(bad))
