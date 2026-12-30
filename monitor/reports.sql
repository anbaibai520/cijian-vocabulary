-- 只保存用户确认提交的题目快照，不授予任何人查看私人词库的权限。
begin;
create table if not exists public.cijian_reports (
 id uuid primary key default gen_random_uuid(),
 author uuid not null default auth.uid() references auth.users(id) on delete cascade,
 word text not null check(length(trim(word)) between 1 and 120),
 kind text not null check(length(kind) between 1 and 40),
 category text not null check(length(category) between 1 and 30),
 question text not null check(length(question) between 1 and 2500),
 issue text not null default '' check(length(issue)<=400),
 created_at timestamptz not null default now(),
 status text not null default 'pending' check(status in ('pending','corrected','explained')),
 reply text check(length(reply) between 1 and 1000),
 handled_at timestamptz
);
create index if not exists cijian_reports_author_idx on public.cijian_reports(author,created_at desc);
create unique index if not exists cijian_reports_pending on public.cijian_reports(author,word,kind,category,md5(question)) where status='pending';
alter table public.cijian_reports enable row level security;
revoke all on public.cijian_reports from public,anon,authenticated;
grant select on public.cijian_reports to authenticated;
grant insert(word,kind,category,question,issue) on public.cijian_reports to authenticated;
drop policy if exists cijian_report_own on public.cijian_reports;
create policy cijian_report_own on public.cijian_reports for select to authenticated using (author=(select auth.uid()));
drop policy if exists cijian_report_add on public.cijian_reports;
create policy cijian_report_add on public.cijian_reports for insert to authenticated with check(author=(select auth.uid()) and status='pending' and reply is null);
create or replace function public.cijian_report_list()
returns table(id uuid,word text,kind text,category text,question text,issue text,created_at timestamptz,status text,reply text,handled_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.cijian_monitor_admin a where a.user_id=auth.uid()) then
   raise exception 'admin only' using errcode='42501';
 end if;
 return query select r.id,r.word,r.kind,r.category,r.question,r.issue,r.created_at,r.status,r.reply,r.handled_at from public.cijian_reports r;
end;
$$;
create or replace function public.cijian_reply(ticket uuid,outcome text,note text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.cijian_monitor_admin a where a.user_id=auth.uid()) then
   raise exception 'admin only' using errcode='42501';
 end if;
 if outcome not in ('corrected','explained') or coalesce(length(trim(note)),0) not between 1 and 1000 then
   raise exception 'invalid response';
 end if;
 update public.cijian_reports set status=outcome,reply=trim(note),handled_at=now()
 where id=ticket and status='pending';
 return found;
end;
$$;
revoke all on function public.cijian_report_list(), public.cijian_reply(uuid,text,text) from public,anon,authenticated;
grant execute on function public.cijian_report_list(), public.cijian_reply(uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
