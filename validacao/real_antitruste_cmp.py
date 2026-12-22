"""Confere a demanda logit, a simulação de fusão e a regressão descontínua em bases reais: cereais de Nevo (2000), via pyblp, e Senado
dos EUA (Cattaneo, Frandsen e Titiunik, 2015), via rdrobust. Uso: pip install pyblp rdrobust rddensity; python real_antitruste_cmp.py"""
import io, json, os, subprocess, warnings
from contextlib import redirect_stdout
import numpy as np, pandas as pd, pyblp, rdrobust as R
from rddensity import rddensity
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__))); pyblp.options.verbose = False; bad = 0
def run(f, d, **p):
    m, n = f.split('.'); js = f"const q=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(require('../server/compute/{m}').{n}({{columns:q.d}},q.p)))"
    return json.loads(subprocess.run(['node', '-e', js], input=json.dumps(dict(d={k: d[k].tolist() for k in d}, p=p)), capture_output=True, text=True, check=True).stdout)
def chk(nome, a, b, tol):
    global bad
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); dif = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-8)) if a.shape == b.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:58} dif. {dif:.1e}')
N = pd.read_csv(pyblp.data.NEVO_PRODUCTS_LOCATION); I = [f'demand_instruments{i}' for i in range(20)]; m0 = N.market_ids.iloc[0]
d = N[['market_ids', 'product_ids', 'firm_ids', 'shares', 'prices', *I]].assign(M=1.0)
o = run('demand.estimateDemand', d, market='market_ids', product='product_ids', qty='shares', price='prices', size='M', firm='firm_ids', fe=['product_ids'], instruments=I, se='hc1', simMarket=m0, merge=dict(firms=['1', '2'], efficiency=0))
q = pyblp.Problem(pyblp.Formulation('0 + prices', absorb='C(product_ids)'), N).solve(method='1s', se_type='robust')
chk('cereais: coeficiente de preço (2SLS, EF de produto)', -o['alpha'], q.beta[0, 0], 1e-8); print(f"      alfa = {o['alpha']:.4f}; EP: Slope {o['alpha_se']:.4f}, pyblp {q.beta_se[0, 0]:.4f} (o Slope corrige graus de liberdade)")
chk('cereais: EP robusto sem a correção de graus de liberdade', o['alpha_se'] * np.sqrt((len(N) - 25) / len(N)), q.beta_se[0, 0], 1e-6)
E = np.concatenate([np.diag(e[:, :np.count_nonzero(N.market_ids == t)]) for t, e in ((t, q.compute_elasticities(market_id=t)) for t in N.market_ids.unique())]); chk('cereais: elasticidade própria média', o['elasticity']['own_mean'], E.mean(), 1e-8)
c = q.compute_costs(); novo = N.firm_ids.replace(2, 1); P = q.compute_prices(firm_ids=novo, costs=c); s = (N.market_ids == m0).values; g = o['merger']['products']
chk('cereais: custos marginais', [v['marginal_cost'] for v in g], c[s, 0], 1e-7); chk('cereais: preços depois da fusão das empresas 1 e 2', [v['price_post'] for v in g], P[s, 0], 1e-7)
S = pd.read_csv(os.path.join(os.path.dirname(R.__file__), 'data', 'rdrobust_RDsenate.csv'))[['margin', 'vote']].dropna(); S.columns = ['x', 'y']
with redirect_stdout(io.StringIO()): r = R.rdrobust(S.y, S.x); z = rddensity(S.x.values, c=0)
o = run('rd.estimateRD', S, y='y', x='x', cutoff=0); chk('Senado: janelas', [o['h'], o['b']], r.bws.iloc[:, 0], 1e-7)
chk('Senado: efeito e erros-padrão', [o['conv']['est'], o['conv']['se'], o['rob']['est'], o['rob']['se'], o['rob']['p']], [r.coef.iloc[0, 0], r.se.iloc[0, 0], r.coef.iloc[1, 0], r.se.iloc[2, 0], r.pv.iloc[2, 0]], 1e-6)
chk('Senado: teste de densidade', [o['density']['t'], o['density']['p']], [z.test['t_jk'], z.test['p_jk']], 1e-6)
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER'); raise SystemExit(bool(bad))
