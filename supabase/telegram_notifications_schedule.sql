-- Enable pg_cron and pg_net first. Store telegram_project_url and
-- telegram_worker_secret in Supabase Vault before running this file.
begin;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'telegram_project_url' and decrypted_secret <> '')
     or not exists (select 1 from vault.decrypted_secrets where name = 'telegram_worker_secret' and decrypted_secret <> '') then
    raise exception 'Missing Telegram worker configuration in Vault';
  end if;
end;
$$;

select cron.schedule(
  'telegram-notifications',
  '* * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_project_url') || '/functions/v1/telegram-notifications',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    )
    where exists (
      select 1 from public.telegram_notification_queue
      where completed_at is null and next_attempt_at <= now()
        and (locked_until is null or locked_until < now())
    );
  $job$
);

commit;
