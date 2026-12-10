-- Sync each serialized inventory tab atomically, following the physical units when a model number changes.
create or replace function public.sync_sheet_product_pools(p_sheet text, p_products jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  incoming record;
  existing public.products%rowtype;
  donor public.products%rowtype;
  saved_id integer;
  units jsonb;
  media jsonb;
  cover text;
  pool_prefix text;
begin
  pool_prefix := case p_sheet
    when 'Laptops' then 'production:laptops:pool:'
    when 'Accessories' then 'production:accessories:pool:'
    when 'PC Parts' then 'production:pc-parts:pool:'
  end;
  if pool_prefix is null then raise exception 'Unexpected inventory sheet'; end if;
  if jsonb_typeof(p_products) is distinct from 'array' then
    raise exception 'Expected an array of serialized products';
  end if;
  if jsonb_array_length(p_products) = 0 then return '[]'::jsonb; end if;

  perform pg_advisory_xact_lock(hashtext('aphrodite:model-sync:' || p_sheet));
  create temporary table pool_incoming (
    source_key text primary key,
    data jsonb not null,
    product_id integer
  ) on commit drop;
  if exists (
    select 1 from jsonb_array_elements(p_products) p
    where p->>'source_sheet' is distinct from p_sheet
      or coalesce(p->>'source_key', '') not like
        (case when p_sheet = 'Laptops' then pool_prefix || 'model:' else pool_prefix end) || '%'
  ) then raise exception 'Product belongs to another inventory sheet'; end if;

  insert into pg_temp.pool_incoming(source_key, data)
  select p->>'source_key', p from jsonb_array_elements(p_products) p;

  create temporary table pool_incoming_units (
    unit_key text primary key, source_key text not null, unit jsonb not null
  ) on commit drop;
  insert into pg_temp.pool_incoming_units
  select u->>'key', p.source_key, u
  from pg_temp.pool_incoming p cross join lateral jsonb_array_elements(p.data->'sheet_units') u;
  create index on pool_incoming_units(source_key);
  analyze pg_temp.pool_incoming_units;

  -- Checkout and cancellations also lock their product rows. Read inventory
  -- after taking these locks so an unacknowledged sale can never disappear.
  perform p.id from public.products p
  where p.source_sheet = p_sheet and p.source_key like pool_prefix || '%'
    and not (p.full_specs ? 'replacementProductId')
  order by p.id for update;

  create temporary table pool_previous_units on commit drop as
  select p.id as product_id, u as unit, u->>'key' as unit_key
  from public.products p cross join lateral jsonb_array_elements(p.sheet_units) u
  join pg_temp.pool_incoming_units i on i.unit_key = u->>'key'
  where p.source_sheet = p_sheet and p.source_key like pool_prefix || '%'
    and not (p.full_specs ? 'replacementProductId');
  create index on pool_previous_units(unit_key);
  analyze pg_temp.pool_previous_units;

  create temporary table pool_matches on commit drop as
  select p.product_id, i.source_key, count(*) as matching_units,
    count(*) filter (where i.unit->>'quantity' = '1') as available_units
  from pg_temp.pool_previous_units p join pg_temp.pool_incoming_units i using (unit_key)
  group by p.product_id, i.source_key;
  create index on pool_matches(source_key);
  analyze pg_temp.pool_matches;

  -- Keep a current model ID whenever possible. On first import, reuse one
  -- predecessor's ID, favoring the listing that held the most live units.
  update pg_temp.pool_incoming i
  set product_id = p.id
  from public.products p
  where p.source_key = i.source_key and p.source_sheet = p_sheet;

  create temporary table pool_destinations on commit drop as
  select distinct on (m.product_id) m.*
  from pg_temp.pool_matches m
  join public.products p on p.id = m.product_id
  where not exists (select 1 from pg_temp.pool_incoming i where i.product_id = m.product_id)
  order by m.product_id, m.available_units desc, m.matching_units desc, m.source_key;

  update pg_temp.pool_incoming i
  set product_id = candidates.product_id
  from (
    select distinct on (m.source_key) m.source_key, m.product_id
    from pg_temp.pool_destinations m join public.products p on p.id = m.product_id
    order by m.source_key, (p.full_specs ? 'deleted'), (p.full_specs ? 'archived'),
      (p.stock_quantity > 0) desc, m.available_units desc,
      (p.image <> '/products/production-placeholder.svg') desc,
      m.matching_units desc, m.product_id
  ) candidates
  where i.source_key = candidates.source_key and i.product_id is null;

  for incoming in select i.* from pg_temp.pool_incoming i order by i.source_key loop
    select p.* into existing from public.products p where p.id = incoming.product_id;
    if existing.full_specs ? 'deleted' then
      update public.products p set source_key = incoming.source_key
      where p.id = existing.id and p.source_key is distinct from incoming.source_key;
      continue;
    end if;

    select coalesce(jsonb_agg(
      case when previous.unit->>'pending_quantity' in ('0', '1')
        and previous.unit->>'pending_quantity' is distinct from i.unit->>'quantity'
      then i.unit || jsonb_build_object('quantity', (previous.unit->>'pending_quantity')::integer,
        'pending_quantity', (previous.unit->>'pending_quantity')::integer)
      else i.unit end order by i.unit_key
    ), '[]'::jsonb) into units
    from pg_temp.pool_incoming_units i
    left join lateral (
      select p.unit from pg_temp.pool_previous_units p where p.unit_key = i.unit_key
      order by (p.unit ? 'pending_quantity') desc, (p.product_id = incoming.product_id) desc nulls last, p.product_id
      limit 1
    ) previous on true
    where i.source_key = incoming.source_key;

    -- Preserve managed media from the existing listing, or copy from a
    -- predecessor for the same model if this listing has no photos yet.
    donor := existing;
    if donor.image is null or donor.image = '/products/production-placeholder.svg' then
      select p.* into donor from pg_temp.pool_matches m join public.products p on p.id = m.product_id
      where m.source_key = incoming.source_key and not (p.full_specs ? 'deleted')
        and p.image <> '/products/production-placeholder.svg'
      order by (p.full_specs->>'galleryManagedBy' = 'admin') desc nulls last, m.matching_units desc, p.id
      limit 1;
    end if;
    media := incoming.data->'full_specs';
    if donor.full_specs->>'galleryManagedBy' = 'admin'
      or (donor.image is not null and coalesce(jsonb_array_length(media->'gallery'), 0) = 0)
    then
      media := media || jsonb_build_object(
        'gallery', coalesce(donor.full_specs->'gallery', '[]'::jsonb),
        'galleryManagedBy', coalesce(donor.full_specs->>'galleryManagedBy', 'sheet'),
        'photoSource', coalesce(donor.full_specs->>'photoSource', '')
      );
      cover := donor.image;
    else
      cover := coalesce(media->'gallery'->0->>'url', donor.image, '/products/production-placeholder.svg');
    end if;

    if incoming.product_id is null then
      insert into public.products as p
        (name, type, category, brand, price, stock, stock_quantity, sheet_stock_quantity, source_key, source_sheet, specs, full_specs, image, sheet_units)
      values
        (incoming.data->>'name', incoming.data->>'type', incoming.data->>'category', incoming.data->>'brand', (incoming.data->>'price')::integer,
         incoming.data->>'stock', (incoming.data->>'stock_quantity')::integer, (incoming.data->>'stock_quantity')::integer,
         incoming.source_key, p_sheet, incoming.data->'specs', media, cover, units)
      returning p.id into saved_id;
      update pg_temp.pool_incoming i set product_id = saved_id where i.source_key = incoming.source_key;
    else
      update public.products p set
        source_key = incoming.source_key,
        name = incoming.data->>'name', category = incoming.data->>'category', brand = incoming.data->>'brand', price = (incoming.data->>'price')::integer,
        specs = incoming.data->'specs', full_specs = media, image = cover, sheet_units = units,
        sheet_stock_quantity = (incoming.data->>'stock_quantity')::integer
      where p.id = incoming.product_id
        and (p.source_key, p.name, p.category, p.brand, p.price, p.specs, p.full_specs, p.image, p.sheet_units, p.sheet_stock_quantity)
          is distinct from (incoming.source_key, incoming.data->>'name', incoming.data->>'category', incoming.data->>'brand',
            (incoming.data->>'price')::integer, incoming.data->'specs', media, cover, units,
            (incoming.data->>'stock_quantity')::integer);
    end if;
  end loop;

  -- Retain alternate URLs and order references, but only the current pool
  -- may allocate a unit. Move cart lines and saved products.
  for incoming in
    select d.product_id as old_id, i.product_id as current_id
    from pg_temp.pool_destinations d join pg_temp.pool_incoming i using (source_key)
    where not exists (select 1 from pg_temp.pool_incoming chosen where chosen.product_id = d.product_id)
  loop
    insert into public.cart_items (user_id, product_id, quantity)
    select c.user_id, incoming.current_id, c.quantity from public.cart_items c
    where c.product_id = incoming.old_id and c.build_group_id is null
    on conflict (user_id, product_id) where build_group_id is null
    do update set quantity = public.cart_items.quantity + excluded.quantity;
    insert into public.cart_items (user_id, product_id, quantity, build_group_id, build_name)
    select c.user_id, incoming.current_id, c.quantity, c.build_group_id, c.build_name
    from public.cart_items c where c.product_id = incoming.old_id and c.build_group_id is not null
    on conflict (user_id, build_group_id, product_id) where build_group_id is not null
    do update set quantity = public.cart_items.quantity + excluded.quantity;
    delete from public.cart_items c where c.product_id = incoming.old_id;

    insert into public.wishlist_items (user_id, product_id)
    select w.user_id, incoming.current_id from public.wishlist_items w where w.product_id = incoming.old_id
    on conflict do nothing;
    delete from public.wishlist_items w where w.product_id = incoming.old_id;

    update public.products p set
      sheet_units = '[]'::jsonb,
      sheet_stock_quantity = 0,
      full_specs = p.full_specs || jsonb_build_object('archived', true, 'replacementProductId', incoming.current_id)
    where p.id = incoming.old_id;
    update public.products p set full_specs =
      p.full_specs || jsonb_build_object('replacementProductId', incoming.current_id)
    where p.source_sheet = p_sheet and p.full_specs->>'replacementProductId' = incoming.old_id::text;
  end loop;

  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'sheet_units', (
      select coalesce(jsonb_agg(u), '[]'::jsonb)
      from jsonb_array_elements(p.sheet_units) u where u ? 'pending_quantity'
    )) order by p.id), '[]'::jsonb)
    from pg_temp.pool_incoming i join public.products p on p.id = i.product_id
    where not (p.full_specs ? 'deleted')
  );
end;
$$;
revoke all on function public.sync_sheet_product_pools(text, jsonb) from public, anon, authenticated;
grant execute on function public.sync_sheet_product_pools(text, jsonb) to service_role;

-- Keep the old entry point available during a rolling storefront deployment.
create or replace function public.sync_laptop_model_pools(p_products jsonb)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select public.sync_sheet_product_pools('Laptops', p_products) $$;

-- Orders keep their original product links and serial snapshots. A model
-- renamed or split after checkout is restored by the allocated unit key.
create or replace function public.restore_order_laptop_units() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  line record;
  product_row public.products%rowtype;
  restored jsonb;
begin
  if not ((new.status = 'cancelled' and old.status is distinct from 'cancelled') or
    (new.return_restock_approved is true and old.return_restock_approved is distinct from true)) then return new; end if;

  for line in
    select oi.product_id, oi.allocated_units, p.source_sheet, p.full_specs
    from public.order_items oi join public.products p on p.id = oi.product_id
    where oi.order_id = new.id and jsonb_array_length(oi.allocated_units) > 0
  loop
    for product_row in
      select p.* from public.products p
      where (
        line.source_sheet in ('Laptops', 'Accessories', 'PC Parts')
        and p.source_sheet = line.source_sheet
        and not (p.full_specs ? 'archived') and not (p.full_specs ? 'deleted')
        and exists (select 1 from jsonb_array_elements(line.allocated_units) a
          where p.sheet_units @> jsonb_build_array(jsonb_build_object('key', a->>'key')))
      ) or (
        coalesce(line.source_sheet, '') not in ('Laptops', 'Accessories', 'PC Parts')
        and p.id = coalesce((line.full_specs->>'replacementProductId')::integer, line.product_id)
      )
      order by p.id for update
    loop
      select jsonb_agg(case when exists (
        select 1 from jsonb_array_elements(line.allocated_units) a where a->>'key' = u->>'key'
      ) then u || jsonb_build_object('quantity', 1, 'pending_quantity', 1) else u end)
      into restored from jsonb_array_elements(product_row.sheet_units) u;
      if restored is not null then
        update public.products p set sheet_units = restored where p.id = product_row.id;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;
notify pgrst, 'reload schema';
