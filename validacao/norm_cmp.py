# Compara erf, normalQ e Shapiro-Wilk do site (servidor e navegador) com scipy. Uso: python validacao/norm_cmp.py
import json, os, subprocess, numpy as np
from scipy import special, stats
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); g = np.random.default_rng(1)
S = [f(n).tolist() for n in (3, 4, 5, 6, 8, 11, 12, 20, 47, 50, 200, 1000, 5000) for f in (g.standard_normal, g.standard_exponential, lambda n: g.standard_t(4, n))]
xs = np.linspace(-6, 6, 241).tolist(); ps = np.concatenate([[1e-6, 1e-4], np.linspace(.001, .999, 200), [.9999, 1 - 1e-6]]).tolist()
js = '''const fs=require('fs');const d=JSON.parse(fs.readFileSync(0));const s=require(process.argv[1]+'/server/compute/statistics.js');
const src=fs.readFileSync(process.argv[1]+(fs.existsSync(process.argv[1]+'/Site RL')?'/Site RL':'')+'/src/core/statistics.js','utf8');
import('data:text/javascript,'+encodeURIComponent(src.replace(/^import .*$/gm,'const mean=0,sum=0;'))).then(c=>console.log(JSON.stringify({e:d.xs.map(s.erf),ec:d.xs.map(c.erf),q:d.ps.map(s.normalQ),qc:d.ps.map(c.normalQ),w:d.S.map(s.shapiroWilk)})));'''
o = json.loads(subprocess.run(['node', '-e', js, R], input=json.dumps(dict(S=S, xs=xs, ps=ps)), capture_output=True, text=True, check=True).stdout)
m = lambda a, b: float(np.max(np.abs(np.array(a) - np.array(b))))
print('erf servidor/navegador', m(o['e'], special.erf(xs)), m(o['ec'], special.erf(xs)))
print('quantil normal', m(o['q'], stats.norm.ppf(ps)), m(o['qc'], stats.norm.ppf(ps)))
r = [stats.shapiro(s) for s in S]; print('Shapiro W', m([w['W'] for w in o['w']], [q.statistic for q in r]), ' p', m([w['p'] for w in o['w']], [q.pvalue for q in r]))
