-- Slope · passo 1: CONFERIR. Só lê, não altera nada.
-- Supabase → SQL Editor → cole tudo → Run.
-- "exposta" = qualquer pessoa com a chave pública do site alcança a tabela sem passar pelo servidor.
select t.tablename as tabela,
       case when not t.rowsecurity then 'EXPOSTA: proteção por linha desligada'
            when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename
                         and p.cmd in ('SELECT', 'ALL') and trim(coalesce(p.qual, '')) in ('true', '(true)'))
                 then 'EXPOSTA: regra libera a leitura para todos'
            when t.tablename in ('profiles', 'friendships', 'messages', 'friend_shares', 'share_comments', 'problem_reports')
                 and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename)
                 then 'ATENÇÃO: aceita acesso direto, sem passar pelo servidor'
            else 'ok' end as situacao,
       (select string_agg(p.policyname || ' [' || p.cmd || ']', '; ') from pg_policies p
         where p.schemaname = 'public' and p.tablename = t.tablename) as regras
from pg_tables t
where t.schemaname = 'public'
order by 1;
