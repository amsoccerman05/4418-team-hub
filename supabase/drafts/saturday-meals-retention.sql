-- Keep historical meal schedules, but remove completed volunteer records and capabilities.
begin;
create function meals_private.purge_old_volunteers() returns integer language plpgsql set search_path='' as $purge$
declare old_claims uuid[]; contacts uuid[]; removed integer;
begin
  select array_agg(c.id),array_agg(distinct c.contact_id)
  into old_claims,contacts
  from (select x.id,x.contact_id from meals_private.claims x join meals_private.meals m on m.id=x.meal_id
        where greatest(m.service_at,x.updated_at)<clock_timestamp()-interval '30 days'
          and not exists(select 1 from meals_private.outbox o where o.claim_id=x.id and o.envelope is not null)
          and not exists(select 1 from meals_private.tokens t where t.claim_id=x.id and t.revoked_at is null and t.expires_at>clock_timestamp())
        order by x.updated_at,x.id limit 200 for update of x skip locked) c;
  if old_claims is null then return 0; end if;
  delete from meals_private.outbox where claim_id=any(old_claims);
  delete from meals_private.tokens where claim_id=any(old_claims);
  delete from meals_private.idempotency where claim_id=any(old_claims);
  delete from meals_private.history where claim_id=any(old_claims);
  delete from meals_private.claims where id=any(old_claims);
  get diagnostics removed=row_count;
  delete from meals_private.parent_contacts p where p.id=any(contacts)
      and not exists(select 1 from meals_private.claims c where c.contact_id=p.id);
  return removed;
end $purge$;
revoke all on function meals_private.purge_old_volunteers() from public,anon,authenticated,service_role;
commit;
