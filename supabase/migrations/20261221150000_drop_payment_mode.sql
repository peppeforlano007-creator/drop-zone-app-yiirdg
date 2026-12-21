-- Per-drop payment mode chosen by the admin: 'cod' (al ritiro, default and
-- unchanged behaviour), 'card' (solo carta), 'both' (the customer chooses).
-- booking_card_rollout settings are NOT touched.
ALTER TABLE public.drops ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'cod';
DO $$ BEGIN
  ALTER TABLE public.drops ADD CONSTRAINT drops_payment_mode_check CHECK (payment_mode IN ('cod','card','both'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 'required' = this user must pay by card for this drop; 'optional' = may choose;
-- 'none' = card not offered. Old rules (live_open, test scope, >=2 no-shows) stay 'required'.
CREATE OR REPLACE FUNCTION public.card_checkout_mode(p_user uuid, p_drop uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
  SELECT CASE
    WHEN r.mode = 'test' THEN
      CASE WHEN EXISTS (SELECT 1 FROM public.booking_card_test_scopes s
          WHERE s.user_id = p_user AND s.drop_id = p_drop AND s.expires_at > now()) THEN 'required' ELSE 'none' END
    WHEN r.mode = 'live' THEN
      CASE
        WHEN r.live_open
          OR EXISTS (SELECT 1 FROM public.booking_card_test_scopes s
              WHERE s.user_id = p_user AND s.drop_id = p_drop AND s.expires_at > now())
          OR (SELECT count(*) FROM public.booking_no_show_events e
              WHERE e.user_id = p_user AND e.voided_at IS NULL) >= 2
          OR d.payment_mode = 'card' THEN 'required'
        WHEN d.payment_mode = 'both' THEN 'optional'
        ELSE 'none' END
    ELSE 'none' END
  FROM public.booking_card_rollout r
  LEFT JOIN public.drops d ON d.id = p_drop
  WHERE r.singleton
  UNION ALL SELECT 'none' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.card_checkout_mode(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_checkout_mode(uuid,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.card_user_allowed(p_user uuid, p_drop uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
  SELECT public.card_checkout_mode(p_user, p_drop) <> 'none';
$function$;

CREATE OR REPLACE FUNCTION public.create_booking_atomic(p_user_id uuid, p_product_id uuid, p_variant_id uuid DEFAULT NULL::uuid, p_drop_id uuid DEFAULT NULL::uuid, p_pickup_point_id uuid DEFAULT NULL::uuid, p_original_price numeric DEFAULT 0, p_discount_percentage numeric DEFAULT 0, p_final_price numeric DEFAULT 0, p_payment_method text DEFAULT 'cod'::text, p_payment_status text DEFAULT 'pending'::text, p_status text DEFAULT 'active'::text)
 RETURNS SETOF bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_profile_pickup uuid;
  v_drop_status text;
  v_drop_mode text;
  v_booking public.bookings;
  v_enforce boolean;
  v_blocked boolean;
  v_events integer;
BEGIN
  SELECT pickup_point_id, COALESCE(account_blocked, false) INTO v_profile_pickup, v_blocked
    FROM public.profiles WHERE user_id = p_user_id;
  IF v_profile_pickup IS NULL THEN
    RAISE EXCEPTION 'PICKUP_POINT_REQUIRED: Devi selezionare un punto di ritiro nel tuo profilo prima di prenotare.';
  END IF;

  IF p_payment_method = 'cod' THEN
    SELECT enforce_no_show_card INTO v_enforce FROM public.booking_card_rollout WHERE singleton = true;
    IF COALESCE(v_enforce, false) THEN
      SELECT count(*)::integer INTO v_events FROM public.booking_no_show_events
        WHERE user_id = p_user_id AND voided_at IS NULL;
      IF v_blocked OR v_events >= 5 THEN
        RAISE EXCEPTION 'ACCOUNT_BLOCKED: Il tuo account è bloccato per ordini non ritirati. Contatta l''assistenza.';
      END IF;
      IF v_events >= 2 THEN
        RAISE EXCEPTION 'CARD_REQUIRED: Dopo 2 ordini non ritirati serve il pagamento con carta per prenotare.';
      END IF;
    END IF;
  END IF;

  SELECT status, payment_mode INTO v_drop_status, v_drop_mode FROM public.drops WHERE id = p_drop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Drop non trovato' USING ERRCODE = 'P0002'; END IF;
  IF v_drop_status <> 'active' THEN RAISE EXCEPTION 'Drop non attivo o già terminato'; END IF;
  IF p_payment_method = 'cod' AND v_drop_mode = 'card' THEN
    RAISE EXCEPTION 'CARD_ONLY_DROP: Questo drop accetta solo il pagamento con carta. Aggiorna l''app all''ultima versione per prenotare.';
  END IF;
  INSERT INTO public.bookings (
    user_id, product_id, variant_id, drop_id, pickup_point_id,
    original_price, discount_percentage, final_price, payment_method, payment_status, status
  ) VALUES (
    p_user_id, p_product_id, p_variant_id, p_drop_id, p_pickup_point_id,
    p_original_price, p_discount_percentage, p_final_price, p_payment_method, p_payment_status, p_status
  ) RETURNING * INTO v_booking;
  RETURN NEXT v_booking;
END;
$function$;

-- Forced update: minimum installed version per platform ('' = off).
INSERT INTO public.app_settings (setting_key, setting_value, description) VALUES
  ('min_app_version_ios', '', 'Versione minima iOS: sotto questa l''app chiede di aggiornare (vuoto = disattivato)'),
  ('min_app_version_android', '', 'Versione minima Android: sotto questa l''app chiede di aggiornare (vuoto = disattivato)'),
  ('store_url_ios', 'https://apps.apple.com/it/app/rdn-street-stock-market/id6759460130', 'Link App Store'),
  ('store_url_android', 'https://play.google.com/store/apps/details?id=com.giuseppeforlano.dropzone', 'Link Google Play')
ON CONFLICT DO NOTHING;
