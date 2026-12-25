"""Roda todos os testes de validação e falha se algum resultado sair do limite. Uso: python validacao/rodar_tudo.py [nome ...]
Usado pelo GitHub Actions (.github/workflows/validacao.yml). Requer Node, R e os pacotes de requirements.txt."""
import os, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
A = os.path.dirname(os.path.abspath(__file__)); N = r'-?(?:\d+\.?\d*(?:e[+-]?\d+)?|nan|inf)'
ENV = {**os.environ, 'PYTHONIOENCODING': 'utf-8', 'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1'}
num = lambda t: [float(v) for v in re.findall(N, t)]
fora = lambda vs, lim: [v for v in vs if not abs(v) <= lim]  # nan também cai aqui

# Testes que já terminam em "TUDO OK": basta exigir a frase
def ok(s): return [] if re.search(r'\bTUDO OK\b', s) and not re.search(r'^(ERRO|VER)\b', s, re.M) else ['não terminou em TUDO OK']
# "nome   diferença ... máx = 1e-12": limite geral, com exceções por nome; exige o número de linhas esperado
def maximos(lim, linhas, exc={}):
    def f(s):
        L = re.findall(r'^(.+?)\s+diferença (?:relativa|absoluta) máx = (\S+)$', s, re.M); e = [] if len(L) >= linhas else [f'só {len(L)} de {linhas} resultados']
        return e + [f'{n}: {v}' for n, v in L if fora([float(v)], exc.get(n, lim))]
    return f
def bp(s):
    e = [f'qui-quadrado {v}' for v in fora(num(re.search(r'erro máx = (\S+)', s)[1]), 1e-9)]; L = re.findall(rf'LM site=({N}) ref=({N}) \| p site=({N}) ref=({N})', s)
    return e + ([] if len(L) == 8 else [f'só {len(L)} de 8 casos']) + [str(l) for l in L if fora([float(l[0]) - float(l[1]), float(l[2]) - float(l[3])], 1.5e-4)]
def capital(s):
    L = re.findall(rf'fórmula ({N}) \|.*?\(([+-]\S+)%\) \| ES ([+-]\S+)% \| dp ([+-]\S+)% \| média ([+-]\S+)%', s); H = re.findall(r'\((0\.\d+), (\d+), (\d+)\)', s)  # simulação: a tolerância é o erro de sorteio
    e = [] if len(L) == 5 and len(H) == 15 else [f'{len(L)} de 5 carteiras e {len(H)} de 15 quantis']
    return e + [str(l) for l in L if any(fora([float(v)], t) for v, t in zip(l, (1e-9, 5, 5, 2, 1)))] + [str(h) for h in H if fora([int(h[1]) - int(h[2])], max(2, .03 * int(h[2])))]
def valores(padrao, lim, qtd):  # todos os números capturados pelo padrão
    def f(s):
        v = [x for g in re.findall(padrao, s, re.M) for x in num(' '.join(g) if isinstance(g, tuple) else g)]
        return ([] if len(v) == qtd else [f'{len(v)} de {qtd} valores']) + [str(x) for x in fora(v, lim)]
    return f

T = {  # teste: (gerador, regra)
    'nist_cmp.js': (None, ok), 'linear_r_cmp.js': (None, ok), 'norm_cmp.py': (None, valores(rf'(?:erf servidor/navegador|quantil normal|Shapiro W) ({N}).*?({N})$', 1e-9, 6)), 'bp_cmp.py': (None, bp),
    'capital_cmp.py': (None, capital), 'cred_cmp.py': ('cred_gen.js', maximos(1e-6, 17)), 'score_cmp.py': ('score_gen.js', maximos(1e-9, 10, {'erro de arredondamento (pontos)': 3})),
    'scoring_cmp.py': (None, maximos(1e-9, 9)), 'loss_cmp.py': (None, maximos(1e-9, 12, {'desvio-padrão x simulação': .03})), 'sba_cmp.py': (None, valores(rf'(?:PD: diferença máx ({N}) .* ({N})|por período: diferença máx ({N}))$', 1e-9, 3)),
    'scr_cmp.py': ('scr_gen.js', valores(rf'max rel diff ({N})', 1e-9, 1)), 'hmt_cmp.py': ('hmt_gen.js', valores(rf'pior diferença relativa ({N})', 1e-5, 1)),
}
for f in ('basico novos explorar financas estudo real resto real_antitruste real_did_cartel econometria glm gmm painel pareamento posest corte sarima backtest stress').split(): T[f + '_cmp.py'] = (None, ok)

def roda(nome):
    t0 = time.time(); cmd = lambda f: ['node' if f.endswith('.js') else sys.executable, f]; ger, regra = T[nome]; s = ''
    try:
        for f in filter(None, (ger, nome)):
            r = subprocess.run(cmd(f), cwd=A, env=ENV, capture_output=True, text=True, encoding='utf-8', timeout=1500); s += r.stdout + (r.stderr if r.returncode else '')
            if r.returncode: return nome, [f'{f} parou com erro'], s, time.time() - t0
        return nome, regra(s), s, time.time() - t0
    except Exception as e: return nome, [f'{type(e).__name__}: {e}'], s, time.time() - t0

if __name__ == '__main__':
    falta = sorted(f for f in os.listdir(A) if re.search(r'_cmp\.(py|js)$', f) and f not in T)  # teste novo sem regra não passa em silêncio
    pede = [n for n in T if not sys.argv[1:] or any(a in n for a in sys.argv[1:])]; R = []
    with ThreadPoolExecutor(int(os.environ.get('PARALELO', 2))) as ex:
        for nome, e, s, t in ex.map(roda, pede):
            R.append((nome, e, t)); print(f"{'FALHOU' if e else 'ok    '} {nome:26} {t:5.0f} s  {'; '.join(e[:4])}", flush=True)
            if e: print('\n'.join('    ' + l[:300] for l in s.splitlines()[-40:]), flush=True)
    for f in falta: R.append((f, ['sem regra em rodar_tudo.py'], 0)); print('FALHOU', f, 'sem regra em rodar_tudo.py')
    ruim = [r for r in R if r[1]]; print(f'\n{len(R) - len(ruim)} de {len(R)} testes passaram')
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as g: g.write(f'## Validação dos cálculos: {len(R) - len(ruim)} de {len(R)} testes\n\n| Teste | Resultado | Tempo |\n|---|---|---|\n' + ''.join(f"| {n} | {'❌ ' + '; '.join(e[:4]).replace('|', '/') if e else '✅'} | {t:.0f} s |\n" for n, e, t in R))
    raise SystemExit(bool(ruim))
