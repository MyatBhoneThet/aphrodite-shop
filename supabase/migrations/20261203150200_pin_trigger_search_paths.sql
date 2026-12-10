-- Both triggers use only row fields and PostgreSQL built-ins.
alter function public.set_updated_at() set search_path = '';
alter function public.sync_product_stock() set search_path = '';
