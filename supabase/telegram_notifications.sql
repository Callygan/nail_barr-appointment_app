-- Apply once in the Supabase SQL Editor before enabling the scheduled worker.
-- The queue stores no client details; appointments are read when processing.
begin;

create table if not exists public.telegram_notification_queue (
  appointment_id uuid primary key references public.appointments(id) on delete cascade,
  delivered_to text[] not null default '{}',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  claim_token uuid,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists telegram_notification_queue_pending_idx
  on public.telegram_notification_queue (next_attempt_at)
  where completed_at is null;

alter table public.telegram_notification_queue enable row level security;
revoke all on public.telegram_notification_queue from public, anon, authenticated;

create or replace function public.enqueue_telegram_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.telegram_notification_queue (appointment_id) values (new.id);
  return new;
end;
$$;
revoke all on function public.enqueue_telegram_notification() from public, anon, authenticated;

drop trigger if exists enqueue_telegram_notification on public.appointments;
create trigger enqueue_telegram_notification
after insert on public.appointments
for each row execute function public.enqueue_telegram_notification();

create or replace function public.claim_telegram_notifications()
returns table (
  appointment_id uuid, claim_token uuid, delivered_to text[],
  booking_number integer, client_name text, appointment_date date,
  appointment_time time, service_name text
)
language sql security definer set search_path = ''
as $$
  with candidates as (
    select q.appointment_id
    from public.telegram_notification_queue q
    where q.completed_at is null and q.next_attempt_at <= now()
      and (q.locked_until is null or q.locked_until < now())
    order by q.created_at
    limit 10
    for update skip locked
  ), claimed as (
    update public.telegram_notification_queue q
    set claim_token = gen_random_uuid(), locked_until = now() + interval '5 minutes',
        attempts = q.attempts + 1
    from candidates c
    where q.appointment_id = c.appointment_id
    returning q.appointment_id, q.claim_token, q.delivered_to
  )
  select c.appointment_id, c.claim_token, c.delivered_to, a.booking_number, a.client_name,
         coalesce(s.date, a.appointment_date), coalesce(s.start_time, a.appointment_time),
         svc.name
  from claimed c
  join public.appointments a on a.id = c.appointment_id
  left join public.available_slots s on s.id = a.slot_id
  left join public.services svc on svc.id = a.service_id;
$$;
revoke all on function public.claim_telegram_notifications() from public, anon, authenticated;
grant execute on function public.claim_telegram_notifications() to service_role;

create or replace function public.mark_telegram_notification_sent(
  p_appointment_id uuid, p_claim_token uuid, p_chat_id text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update public.telegram_notification_queue q
  set delivered_to = array_append(q.delivered_to, p_chat_id)
  where q.appointment_id = p_appointment_id and q.claim_token = p_claim_token
    and not (p_chat_id = any(q.delivered_to));
  return found;
end;
$$;
revoke all on function public.mark_telegram_notification_sent(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.mark_telegram_notification_sent(uuid, uuid, text) to service_role;

create or replace function public.finish_telegram_notification(
  p_appointment_id uuid, p_claim_token uuid, p_success boolean, p_error text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update public.telegram_notification_queue q
  set completed_at = case when p_success then now() else null end,
      next_attempt_at = case when p_success then q.next_attempt_at
        else now() + least(power(2, least(q.attempts - 1, 6))::integer, 60) * interval '1 minute' end,
      last_error = case when p_success then null else left(p_error, 250) end,
      locked_until = null, claim_token = null
  where q.appointment_id = p_appointment_id and q.claim_token = p_claim_token;
  return found;
end;
$$;
revoke all on function public.finish_telegram_notification(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.finish_telegram_notification(uuid, uuid, boolean, text) to service_role;

commit;
