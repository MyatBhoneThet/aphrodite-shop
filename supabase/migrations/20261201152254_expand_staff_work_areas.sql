begin;

alter table public.profiles drop constraint profiles_staff_permissions_check;
alter table public.profiles add constraint profiles_staff_permissions_check check (
  staff_permissions is null or (
    cardinality(staff_permissions) <= 15
    and array_position(staff_permissions, null) is null
    and staff_permissions <@ array[
      'dashboard', 'products', 'orders', 'queue', 'locations', 'support', 'ads',
      'wholesale', 'b2b', 'pricing', 'sync', 'customers', 'feedback', 'activity', 'security'
    ]::text[]
  )
);

-- Staff previously had unconditional access to their own sign-in security.
update public.profiles
set staff_permissions = array_append(staff_permissions, 'security')
where role = 'staff' and staff_permissions is not null
  and not ('security' = any(staff_permissions));

commit;

notify pgrst, 'reload schema';
