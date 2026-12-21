-- Invio immediato a LogiFlow quando un consumatore modifica il profilo
-- (nome, telefono, email, punto di ritiro): oltre a metterlo in coda, il trigger
-- avvia subito la funzione logiflow-sync (pg_net, parte dopo il commit).
-- Il cron ogni 2 minuti resta come rete di sicurezza e per i ritentativi.
-- Per non lanciare centinaia di chiamate in un aggiornamento massivo, avvia la
-- funzione solo se nessun altro cliente è stato messo in coda negli ultimi 15 secondi
-- (quella chiamata, o il cron, prende tutta la coda).
CREATE OR REPLACE FUNCTION public.enqueue_logiflow_customer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp' AS $$
DECLARE
  v_recent boolean;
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
      SELECT EXISTS (
        SELECT 1 FROM public.logiflow_customer_sync
         WHERE pending AND user_id <> NEW.user_id
           AND queued_at > now() - interval '15 seconds'
      ) INTO v_recent;

      INSERT INTO public.logiflow_customer_sync (user_id, pending, queued_at, next_attempt_at, attempts, source)
      VALUES (NEW.user_id, true, now(), now(), 0, 'trigger')
      ON CONFLICT (user_id) DO UPDATE
        SET pending = true, queued_at = now(), next_attempt_at = now(), attempts = 0, source = 'trigger';

      IF NOT v_recent THEN
        BEGIN
          PERFORM net.http_post(
            url := 'https://sippdylyuzejudmzbwdn.supabase.co/functions/v1/logiflow-sync',
            body := '{}'::jsonb,
            headers := '{"Content-Type":"application/json"}'::jsonb,
            timeout_milliseconds := 60000);
        EXCEPTION WHEN OTHERS THEN
          NULL; -- ci pensa il cron
        END;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END $$;
