begin;

-- Keep the sheet's raw QTY separate from sellable stock. A status change
-- must never be mistaken for acknowledgement of a pending serial write.
create or replace function public.reconcile_laptop_unit_inventory() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  incoming jsonb;
  previous jsonb;
  legacy public.products;
  merged jsonb := '[]'::jsonb;
  total integer := 0;
  quantity integer;
  raw_quantity integer;
  pending integer;
begin
  if coalesce(new.source_key, '') not like 'production:laptops:pool:%' then return new; end if;
  if jsonb_typeof(new.sheet_units) <> 'array' then raise exception 'Invalid laptop units'; end if;

  for incoming in select value from jsonb_array_elements(new.sheet_units) loop
    quantity := (incoming->>'quantity')::integer;
    raw_quantity := coalesce((incoming->>'sheetQuantity')::integer, quantity);
    pending := (incoming->>'pending_quantity')::integer;
    if quantity is null or quantity not in (0, 1) or raw_quantity not in (0, 1)
      or pending not in (0, 1) or coalesce(incoming->>'key', '') = ''
      or coalesce(incoming->>'code', '') = '' or coalesce(incoming->>'serialNumber', '') = '' then
      raise exception 'Invalid laptop unit identity or availability';
    end if;

    if pending is null then
      if tg_op = 'INSERT' then
        select * into legacy from public.products where source_key = incoming->>'key';
        if found and legacy.sheet_stock_quantity is not null
          and legacy.stock_quantity is distinct from legacy.sheet_stock_quantity
          and legacy.stock_quantity in (0, 1) and legacy.stock_quantity <> raw_quantity then
          pending := legacy.stock_quantity;
        end if;
      else
        select value into previous from jsonb_array_elements(old.sheet_units)
          where value->>'key' = incoming->>'key';
        if (previous->>'pending_quantity')::integer <> raw_quantity then
          pending := (previous->>'pending_quantity')::integer;
        end if;
      end if;
    end if;

    if pending is not null then
      incoming := incoming || jsonb_build_object('pending_quantity', pending);
    end if;
    quantity := case when coalesce((incoming->>'statusAllowsSale')::boolean, true)
      then coalesce(pending, quantity) else 0 end;
    total := total + quantity;
    merged := merged || jsonb_build_array(incoming || jsonb_build_object('quantity', quantity));
  end loop;

  if (select count(distinct value->>'key') from jsonb_array_elements(merged)) <> jsonb_array_length(merged) then
    raise exception 'Duplicate laptop serial identity';
  end if;
  new.sheet_units := merged;
  new.stock_quantity := total;
  new.stock := case when total > 0 then 'In Stock' else 'Out of Stock' end;
  return new;
end;
$$;

commit;
