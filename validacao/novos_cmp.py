"""Confere erros robustos (HC1 e HC3), Ridge e Lasso com vários X, o comparador de modelos e o tratamento de vazios e extremos. Uso: python novos_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm
from sklearn.linear_model import Ridge, Lasso
warnings.filterwarnings('ignore')
A = os.path.dirname(os.path.abspath(__file__)); ruim = 0
def chk(nome, a, b, tol):
    global ruim
    a, b = np.ravel(np.array(a, float)), np.ravel(np.array(b, float)); e = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-3)) if a.shape == b.shape else np.nan; ok = e <= tol; ruim += not ok
    print(f"{'ok  ' if ok else 'ERRO'} {nome:66} {e:.1e}")
J = """const q=JSON.parse(require('fs').readFileSync(0));(async()=>{const L=require('../server/compute/linear'),R=require('../server/compute/regularized'),C=require('../server/compute/compare');
const F=require('fs'),src=F.readFileSync(['../src','../Site RL/src'].find(d=>F.existsSync(d))+'/core/limpeza.js','utf8'),T=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
console.log(JSON.stringify(q.map(d=>d.f==='simples'?L.compute(d.X[0],d.y,d.t):d.f==='multipla'?L.computeMultiple(d.X,d.y,d.t):d.f==='rr'?R.computeRegularizedMulti(d.X,d.y,d.l):d.f==='limpa'?T.treat(d.cols,d.o):C.compareModels(d.X,d.y))))})()"""
def js(q): return json.loads(subprocess.run(['node', '-e', J], cwd=A, input=json.dumps(q), capture_output=True, text=True, check=True, encoding='utf-8').stdout)
g = np.random.default_rng(4); n = 90
ano = np.arange(1930., 1930 + n); a = g.uniform(10, 900, n); b = .3 * a + g.normal(0, 40, n); c = g.exponential(2, n) * 1e4
y = 50 + 1.4 * a - 2 * b + .001 * c + g.normal(0, 1, n) * (5 + .15 * a); X = [a, b, c]; L = lambda v: [list(map(float, x)) for x in v]

# 1. erros robustos: statsmodels
q = [dict(f='simples', X=L([x]), y=list(y), t=t) for x in (a, ano) for t in ('hc1', 'hc3')] + [dict(f='multipla', X=L(X + [ano]), y=list(y), t=t) for t in ('hc1', 'hc3')]
o = js(q); i = 0
for nome, D in (('X', [a]), ('ano', [ano]), ('múltipla com ano', X + [ano])):
    for t in ('HC1', 'HC3'):
        m = sm.OLS(y, sm.add_constant(np.column_stack(D))).fit(cov_type=t, use_t=True); r = o[i]; i += 1
        se, p = ([r['se_b0'], r['se_b1']], [r['p_b0'], r['p_b1']]) if len(D) == 1 else (r['se_beta'], r['p_beta'])
        F = m.f_test(np.eye(len(D) + 1)[1:])
        chk(f'{t} {nome}: erros-padrão, p, F e p do F', [*se, *p, r['Fstat'], r['pF']], [*m.bse, *m.pvalues, float(F.fvalue), float(F.pvalue)], 1e-6)
        x0 = np.array([1, *[np.max(d) * 1.01 for d in D]]); V = np.array(r['V']); d0 = np.array([1, *[x - np.mean(d) for x, d in zip(x0[1:], D)]])
        chk(f'{t} {nome}: erro da média prevista', np.sqrt(d0 @ V @ d0), np.sqrt(x0 @ m.cov_params() @ x0), 1e-6)

# 2. Ridge e Lasso: scikit-learn em variáveis padronizadas; validação cruzada refeita bloco a bloco
P = np.column_stack([g.normal(size=(40, 12))]); P[:, 1] = P[:, 0] + .05 * g.normal(size=40); yp = P[:, 0] * 3 - P[:, 4] * 2 + g.normal(size=40)
W = g.normal(size=(10, 14)); yw = W[:, 2] * 4 + g.normal(size=10)  # mais variáveis do que linhas
def ajusta(M, Xs, v):
    m, s, ym, ys = Xs.mean(0), Xs.std(0), v.mean(), v.std(); f = M().fit((Xs - m) / s, (v - ym) / ys); co = f.coef_ * ys / s; return ym - co @ m, co
def cv(M, Xs, v, K):
    e = np.zeros(len(v)); f = np.arange(len(v)) % K
    for k in range(K): b0, co = ajusta(M, Xs[f != k], v[f != k]); e[f == k] = v[f == k] - b0 - Xs[f == k] @ co
    return np.sqrt(np.mean(e ** 2))
for nome, Xs, v, lam in (('3 X, n=90', np.column_stack(X), y, .2), ('12 X, dois quase iguais, n=40', P, yp, .15), ('14 X, n=10', W, yw, .4)):
    r = js([dict(f='rr', X=L(Xs.T), y=list(map(float, v)), l=lam)])[0]; K = len(v) if len(v) <= 50 else 10
    R, S = (lambda: Ridge(alpha=lam, solver='svd', fit_intercept=False)), (lambda: Lasso(alpha=lam / 2, tol=1e-14, max_iter=10**6, fit_intercept=False))
    for m, M in (('ridge', R), ('lasso', S)):
        b0, co = ajusta(M, Xs, v); chk(f'{m} {nome}: coeficientes', [r[m]['b0'], *r[m]['betas']], [b0, *co], 1e-6); chk(f'{m} {nome}: erro fora da amostra', r['cv'][m], cv(M, Xs, v, K), 1e-5)
    if r['ols']: chk(f'MQO {nome}: coeficientes e erro fora da amostra', [r['ols']['b0'], *r['ols']['betas'], r['cv']['ols']], [*sm.OLS(v, sm.add_constant(Xs)).fit().params, cv(lambda: Ridge(alpha=1e-12, solver='svd', fit_intercept=False), Xs, v, K)], 1e-6)
    else: print(f"{'ok  ' if len(v) < Xs.shape[1] + 2 else 'ERRO'} MQO {nome}: sem solução, como esperado"); ruim += len(v) >= Xs.shape[1] + 2
    s = r['sweepLasso'][8]; chk(f'caminho do lasso {nome}', s['std'], ajusta(lambda: Lasso(alpha=s['lambda'] / 2, tol=1e-14, max_iter=10**6, fit_intercept=False), Xs, v)[1] * Xs.std(0) / v.std(), 1e-6)

# 3. comparador: cada erro refeito em Python, com a escolha do λ dentro do treino
def grade(Xs, v, m):
    k, t = len(v), 2 * np.max(np.abs(((Xs - Xs.mean(0)) / Xs.std(0)).T @ ((v - v.mean()) / v.std()) / len(v)))
    return sorted({float(f'{x:.1e}') for x in ([k * 10 ** (-4 + i * .25) for i in range(25)] if m == 'ridge' else [t * 10 ** (-3 + i * .125) for i in range(25)])})
def penal(m, l): return (lambda: Ridge(alpha=l, solver='svd', fit_intercept=False)) if m == 'ridge' else (lambda: Lasso(alpha=l / 2, tol=1e-10, max_iter=10**6, fit_intercept=False))
def melhor(Xs, v, m): return min(grade(Xs, v, m), key=lambda l: cv(penal(m, l), Xs, v, len(v) if len(v) <= 50 else 10))
D = np.column_stack(X); r = js([dict(f='cmp', X=L(X), y=list(y))])[0]; f = np.arange(n) % 10; quad = {}
def fora(aj):
    e = np.zeros(n)
    for k in range(10): e[f == k] = y[f == k] - aj(D[f != k], y[f != k])(D[f == k])
    return e
for m in r['models']:
    if m['id'] == 'mean': aj = lambda T, v: (lambda Q: np.full(len(Q), v.mean())); Dm = np.ones((n, 1))
    elif m['id'] in ('linear', 'poly'): j, d = m['x'], m['degree']; aj = lambda T, v: (lambda Q, c=np.polynomial.Polynomial.fit(T[:, j], v, d): c(Q[:, j])); z = (D[:, j] - D[:, j].mean()) / D[:, j].std(); Dm = np.column_stack([z ** p for p in range(d + 1)])
    elif m['id'] == 'multiple': aj = lambda T, v: (lambda Q, c=sm.OLS(v, sm.add_constant(T)).fit().params: sm.add_constant(Q, has_constant='add') @ c); Dm = sm.add_constant(D)
    else:
        def aj(T, v): b0, co = ajusta(penal(m['id'], melhor(T, v, m['id'])), T, v); return lambda Q: b0 + Q @ co
        Dm = None; chk(f"comparador {m['id']}: λ", m['lambda'], melhor(D, y, m['id']), 1e-9)
    e = fora(aj); quad[(m['id'], m.get('x'), m.get('degree'))] = (e ** 2, m); nome = f"{m['id']} x{m.get('x', '')} g{m.get('degree', '')}"
    chk(f'comparador {nome}: RMSE e MAE fora da amostra', [m['rmse'], m['mae']], [np.sqrt(np.mean(e ** 2)), np.mean(np.abs(e))], 1e-5)
    if Dm is not None: s = sm.OLS(y, Dm).fit(); chk(f'comparador {nome}: R² ajustado, AIC e BIC', [m['r2adj'], m['aic'], m['bic']], [s.rsquared_adj if Dm.shape[1] > 1 else 0, s.aic + 2, s.bic + np.log(n)], 1e-8)
eb, mb = min(quad.values(), key=lambda t: t[0].mean()); emp = [m for e, m in quad.values() if m is mb or (e - eb).mean() <= (e - eb).std(ddof=1) / np.sqrt(n)]
chk('comparador: empates e indicado', [sum(m['tie'] for m in r['models']), sum(m['pick'] and m['p'] == min(z['p'] for z in emp) for m in r['models'])], [len(emp), 1], 0)

# 4. vazios e extremos: pandas
s = pd.Series([4., None, 5, 7, None, None, 6, 80, 5, 6, 4, -60, 5, None]); c2 = pd.Series(np.arange(14.)); N = lambda v: [None if pd.isna(x) else float(x) for x in v]
q1, q3 = s.quantile([.25, .75]); lo, hi = q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1); den = s.between(lo, hi) | s.isna(); base = dict(cols=[N(s), N(c2)])
esp = {('drop', 'keep'): s, ('median', 'keep'): s.fillna(s.median()), ('mean', 'keep'): s.fillna(s.mean()), ('prev', 'keep'): s.ffill(), ('interp', 'keep'): s.interpolate(limit_area='inside'),
       ('median', 'cap'): s.clip(lo, hi).fillna(s.clip(lo, hi).median()), ('drop', 'drop'): s.where(den), ('interp', 'drop'): s[den].interpolate(limit_area='inside').reindex(s.index)}
for (v, x), ref in esp.items():
    r = js([dict(f='limpa', **base, o=dict(miss=v, out=x))])[0]; ref = ref.dropna(); chk(f'vazios={v} extremos={x}: linhas e valores', [*r['rows'], *r['cols'][0]], [*ref.index, *ref], 1e-12)
print('TUDO OK' if not ruim else f'{ruim} diferença(s) fora da tolerância'); raise SystemExit(bool(ruim))
