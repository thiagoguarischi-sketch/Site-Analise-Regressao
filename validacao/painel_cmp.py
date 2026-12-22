"""Confere efeitos aleatórios, Hausman, Mundlak, Breusch-Pagan, Newey-West, Driscoll-Kraay e testes de correlação do Construtor.
Uso: python painel_cmp.py. Requer statsmodels e linearmodels (pip). Com R, plm e fixest instalados, confere também com eles."""
import json, os, shutil, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm, statsmodels.formula.api as smf
from linearmodels.panel import RandomEffects
from linearmodels.iv import IV2SLS
from scipy import stats
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const e=require('../server/compute/panel').estimate,i=require('../server/compute/iv').estimateIV,r=require('../server/compute/re').estimateRE,p=require('../server/compute/posest').postEstimate;const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,q])=>{try{return (q.post?p:q.family?r:/\\(.*~/.test(q.formula.slice(q.formula.indexOf('~')+1))?i:e)({columns:d},q)}catch(x){return{error:x.message}}})))"
g = np.random.default_rng(11); N, T = 40, 15; idx = [(i, t) for i in range(N) for t in range(T)]; d = pd.DataFrame(idx, columns=['i', 't']); n = len(d)
mu, f = g.normal(size=N), g.normal(size=T).cumsum() * .4; e = np.zeros((N, T))
for t in range(T): e[:, t] = (.5 * e[:, t - 1] if t else 0) + g.normal(size=N)
d['x1'] = g.normal(size=n) + .4 * mu[d.i] + .5 * f[d.t]; d['x2'] = g.normal(size=n); d['z'] = g.normal(size=N)[d.i]; d['v'] = .8 * d.x1 + g.normal(size=n); d['v2'] = .5 * d.x1 + g.normal(size=n)
d['y'] = 1 + .5 * d.x1 - .3 * d.x2 + .4 * d.z + mu[d.i] + f[d.t] + e[d.i, d.t]
U = d[g.uniform(size=n) > .2].reset_index(drop=True); S = pd.DataFrame(dict(t=np.arange(120), x1=g.normal(size=120), x2=g.normal(size=120))); u = np.zeros(120)
for t in range(1, 120): u[t] = .6 * u[t - 1] + g.normal()
S['y'] = 1 + S.x1 + u; bad = 0
def run(D, formula, **p):
    o = json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[{k: D[k].tolist() for k in D}, dict(formula=formula, **p)]]), capture_output=True, text=True, check=True).stdout)[0]
    if 'error' in o: print('VER', formula, p, o['error'])
    return o
def chk(nome, a, b, tol):
    global bad
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); dif = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-8)) if a.shape == b.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:62} dif. {dif:.1e}')
cs = lambda o: [[c['coef'], c['se']] for c in o['coefs']]; P = dict(panel=dict(id='i', time='t')); test = lambda o, k: next(t for t in o['tests'] if t['id'] == k)
for nm, D in (('balanceado', d), ('desbalanceado', U)):
    Q = D.set_index(['i', 't']); X = sm.add_constant(Q[['x1', 'x2', 'z']]); m = RandomEffects(Q.y, X).fit(); o = run(D, 'y ~ x1 + x2 + z', family='re', **P)
    chk(f'efeitos aleatórios, {nm} (linearmodels)', cs(o), np.c_[m.params, m.std_errors], 1e-9); chk(f'  σu, σe e ρ', [o['sigma_u'] ** 2, o['sigma_e'] ** 2, o['rho']], m.variance_decomposition.values, 1e-9)
    r = lambda c: c - c.groupby(level=0).transform('mean'); xb = X @ m.params; chk('  R² dentro, entre e total', [o['r2_within'], o['r2_between'], o['r2']], [np.corrcoef(r(Q.y), r(xb))[0, 1] ** 2, np.corrcoef(Q.y.groupby(level=0).mean(), xb.groupby(level=0).mean())[0, 1] ** 2, np.corrcoef(Q.y, xb)[0, 1] ** 2], 1e-9)
    # Newey-West e Driscoll-Kraay refeitos na mão
    for form, cols, fe in (('y ~ x1 + x2 + z', ['x1', 'x2', 'z'], None), ('y ~ x1 + x2 | i', ['x1', 'x2'], 'i')):
        A = D[cols].values if fe else sm.add_constant(D[cols]).values; b = D.y.values
        if fe: gm = lambda v: v - pd.DataFrame(v).groupby(D.i).transform('mean').values.reshape(v.shape); A, b = gm(A), gm(b)
        B = np.linalg.inv(A.T @ A); be = B @ A.T @ b; s = A * (b - A @ be)[:, None]; k = A.shape[1]; K = k + (D.i.nunique() if fe else 0); nn = len(D)
        def bart(R, L): # R: linha → vetor, índice (grupo, t)
            M = sum(np.outer(v, v) for v in R.values())
            for (q, t), v in R.items():
                for l in range(1, L + 1):
                    w = R.get((q, t - l))
                    if w is not None: M = M + (1 - l / (L + 1)) * (np.outer(v, w) + np.outer(w, v))
            return B @ M @ B
        nw = bart({(a, c): v for a, c, v in zip(D.i, D.t, s)}, 3) * nn / (nn - K); h = {}
        for c, v in zip(D.t, s): h[(0, c)] = h.get((0, c), 0) + v
        TT = D.t.nunique(); dk = bart(h, 2) * TT / (TT - 1) * (nn - 1) / (nn - K)
        chk(f'Newey-West, {form}, {nm}', [c['se'] for c in run(D, form, se='nw', lag=3, **P)['coefs']], np.sqrt(np.diag(nw)), 1e-9); chk(f'Driscoll-Kraay, {form}, {nm}', [c['se'] for c in run(D, form, se='dk', lag=2, **P)['coefs']], np.sqrt(np.diag(dk)), 1e-9)
m = smf.ols('y ~ x1 + x2', S).fit(); o = run(S, 'y ~ x1 + x2', se='nw', lag=4, panel=dict(id='', time='t')); chk('Newey-West em série única (statsmodels)', cs(o), np.c_[m.params, smf.ols('y ~ x1 + x2', S).fit(cov_type='HAC', cov_kwds=dict(maxlags=4, use_correction=True)).bse], 1e-9)
o = run(S, 'y ~ x1 + x2', post=dict(kind='resid'), panel=dict(id='', time='t')); from statsmodels.stats.diagnostic import acorr_breusch_godfrey as abg; from statsmodels.stats.stattools import durbin_watson as dw
L = test(o, 'bg')['lags']; chk('Durbin-Watson e Breusch-Godfrey', [test(o, 'dw')['stat'], test(o, 'bg')['stat'], test(o, 'bg')['p']], [dw(m.resid), *abg(m, nlags=L)[:2]], 1e-8)
o = run(d, 'y ~ x1 + x2 + z', family='re', **P); th = o['theta'][1]; D = d.assign(k=1.); D['m1'], D['m2'] = D.groupby('i').x1.transform('mean'), D.groupby('i').x2.transform('mean'); q = D[['y', 'k', 'x1', 'x2', 'z', 'm1', 'm2']]; q = q - th * q.groupby(D.i).transform('mean')
w = sm.OLS(q.y, q[['k', 'x1', 'x2', 'z', 'm1', 'm2']]).fit(cov_type='cluster', cov_kwds=dict(groups=D.i), use_t=True).f_test('m1 = 0, m2 = 0'); chk('Mundlak (statsmodels)', [test(o, 'mundlak')['stat'], test(o, 'mundlak')['p']], [w.fvalue, w.pvalue], 1e-8)
D = d[['y', 'x1', 'x2']].groupby(d.i).diff().dropna(); D['e'] = sm.OLS(D.y, D[['x1', 'x2']]).fit().resid; D['i'] = d.i; D['l'] = D.groupby('i').e.shift(); D = D.dropna(); w = sm.OLS(D.e, D[['l']]).fit(cov_type='cluster', cov_kwds=dict(groups=D.i), use_t=True).f_test('l = -0.5'); chk('Wooldridge, como xtserial (statsmodels)', test(run(d, 'y ~ x1 + x2 | i', post=dict(kind='resid'), **P), 'wool')['stat'], w.fvalue, 1e-8)
m = IV2SLS(S.assign(k=1).y, S.assign(k=1)[['k', 'x2']], S[['x1']], S.assign(q=S.x1 + np.sin(S.t), r=S.x1 + np.cos(S.t * 2))[['q', 'r']]).fit(cov_type='kernel', kernel='bartlett', bandwidth=3, debiased=True); SS = S.assign(q=S.x1 + np.sin(S.t), r=S.x1 + np.cos(S.t * 2)); o = run(SS, 'y ~ x2 + (x1 ~ q + r)', se='nw', lag=3, panel=dict(id='', time='t')); chk('IV com Newey-West (linearmodels)', cs(o), np.c_[m.params, m.std_errors], 1e-8)
# leitura (posest) sobre os novos modelos
o = run(d, 'y ~ x1 + x2 + z', family='re', post=dict(kind='margins'), **P); q = run(d, 'y ~ x1 + x2 + z', family='re', **P); chk('efeito marginal = coeficiente no modelo de efeitos aleatórios', [[v['est'], v['se']] for v in o['rows']], cs(q)[1:], 1e-6)
if shutil.which('Rscript'):
    d.to_csv('/tmp/pn_d.csv', index=False); U.to_csv('/tmp/pn_u.csv', index=False)
    R = r'''suppressMessages({library(plm);library(fixest)});o<-function(...)cat("@",format(c(...),digits=15),"\n")
    for(f in c("/tmp/pn_d.csv","/tmp/pn_u.csv")){d<-read.csv(f);p<-pdata.frame(d,index=c("i","t"));w<-plm(y~x1+x2+z,p,model="within");r<-plm(y~x1+x2+z,p,model="random")
    h<-phtest(w,r);o(h$statistic,h$p.value);l<-plmtest(y~x1+x2+z,p,effect="individual",type="bp");o(l$statistic);o(0);c<-pcdtest(w,test="cd");o(c$statistic);o(rbind(coef(r),sqrt(diag(vcov(r)))))
    m<-feols(y~x1+x2|i,d,panel.id=~i+t);o(se(vcov(m,DK(2)~t)));o(se(vcov(m,NW(3)~i+t,ssc=ssc(adj=FALSE,cluster.adj=FALSE))));m<-feols(y~x1+x2|i+t,d,panel.id=~i+t);o(se(vcov(m,DK(2)~t)));m<-feols(y~x2|i|x1~v+v2,d,panel.id=~i+t);o(se(vcov(m,DK(2)~t)))}'''
    open('/tmp/pn.R', 'w').write(R); q = subprocess.run(['Rscript', '/tmp/pn.R'], capture_output=True, text=True); q.returncode and print(q.stderr[-700:]); A = [np.array(x.split()[1:], float) for x in q.stdout.splitlines() if x[:1] == '@']
    for (nm, D), a in zip((('balanceado', d), ('desbalanceado', U)), (A[:9], A[9:])):
        o = run(D, 'y ~ x1 + x2 + z', family='re', **P); un = nm != 'balanceado'
        if not un:
            h = test(o, 'hausman'); Q = D.set_index(['i', 't']); gm = lambda v: v - v.groupby(level=0).transform('mean'); w = sm.OLS(gm(Q.y), gm(Q[['x1', 'x2']])).fit(); B = np.linalg.inv(gm(Q[['x1', 'x2']]).T @ gm(Q[['x1', 'x2']]).values); s2 = w.ssr / (n - N - 2); V = lambda k: B * s2 * k - m0.cov.values[1:3, 1:3]; m0 = RandomEffects(Q.y, sm.add_constant(Q[['x1', 'x2', 'z']])).fit(); df_ = (w.params - m0.params[1:3]).values
            pd_ = np.linalg.eigvalsh(V(1)).min() > 0; k = 1 if pd_ else m0.s2 / s2; H = df_ @ np.linalg.solve(V(k), df_); print('   Hausman: diferença de covariâncias', 'positiva' if pd_ else 'não positiva: usa a variância comum (sigmamore)'); chk('Hausman refeito na mão', [h['stat'], h['p']], [H, stats.chi2.sf(H, 2)], 1e-7); assert h['more'] == (not pd_)
            if pd_: chk('Hausman (plm)', [h['stat'], h['p']], a[0], 1e-6)
            chk('efeitos aleatórios (plm)', cs(o), a[4], 1e-7)
        else: print('   desbalanceado: o plm usa outra regra para σu; a do Slope é a do Stata e do linearmodels')
        chk(f'Breusch-Pagan LM, {nm} (plm)', test(o, 'bplm')['stat'], a[1], 1e-7)
        q = run(D, 'y ~ x1 + x2 | i', post=dict(kind='resid'), **P); chk(f'CD de Pesaran, {nm} (plm)', test(q, 'cd')['stat'], a[3], 1e-6)
        nn = len(D); K = 2 + D.i.nunique()
        chk(f'Driscoll-Kraay, EF, {nm} (fixest)', [c['se'] for c in run(D, 'y ~ x1 + x2 | i', se='dk', lag=2, **P)['coefs']], a[5], 1e-6); chk(f'Newey-West, EF, {nm} (fixest, sem ajuste)', [c['se'] / np.sqrt(nn / (nn - K)) for c in run(D, 'y ~ x1 + x2 | i', se='nw', lag=3, **P)['coefs']], a[6], 1e-6)
        chk(f'Driscoll-Kraay, EF duplo, {nm} (fixest)', [c['se'] for c in run(D, 'y ~ x1 + x2 | i + t', se='dk', lag=2, **P)['coefs']], a[7], 1e-6); chk(f'Driscoll-Kraay, IV com EF, {nm} (fixest)', sorted(c['se'] for c in run(D, 'y ~ x2 + (x1 ~ v + v2) | i', se='dk', lag=2, **P)['coefs']), sorted(a[8]), 1e-6)
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
