-- Snapshot service prices at booking time so historical revenue is NOT
-- affected by future price changes in the `services` table.
-- Run this once in the Supabase SQL editor (do NOT upload to GitHub).

-- 1) Columns that store the price captured at creation time
alter table public.appointments
  add column if not exists service_price numeric;

alter table public.appointment_extras
  add column if not exists price numeric;

-- 2) Backfill existing rows from the current service prices (best effort).
--    Old data will use the current price as its starting snapshot.
update public.appointments a
   set service_price = s.price
  from public.services s
 where a.service_id = s.id
   and a.service_price is null;

update public.appointment_extras ae
   set price = s.price
  from public.services s
 where ae.service_id = s.id
   and ae.price is null;

-- 3) Trigger: capture the MAIN service price on insert, whatever the insert
--    path is (including the book_slot RPC), only when not already provided.
create or replace function public.set_appointment_service_price()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.service_price is null and new.service_id is not null then
    select price into new.service_price
      from public.services
     where id = new.service_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_appointment_service_price on public.appointments;
create trigger trg_set_appointment_service_price
  before insert on public.appointments
  for each row
  execute function public.set_appointment_service_price();

-- 4) Trigger: capture each EXTRA service price on insert.
create or replace function public.set_appointment_extra_price()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.price is null and new.service_id is not null then
    select price into new.price
      from public.services
     where id = new.service_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_appointment_extra_price on public.appointment_extras;
create trigger trg_set_appointment_extra_price
  before insert on public.appointment_extras
  for each row
  execute function public.set_appointment_extra_price();
