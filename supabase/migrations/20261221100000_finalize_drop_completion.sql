-- Chiusura drop a blocchi, ripartibile e senza doppioni.
-- Prima la edge function capture-drop-payments faceva tutto prenotazione per
-- prenotazione e su un drop grande (Andria, 943 prenotazioni) si è fermata a metà:
-- 387 prenotazioni rimaste "active", nessun ordine, nessuna notifica.
--
-- finalize_drop_completion(drop, limite):
--  1. conferma al massimo p_limit prenotazioni COD ancora attive, con lo stesso
--     sconto di gruppo già usato per il drop + sconto fedeltà del cliente;
--  2. quando non ne restano, crea le righe ordine mancanti (fornitore + punto ritiro),
--     aggiungendole all'ordine già esistente se è ancora "confirmed"/"pending";
--  3. invia una sola notifica drop_completed per cliente (salta chi l'ha già).
-- Si può richiamare quante volte si vuole: ogni passo fa solo ciò che manca.
-- I punti fedeltà NON si toccano qui: si guadagnano al ritiro (apply_item_loyalty_points).

CREATE OR REPLACE FUNCTION public.finalize_drop_completion(p_drop_id uuid, p_limit integer DEFAULT 400)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  d public.drops%ROWTYPE;
  sl public.supplier_lists%ROWTYPE;
  v_disc numeric;
  v_cv numeric;
  v_confirmed integer := 0;
  v_left integer := 0;
  v_orders integer := 0;
  v_items integer := 0;
  v_n integer;
  v_notifs integer := 0;
  g record;
  u record;
  v_order_id uuid;
  v_msg text;
  v_list text;
  v_level text;
BEGIN
  SELECT * INTO d FROM public.drops WHERE id = p_drop_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Drop not found');
  END IF;
  SELECT * INTO sl FROM public.supplier_lists WHERE id = d.supplier_list_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Supplier list configuration not found');
  END IF;

  -- Il trigger update_drop_completion_stats calcola current_value alla chiusura.
  IF d.status IS DISTINCT FROM 'completed' THEN
    UPDATE public.drops SET status = 'completed', completed_at = COALESCE(completed_at, now()), updated_at = now()
     WHERE id = p_drop_id;
    SELECT * INTO d FROM public.drops WHERE id = p_drop_id;
  END IF;

  -- Ripresa: stesso sconto già applicato alle prenotazioni confermate di questo drop.
  SELECT b.discount_percentage INTO v_disc
    FROM public.bookings b
   WHERE b.drop_id = p_drop_id AND b.status = 'confirmed' AND b.payment_method = 'cod'
   GROUP BY b.discount_percentage ORDER BY count(*) DESC LIMIT 1;
  IF v_disc IS NULL THEN
    v_cv := COALESCE(d.current_value, 0);
    v_disc := CASE
      WHEN v_cv <= sl.min_reservation_value THEN sl.min_discount
      WHEN v_cv >= sl.max_reservation_value THEN sl.max_discount
      ELSE round(sl.min_discount + (v_cv - sl.min_reservation_value)
                 / NULLIF(sl.max_reservation_value - sl.min_reservation_value, 0)
                 * (sl.max_discount - sl.min_discount))
    END;
  END IF;

  -- 1. Conferma un blocco di prenotazioni COD ancora attive.
  WITH todo AS (
    SELECT b.id, b.original_price,
           CASE WHEN COALESCE(p.points_total, p.loyalty_points, 0) >= 700 THEN 10
                WHEN COALESCE(p.points_total, p.loyalty_points, 0) >= 300 THEN 6
                WHEN COALESCE(p.points_total, p.loyalty_points, 0) >= 100 THEN 3
                ELSE 0 END AS loy
      FROM public.bookings b
      LEFT JOIN public.profiles p ON p.user_id = b.user_id
     WHERE b.drop_id = p_drop_id AND b.status = 'active' AND b.payment_method = 'cod'
     ORDER BY b.created_at
     LIMIT GREATEST(p_limit, 1)
     FOR UPDATE OF b SKIP LOCKED
  )
  UPDATE public.bookings b
     SET final_price = round(t.original_price * (1 - v_disc / 100) * (1 - t.loy / 100.0), 2),
         discount_percentage = v_disc,
         loyalty_discount = t.loy,
         payment_status = 'pending',
         status = 'confirmed',
         updated_at = now()
    FROM todo t
   WHERE b.id = t.id;
  GET DIAGNOSTICS v_confirmed = ROW_COUNT;

  SELECT count(*) INTO v_left FROM public.bookings
   WHERE drop_id = p_drop_id AND status = 'active' AND payment_method = 'cod';

  IF v_left > 0 THEN
    RETURN jsonb_build_object('success', true, 'done', false, 'dropName', d.name,
      'finalDiscount', v_disc, 'confirmedNow', v_confirmed, 'remaining', v_left);
  END IF;

  -- 2. Righe ordine mancanti, per fornitore + punto di ritiro.
  FOR g IN
    SELECT pr.supplier_id, b.pickup_point_id
      FROM public.bookings b
      JOIN public.products pr ON pr.id = b.product_id
     WHERE b.drop_id = p_drop_id AND b.status = 'confirmed' AND b.payment_method = 'cod'
       AND pr.supplier_id IS NOT NULL AND b.pickup_point_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.booking_id = b.id)
     GROUP BY pr.supplier_id, b.pickup_point_id
  LOOP
    SELECT o.id INTO v_order_id FROM public.orders o
     WHERE o.drop_id = p_drop_id AND o.supplier_id = g.supplier_id
       AND o.pickup_point_id = g.pickup_point_id AND o.status IN ('pending', 'confirmed')
     ORDER BY o.created_at LIMIT 1;

    IF v_order_id IS NULL THEN
      INSERT INTO public.orders (order_number, drop_id, supplier_id, pickup_point_id, status,
                                 total_value, commission_amount, created_at, updated_at)
      VALUES ('ORD-' || (extract(epoch FROM clock_timestamp()) * 1000)::bigint || '-'
                || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 9)),
              p_drop_id, g.supplier_id, g.pickup_point_id, 'confirmed', 0, 0, now(), now())
      RETURNING id INTO v_order_id;
      v_orders := v_orders + 1;
    END IF;

    INSERT INTO public.order_items (order_id, booking_id, product_id, product_name, user_id,
      original_price, final_price, discount_percentage, selected_size, selected_color, pickup_status, created_at)
    SELECT v_order_id, b.id, b.product_id, COALESCE(pr.name, 'Prodotto'), b.user_id,
           b.original_price, b.final_price, b.discount_percentage, b.selected_size, b.selected_color, 'pending', now()
      FROM public.bookings b
      JOIN public.products pr ON pr.id = b.product_id
     WHERE b.drop_id = p_drop_id AND b.status = 'confirmed' AND b.payment_method = 'cod'
       AND pr.supplier_id = g.supplier_id AND b.pickup_point_id = g.pickup_point_id
       AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.booking_id = b.id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_items := v_items + v_n;

    UPDATE public.orders o
       SET total_value = s.tot, commission_amount = round(s.tot * 0.05, 2), updated_at = now()
      FROM (SELECT COALESCE(sum(final_price), 0) AS tot FROM public.order_items WHERE order_id = v_order_id) s
     WHERE o.id = v_order_id;
  END LOOP;

  -- 3. Una notifica per cliente, solo a chi non l'ha già ricevuta.
  FOR u IN
    SELECT b.user_id,
           count(*) AS n,
           sum(b.original_price) AS tot_orig,
           sum(b.final_price) AS tot_final,
           max(COALESCE(b.loyalty_discount, 0)) AS loy
      FROM public.bookings b
     WHERE b.drop_id = p_drop_id AND b.status = 'confirmed' AND b.payment_method = 'cod'
       AND NOT EXISTS (SELECT 1 FROM public.notifications n
                        WHERE n.user_id = b.user_id AND n.type = 'drop_completed'
                          AND n.related_id = p_drop_id AND n.related_type = 'drop')
     GROUP BY b.user_id
  LOOP
    SELECT string_agg('• ' || x.pname || E'\n'
             || '  Prezzo originale: €' || to_char(x.original_price, 'FM999999990.00') || E'\n'
             || '  Prezzo finale: €' || to_char(x.final_price, 'FM999999990.00') || E'\n'
             || '  Risparmio: €' || to_char(x.original_price - x.final_price, 'FM999999990.00') || E'\n\n', '')
      INTO v_list
      FROM (SELECT COALESCE(pr.name, 'Prodotto') AS pname, b.original_price, b.final_price
              FROM public.bookings b LEFT JOIN public.products pr ON pr.id = b.product_id
             WHERE b.drop_id = p_drop_id AND b.user_id = u.user_id
               AND b.status = 'confirmed' AND b.payment_method = 'cod'
             ORDER BY b.created_at LIMIT 5) x;

    v_level := CASE WHEN u.loy >= 10 THEN 'Top' WHEN u.loy >= 6 THEN 'VIP' WHEN u.loy >= 3 THEN 'Fedele' ELSE 'Nuovo' END;

    v_msg := 'Il drop è terminato con uno sconto finale del ' || floor(v_disc)::int || E'%!\n\n'
      || E'🎉 Tutti i tuoi articoli prenotati beneficiano dello sconto finale raggiunto!\n\n'
      || 'Hai prenotato ' || u.n || ' prodott' || CASE WHEN u.n > 1 THEN 'i' ELSE 'o' END || E':\n\n'
      || COALESCE(v_list, '')
      || CASE WHEN u.n > 5 THEN '... e altri ' || (u.n - 5) || E' prodotti\n\n' ELSE '' END
      || E'💳 IMPORTO DA PAGARE AL RITIRO:\n━━━━━━━━━━━━━━━━━━━━━━\n'
      || 'Prezzo originale totale: €' || to_char(u.tot_orig, 'FM999999990.00') || E'\n'
      || 'Sconto finale applicato: ' || floor(v_disc)::int || E'%\n'
      || CASE WHEN u.loy > 0 THEN '🌟 Sconto fedeltà livello ' || v_level || ': −' || u.loy::int || E'%\n' ELSE '' END
      || 'Risparmio totale: €' || to_char(u.tot_orig - u.tot_final, 'FM999999990.00') || E'\n\n'
      || '💰 TOTALE DA PAGARE: €' || to_char(u.tot_final, 'FM999999990.00') || E'\n━━━━━━━━━━━━━━━━━━━━━━\n\n'
      || 'Dovrai pagare €' || to_char(u.tot_final, 'FM999999990.00') || E' in contanti al momento del ritiro.\n\n'
      || 'Ti notificheremo quando l''ordine sarà pronto per il ritiro!';

    INSERT INTO public.notifications (user_id, title, message, type, related_id, related_type, read)
    VALUES (u.user_id, 'Drop Completato: ' || d.name, v_msg, 'drop_completed', p_drop_id, 'drop', false);
    v_notifs := v_notifs + 1;
  END LOOP;

  UPDATE public.drops
     SET current_discount = v_disc, final_discount_percentage = v_disc, updated_at = now()
   WHERE id = p_drop_id;

  RETURN jsonb_build_object('success', true, 'done', true, 'dropName', d.name,
    'finalDiscount', v_disc, 'confirmedNow', v_confirmed, 'remaining', 0,
    'ordersCreated', v_orders, 'orderItemsCreated', v_items, 'notificationsSent', v_notifs);
END $$;

REVOKE ALL ON FUNCTION public.finalize_drop_completion(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_drop_completion(uuid, integer) TO service_role;

-- Rete di sicurezza: riprende i drop chiusi negli ultimi 7 giorni rimasti a metà
-- (prenotazioni COD ancora attive o confermate senza riga ordine).
CREATE OR REPLACE FUNCTION public.resume_unfinished_drops()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE r record; i integer; res jsonb;
BEGIN
  FOR r IN
    SELECT d.id FROM public.drops d
     WHERE d.status = 'completed' AND d.completed_at > now() - interval '7 days'
       AND d.completed_at < now() - interval '3 minutes'
       AND EXISTS (SELECT 1 FROM public.bookings b
                    WHERE b.drop_id = d.id AND b.payment_method = 'cod'
                      AND (b.status = 'active'
                           OR (b.status = 'confirmed'
                               AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.booking_id = b.id))))
  LOOP
    FOR i IN 1..20 LOOP
      res := public.finalize_drop_completion(r.id, 400);
      EXIT WHEN COALESCE((res->>'done')::boolean, true);
    END LOOP;
    RAISE LOG 'resume_unfinished_drops: % → %', r.id, res;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.resume_unfinished_drops() FROM PUBLIC, anon, authenticated;

