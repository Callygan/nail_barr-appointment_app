-- =============================================================
-- Servicii extra per programare (many-to-many)
-- RULEAZĂ ACEST SCRIPT ÎN SUPABASE (SQL Editor) ÎNAINTE DE A
-- URCA NOUL FRONTEND, altfel apelul RPC add_appointment_extras
-- nu există și atașarea extras-urilor eșuează.
-- =============================================================

-- Tabel de legătură programare <-> serviciu extra
create table if not exists public.appointment_extras (
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  service_id     uuid not null references public.services(id),
  primary key (appointment_id, service_id)
);

create index if not exists appointment_extras_appointment_id_idx
  on public.appointment_extras(appointment_id);

alter table public.appointment_extras enable row level security;

-- Adminul (rol authenticated) are acces complet
drop policy if exists appointment_extras_admin_all on public.appointment_extras;
create policy appointment_extras_admin_all
  on public.appointment_extras
  for all
  to authenticated
  using (true)
  with check (true);

-- Anon NU are acces direct la tabel (accesul se face doar prin RPC)
revoke all on public.appointment_extras from anon;
grant select, insert, update, delete on public.appointment_extras to authenticated;

-- =============================================================
-- RPC: atașează servicii extra la o programare recentă.
-- Apelat de frontend DUPĂ book_slot (nu e atomic, dar extras
-- sunt aditive => acceptabil). Protecții:
--  - doar programări create în ultimele 10 minute
--  - doar servicii marcate service_type = 'extra'
--  - ON CONFLICT DO NOTHING (idempotent)
-- =============================================================
create or replace function public.add_appointment_extras(
  p_booking_number int,
  p_extra_service_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appointment_id uuid;
begin
  if p_extra_service_ids is null or array_length(p_extra_service_ids, 1) is null then
    return;
  end if;

  select id into v_appointment_id
  from public.appointments
  where booking_number = p_booking_number
    and created_at > now() - interval '10 minutes'
  limit 1;

  if v_appointment_id is null then
    return;
  end if;

  insert into public.appointment_extras (appointment_id, service_id)
  select v_appointment_id, s.id
  from public.services s
  where s.id = any (p_extra_service_ids)
    and s.service_type = 'extra'
  on conflict do nothing;
end;
$$;

grant execute on function public.add_appointment_extras(int, uuid[]) to anon, authenticated;
