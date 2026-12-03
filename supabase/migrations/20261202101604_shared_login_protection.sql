create table if not exists public.auth_rate_windows (
  bucket_key text primary key check (bucket_key ~ '^[0-9a-f]{64}$'),
  attempts integer not null check (attempts > 0),
  expires_at timestamptz not null
);

alter table public.auth_rate_windows enable row level security;
revoke all on public.auth_rate_windows from public, anon, authenticated;
grant select, insert, update, delete on public.auth_rate_windows to service_role;
create index if not exists auth_rate_windows_expiry_idx on public.auth_rate_windows (expires_at);

create or replace function public.take_shop_rate_limit(p_keys text[], p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  checked_at timestamptz := clock_timestamp();
  next_expiry timestamptz;
  allowed boolean;
begin
  if coalesce(cardinality(p_keys), 0) not between 1 and 2
     or p_limit is null or p_limit not between 1 and 100
     or p_window_seconds is null or p_window_seconds not in (1, 60)
     or exists (select 1 from unnest(p_keys) as k(key)
                where k.key is null or k.key !~ '^[0-9a-f]{64}$') then
    raise exception 'Invalid rate limit arguments';
  end if;
  next_expiry := checked_at + make_interval(secs => p_window_seconds);
  with updated as (
    insert into public.auth_rate_windows as w (bucket_key, attempts, expires_at)
    select distinct k.key, 1, next_expiry from unnest(p_keys) as k(key) order by k.key
    on conflict (bucket_key) do update set
      attempts = case when w.expires_at <= checked_at then 1 else least(w.attempts + 1, p_limit + 1) end,
      expires_at = case when w.expires_at <= checked_at then next_expiry else w.expires_at end
    returning attempts
  )
  select bool_and(attempts <= p_limit) into allowed from updated;
  return coalesce(allowed, false);
end;
$$;

revoke execute on function public.take_shop_rate_limit(text[], integer, integer) from public, anon, authenticated;
grant execute on function public.take_shop_rate_limit(text[], integer, integer) to service_role;
notify pgrst, 'reload schema';
