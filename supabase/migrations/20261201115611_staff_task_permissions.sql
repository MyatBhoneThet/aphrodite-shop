begin;

alter table public.profiles
  add column if not exists staff_permissions text[];

alter table public.profiles
  add constraint profiles_staff_permissions_check check (
    staff_permissions is null or (
      cardinality(staff_permissions) <= 8
      and array_position(staff_permissions, null) is null
      and staff_permissions <@ array[
        'dashboard', 'products', 'orders', 'queue', 'locations', 'support', 'ads', 'sync'
      ]::text[]
    )
  );

revoke update (staff_permissions) on public.profiles from public, anon, authenticated;

create or replace function public.admin_set_staff_permissions(
  p_actor_id uuid,
  p_staff_id uuid,
  p_permissions text[]
)
returns setof public.profiles
language plpgsql
set search_path to ''
as $$
declare
  before_permissions text[];
  updated public.profiles;
begin
  if not exists (select 1 from public.profiles where id = p_actor_id and role = 'admin') then
    raise insufficient_privilege using message = 'Only administrators can manage staff permissions.';
  end if;
  if p_permissions is null then
    raise invalid_parameter_value using message = 'Choose valid staff permissions.';
  end if;

  select staff_permissions into before_permissions from public.profiles
  where id = p_staff_id and role = 'staff'
  for update;
  if not found then return; end if;

  update public.profiles
  set staff_permissions = p_permissions
  where id = p_staff_id
  returning * into updated;

  insert into public.audit_log (actor_id, action, target_type, target_id, previous_data, new_data)
  values (p_actor_id, 'staff.permissions', 'profile', p_staff_id::text,
    jsonb_build_object('staff_permissions', before_permissions),
    jsonb_build_object('staff_permissions', p_permissions));

  return next updated;
end;
$$;

revoke all on function public.admin_set_staff_permissions(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_staff_permissions(uuid, uuid, text[]) to service_role;

commit;

notify pgrst, 'reload schema';
