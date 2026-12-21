-- Use the actual order store for new tracking records, including secondary stores.
CREATE OR REPLACE FUNCTION public.auto_create_delivery_tracking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _initial_status text;
BEGIN
  _initial_status := CASE
    WHEN lower(COALESCE(NEW.status, '')) = 'entregue' THEN 'entregue'
    WHEN lower(COALESCE(NEW.status, '')) IN ('cancelado','cancelada') THEN 'cancelado'
    WHEN lower(COALESCE(NEW.status, '')) IN ('saiu','saiu_para_entrega','em_entrega') THEN 'aguardando_motoboy'
    ELSE 'preparando'
  END;

  INSERT INTO public.delivery_tracking (
    order_id, store_id, tracking_code, courier_token, status
  ) VALUES (
    NEW.id,
    NEW.store_id,
    't' || replace(gen_random_uuid()::text, '-', ''),
    'c' || replace(gen_random_uuid()::text, '-', ''),
    _initial_status
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;
