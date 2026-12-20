-- Production candidate. The new quota mode is opt-in; no live limits are enabled here.
begin;
alter table meals_private.mail_budget drop constraint mail_budget_quota_mode_check,
  add constraint mail_budget_quota_mode_check check (quota_mode in ('provider','private-allocation','reserved-sending')),
  add column month_utc date not null default date_trunc('month',clock_timestamp() at time zone 'UTC')::date,
  add column monthly_attempts integer not null default 0 check(monthly_attempts>=0);

create function meals_private.charge_reserved_sending_month() returns trigger language plpgsql set search_path='' as $$
declare current_month date:=date_trunc('month',clock_timestamp() at time zone 'UTC')::date;
begin
 if new.quota_mode='reserved-sending' and new.attempts_used=old.attempts_used+1 then
   if old.month_utc<>current_month then new.month_utc:=current_month; new.monthly_attempts:=1;
   elsif old.monthly_attempts>=128 then raise exception 'Meal mail monthly cap reached';
   else new.monthly_attempts:=old.monthly_attempts+1; end if;
 end if;
 return new;
end$$;
revoke all on function meals_private.charge_reserved_sending_month() from public,anon,authenticated,service_role;
create trigger meal_reserved_sending_month before update of attempts_used on meals_private.mail_budget
  for each row execute function meals_private.charge_reserved_sending_month();

create or replace function meals_private.mail_capacity(p_usage jsonb,p_new integer) returns boolean language plpgsql set search_path='' as $$
declare b meals_private.mail_budget; notification_count bigint:=0; monthly_reserved bigint; carried bigint; v text; fetched timestamptz; mode_manual boolean:=false; known_month bigint; pending_checks bigint; pending_receipts bigint;
begin
  select * into b from meals_private.mail_budget where singleton;
  if not b.mail_enabled or b.quota_approved_until is null or b.quota_approved_until<=clock_timestamp() or b.daily_limit=0 then return false; end if;
  if p_new is null or p_new not between 0 and 1 then return false; end if;
  if p_usage = '{"useReservedSending":true}'::jsonb then
    if b.quota_mode<>'reserved-sending' or not b.manual_hard_cap_verified
       or b.daily_limit>16 or b.quota_approved_until>clock_timestamp()+interval '90 days'
       or b.attempts_used>=b.daily_limit
       or (b.month_utc=date_trunc('month',clock_timestamp() at time zone 'UTC')::date and b.monthly_attempts>=128)
       or to_regclass('public.team_notifications') is null then return false; end if;
    execute $known$select count(*) filter (where status in ('pending','sending','review')
         or first_attempt_at >= date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC'),
         count(*) filter (where status in ('pending','sending','review')
         or first_attempt_at >= date_trunc('month',clock_timestamp() at time zone 'UTC') at time zone 'UTC')
         from public.team_notifications where channel='email'$known$ into notification_count, known_month;
    select count(*) into pending_checks from meals_private.claims
      where status='pending' and hold_expires_at>clock_timestamp();
    select count(*) into pending_receipts from meals_private.outbox
      where recipient_key<>'verification' and terminal_at is null and envelope is not null and retry_until>clock_timestamp();
    -- Keep headroom for other known team mail and unknown provider use.
    if notification_count+b.attempts_used>=75 or known_month+b.monthly_attempts>=2600 then return false; end if;
    -- Only new parent holds reserve up to a full four-message sequence; already
    -- confirmed receipts may use individually capped transport attempts.
    return case when p_new=1 and current_setting('meals.reserve_new_claim',true)='yes'
      then b.attempts_used+4+4*pending_checks+pending_receipts<=b.daily_limit
      else true end;
  end if;
  if p_usage = '{"usePrivateAllocation":true}'::jsonb then
    if b.quota_mode<>'private-allocation' or not b.manual_hard_cap_verified or b.daily_limit>12
      or b.reserved_daily<25 or b.reserved_monthly<100
      or b.utc_day<>(clock_timestamp() at time zone 'UTC')::date
      or b.attempts_used>=b.daily_limit then return false; end if;
    mode_manual:=true;
    p_usage:=b.manual_snapshot;
  elsif b.quota_mode<>'provider' then return false;
  end if;
  if p_usage is null or jsonb_typeof(p_usage)<>'object' then return false; end if;
  foreach v in array array['dailyUsed','monthlyUsed'] loop
    if jsonb_typeof(p_usage->v) is distinct from 'number' or (p_usage->>v)!~'^[0-9]+$' or (p_usage->>v)::numeric>2147483647 then return false; end if;
  end loop;
  foreach v in array array['dailyLimit','monthlyLimit'] loop
    if not p_usage ? v or (p_usage->v<>'null'::jsonb and (jsonb_typeof(p_usage->v)<>'number' or (p_usage->>v)!~'^[0-9]+$' or (p_usage->>v)::numeric>2147483647)) then return false; end if;
  end loop;
  fetched:=(p_usage->>'fetchedAt')::timestamptz;
  if mode_manual and (
      (p_usage->>'dailyLimit') is null or (p_usage->>'monthlyLimit') is null
      or b.quota_approved_until>fetched+interval '2 hours'
      or b.quota_approved_until>(p_usage->>'dailyResetsAt')::timestamptz
      or b.quota_approved_until>(p_usage->>'monthlyResetsAt')::timestamptz
    ) then return false; end if;
  if fetched is null or not isfinite(fetched) or fetched>clock_timestamp()+interval '5 seconds' or fetched<clock_timestamp()-(case when mode_manual then interval '2 hours' else interval '60 seconds' end)
    or (fetched at time zone 'UTC')::date<>(clock_timestamp() at time zone 'UTC')::date
    or (p_usage->>'dailyResetsAt')::timestamptz is null or (p_usage->>'dailyResetsAt')::timestamptz<=clock_timestamp()+interval '10 seconds'
    or (p_usage->>'monthlyResetsAt')::timestamptz is null or (p_usage->>'monthlyResetsAt')::timestamptz<=clock_timestamp()+interval '10 seconds' then return false; end if;
  if to_regclass('public.team_notifications') is not null then
    execute 'select count(*) from public.team_notifications where channel=''email'' and (status in (''pending'',''sending'',''review'') or first_attempt_at >= date_trunc(''day'',clock_timestamp() at time zone ''UTC'') at time zone ''UTC'')' into notification_count;
  end if;
  -- Feature reservations are deliberately counted again on top of usage. This
  -- can leave unused capacity but cannot assume a provider snapshot includes a
  -- concurrent send. Other senders still require operator monitoring/headroom.
  select count(*) into carried from meals_private.outbox where budget_day<>(clock_timestamp() at time zone 'UTC')::date and envelope is not null and terminal_at is null;
  select count(*) into monthly_reserved from meals_private.outbox where budget_day>=date_trunc('month',clock_timestamp() at time zone 'UTC')::date;
  if mode_manual and notification_count>b.notification_daily_allowance then return false; end if;
  return (b.used+carried+p_new<=b.daily_limit)
    and ((p_usage->>'dailyLimit') is null or (p_usage->>'dailyUsed')::bigint+b.used+(case when mode_manual then b.attempts_used else 0 end)+carried+p_new+b.reserved_daily+greatest(b.notification_daily_allowance,notification_count)<=(p_usage->>'dailyLimit')::bigint)
    and ((p_usage->>'monthlyLimit') is null or (p_usage->>'monthlyUsed')::bigint+monthly_reserved+(case when mode_manual then b.attempts_used else 0 end)+carried+p_new+b.reserved_monthly+greatest(b.notification_daily_allowance,notification_count)<=(p_usage->>'monthlyLimit')::bigint);
exception when others then return false;
end$$;

create or replace function meals_private.create_hold(p_meal uuid,p_slot uuid,p_whole boolean,p_quantity integer,p_name text,p_email text,
  p_request_hash bytea,p_verify_hash bytea,p_manage_hash bytea,p_ip_hash bytea,
  p_claim uuid,p_outbox uuid,p_envelope text,p_usage jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare m meals_private.meals; c meals_private.claims; prior meals_private.idempotency; contact uuid; cid uuid; oid uuid; fp bytea;
  allocated integer; capacity integer; email_hash bytea; bucket timestamptz; n integer; day_now date; until_time timestamptz;
begin
  if p_meal is null or p_whole is null or p_quantity is null or p_quantity not between 1 and 1000
    or p_name is null or length(btrim(p_name)) not between 1 and 80 or p_email is null or length(p_email)>254
    or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or octet_length(p_manage_hash) is distinct from 32 or p_manage_hash=p_verify_hash
    or octet_length(p_request_hash) is distinct from 32 or octet_length(p_verify_hash) is distinct from 32 or octet_length(p_ip_hash) is distinct from 32
    or (p_whole and (p_slot is not null or p_quantity<>1)) or (not p_whole and p_slot is null) then raise exception 'Invalid claim'; end if;
  if p_claim is null or p_outbox is null or p_envelope is null or octet_length(p_envelope) not between 80 and 131072
    or jsonb_typeof(p_envelope::jsonb)<>'object' or (p_envelope::jsonb->>'v') is distinct from '1'
    or not (p_envelope::jsonb ?& array['iv','keyIv','wrappedKey','ciphertext']) then raise exception 'Invalid claim'; end if;
  p_email:=lower(btrim(p_email)); p_name:=btrim(p_name);
  fp:=sha256(convert_to(jsonb_build_array(p_meal,p_slot,p_whole,p_quantity,p_name,p_email)::text,'UTF8'));
  -- Consistent lock order: budget row, meal row, then claim/token rows.
  perform 1 from meals_private.mail_budget where singleton for update;
  select * into m from meals_private.meals where id=p_meal for update;
  if not found then raise exception 'Meal unavailable'; end if;
  select * into prior from meals_private.idempotency where request_hash=p_request_hash;
  if found then
    if prior.fingerprint<>fp then raise exception 'Request key already used'; end if;
    select * into c from meals_private.claims where id=prior.claim_id;
    return jsonb_build_object('claim_id',c.id,'status','pending_verification','hold_expires_at',case when c.status='pending' and c.hold_expires_at>clock_timestamp() then c.hold_expires_at else null end,'replayed',true,
      'email_status',(select status from meals_private.outbox where claim_id=c.id and recipient_key='verification'),'outbox_id',(select id from meals_private.outbox where claim_id=c.id and recipient_key='verification'),'can_send',false);
  end if;
  if m.status<>'open' or m.service_at<=clock_timestamp() then raise exception 'Meal is not accepting contributions'; end if;
  perform meals_private.expire_holds(p_meal);
  if exists(select 1 from meals_private.claims where meal_id=p_meal and (status='confirmed' or (status='pending' and hold_expires_at>clock_timestamp())) and (p_whole or whole_meal)) then raise exception 'Whole meal needs coordinator review'; end if;
  if not p_whole then
    select needed into capacity from meals_private.slots where id=p_slot and meal_id=p_meal and active;
    if not found then raise exception 'Slot unavailable'; end if;
    select coalesce(sum(quantity),0)::integer into allocated from meals_private.claims where slot_id=p_slot and (status='confirmed' or (status='pending' and hold_expires_at>clock_timestamp()));
    if allocated+p_quantity>capacity then raise exception 'Requested quantity is no longer available'; end if;
  end if;
  day_now:=(clock_timestamp() at time zone 'UTC')::date;
  update meals_private.mail_budget set used=0,attempts_used=0,utc_day=day_now where utc_day<>day_now;
  if p_usage is null then raise exception 'Email usage could not be verified'; end if;
  perform set_config('meals.reserve_new_claim','yes',true);
  if not meals_private.mail_capacity(p_usage,1) then raise exception 'Email service daily budget reached'; end if;
  perform set_config('meals.reserve_new_claim','no',true);
  update meals_private.mail_budget set used=used+1 where used<daily_limit returning used into n;
  if not found then raise exception 'Email service daily budget reached'; end if;
  bucket:=date_trunc('hour',clock_timestamp()); email_hash:=sha256(convert_to(p_email,'UTF8'));
  insert into meals_private.rate_windows(kind,key_hash,window_start,used) values('email',email_hash,bucket,1)
    on conflict(kind,key_hash,window_start) do update set used=meals_private.rate_windows.used+1 returning used into n;
  if n>4 then raise exception 'Too many requests; try later'; end if;
  insert into meals_private.rate_windows(kind,key_hash,window_start,used) values('ip',p_ip_hash,bucket,1)
    on conflict(kind,key_hash,window_start) do update set used=meals_private.rate_windows.used+1 returning used into n;
  if n>12 then raise exception 'Too many requests; try later'; end if;
  insert into meals_private.rate_windows(kind,key_hash,window_start,used) values('email_day',email_hash,date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC',1)
    on conflict(kind,key_hash,window_start) do update set used=meals_private.rate_windows.used+1 returning used into n;
  if n>8 then raise exception 'Too many requests; try later'; end if;
  insert into meals_private.rate_windows(kind,key_hash,window_start,used) values('ip_day',p_ip_hash,date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC',1)
    on conflict(kind,key_hash,window_start) do update set used=meals_private.rate_windows.used+1 returning used into n;
  if n>30 then raise exception 'Too many requests; try later'; end if;
  until_time:=least(clock_timestamp()+interval '15 minutes',m.service_at);
  insert into meals_private.parent_contacts(name,email) values(p_name,p_email) returning id into contact;
  insert into meals_private.claims(id,meal_id,slot_id,contact_id,whole_meal,quantity,status,hold_expires_at)
    values(p_claim,p_meal,p_slot,contact,p_whole,p_quantity,'pending',until_time) returning id into cid;
  insert into meals_private.tokens(token_hash,claim_id,purpose,expires_at) values(p_verify_hash,cid,'verify',until_time);
  insert into meals_private.tokens(token_hash,claim_id,purpose,expires_at) values(p_manage_hash,cid,'manage',least(m.service_at,clock_timestamp()+interval '90 days'));
  insert into meals_private.outbox(id,claim_id,envelope,idempotency_key,retry_until) values(p_outbox,cid,p_envelope,'meal-verification:'||p_outbox::text,until_time) returning id into oid;
  insert into meals_private.idempotency(request_hash,fingerprint,claim_id,expires_at) values(p_request_hash,fp,cid,clock_timestamp()+interval '24 hours');
  update meals_private.meals set version=version+1,updated_at=clock_timestamp() where id=p_meal;
  insert into meals_private.history(meal_id,claim_id,action,version) values(p_meal,cid,'hold_created',1);
  return jsonb_build_object('claim_id',cid,'outbox_id',oid,'status','pending_verification','hold_expires_at',until_time,'replayed',false,'email_status','queued','can_send',true);
end$$;

commit;
