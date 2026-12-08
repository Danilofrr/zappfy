-- Carrega os dados essenciais da loja em uma unica ida ao servidor.
-- O antigo endpoint REST cortava os pedidos em 1.000 linhas, prejudicando a Dashboard e os totais.
CREATE OR REPLACE FUNCTION public.owner_store_snapshot(_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.stores s
    WHERE s.id = _store_id AND s.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Acesso negado aos dados da loja';
  END IF;

  RETURN jsonb_build_object(
    'products', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC, p.id)
      FROM (
        SELECT id,name,category,cost,price,stock,min_stock,description,image_url,created_at
        FROM public.products WHERE store_id=_store_id
      ) p
    ), '[]'::jsonb),
    'orders', COALESCE((
      SELECT jsonb_agg(to_jsonb(o) ORDER BY o.date DESC, o.id)
      FROM (
        SELECT id,customer,phone,address,district,city,items,total,payment,status,notes,date
        FROM public.orders WHERE store_id=_store_id
      ) o
    ), '[]'::jsonb),
    'expenses', COALESCE((
      SELECT jsonb_agg(to_jsonb(e) ORDER BY e.date DESC, e.id)
      FROM (
        SELECT id,description,category,amount,date,profit_scope
        FROM public.expenses WHERE store_id=_store_id
      ) e
    ), '[]'::jsonb),
    'ads', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.date ASC, a.id)
      FROM (
        SELECT id,date,invested,purchases,revenue
        FROM public.ads WHERE user_id=auth.uid()
      ) a
    ), '[]'::jsonb),
    'stock_movements', COALESCE((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.occurred_at DESC, m.id)
      FROM (
        SELECT id,product_id,product_name,purchase_order_id,type,quantity,
               unit_cost,total,supplier_name,payment_method,notes,occurred_at,created_at
        FROM public.stock_movements WHERE store_id=_store_id
      ) m
    ), '[]'::jsonb),
    'settings', (SELECT to_jsonb(s) FROM public.settings s WHERE s.store_id=_store_id LIMIT 1)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_store_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_store_snapshot(uuid) TO authenticated;