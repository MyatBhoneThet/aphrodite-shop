begin;

alter table public.sheet_model_photos
  drop constraint sheet_model_photos_gallery_check,
  add constraint sheet_model_photos_gallery_check
    check (gallery is null or jsonb_typeof(gallery) = 'array');

commit;
