begin;
create schema if not exists cijian_internal;
create view cijian_internal.account_events as
select e.payload->>'actor_id' actor,
 max(e.created_at) filter(where e.payload->>'action'='user_updated_password') changed,
 max(e.created_at) filter(where e.payload->>'action'='user_recovery_requested') requested,
 count(*) filter(where e.payload->>'action'='user_updated_password' and e.created_at>=now()-interval '30 days') changes
from auth.audit_log_entries e
where e.payload->>'action' in ('user_updated_password','user_recovery_requested')
group by e.payload->>'actor_id';
revoke all on cijian_internal.account_events from public,anon,authenticated;
commit;

begin;
create function public.cijian_security_stats()
returns table(username text,last_login timestamptz,password_changed_at timestamptz,reset_requested_at timestamptz,changes_30d bigint,blocked_until timestamptz)
language sql stable security definer set search_path='' as $$
select split_part(u.email,'@',1),u.last_sign_in_at,e.changed,greatest(e.requested,u.recovery_sent_at),coalesce(e.changes,0),case when u.banned_until>now() then u.banned_until end
from auth.users u left join cijian_internal.account_events e on e.actor=u.id::text
where exists(select 1 from public.cijian_monitor_admin a where a.user_id=auth.uid())
and u.email like '%@cijian.invalid' and u.deleted_at is null
$$;
revoke all on function public.cijian_security_stats() from public,anon;
grant execute on function public.cijian_security_stats() to authenticated;
commit;
