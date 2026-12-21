-- Link temporanei per scaricare l'Excel completo di un drop dal server
-- (edge function export-drop-excel). Creati solo dal service role (SQL),
-- scadono e hanno un numero massimo di download. Nessun accesso dai client.
CREATE TABLE IF NOT EXISTS public.drop_export_links (
  token text PRIMARY KEY DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  drop_id uuid NOT NULL REFERENCES public.drops(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '12 hours',
  max_uses integer NOT NULL DEFAULT 5,
  uses integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.drop_export_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.drop_export_links FROM anon, authenticated;

-- Consuma un utilizzo del link e restituisce il drop, o NULL se non valido.
CREATE OR REPLACE FUNCTION public.use_drop_export_link(p_token text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
  UPDATE public.drop_export_links SET uses = uses + 1
   WHERE token = p_token AND expires_at > now() AND uses < max_uses
  RETURNING drop_id;
$$;
REVOKE ALL ON FUNCTION public.use_drop_export_link(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_drop_export_link(text) TO service_role;
