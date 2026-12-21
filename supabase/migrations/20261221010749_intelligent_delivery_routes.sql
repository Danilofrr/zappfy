
ALTER TABLE public.delivery_tracking
  ADD COLUMN IF NOT EXISTS route_group_id uuid,
  ADD COLUMN IF NOT EXISTS route_name text,
  ADD COLUMN IF NOT EXISTS route_position integer;

ALTER TABLE public.delivery_tracking ADD CONSTRAINT delivery_tracking_route_metadata_check CHECK (
  (route_group_id IS NULL AND route_name IS NULL AND route_position IS NULL)
  OR (route_group_id IS NOT NULL AND route_name IS NOT NULL AND length(btrim(route_name)) BETWEEN 1 AND 100
      AND route_position IS NOT NULL AND route_position > 0 AND courier_id IS NOT NULL AND scheduled_for IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_tracking_route_position_unique
  ON public.delivery_tracking (store_id, route_group_id, route_position) WHERE route_group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_tracking_route_date_idx
  ON public.delivery_tracking (store_id, scheduled_for, route_group_id) WHERE route_group_id IS NOT NULL;

CREATE SCHEMA IF NOT EXISTS zappfy_route_private;
REVOKE ALL ON SCHEMA zappfy_route_private FROM PUBLIC;
GRANT USAGE ON SCHEMA zappfy_route_private TO authenticated;

CREATE OR REPLACE FUNCTION zappfy_route_private.clear_stale_route()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.route_group_id IS NOT NULL AND (
    NEW.courier_id IS DISTINCT FROM OLD.courier_id OR
    NEW.scheduled_for IS DISTINCT FROM OLD.scheduled_for OR
    NEW.store_id IS DISTINCT FROM OLD.store_id
  ) THEN
    NEW.route_group_id := NULL;
    NEW.route_name := NULL;
    NEW.route_position := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION zappfy_route_private.clear_stale_route() FROM PUBLIC;
CREATE TRIGGER clear_stale_delivery_route
  BEFORE UPDATE ON public.delivery_tracking
  FOR EACH ROW EXECUTE FUNCTION zappfy_route_private.clear_stale_route();

CREATE OR REPLACE FUNCTION zappfy_route_private.planner(_store_id uuid, _route_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_store(_store_id) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;
  IF _route_date IS NULL THEN RAISE EXCEPTION 'Informe a data da rota'; END IF;
  SELECT jsonb_build_object(
    'pending', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', o.id, 'customer', o.customer, 'address', o.address, 'district', o.district, 'city', o.city,
        'date', o.date, 'latitude', t.delivery_latitude, 'longitude', t.delivery_longitude,
        'item_count', COALESCE((SELECT sum(CASE WHEN (item->>'qty') ~ '^[0-9]+$' THEN (item->>'qty')::numeric ELSE 0 END)
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) item), 0)
      ) ORDER BY o.date, o.id)
      FROM public.orders o
      LEFT JOIN LATERAL (
        SELECT dt.* FROM public.delivery_tracking dt
        WHERE dt.store_id = _store_id AND dt.order_id = o.id ORDER BY dt.created_at DESC, dt.id DESC LIMIT 1
      ) t ON true
      WHERE o.store_id = _store_id AND o.status IN ('aguardando','pago')
        AND NOT COALESCE(o.shipping_queue,false)
        AND (t.id IS NULL OR (COALESCE(t.operation_type,'delivery') = 'delivery' AND t.courier_id IS NULL
          AND t.status IN ('aguardando_motoboy','preparando') AND t.started_at IS NULL AND t.accepted_at IS NULL))
    ), '[]'::jsonb),
    'routes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'order_id', t.order_id, 'route_group_id', t.route_group_id,
        'route_name', t.route_name, 'route_position', t.route_position, 'courier_id', t.courier_id,
        'courier_name', t.courier_name, 'scheduled_for', t.scheduled_for, 'status', t.status,
        'accepted_at', t.accepted_at, 'started_at', t.started_at,
        'customer', o.customer, 'address', o.address, 'district', o.district, 'city', o.city,
        'latitude', t.delivery_latitude, 'longitude', t.delivery_longitude,
        'date', o.date
      ) ORDER BY t.route_group_id, t.route_position)
      FROM public.delivery_tracking t JOIN public.orders o ON o.id = t.order_id AND o.store_id = t.store_id
      WHERE t.store_id = _store_id AND t.route_group_id IS NOT NULL AND t.scheduled_for = _route_date
    ), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION zappfy_route_private.planner(uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zappfy_route_private.planner(uuid,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.delivery_route_planner(_store_id uuid, _route_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT zappfy_route_private.planner(_store_id, _route_date);
$$;
REVOKE ALL ON FUNCTION public.delivery_route_planner(uuid,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delivery_route_planner(uuid,date) TO authenticated;

CREATE OR REPLACE FUNCTION zappfy_route_private.save_route(
  _store_id uuid, _order_ids uuid[], _courier_id uuid, _scheduled_for date, _route_name text, _existing_group_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  group_id uuid := COALESCE(_existing_group_id, gen_random_uuid());
  order_key uuid;
  track public.delivery_tracking;
  ord public.orders;
  route_date date := _scheduled_for;
  label text := btrim(_route_name);
  route_count int := cardinality(_order_ids);
  position int;
  saved_count int;
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_store(_store_id) THEN RAISE EXCEPTION 'Acesso negado'; END IF;
  IF route_date IS NULL OR route_date < (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Selecione hoje ou uma data futura';
  END IF;
  IF label IS NULL OR length(label) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Informe um nome válido para a rota'; END IF;
  IF route_count IS NULL OR route_count NOT BETWEEN 1 AND 100
    OR (SELECT count(DISTINCT x) FROM unnest(_order_ids) x) <> route_count THEN
    RAISE EXCEPTION 'Selecione de 1 a 100 pedidos distintos';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.couriers WHERE id = _courier_id AND store_id = _store_id AND active) THEN
    RAISE EXCEPTION 'Motoboy ativo não encontrado';
  END IF;

  -- Serializa planejamentos da mesma loja e bloqueia pedidos e rastreios antes de revalidar.
  PERFORM pg_advisory_xact_lock(hashtextextended(_store_id::text, 421));
  IF _existing_group_id IS NOT NULL THEN
    PERFORM 1 FROM public.delivery_tracking
    WHERE store_id = _store_id AND route_group_id = _existing_group_id ORDER BY id FOR UPDATE;
    SELECT count(*) INTO saved_count FROM public.delivery_tracking
    WHERE store_id = _store_id AND route_group_id = _existing_group_id;
    IF saved_count = 0 OR saved_count <> route_count OR EXISTS (
      SELECT 1 FROM public.delivery_tracking WHERE store_id = _store_id AND route_group_id = _existing_group_id
        AND NOT (order_id = ANY(_order_ids))
    ) THEN RAISE EXCEPTION 'A rota foi alterada. Atualize antes de editar'; END IF;
  END IF;

  FOREACH order_key IN ARRAY _order_ids LOOP
    SELECT * INTO ord FROM public.orders WHERE id = order_key AND store_id = _store_id FOR UPDATE;
    IF NOT FOUND OR ord.status NOT IN ('aguardando','pago') OR COALESCE(ord.shipping_queue,false) THEN
      RAISE EXCEPTION 'Um pedido não está mais disponível para roteirização. Atualize a lista';
    END IF;
    SELECT * INTO track FROM public.delivery_tracking
    WHERE order_id = order_key AND store_id = _store_id ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      IF COALESCE(track.operation_type,'delivery') <> 'delivery'
        OR track.status NOT IN ('aguardando_motoboy','preparando') OR track.accepted_at IS NOT NULL OR track.started_at IS NOT NULL
        OR (_existing_group_id IS NULL AND (track.courier_id IS NOT NULL OR track.route_group_id IS NOT NULL))
        OR (_existing_group_id IS NOT NULL AND track.route_group_id IS DISTINCT FROM _existing_group_id)
      THEN RAISE EXCEPTION 'Um pedido já está atribuído, iniciado ou em pós-venda. Atualize a lista'; END IF;
    ELSIF _existing_group_id IS NOT NULL THEN RAISE EXCEPTION 'Pedido não pertence mais à rota';
    END IF;
  END LOOP;

  -- Remove as posições antigas para permitir reordenar sem violar a restrição de unicidade.
  IF _existing_group_id IS NOT NULL THEN
    UPDATE public.delivery_tracking SET route_group_id = NULL, route_name = NULL, route_position = NULL
    WHERE store_id = _store_id AND route_group_id = _existing_group_id;
  END IF;
  -- Reutiliza o fluxo oficial (eventos, agendamento e reserva/estorno do estoque móvel).
  PERFORM public.assign_orders_to_courier_scheduled(_store_id, _order_ids, _courier_id, route_date);

  FOR position IN 1..route_count LOOP
    order_key := _order_ids[position];
    SELECT * INTO track FROM public.delivery_tracking
    WHERE order_id = order_key AND store_id = _store_id ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND OR track.courier_id IS DISTINCT FROM _courier_id OR track.scheduled_for IS DISTINCT FROM route_date
      OR COALESCE(track.operation_type,'delivery') <> 'delivery' THEN
      RAISE EXCEPTION 'Não foi possível atribuir todos os pedidos';
    END IF;
    UPDATE public.delivery_tracking SET route_group_id = group_id, route_name = label, route_position = position
    WHERE id = track.id;
  END LOOP;
  RETURN jsonb_build_object('route_group_id',group_id,'count',route_count);
END;
$$;
REVOKE ALL ON FUNCTION zappfy_route_private.save_route(uuid,uuid[],uuid,date,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zappfy_route_private.save_route(uuid,uuid[],uuid,date,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_delivery_route(
  _store_id uuid, _order_ids uuid[], _courier_id uuid, _scheduled_for date, _route_name text, _existing_group_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT zappfy_route_private.save_route(_store_id, _order_ids, _courier_id, _scheduled_for, _route_name, _existing_group_id);
$$;
REVOKE ALL ON FUNCTION public.save_delivery_route(uuid,uuid[],uuid,date,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_delivery_route(uuid,uuid[],uuid,date,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_my_delivery_load(_session text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c public.couriers;
BEGIN
  c := public._resolve_courier_session(_session);

  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'tracking_code', t.tracking_code,
        'courier_token', t.courier_token,
        'status', t.status,
        'scheduled_for', t.scheduled_for,
        'route_group_id', t.route_group_id,
        'route_name', t.route_name,
        'route_position', t.route_position,
        'created_at', t.created_at,
        'assigned_at', t.assigned_at,
        'accepted_at', t.accepted_at,
        'started_at', t.started_at,
        'completed_at', t.completed_at,
        'failure_reason', t.failure_reason,
        'notes', t.completion_notes,
        'delivery_latitude', t.delivery_latitude,
        'delivery_longitude', t.delivery_longitude,
        'delivery_geocoded_address', t.delivery_geocoded_address,
        'delivery_geocoding_status', t.delivery_geocoding_status,
        'operation_type', COALESCE(t.operation_type,'delivery'),
        'return_id', t.return_id,
        'return_info', CASE
          WHEN r.id IS NULL THEN NULL
          ELSE jsonb_build_object(
            'id', r.id,
            'resolution_type', r.resolution_type,
            'product_id', r.product_id,
            'product_name', r.product_name,
            'new_product_id', r.new_product_id,
            'new_product_name', r.new_product_name,
            'quantity', r.quantity,
            'reason', r.reason,
            'notes', r.notes
          )
        END,
        'order', jsonb_build_object(
          'id', o.id,
          'customer', o.customer,
          'phone', o.phone,
          'address', o.address,
          'district', o.district,
          'city', o.city,
          'total', o.total,
          'payment', o.payment,
          'items', o.items,
          'notes', o.notes
        )
      )
      ORDER BY
        CASE WHEN t.status IN ('saiu_para_entrega','chegando') THEN 0 ELSE 1 END,
        t.scheduled_for ASC,
        t.route_group_id NULLS LAST,
        t.route_position NULLS LAST,
        COALESCE(t.assigned_at, t.created_at) DESC
    )
    FROM public.delivery_tracking t
    JOIN public.orders o ON o.id = t.order_id
    LEFT JOIN public.returns r ON r.id = t.return_id
    WHERE t.courier_id = c.id
      AND t.store_id = c.store_id
      AND t.status <> 'cancelado'
  ), '[]'::jsonb);
END;
$function$
;
