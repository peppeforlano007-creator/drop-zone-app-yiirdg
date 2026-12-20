-- LogiFlow ora accetta clienti senza nome (riconosciuti dal telefono):
-- in coda ogni consumatore con un telefono, nome o no.
CREATE OR REPLACE FUNCTION public.enqueue_logiflow_customer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp' AS $$
BEGIN
  BEGIN
    IF NEW.role = 'consumer'
       AND nullif(btrim(coalesce(NEW.phone,'')), '') IS NOT NULL
       AND (TG_OP = 'INSERT'
            OR NEW.role IS DISTINCT FROM OLD.role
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
