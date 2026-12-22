import { ptText } from '../core/en.js';
// Ajuda contextual: botão "?" ao lado dos títulos dos testes, com o que é, quando usar, como ler e cuidados.
// Os botões são inseridos automaticamente (MutationObserver) a partir do texto do título.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const HELP = {
  hhi: {
    t: 'HHI e ΔHHI', o: 'Soma dos quadrados das participações (0–10.000). ΔHHI = 2·s₁·s₂ é o aumento causado pela fusão.',
    q: 'Triagem inicial de qualquer ato de concentração.', l: 'CADE (Guia H): HHI pós > 1.500 e ΔHHI ≥ 100 pede análise adicional; HHI > 2.500 é altamente concentrado. EUA 2023: HHI > 1.800 e Δ > 100, ou participação > 30% e Δ > 100, gera presunção.',
    c: 'Depende do mercado relevante escolhido. Participação em valor ou em quantidade pode mudar o resultado.', r: 'Guia H do CADE (2016); US Merger Guidelines (2023).',
  },
  guppi: {
    t: 'GUPPI, UPP e CMCR', o: 'Medidas de pressão para aumento unilateral de preço após a fusão, sem estimar demanda completa. GUPPI = diversão × margem do outro produto × razão de preços.',
    q: 'Quando há produtos diferenciados e você tem margens e diversão (ou aceita diversão proporcional às participações).', l: 'GUPPI acima de ~5% (líquido de eficiência) é referência usual de preocupação. UPP > 0 indica incentivo a subir preço. CMCR é a redução de custo que compensaria o incentivo.',
    c: 'Diversão proporcional às participações é aproximação forte. Margens mal medidas distorcem tudo.', r: 'Farrell e Shapiro (2010); Salop e Moresi (2009).',
  },
  critloss: {
    t: 'Perda crítica', o: 'Fração das vendas que o monopolista hipotético pode perder antes de o aumento de preço (SSNIP) deixar de ser lucrativo: t/(t+m).',
    q: 'Teste rápido de mercado relevante quando você tem a margem e uma estimativa de elasticidade.', l: 'Perda real estimada < perda crítica ⇒ o aumento é lucrativo e o mercado candidato pode ser relevante.',
    c: 'A "falácia da perda crítica": usar margem observada de um mercado já competitivo ou monopolizado muda a conclusão. Prefira a aba de demanda, que usa a perda real do modelo.', r: 'Katz e Shapiro (2003); Guia H do CADE.',
  },
  assistente: {
    t: 'Assistente rápido', o: 'Cola participações, preços e margens e roda HHI, classificações, GUPPI, CMCR e perda crítica de uma vez.',
    q: 'Primeira leitura de um caso quando você só tem o básico.', l: 'Mesmas leituras dos testes individuais; "Aplicar" preenche os formulários abaixo para você ajustar.',
    c: 'Diversão proporcional às participações. Para diversão estimada e simulação de preços, use "Demanda e fusão".', r: '',
  },
  demanda: {
    t: 'Demanda por produtos diferenciados', o: 'Estima a sensibilidade ao preço (α) a partir de participações em vários mercados. Logit simples ou nested logit (σ mede a correlação dentro do ninho). O modelo BLP permite gostos diferentes entre consumidores (coeficientes aleatórios).',
    q: 'Quando há dados de quantidade e preço por produto e mercado, e você quer elasticidades, diversão e simular a fusão.', l: 'α > 0 (demanda decrescente). Elasticidade própria deve ser < −1 para produtos que maximizam lucro. Veja o teste F do 1º estágio: F < 10 indica instrumento fraco.',
    c: 'Preço é endógeno: sem instrumento válido, α é viesado. O logit simples impõe substituição proporcional às participações (IIA). O resultado da fusão depende do tamanho de mercado assumido.', r: 'Berry (1994); Berry, Levinsohn e Pakes (1995); Nevo (2000); Conlon e Gortmaker (2020).',
  },
  elast: {
    t: 'Elasticidades e diversão', o: 'Elasticidade (j,k): variação % na quantidade de j quando o preço de k sobe 1%. Diversão: parcela das vendas perdidas por j que vai para k.',
    q: 'Para ver quais produtos são substitutos próximos e quais fusões são mais preocupantes.', l: 'Diversão alta entre as partes + margem alta = maior pressão de preço.',
    c: 'No logit simples a diversão é proporcional às participações; no nested logit e BLP é maior dentro do ninho/perfil.', r: '',
  },
  merger: {
    t: 'Simulação de fusão', o: 'Calcula custos marginais implícitos pelas condições de primeira ordem (Bertrand-Nash) e os preços de equilíbrio com as empresas sob propriedade comum.',
    q: 'Para quantificar o aumento provável de preço e o efeito sobre o consumidor, com ou sem eficiências.', l: 'Δ preço dos produtos das partes e dos rivais; Δ bem-estar do consumidor por consumidor.',
    c: 'Assume concorrência em preços, produtos fixos (sem reposicionamento ou entrada) e demanda estimada correta. Sensível ao tamanho de mercado.', r: 'Nevo (2000); Werden e Froeb (1994).',
  },
  ssnip: {
    t: 'Teste do monopolista hipotético (SSNIP)', o: 'Verifica se um monopolista hipotético que controlasse o conjunto de produtos candidato lucraria ao aumentar os preços em X% (tipicamente 5–10%). Se não, amplia o conjunto pelo produto de maior diversão.',
    q: 'Definição de mercado relevante com demanda estimada.', l: 'Perda real < perda crítica (ou lucro maior) ⇒ o conjunto é um mercado relevante. O menor conjunto que passa no teste é o mercado.',
    c: 'Parte dos preços atuais e do equilíbrio de Nash. O resultado vale para o mercado/período escolhido. Mercado geográfico não é testado aqui.', r: 'Guia H do CADE; US Merger Guidelines (2023); Werden (2002).',
  },
  eficiencias: {
    t: 'Eficiências, repasse e bem-estar', o: 'Varre reduções de custo das empresas fundidas e mostra preços, bem-estar do consumidor, lucro do produtor e total. Repasse = parcela da redução de custo que chega ao preço.',
    q: 'Para avaliar se as eficiências alegadas bastam para neutralizar o aumento de preço.', l: '"Eficiência necessária" é a menor redução de custo que zera o aumento de preço (ou o dano ao consumidor).',
    c: 'Eficiências devem ser verificáveis, específicas da fusão e repassáveis (Guia H). Este cálculo não as verifica.', r: 'Guia H do CADE; Farrell e Shapiro (2001).',
  },
  coord: {
    t: 'Efeitos coordenados', o: 'Compara, antes e depois da fusão, o fator de desconto crítico δ*: quanto cada empresa precisa valorizar o futuro para preferir manter o conluio a desviar (estratégia de gatilho).',
    q: 'Quando há preocupação de que a fusão facilite coordenação tácita.', l: 'δ* menor ⇒ coordenação mais fácil. Se o δ* médio cai depois da fusão, o risco aumenta. δ* próximo de 1 ⇒ improvável.',
    c: 'Modelo estático: ignora detecção, punição imperfeita, estabilidade da demanda e frequência de interação. Use junto com a triagem de cartel e evidência qualitativa.', r: 'Friedman (1971); Ivaldi et al. (2003).',
  },
  mercado: {
    t: 'Mercado relevante com séries de preços', o: 'Testa se preços se movem juntos: correlação, raiz unitária (ADF), cointegração (Engle-Granger) e razão de preços estável.',
    q: 'Para verificar se dois produtos ou regiões pertencem ao mesmo mercado (lei do preço único).', l: 'Cointegração e razão estacionária sustentam o mesmo mercado. Correlação sozinha engana (tendências comuns).',
    c: 'Preços correlacionados também ocorrem por choques comuns de custo. É evidência indireta e não substitui o SSNIP.', r: 'Stigler e Sherwin (1985); Engle e Granger (1987); MacKinnon (1996).',
  },
  entrada: {
    t: 'Entrada: provável, tempestiva e suficiente', o: 'Testa se um entrante lucraria, chegaria a tempo e teria escala para neutralizar a fusão.', q: 'Quando as partes alegam que a entrada disciplina o preço após a fusão.',
    l: 'Compare a participação alcançável pelo entrante com a escala mínima viável (lucro) e com a participação exigida para neutralizar HHI e GUPPI.', c: 'Não vê barreiras regulatórias, marca ou acesso a canais. Prazo de referência usual: 2 anos (confira o Guia H).', r: 'Guia H do CADE (2016); US Merger Guidelines (2023).',
  },
  franja: {
    t: 'Oferta rival elástica (Cournot com franja)', o: 'Rivais e fornecedores marginais ampliam a oferta quando o preço sobe, o que limita o efeito da fusão.', q: 'Produtos homogêneos com capacidade ociosa ou reposicionamento fácil dos rivais.',
    l: 'Compare o aumento de preço com e sem reação da franja. ε_F* indica a elasticidade de oferta da franja que neutralizaria o efeito.', c: 'Modelo estilizado (produto homogêneo, custo marginal constante). Para produtos diferenciados, use Demanda e fusão.', r: 'Landes e Posner (1981); Froeb e Werden.',
  },
  monopsonio: {
    t: 'Poder de compra (monopsônio)', o: 'Fusão de compradores reduz o preço pago ao fornecedor e a quantidade comprada.', q: 'Varejo, saúde, agro e outros mercados em que as partes compram o mesmo insumo.',
    l: 'Preço pago ao fornecedor cai com a concentração das compras; η alto (fornecedores com alternativas) reduz o efeito.', c: 'Pressupõe comprador com valor marginal constante e fornecedores competitivos; sem poder compensatório.', r: 'Guia H do CADE (2016); Blair e Harrison (2010).',
  },
  remedios: {
    t: 'Remédios: desinvestimento e teto de preço', o: 'Compara cenários da fusão: sem remédio, eficiência, desinvestimento de produtos e teto de preço.', q: 'Quando se negocia um acordo em controle de concentrações.',
    l: 'A coluna "% do dano ao consumidor evitado" mede quanto da perda de excedente do consumidor cada remédio elimina.', c: 'Pressupõe comprador apto e ativos equivalentes. Teto de preço é simulado como restrição estática, sem custo de fiscalização.', r: 'CADE, Guia de Remédios Antitruste (2018).',
  },
  geo: {
    t: 'Mercado geográfico por distância', o: 'Para cada estabelecimento das partes, reúne os concorrentes a até R km e calcula HHI e ΔHHI nessa área local.', q: 'Varejo, saúde, bancos e serviços em que o cliente se desloca até o estabelecimento.',
    l: 'Veja em quantas áreas as partes se sobrepõem e quantas passam do limiar do Guia H. O raio de 80% dos clientes ajuda a escolher R.', c: 'Distância em linha reta não é tempo de viagem; o resultado muda com o raio. Reporte vários raios e confirme com SSNIP.', r: 'Guia H do CADE (2016); US Merger Guidelines (2023).',
  },
  eh: {
    t: 'Elzinga-Hogarty', o: 'Mede fluxos de comércio: LIFO (pouco vem de fora) e LOFI (pouco sai).', q: 'Mercado geográfico quando há dados de produção, consumo e fluxos.',
    l: 'Ambos ≥ 90%: área forte; ≥ 75%: fraca; abaixo: não é mercado geográfico.', c: 'Teste criticado por produzir áreas estreitas demais (falácia de Cellophane); trate como indício.', r: 'Elzinga e Hogarty (1973).',
  },
  cartel: {
    t: 'Triagem de cartel', o: 'Procura padrões típicos de conluio em séries de preço por empresa: nível sobe, dispersão e volatilidade caem, participações estáveis.',
    q: 'Quando há painel empresa × período e suspeita de acordo a partir de uma data.', l: 'Os testes comparam antes e depois da data (t de Welch e razão de variâncias). Vários sinais juntos pesam mais que um só.',
    c: 'Não prova conluio: choques comuns de custo e demanda geram padrões parecidos. Varrer datas infla falsos positivos.', r: 'Abrantes-Metz et al. (2006); OCDE (2013).',
  },
  iv: {
    t: 'Diagnósticos de IV', o: 'F do 1º estágio (relevância dos instrumentos), teste de Durbin-Wu-Hausman (a variável é endógena?) e Sargan/Hansen J (os instrumentos são consistentes entre si?).',
    q: 'Sempre que usar variável instrumental.', l: 'F < 10: instrumento fraco. DWH com p < 0,05: IV necessário. J com p < 0,05: algum instrumento possivelmente inválido.',
    c: 'J só testa consistência entre instrumentos; não prova validade. Com instrumentos fracos use Anderson-Rubin.', r: 'Staiger e Stock (1997); Hansen (1982).',
  },
  ar: {
    t: 'Anderson-Rubin', o: 'Teste e intervalo de confiança do coeficiente endógeno que continuam válidos mesmo com instrumentos fracos.', q: 'Quando o F do 1º estágio é baixo, ou para checar se o IC de Wald é confiável.',
    l: 'Se o IC de AR é bem mais largo que o de Wald (ou ilimitado), os instrumentos são fracos.', c: 'Para uma endógena. O IC pode ser ilimitado ou vazio.', r: 'Anderson e Rubin (1949).',
  },
  wild: {
    t: 'Bootstrap wild de clusters', o: 'p-valor por reamostragem de resíduos com pesos aleatórios por cluster, impondo a hipótese nula.', q: 'Poucos clusters (menos de ~30–40), onde o EP agrupado é pouco confiável.',
    l: 'Compare o p-valor bootstrap com o assintótico: diferença grande indica que a inferência usual é enganosa. Com até 12 clusters a enumeração é exata.', c: 'Um cluster (uma via). Para IV use Anderson-Rubin.', r: 'Cameron, Gelbach e Miller (2008).',
  },
  regressao: {
    t: 'Construtor de modelo', o: 'Clique nas variáveis para montar a equação. Clique em um termo para transformar, defasar, interagir ou usar instrumento. Depois de estimar, use Testes e leitura para testar hipóteses, ver efeitos, prever e checar resíduos. Em Tipo de modelo, escolha conforme o Y: sim ou não, contagem, com limite, painel ou quantil. A fórmula escrita faz o mesmo: y ~ log(x1) + L.x2 | efeitos fixos | cluster.',
    q: 'Estimar efeitos controlando por características fixas (unidade, ano) e escolher o erro-padrão correto.', l: 'Coeficiente, EP, t e p. "Within R²" mede o ajuste após remover efeitos fixos.',
    c: 'Escolha do cluster importa (em geral, o nível em que o tratamento varia). Pesos seguem a regra de aweight do Stata. Correlação não é causalidade.', r: 'Wooldridge (2010).',
  },
  cmp: {
    t: 'Tabela comparativa', o: 'Compara vários modelos lado a lado e exporta em LaTeX, Excel, HTML e PNG, além de scripts Stata/R.', q: 'Para apresentar robustez a especificações em artigo ou parecer.', l: 'Linha por variável; estrelas de significância; EP entre parênteses.', c: 'Os scripts reproduzem a especificação, mas não os dados: baixe também o CSV.', r: '',
  },
  relatorio: {
    t: 'Relatório', o: 'Reúne em um documento os resultados que estão na tela, com os seus textos. A prévia muda enquanto você edita.', q: 'Ao final da análise, para entregar ou arquivar.', l: 'Desmarque o que não quer mostrar. O código SHA-256, no registro de execuções, identifica exatamente os dados usados.', c: 'Confira os números contra os dados de origem antes de uso formal.', r: '',
  },
};

// Padrões de texto do título → chave de ajuda
const RULES = [
  [/Concentração: HHI/i, 'hhi'], [/GUPPI, UPP e CMCR/i, 'guppi'], [/Perda crítica/i, 'critloss'], [/Assistente rápido/i, 'assistente'],
  [/Demanda por produtos diferenciados/i, 'demanda'], [/Mercado em detalhe/i, 'elast'], [/Simulação de fusão/i, 'merger'],
  [/teste do monopolista hipotético \(SSNIP\)/i, 'ssnip'], [/Eficiências, repasse e bem-estar/i, 'eficiencias'], [/Efeitos coordenados/i, 'coord'],
  [/Mercado relevante: testes com séries/i, 'mercado'], [/^Elzinga-Hogarty/i, 'eh'], [/Mercado geográfico por distância/i, 'geo'], [/Entrada: provável/i, 'entrada'], [/Reposicionamento e oferta rival/i, 'franja'], [/Poder de compra \(monopsônio\)/i, 'monopsonio'], [/Remédios — comparação/i, 'remedios'], [/Triagem de cartel \(screens/i, 'cartel'],
  [/Diagnósticos de IV/i, 'iv'], [/Anderson-Rubin/i, 'ar'], [/bootstrap wild de clusters/i, 'wild'], [/Construtor de modelo/i, 'regressao'],
  [/Tabela comparativa de modelos/i, 'cmp'], [/^(Relatório|Parecer)$/i, 'relatorio'],
];

export function helpHTML(key) {
  const h = HELP[key]; if (!h) return '';
  const row = (l, v) => (v ? `<p style="margin:3px 0"><b>${l}:</b> ${esc(v)}</p>` : '');
  return `<div class="eco-helpbox" data-helpbox="${key}"><b>${esc(h.t)}</b>${row('O que é', h.o)}${row('Quando usar', h.q)}${row('Como ler', h.l)}${row('Cuidado', h.c)}${row('Referências', h.r)}</div>`;
}

export function initHelp(container) {
  if (!container || container.dataset.helpReady) return; container.dataset.helpReady = '1';
  const scan = () => {
    container.querySelectorAll('.card-title > span, h4.eco-h, summary').forEach((el) => {
      if (el.dataset.hp) return; el.dataset.hp = '1';
      const txt = ptText(el).replace(/\s+/g, ' ').trim();
      const rule = RULES.find(([re]) => re.test(txt)); if (!rule) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'eco-help'; b.dataset.help = rule[1]; b.title = 'O que é isto?'; b.setAttribute('aria-label', 'Ajuda: ' + txt); b.textContent = '?';
      el.appendChild(b);
    });
  };
  let t = null; const obs = new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 30); });
  obs.observe(container, { childList: true, subtree: true }); scan();
  container.addEventListener('click', (e) => {
    const b = e.target.closest('.eco-help'); if (!b) return; e.preventDefault(); e.stopPropagation();
    const host = b.closest('summary') || b.closest('.card-title') || b.closest('h4');
    const next = host.nextElementSibling;
    if (next && next.dataset && next.dataset.helpbox === b.dataset.help) { next.remove(); return; }
    host.insertAdjacentHTML('afterend', helpHTML(b.dataset.help));
  }, true);
}
