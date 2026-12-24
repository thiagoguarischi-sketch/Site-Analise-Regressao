# Mapa da API

Tudo começa com `/api`. "Login" exige `Authorization: Bearer <token do Supabase>`.

| Método e caminho | O que faz | Acesso |
|---|---|---|
| `POST /analyze` | Calcula um modelo (`tipo`, `params`, `dados`) | Livre com limites, ou login |
| `POST /econometria/*` | Construtor e Antitruste | Local livre; publicado, login |
| `POST /credito/*` | Risco de Crédito | Local livre; publicado, login |
| `GET /analyses` | Lista das análises salvas, sem os dados | Login |
| `GET, PUT, PATCH, DELETE /analysis/:id` | Abre, atualiza, renomeia ou apaga | Login |
| `POST /save-analysis` | Salva uma análise | Login |
| `POST /analysis/:id/duplicate` | Duplica | Login |
| `POST, DELETE /analysis/:id/link` | Cria ou cancela o link público | Login |
| `GET /public/:token` | Lê a análise de um link | Livre |
| `PATCH /project` | Renomeia ou desfaz um projeto | Login |
| `GET /yahoo/*`, `GET /bcb/*` | Cotações e séries do Banco Central | Login |
| `/social/*` | Amigos, mensagens e envios | Login |
| `DELETE /account` | Apaga a conta e os dados | Login |

`GET /health` (sem `/api`) informa se o servidor está no ar.

Tipo novo de análise salva: inclua em `VALID_TIPOS`, em `server/routes/analyses.js`, ou o salvamento é recusado.
