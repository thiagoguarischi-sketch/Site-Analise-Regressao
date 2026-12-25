# Slope

Plataforma de análise estatística no navegador, em português e inglês. Faz regressões, séries temporais, econometria, antitruste e risco de crédito sem exigir programação, e explica cada resultado em linguagem simples.

![Página inicial do Slope](docs/inicio.png)

## O que faz

| Área | Conteúdo |
|---|---|
| **Modelos** | Linear, múltipla, logística, polinomial, quantílica, Ridge e Lasso, séries temporais (ARIMA, GARCH, VAR) e comparador de modelos |
| **Construtor** | Painel com efeitos fixos, IV, GMM, logit, probit, contagem, Tobit, DiD (clássico e moderno), regressão descontínua, pareamento e controle sintético |
| **Antitruste** | HHI, GUPPI, demanda (logit, nested logit e BLP), simulação de fusão, SSNIP, mercado geográfico, remédios e triagem de cartel |
| **Risco de Crédito** | Modelo de PD, validação, scorecard, perda esperada e inesperada, pontuação de carteira nova e teste de estresse |

Também inclui:

- Finanças: CAPM com beta móvel, carteira eficiente e estudo de evento.
- Séries: ajuste sazonal (STL) e quebra estrutural (Chow, sup-Wald e CUSUM).
- Importação de Excel, CSV, Banco Central, Boletim Focus, IBGE e cotações de mercado.
- Relatórios, exportação para Excel e link para compartilhar uma análise.
- Simulador de cenários, gráfico de coeficientes e comentários em análises enviadas a amigos.
- Versão para celular, tela de leitura sem internet e curso de mercado financeiro.

| Regressão | Risco de Crédito | Antitruste |
|---|---|---|
| ![Resultado de uma regressão linear](docs/regressao.png) | ![Validação de um modelo de PD](docs/credito.png) | ![Estimação de demanda](docs/antitruste.png) |

## Cálculos conferidos

[![Validação dos cálculos](https://github.com/thiagoguarischi-sketch/Site-Analise-Regressao/actions/workflows/validacao.yml/badge.svg)](https://github.com/thiagoguarischi-sketch/Site-Analise-Regressao/actions/workflows/validacao.yml)

Os cálculos são escritos em JavaScript, sem biblioteca estatística. Por isso, cada método é comparado com referências externas:

- **NIST:** regressões contra os valores certificados.
- **R:** `lm`, `glm`, `fixest`, `plm`, `AER`, `quantreg` e outros.
- **Python:** `statsmodels`, `scikit-learn`, `linearmodels`, `pyblp` e outros.

São 31 testes, que rodam no GitHub Actions a cada mudança nos cálculos. Alguns métodos foram conferidos só em dados simulados. A aba **Validação**, no Construtor, mostra o que foi comparado, a precisão e os limites de cada método.

## Como funciona

```
Navegador (HTML, CSS e JavaScript em módulos)
   │  /api
   ▼
Servidor (Node.js e Express)  ──►  processos de cálculo (worker threads)
   │
   ▼
Supabase (contas e análises salvas)
```

- Os cálculos rodam em processos separados: uma conta pesada não trava os outros usuários.
- As análises passam pelo servidor, que confere o login. A chave secreta do banco nunca chega ao navegador.
- O navegador fala direto com o Supabase só para entrar na conta.
- Sem framework no front-end. As bibliotecas (Chart.js, Supabase e leitura de Excel) são servidas pelo próprio site.

## Como rodar

Requer Node.js 18 ou mais novo.

```bash
git clone https://github.com/thiagoguarischi-sketch/Site-Analise-Regressao.git
cd Site-Analise-Regressao
cp env-config.example.js env-config.js
cp server/.env.example server/.env
npm ci --prefix server
npm start --prefix server
```

Abra `http://localhost:3000` e clique em **Testar sem cadastro**. O demo funciona com os valores de exemplo. Para usar contas e salvar, preencha `env-config.js` e `server/.env` com os dados de um projeto no Supabase. Comentários e relatos de problema pedem também o `seguranca/3-comentarios-e-relatos.sql`.

Para rodar a validação (requer também R e Python):

```bash
pip install -r validacao/requirements.txt
python validacao/rodar_tudo.py
```

## Pastas

| Pasta | Conteúdo |
|---|---|
| `src/` | Telas, gráficos e serviços do site |
| `server/compute/` | Métodos estatísticos |
| `server/routes/` | Endereços da API |
| `validacao/` | Testes contra NIST, R e Python |
| `cursos/` | Curso de mercado financeiro |
| `seguranca/` | Conferência e proteção das tabelas no Supabase |
| `ai/` | Documentação técnica |
| `legacy/` | Versão antiga, em arquivo único |

## Autor

Thiago Guarischi
