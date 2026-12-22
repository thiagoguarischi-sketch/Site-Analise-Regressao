"""Confere logit, probit, Poisson, binomial negativa, Tobit e quantílica do Construtor. Uso: python glm_cmp.py
Requer: statsmodels (pip). Com R, fixest, quantreg, MASS e survival instalados, confere também efeitos fixos, Tobit e quantílica robusta."""
import json, os, shutil, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm, statsmodels.formula.api as smf
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const {estimateGLM:g}=require('../server/compute/glm');const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,p])=>{try{return g({columns:d},p)}catch(e){return{error:e.message}}})))"
r = np.random.default_rng(3); n = 900; g = np.arange(n) % 45; a = r.normal(size=45)[g] * .6
d = pd.DataFrame(dict(g=g, t=r.integers(0, 6, n), x1=r.normal(size=n), x2=r.normal(size=n) * 30 + 100, s=np.array(list('abc'))[r.integers(0, 3, n)], w=r.uniform(.3, 2, n), e=r.uniform(.5, 4, n)))
xb = .6 * d.x1 + .01 * (d.x2 - 100) + a + .3 * (d.s == 'b') + .05 * d.t
d['b'] = (xb + r.logistic(size=n) > .2) * 1; d['c'] = r.poisson(np.exp(.4 + .5 * xb) * d.e); d['k'] = r.negative_binomial(1.5, 1.5 / (1.5 + np.exp(.6 + .5 * xb))); d['y'] = 1 + xb + (1 + .3 * d.x1.abs()) * r.normal(size=n); d['z'] = d.y.clip(0, 3); d['z0'] = d.y.clip(lower=0)
COLS = {k: d[k].tolist() for k in d}; bad = 0
def run(fam, f, **p): return json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[COLS, dict(family=fam, formula=f, **p)]]), capture_output=True, text=True, check=True).stdout)[0]
def chk(nome, o, ref, tol):
    global bad
    if 'error' in o: print('VER', nome, o['error']); bad += 1; return
    q = np.array(sorted([[k['coef'], k['se']] for k in o['coefs']])); ref = np.array(sorted(map(list, ref)))
    dif = np.max(np.abs(q / ref - 1)) if q.shape == ref.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:52} dif. {dif:.1e}')
def num(nome, x, y, tol):
    global bad
    dif = abs(x / y - 1); ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:52} dif. {dif:.1e}')
F = 'x1 + x2 + C(s)'; S = 'x1 + x2 + i.s'; hc = np.sqrt(n / (n - 1)); G = d.g.nunique(); par = lambda m, f=1: np.c_[m.params, m.bse * f]
for fam, y, M in (('logit', 'b', smf.logit), ('probit', 'b', smf.probit), ('poisson', 'c', smf.poisson)):
    k = dict(disp=0, method='newton', maxiter=100); m = M(f'{y} ~ {F}', d).fit(**k); o = run(fam, f'{y} ~ {S}'); chk(fam, o, par(m), 1e-7); num(fam + ': log-verossimilhança, AIC, pseudo-R²', o['ll'] * o['aic'] * o['pseudo_r2'], m.llf * m.aic * m.prsquared, 1e-7)
    chk(fam + ' robusto', run(fam, f'{y} ~ {S}', se='hc1'), par(M(f'{y} ~ {F}', d).fit(cov_type='HC0', **k), hc), 1e-7)
    adj = (n - 1) / (n - len(m.params)); chk(fam + ' cluster', run(fam, f'{y} ~ {S} | 0 | g'), par(M(f'{y} ~ {F}', d).fit(cov_type='cluster', cov_kwds=dict(groups=d.g), **k), 1 / np.sqrt(adj)), 1e-7)
m = smf.poisson(f'c ~ {F}', d, exposure=d.e).fit(disp=0); chk('poisson com exposição', run('poisson', f'c ~ {S}', exposure='e'), par(m), 1e-7)
W = d.w / d.w.mean()
for fam, y, L in (('logit', 'b', sm.families.Binomial()), ('poisson', 'c', sm.families.Poisson())): chk(fam + ' com pesos', run(fam, f'{y} ~ {S}', weight='w'), par(smf.glm(f'{y} ~ {F}', d, family=L, var_weights=W).fit(cov_type='HC0', tol=1e-12), hc), 2e-6)
m = smf.negativebinomial(f'k ~ {F}', d).fit(disp=0, method='newton', maxiter=200, tol=1e-12); o = run('nbreg', f'k ~ {S}'); chk('binomial negativa', o, par(m)[:-1], 1e-5); num('binomial negativa: α', o['alpha'], m.params['alpha'], 1e-6); num('binomial negativa: EP de α', o['alpha_se'], m.bse['alpha'], 1e-4); num('binomial negativa: log-verossimilhança', o['ll'], m.llf, 1e-10)
for t in (.1, .5, .9):
    m = smf.quantreg(f'y ~ {F}', d).fit(q=t, vcov='iid', kernel='epa', bandwidth='hsheather', p_tol=1e-10, max_iter=5000); o = run('qreg', f'y ~ {S}', tau=t); num(f'quantílica τ = {t}: EP clássicos', np.prod([k['se'] for k in o['coefs']]), np.prod(m.bse), 2e-2);  # o β do statsmodels é aproximado; o exato vem do quantreg, abaixo
    num(f'quantílica τ = {t}: pseudo-R²', o['pseudo_r2'], m.prsquared, 1e-4)
if shutil.which('Rscript'):
    d.to_csv('/tmp/glm_cmp.csv', index=False)
    R = r'''suppressMessages({library(fixest);library(quantreg);library(survival);library(MASS)});setFixest_notes(FALSE);d<-read.csv("/tmp/glm_cmp.csv");n<-nrow(d);o<-function(...)cat("@",format(c(...),digits=15),"\n")
    ct<-function(m,v,k=1)o(rbind(coef(m)[!grepl("theta",names(coef(m)))],sqrt(diag(v))[1:sum(!grepl("theta",names(coef(m))))]*k)); s0<-ssc(adj=FALSE,cluster.adj=TRUE)
    m<-feglm(b~x1+x2|g+t,d,family=binomial(),glm.tol=3e-12,fixef.tol=3e-12);ct(m,vcov(m,"iid",ssc=s0));ct(m,vcov(m,~t,ssc=s0));cat("#",m$nobs,"\n")
    m<-fepois(c~x1+x2+s|g+t,d,glm.tol=3e-12,fixef.tol=3e-12);ct(m,vcov(m,"iid",ssc=s0));ct(m,vcov(m,~g+t,ssc=ssc(adj=FALSE,cluster.adj=TRUE,cluster.df="min")))
    m<-fepois(c~x1|g,d,weights=~w,offset=~log(e),glm.tol=3e-12,fixef.tol=3e-12);ct(m,vcov(m,~g,ssc=s0))
    m<-glm.nb(k~x1+x2+factor(g),d,control=glm.control(epsilon=1e-14,maxit=200));cat("&",format(c(coef(m)[2:3],m$theta,m$twologlik/2),digits=15),"\n")
    q<-function(m,k)o(rbind(coef(m),sqrt(diag(vcov(m)))[1:length(coef(m))]*k)); ctl<-survreg.control(rel.tolerance=1e-14,maxiter=200)
    q(survreg(Surv(z0,z0>0,type="left")~x1+x2+s,d,dist="gaussian",control=ctl),1);l<-ifelse(d$z<=0,NA,d$z);u<-ifelse(d$z>=3,NA,d$z);m<-survreg(Surv(ifelse(d$z>=3,3,l),ifelse(d$z<=0,0,u),type="interval2")~x1+x2,d,dist="gaussian",control=ctl);q(m,1);cat("&",format(c(m$scale,m$loglik[2]),digits=15),"\n")
    m<-survreg(Surv(z0,z0>0,type="left")~x1+x2,d,dist="gaussian",control=ctl,robust=TRUE,cluster=d$g);q(m,1)
    for(t in c(.25,.45,.8)){m<-rq(y~x1+x2+s,t,d);z<-summary(m,se="ker")$coefficients;o(rbind(z[,1],z[,2]))}; m<-rq(y~x1+x2,.3,d,weights=w);o(rbind(coef(m),0))'''
    open('/tmp/glm_cmp.R', 'w').write(R); L = subprocess.run(['Rscript', '/tmp/glm_cmp.R'], capture_output=True, text=True); out = L.stdout.splitlines(); L.returncode and print(L.stderr[-600:])
    A = [np.array(x.split()[1:], float).reshape(-1, 2) for x in out if x[0] == '@']; E = [np.array(x.split()[1:], float) for x in out if x[0] == '&']
    o = run('logit', 'b ~ x1 + x2 | g + t'); chk('logit, EF duplo (fixest)', o, A[0], 1e-6); chk('logit, EF duplo, cluster (fixest)', run('logit', 'b ~ x1 + x2 | g + t | t'), A[1], 1e-6)
    chk('poisson, EF duplo (fixest)', run('poisson', 'c ~ x1 + x2 + i.s | g + t'), A[2], 1e-6); chk('poisson, EF duplo, cluster duplo (fixest)', run('poisson', 'c ~ x1 + x2 + i.s | g + t | g + t'), A[3], 1e-6); chk('poisson, EF, pesos, exposição (fixest)', run('poisson', 'c ~ x1 | g | g', weight='w', exposure='e'), A[4], 1e-6)
    o = run('nbreg', 'k ~ x1 + x2 | g'); num('binomial negativa, EF: β (MASS)', o['coefs'][0]['coef'] * o['coefs'][1]['coef'], E[0][0] * E[0][1], 1e-6); num('binomial negativa, EF: α e log-ver. (MASS)', o['ll'] / o['alpha'], E[0][3] * E[0][2], 1e-6)
    q = run('nbreg', 'k ~ x1 + x2 + i.g'); chk('binomial negativa: EF absorvido = dummies', o, [[k['coef'], k['se']] for k in q['coefs'] if k['name'] in ('x1', 'x2')], 1e-6)
    q = run('nbreg', 'k ~ x1 + x2 + i.g | 0 | t'); chk('binomial negativa, cluster: idem', run('nbreg', 'k ~ x1 + x2 | g | t'), [[k['coef'], k['se']] for k in q['coefs'] if k['name'] in ('x1', 'x2')], 1e-6)
    chk('tobit à esquerda (survival)', run('tobit', 'z0 ~ x1 + x2 + i.s', lower=0), A[5], 1e-6); o = run('tobit', 'z ~ x1 + x2', lower=0, upper=3); chk('tobit com dois limites (survival)', o, A[6], 1e-6); num('tobit: σ e log-verossimilhança', o['sigma'] * o['ll'], E[1][0] * E[1][1], 1e-8)
    chk('tobit com cluster (survival)', run('tobit', 'z0 ~ x1 + x2 | 0 | g', lower=0), A[7] * [1, np.sqrt(G / (G - 1))], 1e-6)
    for t, a in zip((.25, .45, .8), A[8:]): chk(f'quantílica τ = {t}, robusta (quantreg)', run('qreg', 'y ~ x1 + x2 + i.s', tau=t, se='hc1'), a, 1e-6)
    o = run('qreg', 'y ~ x1 + x2', tau=.3, weight='w'); num('quantílica com pesos: β (quantreg)', np.prod([k['coef'] for k in o['coefs']]), np.prod(A[11][:, 0]), 1e-7)
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
