-- Reserve replacement units at registration, instead of relying on browser stock writes.
-- Existing returns are intentionally NOT backfilled: they may have been deducted manually.
alter table public.returns
  add column replacement_stock_managed boolean not null default false,
  add column replacement_stock_product_id uuid,
  add column replacement_stock_quantity integer not null default 0,
  add column replacement_stock_finalized boolean not null default false,
  add constraint returns_replacement_stock_quantity_check check (
    (replacement_stock_quantity=0 and replacement_stock_product_id is null) or
    (replacement_stock_quantity>0 and replacement_stock_product_id is not null)
  );
alter table public.returns alter column replacement_stock_managed set default true;

create schema if not exists zappfy_private;
revoke all on schema zappfy_private from public,anon,authenticated;

create function zappfy_private.sync_return_replacement_stock()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  sid uuid;
  previous_product uuid;
  previous_qty integer:=0;
  next_product uuid;
  next_qty integer:=0;
  previous_finalized boolean:=false;
  active_delivery boolean:=false;
  restock_original boolean:=false;
  prior_restocked boolean:=false;
  exchange boolean:=false;
  product_label text;
  available integer;
  required_qty integer;
begin
  if tg_op='DELETE' then
    if not old.replacement_stock_managed or old.replacement_stock_quantity=0 then return old; end if;
    if old.replacement_stock_finalized or old.status='resolvido' or old.courier_status='completed' then
      -- Deleting the history of a completed exchange does not put the delivered item back.
      return old;
    end if;
    if old.courier_status not in ('not_assigned','cancelled','canceled','cancelado')
       or exists(select 1 from public.delivery_tracking d where d.return_id=old.id and d.status not in ('cancelado','devolvido','entregue')) then
      raise exception 'Não exclua uma troca enviada ao motoboy antes de cancelar o envio.';
    end if;
    sid:=coalesce(old.store_id,old.user_id);
    if not public.team_has_permission(sid,'returns') then raise exception 'Acesso negado ao estoque da loja'; end if;
    update public.products p set stock=p.stock+old.replacement_stock_quantity
      where p.store_id=sid and p.id=old.replacement_stock_product_id;
    if not found then raise exception 'O produto reservado não está mais cadastrado no estoque da loja.'; end if;
    return old;
  end if;

  if tg_op='INSERT' then
    new.replacement_stock_managed:=true;
  else
    previous_product:=old.replacement_stock_product_id;
    previous_qty:=old.replacement_stock_quantity;
    previous_finalized:=old.replacement_stock_finalized or (old.replacement_stock_quantity>0 and (old.status='resolvido' or old.courier_status='completed'));
    prior_restocked:=old.restocked;
    new.replacement_stock_managed:=old.replacement_stock_managed or new.replacement_stock_managed;
    if not old.replacement_stock_managed and new.replacement_stock_managed and (old.status='resolvido' or old.courier_status='completed') then
      raise exception 'Trocas antigas concluídas não recebem baixa automática.';
    end if;
    if old.restocked and old.replacement_stock_managed and (old.product_id is distinct from new.product_id or old.quantity is distinct from new.quantity) then
      raise exception 'O produto devolvido já voltou ao estoque; não altere sua quantidade ou vínculo.';
    end if;
    if previous_qty>0 and coalesce(new.store_id,new.user_id) is distinct from coalesce(old.store_id,old.user_id) then
      raise exception 'Não é possível mover uma troca com baixa de estoque para outra loja.';
    end if;
  end if;

  -- The applied quantity and product are controlled only by this trigger.
  new.replacement_stock_product_id:=previous_product;
  new.replacement_stock_quantity:=previous_qty;
  new.replacement_stock_finalized:=previous_finalized;
  if not new.replacement_stock_managed then return new; end if;

  sid:=coalesce(new.store_id,new.user_id);
  exchange:=new.type='cliente' and new.resolution_type in ('exchange_same','exchange_other');
  if exchange then
    next_product:=case when new.resolution_type='exchange_same' then new.product_id else new.new_product_id end;
    next_qty:=new.quantity;
    if next_product is null then raise exception 'Selecione o produto que será entregue no cadastro de estoque.'; end if;
    if new.resolution_type='exchange_other' and next_product=new.product_id then
      raise exception 'Escolha outro produto do estoque ou use a opção Troca pelo mesmo produto.';
    end if;
    if next_qty is null or next_qty<=0 then raise exception 'Informe uma quantidade válida para a troca.'; end if;
    new.new_product_id:=next_product;
  end if;

  if tg_op='UPDATE' and previous_qty>0 and (previous_product is distinct from next_product or previous_qty is distinct from next_qty) then
    active_delivery:=old.courier_status not in ('not_assigned','cancelled','canceled','cancelado')
      or exists(select 1 from public.delivery_tracking d where d.return_id=old.id and d.status not in ('cancelado','devolvido','entregue'));
    if previous_finalized or active_delivery then
      raise exception 'O produto e a quantidade de uma troca enviada ou concluída não podem ser alterados.';
    end if;
  end if;
  -- Only an explicitly returned-to-stock item is reusable. A defective item is NOT
  -- returned automatically when the replacement is reserved or delivered.
  restock_original:=exchange and new.status='devolvido_estoque' and not prior_restocked;
  if exchange then new.restocked:=prior_restocked; end if;

  -- Courier status changes, focus refreshes and edits to notes do not touch stock.
  if previous_product is not distinct from next_product and previous_qty=next_qty and not restock_original then
    if exchange and tg_op='UPDATE' then new.new_product_name:=old.new_product_name; end if;
    new.replacement_stock_finalized:=previous_finalized or (next_qty>0 and (new.status='resolvido' or new.courier_status='completed'));
    return new;
  end if;

  if not public.team_has_permission(sid,'returns') then raise exception 'Acesso negado ao estoque da loja'; end if;
  -- Lock products in a stable order. All changes and the return row commit or roll back together.
  perform p.id from public.products p where p.store_id=sid
    and p.id in (previous_product,next_product,case when restock_original then new.product_id end)
    order by p.id for update;

  if next_qty>0 then
    select p.name,p.stock into product_label,available from public.products p where p.store_id=sid and p.id=next_product;
    if not found then raise exception 'O produto de substituição não pertence ao estoque desta loja.'; end if;
    required_qty:=next_qty-case when next_product=previous_product then previous_qty else 0 end;
    if required_qty>0 and available<required_qty then
      raise exception 'Estoque insuficiente para %: disponível %, necessário %.',product_label,available,required_qty;
    end if;
    new.new_product_name:=product_label;
  end if;

  if previous_qty>0 then
    update public.products p set stock=p.stock+previous_qty where p.store_id=sid and p.id=previous_product;
    if not found then raise exception 'O produto reservado não está mais cadastrado no estoque da loja.'; end if;
  end if;
  if next_qty>0 then
    update public.products p set stock=p.stock-next_qty where p.store_id=sid and p.id=next_product;
  end if;
  if restock_original and new.product_id is not null then
    update public.products p set stock=p.stock+new.quantity where p.store_id=sid and p.id=new.product_id;
    if not found then raise exception 'O produto devolvido não pertence ao estoque desta loja.'; end if;
    new.restocked:=true;
  end if;
  new.replacement_stock_product_id:=next_product;
  new.replacement_stock_quantity:=next_qty;
  new.replacement_stock_finalized:=previous_finalized or (next_qty>0 and (new.status='resolvido' or new.courier_status='completed'));
  return new;
end;
$$;
revoke all on function zappfy_private.sync_return_replacement_stock() from public,anon,authenticated;
create trigger trg_a_return_replacement_stock before insert or update or delete on public.returns
for each row execute function zappfy_private.sync_return_replacement_stock();

-- Returns-only employees need the inventory selector; keep existing price/cost masking.
CREATE OR REPLACE FUNCTION public.team_store_snapshot(_store_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  access jsonb;
  owner_id_value uuid;
  can_orders boolean;
  can_inventory boolean;
  can_finance boolean;
  can_ads boolean;
  can_checkout boolean;
  can_settings boolean;
  can_couriers boolean;
  can_tracking boolean;
  products_json jsonb := '[]'::jsonb;
  orders_json jsonb := '[]'::jsonb;
  expenses_json jsonb := '[]'::jsonb;
  ads_json jsonb := '[]'::jsonb;
  movements_json jsonb := '[]'::jsonb;
  settings_json jsonb := NULL;
  s public.settings;
BEGIN
  access := public.get_my_store_access(_store_id);
  IF access IS NULL THEN
    RAISE EXCEPTION 'Acesso negado à loja';
  END IF;

  owner_id_value := (access->>'owner_id')::uuid;
  can_orders := public.team_has_permission(_store_id, 'orders');
  can_inventory := public.team_has_permission(_store_id, 'inventory');
  can_finance := public.team_has_permission(_store_id, 'finance');
  can_ads := public.team_has_permission(_store_id, 'ads');
  can_checkout := public.team_has_permission(_store_id, 'checkout');
  can_settings := public.team_has_permission(_store_id, 'settings');
  can_couriers := public.team_has_permission(_store_id, 'couriers');
  can_tracking := public.team_has_permission(_store_id, 'tracking');

  IF can_orders OR can_inventory OR can_checkout OR public.team_has_permission(_store_id, 'returns') THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'category', COALESCE(p.category, ''),
      'cost', CASE WHEN can_finance THEN COALESCE(p.cost, 0) ELSE 0 END,
      'price', CASE WHEN can_orders OR can_checkout OR can_finance THEN COALESCE(p.price, 0) ELSE 0 END,
      'stock', COALESCE(p.stock, 0),
      'min_stock', COALESCE(p.min_stock, 0),
      'description', p.description,
      'image_url',
        CASE
          WHEN p.image_url IS NOT NULL AND p.image_url <> ''
            THEN '/api/public/product-image/' || p.id::text
          ELSE NULL
        END
    ) ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO products_json
    FROM public.products p
    WHERE p.store_id = _store_id;
  END IF;

  IF can_orders THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'customer', o.customer,
      'phone', o.phone,
      'address', o.address,
      'district', o.district,
      'city', o.city,
      'items', COALESCE((
        SELECT jsonb_agg(
          (item - 'cost') || jsonb_build_object(
            'cost',
            CASE
              WHEN can_finance
                AND COALESCE(item->>'cost','') ~ '^-?[0-9]+([.][0-9]+)?$'
                THEN (item->>'cost')::numeric
              ELSE 0
            END
          )
        )
        FROM jsonb_array_elements(COALESCE(o.items, '[]'::jsonb)) item
      ), '[]'::jsonb),
      'total', o.total,
      'payment', o.payment,
      'status', o.status,
      'notes', o.notes,
      'date', o.date
    ) ORDER BY o.date DESC), '[]'::jsonb)
    INTO orders_json
    FROM public.orders o
    WHERE o.store_id = _store_id;
  END IF;

  IF can_finance THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', e.id,
      'description', e.description,
      'category', e.category,
      'amount', e.amount,
      'date', e.date,
      'profit_scope', COALESCE(e.profit_scope, 'day')
    ) ORDER BY e.date DESC), '[]'::jsonb)
    INTO expenses_json
    FROM public.expenses e
    WHERE e.store_id = _store_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', sm.id,
      'product_id', sm.product_id,
      'product_name', sm.product_name,
      'purchase_order_id', sm.purchase_order_id,
      'type', sm.type,
      'quantity', sm.quantity,
      'unit_cost', sm.unit_cost,
      'total', sm.total,
      'supplier_name', sm.supplier_name,
      'payment_method', sm.payment_method,
      'notes', sm.notes,
      'occurred_at', sm.occurred_at,
      'created_at', sm.created_at
    ) ORDER BY sm.occurred_at DESC), '[]'::jsonb)
    INTO movements_json
    FROM public.stock_movements sm
    WHERE sm.store_id = _store_id;
  ELSIF can_inventory THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', sm.id,
      'product_id', sm.product_id,
      'product_name', sm.product_name,
      'purchase_order_id', sm.purchase_order_id,
      'type', sm.type,
      'quantity', sm.quantity,
      'unit_cost', 0,
      'total', 0,
      'supplier_name', sm.supplier_name,
      'payment_method', sm.payment_method,
      'notes', sm.notes,
      'occurred_at', sm.occurred_at,
      'created_at', sm.created_at
    ) ORDER BY sm.occurred_at DESC), '[]'::jsonb)
    INTO movements_json
    FROM public.stock_movements sm
    WHERE sm.store_id = _store_id;
  END IF;

  IF can_ads THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'date', a.date,
      'invested', a.invested,
      'purchases', a.purchases,
      'revenue', a.revenue
    ) ORDER BY a.date ASC), '[]'::jsonb)
    INTO ads_json
    FROM public.ads a
    WHERE a.user_id = owner_id_value;
  END IF;

  IF can_checkout OR can_settings OR can_orders OR can_couriers OR can_tracking THEN
    SELECT * INTO s
    FROM public.settings
    WHERE store_id = _store_id
    LIMIT 1;

    IF s.store_id IS NOT NULL THEN
      settings_json :=
        (
          to_jsonb(s)
          - ARRAY[
            'fb_access_token','fb_ad_account_id','fb_last_sync_at','fb_last_sync_status',
            'fb_last_sync_error','fb_account_id','fb_ad_account_name','fb_currency',
            'fb_timezone_name','fb_connection_status',
            'monthly_revenue_goal','monthly_profit_goal','motoboy_fee','tax_pct',
            'card_fee_pct','platform_fee_pct','ads_tax_pct','other_fees_pct',
            'card_machine_fees','card_fee_mode',
            'motoboy_message_template','delivery_message_template',
            'customer_tracking_message_template',
            'checkout_logo_url','checkout_footer_cards_image_url'
          ]::text[]
        )
        || jsonb_build_object(
          'monthly_revenue_goal', CASE WHEN can_finance THEN COALESCE(s.monthly_revenue_goal,0) ELSE 0 END,
          'monthly_profit_goal', CASE WHEN can_finance THEN COALESCE(s.monthly_profit_goal,0) ELSE 0 END,
          'motoboy_fee', CASE WHEN can_finance THEN COALESCE(s.motoboy_fee,0) ELSE 0 END,
          'tax_pct', CASE WHEN can_finance THEN COALESCE(s.tax_pct,0) ELSE 0 END,
          'card_fee_pct', CASE WHEN can_finance THEN COALESCE(s.card_fee_pct,0) ELSE 0 END,
          'platform_fee_pct', CASE WHEN can_finance THEN COALESCE(s.platform_fee_pct,0) ELSE 0 END,
          'ads_tax_pct', CASE WHEN can_finance OR can_ads THEN COALESCE(s.ads_tax_pct,0) ELSE 0 END,
          'other_fees_pct', CASE WHEN can_finance THEN COALESCE(s.other_fees_pct,0) ELSE 0 END,
          'card_machine_fees', CASE WHEN can_finance THEN COALESCE(s.card_machine_fees,'{}'::jsonb) ELSE '{}'::jsonb END,
          'card_fee_mode', CASE WHEN can_finance THEN COALESCE(s.card_fee_mode,'passthrough') ELSE 'passthrough' END
        )
        || jsonb_build_object(
          'motoboy_message_template', CASE WHEN can_couriers THEN COALESCE(s.motoboy_message_template,'') ELSE '' END,
          'delivery_message_template', CASE WHEN can_couriers THEN COALESCE(s.delivery_message_template,'') ELSE '' END,
          'customer_tracking_message_template', CASE WHEN can_tracking THEN COALESCE(s.customer_tracking_message_template,'') ELSE '' END,
          'checkout_logo_url',
            CASE
              WHEN COALESCE(s.checkout_logo_url,'') <> '' AND COALESCE(s.slug,'') <> ''
                THEN '/api/public/store-asset/' || s.slug || '/logo'
              ELSE NULL
            END,
          'checkout_footer_cards_image_url',
            CASE
              WHEN COALESCE(s.checkout_footer_cards_image_url,'') <> '' AND COALESCE(s.slug,'') <> ''
                THEN '/api/public/store-asset/' || s.slug || '/cards'
              ELSE NULL
            END
        );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'access', access,
    'products', products_json,
    'orders', orders_json,
    'expenses', expenses_json,
    'ads', ads_json,
    'stock_movements', movements_json,
    'settings', settings_json
  );
END;
$function$
;
