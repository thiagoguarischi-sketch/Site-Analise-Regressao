-- Slope · passo 3: COMENTÁRIOS e RELATOS DE PROBLEMA. Cria duas tabelas novas. Não mexe nas que já existem.
-- Supabase → SQL Editor → New query → cole tudo → Run. Pode rodar mais de uma vez.
-- Se algo falhar no meio, nada é alterado (tudo ou nada).
begin;

-- Comentários nas análises enviadas a amigos. Somem junto com a análise enviada ou com a conta de quem escreveu.
create table if not exists public.share_comments (
  id         uuid primary key default gen_random_uuid(),
  share_id   uuid not null references public.friend_shares (id) on delete cascade,
  author_id  uuid not null references auth.users (id) on delete cascade,
  content    text not null check (char_length(content) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists share_comments_share_idx on public.share_comments (share_id, created_at);
create index if not exists share_comments_author_idx on public.share_comments (author_id);

-- Relatos enviados pelo botão "Relatar problema". Para ler: Table Editor → problem_reports.
-- Sem conta, user_id fica vazio. Nunca guarda os dados da análise.
create table if not exists public.problem_reports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users (id) on delete cascade,
  message    text not null check (char_length(message) between 1 and 2000),
  screen     text check (char_length(screen) <= 60),
  version    text check (char_length(version) <= 40),
  browser    text check (char_length(browser) <= 300),
  last_error text check (char_length(last_error) <= 500),
  resolved   boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists problem_reports_date_idx on public.problem_reports (created_at desc);

-- Só o servidor do Slope alcança as duas (chave secreta). O navegador não.
alter table public.share_comments  enable row level security;
alter table public.problem_reports enable row level security;
revoke all on table public.share_comments, public.problem_reports from public, anon, authenticated;
grant all on table public.share_comments, public.problem_reports to service_role;

commit;

-- Avisa a API do Supabase de que há tabelas novas
notify pgrst, 'reload schema';

-- Conferência: as duas linhas devem aparecer com protegida = true
select tablename as tabela, rowsecurity as protegida from pg_tables
where schemaname = 'public' and tablename in ('share_comments', 'problem_reports') order by 1;
