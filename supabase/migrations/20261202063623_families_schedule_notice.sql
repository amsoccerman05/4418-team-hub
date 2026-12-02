begin;

create table families_private.notice (
  singleton boolean primary key default true check (singleton),
  revision integer not null check (revision > 0),
  message text,
  expires_at timestamptz,
  updated_at timestamptz not null,
  updated_by uuid references public.profiles(id) on delete set null,
  check ((message is null) = (expires_at is null)),
  check (message is null or (length(message) <= 300 and message ~ '[^[:space:]]'))
);
alter table families_private.notice enable row level security;
revoke all on families_private.notice from public, anon, authenticated, service_role;

-- Keep the existing signed-out request and only return an unexpired message.
create or replace function public.families_read_copy() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('revision', revision, 'texts', texts) from families_private.copy),
    jsonb_build_object('revision', 0, 'texts', '{}'::jsonb))
  || coalesce(
    (select jsonb_build_object('notice_revision', revision)
        || case when expires_at > statement_timestamp()
             then jsonb_build_object('notice', jsonb_build_object('message', message, 'expires_at', expires_at))
             else '{}'::jsonb end
       from families_private.notice),
    '{}'::jsonb)
$$;
revoke all on function public.families_read_copy() from public, anon, authenticated;
grant execute on function public.families_read_copy() to anon, authenticated;

create function public.families_set_notice(expected_revision integer, notice_message text, notice_expires_at timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid; n integer; now_at timestamptz;
begin
  select id into actor from public.profiles
    where id=auth.uid() and active and role='mentor' for share;
  if actor is null then raise exception 'Mentor access required' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(4418, 17962);
  now_at := clock_timestamp();
  if expected_revision is null or expected_revision < 0
      or (notice_message is null) <> (notice_expires_at is null)
      or (notice_message is not null and (
        length(notice_message) > 300 or notice_message !~ '[^[:space:]]'
        or notice_expires_at <= now_at or notice_expires_at > now_at + interval '336 hours'
      )) then
    raise exception 'Invalid Families schedule notice' using errcode='22023';
  end if;
  select coalesce((select revision from families_private.notice where singleton),0) into n;
  if n <> expected_revision then
    raise exception 'Schedule notice changed; reload before publishing' using errcode='40001';
  end if;
  insert into families_private.notice (singleton,revision,message,expires_at,updated_at,updated_by)
    values (true,n+1,btrim(notice_message),notice_expires_at,now_at,actor)
    on conflict (singleton) do update set revision=excluded.revision,message=excluded.message,
      expires_at=excluded.expires_at,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
  return jsonb_build_object('notice_revision', n+1);
end;
$$;
revoke all on function public.families_set_notice(integer,text,timestamptz) from public, anon, authenticated;
grant execute on function public.families_set_notice(integer,text,timestamptz) to authenticated;
notify pgrst, 'reload schema';

commit;
