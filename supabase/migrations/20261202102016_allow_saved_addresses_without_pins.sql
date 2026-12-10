alter table public.customer_addresses
  alter column latitude drop not null,
  alter column longitude drop not null,
  add constraint customer_addresses_pin_complete check (
    (latitude is null) = (longitude is null)
    and (latitude is not null or accuracy_m is null)
  );
