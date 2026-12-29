-- 共享总词库与私有生成记录。个人收藏及子词库仍保存在已有 learning_states 中。
-- 仅执行一次即可，可安全重复执行。必须使用项目 SQL Editor 的管理权限。
begin;
create table if not exists public.generated_vocab_private (
  generation_id text not null check (generation_id ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null check (length(word) between 1 and 120),
  senses jsonb not null check (jsonb_typeof(senses)='array' and jsonb_array_length(senses) between 1 and 4 and octet_length(senses::text)<=120000),
  created_at timestamptz not null default now(),
  primary key (user_id,generation_id)
);
create table if not exists public.shared_vocabulary (
  entry_id text primary key check (entry_id ~ '^[a-f0-9]{64}$'),
  word text not null check (length(word) between 1 and 120),
  content jsonb not null check (jsonb_typeof(content)='object' and octet_length(content::text)<=60000),
  created_by uuid references auth.users(id) on delete set null,
  quality text not null default 'ai_candidate' check (quality='ai_candidate'),
  created_at timestamptz not null default now()
);
create index if not exists shared_vocabulary_word_idx on public.shared_vocabulary(word);
alter table public.generated_vocab_private enable row level security;
alter table public.shared_vocabulary enable row level security;
revoke all on public.generated_vocab_private from public,anon,authenticated;
revoke all on public.shared_vocabulary from public,anon,authenticated;
grant select,insert on public.generated_vocab_private to authenticated;
grant select(entry_id,word,content,quality,created_at) on public.shared_vocabulary to authenticated;
grant insert on public.shared_vocabulary to authenticated;
drop policy if exists generated_vocab_read_own on public.generated_vocab_private;
create policy generated_vocab_read_own on public.generated_vocab_private for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists generated_vocab_insert_own on public.generated_vocab_private;
create policy generated_vocab_insert_own on public.generated_vocab_private for insert to authenticated with check ((select auth.uid())=user_id);
drop policy if exists shared_vocab_read on public.shared_vocabulary;
create policy shared_vocab_read on public.shared_vocabulary for select to authenticated using (true);
drop policy if exists shared_vocab_insert on public.shared_vocabulary;
create policy shared_vocab_insert on public.shared_vocabulary for insert to authenticated with check ((select auth.uid())=created_by and quality='ai_candidate');
-- 监控只查看表名、行级安全和授权是否就绪，不读取词条。
create or replace view public.cijian_vocab_health with (security_invoker=true) as
select c.relname::text as service,
  c.relrowsecurity
  and has_column_privilege('authenticated',c.oid,'word','SELECT')
  and has_table_privilege('authenticated',c.oid,'INSERT')
  and not has_any_column_privilege('anon',c.oid,'SELECT')
  and exists(select 1 from pg_catalog.pg_policy p where p.polrelid=c.oid and p.polcmd='r')
  and exists(select 1 from pg_catalog.pg_policy p where p.polrelid=c.oid and p.polcmd='a') as ready
from pg_catalog.pg_class c
where c.relnamespace='public'::regnamespace and c.relname in ('shared_vocabulary','generated_vocab_private') and c.relkind='r';
revoke all on public.cijian_vocab_health from public,anon,authenticated;
grant select on public.cijian_vocab_health to anon,authenticated;
notify pgrst, 'reload schema';
commit;
