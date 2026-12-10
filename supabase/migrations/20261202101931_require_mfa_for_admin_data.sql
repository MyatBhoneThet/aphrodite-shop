create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'aal') = 'aal2', false) and exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.is_backoffice()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'aal') = 'aal2', false) and exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'staff')
  );
$$;

revoke execute on function public.is_admin(), public.is_backoffice() from public, anon;
grant execute on function public.is_admin(), public.is_backoffice() to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

alter policy "Admins insert products" on public.products
  with check ((select public.is_admin()));
alter policy "Admins update products" on public.products
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "Admins delete products" on public.products
  using ((select public.is_admin()));

alter policy "Admins update orders" on public.orders
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "Owners or admins read orders" on public.orders
  using (user_id = (select auth.uid()) or (select public.is_admin()));
alter policy "Owners or admins read order items" on public.order_items
  using (exists (
    select 1 from public.orders
    where orders.id = order_items.order_id
      and (orders.user_id = (select auth.uid()) or (select public.is_admin()))
  ));
alter policy "Owners and admins read delivery events" on public.delivery_events
  using (exists (
    select 1 from public.orders
    where orders.id = delivery_events.order_id
      and (orders.user_id = (select auth.uid()) or (select public.is_admin()))
  ));
alter policy "Owners and admins read return evidence" on public.return_evidence
  using (exists (
    select 1 from public.orders
    where orders.id = return_evidence.order_id
      and (orders.user_id = (select auth.uid()) or (select public.is_admin()))
  ));
