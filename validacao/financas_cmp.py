"""Confere CAPM, carteira eficiente, estudo de evento e o preparo de séries. Uso: python financas_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, pandas as pd, statsmodels.api as sm
from scipy import stats
from scipy.optimize import minimize
warnings.filterwarnings('ignore'); A = os.path.dirname(os.path.abspath(__file__)); ruim = 0
def chk(nome, a, b, tol=1e-9, piso=1e-6):
    global ruim
    a, b = np.ravel(np.array(a, float)), np.ravel(np.array(b, float)); ok = a.shape == b.shape and np.array_equal(np.isnan(a), np.isnan(b))
    e = np.nanmax(np.abs(a - b) / np.maximum(np.abs(b), piso)) if ok else np.nan; ok = ok and e <= tol; ruim += not ok
    print(f"{'ok  ' if ok else 'ERRO'} {nome:62} {e:.1e}")
J = """const F=require('fs'),S=['../src','../Site RL/src'].find(d=>F.existsSync(d)),q=JSON.parse(F.readFileSync(0)),X=require('../server/compute/financas');
const sem=f=>F.readFileSync(S+f,'utf8').replace(/^import .*$/gm,''),src=sem('/ui/datas.js')+sem('/core/series.js');
(async()=>{const T=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));console.log(JSON.stringify(q.map(([f,...a])=>{try{return (X[f]||T[f])(...a)}catch(e){return {erro:e.message}}})))})()"""
def js(q): return json.loads(subprocess.run(['node', '-e', J], cwd=A, input=json.dumps(q), capture_output=True, text=True, check=True, encoding='utf-8').stdout)
g = np.random.default_rng(12); L = lambda v: [None if pd.isna(x) else float(x) for x in v]
def precos(R): return 100 * np.vstack([np.ones(R.shape[1]), np.cumprod(1 + R, axis=0)])

# 1. CAPM: MQO com erros robustos do statsmodels, na amostra toda e em cada janela
for n, hc in ((160, 'HC3'), (600, 'HC1')):
    m = g.normal(.0005, .011, n); a = .0002 + 1.3 * m + g.standard_t(5, n) * .009; P = precos(np.c_[a, m]); rf = np.abs(g.normal(.0004, .0001, n)); w = 60
    r = js([['capm', dict(ys=L(P[:, 0]), xs=L(P[:, 1]), values=L(rf)), dict(perYear=252, window=w)]])[0]
    y, x = a - rf, m - rf; f = sm.OLS(y, sm.add_constant(x)).fit(cov_type=hc, use_t=True); ci = f.conf_int()
    chk(f'CAPM {n}: alfa, beta, EP, IC, p, R²', [r['alpha'], r['beta'], r['se_alpha'], r['se_beta'], *r['ci_beta'], *r['ci_alpha_year'], r['p_alpha'], r['p_beta1'], r['r2']],
        [*f.params, *f.bse, *ci[1], *(ci[0] * 252), f.pvalues[0], 2 * stats.t.sf(abs((f.params[1] - 1) / f.bse[1]), n - 2), f.rsquared], 1e-7)
    chk(f'CAPM {n}: retorno e risco ao ano', [r['ret_asset'], r['ret_index'], r['vol_asset'], r['vol_index'], r['rf_year']], [a.mean() * 252, m.mean() * 252, a.std(ddof=1) * 252 ** .5, m.std(ddof=1) * 252 ** .5, rf.mean() * 252])
    ref = []
    for e in range(w, n + 1): q = sm.OLS(y[e-w:e], sm.add_constant(x[e-w:e])).fit(cov_type='HC1', use_t=True); ref.append([q.params[1], *q.conf_int()[1]])
    chk(f'CAPM {n}: beta móvel com IC', r['rolling'], ref, 1e-7)

# 2. carteira: otimizador do scipy (SLSQP) e condições de ótimo
pior = 0
for caso, (k, n, cap) in enumerate([(2, 80, 1), (3, 120, .5), (5, 300, 1), (8, 500, .3), (10, 250, .15), (15, 600, .2), (15, 700, 1), (4, 200, .25), (6, 150, .4)]):
    B = g.normal(0, .01, (n, 2)); R = g.normal(.0003, .0006, k) + B @ g.normal(.6, .5, (2, k)) + g.normal(0, 1, (n, k)) * g.uniform(.005, .02, k); P = precos(R); rf = .0001; own = g.uniform(0, 5, k)
    r = js([['portfolio', dict(matrix=P.tolist()), dict(cap=cap, rf=rf, perYear=252, weights=L(own), train=.7)]])[0]
    if 'erro' in r: print('ERRO', caso, r['erro']); ruim += 1; continue
    mu, C = R.mean(0), np.cov(R.T); con = [dict(type='eq', fun=lambda w: w.sum() - 1)]; bd = [(0, cap)] * k; op = dict(ftol=1e-15, maxiter=2000)
    def melhor(f, extra=[]): return min((minimize(f, s, bounds=bd, constraints=con + extra, method='SLSQP', options=op) for s in (np.full(k, 1 / k), *(np.array(t) for t in r['turning'][:3]))), key=lambda z: z.fun if z.success or z.status == 8 else 9e9)
    W = np.array(r['turning']); fora = max(np.abs(W.sum(1) - 1).max(), -W.min(), W.max() - cap); chk(f'carteira {caso}: soma 1 e limites', [max(fora, 0)], [0], 1e-9, 1)
    v = lambda w: w @ C @ w * 1e4; mv = melhor(v); a = np.array(r['picks']['minvar']['w']); d = v(a) / mv.fun - 1; chk(f'carteira {caso}: menor risco não perde do SLSQP', [max(d, 0)], [0], 1e-7, 1); pior = max(pior, abs(d))
    if 'top' in r['picks']:
        s = lambda w: -(w @ mu - rf) / np.sqrt(w @ C @ w); ms = melhor(s); a = np.array(r['picks']['top']['w']); d = s(a) / ms.fun - 1; chk(f'carteira {caso}: maior Sharpe não perde do SLSQP', [max(-d, 0)], [0], 1e-7, 1); pior = max(pior, abs(d))
    for q in np.linspace(.1, .9, 4) if len(W) > 1 else []:  # ponto da fronteira com o mesmo retorno
        F = np.array(r['turning']); rr = F @ mu; alvo = rr[-1] + q * (rr[0] - rr[-1]); i = max(j for j in range(len(rr) - 1) if rr[j] >= alvo - 1e-18); t = (rr[i] - alvo) / (rr[i] - rr[i + 1]) if rr[i] != rr[i + 1] else 0; w = F[i] + t * (F[i + 1] - F[i])
        z = melhor(v, [dict(type='eq', fun=lambda x, a=alvo: (x @ mu - a) * 1e3)]); ok = v(w) <= z.fun * (1 + 1e-6); ruim += not ok
        if not ok: print('ERRO', caso, 'fronteira', q, v(w), z.fun)
    p = r['picks']['equal']; e = np.full(k, 1 / k); chk(f'carteira {caso}: retorno, risco e Sharpe', [p['ret'], p['vol'], p['sharpe']], [e @ mu * 252, (e @ C @ e * 252) ** .5, (e @ mu - rf) * 252 / (e @ C @ e * 252) ** .5])
    t = r['test']; c = t['cut']; T = R[c:]; o = own / own.sum(); p = t['picks']['own']; chk(f'carteira {caso}: fora da amostra', [p['after']['ret'], p['after']['vol'], p['path'][-1]], [(T @ o).mean() * 252, (T @ o).std(ddof=1) * 252 ** .5, 100 * np.prod(1 + T @ o)])
    M = R[:c]; mc = np.cov(M.T); a = np.array(t['picks']['minvar']['w']); chk(f'carteira {caso}: pesos do teste só usam o passado', [a @ mc @ a], [minimize(lambda w: w @ mc @ w * 1e4, e, bounds=bd, constraints=con, method='SLSQP', options=op).fun / 1e4], 1e-6, 1e-12)
print(f'     maior distância até o SLSQP: {pior:.1e}')

# 3. evento: previsão do statsmodels fora da janela; CAR com dummies (regressão única)
n = 300; m = g.normal(0, .01, n); a = .0003 + .9 * m + g.normal(0, .012, n); at = 220; a[at:at + 2] += .05; P = precos(np.c_[a, m]); dias = pd.bdate_range('2023-01-02', periods=n + 1).strftime('%Y-%m-%d').tolist()
r = js([['eventStudy', dict(ys=L(P[:, 0]), xs=L(P[:, 1]), labels=dias), dict(date=dias[at + 1], pre=5, post=10, est=120, gap=8)]])[0]; i0 = at - 5; e1 = i0 - 8; e0 = e1 - 120
f = sm.OLS(a[e0:e1], sm.add_constant(m[e0:e1])).fit(); jan = np.arange(i0, at + 11); pr = f.get_prediction(np.c_[np.ones(len(jan)), m[jan]]); ar = a[jan] - pr.predicted_mean
chk('evento: retorno anormal e erro-padrão', [[x['ar'], x['se']] for x in r['rows']], np.c_[ar, pr.se_obs], 1e-7); chk('evento: p-valor diário', [x['p'] for x in r['rows']], 2 * stats.t.sf(np.abs(ar / pr.se_obs), 118), 1e-6)
for w in r['windows']:
    j = np.arange(at + w['lo'], at + w['hi'] + 1); idx = np.r_[np.arange(e0, e1), j]; D = np.zeros((len(idx), len(j))); D[120:] = np.eye(len(j)); q = sm.OLS(a[idx], np.c_[np.ones(len(idx)), m[idx], D]).fit(); t = q.t_test(np.r_[0, 0, np.ones(len(j))])
    chk(f"evento: acumulado [{w['lo']}, {w['hi']}]", [w['car'], w['se'], w['p'], *w['ci']], [t.effect[0], t.sd[0, 0], t.pvalue, *t.conf_int()[0]], 1e-6)
chk('evento: caminho do acumulado', [x['car'] for x in r['rows']], np.cumsum(ar), 1e-8)
q = js([['eventStudy', dict(ys=L(P[:, 0]), xs=L(P[:, 1]), labels=dias), dict(date='2023-10-07', pre=1, post=1, est=60, gap=0)]])[0]; ok = q['event'] == '2023-10-09' and q['moved']; ruim += not ok; print('ok  ' if ok else 'ERRO', 'evento no sábado vai para segunda')

# 4. preparo de séries: pandas
d = pd.date_range('2015-01-01', periods=90, freq='MS'); s = pd.Series(np.exp(np.cumsum(g.normal(.01, .05, 90))) * 50, d); s.iloc[[7, 40]] = np.nan; ip = pd.Series(g.normal(.45, .3, 84), d[:84]); perm = g.permutation(90); D = d[perm].strftime('%Y-%m-%d').tolist(); X = L(s.iloc[perm]); inv = np.argsort(perm)
diaria = pd.bdate_range('2020-01-01', periods=700); dv = pd.Series(np.cumsum(g.normal(0, 1, 700)) + 300, diaria); DD = diaria.strftime('%Y-%m-%d').tolist()
o = js([['step', D, X], ['step', D, X, True], ['yearly', D, X], ['base100', D, X], ['deflate', D, X, [[t.strftime('%Y-%m-%d'), v] for t, v in ip.items()]], ['rolling12', d[:84].strftime('%m/%Y').tolist(), L(ip)], ['yearly', DD, L(dv)], ['step', ['2020-01-01', '2020-01-01', '2020-02-01'], [1, 2, 3]]])
v = lambda k: [np.nan if o[k][i] is None else o[k][i] for i in inv]
chk('retorno', v(0), 100 * s.pct_change(fill_method=None)); chk('log-retorno', v(1), 100 * np.log(s).diff()); chk('variação em 12 meses', v(2), 100 * s.pct_change(12, fill_method=None)); chk('base 100', v(3), 100 * s / s.iloc[0])
I = (1 + ip / 100).cumprod().reindex(d); R = s * I.iloc[83] / I; chk('deflacionar pelo IPCA', [np.nan if o[4]['values'][i] is None else o[4]['values'][i] for i in inv], R)
chk('12 meses acumulados', [np.nan if z is None else z for z in o[5]], 100 * ((1 + ip / 100).rolling(12).apply(np.prod, raw=True) - 1))
u = pd.Series([dv.get(None)] * 700, dtype=float); alvo = [dv[:t - pd.DateOffset(years=1)] for t in diaria]; chk('12 meses em série diária', [np.nan if z is None else z for z in o[6]], [100 * (x / a.iloc[-1] - 1) if len(a) else np.nan for x, a in zip(dv, alvo)])
ok = o[7] == {'erro': 'repetida'} and o[4]['base'] == d[83].strftime('%m/%Y'); ruim += not ok; print('ok  ' if ok else 'ERRO', 'data repetida é recusada; mês-base da correção')
print('TUDO OK' if not ruim else f'{ruim} ERRO(S)')
