"""Confere em bases reais DiD, controle sintético, BLP e triagem de cartel. As bases são lidas das fontes, não ficam no projeto:
  mpdta (salário mínimo e emprego, Callaway e Sant'Anna 2021), castle (Cheng e Hoekstra 2013), Proposição 99 (Abadie et al. 2010), cereais (Nevo 2000),
  Joint Executive Committee (cartel ferroviário dos EUA, 1880-1886, Porter 1983) e atum em Chicago (preços semanais de 7 marcas, bayesm).
Uso: python real_did_cartel_cmp.py. Requer pip install csdid pyfixest cvxpy pyblp e R com AER, bayesm e fixest."""
import contextlib, io, json, os, subprocess, tempfile, urllib.request, warnings
import cvxpy as cp, numpy as np, pandas as pd, pyblp, pyfixest as pf
from csdid.att_gt import ATTgt
from scipy import stats
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__))); pyblp.options.verbose = False; bad = tot = 0; T = tempfile.mkdtemp()
G = 'https://raw.githubusercontent.com/'
for u, n in (('bcallaway11/did/master/data/mpdta.rda', 'mpdta.rda'), ('vincentarelbundock/Rdatasets/master/csv/causaldata/castle.csv', 'castle.csv'), ('synth-inference/synthdid/master/data/california_prop99.csv', 'p99.csv')): urllib.request.urlretrieve(G + u, f'{T}/{n}')
def R(code): return subprocess.run(['Rscript', '-e', f'setwd("{T}");' + code], capture_output=True, text=True, check=True).stdout
R('load("mpdta.rda");write.csv(mpdta,"mpdta.csv",row.names=FALSE);data(CartelStability,package="AER");write.csv(CartelStability,"jec.csv",row.names=FALSE);data(tuna,package="bayesm");write.csv(tuna,"tuna.csv",row.names=FALSE)')
def run(f, d, **p):
    m, n = f.split('.'); js = f"const q=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(require('../server/compute/{m}').{n}({{columns:q.d}},q.p)))"
    r = subprocess.run(['node', '-e', js], input=json.dumps(dict(d={k: d[k].tolist() for k in d}, p=p)), capture_output=True, text=True)
    if r.returncode: raise SystemExit(f'{f}: ' + r.stderr[-900:])
    return json.loads(r.stdout)
def chk(nome, a, b, tol):
    global bad, tot
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); tot += 1; dif = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-8)) if a.shape == b.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:66} dif. {dif:.1e}')
# ── DiD ──
M = pd.read_csv(T + '/mpdta.csv')[['year', 'countyreal', 'lemp', 'first.treat']]; M.columns = ['ano', 'id', 'y', 'g']
C = pd.read_csv(T + '/castle.csv'); post = C.post if 'post' in C else (C.cdl > 0) * 1; C = C.assign(D=post, y=np.log(C.homicide)); g = C[C.D > 0].groupby('sid').year.min(); C = pd.DataFrame(dict(id=C.sid, ano=C.year, y=C.y, g=C.sid.map(g).fillna(0).astype(int)))
for nome, d in (('mpdta', M), ('castle', C)):
    d = d.dropna().reset_index(drop=True); d['D'] = ((d.g > 0) & (d.ano >= d.g)) * 1
    for ct in ('nevertreated', 'notyettreated'):
        o = run('didmodern.estimateCS', d, unit='id', time='ano', outcome='y', gname='g', control=ct)
        with contextlib.redirect_stdout(io.StringIO()): m = ATTgt(yname='y', gname='g', idname='id', tname='ano', data=d.copy(), control_group=[ct], xformla='y~1').fit(est_method='reg', bstrap=False); s = m.aggte('simple', bstrap=False).atte; z = m.aggte('dynamic', bstrap=False).atte
        chk(f"{nome}: Callaway-Sant'Anna, {ct}, efeito e EP", [o['overall_att']['coef'], o['overall_att']['se']], [s['overall_att'], s['overall_se']], 1e-7); chk(f'{nome}: estudo de evento, {ct}', [q['coef'] for q in o['event_study']['periods']], z['att_egt'], 1e-7)
    print(f"      efeito médio {o['overall_att']['coef']:.4f} (EP {o['overall_att']['se']:.4f})")
    o = run('panel.estimateDiD', d, outcome='y', unit='id', time='ano', treat='g', treatMode='adoption', cluster='id')['did']['key']; m = pf.feols('y~D|id+ano', d, vcov={'CRV1': 'id'}); chk(f'{nome}: DiD com efeitos fixos (pyfixest)', [o['coef'], o['se']], [m.coef()['D'], m.se()['D']], 1e-7)
    o = run('didmodern.estimateSA', d, unit='id', time='ano', outcome='y', gname='g'); d.assign(g=d.g.replace(0, 10000)).to_csv(T + '/sa.csv', index=False)
    v = np.array(R('suppressMessages(library(fixest));setFixest_notes(FALSE);d<-read.csv("sa.csv");m<-feols(y~sunab(g,ano)|id+ano,d,cluster=~id);a<-summary(m,agg="att")$coeftable;cat(m$model_matrix_info[[1]]$x,"\\n");k<-coeftable(m);cat(sub("ano::","",rownames(k)),"\\n",format(k[,1],digits=15),"\\n",format(a[1,1:2],digits=15))').split()[-2:], float)
    chk(f'{nome}: Sun-Abraham, efeito médio e EP (fixest)', [o['overall_att']['coef'], o['overall_att']['se']], v, 1e-6)
# ── Controle sintético: Proposição 99 ──
S = pd.read_csv(T + '/p99.csv', sep=';').rename(columns=dict(State='u', Year='t', PacksPerCapita='y'))[['u', 't', 'y']]; o = run('synth.estimateSynth', S, unit='u', time='t', outcome='y', treatedUnit='California', treatTime=1989)
W = S.pivot(index='t', columns='u', values='y'); k = W.index < 1989
def sc(a, pool):
    w = cp.Variable(len(pool)); A = W.loc[k, pool].values; y = W.loc[k, a].values; cp.Problem(cp.Minimize(cp.sum_squares(y - A @ w)), [w >= 0, cp.sum(w) == 1]).solve(solver='CLARABEL', tol_gap_abs=1e-13, tol_gap_rel=1e-13, tol_feas=1e-13)
    e = W[a].values - W[pool].values @ w.value; return w.value, e, np.sqrt((e[k] ** 2).mean()), np.sqrt((e[~k] ** 2).mean())
D = [c for c in W if c != 'California']; w, e, a, b = sc('California', D); chk('Proposição 99: ajuste, efeito e diferença por ano', [o['pre_rmspe'], o['att'], *o['att_by_period'][-1:][0].values()], [a, e[~k].mean(), 2000, e[-1]], 1e-5)
q = {v['unit']: v['weight'] for v in o['weights']}; chk('Proposição 99: pesos (diferença absoluta)', 1 + np.array([q.get(c, 0) for c in D]), 1 + w, 1e-4)
pl = [sc(c, [x for x in D if x != c]) for c in D]; chk('Proposição 99: p-valor por placebos', o['placebo']['p_value'], (1 + sum(x[3] / x[2] >= b / a for x in pl)) / (len(D) + 1), 1e-9)
print(f"      efeito médio {o['att']:.1f} maços por pessoa; pesos {', '.join(f'{u} {v:.2f}' for u, v in list(q.items())[:5])}; p = {o['placebo']['p_value']:.3f}")
# ── BLP: cereais ──
N = pd.read_csv(pyblp.data.NEVO_PRODUCTS_LOCATION); I = [f'demand_instruments{i}' for i in range(20)]; d = N[['market_ids', 'product_ids', 'firm_ids', 'shares', 'prices', 'sugar', 'mushy', *I]].assign(M=1.); P = pd.DataFrame(dict(N, clustering_ids=N.market_ids)); t0 = N.market_ids[0]
for rc, X2 in ((['sugar'], '0+sugar'), (['const', 'sugar'], '1+sugar')):
    n = len(rc); nod = np.array(json.loads(subprocess.run(['node', '-e', f"console.log(JSON.stringify(require('../server/compute/blp')._internals.normalDraws(200,{n}).map(a=>Array.from(a))))"], capture_output=True, text=True).stdout)); ag = pd.concat([pd.DataFrame(nod, columns=[f'nodes{i}' for i in range(n)]).assign(market_ids=m, weights=1 / 200) for m in N.market_ids.unique()])
    pr = pyblp.Problem((pyblp.Formulation('1+sugar+mushy+prices'), pyblp.Formulation(X2)), P, agent_data=ag); kw = dict(W_type='clustered', se_type='clustered', center_moments=False, optimization=pyblp.Optimization('l-bfgs-b', {'gtol': 1e-10, 'ftol': 1e-16}))
    for passo in ('1s', '2s'):
        o = run('blp.estimateBLP', d, market='market_ids', product='product_ids', qty='shares', price='prices', size='M', firm='firm_ids', controls=['sugar', 'mushy'], rc=rc, instruments=I, autoIV='none', draws=200, twoStep=passo == '2s', simMarket=t0)
        sg = [v['value'] for v in o['sigmas']]; r = min((pr.solve(sigma=np.diag(x), method=passo, **kw) for x in (np.full(n, .5), np.maximum(sg, 1e-3))), key=lambda z: z.objective.item())
        nm = f"cereais, BLP, {n} coef. aleatório(s), {passo[0]} etapa(s)"; print('      σ site', np.round(sg, 6), 'pyblp', np.round(np.abs(np.diag(r.sigma)), 6), '| objetivo', {k: v for k, v in o.items() if 'obj' in k.lower() or k == 'j_stat'}, r.objective.item(), o['warnings'])
        chk(nm + ': β', [v['coef'] for v in o['coefs']], r.beta.ravel(), 1e-3); chk(nm + ': EP de β', [v['se'] for v in o['coefs']], r.beta_se.ravel(), 1e-3); chk(nm + ': σ', sg, np.abs(np.diag(r.sigma)), 1e-3)
        E = r.compute_elasticities(market_id=t0); chk(nm + ': elasticidades próprias e cruzadas', o['market_detail']['elasticities'], E, 1e-3)
        c = r.compute_costs().ravel(); ok = [m for m in N.market_ids.unique() if (c[(N.market_ids == m).values] > 0).all()]; print('      mercados com custos positivos:', len(ok), 'de', N.market_ids.nunique())
# ── Triagem de cartel ──
def triagem(nome, d, corte, share):
    o = run('screens.analyzeScreens', d, firm='f', time='t', price='p', breakTime=corte, scan=True, **(dict(share='s') if share else {})); X = d.pivot(index='t', columns='f', values='p'); L = np.log(X).diff(); pre = X.index < corte; t = o['test']; per = pd.DataFrame(o['per_period']); w = lambda a, b: (lambda r: [b.mean() - a.mean(), r.statistic, r.pvalue])(stats.ttest_ind(b, a, equal_var=False)); g = lambda q: [q['diff'], q['t'], q['p']]
    pm = np.log(X.mean(axis=1)); chk(f'{nome}: preço médio e nível antes e depois', [*per.price, *g(t['price_ln'])], [*X.mean(axis=1), *w(pm[pre], pm[~pre])], 1e-8)
    a, b = L[pre].stack().dropna(), L[~pre].stack().dropna(); F = b.var() / a.var(); p = stats.f.sf(F, len(b) - 1, len(a) - 1); chk(f'{nome}: razão de variâncias', [t['variance']['ratio'], t['variance']['p']], [F, 2 * min(p, 1 - p)], 1e-7)
    if X.shape[1] > 1:
        cv = X.std(axis=1) / X.mean(axis=1); vol = L.std(axis=1); chk(f'{nome}: dispersão entre marcas', [*per.cv, *g(t['cv'])], [*cv, *w(cv[pre], cv[~pre])], 1e-8); chk(f'{nome}: volatilidade', g(t['vol_levels']), w(vol[pre].dropna(), vol[~pre]), 1e-8); c = L.corr().values; chk(f'{nome}: correlação entre marcas', o['avg_corr_dlnp'], c[np.triu_indices(len(c), 1)].mean(), 1e-9)
    if share: s = d.pivot(index='t', columns='f', values='s').diff().abs().mean(axis=1); chk(f'{nome}: mudança das participações', per.share_change[1:], s[1:], 1e-8)
    chk(f'{nome}: varredura de datas (diferença de preço)', [z['dp'] for z in o['scan']], [pm[pm.index >= z['t']].mean() - pm[pm.index < z['t']].mean() for z in o['scan']], 1e-7); return o
A = pd.read_csv(T + '/tuna.csv'); q = A[[f'MOVE{i}' for i in range(1, 8)]].values; A = pd.concat([pd.DataFrame(dict(t=A.WEEK, f=f'm{i}', p=np.exp(A[f'LPRICE{i}']), s=q[:, i - 1] / q.sum(1))) for i in range(1, 8)]).reset_index(drop=True); triagem('atum (7 marcas, 338 semanas)', A, int(A.t.median()), True)
J = pd.read_csv(T + '/jec.csv'); J = pd.DataFrame(dict(t=np.arange(1, len(J) + 1), f='JEC', p=J.price, c=(J.cartel == 'yes') * 1)); q = int(J[J.c == 0].t.min()); o = triagem(f'ferrovias JEC (cartel até a semana {q - 1})', J, q, False); print(f"      preço {'cai' if o['test']['price_ln']['diff'] < 0 else 'sobe'} {abs(np.expm1(o['test']['price_ln']['diff'])):.0%} depois da primeira ruptura")
print(f'\n{tot} comparações; ' + ('TUDO OK' if not bad else f'{bad} PARA VER')); raise SystemExit(bool(bad))
