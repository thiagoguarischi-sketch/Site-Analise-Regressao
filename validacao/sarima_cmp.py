"""Confere o SARIMA do site contra statsmodels (verossimilhança, AIC, previsão, IC) e a escolha automática contra pmdarima.
Uso: pip install statsmodels pmdarima; python sarima_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, pmdarima as pm
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.stattools import kpss
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
r = np.random.default_rng(5); t = np.arange(72)
S = dict(air=pm.datasets.load_airpassengers(), wine=pm.datasets.load_wineind()[:160] / 1000, beer=pm.datasets.load_ausbeer()[-100:],
         vendas=100 + .8 * t + 15 * np.sin(2 * np.pi * t / 12) + r.normal(0, 4, 72), ruido=50 + r.normal(0, 3, 90), passeio=100 + np.cumsum(r.normal(.2, 1, 90)))
S = {k: np.asarray(v, float)[~np.isnan(np.asarray(v, float))] for k, v in S.items()}
O = lambda p, d, q, P=0, D=0, Q=0, s=1, **k: dict(p=p, d=d, q=q, P=P, D=D, Q=Q, s=s, **k)
fits = [('air', O(0, 1, 1, 0, 1, 1, 12, log=True)), ('air', O(2, 0, 0, 0, 1, 1, 12, log=True, drift=True)), ('air', O(1, 1, 0, 1, 1, 0, 12)), ('wine', O(1, 1, 2, 0, 1, 1, 12)),
        ('wine', O(0, 0, 1, 1, 1, 1, 12, drift=True)), ('beer', O(1, 1, 2, 0, 1, 1, 4)), ('beer', O(2, 0, 1, 1, 0, 1, 4)), ('vendas', O(1, 0, 0, 0, 1, 1, 12, drift=True)), ('passeio', O(1, 1, 0, drift=True)), ('beer', O(1, 1, 1, 2, 0, 0, 4))]
autos = [('air', dict(s=12, log=True)), ('air', dict(s=12)), ('wine', dict(s=12)), ('beer', dict(s=4)), ('vendas', dict(s=12)), ('ruido', dict(s=1)), ('passeio', dict(s=1)), ('ruido', dict(s=12))]
json.dump(dict(series={k: v.tolist() for k, v in S.items()}, fits=fits, autos=autos), open('sarima_in.json', 'w')); subprocess.run(['node', 'sarima_gen.js'], check=True)
o = json.load(open('sarima_out.json')); bad = 0; rel = lambda a, b: float(np.max(np.abs(np.array(a, float) - np.array(b, float)) / np.maximum(1e-8, np.abs(np.array(b, float)))))
for (k, x), a in zip(fits, o['fits']):
    y = np.log(S[k]) if x.get('log') else S[k]; back = np.exp if x.get('log') else (lambda v: v); nd = x['d'] + x['D']; ses = (x['P'], x['D'], x['Q'], x['s'] if x['s'] > 1 else 0)
    w = y.copy()
    for _ in range(x['D']): w = w[x['s']:] - w[:-x['s']]
    for _ in range(x['d']): w = np.diff(w)
    m = ARIMA(w, order=(x['p'], 0, x['q']), seasonal_order=(x['P'], 0, x['Q'], ses[3]), trend='c' if a['mu'] is not None else 'n').fit(method_kwargs=dict(maxiter=1000, pgtol=1e-9))
    f = ARIMA(y, order=(x['p'], x['d'], x['q']), seasonal_order=ses, trend=('t' if nd == 1 else 'c') if a['mu'] is not None else 'n').fit(method_kwargs=dict(maxiter=1000)); f = (f.model.filter(m.params) if a["mu"] is None else f).get_forecast(12); ci = f.conf_int()
    gap = a['ll'] - m.llf; dp = rel(a['forecastY'], back(f.predicted_mean)); di = max(rel(a['ciLower'], back(ci[:, 0])), rel(a['ciUpper'], back(ci[:, 1]))); ok = gap > -1e-3 and (dp < 5e-3 and di < 2e-2); bad += not ok
    print('ok ' if ok else 'VER', k, (x['p'], x['d'], x['q']), ses, 'drift' if a['drift'] else '', f"ll site {a['ll']:.4f} ref {m.llf:.4f} | previsão {dp:.1e} IC {di:.1e} | {a['ms']} ms")
for (k, x), a in zip(autos, o['autos']):
    y = np.log(S[k]) if x.get('log') else S[k]; g = pm.auto_arima(y, m=x['s'], seasonal=x['s'] > 1, stepwise=False, max_p=3, max_q=3, max_P=2, max_Q=2, max_order=5, information_criterion='aicc', d=a['d'], D=a['D'], n_jobs=2)
    ns, sd = pm.arima.ndiffs(y, test='kpss'), pm.arima.nsdiffs(y, m=x['s'], test='ocsb') if x['s'] > 1 else 0
    print(k, x, 'd,D site', (a['d'], a['D']), 'pmdarima', (ns, sd), '| site', next(t['name'] for t in a['auto']['table'] if t['chosen']), f"AICc {a['aicc']:.2f}", 'força', a['auto']['strength'], a['ms'], 'ms,', a['auto']['tried'], 'modelos | pmdarima', g.order, g.seasonal_order, 'c' if g.with_intercept else '', f"{g.aicc():.2f}")
z = max(abs(a - kpss(v, nlags=int(4 * (len(v) / 100) ** .25))[0]) for a, v in zip(o['kpss'], S.values())); bad += z > 1e-10; print('KPSS dif.', f'{z:.1e}')
os.remove('sarima_in.json'); os.remove('sarima_out.json'); print('\nTUDO OK' if not bad else f'\n{bad} PARA VER'); raise SystemExit(bool(bad))
