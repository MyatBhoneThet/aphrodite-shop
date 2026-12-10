alter function public.sync_sheet_product_pools(text, jsonb) set statement_timeout to '30s';
notify pgrst, 'reload schema';
