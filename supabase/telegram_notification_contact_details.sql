-- Apply before deploying the updated Telegram worker.
begin;

create or replace function public.get_telegram_notification_contact(
  p_appointment_id uuid, p_claim_token uuid
)
returns table (client_phone text, client_instagram text)
language sql security definer set search_path = ''
as $$
  select a.client_phone, a.client_instagram
  from public.telegram_notification_queue q
  join public.appointments a on a.id = q.appointment_id
  where q.appointment_id = p_appointment_id
    and q.claim_token = p_claim_token
    and q.completed_at is null
    and q.locked_until > now();
$$;

revoke all on function public.get_telegram_notification_contact(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_telegram_notification_contact(uuid, uuid) to service_role;

commit;
