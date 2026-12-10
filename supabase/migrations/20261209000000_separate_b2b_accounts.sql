begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('normal', 'wholesale', 'b2b', 'staff', 'admin'));
alter table public.profiles add column if not exists b2b_status text not null default 'not_applied'
  check (b2b_status in ('not_applied', 'approved', 'suspended'));
revoke update (b2b_status) on public.profiles from public, anon, authenticated;

-- Preserve accounts previously granted the separate B2B status. Staff and
-- wholesale roles keep their existing permissions.
update public.profiles
set role = 'b2b'
where role = 'normal' and b2b_status in ('approved', 'suspended');

-- Kept outside products so public catalogue reads never expose B2B prices.
create table if not exists public.product_b2b_prices (
  product_id integer primary key references public.products(id) on delete cascade,
  unit_price integer not null check (unit_price > 0)
);
alter table public.product_b2b_prices enable row level security;
revoke all on table public.product_b2b_prices from public, anon, authenticated;
grant select, insert, update, delete on table public.product_b2b_prices to service_role;

create or replace function public.sync_sheet_b2b_unit_prices(p_rows jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.product_b2b_prices as prices
  using public.products as products, jsonb_to_recordset(p_rows) as rows(source_key text, unit_price integer)
  where products.source_key = rows.source_key and prices.product_id = products.id and rows.unit_price is null;

  insert into public.product_b2b_prices (product_id, unit_price)
  select products.id, rows.unit_price
  from jsonb_to_recordset(p_rows) as rows(source_key text, unit_price integer)
  join public.products as products on products.source_key = rows.source_key
  where rows.unit_price is not null
  on conflict (product_id) do update set unit_price = excluded.unit_price
  where product_b2b_prices.unit_price is distinct from excluded.unit_price;
end;
$$;
revoke all on function public.sync_sheet_b2b_unit_prices(jsonb) from public, anon, authenticated;
grant execute on function public.sync_sheet_b2b_unit_prices(jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
