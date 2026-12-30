begin;
create unlogged table cijian_internal.bridge_passes (
 owner_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null, purpose text not null check(purpose in ('snapshot','usage')),
 slot int not null, signature bytea not null unique, expires timestamptz not null,
 primary key(owner_id,purpose,slot));
alter table cijian_internal.bridge_passes enable row level security;
revoke all on cijian_internal.bridge_passes from public,anon,authenticated;
commit;

begin;
create function public.cijian_bridge_ticket(p text) returns text
language plpgsql security definer set search_path='' as $$
declare t text:=gen_random_uuid()::text;
begin
 if p='usage' and not exists(select 1 from public.cijian_monitor_admin where user_id=auth.uid()) then raise insufficient_privilege; end if;
 insert into cijian_internal.bridge_passes values(auth.uid(),(auth.jwt()->>'session_id')::uuid,p,floor(extract(epoch from clock_timestamp())*1000)::bigint%32,sha256(convert_to(t,'UTF8')),now()+interval '60 seconds')
 on conflict(owner_id,purpose,slot) do update set signature=excluded.signature,expires=excluded.expires,session_id=excluded.session_id;
 return t;
end;
$$;
revoke all on function public.cijian_bridge_ticket(text) from public,anon;
grant execute on function public.cijian_bridge_ticket(text) to authenticated;
commit;

begin;
create function cijian_internal.bridge_owner(t text,p text) returns uuid
language sql stable set search_path='' as $$
 select b.owner_id from cijian_internal.bridge_passes b
 join auth.sessions s on s.id=b.session_id and s.user_id=b.owner_id
 join auth.users u on u.id=b.owner_id
 where length(t)=36 and b.signature=sha256(convert_to(t,'UTF8'))
 and b.purpose=p and b.expires>now() and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=now())
 and (s.not_after is null or s.not_after>now())
 and (p='snapshot' or (p='usage' and exists(select 1 from public.cijian_monitor_admin a where a.user_id=b.owner_id)))
$$;
revoke all on function cijian_internal.bridge_owner(text,text) from public,anon,authenticated;
commit;

begin;
create function public.cijian_bridge_read(t text,p text,full_data boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner uuid:=cijian_internal.bridge_owner(t,p);
begin
 if owner is null then raise insufficient_privilege; end if;
 if p='usage' then return '{"usage":true}'::jsonb; end if;
 return (select jsonb_build_object('owner',owner,'revision',s.revision,'state',case when full_data then s.state end,'tombstones',case when full_data then s.tombstones end) from public.learning_states s where s.user_id=owner);
end;
$$;
revoke all on function public.cijian_bridge_read(text,text,boolean) from public,authenticated;
grant execute on function public.cijian_bridge_read(text,text,boolean) to anon;
notify pgrst,'reload schema';
commit;
