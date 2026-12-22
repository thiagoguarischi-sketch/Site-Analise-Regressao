// Página "Validação e limitações": o que foi conferido, contra o quê, e o que o usuário precisa saber.
// Conteúdo estático e conservador: só afirma o que foi testado.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ROWS = [
  ['Regressões linear, múltipla, polinomial, quantílica, Ridge e Lasso', 'statsmodels, scikit-learn e scipy (programação linear na quantílica)', 'Coeficientes, erros-padrão, IC 95%, testes t e F e diagnósticos iguais até ~1e-11', 'Ridge e Lasso aceitam um preditor. λ se aplica às variáveis padronizadas.'],
  ['Séries: ARIMA, GARCH(1,1) e VAR', 'statsmodels (ARIMA, VAR) e arch (GARCH)', 'ARIMA e VAR: AIC, previsões e IC iguais até ~1e-6. GARCH: diferença abaixo de 1%', 'No GARCH, a variância inicial é a amostral; o pacote arch usa outra. '],
  ['SARIMA e escolha automática das ordens', 'statsmodels (dez modelos em quatro séries) e pmdarima (oito buscas)', 'Verossimilhança igual até ~1e-3; previsões até ~1e-4; limites do IC até ~1%. Na busca, AICc igual, menor ou até 3,3 pontos maior', 'Período sazonal até 24. A busca usa grade limitada e aproximação inicial: compare o modelo escolhido com alternativas.'],
  ['Regressão em painel (MQO, efeitos fixos, EP homocedástico, HC1 e agrupado)', 'statsmodels (OLS, HC1, cluster; efeitos fixos por dummies)', 'Coeficientes e EP idênticos até ~1e-13', 'Efeitos fixos absorvidos seguem a convenção do reghdfe/fixest: efeitos aninhados no cluster não entram nos graus de liberdade. Cluster de duas vias corrigido para semidefinida positiva.'],
  ['IV / 2SLS, F do 1º estágio, Durbin-Wu-Hausman, Sargan/Hansen J', 'linearmodels (2SLS, Wu-Hausman, Sargan, J de Hansen) e statsmodels (F parcial)', 'Diferença relativa máxima ~2e-13', 'Hansen J com efeitos fixos usa instrumentos demeaned (estilo ivreghdfe). Sem tabela de valores críticos de Stock-Yogo (não validada); use Anderson-Rubin para instrumentos fracos.'],
  ['Breusch-Pagan', 'statsmodels (het_breuschpagan)', 'Idêntico', 'Calculado apenas sem efeitos fixos e com intercepto.'],
  ['Anderson-Rubin (teste e intervalo)', 'Regressão manual em statsmodels (F nos instrumentos excluídos)', 'F e p idênticos (~1e-13); extremos do IC com p = 0,0500', 'Uma variável endógena. O IC é obtido por grade e refinamento e pode ser ilimitado ou vazio.'],
  ['Bootstrap wild de clusters', 'Enumeração exata das 2^G combinações em Python (statsmodels)', 'p-valor idêntico', 'Uma via de cluster; pesos de Rademacher; hipótese nula imposta. Para IV, use Anderson-Rubin.'],
  ['Logit e nested logit (Berry 1994), elasticidades, diversão, simulação de fusão', 'Diferenças finitas (elasticidade e diversão) e scipy.fsolve (preços de equilíbrio)', 'Erro ~2e-10; recuperou α e σ verdadeiros em dados simulados', 'Concorrência de Bertrand com produtos fixos. O logit simples impõe substituição proporcional às participações. Resultado sensível ao tamanho de mercado.'],
  ['BLP (coeficientes aleatórios, GMM)', 'pyblp 1.3 com os mesmos sorteios (1 etapa, erros-padrão agrupados por mercado)', 'β, σ, função objetivo, erros-padrão (β e σ), custos marginais, preços pós-fusão, variação média de preço e ΔCS idênticos (~1e-8 ou melhor)', 'Comparação feita em um conjunto simulado (1 coeficiente aleatório, 360 produtos). GMM em 2 etapas e vários coeficientes aleatórios não foram comparados com o pyblp (otimizadores diferem). Sorteios de Halton; preço com coeficiente fixo.'],
  ['SSNIP, menor mercado, eficiências, repasse, bem-estar', 'Reimplementação independente em Python (numpy/scipy: equilíbrio por fsolve, monopolista hipotético por Nelder-Mead, derivadas por diferenças finitas) em 5 modelos logit e nested logit aleatórios', 'Perda real e crítica, margem, variação de lucro, preço ótimo, preço e ΔCS/ΔPS da fusão por eficiência, repasse e eficiência necessária: diferença relativa máxima ~4e-7', 'Parte do equilíbrio de Nash atual e da demanda estimada. Não testa o mercado geográfico. Com eficiências extremas (acima de ~80%) o solver do scipy falhou; o iterativo independente confirmou o resultado do site.'],
  ['Efeitos coordenados (fator de desconto crítico)', 'Reimplementação independente em Python: cartel por Nelder-Mead sobre o lucro conjunto, desvio ótimo e δ* = (π_desvio − π_colusão) / (π_desvio − π_Nash), antes e depois da fusão, em 5 modelos', 'Lucros de Nash, colusão e desvio e δ* iguais (diferença relativa máxima ~4e-7)', 'Modelo estático com estratégia de gatilho; divisão do lucro coletivo proporcional ao lucro de Nash. Não foi comparado com pacote externo pronto, pois não conhecemos um.'],
  ['Mercado geográfico por distância (áreas locais, HHI por raio, raio de influência)', 'scikit-learn (distância haversine) e numpy (HHI local, percentis ponderados)', 'Distâncias, HHI, ΔHHI, sobreposição, sinalizações e percentis idênticos (~1e-12)', 'Distância em linha reta (fator de rota é só uma correção multiplicativa); sem tempo de viagem, qualidade, preço ou entrada. Conferido em dados sintéticos; sem caso real.'],
  ['Remédios (desinvestimento, teto de preço, eficiência)', 'Equilíbrio de Bertrand-Nash resolvido de forma independente em Python (numpy)', 'Variação de preço, ΔCS, ΔPS e HHI idênticos (relativo ~1e-7); sem desinvestir nada, igual à simulação de fusão; desinvestir todos os produtos de uma parte devolve o pré-fusão', 'Comprador não ganha eficiência nem muda qualidade; teto de preço é restrição estática; sem custo de fiscalização. Conferido em dados sintéticos.'],
  ['Entrada (escala mínima viável, participação exigida), oferta rival elástica (Cournot com franja) e poder de compra', 'scipy (fsolve e brentq com condições de primeira ordem por diferenciação numérica); cálculo manual da anuidade', 'Aumento de preço e de quantidade idênticos (~1e-8); escala mínima viável idêntica', 'Modelos estilizados (produto homogêneo, custo marginal constante, valor marginal constante do comprador). Entrada não vê barreiras regulatórias nem de marca. Prazo de 2 anos é referência usual: confira o Guia H.'],
  ['Triagem de cartel', 'Reimplementação independente em pandas/scipy: preço médio, dispersão (CV), razão máx/mín, volatilidade, correlação entre empresas, mudança de participação, testes de Welch e razão de variâncias (F), varredura de datas, com vários mercados e dados faltantes', 'Todas as estatísticas e p-valores idênticos (diferença relativa máxima ~7e-14)', 'Triagem, não prova. O teste de variâncias trata as variações de preço entre empresas como independentes (aproximação).'],
  ['DiD moderno: Callaway-Sant\'Anna', 'csdid 0.4.5', 'Agregações idênticas (~1e-16). ATT(g,t) difere em ~5e-5 por arredondamento do csdid', 'Sem covariáveis. A base "universal" difere do csdid (peculiaridade dele; o cálculo manual coincide com o nosso).'],
  ['DiD moderno: Sun-Abraham', 'Regressão manual com dummies de interação', 'Diferença máxima ~7e-15', 'Cluster por unidade.'],
  ['Controle sintético', 'Otimizador SLSQP (scipy)', 'Mesma função objetivo; pesos diferem ~1e-8', 'Inferência por placebos no espaço (razão de RMSPE).'],
  ['Mercado relevante: ADF, Engle-Granger', 'statsmodels (adfuller, coint)', 'Estatísticas e p-valores idênticos (~1e-14)', 'Evidência indireta: não substitui o SSNIP. Elzinga-Hogarty é aritmética simples.'],
  ['HHI, ΔHHI, GUPPI, UPP, CMCR, perda crítica', 'Conferência aritmética manual', 'Idêntico', 'Limiares do Guia H do CADE (HHI 1.500/2.500; Δ 100/200) e das diretrizes dos EUA de 2023. Normas mudam: confira a versão vigente.'],
  ['Importação de dados oficiais', 'Testes de bloqueio (domínio, protocolo, endereços internos) e de conversão com arquivos simulados', 'Funciona para as regras testadas', 'Download real de BCB/IBGE/ANP/ANAC não foi testado no ambiente de desenvolvimento. Confira sempre os dados importados.'],
];

export function mountValidacao(root) {
  if (!root || root.dataset.vaReady) return; root.dataset.vaReady = '1';
  root.innerHTML = `
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">🛡️</div><span>Validação e limitações</span></div>
  <div class="eco-note" style="margin:0 0 8px">O que foi conferido, contra o quê, e o que você precisa saber antes de usar um resultado. Os cálculos rodam no seu computador; nenhum dado é enviado a terceiros.</div>
  <div class="eco-scroll" style="max-height:none"><table class="eco-tbl" style="text-align:left"><thead><tr><th style="text-align:left">Módulo</th><th style="text-align:left">Conferido contra</th><th style="text-align:left">Resultado</th><th style="text-align:left">Pressupostos e limitações</th></tr></thead><tbody>
  ${ROWS.map((r) => `<tr>${r.map((c) => `<td style="text-align:left;white-space:normal;vertical-align:top;min-width:150px">${esc(c)}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>
</div>
<div class="card">
  <div class="card-title"><div class="card-title-icon" style="background:rgba(255,194,84,.15)">⚠️</div><span>Leia antes de usar em um caso real</span></div>
  <ul class="eco-note" style="line-height:1.8">
    <li><b>Validação numérica não é validação de modelo.</b> Os cálculos reproduzem pacotes de referência em dados simulados. Que o modelo descreva bem o seu mercado depende dos seus dados e de suas hipóteses.</li>
    <li><b>Não foi testado com dados reais de casos.</b> Antes de apoiar um parecer, replique um resultado em Stata, R ou Python (o site gera scripts) e confira a sensibilidade às hipóteses.</li>
    <li><b>Endogeneidade do preço.</b> Sem instrumento válido, a sensibilidade ao preço é subestimada e a simulação de fusão tende a subestimar o dano.</li>
    <li><b>Mercado relevante e tamanho de mercado.</b> A simulação de fusão e o bem-estar dependem do tamanho de mercado assumido e dos produtos incluídos.</li>
    <li><b>Triagem de cartel e efeitos coordenados</b> indicam padrões e incentivos; não provam conluio.</li>
    <li><b>Ausências conhecidas:</b> leilões, tempo de viagem (isócronas), valores críticos de Stock-Yogo, GMM de duas etapas e vários coeficientes aleatórios no BLP (só uma etapa foi comparada com o pyblp).</li>
    <li><b>Normas e limiares</b> (Guia H do CADE, diretrizes dos EUA) podem mudar; o site não os atualiza automaticamente.</li>
  </ul>
  <div class="eco-note">Referências principais: Guia H do CADE (2016); US Merger Guidelines (2023); Berry (1994); Berry, Levinsohn e Pakes (1995); Nevo (2000); Conlon e Gortmaker (2020); Callaway e Sant'Anna (2021); Sun e Abraham (2021); Abadie, Diamond e Hainmueller (2010); Anderson e Rubin (1949); Cameron, Gelbach e Miller (2008); Farrell e Shapiro (2010); Salop e Moresi (2009); Elzinga e Hogarty (1973); Abrantes-Metz et al. (2006); Ivaldi et al. (2003).</div>
</div>`;
}
