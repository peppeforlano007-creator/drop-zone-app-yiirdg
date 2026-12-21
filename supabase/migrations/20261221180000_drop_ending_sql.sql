-- "Drop in scadenza": server-side, set-based, no PostgREST 1000-row cap.
-- Replaces the hourly edge-function cron (N+1 loop, only booked users, truncated at 1000 rows).
CREATE INDEX IF NOT EXISTS notifications_related_type_user_idx
  ON public.notifications (related_id, type, user_id);

CREATE OR REPLACE FUNCTION public.notify_drops_ending()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  d record;
  v_new uuid[];
  v_hours int;
  v_when text;
  chunk jsonb;
  v_drops int := 0;
  v_notified int := 0;
  v_batches int := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('notify_drops_ending')) THEN
    RETURN jsonb_build_object('skipped', 'locked');
  END IF;

  FOR d IN
    SELECT id, name, pickup_point_id, end_time FROM public.drops
    WHERE status = 'active' AND end_time > now() AND end_time <= now() + interval '2 hours'
  LOOP
    v_drops := v_drops + 1;
    v_hours := floor(extract(epoch FROM (d.end_time - now())) / 3600)::int;
    v_when := CASE WHEN v_hours < 1 THEN 'meno di un''ora' WHEN v_hours = 1 THEN '1 ora' ELSE v_hours || ' ore' END;

    WITH recipients AS (
      SELECT p.user_id FROM public.profiles p
      WHERE p.role = 'consumer' AND d.pickup_point_id IS NOT NULL AND p.pickup_point_id = d.pickup_point_id
      UNION
      SELECT b.user_id FROM public.bookings b
      WHERE b.drop_id = d.id AND b.status IN ('active', 'confirmed', 'pending')
    ), ins AS (
      INSERT INTO public.notifications (user_id, title, message, type, related_id, related_type, read)
      SELECT r.user_id,
        '⏰ Drop in Scadenza - ' || d.name,
        'Il drop "' || d.name || '" scade tra ' || v_when || '! Lo sconto finale dipende dal numero di partecipanti: più persone prenotano, più lo sconto aumenta per tutti. Condividi il drop con i tuoi amici per ottenere un prezzo ancora migliore!',
        'drop_ending', d.id, 'drop', false
      FROM recipients r
      WHERE r.user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.related_id = d.id AND n.type = 'drop_ending' AND n.user_id = r.user_id)
      RETURNING user_id
    )
    SELECT coalesce(array_agg(user_id), '{}') INTO v_new FROM ins;

    v_notified := v_notified + coalesce(cardinality(v_new), 0);
    IF coalesce(cardinality(v_new), 0) = 0 THEN CONTINUE; END IF;

    FOR chunk IN
      SELECT jsonb_agg(msg) FROM (
        SELECT msg, (row_number() OVER () - 1) / 100 AS grp FROM (
          SELECT jsonb_build_object(
            'to', p.push_token,
            'sound', 'default',
            'title', '⏰ Drop in Scadenza',
            'body', '"' || d.name || '" scade tra ' || v_when || '! Più persone prenotano, più lo sconto aumenta per tutti.',
            'priority', 'high',
            'data', jsonb_build_object('type', 'drop_ending', 'dropId', d.id),
            'badge', (SELECT count(*) FROM public.notifications n WHERE n.user_id = p.user_id AND n.read = false)
          ) AS msg
          FROM (SELECT DISTINCT ON (push_token) user_id, push_token FROM public.profiles
                WHERE user_id = ANY (v_new) AND push_token LIKE 'ExponentPushToken%') p
        ) m
      ) g GROUP BY grp
    LOOP
      PERFORM net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := chunk);
      v_batches := v_batches + 1;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('drops', v_drops, 'notified', v_notified, 'push_batches', v_batches);
END;
$$;

REVOKE ALL ON FUNCTION public.notify_drops_ending() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  PERFORM cron.unschedule('notify-drop-ending-hourly');
EXCEPTION WHEN others THEN NULL; END $$;
DO $$ BEGIN
  PERFORM cron.unschedule('notify-drops-ending-5min');
EXCEPTION WHEN others THEN NULL; END $$;
SELECT cron.schedule('notify-drops-ending-5min', '*/5 * * * *', 'select public.notify_drops_ending()');
