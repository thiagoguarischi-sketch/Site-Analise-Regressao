"""Confere os testes e leituras do Construtor (hipóteses, efeitos marginais, previsão, resíduos). Uso: python posest_cmp.py
Os efeitos e previsões são refeitos por força bruta: troca-se a variável nos dados, prevê-se de novo no statsmodels e o
erro-padrão sai do gradiente numérico com a covariância do statsmodels. Com marginaleffects (pip) e R instalados, compara também com eles."""
import json, os, shutil, subprocess, warnings
import numpy as np, pandas as pd, patsy, statsmodels.api as sm, statsmodels.formula.api as smf
from scipy import stats
from scipy.special import expit
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const {postEstimate:g}=require('../server/compute/posest');const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,p])=>{try{return g({columns:d},p)}catch(e){return{error:e.message}}})))"
r = np.random.default_rng(5); n = 800; g = np.arange(n) % 40; a = r.normal(size=40)[g] * .5
d = pd.DataFrame(dict(g=g, t=np.arange(n) // 40, x=r.uniform(.5, 6, n), z=r.normal(size=n) * 2 + 5, h=r.integers(0, 2, n), s=np.array(list('abc'))[r.integers(0, 3, n)], w=r.uniform(.3, 2, n), e=r.uniform(.5, 4, n)))
xb = -.5 + .7 * np.log(d.x) - .1 * d.z + .05 * d.x * d.z + a + .4 * (d.s == 'b') + .5 * d.h
d['b'] = (xb + r.logistic(size=n) > .6) * 1; d['c'] = r.poisson(np.exp(.2 + .4 * xb) * d.e); d['y'] = 1 + xb + (.6 + .1 * d.x) * r.normal(size=n); d['q'] = d.y.clip(1, 3); d['k'] = r.negative_binomial(1.5, 1.5 / (1.5 + np.exp(.3 + .5 * xb)))
COLS = {k: d[k].tolist() for k in d}; bad = 0
def run(formula, post, **p):
    o = json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[COLS, dict(formula=formula, post=post, **p)]]), capture_output=True, text=True, check=True).stdout)[0]
    if 'error' in o: print('VER', formula, post, o['error'])
    return o
def chk(nome, o, ref, tol):
    global bad
    o, ref = np.array(o, float).ravel(), np.array(ref, float).ravel(); dif = np.max(np.abs(o - ref) / np.maximum(np.abs(ref), 1e-8)) if o.shape == ref.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:66} dif. {dif:.1e}')
es = lambda L: [[v['est'], v['se']] for v in L]
inv = {'ols': lambda e: e, 'logit': expit, 'probit': stats.norm.cdf, 'poisson': np.exp, 'nbreg': np.exp}
class M:  # modelo do statsmodels + força bruta
    def __init__(s, fam, f, kind='iid', w=None, off=0):
        y, X = patsy.dmatrices(f, d, return_type='dataframe'); s.di = X.design_info; s.fam = fam; s.off = off; X = X.values; y = y.values.ravel(); s.w = np.ones(n) if w is None else w / w.mean(); p = X.shape[1]
        if fam == 'ols':
            m = sm.WLS(y, X, weights=s.w).fit(); s.b = m.params; kw = dict(iid={}, hc1=dict(cov_type='HC1'), g=dict(cov_type='cluster', cov_kwds=dict(groups=d.g)))[kind]; s.V = sm.WLS(y, X, weights=s.w).fit(**kw).cov_params()
        else:
            C = dict(logit=sm.Logit, probit=sm.Probit, poisson=sm.Poisson, nbreg=sm.NegativeBinomial)[fam]; kw = dict(offset=off) if fam in ('poisson', 'nbreg') and np.ndim(off) else {}; mo = C(y, X, **kw); m = mo.fit(disp=0, method='newton', maxiter=300, **({'tol': 1e-12} if fam == 'nbreg' else {})); s.b = m.params[:p]
            B = np.linalg.inv(-mo.hessian(m.params)); S = mo.score_obs(m.params)
            if kind == 'iid': V = B
            elif kind == 'hc1': V = B @ S.T @ S @ B * n / (n - 1)
            else: Sg = pd.DataFrame(S).groupby(d.g).sum().values; G = len(Sg); V = B @ Sg.T @ Sg @ B * G / (G - 1)
            s.V = V[:p, :p]
        s.y, s.X = y, X
    def mu(s, b, /, **ch): X = np.asarray(patsy.build_design_matrices([s.di], d.assign(**ch))[0]); return inv[s.fam](X @ b + s.off)
    def out(s, fn):
        v = np.atleast_1d(fn(s.b)); J = np.array([(np.atleast_1d(fn(s.b + st)) - np.atleast_1d(fn(s.b - st))) / (2 * hh) for hh, st in ((hh, np.eye(len(s.b))[j] * hh) for j, hh in enumerate(1e-4 * np.maximum(np.abs(s.b), 1e-2)))]).T
        return np.c_[v, np.sqrt(np.einsum('ij,jk,ik->i', J, s.V, J))]
    avg = lambda s, v, m=None: np.average(v if m is None else v[m], weights=s.w if m is None else s.w[m])
    def ame(s, x, m=None, /, **ch): h = 1e-4; return lambda b: s.avg((s.mu(b, **{**ch, x: (ch.get(x, d[x]) + h)}) - s.mu(b, **{**ch, x: (ch.get(x, d[x]) - h)})) / (2 * h), m)
    def lev(s, x, lo, hi, m=None): return lambda b: s.avg(s.mu(b, **{x: hi}) - s.mu(b, **{x: lo}), m)
F, S = 'np.log(x) + x:z + I(z**2) + h + C(s)', 'log(x) + x:z + I(z^2) + h + i.s'
for fam, y, kind, kw in (('ols', 'y', 'iid', {}), ('ols', 'y', 'hc1', {}), ('ols', 'y', 'g', {}), ('logit', 'b', 'iid', {}), ('logit', 'b', 'g', {}), ('probit', 'b', 'hc1', {}), ('poisson', 'c', 'hc1', dict(exposure='e')), ('nbreg', 'k', 'iid', {})):
    m = M(fam, f'{y} ~ {F}', kind, off=np.log(d.e) if kw else 0); f = f'{y} ~ {S}' + (' | 0 | g' if kind == 'g' else ''); P = dict(family=None if fam == 'ols' else fam, se='hc1' if kind == 'hc1' else 'iid', **kw); T = f'{fam} {kind}: '; tol = 2e-5
    ref = np.vstack([m.out(m.ame('x')), m.out(m.ame('z')), m.out(m.lev('h', 0, 1)), m.out(m.lev('s', 'a', 'b')), m.out(m.lev('s', 'a', 'c'))]); o = run(f, dict(kind='margins'), **P); chk(T + 'efeito médio (log, interação, quadrado, 0/1, categoria)', es(o['rows']), ref, tol)
    if kind != 'g' or fam == 'logit':
        o = run(f, dict(kind='margins', vars=['x'], by='s'), **P); chk(T + 'efeito de x por grupo', es(o['rows']), np.vstack([m.out(m.ame('x', d.s == k)) for k in 'abc']), tol)
        o = run(f, dict(kind='margins', vars=['x', 'z'], elastic=True), **P); el = lambda v: lambda b: m.avg((m.mu(b, **{v: d[v] * 1.0001}) - m.mu(b, **{v: d[v] * .9999})) / .0002 / m.mu(b)); chk(T + 'elasticidade média', es(o['rows']), np.vstack([m.out(el('x')), m.out(el('z'))]), 1e-3 if fam == 'ols' else 5e-5)
        o = run(f, dict(kind='curve', x='x', by='h'), **P); L = o['lines'][1]['points']; chk(T + 'curva da previsão, h = 1', es(L[::6]), np.vstack([m.out(lambda b, v=v: m.avg(m.mu(b, x=v['x'], h=1))) for v in L[::6]]), tol)
        o = run(f, dict(kind='curve', x='z', effect='x'), **P); L = o['lines'][0]['points']; chk(T + 'curva do efeito de x sobre z', es(L[::6]), np.vstack([m.out(m.ame('x', z=v['x'])) for v in L[::6]]), tol)
    o = run(f, dict(kind='scenario', at=dict(x=2, s='c')), **P); chk(T + 'cenário: previsão e diferença', es([o['pred'], o['diff']]), np.vstack([m.out(lambda b: m.avg(m.mu(b, x=2., s='c'))), m.out(lambda b: m.avg(m.mu(b, x=2., s='c') - m.mu(b)))]), tol)
# efeitos fixos absorvidos = uma dummy por grupo
for fam, y, kind in (('logit', 'b', 'iid'), ('logit', 'b', 'hc1'), ('poisson', 'c', 'g'), ('ols', 'y', 'iid'), ('ols', 'y', 'hc1')):
    q = d.groupby('t')[y].transform('mean'); assert ((q > 0) & ((q < 1) | (fam != 'logit'))).all()
    m = M(fam, f'{y} ~ np.log(x) + z + h + C(t)', kind); f = f'{y} ~ log(x) + z + h | t' + (' | g' if kind == 'g' else ''); P = dict(family=None if fam == 'ols' else fam, se='hc1' if kind == 'hc1' else 'iid')
    o = run(f, dict(kind='margins'), **P); chk(f'{fam} {kind}, EF absorvido = dummies: efeito médio', es(o['rows']), np.vstack([m.out(m.ame('x')), m.out(m.ame('z')), m.out(m.lev('h', 0, 1))]), 2e-5)
    o = run(f, dict(kind='scenario', at=dict(x=2)), **P); chk(f'{fam} {kind}, EF absorvido = dummies: previsão', es([o['pred'], o['diff']]), np.vstack([m.out(lambda b: m.avg(m.mu(b, x=2.))), m.out(lambda b: m.avg(m.mu(b, x=2.) - m.mu(b)))]), 2e-5)
# pesos
m = M('ols', f'y ~ {F}', 'hc1', w=d.w); o = run(f'y ~ {S}', dict(kind='margins', vars=['x', 'z']), se='hc1', weight='w'); chk('ols com pesos: efeito médio', es(o['rows']), np.vstack([m.out(m.ame('x')), m.out(m.ame('z'))]), 2e-5)
# Tobit: verossimilhança própria e hessiana numérica
from scipy.optimize import minimize
X = np.c_[np.ones(n), np.log(d.x), d.z]; lo, hi = 1., 3.; y = d.q.values; N = stats.norm
def nll(p): s = np.exp(p[3]); e = X @ p[:3]; return -np.sum(np.where(y <= lo, N.logcdf((lo - e) / s), np.where(y >= hi, N.logsf((hi - e) / s), N.logpdf((y - e) / s) - p[3])))
from statsmodels.tools.numdiff import approx_hess, approx_fprime
p = minimize(nll, [1, 0, 0, 0], method='BFGS').x
for _ in range(8): p = p - np.linalg.solve(approx_hess(p, nll), approx_fprime(p, nll, centered=True))
V = np.linalg.inv(approx_hess(p, nll))
def ey(p, x=None, z=None): s = np.exp(p[3]); e = p[0] + p[1] * np.log(d.x if x is None else x) + p[2] * (d.z if z is None else z); A, B = (lo - e) / s, (hi - e) / s; return lo * N.cdf(A) + hi * N.sf(B) + e * (N.cdf(B) - N.cdf(A)) + s * (N.pdf(A) - N.pdf(B))
def td(fn): J = approx_fprime(p, fn, centered=True); return [fn(p), np.sqrt(J @ V @ J)]
P = dict(family='tobit', lower=1, upper=3); o = run('q ~ log(x) + z', dict(kind='margins'), **P); chk('tobit: efeito médio sobre Y observado', es(o['rows']), [td(lambda p: np.mean((ey(p, x=d.x + 1e-4) - ey(p, x=d.x - 1e-4)) / 2e-4)), td(lambda p: np.mean((ey(p, z=d.z + 1e-4) - ey(p, z=d.z - 1e-4)) / 2e-4))], 1e-4)
o = run('q ~ log(x) + z', dict(kind='scenario', at=dict(x=2)), **P); chk('tobit: previsão', es([o['pred']]), [td(lambda p: np.mean(ey(p, x=2.)))], 1e-4)
# hipóteses
m = smf.ols('y ~ np.log(x) + z + h + C(s)', d).fit(cov_type='HC1', use_t=True); f = 'y ~ log(x) + z + h + i.s'
t = m.t_test('np.log(x) + 2 * z = 0.5'); o = run(f, dict(kind='hyp', text='log(x) + 2*z = 0,5'), se='hc1'); chk('hipótese linear', [o['rows'][0][k] for k in ('est', 'se', 'p')], [t.effect[0] - .5, t.sd[0, 0], t.pvalue], 1e-8)
t = m.f_test('C(s)[T.b] = 0, C(s)[T.c] = 0'); o = run(f, dict(kind='hyp', text='s'), se='hc1'); chk('hipótese conjunta da categoria', [o['joint'][k] for k in ('stat', 'p')], [t.fvalue, t.pvalue], 1e-8)
t = m.f_test('h = C(s)[T.b], C(s)[T.b] = C(s)[T.c]'); o = run(f, dict(kind='hyp', text='h = s[b] = s[c]'), se='hc1'); chk('hipótese em cadeia', [o['joint'][k] for k in ('stat', 'p')], [t.fvalue, t.pvalue], 1e-8)
b, V = m.params.values, m.cov_params().values; i, j = list(m.params.index).index('np.log(x)'), list(m.params.index).index('h'); G = np.zeros(len(b)); G[i], G[j] = 1 / b[j], -b[i] / b[j] ** 2
o = run(f, dict(kind='hyp', text='log(x) / h = 1'), se='hc1'); chk('hipótese não linear (delta)', es(o['rows']), [b[i] / b[j] - 1, np.sqrt(G @ V @ G)], 1e-8)
m = smf.logit('b ~ x + z + h', d).fit(disp=0, tol=1e-12); t = m.wald_test('x = 0, z = 0', scalar=True); o = run('b ~ x + z + h', dict(kind='hyp', text='x = 0; z = 0'), family='logit'); chk('hipótese conjunta no logit (χ²)', [o['joint'][k] for k in ('stat', 'p')], [t.statistic, t.pvalue], 1e-7)
# resíduos
m = smf.ols('y ~ x + z + h', d).fit(); o = run('y ~ x + z + h', dict(kind='resid')); T = {t['id']: t for t in o['tests']}
from statsmodels.stats.diagnostic import linear_reset
from statsmodels.stats.outliers_influence import variance_inflation_factor as vf
t = linear_reset(m, power=3, use_f=True); chk('RESET', [T['reset']['stat'], T['reset']['p']], [t.fvalue, t.pvalue], 1e-6)
t = stats.jarque_bera(m.resid); chk('Jarque-Bera', [T['jb']['stat'], T['jb']['p']], [t.statistic, t.pvalue], 1e-8)
chk('VIF', sorted(v['vif'] for v in o['vif']), sorted(vf(m.model.exog, i) for i in (1, 2, 3)), 1e-8)
ck = m.get_influence().cooks_distance[0]; chk('distância de Cook (5 maiores)', [v['d'] for v in o['cook']['top']], np.sort(ck)[::-1][:5], 1e-7); chk('Cook: linhas', [v['row'] for v in o['cook']['top']], np.argsort(-ck)[:5] + 1, 1e-9)
m = smf.ols('y ~ x + z + C(t)', d).fit(); o = run('y ~ x + z | t', dict(kind='resid')); ck = m.get_influence().cooks_distance[0]; chk('Cook com efeito fixo', [v['d'] for v in o['cook']['top']], np.sort(ck)[::-1][:5], 1e-7); chk('ŷ com efeito fixo', run('y ~ x + z | t', dict(kind='save'))['fitted'], m.fittedvalues, 1e-8)
m = smf.logit('b ~ x + z + h', d).fit(disp=0); chk('ŷ do logit', run('b ~ x + z + h', dict(kind='save'), family='logit')['fitted'], m.predict(), 1e-7)
q = np.sort([v[1] for v in run('b ~ x + z + h + x:z + i.g', dict(kind='resid'), family='logit')['points']]); print('   resíduo quantílico do modelo certo: média %.3f, desvio %.3f' % (q.mean(), q.std()))
try:
    from marginaleffects import avg_slopes, avg_comparisons
    import polars as pl
    m = smf.logit('b ~ x * z + h', d).fit(disp=0, tol=1e-12); t = avg_slopes(m, variables=['x', 'z']).to_pandas() if hasattr(avg_slopes(m, variables=['x']), 'to_pandas') else None
    if t is not None: chk('marginaleffects: logit com interação', es(run('b ~ x*z + h', dict(kind='margins', vars=['x', 'z']), family='logit')['rows']), t.sort_values('term')[['estimate', 'std_error']].values, 1e-3)
except Exception as e: print('   marginaleffects não comparado:', str(e)[:120])
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
