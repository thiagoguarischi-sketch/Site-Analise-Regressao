"""Confere o GMM dinâmico do Slope (Arellano-Bond e Blundell-Bond) com pydynpd (pip), que segue o xtabond2, e com plm::pgmm (R). Uso: python gmm_cmp.py"""
import io, json, os, shutil, subprocess, warnings
from contextlib import redirect_stdout
import numpy as np, pandas as pd
warnings.filterwarnings('ignore'); os.chdir(os.path.dirname(os.path.abspath(__file__)))
JS = "const {estimateGMM:g}=require('../server/compute/gmm');const J=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(J.map(([d,p])=>{try{return g({columns:d},p)}catch(e){return{error:e.message}}})))"
r = np.random.default_rng(2); N, T = 120, 8; rows = []
for i in range(N):
    m = r.normal(); y = m / .5 + r.normal(); x = z = 0
    for t in range(-6, T):
        z = .5 * z + r.normal(); e = r.normal(); x = .5 * x + .4 * m + .3 * e + r.normal(); y = .5 * y + .6 * x - .4 * z + .5 * m + e
        if t >= 0: rows.append((i, t, y, x, z))
d = pd.DataFrame(rows, columns=list('ityxz')); U = d[~((d.i % 5 == 0) & (d.t < 2)) & ~((d.i % 7 == 0) & (d.t > 5))].reset_index(drop=True); bad = 0
def run(D, f, **g):
    o = json.loads(subprocess.run(['node', '-e', JS], input=json.dumps([[{k: D[k].tolist() for k in D}, dict(formula=f, panel=dict(id='i', time='t'), gmm=g)]]), capture_output=True, text=True, check=True).stdout)[0]
    if 'error' in o: print('VER', f, g, o['error'])
    return o
def chk(nome, a, b, tol):
    global bad
    a, b = np.array(a, float).ravel(), np.array(b, float).ravel(); dif = np.max(np.abs(a - b) / np.maximum(np.abs(b), 1e-8)) if a.shape == b.shape else 9; ok = dif < tol; bad += not ok; print('ok ' if ok else 'VER', f'{nome:66} dif. {dif:.1e}')
np.in1d = getattr(np, 'in1d', np.isin); np.product = getattr(np, 'product', np.prod)  # numpy novo
from pydynpd import regression, specification_tests, model_summary
for mod in (regression, specification_tests, model_summary): mod.float = lambda v: np.asarray(v).item() if np.size(v) == 1 else float(v)
import math, types; specification_tests.math = types.SimpleNamespace(sqrt=lambda v: math.sqrt(np.asarray(v).item()))
for nm, D in (('balanceado', d), ('desbalanceado', U)):
    for sis in (False, True):
        for passos in (1, 2):
            for junta in (True, False):
                op = [k for k, v in (('nolevel', not sis), ('onestep', passos == 1), ('collapse', junta)) if v]; cmd = 'y L(1:1).y x z | gmm(y, 2:4) gmm(x, 2:4) iv(z)' + (' | ' + ' '.join(op) if op else '')
                with redirect_stdout(io.StringIO()): m = regression.abond(cmd, D, ['i', 't']).models[0]
                R = m.regression_table; o = run(D, 'y ~ L.y + x + z', system=sis, steps=passos, collapse=junta, min=2, max=4, endo=['x']); t = f"{'sistema' if sis else 'diferenças'}, {passos} passo(s), {'juntos' if junta else 'por período'}, {nm}"
                if 'error' in o: bad += 1; continue
                s = m.step_results[-1]; chk(t, [[c['coef'], c['se']] for c in o['coefs']], np.c_[R.coefficient, R.std_err], 1e-6)
                q = {k['id']: k for k in o['tests']}; h = passos == 2; chk('   instrumentos' + (', AR(1), AR(2), Hansen' if h else ''), [o['instruments']] + [q[k]['stat'] for k in ('ar1', 'ar2', 'hansen')] * h, [m.z_information.num_instr] + [m.AR_list[0].AR, m.AR_list[1].AR, m.hansen.test_value] * h, 1e-6)  # com um passo, o Hansen do Slope usa o segundo passo, como o xtabond2
if shutil.which('Rscript'):
    d.to_csv('/tmp/gm.csv', index=False); R = 'suppressMessages(library(plm));d<-pdata.frame(read.csv("/tmp/gm.csv"),index=c("i","t"));for(e in c("onestep","twosteps"))for(k in c(FALSE,TRUE)){m<-pgmm(y~lag(y,1)+x+z|lag(y,2:99)+lag(x,2:99)|z,d,effect="individual",model=e,transformation="d",collapse=k);s<-summary(m,robust=TRUE);cat(format(c(rbind(s$coefficients[,1],s$coefficients[,2]),s$sargan$statistic,s$m1$statistic,s$m2$statistic),digits=15),"\\n")}'
    q_ = subprocess.run(['Rscript', '-e', R], capture_output=True, text=True); L = [np.array(x.split(), float) for x in q_.stdout.splitlines() if x.strip()]; q_.returncode and print(q_.stderr[-400:]); j = 0
    for passos in (1, 2):
        for junta in (False, True): o = run(d, 'y ~ L.y + x + z', system=False, steps=passos, collapse=junta, endo=['x']); q = {k['id']: k['stat'] for k in o['tests']}; chk(f"pgmm (R), diferenças, {passos} passo(s), {'juntos' if junta else 'por período'}", [v for c in o['coefs'] for v in (c['coef'], c['se'])], L[j][:6], 1e-6); chk('   AR(1), AR(2)' + (', Hansen' if passos == 2 else ''), [q['ar1'], q['ar2']] + [q['hansen']] * (passos == 2), list(L[j][7:]) + [L[j][6]] * (passos == 2), 1e-6); j += 1
print('\nTUDO OK' if not bad else f'\n{bad} PARA VER')
