"""Confere o ajuste sazonal (STL), os testes de quebra (Chow, sup-Wald e CUSUM) e a leitura das respostas do IBGE e do Focus. Uso: python estudo_cmp.py"""
import json, os, subprocess, warnings
import numpy as np, statsmodels.api as sm
from scipy import stats
from statsmodels.stats.diagnostic import breaks_cusumolsresid
from statsmodels.tsa.seasonal import STL
warnings.filterwarnings('ignore'); A = os.path.dirname(os.path.abspath(__file__)); ruim = 0
def ok(nome, bom, info=''):
    global ruim
    ruim += not bom; print('ok  ' if bom else 'ERRO', f'{nome:62}', info)
def chk(nome, a, b, tol, piso=1e-6): a, b = np.ravel(np.array(a, float)), np.ravel(np.array(b, float)); e = np.max(np.abs(a - b) / np.maximum(np.abs(b), piso)) if a.shape == b.shape else np.nan; ok(nome, e <= tol, f'{e:.1e}')
J = """const q=JSON.parse(require('fs').readFileSync(0)),E=require('../server/compute/estudo'),X=require('../server/compute/financas');
console.log(JSON.stringify(q.map(([f,d,p])=>{try{return E[f](d,p)}catch(e){return {erro:e.message}}})))"""
def js(q, j=J): return json.loads(subprocess.run(['node', '-e', j], cwd=A, input=json.dumps(q), capture_output=True, text=True, check=True, encoding='utf-8').stdout)
g = np.random.default_rng(21); L = lambda v: [float(x) for x in v]

# 1. STL contra o statsmodels
for p, n in ((12, 36), (12, 145), (12, 400), (4, 61), (52, 270)):
    t = np.arange(n); y = 100 + .3 * t + 8 * np.sin(2 * np.pi * t / p) * (1 + t / n) + g.normal(0, 2, n); y[n // 2] += 40
    for rb in (False, True):
        r = js([['seasonalAdjust', dict(values=L(y)), dict(period=p, robust=rb)]])[0]; m = STL(y, period=p, seasonal=13, robust=rb).fit()
        chk(f'STL período {p}, n {n}, robusto {rb}', np.r_[r['trend'], r['season'], r['adjusted'], r['rest']], np.r_[m.trend, m.seasonal, y - m.seasonal, m.resid], 1e-8, 1)
r, = js([['seasonalAdjust', dict(values=L(np.exp(y / 100))), dict(period=52, log=True, robust=False)]]); m = STL(y / 100, period=52, seasonal=13).fit(); chk('STL proporcional ao nível', r['adjusted'], np.exp(y / 100 - m.seasonal), 1e-8)
chk('força da sazonalidade', r['strength'], max(0, 1 - np.var(m.resid) / np.var(m.resid + m.seasonal)), 1e-8)

# 2. Chow, sequência de Wald e CUSUM
def pares(Y, X, hac):
    n, k = X.shape; lag = int(4 * (n / 100) ** (2 / 9)); ini = max(int(np.ceil(.15 * n)), k + 3); s = []
    aj = lambda a, b: sm.OLS(Y[a:b], X[a:b]).fit(**(dict(cov_type='HAC', cov_kwds=dict(maxlags=lag, use_correction=False)) if hac else {}))
    tudo = sm.OLS(Y, X).fit().ssr
    def w(t):
        a, b = aj(0, t), aj(t, n)
        if hac: d = a.params - b.params; return d @ np.linalg.solve(a.cov_params() + b.cov_params(), d)
        return (tudo - a.ssr - b.ssr) / ((a.ssr + b.ssr) / (n - 2 * k))
    return [w(t) for t in range(ini, n - ini + 1)], w, ini
for nome, n, k in (('média', 90, 0), ('um X', 160, 1), ('três X', 220, 3)):
    Z = g.normal(3, 2, (n, k)); X = np.c_[np.ones(n), Z]; Y = 5 + Z @ np.arange(1., k + 1) + g.normal(0, 1, n); Y[n // 3:] += 1.5
    for hac in (False, True):
        r, = js([['structuralBreak', dict(Y=L(Y), Xs=[L(z) for z in Z.T]), dict(hac=hac, at=n // 2)]]); s, w, ini = pares(Y, X, hac)
        chk(f'quebra ({nome}, {"Newey-West" if hac else "variância igual"}): sequência', r['seq'], s, 1e-7); ok('   data encontrada', r['sup']['at'] == ini + int(np.argmax(s)))
        c, v = r['chow'], w(n // 2); q = k + 1; chk('   Chow na data dada', [c['stat'], c['p']], [v, stats.chi2.sf(v, q)] if hac else [v / q, stats.f.sf(v / q, q, n - 2 * q)], 1e-6)
        if not hac: b = breaks_cusumolsresid(sm.OLS(Y, X).fit().resid); chk('   CUSUM e p-valor', [r['cusum']['max'], r['cusum']['p']], b[:2], 1e-6)
    chk(f'   coeficientes antes e depois ({nome})', r['before']['beta'] + r['after']['beta'], np.r_[sm.OLS(Y[:r['sup']['at']], X[:r['sup']['at']]).fit().params, sm.OLS(Y[r['sup']['at']:], X[r['sup']['at']:]).fit().params], 1e-7)
# valores críticos de Andrews (1993, 2003), corte de 15%, 5%. A simulação em grade fica pouco abaixo do limite contínuo
cr = js([1], "const {supDist}=require('../server/compute/estudo')._internals;console.log(JSON.stringify([1,2,3,4,5].map(p=>{const d=supDist(p,.15);return d[Math.floor(.95*d.length)]})))")
for p, (a, b) in enumerate(zip(cr, (8.68, 11.72, 14.13, 16.36, 18.32)), 1): ok(f'valor crítico do sup-Wald, {p} parâmetro(s)', abs(a / b - 1) < .05, f'{a:.2f} × {b}')
# erro tipo I com autocorrelação: Newey-West reduz os alarmes falsos
q = []
for i in range(300):
    e = np.zeros(200)
    for t in range(1, 200): e[t] = .5 * e[t-1] + g.normal()
    q += [['structuralBreak', dict(Y=L(e)), dict(hac=h)] for h in (False, True)]
R = js(q); f = [np.mean([x['sup']['p'] < .05 for x in R[h::2]]) for h in (0, 1)]; c = np.mean([x['cusum']['p'] < .05 for x in R[1::2]]); ok('alarmes falsos com autocorrelação 0,5', f[1] < f[0] / 2, f'sem correção {f[0]:.0%}; Newey-West {f[1]:.0%}; CUSUM corrigido {c:.0%}')

# 3. leitura das respostas oficiais, com o formato real das APIs
T = """const P=require('../server/compute/importurl'),x=JSON.parse(require('fs').readFileSync(0));let pedidos=[];P.fetchOfficial=async({url})=>{pedidos.push(url);const k=Object.keys(x).sort((a,b)=>b.length-a.length).find(k=>url.includes(k));return {json:x[k]}};
const I=require('../server/compute/ibge');(async()=>{const o={};const t=async(k,f)=>{try{o[k]=await f()}catch(e){o[k]={erro:e.message}}};
await t('busca',()=>I.busca('producao INDUSTRIAL'));await t('vazia',()=>I.busca(' '));await t('tabela',()=>I.tabela('8888'));await t('serie',()=>I.serie({tabela:'8888',variavel:'12606',categorias:{544:'129314'}}));await t('sem',()=>I.serie({tabela:'8888',variavel:'12606'}));await t('tri',()=>I.serie({tabela:'1621',variavel:'584',categorias:{11255:'90707'}}));
await t('inj',()=>I.tabela('1/../x'));await t('focus',()=>I.focus({indicador:'IPCA',alvo:'2027',from:'01/01/2026',to:'31/12/2026'}));await t('ruim',()=>I.focus({indicador:"IPCA' or 1 eq 1",alvo:'2027',from:'01/01/2026',to:'31/12/2026'}));o.pedidos=pedidos;console.log(JSON.stringify(o))})()"""
ser = lambda s: [dict(id='1', variavel='v', unidade='u', resultados=[dict(classificacoes=[], series=[dict(localidade=dict(id='1', nivel=dict(id='N1', nome='Brasil'), nome='Brasil'), serie=s)])])]
r = js({'agregados': [dict(id='PM', nome='Pesquisa Industrial Mensal', agregados=[dict(id='8888', nome='Produção Física Industrial, por seções'), dict(id='1', nome='Outra')]), dict(id='X', nome='Y', agregados=[])],
    '8888/metadados': dict(id=8888, nome='PIM', periodicidade=dict(frequencia='mensal', inicio=200201, fim=202610), nivelTerritorial=dict(Administrativo=['N1', 'N3'], Especial=[], IBGE=[]), variaveis=[dict(id=12606, nome='Índice', unidade='Número-índice')], classificacoes=[dict(id=544, nome='Atividades', categorias=[dict(id=129314, nome='Indústria geral', nivel=0)])]),
    '1621/metadados': dict(id=1621, nome='PIB', periodicidade=dict(frequencia='trimestral', inicio=199601, fim=202603), nivelTerritorial=dict(Administrativo=['N1']), variaveis=[dict(id=584, nome='Índice', unidade='')], classificacoes=[dict(id=11255, nome='Setores', categorias=[dict(id=90707, nome='PIB a preços de mercado')])]),
    '8888/periodos': ser({'202602': '101.5', '202601': '...', '202603': '-', '202604': '99'}), '1621/periodos': ser({'202601': '180', '202603': '182.5'}),
    'olinda': {'@odata.context': 'x', 'value': [dict(Data='2026-01-05', Mediana=4.1), dict(Data='2026-01-02', Mediana=4.0)]}}, T)
ok('IBGE: busca sem acento nem maiúscula', [t['id'] for t in r['busca']['tabelas']] == ['8888']); ok('IBGE: busca vazia recusada', 'erro' in r['vazia']); ok('IBGE: "..." vira vazio e "-" vira zero', r['serie']['rows'] == [['2026-01-01', None], ['2026-02-01', 101.5], ['2026-03-01', 0], ['2026-04-01', 99]])
ok('IBGE: 202603 trimestral é julho', r['tri']['rows'] == [['2026-01-01', 180], ['2026-07-01', 182.5]]); ok('IBGE: classificação sem escolha recusada', 'erro' in r['sem']); ok('IBGE: código fora do padrão recusado', 'erro' in r['inj'])
ok('Focus: em ordem de data', r['focus']['rows'] == [['2026-01-02', 4], ['2026-01-05', 4.1]]); ok('Focus: indicador fora da lista recusado', 'erro' in r['ruim']); ok('IBGE: endereço do pedido', any(p.endswith('/8888/periodos/all/variaveis/12606?localidades=N1[all]&classificacao=544[129314]') for p in r['pedidos']))
print('TUDO OK' if not ruim else f'{ruim} ERRO(S)')
