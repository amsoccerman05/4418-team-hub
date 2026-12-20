-- Additive follow-up to saturday-meals.sql. Off by default. No production budget is set here.
-- Only a database operator can record and attest a short, verified account allocation.
begin;
alter table meals_private.mail_budget
  add column quota_mode text not null default 'provider'
    check (quota_mode in ('provider','private-allocation')),
  add column manual_snapshot jsonb,
  add column manual_hard_cap_verified boolean not null default false;

create or replace function meals_private.mail_capacity(p_usage jsonb,p_new integer) returns boolean language plpgsql set search_path='' as $$
declare b meals_private.mail_budget; notification_count bigint:=0; monthly_reserved bigint; carried bigint; v text; fetched timestamptz; mode_manual boolean:=false;
begin
  select * into b from meals_private.mail_budget where singleton;
  if not b.mail_enabled or b.quota_approved_until is null or b.quota_approved_until<=clock_timestamp() or b.daily_limit=0 then return false; end if;
  if p_new is null or p_new not between 0 and 1 then return false; end if;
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

commit;
