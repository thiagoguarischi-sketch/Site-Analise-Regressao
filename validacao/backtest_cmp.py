"""Refaz o teste de previsão do site em Python (statsmodels) e compara previsões e medidas. Uso: python backtest_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, pmdarima as pm
from statsmodels.tsa.arima.model import ARIMA
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
air = np.asarray(pm.datasets.load_airpassengers(), float); r = np.random.default_rng(8); passeio = 50 + np.cumsum(r.normal(0, 1, 100))
js = "const {backtest}=require('../server/compute/backtest');const D=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(D.map(([v,o])=>backtest(v,o))))"
cases = [(air, dict(p=0, d=1, q=1, P=0, D=1, Q=1, s=12, log=True, h=12, origins=3)), (air, dict(p=1, d=1, q=0, h=6, origins=2)), (passeio, dict(p=1, d=0, q=0, h=5, origins=4)), (air, dict(model='classic', windowSize=12, h=12, origins=2)), (air, dict(auto=True, s=12, log=True, h=12, origins=3))]
out = json.loads(subprocess.run(['node', '-e', js], input=json.dumps([[v.tolist(), o] for v, o in cases]), capture_output=True, text=True, check=True).stdout); bad = 0
for (y, o), b in zip(cases, out):
    h, k, s = o['h'], o['origins'], b['s']; n0 = len(y) - h * k; P = {m: [] for m in b['metrics']}; g = b['orders'] or {}
    for i in range(k):
        t = y[:n0 + i * h]; e = np.arange(1, h + 1)
        if b['model'] == 'arima':
            m = ARIMA(np.log(t) if g['log'] else t, order=(g['p'], g['d'], g['q']), seasonal_order=(g['P'], g['D'], g['Q'], g['s'] if g['s'] > 1 else 0), trend='c' if g['d'] + g['D'] == 0 else 't' if g['drift'] else 'n').fit(method_kwargs=dict(maxiter=1000)); f = m.forecast(h)
            if g['drift'] and g['D']:  # referência mais precisa: ajuste direto na série diferenciada
                z = np.log(t) if g['log'] else t; f = z[-s:][:h] + ARIMA(z[s:] - z[:-s], order=(g['p'], 0, g['q']), seasonal_order=(g['P'], 0, g['Q'], s), trend='c').fit(method_kwargs=dict(maxiter=1000)).forecast(h)
            P['pred'] += list(np.exp(f) if g['log'] else f)
        else:
            x = np.arange(len(t)); c = np.polyfit(x, t, 1); d = t - np.polyval(c, x); se = np.array([d[j::s].mean() for j in range(s)]); se -= se.mean(); xf = len(t) - 1 + e; P['pred'] += list(np.polyval(c, xf) + se[xf % s])
        P['naive'] += [t[-1]] * h; P['drift'] += list(t[-1] + (t[-1] - t[0]) / (len(t) - 1) * e)
        if 'snaive' in P: P['snaive'] += [t[len(t) - s + j % s] for j in range(h)]
    a = y[n0:]; q = np.abs(y[s:n0] - y[:n0 - s]).mean(); w = 0
    for m, p in P.items():
        e = a - np.array(p); R = dict(rmse=(e ** 2).mean() ** .5, mae=np.abs(e).mean(), mape=100 * np.abs(e / a).mean(), mase=np.abs(e).mean() / q, bias=e.mean()); w = max(w, *(abs(b['metrics'][m][z] - v) / max(abs(v), R['mae']) for z, v in R.items()))
    ok = w < 2e-3 and [p['t'] for p in b['points']] == list(range(n0, len(y))); bad += not ok
    print('ok ' if ok else 'VER', {z: v for z, v in o.items()}, f"dif. {w:.1e} | {b['verdict']} {b['ratio']:.2f} vs {b['best']} | IC {b['inside']}/{b['total']}", {z: v for z, v in g.items()} if b['auto'] else '')
# Sem vazamento: mudar os valores escondidos não muda a previsão do primeiro teste
z = air.copy(); z[108:] = 999; a, b = json.loads(subprocess.run(['node', '-e', js], input=json.dumps([[v.tolist(), cases[4][1]] for v in (air, z)]), capture_output=True, text=True, check=True).stdout)
ok = [p['pred'] for p in a['points'][:12]] == [p['pred'] for p in b['points'][:12]] and a['orders'] == b['orders']; bad += not ok; print('ok ' if ok else 'VER', 'escolha automática não vê o futuro'); print('\nTUDO OK' if not bad else 'PARA VER'); raise SystemExit(bool(bad))
