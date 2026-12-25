-- Slope · passo 2: PROTEGER. Não apaga nenhum dado: muda só as permissões.
-- Supabase → SQL Editor → cole tudo → Run. Pode rodar mais de uma vez.
-- Se algo falhar no meio, nada é alterado (tudo ou nada).
begin;

-- Perfis, amizades, mensagens e envios: só o servidor do Slope usa estas tabelas (chave secreta).
-- O navegador deixa de alcançá-las.
do $$
declare t text; p record;
begin
  foreach t in array array['profiles', 'friendships', 'messages', 'friend_shares', 'share_comments', 'problem_reports'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- Análises salvas: cada pessoa alcança apenas as próprias.
alter table public.analises enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'analises' loop
    execute format('drop policy %I on public.analises', p.policyname);
  end loop;
end $$;
create policy "ler as próprias análises"     on public.analises for select to authenticated using (user_id::text = (select auth.uid())::text);
create policy "criar as próprias análises"   on public.analises for insert to authenticated with check (user_id::text = (select auth.uid())::text);
create policy "excluir as próprias análises" on public.analises for delete to authenticated using (user_id::text = (select auth.uid())::text);
revoke all on table public.analises from public, anon, authenticated;
grant select, insert, delete on table public.analises to authenticated;
grant all on table public.analises to service_role;

-- Função que cria o perfil no cadastro: caminho de busca fixo e sem chamada direta por usuários.
do $$
begin
  if to_regprocedure('public.handle_new_user()') is not null then
    execute 'alter function public.handle_new_user() set search_path = public, pg_temp';
    execute 'revoke all on function public.handle_new_user() from public, anon, authenticated';
  end if;
end $$;

commit;
