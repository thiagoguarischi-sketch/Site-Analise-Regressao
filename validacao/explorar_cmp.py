"""Confere o raio-X da base, o mapa de correlações, a curva e as regras da sugestão de modelo. Uso: python explorar_cmp.py"""
import json, os, subprocess
import numpy as np, pandas as pd, statsmodels.api as sm
A = os.path.dirname(os.path.abspath(__file__)); ruim = 0
def chk(nome, a, b, tol=1e-9):
    global ruim
    a, b = np.ravel(np.array(a, float)), np.ravel(np.array(b, float)); ok = a.shape == b.shape and np.array_equal(np.isnan(a), np.isnan(b))
    e = np.nanmax(np.abs(a - b) / np.maximum(np.abs(b), 1e-3)) if ok else np.nan; ok = ok and e <= tol; ruim += not ok
    print(f"{'ok  ' if ok else 'ERRO'} {nome:60} {e:.1e}")
J = """const F=require('fs'),d=['../src','../Site RL/src'].find(d=>F.existsSync(d))+'/core/',q=JSON.parse(F.readFileSync(0));
const src=F.readFileSync(d+'limpeza.js','utf8')+F.readFileSync(d+'explorar.js','utf8').replace(/^import .*$/m,'').replace(/^const has = .*$/m,'');
(async()=>{const T=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));console.log(JSON.stringify(q.map(([f,...a])=>T[f](...a))))})()"""
def js(q): return json.loads(subprocess.run(['node', '-e', J], cwd=A, input=json.dumps(q), capture_output=True, text=True, check=True, encoding='utf-8').stdout)
g = np.random.default_rng(9); n = 300
D = pd.DataFrame({'a': g.normal(50, 9, n), 'exp': g.exponential(1e5, n), 'emp': g.integers(0, 6, n).astype(float), 'ano': 1900. + np.arange(n), 'mini': g.normal(0, 1e-7, n)})
D['b'] = .7 * D.a + g.normal(0, 5, n); D['cte'] = 4.2
V = D.copy(); V[g.random(V.shape) < .12] = np.nan; V['cte'] = 4.2
L = lambda X: [[None if np.isnan(v) else float(v) for v in X[c]] for c in X]
for nome, X in (('base completa', D), ('base com vazios', V)):
    r = js([['describe', c, 'num'] for c in L(X)])
    for k, f in dict(n=X.count(), missing=X.isna().sum(), distinct=X.nunique(), mean=X.mean(), min=X.min(), q1=X.quantile(.25), median=X.median(), q3=X.quantile(.75), max=X.max()).items(): chk(f'{nome}: {k}', [d[k] for d in r], f)
    chk(f'{nome}: desvio-padrão', [d['sd'] for d in r[:-1]], X.std()[:-1])
    q1, q3 = X.quantile(.25), X.quantile(.75); w = 1.5 * (q3 - q1); chk(f'{nome}: extremos', [d['outliers'] for d in r[:-1]], ((X < q1 - w) | (X > q3 + w)).sum()[:-1])
    for d, c in zip(r[:-1], X): chk(f'{nome}: histograma {c}', d['hist']['counts'], np.histogram(X[c].dropna(), len(d['hist']['counts']))[0])
    for m, res in zip(('pearson', 'spearman'), js([['corrMatrix', L(X), m] for m in ('pearson', 'spearman')])):
        R = X.corr(m).copy(); R.loc['cte', :] = np.nan; R.loc[:, 'cte'] = np.nan; chk(f'{nome}: {m}', [[np.nan if v is None else v for v in l] for l in res['r']], R)
        N = X.notna().astype(int); chk(f'{nome}: {m}, linhas por par', res['n'], N.T @ N)
for nome, x in (('normal', D.a), ('ano', D.ano)):  # F do termo ao quadrado = t² no MQO
    y = 3 + 2 * x + .04 * (x - x.mean()) ** 2 + g.normal(0, 8, n); m = sm.OLS(y, sm.add_constant(np.c_[x - x.mean(), (x - x.mean()) ** 2])).fit(); t2 = m.tvalues.iloc[2] ** 2
    c = js([['curvePart', list(x), list(y)]])[0]; chk(f'curva ({nome}): F e R² parcial', [c['F'], c['partial']], [t2, t2 / (t2 + n - 3)], 1e-7)
# regras da sugestão: a primeira da lista
x1, x2 = list(D.a), list(g.normal(0, 1, n)); y = list(2 * D.a + g.normal(0, 9, n)); lin = lambda **k: ['suggest', {'x': x1, **k}]
casos = [('Y com dois valores', lin(y=[float(v > 100) for v in y], xs=[x1]), 'logistica'), ('Y em texto com dois valores', lin(y=['sim' if v > 100 else 'não' for v in y], two=True, xs=[x1]), 'logistica'),
    ('contagem', lin(y=list(map(float, g.poisson(1.5, n))), xs=[x1]), 'poisson'), ('painel', lin(y=y, xs=[x1], panel={'id': 'a', 'time': 'b'}), 'painel'), ('X quase iguais', lin(y=y, xs=[x1, [v * 2 + e / 9 for v, e in zip(x1, x2)]]), 'regularizada'),
    ('vários X', lin(y=y, xs=[x1, x2]), 'multipla'), ('um X em reta', lin(y=y, xs=[x1]), 'nova'), ('um X em curva', lin(y=[(v - 50) ** 2 for v in x1], xs=[x1]), 'polinomial'), ('só data e Y', ['suggest', {'y': y, 'xs': [], 'dated': True}], 'serie'), ('Y constante', lin(y=[1.] * n, xs=[x1]), '')]
for (nome, _, certo), r in zip(casos, js([c[1] for c in casos])):
    ok = bool(r) and r[0]['model'] == certo; ruim += not ok; print(f"{'ok  ' if ok else 'ERRO'} sugestão: {nome} → {r[0]['model'] if r else '(nada)'}")
P = [(['A', 'A', 'B', 'B'], [1, 2, 1, 2], True), (['A', 'A', 'B', 'B'], [1, 1, 1, 2], False), (['A', 'B', 'C', 'D'], [1, 2, 3, 4], False)]
for (i, t, certo), r in zip(P, js([['isPanel', i, t] for i, t, _ in P])): ruim += r != certo; print('ok  ' if r == certo else 'ERRO', 'painel:', i, t, r)
print('TUDO OK' if not ruim else f'{ruim} ERRO(S)')
