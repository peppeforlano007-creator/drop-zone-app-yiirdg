-- Lightweight stock deltas for the drop feed. Replaces per-client realtime
-- postgres_changes fan-out and 15s full reloads with one small poll.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock_changed_at timestamptz;

CREATE OR REPLACE FUNCTION public.products_mark_stock_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stock IS DISTINCT FROM OLD.stock OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.stock_changed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_mark_stock_changed ON public.products;
CREATE TRIGGER products_mark_stock_changed
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.products_mark_stock_changed();

CREATE INDEX IF NOT EXISTS products_list_stock_changed_idx
  ON public.products (supplier_list_id, stock_changed_at);
CREATE INDEX IF NOT EXISTS product_variants_updated_at_idx
  ON public.product_variants (updated_at);

CREATE OR REPLACE FUNCTION public.drop_stock_changes(p_list_id uuid, p_since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'as_of', now(),
    'products', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'stock', p.stock, 'status', p.status))
      FROM public.products p
      WHERE p.supplier_list_id = p_list_id
        AND p.stock_changed_at > coalesce(p_since, now() - interval '1 minute')
    ), '[]'::jsonb),
    'variants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'product_id', v.product_id, 'size', v.size,
        'color', v.color, 'stock', v.stock, 'status', v.status))
      FROM public.product_variants v
      JOIN public.products p ON p.id = v.product_id AND p.supplier_list_id = p_list_id
      WHERE v.updated_at > coalesce(p_since, now() - interval '1 minute')
    ), '[]'::jsonb)
  )
  WHERE EXISTS (SELECT 1 FROM public.drops d WHERE d.supplier_list_id = p_list_id);
$$;

REVOKE ALL ON FUNCTION public.drop_stock_changes(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.drop_stock_changes(uuid, timestamptz) TO anon, authenticated;
