create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'purge-expired-customer-location-shares',
  '*/15 * * * *',
  $$delete from public.customer_location_shares where expires_at <= now()$$
);

select cron.schedule(
  'purge-expired-auth-rate-windows',
  '*/10 * * * *',
  $$delete from public.auth_rate_windows where expires_at <= now()$$
);
