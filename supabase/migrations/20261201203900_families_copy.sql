begin;
create schema families_private;
revoke all on schema families_private from public, anon, authenticated;

create table families_private.copy (
  singleton boolean primary key default true check (singleton),
  revision integer not null check (revision > 0),
  texts jsonb not null,
  updated_at timestamptz not null,
  updated_by uuid references public.profiles(id) on delete set null
);
alter table families_private.copy enable row level security;
revoke all on families_private.copy from public, anon, authenticated, service_role;

create function public.families_read_copy() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('revision', revision, 'texts', texts) from families_private.copy),
    jsonb_build_object('revision', 0, 'texts', '{}'::jsonb))
$$;
revoke all on function public.families_read_copy() from public, anon, authenticated;
grant execute on function public.families_read_copy() to anon, authenticated;

create function public.families_publish_copy(expected_revision integer, new_texts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid; key text; val jsonb; n integer;
begin
  select id into actor from public.profiles
    where id=auth.uid() and active and role='mentor' for share;
  if actor is null then raise exception 'Mentor access required' using errcode='42501'; end if;
  if expected_revision is null or expected_revision < 0 or jsonb_typeof(new_texts) is distinct from 'object' then
    raise exception 'Invalid Families page text' using errcode='22023';
  end if;
  if (select count(*) from jsonb_object_keys(new_texts)) <> 7 then
    raise exception 'Invalid Families page text' using errcode='22023';
  end if;
  for key,val in select * from jsonb_each(new_texts) loop
    if key not in ('title','intro','offseason','season','pickup','volunteer','meals')
      or jsonb_typeof(val) is distinct from 'string'
      or (val#>>'{}') !~ '[^[:space:]]'
      or length(val#>>'{}') > (case when key='title' then 100 else 600 end) then
      raise exception 'Invalid Families page text' using errcode='22023';
    end if;
  end loop;
  perform pg_advisory_xact_lock(4418, 17961);
  select coalesce((select revision from families_private.copy where singleton),0) into n;
  if n<>expected_revision then raise exception 'Families page changed; reload before publishing' using errcode='40001'; end if;
  insert into families_private.copy(singleton,revision,texts,updated_at,updated_by)
    values (true,n+1,new_texts,clock_timestamp(),actor)
    on conflict(singleton) do update set revision=excluded.revision,texts=excluded.texts,
      updated_at=excluded.updated_at,updated_by=excluded.updated_by;
  return jsonb_build_object('revision', n+1, 'texts', new_texts);
end;
$$;
revoke all on function public.families_publish_copy(integer,jsonb) from public, anon, authenticated;
grant execute on function public.families_publish_copy(integer,jsonb) to authenticated;
commit;
