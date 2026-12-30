-- 管理员名单固定到已存在的账号 UUID，改名或重注册不会自动继承权限。
begin;
create table if not exists public.cijian_monitor_admin (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.cijian_monitor_admin enable row level security;
revoke all on public.cijian_monitor_admin from public,anon,authenticated;
-- 只在管理控制台将指定账号加入名单。仓库内不保存账号名。
create or replace function public.cijian_account_stats()
returns table(username text,registered timestamptz,last_login timestamptz,last_sync timestamptz,
  words integer,generated bigint,last_practice timestamptz,events bigint,today bigint,
  days7 bigint,days30 bigint,events7 bigint,again7 bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.cijian_monitor_admin a where a.user_id=auth.uid()) then
    raise exception 'admin only' using errcode='42501';
  end if;
  return query
  with users_of_app as (
    select u.id,split_part(u.email,'@',1) as account,u.created_at,u.last_sign_in_at,s.updated_at,s.state,
      (now() at time zone 'Asia/Shanghai')::date as d
    from auth.users u left join public.learning_states s on s.user_id=u.id
    where u.email like '%@cijian.invalid' and u.deleted_at is null
  ), totals as (select v.user_id,count(*) as n from public.generated_vocab_private v group by v.user_id)
  select u.account,u.created_at,u.last_sign_in_at,u.updated_at,
     case when jsonb_typeof(u.state->'words')='array' then jsonb_array_length(u.state->'words') end,
     coalesce(g.n,0),l.last_at,l.n,l.n_today,l.d7,l.d30,l.n7,l.again
  from users_of_app u left join totals g on g.user_id=u.id
  left join lateral (
    select max(e.t) last_at,count(*) n,count(*) filter(where e.day=u.d) n_today,
      count(distinct e.day) filter(where e.day>=u.d-6) d7,
      count(distinct e.day) filter(where e.day>=u.d-29) d30,
      count(*) filter(where e.day>=u.d-6) n7,
      count(*) filter(where e.day>=u.d-6 and e.rating='again') again
    from (
      select x.t,(x.t at time zone 'Asia/Shanghai')::date as day,x.rating
      from (
        select case when j->>'time' ~ '^[0-9]{12,13}$' then to_timestamp((j->>'time')::double precision/1000) end as t,j->>'rating' as rating
        from jsonb_array_elements(case when jsonb_typeof(u.state->'logs')='array' then u.state->'logs' else '[]'::jsonb end) as j
      ) x where x.t<=now()
    ) e
  ) l on jsonb_typeof(u.state->'logs')='array'
  order by l.last_at desc nulls last,u.account;
end;
$$;
revoke all on function public.cijian_account_stats() from public,anon,authenticated;
grant execute on function public.cijian_account_stats() to authenticated;
notify pgrst,'reload schema';
commit;
