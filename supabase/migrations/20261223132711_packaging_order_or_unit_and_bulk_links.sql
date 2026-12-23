-- Default to one package per order/type; optionally use one per product unit.
ALTER TABLE public.packaging_supplies ADD COLUMN consumption_mode text NOT NULL DEFAULT 'per_order'
  CHECK(consumption_mode IN ('per_order','per_unit'));
GRANT INSERT(consumption_mode), UPDATE(consumption_mode) ON public.packaging_supplies TO authenticated;
CREATE OR REPLACE FUNCTION zappfy_packaging_private.sync_order_packaging()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  sid uuid; oid uuid;
  marker zappfy_packaging_private.order_allocations;
  qty jsonb; v_rates jsonb; desired jsonb:='{}'; previous jsonb:='{}';
  item record; target record; item_rates jsonb; balance bigint;
BEGIN
  IF TG_OP='INSERT' THEN
    sid:=NEW.store_id; oid:=NEW.id;
    -- All legitimate owner/team/checkout orders use the store owner's user_id.
    -- Never let a mismatched order row manipulate another tenant's stock.
    IF NOT EXISTS(SELECT 1 FROM public.stores s WHERE s.id=sid AND s.owner_id=NEW.user_id)
       OR NOT EXISTS(SELECT 1 FROM public.packaging_supplies p WHERE p.store_id=sid) THEN RETURN NEW; END IF;
    qty:=zappfy_packaging_private.item_qty(NEW.items);
    v_rates:='{}';
  ELSE
    sid:=OLD.store_id; oid:=OLD.id;
    SELECT * INTO marker FROM zappfy_packaging_private.order_allocations
      WHERE order_id=oid AND store_id=sid FOR UPDATE;
    IF NOT FOUND THEN
      IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
    END IF;
    previous:=marker.consumed;
    v_rates:=marker.rates;
    qty:=marker.item_quantities;
    IF TG_OP='UPDATE' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Não é possível transferir pedido com baixa de embalagens';
      END IF;
      IF NEW.items IS DISTINCT FROM OLD.items THEN qty:=zappfy_packaging_private.item_qty(NEW.items); END IF;
    END IF;
  END IF;
  IF TG_OP<>'DELETE' THEN
    -- Keep the original packaging recipe for each previously seen product, even
    -- if links change later. New products added to an order use current links.
    FOR item IN SELECT key FROM jsonb_each(qty) WHERE NOT (v_rates ? key) LOOP
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.packaging_id,'units',l.units_per_product,'mode',s.consumption_mode)),'[]'::jsonb)
      INTO item_rates FROM public.packaging_product_links l
      JOIN public.packaging_supplies s ON s.id=l.packaging_id AND s.store_id=l.store_id
      WHERE l.store_id=sid AND l.product_id=item.key::uuid;
      v_rates:=v_rates || jsonb_build_object(item.key,item_rates);
    END LOOP;
    IF lower(coalesce(NEW.status,'')) NOT IN ('cancelado','cancelada','cancelled','canceled') THEN
      SELECT coalesce(jsonb_object_agg(id,amount),'{}'::jsonb) INTO desired
      FROM (
        SELECT j->>'id' AS id, (coalesce(sum((q.value::bigint)*(j->>'units')::bigint) FILTER (WHERE coalesce(j->>'mode','per_unit')='per_unit'),0) +
          coalesce(max((j->>'units')::bigint) FILTER (WHERE j->>'mode'='per_order'),0))::bigint AS amount
        FROM jsonb_each_text(qty) q CROSS JOIN LATERAL jsonb_array_elements(coalesce(v_rates->q.key,'[]'::jsonb)) j
        GROUP BY 1
      ) a;
    END IF;
  END IF;
  -- Stable lock order and atomic increments prevent double deductions and lost stock.
  -- Let balances go negative to flag shortages without blocking a new sale.
  FOR target IN
    SELECT key::uuid AS id,coalesce((previous->>key)::bigint,0)-coalesce((desired->>key)::bigint,0) AS delta
    FROM (SELECT jsonb_object_keys(previous) AS key UNION SELECT jsonb_object_keys(desired)) a
    ORDER BY 1
  LOOP
    IF target.delta=0 THEN CONTINUE; END IF;
    UPDATE public.packaging_supplies SET stock=stock+target.delta WHERE id=target.id AND store_id=sid RETURNING stock INTO balance;
    IF FOUND THEN
      INSERT INTO public.packaging_movements(store_id,packaging_id,order_id,quantity_delta,balance_after,reason)
        VALUES(sid,target.id,oid,target.delta,balance,CASE WHEN target.delta<0 THEN 'pedido' ELSE 'estorno_pedido' END);
    END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='INSERT' THEN
    INSERT INTO zappfy_packaging_private.order_allocations(order_id,store_id,rates,item_quantities,consumed)
      VALUES(oid,sid,v_rates,qty,desired);
  ELSIF v_rates IS DISTINCT FROM marker.rates OR qty IS DISTINCT FROM marker.item_quantities OR desired IS DISTINCT FROM previous THEN
    UPDATE zappfy_packaging_private.order_allocations SET rates=v_rates,item_quantities=qty,consumed=desired WHERE order_id=oid;
  END IF;
  RETURN NEW;
END;
$$;

-- Atomic bulk link operation; invoker RLS and composite foreign keys enforce store ownership.
CREATE FUNCTION public.packaging_link_products(_store_id uuid,_packaging_id uuid,_product_ids uuid[],_units integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
BEGIN
  IF _units IS NULL OR _units NOT BETWEEN 1 AND 1000 OR coalesce(cardinality(_product_ids),0) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'Selecione produtos e uma quantidade válida';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.packaging_supplies WHERE id=_packaging_id AND store_id=_store_id) THEN
    RAISE EXCEPTION 'Embalagem não encontrada ou sem permissão';
  END IF;
  INSERT INTO public.packaging_product_links(store_id,packaging_id,product_id,units_per_product)
    SELECT _store_id,_packaging_id,x,_units FROM (SELECT DISTINCT unnest(_product_ids) AS x) a
  ON CONFLICT(store_id,product_id,packaging_id) DO UPDATE SET units_per_product=excluded.units_per_product;
END;
$$;
REVOKE ALL ON FUNCTION public.packaging_link_products(uuid,uuid,uuid[],integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.packaging_link_products(uuid,uuid,uuid[],integer) TO authenticated;
