begin;

-- One durable gallery per workbook model. NULL means the Photo tab has never
-- supplied a gallery for that model. An empty array records an explicit clear.
create table public.sheet_model_photos (
  model_key text primary key,
  gallery jsonb check (gallery is null or (jsonb_typeof(gallery) = 'array' and jsonb_array_length(gallery) <= 4))
);
alter table public.sheet_model_photos enable row level security;
revoke all on public.sheet_model_photos from public, anon, authenticated;
grant select (model_key, gallery) on public.sheet_model_photos to anon, authenticated;
grant select, insert, update on public.sheet_model_photos to service_role;
create policy "Public sheet gallery reads" on public.sheet_model_photos
  for select to anon, authenticated using (true);

alter table public.products add column sheet_photo_model text references public.sheet_model_photos(model_key);
grant select (sheet_photo_model) on public.products to anon, authenticated;

-- Inventory rows can arrive before their galleries. A product keeps the same
-- relationship even when the Photo row is cleared or the Drive file is unreadable.
create function public.ensure_sheet_photo_model() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.sheet_photo_model is not null then
    insert into public.sheet_model_photos (model_key)
    values (new.sheet_photo_model) on conflict do nothing;
  end if;
  -- The inventory upsert may have read a listing before another instance
  -- saved its admin photos. Preserve the admin values from the locked row.
  if tg_op = 'UPDATE' and old.full_specs->>'galleryManagedBy' = 'admin' then
    new.image := old.image;
    new.full_specs := new.full_specs || jsonb_build_object(
      'gallery', coalesce(old.full_specs->'gallery', '[]'::jsonb),
      'galleryManagedBy', 'admin',
      'photoSource', coalesce(old.full_specs->>'photoSource', '')
    );
  end if;
  return new;
end;
$$;
revoke all on function public.ensure_sheet_photo_model() from public, anon, authenticated;
create trigger ensure_sheet_photo_model
  before insert or update of sheet_photo_model on public.products
  for each row execute function public.ensure_sheet_photo_model();

-- Keep an older overlapping Cloud Run check from reverting a newer snapshot.
create table public.sheet_photo_sync_state (
  id boolean primary key check (id),
  observed_at timestamptz not null
);
alter table public.sheet_photo_sync_state enable row level security;
revoke all on public.sheet_photo_sync_state from public, anon, authenticated;
grant select, insert, update on public.sheet_photo_sync_state to service_role;

create function public.save_sheet_photo_galleries(
  p_observed_at timestamptz,
  p_configured_models text[],
  p_galleries jsonb
) returns integer
language plpgsql set search_path = ''
as $$
declare
  changed integer;
  cleared integer;
begin
  insert into public.sheet_photo_sync_state as s (id, observed_at)
  values (true, p_observed_at)
  on conflict (id) do update set observed_at = excluded.observed_at
  where s.observed_at < excluded.observed_at;
  if not found then return 0; end if;

  insert into public.sheet_model_photos as m (model_key, gallery)
  select g.model_key, g.gallery
  from jsonb_to_recordset(p_galleries) as g(model_key text, gallery jsonb)
  on conflict (model_key) do update set gallery = excluded.gallery
  where m.gallery is distinct from excluded.gallery;
  get diagnostics changed = row_count;

  -- Every model still named in Photo is excluded, including duplicate rows
  -- and rows with failed imports. Only a successfully read tab can remove one.
  update public.sheet_model_photos
  set gallery = '[]'::jsonb
  where gallery is not null and gallery <> '[]'::jsonb
    and not (model_key = any(p_configured_models));
  get diagnostics cleared = row_count;

  return changed + cleared;
end;
$$;
revoke all on function public.save_sheet_photo_galleries(timestamptz, text[], jsonb) from public, anon, authenticated;
grant execute on function public.save_sheet_photo_galleries(timestamptz, text[], jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
