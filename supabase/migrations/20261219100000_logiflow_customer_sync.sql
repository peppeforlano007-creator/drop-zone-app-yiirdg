-- Invio dei clienti a LogiFlow (sconto store in cassa).
-- Coda lato server: un trigger mette in coda il cliente quando completa la registrazione
-- o cambia nome/telefono/email/punto di ritiro; la edge function logiflow-sync svuota la coda
-- (cron ogni 2 minuti) con retry e backoff. Un errore qui non blocca mai il salvataggio del profilo.

CREATE TABLE IF NOT EXISTS public.logiflow_customer_sync (
  user_id uuid PRIMARY KEY,
  pending boolean NOT NULL DEFAULT true,
  queued_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  last_sent_at timestamptz,
  last_error text,
  source text NOT NULL DEFAULT 'trigger'
);
CREATE INDEX IF NOT EXISTS logiflow_customer_sync_pending_idx
  ON public.logiflow_customer_sync (next_attempt_at) WHERE pending;
ALTER TABLE public.logiflow_customer_sync ENABLE ROW LEVEL SECURITY;
-- Nessuna policy: solo service role.

CREATE TABLE IF NOT EXISTS public.logiflow_sync_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  batch_size int NOT NULL,
  http_status int,
  ok boolean NOT NULL,
  response text
);
ALTER TABLE public.logiflow_sync_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY logiflow_sync_runs_admin_read ON public.logiflow_sync_runs
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.role = 'admin'));

CREATE OR REPLACE FUNCTION public.enqueue_logiflow_customer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp' AS $$
BEGIN
  BEGIN
    IF NEW.role = 'consumer'
       AND coalesce(NEW.deletion_requested, false) = false
       AND nullif(btrim(coalesce(NEW.full_name,'')), '') IS NOT NULL
       AND NEW.full_name <> 'N/A'
       AND nullif(btrim(coalesce(NEW.phone,'')), '') IS NOT NULL
       AND (TG_OP = 'INSERT'
            OR NEW.full_name IS DISTINCT FROM OLD.full_name
            OR NEW.phone IS DISTINCT FROM OLD.phone
            OR NEW.email IS DISTINCT FROM OLD.email
            OR NEW.pickup_point_id IS DISTINCT FROM OLD.pickup_point_id) THEN
      INSERT INTO public.logiflow_customer_sync (user_id, pending, queued_at, next_attempt_at, attempts, source)
      VALUES (NEW.user_id, true, now(), now(), 0, 'trigger')
      ON CONFLICT (user_id) DO UPDATE
        SET pending = true, queued_at = now(), next_attempt_at = now(), attempts = 0, source = 'trigger';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS z_enqueue_logiflow_customer ON public.profiles;
CREATE TRIGGER z_enqueue_logiflow_customer
AFTER INSERT OR UPDATE OF full_name, phone, email, pickup_point_id, role ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.enqueue_logiflow_customer();

-- Dati pronti per LogiFlow (letti dalla edge function con service role).
CREATE OR REPLACE FUNCTION public.logiflow_customer_payloads(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, full_name text, phone text, email text, punto_ritiro text, registrato_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $$
  SELECT p.user_id, p.full_name, p.phone, p.email,
         CASE WHEN pp.id IS NULL THEN NULL
              WHEN pp.city IS NULL OR position(lower(pp.city) in lower(pp.name)) > 0 THEN pp.name
              ELSE pp.name || ' - ' || pp.city END,
         p.created_at
  FROM public.profiles p
  LEFT JOIN public.pickup_points pp ON pp.id = p.pickup_point_id
  WHERE p.user_id = ANY(p_user_ids);
$$;
REVOKE ALL ON FUNCTION public.logiflow_customer_payloads(uuid[]) FROM public, anon, authenticated;

-- Cron: svuota la coda ogni 2 minuti. Senza il segreto LOGIFLOW_IMPORT_KEY la funzione non invia nulla.
SELECT cron.unschedule('logiflow-sync') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'logiflow-sync');
SELECT cron.schedule('logiflow-sync', '*/2 * * * *', $cron$
  SELECT net.http_post(
    url := 'https://sippdylyuzejudmzbwdn.supabase.co/functions/v1/logiflow-sync',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"source": "cron"}'::jsonb,
    timeout_milliseconds := 60000
  );
$cron$);
