CREATE OR REPLACE FUNCTION zappfy_route_private.planner_for_period(_store_id uuid, _route_date date, _order_from date, _order_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_store(_store_id) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;
  IF _route_date IS NULL THEN RAISE EXCEPTION 'Informe a data da rota'; END IF;
  IF _order_from IS NULL OR _order_to IS NULL OR _order_from > _order_to THEN
    RAISE EXCEPTION 'Informe um período válido de pedidos';
  END IF;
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
        AND o.date >= (_order_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
        AND o.date < ((_order_to + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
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
REVOKE ALL ON FUNCTION zappfy_route_private.planner_for_period(uuid,date,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zappfy_route_private.planner_for_period(uuid,date,date,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.delivery_route_planner_for_period(_store_id uuid, _route_date date, _order_from date, _order_to date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT zappfy_route_private.planner_for_period(_store_id, _route_date, _order_from, _order_to);
$$;
REVOKE ALL ON FUNCTION public.delivery_route_planner_for_period(uuid,date,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delivery_route_planner_for_period(uuid,date,date,date) TO authenticated;


-- The transaction covers every route: either all assignments succeed, or none do.
-- This wrapper is invoker-only; the existing per-route function performs tenant,
-- courier, order/status, stock and concurrency checks for each individual assignment.
CREATE OR REPLACE FUNCTION public.save_delivery_routes_batch(
  _store_id uuid, _scheduled_for date, _order_from date, _order_to date, _routes jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  entry jsonb;
  ids uuid[];
  all_ids uuid[] := '{}'::uuid[];
  courier_key uuid;
  seen_couriers uuid[] := '{}'::uuid[];
  label text;
  eligible uuid[];
  result jsonb := '[]'::jsonb;
  item_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Acesso negado'; END IF;
  IF _scheduled_for IS NULL OR _scheduled_for < (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Escolha hoje ou uma data futura para as entregas';
  END IF;
  IF jsonb_typeof(_routes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Rotas inválidas'; END IF;
  IF jsonb_array_length(_routes) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Selecione de 1 a 20 entregadores'; END IF;
  -- Revalidates the order-date filter server-side before accepting a plan.
  SELECT COALESCE(array_agg((x->>'id')::uuid), '{}'::uuid[]) INTO eligible
  FROM jsonb_array_elements(public.delivery_route_planner_for_period(_store_id, _scheduled_for, _order_from, _order_to)->'pending') x;
  FOR entry IN SELECT value FROM jsonb_array_elements(_routes) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'order_ids') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Rota inválida';
    END IF;
    courier_key := (entry->>'courier_id')::uuid;
    label := btrim(entry->>'name');
    IF courier_key IS NULL OR courier_key = ANY(seen_couriers) THEN RAISE EXCEPTION 'Cada rota deve ter um entregador diferente'; END IF;
    IF label IS NULL OR length(label) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Informe um nome válido para a rota'; END IF;
    SELECT array_agg(value::uuid ORDER BY ord) INTO ids FROM jsonb_array_elements_text(entry->'order_ids') WITH ORDINALITY x(value,ord);
    item_count := COALESCE(cardinality(ids),0);
    IF item_count NOT BETWEEN 1 AND 100 OR
      (SELECT count(DISTINCT x) FROM unnest(ids) x) <> item_count OR
      ids && all_ids THEN RAISE EXCEPTION 'Há pedidos duplicados ou uma rota sem pedidos'; END IF;
    IF NOT (ids <@ eligible) THEN RAISE EXCEPTION 'Um pedido não está mais disponível no período selecionado. Atualize o planejamento'; END IF;
    all_ids := all_ids || ids;
    seen_couriers := seen_couriers || courier_key;
  END LOOP;
  IF cardinality(all_ids) > 500 THEN RAISE EXCEPTION 'Planeje no máximo 500 pedidos por vez'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(_routes) LOOP
    SELECT array_agg(value::uuid ORDER BY ord) INTO ids FROM jsonb_array_elements_text(entry->'order_ids') WITH ORDINALITY x(value,ord);
    result := result || jsonb_build_array(public.save_delivery_route(
      _store_id, ids, (entry->>'courier_id')::uuid, _scheduled_for, btrim(entry->>'name'), NULL
    ));
  END LOOP;
  RETURN jsonb_build_object('routes',result,'count',cardinality(all_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.save_delivery_routes_batch(uuid,date,date,date,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_delivery_routes_batch(uuid,date,date,date,jsonb) TO authenticated;
