"""Confere pareamento, IPW e duplamente robusto do Slope. Uso: python pareamento_cmp.py
Referências: busca de vizinhos e variância de Abadie-Imbens refeitas na mão, sanduíche com derivada numérica dos momentos,
statsmodels (TreatmentEffect) e, com R instalado, o pacote Matching."""
import json, os, shutil, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm
from statsmodels.treatment.treatment_effects import TreatmentEffect
from scipy.special import expit
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const {estimateMatch:g}=require('../server/compute/match');const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,p])=>{try{return g({columns:d},p)}catch(e){return{error:e.message}}})))"
r = np.random.default_rng(8); n = 700; a = r.normal(size=n); b = r.normal(size=n) + .4 * a; s = np.array(list('uvw'))[r.integers(0, 3, n)]
D = (r.uniform(size=n) < expit(-.6 + .7 * a - .3 * b + .5 * (s == 'v'))) * 1; Y = 1 + a + .5 * b ** 2 + .6 * (s == 'w') + D * (1 + .4 * a) + r.normal(size=n); d = pd.DataFrame(dict(a=a, b=b, s=s, D=D, Y=Y, q=r.integers(0, 4, n), h=r.integers(0, 2, n))); d['g'] = np.where(D == 1, 'sim', 'nao'); bad = 0
def run(**p):
    o = json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[{k: d[k].tolist() for k in d}, dict(dict(y='Y', d='D', covs=['a', 'b', 's']), **p)]]), capture_output=True, text=True, check=True).stdout)[0]
    if 'error' in o: print('VER', p, o['error'])
    return o
def chk(nome, x, y, tol):
    global bad
    x, y = np.array(x, float).ravel(), np.array(y, float).ravel(); dif = np.max(np.abs(x - y) / np.maximum(np.abs(y), 1e-8)) if x.shape == y.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:62} dif. {dif:.1e}')
X = np.c_[a, b, s == 'v', s == 'w'].astype(float); Xc = sm.add_constant(X); m = sm.Logit(D, Xc).fit(disp=0, tol=1e-13); ps = m.predict()
def ai(dist, k, att, adj, X=X, cal=np.inf): # Abadie-Imbens na mão
    I = np.arange(n); need = I[D == 1] if att else I; M = np.zeros((n, n)); on = np.zeros(n, bool)
    for i in need:
        c = I[D != D[i]]; q = dist[i, c]; t = np.sort(q)[k - 1]; j = c[(q <= t * (1 + 1e-9) + 1e-14) & (q <= cal)]
        if len(j): M[i, j] = 1 / len(j); on[i] = True
    K, K2 = M.sum(0), (M ** 2).sum(0); mu = {}
    for g in (0, 1):
        u = (D == g) & (K > 0); Z = sm.add_constant(X); mu[g] = Z @ sm.WLS(Y[u], Z[u], weights=K[u]).fit().params if adj and u.any() else np.zeros(n)
    e = np.zeros(n)
    for i in I[on]: g = 1 - D[i]; e[i] = (2 * D[i] - 1) * (Y[i] - M[i] @ (Y + mu[g][i] - mu[g]))
    tau = e[on].mean(); s2 = np.zeros(n)
    for i in I:
        c = I[(D == D[i]) & (I != i)]; q = dist[i, c]; t = np.sort(q)[1]; j = c[q <= t * (1 + 1e-9) + 1e-14]; s2[i] = len(j) / (len(j) + 1) * (Y[i] - Y[j].mean()) ** 2
    V = ((e[on] - tau) ** 2).sum() + ((np.where(D == 0, K ** 2 - K2, 0) if att else K ** 2 + 2 * K * on - K2) * s2).sum(); return [tau, np.sqrt(V) / on.sum()]
def maha(X): S = np.linalg.inv(np.cov(X.T).reshape(X.shape[1], -1)); return np.array([np.sqrt(np.maximum(np.einsum('ij,jk,ik->i', X - x, S, X - x), 0)) for x in X])
Q = maha(X); es = lambda o: [o['est'], o['se']]
for att in (True, False):
    e = 'att' if att else 'ate'
    for k in (1, 3):
        chk(f'vizinho, {e}, k = {k}', es(run(effect=e, k=k, adjust=False)), ai(Q, k, att, False), 1e-8); chk(f'vizinho com correção de viés, {e}, k = {k}', es(run(effect=e, k=k)), ai(Q, k, att, True), 1e-8)
        chk(f'escore, {e}, k = {k}', es(run(effect=e, k=k, method='ps')), ai(np.abs(ps[:, None] - ps), k, att, False), 1e-7)
    chk(f'escore com distância máxima, {e}', es(run(effect=e, k=2, method='ps', caliper=.002)), ai(np.abs(ps[:, None] - ps), 2, att, False, cal=.002), 1e-7)
Z = d[['q', 'h']].values.astype(float); chk('vizinho com muitos empates', es(run(covs=['q', 'h'], k=2, adjust=False)), ai(maha(Z), 2, True, False, X=Z), 1e-8)
# sanduíche: empilha os momentos e deriva numericamente
def stack(f, th): # f(th) → momentos por linha (n × q)
    G = np.array([(f(th + h).mean(0) - f(th - h).mean(0)) / 2e-5 for h in np.eye(len(th)) * 1e-5]).T; A = np.linalg.inv(G); S = f(th); return np.sqrt(np.diag(A @ (S.T @ S / n) @ A.T) / n)
q = Xc.shape[1]; b0, b1 = np.linalg.lstsq(Xc[D == 0], Y[D == 0], rcond=None)[0], np.linalg.lstsq(Xc[D == 1], Y[D == 1], rcond=None)[0]; P = lambda t: expit(Xc @ t)
def ipw(att):
    w = lambda p: (D, (1 - D) * p / (1 - p)) if att else (D / p, (1 - D) / (1 - p)); w1, w0 = w(ps); t0 = np.r_[m.params, np.average(Y, weights=w1), np.average(Y, weights=w0)]
    f = lambda t: np.c_[Xc * (D - P(t[:q]))[:, None], w(P(t[:q]))[0] * (Y - t[q]), w(P(t[:q]))[1] * (Y - t[q + 1])]; G = np.array([(f(t0 + h).mean(0) - f(t0 - h).mean(0)) / 2e-5 for h in np.eye(q + 2) * 1e-5]).T; A = np.linalg.inv(G); S = f(t0); V = A @ (S.T @ S / n) @ A.T / n; c = np.r_[np.zeros(q), 1, -1]; return [t0[q] - t0[q + 1], np.sqrt(c @ V @ c)]
def dr(att):
    def g(t): p, e0, e1 = P(t[:q]), Y - Xc @ t[q:2 * q], Y - Xc @ t[2 * q:3 * q]; return (D - (1 - D) * p / (1 - p)) * e0 - D * t[-1] if att else D / p * e1 + Xc @ t[2 * q:3 * q] - (1 - D) / (1 - p) * e0 - Xc @ t[q:2 * q] - t[-1]
    f = lambda t: np.c_[Xc * (D - P(t[:q]))[:, None], Xc * ((1 - D) * (Y - Xc @ t[q:2 * q]))[:, None], Xc * (D * (Y - Xc @ t[2 * q:3 * q]))[:, None], g(t)]; t0 = np.r_[m.params, b0, b1, 0.]; tau = g(t0).sum() / (D.sum() if att else n); t0[-1] = tau; return [tau, stack(f, t0)[-1]]
for att in (True, False): e = 'att' if att else 'ate'; chk(f'IPW, {e}: momentos empilhados', es(run(effect=e, method='ipw')), ipw(att), 1e-6); chk(f'duplamente robusto, {e}: momentos empilhados', es(run(effect=e, method='aipw')), dr(att), 1e-6)
T = TreatmentEffect(sm.OLS(Y, Xc), D, results_select=m)
for k, nm in (('ipw', 'IPW'), ('aipw', 'duplamente robusto')): v = getattr(T, k)().summary_frame().iloc[0]; chk(f'{nm}, ate (statsmodels)', es(run(effect='ate', method=k)), [v.iloc[0], v.iloc[1]], 1e-4)
o = run(d='g'); chk('tratamento em texto', es(o), es(run()), 1e-10); chk('tratado = nao: sinal trocado no efeito médio', -run(d='g', treated='nao', effect='ate')['est'], run(effect='ate')['est'], 1e-9)
sd = np.sqrt((X[D == 1].var(0) + X[D == 0].var(0)) / 2); w = np.where(D == 1, 1, ps / (1 - ps)); chk('diferença padronizada antes e depois', [[v['before'], v['after']] for v in run(method='ipw')['balance']], np.c_[(X[D == 1].mean(0) - X[D == 0].mean(0)) / sd, (X[D == 1].mean(0) - np.average(X[D == 0], axis=0, weights=w[D == 0])) / sd], 1e-6)
if shutil.which('Rscript'):
    pd.DataFrame(np.c_[Y, D, X], columns=['Y', 'D', 'a', 'b', 'v', 'w']).to_csv('/tmp/pm.csv', index=False); R = 'suppressMessages(library(Matching));d<-read.csv("/tmp/pm.csv");X<-as.matrix(d[,3:6]);for(e in c("ATT","ATE"))for(k in c(1,3))for(z in c(FALSE,TRUE)){m<-Match(d$Y,d$D,X,estimand=e,M=k,Weight=2,BiasAdjust=z,tolerance=1e-14,distance.tolerance=1e-14,Var.calc=2);cat(format(c(m$est,m$se),digits=15),"\\n")}'
    q_ = subprocess.run(['Rscript', '-e', R], capture_output=True, text=True); L = [np.array(x.split(), float) for x in q_.stdout.splitlines() if x.strip()]; q_.returncode and print(q_.stderr[-300:]); i = 0
    for e in ('att', 'ate'):
        for k in (1, 3):
            for z in (False, True): o = run(effect=e, k=k, adjust=z); chk(f'Matching (R), {e}, k = {k}{", correção de viés" if z else ""}: efeito', o['est'], L[i][0], 1e-6); print(f'      erro-padrão: Slope {o["se"]:.5f} · Matching {L[i][1]:.5f}'); i += 1
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
