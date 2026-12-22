# Confere a perda inesperada: fórmula (scipy), distribuição exata (integração binomial) e simulação independente (numpy).
import json, os, subprocess, numpy as np
from scipy import stats
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); N = stats.norm
def run(d, p): return json.loads(subprocess.run(['node', '-e', "const {unexpectedLoss:f}=require(process.argv[1]+'/server/compute/capital.js');const q=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(f(q.d,q.p)))", R], input=json.dumps(dict(d=d, p=p)), capture_output=True, text=True, check=True).stdout)
rel = lambda a, b: abs(a / b - 1)
mix = lambda p, lo, hi, k: (lambda w: lo * w + hi * (1 - w))((1 - np.exp(-k * p)) / (1 - np.exp(-k)))
RHO = dict(varejo=lambda p: mix(p, .03, .16, 35), rotativo=lambda p: p * 0 + .04, imobiliario=lambda p: p * 0 + .15, empresas=lambda p: mix(p, .12, .24, 50), fixa=lambda p: p * 0 + .1)
g = np.random.default_rng(9); n = 1500; P = g.beta(1, 12, n); L = g.uniform(.2, .7, n); E = g.lognormal(8, 1.3, n); G = g.choice(list('ABC'), n)
D = dict(pd=P.tolist(), lgd=L.tolist(), ead=E.tolist(), y=(g.random(n) < P).astype(int).tolist(), isTest=[0] * n, group=G.tolist())
print('1. Fórmula x scipy; simulação do site x simulação independente (200 mil)')
for m, q in (('varejo', .999), ('rotativo', .99), ('imobiliario', .995), ('empresas', .999), ('fixa', .99)):
    r = run(D, dict(rhoMode=m, rho=.1, conf=q)); h = RHO[m](P); w = L * E
    k = w * (N.cdf((N.ppf(P) + np.sqrt(h) * N.ppf(q)) / np.sqrt(1 - h)) - P); s = {a['label']: a['ul'] for a in r['groups']}
    f = max(rel(r['formula']['ul'], k.sum()), np.max(np.abs(np.array(r['capital']) / k - 1)), max(rel(s[a], k[G == a].sum()) for a in 'ABC'))
    X = np.concatenate([(g.random((2000, n)) < N.cdf((N.ppf(P) - np.sqrt(h) * z[:, None]) / np.sqrt(1 - h))) @ w for z in g.standard_normal((100, 2000))])
    v = np.quantile(X, q); print(f"   {m:12s} q={q}: fórmula {f:.0e} | VaR site {r['mc']['var']:.0f} ref {v:.0f} ({100 * (r['mc']['var'] / v - 1):+.1f}%) | ES {100 * (r['mc']['es'] / X[X >= v].mean() - 1):+.1f}% | dp {100 * (r['mc']['sd'] / X.std() - 1):+.1f}% | média {100 * (r['mc']['mean'] / r['el'] - 1):+.2f}%")
print('2. Carteira homogênea x distribuição exata'); x, wt = np.polynomial.hermite_e.hermegauss(200); wt = wt / wt.sum()
for n, p, h in ((100, .05, .1), (1000, .02, .15), (3000, .08, .04)):
    r = run(dict(pd=[p] * n, lgd=[1] * n, ead=[1] * n, y=[0] * n, isTest=[0] * n, group=['A'] * n), dict(rhoMode='fixa', rho=h, conf=.999))
    z = np.linspace(-8, 8, 8001); cdf = (N.pdf(z)[:, None] * stats.binom.cdf(np.arange(n + 1), n, N.cdf((N.ppf(p) - np.sqrt(h) * z) / np.sqrt(1 - h))[:, None])).sum(0) * (z[1] - z[0])
    print(f'   n={n}:', [(l['q'], l['mc'], int(np.searchsorted(cdf, l['q']))) for l in r['levels']], 'fórmula 99,9%:', round(r['formula']['var'], 1))
