# Mapa da API

Tudo começa com `/api`. "Login" exige `Authorization: Bearer <token do Supabase>`.

| Método e caminho | O que faz | Acesso |
|---|---|---|
| `POST /analyze` | Calcula um modelo (`tipo`, `params`, `dados`) | Livre com limites, ou login |
| `POST /econometria/*` | Construtor e Antitruste | Local livre; publicado, login |
| `POST /econometria/focus`, `/ibge/busca`, `/ibge/tabela`, `/ibge/serie` (em `/econometria`) | Boletim Focus e IBGE | Local livre; publicado, login |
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
| `/social/shares/sent`, `/social/shares/:id/comments`, `/social/comments/:id` | Envios feitos e comentários deles | Login; só quem enviou ou recebeu |
| `GET /recursos` | Diz se as tabelas opcionais existem | Livre |
| `POST /relatos` | Relatar problema | Livre, 6 por hora |
| `DELETE /account` | Apaga a conta e os dados | Login |

`GET /health` (sem `/api`) informa se o servidor está no ar.

Tipo novo de análise salva: inclua em `VALID_TIPOS`, em `server/routes/analyses.js`, ou o salvamento é recusado.
