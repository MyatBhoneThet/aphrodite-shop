-- Extend physical unit inventory to the PC Parts source tab.
begin;
alter table public.products drop column available_quantity;
alter table public.products add column available_quantity integer generated always as
 (case when source_key like 'production:laptops:pool:%' or source_key like 'production:accessories:pool:%' or source_key like 'production:pc-parts:pool:%' then stock_quantity else null end) stored;
grant select(available_quantity) on public.products to anon,authenticated;
create or replace function public.reconcile_laptop_unit_inventory() returns trigger
language plpgsql security definer set search_path='' as $$
declare incoming jsonb; previous jsonb; legacy public.products; merged jsonb := '[]'::jsonb; total integer:=0; q integer;
begin
  if not (coalesce(new.source_key,'') like 'production:laptops:pool:%' or coalesce(new.source_key,'') like 'production:accessories:pool:%' or coalesce(new.source_key,'') like 'production:pc-parts:pool:%') then return new; end if;
  if jsonb_typeof(new.sheet_units)<>'array' then raise exception 'Invalid laptop units'; end if;
  for incoming in select value from jsonb_array_elements(new.sheet_units) loop
    q:=(incoming->>'quantity')::integer;
    if q is null or q not in (0,1) or coalesce(incoming->>'key','')='' or coalesce(incoming->>'code','')='' or (new.source_sheet='Laptops' and coalesce(incoming->>'serialNumber','')='') then
      raise exception 'Invalid laptop unit identity or availability';
    end if;
    if tg_op='INSERT' then
      -- Carry outstanding deductions/restorations from the old serial listing
      -- into the new pool, including a sale committed during deployment.
      select * into legacy from public.products where source_key=incoming->>'key';
      if found and legacy.sheet_stock_quantity is not null and legacy.stock_quantity is distinct from legacy.sheet_stock_quantity then
        if legacy.stock_quantity in (0,1) and legacy.stock_quantity<>q then
          incoming:=incoming || jsonb_build_object('quantity',legacy.stock_quantity,'pending_quantity',legacy.stock_quantity);
        end if;
      end if;
    end if;
    if tg_op='UPDATE' and not (incoming ? 'pending_quantity') then
      select value into previous from jsonb_array_elements(old.sheet_units) where value->>'key'=incoming->>'key';
      if previous ? 'pending_quantity' and (previous->>'pending_quantity')::integer <> q then
        incoming:=incoming || jsonb_build_object('quantity',(previous->>'pending_quantity')::integer,'pending_quantity',(previous->>'pending_quantity')::integer);
      end if;
    end if;
    total:=total+(incoming->>'quantity')::integer;
    merged:=merged || jsonb_build_array(incoming);
  end loop;
  if (select count(distinct value->>'key') from jsonb_array_elements(merged))<>jsonb_array_length(merged) then raise exception 'Duplicate laptop serial identity'; end if;
  new.sheet_units:=merged;
  new.stock_quantity:=total;
  new.stock:=case when total>0 then 'In Stock' else 'Out of Stock' end;
  return new;
end $$;

create or replace function public.allocate_order_laptop_units() returns trigger
language plpgsql security definer set search_path='' as $$
declare p public.products; chosen jsonb; updated jsonb;
begin
  select * into p from public.products where id=new.product_id for update;
  if not (coalesce(p.source_key,'') like 'production:laptops:pool:%' or coalesce(p.source_key,'') like 'production:accessories:pool:%' or coalesce(p.source_key,'') like 'production:pc-parts:pool:%') then return new; end if;
  select coalesce(jsonb_agg(unit - 'pending_quantity'),'[]'::jsonb) into chosen from (
    select value as unit from jsonb_array_elements(p.sheet_units)
    where (value->>'quantity')::integer=1 order by random() limit new.quantity
  ) pick;
  if jsonb_array_length(chosen)<>new.quantity then raise exception 'INSUFFICIENT_STOCK:%:%',new.product_id,jsonb_array_length(chosen); end if;
  select jsonb_agg(case when exists(select 1 from jsonb_array_elements(chosen) c where c->>'key'=u->>'key')
    then u || jsonb_build_object('quantity',0,'pending_quantity',0) else u end)
    into updated from jsonb_array_elements(p.sheet_units) u;
  update public.products set sheet_units=updated where id=p.id;
  new.allocated_units:=chosen;
  return new;
end $$;
notify pgrst,'reload schema';

create or replace function public.sync_sheet_b2b(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare list_id uuid; row_data jsonb; product_record public.products; price_value integer; minimum integer; synced integer:=0;
begin
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>10000 then raise exception 'Invalid wholesale rows'; end if;
  perform pg_advisory_xact_lock(713461);
  select id into list_id from public.price_lists where name='Sheet B2B (MMK)';
  if list_id is null then raise exception 'Missing Sheet B2B (MMK) list'; end if;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    select * into product_record from public.products where source_key=row_data->>'source_key' for update;
    if not found then raise exception 'Product must be synced before wholesale pricing'; end if;
    price_value:=(row_data->>'unit_price')::integer; minimum:=(row_data->>'min_quantity')::integer;
    if price_value is not null and (minimum is null or minimum < case when (product_record.source_key like 'production:laptops:unit:%' or product_record.source_key like 'production:laptops:pool:%' or product_record.source_key like 'production:accessories:pool:%' or product_record.source_key like 'production:pc-parts:pool:%') then 1 else 3 end or minimum>10000 or price_value<=0 or product_record.price<=0 or price_value>product_record.price) then raise exception 'Invalid wholesale price or minimum quantity'; end if;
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


revoke all on function public.sync_sheet_b2b(jsonb) from public,anon,authenticated;
grant execute on function public.sync_sheet_b2b(jsonb) to service_role;


commit;
