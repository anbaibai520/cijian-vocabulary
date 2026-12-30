create schema if not exists cijian_internal;
begin;
create unlogged table cijian_internal.library_passes (
owner_id uuid not null references auth.users(id) on delete cascade,
slot int not null,signature bytea not null unique,expires timestamptz not null,
primary key(owner_id,slot));
alter table cijian_internal.library_passes enable row level security;
revoke all on cijian_internal.library_passes from public,anon,authenticated;
select count(*) as shared_entries from public.shared_vocabulary;
commit;

begin;
create function public.cijian_library_ticket() returns text
language plpgsql security definer set search_path='' as $$
declare ticket text:=gen_random_uuid()::text;
begin
if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
insert into cijian_internal.library_passes values(auth.uid(),floor(extract(epoch from clock_timestamp()))::bigint%32,sha256(convert_to(ticket,'UTF8')),now()+interval '10 minutes')
on conflict(owner_id,slot) do update set signature=excluded.signature,expires=excluded.expires;
return ticket;
end;
$$;
revoke all on function public.cijian_library_ticket() from public,anon;
grant execute on function public.cijian_library_ticket() to authenticated;
commit;

begin;
create function cijian_internal.valid_pass(t text) returns boolean
language sql stable set search_path='' as $$
select length(t)=36 and exists(
 select 1 from cijian_internal.library_passes p join auth.users u on u.id=p.owner_id
 where p.signature=sha256(convert_to(t,'UTF8')) and p.expires>now()
 and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
$$;
revoke all on function cijian_internal.valid_pass(text) from public,anon,authenticated;
commit;

begin;
create function public.cijian_library_read(ticket text,prefix text,start_at int,with_content boolean)
returns table(entry_id text,word text,content jsonb,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
if cijian_internal.valid_pass(ticket) is not true then raise exception 'invalid ticket' using errcode='42501'; end if;
return query select v.entry_id,v.word,case when with_content then v.content end,v.created_at
from public.shared_vocabulary v where start_at between 0 and 1000000 and length(prefix)<=120 and prefix !~ '[^a-zA-Z ''-]' and lower(v.word) like lower(prefix)||'%'
order by v.word,v.entry_id limit 41 offset start_at;
end;
$$;
revoke all on function public.cijian_library_read(text,text,int,boolean) from public,authenticated;
grant execute on function public.cijian_library_read(text,text,int,boolean) to anon;
notify pgrst,'reload schema';
commit;
