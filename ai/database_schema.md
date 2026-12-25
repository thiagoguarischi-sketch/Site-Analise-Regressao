# Banco de dados (Supabase)

Colunas usadas pelo código. O esquema completo fica no painel do Supabase.

| Tabela | Colunas |
|---|---|
| `analises` | `id`, `user_id`, `nome`, `tipo`, `label_x`, `label_y`, `dados` (jsonb), `created_at` |
| `profiles` | `id`, `full_name`, `email` |
| `friendships` | `id`, `requester_id`, `addressee_id`, `status`, `created_at` |
| `messages` | `id`, `sender_id`, `receiver_id`, `content`, `read`, `created_at` |
| `friend_shares` | `id`, `sender_id`, `receiver_id`, `analysis_nome`, `analysis_tipo`, `analysis_dados`, `label_x`, `label_y`, `created_at` |
| `share_comments` | `id`, `share_id`, `author_id`, `content`, `created_at` |
| `problem_reports` | `id`, `user_id` (vazio sem conta), `message`, `screen`, `version`, `browser`, `last_error`, `resolved`, `created_at` |

- `share_comments` e `problem_reports` são criadas por `seguranca/3-comentarios-e-relatos.sql`. Sem elas, o site esconde comentários e relatos.
- `dados` guarda entradas e resultados. Também traz `projeto` e `linkPublico`, quando existem.
- Todas as tabelas têm proteção por linha (RLS). Só `analises` aceita o token do usuário; as outras, apenas o servidor.
- `seguranca/1-conferir-supabase.sql` confere as permissões; `seguranca/2-proteger-supabase.sql` aplica.
