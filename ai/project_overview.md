# Visão geral

**Slope**: plataforma de análise estatística no navegador, em português e inglês, para quem não programa.
Nome antigo: RegLinear / plataforma-regressao. O `README.md` traz a lista de funções.

## Áreas do site
- **Modelos:** as sete regressões e séries, mais o comparador.
- **Construtor:** modelo econométrico personalizado (painel, IV, GMM, DiD, corte, pareamento...).
- **Antitruste:** usa a mesma tela do Construtor (`panel-econometria`), em outro modo.
- **Risco de Crédito:** PD, validação, scorecard, perdas, carteira nova e estresse.
- **Dados, Mercado, Histórico, Compartilhar, Amigos** e curso (`cursos/`).

## Decisões do projeto
- O usuário não precisa conferir contas em outra linguagem: a conferência é nossa (`validacao/`).
- No celular, o site é mais leitura do que montagem de modelos.
- **Testar sem cadastro** (`index.html?demo`) abre o demo mesmo com uma conta conectada e não mexe nela.
- A carteira nova do Risco de Crédito não é salva na conta (dados sensíveis).
- A interpretação com IA está desligada (`AI_ENABLED` em `src/config/constants.js`).

## Situação
Roda no computador do autor. `vercel.json` e `render.yaml` já preparam a publicação (site na Vercel, servidor no Render).
