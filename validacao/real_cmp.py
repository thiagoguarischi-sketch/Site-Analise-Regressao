"""Confere os módulos do site com o R (e o pacote arch, no GARCH) em bases reais publicadas: Pima, Grunfeld, CPS1985, EmplUK, AirPassengers...
Uso: python real_cmp.py. Requer R com MASS, quantreg, survival, sandwich, lmtest, plm, AER, fixest, jsonlite, pROC, tseries, numDeriv e Matching; e pip install arch."""
import json, os, subprocess, tempfile, warnings
import numpy as np
from arch import arch_model
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
T = tempfile.mkdtemp(); A, B = T + '/real.json', T + '/out.json'
subprocess.run(['Rscript', 'real_r.R', A], check=True, capture_output=True); subprocess.run(['node', 'real_gen.js', A, B], check=True)
L, O = json.load(open(A)), json.load(open(B)); bad = tot = 0
def cmp(nome, pares):
    global bad, tot
    out = []
    for q, a, b, tol in pares:
        a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); tot += 1
        d = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-9)) if a.shape == b.shape and np.isfinite(a).all() else 9
        ok = d <= tol; bad += not ok; out.append(('' if ok else '** ') + f'{q} {d:.0e}')
    print('VER' if any('**' in s for s in out) else 'ok ', f'{nome:40}', ' | '.join(out))
co = lambda o, k='coef': [c[k] for c in o['coefs']]
for c, o in zip(L, O):
    m, r, p, n = c['mod'], c['ref'], c['p'], c['mod'] + ': ' + c['nome']
    if 'erro' in o: bad += 1; print('VER', n, o['erro']); continue
    if m == 'logistica':
        cmp(n, [('coef', o['beta'], r['beta'], 1e-7), ('EP', o['seBeta'], r['se'], 1e-6), ('z', o['zStat'], r['z'], 1e-6), ('p', o['pZ'], r['p'], 1e-6), ('IC', [*o['ciLo'], *o['ciHi']], r['ic'], 1e-6), ('OR', o['or'], r['or'], 1e-6), ('ll/AIC/BIC', [-o['llFull'], o['aic'], o['bic']], [r['ll'], r['aic'], r['bic']], 1e-9),
                ('deviance', [o['deviance'], o['nullDeviance']], r['dev'], 1e-9), ('R²', o['mcFaddenR2'], r['r2'], 1e-8), ('χ²', [o['chiStat'], o['pChi']], r['chi'], 1e-7), ('AUC', o['auc'], r['auc'], 1e-10), ('prob', o['probs'], r['prob'], 1e-6), ('resíduos', o['devResid'], r['dres'], 1e-6)])
    elif m == 'polinomial': cmp(n, [('coef', o['beta'], r['beta'], 1e-6), ('EP', o['se_beta'], r['se'], 1e-5), ('R²', [o['r2'], o['r2adj']], r['r2'], 1e-10), ('σ', o['se'], r['sigma'], 1e-9), ('F', o['Fstat'], r['F'], 1e-8), ('previsão e IC', o['prev'], r['prev'], 1e-8)])
    elif m == 'quantilica': cmp(n, [('perda mínima', [o[str(t)]['pinballLoss'] for t in p['taus']], r['perda'], 1e-9), *([] if 'faithful' in n else [('coef', [[o[str(t)]['b0'], o[str(t)]['b1']] for t in p['taus']], np.array(r['b']).T, 1e-7)])])  # faithful tem mais de uma reta ótima (o R avisa): só a perda é comparável
    elif m == 'arima':
        g = dict(ar=o['phi'], ma=o['theta'], sar=o['Phi'], sma=o['Theta']); q = [o['mu'] if k == 'intercept' else g[k.rstrip('0123456789')][int(k.lstrip('smar')) - 1] for k in (r['nomes'] if isinstance(r['nomes'], list) else [r['nomes']])]
        cmp(n, [('coef', q, r['coef'], 1e-3), ('log-ver.', o['ll'], r['ll'], 3e-5), ('previsão', o['forecastY'], r['prev'], 1e-4), ('EP da previsão', (np.array(o['ciUpper']) - o['forecastY']) / 1.96, r['se'], 1e-3)])
    elif m == 'var':
        k = o['k']; cmp(n, [('coef', [[o['cVec'][i], *(v for l in range(o['p']) for v in o['A'][l][i])] for i in range(k)], r['B'], 1e-8), ('AIC', o['aic'], r['aic'], 1e-9), ('previsão', o['forecast'][0], r['f'], 1e-8), ('Granger', [next(g['fStat'] for g in o['granger'] if g['to'] == i and g['from'] == j) for i in range(k) for j in range(k) if i != j], r['gr'], 1e-6)])
    elif m == 'garch':
        y = np.array(c['dados']['y']); a = arch_model(y, mean='Constant', vol='GARCH', p=1, q=1, rescale=False); f = a.fit(disp='off', backcast=float(np.mean((y - y.mean()) ** 2)), options=dict(ftol=1e-13, maxiter=1000)); f = f if f.convergence_flag == 0 else a.fit(disp='off')
        cmp(n, [('μ ω α β', [o['mu'], o['omega'], o['alpha'], o['beta']], f.params.values, 2e-2), ('log-ver.', o['ll'], f.loglikelihood, 1e-4), ('variância prevista', o['hForecast'], f.forecast(horizon=5).variance.values[-1], 2e-2)])
    elif m in ('painel', 're'): cmp(n, [('coef', co(o), r['cs'][0], 1e-7), ('EP', co(o, 'se'), r['cs'][1], 1e-7)])
    elif m == 'iv':
        i = [r['nomes'].index({'(Intercept)': '(Intercept)'}.get(k['name'], k['name'])) for k in o['coefs']]; cmp(n, [('coef', co(o), np.array(r['cs'][0])[i], 1e-9), ('EP', co(o, 'se'), np.array(r['cs'][1])[i], 1e-9)])
        cmp(n + ', diagnósticos', [('F 1º estágio', o['first_stage'][0]['f'], r['diag'][0], 1e-9), ('Wu-Hausman', o['wu_hausman']['f'], r['diag'][1], 1e-9), ('Sargan', o['overid']['stat'], r['diag'][2], 1e-9)])
    elif m == 'glm':
        b, tol = (np.array(r['cs']) if 'cs' in r else np.array([r['b']])), 1e-5; w = [('coef', co(o), b[0], tol)]
        if len(b) > 1: w.append(('EP', co(o, 'se'), b[1], tol))
        if 'll' in r: w.append(('log-ver.', o['ll'], r['ll'], 1e-8))
        if 'alpha' in r: w.append(('α', o['alpha'], r['alpha'], tol))
        cmp(n, w)
    elif m == 'gmm': cmp(n, [('coef', co(o), r['b'], 1e-7), ('EP', co(o, 'se'), r['se'], 1e-7)])
    elif m == 'match': cmp(n, [('efeito', o['est'], r['est'], 1e-7)]); print(f"      EP: Slope {o['se']:.2f} · Matching {r['se']:.2f} (fórmulas de variância diferentes)")
print(f'\n{tot} grupos comparados; ' + ('TUDO OK' if not bad else f'{bad} DIFERENÇAS')); raise SystemExit(bool(bad))
