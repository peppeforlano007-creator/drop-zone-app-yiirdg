-- Drop duration counts from ACTIVATION, not creation. end_time used to be fixed
-- at creation (app create-drop / check_and_create_drop) and never recomputed when
-- the admin activated the drop. Server-side so every published admin client gets it.
-- Only on the FIRST activation (activated_at was null): re-activating a paused
-- drop keeps its original end, so a pause never extends a drop.
CREATE OR REPLACE FUNCTION public.set_drop_end_on_activation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_days integer;
BEGIN
  IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' AND OLD.activated_at IS NULL THEN
    SELECT CASE WHEN setting_value ~ '^\d+$' THEN setting_value::integer END INTO v_days
      FROM public.app_settings WHERE setting_key = 'drop_duration_days';
    v_days := LEAST(GREATEST(COALESCE(v_days, 5), 1), 30);
    NEW.start_time := now();
    NEW.activated_at := COALESCE(NEW.activated_at, now());
    NEW.end_time := now() + make_interval(days => v_days);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS a_drop_end_on_activation ON public.drops;
CREATE TRIGGER a_drop_end_on_activation
  BEFORE UPDATE OF status ON public.drops
  FOR EACH ROW EXECUTE FUNCTION public.set_drop_end_on_activation();
