-- Split B2B accounts and sheet prices from the existing wholesale program.
-- Apply after the current wholesale and pooled laptop migrations.

begin;

alter table public.profiles
  add column if not exists b2b_status text not null default 'not_applied';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_b2b_status_check') then
    alter table public.profiles
      add constraint profiles_b2b_status_check
      check (b2b_status in ('not_applied', 'approved', 'suspended'));
  end if;
end $$;

-- Before this migration, the sync wrote the Wholesale & SI column into the
-- list named Sheet B2B. Rename that list so existing wholesale assignments
-- and their prices remain intact, then create a clean B2B list for the actual
-- B2B Price Update column.
do $$
declare
  old_list uuid;
  wholesale_list uuid;
begin
  select id into old_list from public.price_lists
    where name = 'Sheet B2B (MMK)'
      and description is distinct from 'Workbook-managed B2B account prices from the B2B Price Update column.';
  select id into wholesale_list from public.price_lists where name = 'Sheet Wholesale (MMK)';

  if old_list is not null and wholesale_list is null then
    update public.price_lists set name = 'Sheet Wholesale (MMK)' where id = old_list;
    wholesale_list := old_list;
    old_list := null;
  elsif old_list is not null and wholesale_list is not null then
    update public.profiles
      set price_list_id = wholesale_list
      where price_list_id = old_list and role = 'wholesale';

    insert into public.product_price_tiers
      (price_list_id, product_id, min_quantity, unit_price, is_active, effective_from, effective_to)
    select wholesale_list, product_id, min_quantity, unit_price, is_active, effective_from, effective_to
      from public.product_price_tiers where price_list_id = old_list
    on conflict (price_list_id, product_id, min_quantity) do update
      set unit_price = excluded.unit_price,
          is_active = excluded.is_active,
          effective_from = excluded.effective_from,
          effective_to = excluded.effective_to;

    -- The old list may have contained copied wholesale prices; never expose
    -- those as B2B prices while the first workbook sync is pending.
    update public.product_price_tiers set is_active = false where price_list_id = old_list;
  end if;

  if not exists (select 1 from public.price_lists where name = 'Sheet Wholesale (MMK)') then
    insert into public.price_lists (name, description, is_active)
      values ('Sheet Wholesale (MMK)', 'Workbook-managed wholesale prices from the Wholesale & SI column.', true);
  else
    update public.price_lists
      set description = 'Workbook-managed wholesale prices from the Wholesale & SI column.'
      where name = 'Sheet Wholesale (MMK)';
  end if;

  if not exists (select 1 from public.price_lists where name = 'Sheet B2B (MMK)') then
    insert into public.price_lists (name, description, is_active)
      values ('Sheet B2B (MMK)', 'Workbook-managed B2B account prices from the B2B Price Update column.', true);
  else
    update public.price_lists
      set description = 'Workbook-managed B2B account prices from the B2B Price Update column.'
      where name = 'Sheet B2B (MMK)';
  end if;

  if exists (select 1 from public.price_lists where name = 'B2B Wholesale (% off retail)')
     and not exists (select 1 from public.price_lists where name = 'Wholesale (% off retail)') then
    update public.price_lists set name = 'Wholesale (% off retail)' where name = 'B2B Wholesale (% off retail)';
  end if;
end $$;

-- B2B customers can read only their assigned Sheet B2B list. Wholesale
-- accounts retain their existing access rules and separate list assignments.
drop policy if exists "Assigned wholesale users read own price list" on public.price_lists;
create policy "Assigned wholesale users read own price list"
on public.price_lists for select to authenticated
using (exists (
  select 1 from public.profiles
  where profiles.id = auth.uid()
    and profiles.price_list_id = price_lists.id
    and (
      (profiles.role = 'wholesale' and profiles.wholesale_status = 'approved')
      or (profiles.role = 'normal' and profiles.b2b_status = 'approved' and price_lists.name = 'Sheet B2B (MMK)')
    )
));

drop policy if exists "Assigned wholesale users read own tiers" on public.product_price_tiers;
create policy "Assigned wholesale users read own tiers"
on public.product_price_tiers for select to authenticated
using (exists (
  select 1 from public.profiles
  join public.price_lists on price_lists.id = profiles.price_list_id
  where profiles.id = auth.uid()
    and profiles.price_list_id = product_price_tiers.price_list_id
    and (
      (profiles.role = 'wholesale' and profiles.wholesale_status = 'approved')
      or (profiles.role = 'normal' and profiles.b2b_status = 'approved' and price_lists.name = 'Sheet B2B (MMK)')
    )
));

-- Keep the original price source on its own wholesale list. Pooled laptops
-- still qualify for their one-unit wholesale price; other wholesale products
-- retain the three-unit floor.
create or replace function public.sync_sheet_wholesale(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare list_id uuid; row_data jsonb; product_record public.products; price_value integer; minimum integer; synced integer:=0;
begin
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>10000 then raise exception 'Invalid wholesale rows'; end if;
  perform pg_advisory_xact_lock(713461);
  select id into list_id from public.price_lists where name='Sheet Wholesale (MMK)';
  if list_id is null then raise exception 'Missing Sheet Wholesale (MMK) list'; end if;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    select * into product_record from public.products where source_key=row_data->>'source_key' for update;
    if not found then raise exception 'Product must be synced before wholesale pricing'; end if;
    price_value:=(row_data->>'unit_price')::integer; minimum:=(row_data->>'min_quantity')::integer;
    if price_value is not null and (minimum is null or minimum < case when product_record.source_sheet='Laptops' and product_record.source_key like 'production:laptops:pool:%' then 1 else 3 end or minimum>10000 or price_value<=0 or product_record.price<=0 or price_value>product_record.price) then raise exception 'Invalid wholesale price or minimum quantity'; end if;
    update public.product_price_tiers set is_active=false where price_list_id=list_id and product_id=product_record.id;
    if price_value is not null then
      insert into public.product_price_tiers(price_list_id,product_id,min_quantity,unit_price,is_active)
        values(list_id,product_record.id,minimum,price_value,true)
      on conflict(price_list_id,product_id,min_quantity) do update set unit_price=excluded.unit_price,is_active=true,effective_from=null,effective_to=null;
      synced:=synced+1;
    end if;
  end loop;
  return jsonb_build_object('synced',synced,'price_list_id',list_id);
end $$;
revoke all on function public.sync_sheet_wholesale(jsonb) from public,anon,authenticated;
grant execute on function public.sync_sheet_wholesale(jsonb) to service_role;

-- The B2B Price Update is a per-unit price. Blank cells turn off that product
-- tier so the storefront quote naturally falls back to retail pricing.
create or replace function public.sync_sheet_b2b(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare list_id uuid; row_data jsonb; product_record public.products; price_value integer; minimum integer; synced integer:=0;
begin
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>10000 then raise exception 'Invalid B2B rows'; end if;
  perform pg_advisory_xact_lock(713461);
  select id into list_id from public.price_lists where name='Sheet B2B (MMK)';
  if list_id is null then raise exception 'Missing Sheet B2B (MMK) list'; end if;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    select * into product_record from public.products where source_key=row_data->>'source_key' for update;
    if not found then raise exception 'Product must be synced before B2B pricing'; end if;
    price_value:=(row_data->>'unit_price')::integer; minimum:=(row_data->>'min_quantity')::integer;
    if price_value is not null and (minimum<>1 or price_value<=0) then raise exception 'Invalid B2B price'; end if;
    update public.product_price_tiers set is_active=false where price_list_id=list_id and product_id=product_record.id;
    if price_value is not null then
      insert into but ipublic.product_price_tiers(price_list_id,product_id,min_quantity,unit_price,is_active)
        values(list_id,product_record.id,1,price_value,true)
      on conflict(price_list_id,product_id,min_quantity) do update set unit_price=excluded.unit_price,is_active=true,effective_from=null,effective_to=null;
      synced:=synced+1;
    end if;
  end loop;
  return jsonb_build_object('synced',synced,'price_list_id',list_id);
end $$;
revoke all on function public.sync_sheet_b2b(jsonb) from public,anon,authenticated;
grant execute on function public.sync_sheet_b2b(jsonb) to service_role;

-- Account flags and profile price-list assignments are admin/service-only.
revoke update on public.profiles from anon, authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant all on public.profiles to service_role;
notify pgrst, 'reload schema';

commit;
