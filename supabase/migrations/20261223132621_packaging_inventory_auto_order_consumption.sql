
-- Packaging is separate from sellable stock. No backfill of historical orders.
CREATE SCHEMA IF NOT EXISTS zappfy_packaging_private;
REVOKE ALL ON SCHEMA zappfy_packaging_private FROM PUBLIC, anon, authenticated;

CREATE TABLE public.packaging_supplies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  stock bigint NOT NULL DEFAULT 0,
  min_stock integer NOT NULL DEFAULT 0 CHECK (min_stock BETWEEN 0 AND 10000000),
  unit_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  supplier text NOT NULL DEFAULT '' CHECK (length(supplier) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, id)
);
CREATE UNIQUE INDEX packaging_products_store_id_key ON public.products(store_id,id);
CREATE TABLE public.packaging_product_links (
  store_id uuid NOT NULL,
  product_id uuid NOT NULL,
  packaging_id uuid NOT NULL,
  units_per_product integer NOT NULL DEFAULT 1 CHECK (units_per_product BETWEEN 1 AND 1000),
  PRIMARY KEY (store_id, product_id, packaging_id),
  FOREIGN KEY (store_id, product_id) REFERENCES public.products(store_id,id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, packaging_id) REFERENCES public.packaging_supplies(store_id,id) ON DELETE CASCADE
);
CREATE INDEX packaging_links_supply_idx ON public.packaging_product_links(store_id,packaging_id);
CREATE TABLE public.packaging_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  packaging_id uuid NOT NULL,
  order_id uuid,
  quantity_delta bigint NOT NULL CHECK (quantity_delta <> 0),
  balance_after bigint NOT NULL,
  reason text NOT NULL CHECK (reason IN ('inicial','entrada','avaria','ajuste','pedido','estorno_pedido')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes)<=300),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, packaging_id) REFERENCES public.packaging_supplies(store_id,id) ON DELETE CASCADE
);
CREATE INDEX packaging_movements_store_date_idx ON public.packaging_movements(store_id,created_at DESC);
CREATE INDEX packaging_movements_supply_idx ON public.packaging_movements(store_id,packaging_id);
CREATE TABLE zappfy_packaging_private.order_allocations (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  rates jsonb NOT NULL DEFAULT '{}',
  item_quantities jsonb NOT NULL DEFAULT '{}',
  consumed jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX packaging_allocations_store_idx ON zappfy_packaging_private.order_allocations(store_id);
ALTER TABLE zappfy_packaging_private.order_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON zappfy_packaging_private.order_allocations FROM PUBLIC, anon, authenticated;

ALTER TABLE public.packaging_supplies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packaging_product_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packaging_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.packaging_supplies,public.packaging_product_links,public.packaging_movements FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.packaging_supplies,public.packaging_product_links,public.packaging_movements TO authenticated;
GRANT INSERT (store_id,name,stock,min_stock,unit_cost,supplier), UPDATE (name,min_stock,unit_cost,supplier)
  ON public.packaging_supplies TO authenticated;
GRANT INSERT (store_id,product_id,packaging_id,units_per_product), UPDATE (units_per_product),
  DELETE ON public.packaging_product_links TO authenticated;

CREATE POLICY packaging_supply_owner_read ON public.packaging_supplies FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())));
CREATE POLICY packaging_supply_owner_insert ON public.packaging_supplies FOR INSERT TO authenticated
  WITH CHECK (stock BETWEEN 0 AND 10000000 AND EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())));
CREATE POLICY packaging_supply_owner_update ON public.packaging_supplies FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())));
CREATE POLICY packaging_links_owner ON public.packaging_product_links FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())));
CREATE POLICY packaging_movements_owner_read ON public.packaging_movements FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stores s WHERE s.id=store_id AND s.owner_id=(SELECT auth.uid())));

-- Initial balance is recorded atomically with the supply creation.
CREATE FUNCTION zappfy_packaging_private.log_initial_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF NEW.stock > 0 THEN
    INSERT INTO public.packaging_movements(store_id,packaging_id,quantity_delta,balance_after,reason)
    VALUES (NEW.store_id,NEW.id,NEW.stock,NEW.stock,'inicial');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION zappfy_packaging_private.log_initial_balance() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER packaging_initial_balance AFTER INSERT ON public.packaging_supplies
  FOR EACH ROW EXECUTE FUNCTION zappfy_packaging_private.log_initial_balance();

-- The exposed RPC delegates to an owner-checked private function. Direct balance writes
-- and forged movements are denied by column grants and RLS.
CREATE FUNCTION zappfy_packaging_private.adjust_stock(_store_id uuid,_packaging_id uuid,_delta integer,_reason text,_notes text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE balance bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.id=_store_id AND s.owner_id=auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para movimentar embalagens';
  END IF;
  IF _delta IS NULL OR _delta=0 OR abs(_delta::bigint)>10000000 OR _reason IS NULL OR _reason NOT IN ('entrada','avaria','ajuste')
    OR (_reason='entrada' AND _delta<0) OR (_reason='avaria' AND _delta>0) THEN
    RAISE EXCEPTION 'Movimentação inválida';
  END IF;
  UPDATE public.packaging_supplies SET stock=stock+_delta
    WHERE id=_packaging_id AND store_id=_store_id RETURNING stock INTO balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Embalagem não encontrada'; END IF;
  INSERT INTO public.packaging_movements(store_id,packaging_id,quantity_delta,balance_after,reason,notes)
    VALUES (_store_id,_packaging_id,_delta,balance,_reason,left(coalesce(_notes,''),300));
  RETURN balance;
END;
$$;
REVOKE ALL ON FUNCTION zappfy_packaging_private.adjust_stock(uuid,uuid,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA zappfy_packaging_private TO authenticated;
GRANT EXECUTE ON FUNCTION zappfy_packaging_private.adjust_stock(uuid,uuid,integer,text,text) TO authenticated;
CREATE FUNCTION public.packaging_adjust_stock(_store_id uuid,_packaging_id uuid,_delta integer,_reason text,_notes text DEFAULT '')
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT zappfy_packaging_private.adjust_stock(_store_id,_packaging_id,_delta,_reason,_notes) $$;
REVOKE ALL ON FUNCTION public.packaging_adjust_stock(uuid,uuid,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.packaging_adjust_stock(uuid,uuid,integer,text,text) TO authenticated;

CREATE FUNCTION public.packaging_usage_30d(_store_id uuid)
RETURNS TABLE(packaging_id uuid,used bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
  SELECT m.packaging_id, greatest(0, -sum(m.quantity_delta))::bigint
  FROM public.packaging_movements m WHERE m.store_id=_store_id
    AND m.created_at >= now()-interval '30 days' AND m.order_id IS NOT NULL
  GROUP BY m.packaging_id
$$;
REVOKE ALL ON FUNCTION public.packaging_usage_30d(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.packaging_usage_30d(uuid) TO authenticated;

-- Normalize duplicate product lines and ignore malformed legacy lines safely.
CREATE FUNCTION zappfy_packaging_private.item_qty(_items jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=''
AS $$
 SELECT coalesce(jsonb_object_agg(pid,qty),'{}'::jsonb)
 FROM (
   SELECT lower(el->>'productId') AS pid, sum(
     CASE WHEN coalesce(el->>'qty','') ~ '^[0-9]{1,7}([.]0+)?$' THEN
       CASE WHEN (el->>'qty')::numeric BETWEEN 1 AND 1000000 THEN ((el->>'qty')::numeric)::bigint ELSE 0 END
     ELSE 0 END
   )::bigint AS qty
   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_items)='array' THEN _items ELSE '[]'::jsonb END) el
   WHERE coalesce(el->>'productId','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   GROUP BY 1
 ) a WHERE qty>0
$$;
REVOKE ALL ON FUNCTION zappfy_packaging_private.item_qty(jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION zappfy_packaging_private.sync_order_packaging()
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
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.packaging_id,'units',l.units_per_product)),'[]'::jsonb)
      INTO item_rates FROM public.packaging_product_links l
      WHERE l.store_id=sid AND l.product_id=item.key::uuid;
      v_rates:=v_rates || jsonb_build_object(item.key,item_rates);
    END LOOP;
    IF lower(coalesce(NEW.status,'')) NOT IN ('cancelado','cancelada','cancelled','canceled') THEN
      SELECT coalesce(jsonb_object_agg(id,amount),'{}'::jsonb) INTO desired
      FROM (
        SELECT j->>'id' AS id, sum((q.value::bigint)*(j->>'units')::bigint)::bigint AS amount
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
REVOKE ALL ON FUNCTION zappfy_packaging_private.sync_order_packaging() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER packaging_order_insert AFTER INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION zappfy_packaging_private.sync_order_packaging();
CREATE TRIGGER packaging_order_update AFTER UPDATE OF items,status,store_id,user_id ON public.orders
  FOR EACH ROW WHEN (OLD.items IS DISTINCT FROM NEW.items OR OLD.status IS DISTINCT FROM NEW.status OR OLD.store_id IS DISTINCT FROM NEW.store_id OR OLD.user_id IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION zappfy_packaging_private.sync_order_packaging();
CREATE TRIGGER packaging_order_delete BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION zappfy_packaging_private.sync_order_packaging();
