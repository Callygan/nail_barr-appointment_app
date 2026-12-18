-- Apply after the Telegram queue and contact lookup, before deploying the worker.
begin;

create or replace function public.enqueue_telegram_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.telegram_notification_queue (appointment_id, next_attempt_at)
  values (new.id, clock_timestamp() + interval '30 seconds');
  return new;
end;
$$;
revoke all on function public.enqueue_telegram_notification() from public, anon, authenticated;

create or replace function public.get_telegram_notification_extras(
  p_appointment_id uuid, p_claim_token uuid
)
returns table (extra_names text[])
language sql security definer set search_path = ''
as $$
  select (
    select coalesce(array_agg(s.name::text order by s.name, s.id), array[]::text[])
    from public.appointment_extras ae
    join public.services s on s.id = ae.service_id
    where ae.appointment_id = q.appointment_id
  )
  from public.telegram_notification_queue q
  where q.appointment_id = p_appointment_id
    and q.claim_token = p_claim_token
    and q.completed_at is null
    and q.locked_until > now();
$$;
revoke all on function public.get_telegram_notification_extras(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_telegram_notification_extras(uuid, uuid) to service_role;

commit;
