-- Store-specific optional profile. Existing stores retain the current experience.
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='settings' AND column_name='business_segment') THEN
    ALTER TABLE public.settings ADD COLUMN business_segment text;
    UPDATE public.settings SET business_segment='general' WHERE business_segment IS NULL;
    ALTER TABLE public.settings ADD CONSTRAINT settings_business_segment_check
      CHECK (business_segment IS NULL OR business_segment IN ('delivery','supermarket','clothing','barbershop','electronics','general'));
  END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name',''));
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'cliente') ON CONFLICT DO NOTHING;
  INSERT INTO public.stores (id, owner_id, name, is_default)
  VALUES (NEW.id, NEW.id, COALESCE(NEW.raw_user_meta_data->>'store_name','Minha Loja'), true)
  ON CONFLICT (id) DO NOTHING;
  -- settings + tracking defaults are inserted by trg_settings_for_new_store
  -- Presentation preference only; never used for roles or access checks.
  IF NEW.raw_user_meta_data->>'business_segment' IN ('delivery','supermarket','clothing','barbershop','electronics','general') THEN
    UPDATE public.settings
    SET business_segment = NEW.raw_user_meta_data->>'business_segment'
    WHERE store_id=NEW.id AND user_id=NEW.id AND business_segment IS NULL;
  END IF;
  RETURN NEW;
END;
$function$;


-- Preserve existing checkout security and store isolation. Only delivery catalogs
-- need the public description/category fields, and no internal product cost is added.
CREATE OR REPLACE FUNCTION public.get_public_checkout_payload(_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s public.settings;
  settings_json jsonb;
  products_json jsonb;
  clean_slug text := lower(trim(COALESCE(_slug, '')));
BEGIN
  -- Nunca escolher outra loja quando o checkout for aberto sem identificação.
  IF clean_slug = '' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO s
  FROM public.settings
  WHERE slug IS NOT NULL
    AND lower(slug) = clean_slug
  LIMIT 1;

  IF s.store_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    to_jsonb(sp)
    || jsonb_build_object(
      'business_segment', s.business_segment,
      'checkout_logo_url',
        CASE
          WHEN sp.checkout_logo_url LIKE 'data:%'
            THEN '/api/public/store-asset/' || s.slug || '/logo'
          ELSE sp.checkout_logo_url
        END,
      'checkout_footer_cards_image_url',
        CASE
          WHEN sp.checkout_footer_cards_image_url LIKE 'data:%'
            THEN '/api/public/store-asset/' || s.slug || '/cards'
          ELSE sp.checkout_footer_cards_image_url
        END
    )
  INTO settings_json
  FROM public.settings_public sp
  WHERE lower(sp.slug) = lower(s.slug)
  LIMIT 1;

  WITH mobile AS (
    SELECT ci.product_id, COALESCE(sum(ci.quantity), 0)::integer AS qty
    FROM public.courier_inventory ci
    JOIN public.couriers c
      ON c.id = ci.courier_id
     AND c.store_id = ci.store_id
     AND c.active = true
    WHERE ci.store_id = s.store_id
      AND ci.quantity > 0
    GROUP BY ci.product_id
  ),
  reservations AS (
    SELECT
      (item->>'productId')::uuid AS product_id,
      o.id AS order_id,
      sum(
        CASE
          WHEN COALESCE(item->>'inventoryReservationVersion', '') = '2'
           AND COALESCE(item->>'mobileReservedQty', '') ~ '^\d+$'
          THEN (item->>'mobileReservedQty')::integer
          ELSE 0
        END
      )::integer AS reserved_qty
    FROM public.orders o
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(o.items::jsonb, '[]'::jsonb)) item
    WHERE o.store_id = s.store_id
      AND COALESCE(o.status, '') NOT IN ('entregue', 'cancelado', 'cancelada')
      AND COALESCE(item->>'productId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    GROUP BY (item->>'productId')::uuid, o.id
  ),
  movement_balance AS (
    SELECT
      m.product_id,
      m.order_id,
      greatest(-COALESCE(sum(m.quantity_delta), 0), 0)::integer AS consumed_qty
    FROM public.courier_inventory_movements m
    WHERE m.store_id = s.store_id
      AND m.product_id IS NOT NULL
      AND m.order_id IS NOT NULL
      AND m.movement_type IN ('assigned', 'unassigned')
    GROUP BY m.product_id, m.order_id
  ),
  pending AS (
    SELECT
      r.product_id,
      COALESCE(sum(greatest(r.reserved_qty - COALESCE(m.consumed_qty, 0), 0)), 0)::integer AS qty
    FROM reservations r
    LEFT JOIN movement_balance m
      ON m.order_id = r.order_id
     AND m.product_id = r.product_id
    GROUP BY r.product_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'name', p.name,
        'category', CASE WHEN s.business_segment = 'delivery' THEN p.category ELSE NULL END,
        'description', CASE WHEN s.business_segment = 'delivery' THEN p.description ELSE NULL END,
        'price', p.price,
        'stock', greatest(COALESCE(p.stock, 0) + COALESCE(m.qty, 0) - COALESCE(pd.qty, 0), 0),
        'image_url',
          CASE
            WHEN p.image_url LIKE 'data:%'
              THEN '/api/public/product-image/' || p.id::text
            ELSE p.image_url
          END,
        'created_at', p.created_at
      )
      ORDER BY p.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO products_json
  FROM public.products p
  LEFT JOIN mobile m ON m.product_id = p.id
  LEFT JOIN pending pd ON pd.product_id = p.id
  WHERE p.store_id = s.store_id;

  RETURN jsonb_build_object(
    'settings', settings_json,
    'products', products_json
  );
END;
$function$;


-- Validate configured local delivery fees on the server without changing the legacy checkout.
CREATE OR REPLACE FUNCTION public.submit_public_order_multi(_slug text, _customer text, _phone text, _cep text, _address text, _reference text, _district text, _city text, _items jsonb, _shipping_value numeric, _total numeric, _payment text, _notes text DEFAULT ''::text, _cpf text DEFAULT ''::text, _email text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _store_id uuid;
  _owner_id uuid;
  _business_segment text;
  _shipping_options jsonb;
  _order_id uuid;
  _el jsonb;
  _product record;
  _qty integer;
  _built jsonb := '[]'::jsonb;
  _subtotal numeric := 0;
  _safe_shipping numeric;
  _safe_total numeric;
  _combined_notes text;
  _clean_notes text;
  _clean_cpf text;
  _clean_email text;
  _available integer;
  _warehouse_reserved integer;
  _mobile_reserved integer;
  _local_mobile_reserved integer;
begin
  _safe_shipping := coalesce(_shipping_value, 0);
  _clean_notes := coalesce(_notes, '');
  _clean_cpf := trim(coalesce(_cpf, ''));
  _clean_email := trim(coalesce(_email, ''));

  if coalesce(trim(_slug), '') = '' then raise exception 'Loja não informada'; end if;
  if coalesce(trim(_customer), '') = '' then raise exception 'Nome do cliente não preenchido'; end if;
  if coalesce(trim(_phone), '') = '' then raise exception 'WhatsApp inválido'; end if;
  if coalesce(trim(_address), '') = '' then raise exception 'Endereço não preenchido'; end if;
  if _safe_shipping < 0 then raise exception 'Valor de entrega inválido'; end if;
  if _payment not in ('pix', 'cartao', 'debito', 'dinheiro') then raise exception 'Forma de pagamento não selecionada'; end if;
  if _items is null or jsonb_typeof(_items) <> 'array' or jsonb_array_length(_items) = 0 then
    raise exception 'Produto inválido';
  end if;

  select s.store_id, s.user_id, s.business_segment, s.shipping_options
  into _store_id, _owner_id, _business_segment, _shipping_options
  from public.settings s
  where lower(s.slug) = lower(trim(_slug))
  limit 1;

  if _store_id is null then raise exception 'Loja não encontrada'; end if;

  -- Delivery orders use configured local delivery rates, not client-provided arbitrary values.
  if _business_segment = 'delivery' then
    if coalesce(trim(_district), '') = '' or coalesce(trim(_city), '') = '' then
      raise exception 'Informe bairro e cidade';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(_shipping_options)='array' then _shipping_options else '[]'::jsonb end) opt
      where coalesce(trim(opt->>'id'),'') <> '' and lower(opt->>'id') not in ('pac','sedex')
        and (case when coalesce(opt->>'price','') ~ '^[0-9]+([.][0-9]+)?$' then (opt->>'price')::numeric = _safe_shipping else false end)
    ) then raise exception 'Taxa de entrega inválida. Atualize o cardápio e selecione uma opção disponível.'; end if;
  end if;

  for _el in select * from jsonb_array_elements(_items)
  loop
    _qty := coalesce((_el->>'qty')::integer, 0);
    if _qty < 1 then raise exception 'Quantidade inválida'; end if;

    perform pg_advisory_xact_lock(
      hashtextextended(_store_id::text || ':' || coalesce(_el->>'productId', ''), 0)
    );

    select p.id, p.name, p.price, p.cost, p.stock
    into _product
    from public.products p
    where p.id = (_el->>'productId')::uuid
      and p.store_id = _store_id
    for update
    limit 1;

    if _product.id is null then raise exception 'Produto inválido'; end if;

    select coalesce(sum(
      case
        when b->>'productId' = _product.id::text
         and coalesce(b->>'mobileReservedQty', '') ~ '^\d+$'
        then (b->>'mobileReservedQty')::integer
        else 0
      end
    ), 0)::integer
    into _local_mobile_reserved
    from jsonb_array_elements(_built) b;

    _available := public.get_public_product_available_stock(_product.id) - _local_mobile_reserved;

    if _available < _qty then
      raise exception 'Estoque insuficiente para %', _product.name;
    end if;

    _warehouse_reserved := least(greatest(coalesce(_product.stock, 0), 0), _qty);
    _mobile_reserved := _qty - _warehouse_reserved;

    _subtotal := _subtotal + (coalesce(_product.price, 0) * _qty);

    _built := _built || jsonb_build_object(
      'productId', _product.id,
      'name', _product.name,
      'qty', _qty,
      'price', coalesce(_product.price, 0),
      'cost', coalesce(_product.cost, 0),
      'cep', coalesce(_cep, ''),
      'reference', coalesce(_reference, ''),
      'shipping', _safe_shipping,
      'cpf', _clean_cpf,
      'email', _clean_email,
      'inventoryReservationVersion', 2,
      'warehouseReservedQty', _warehouse_reserved,
      'mobileReservedQty', _mobile_reserved
    );

    if _warehouse_reserved > 0 then
      update public.products
      set stock = greatest(coalesce(stock, 0) - _warehouse_reserved, 0)
      where id = _product.id
        and store_id = _store_id;
    end if;
  end loop;

  _safe_total := round((_subtotal + _safe_shipping)::numeric, 2);
  if _safe_total <= 0 then raise exception 'Valor total inválido'; end if;

  _combined_notes := nullif(concat_ws(E'\n',
    case when _clean_cpf <> '' and _clean_notes !~* '^\s*\*?\s*(CPF|CPF/CNPJ)(\s+do\s+cliente)?\s*\*?\s*:' then 'CPF: ' || _clean_cpf else null end,
    case when _clean_email <> '' and _clean_notes !~* '^\s*\*?\s*E-?mail(\s+do\s+cliente)?\s*\*?\s*:' then 'E-mail: ' || _clean_email else null end,
    nullif(_clean_notes, ''),
    nullif('CEP: ' || coalesce(_cep, ''), 'CEP: '),
    nullif('Ponto de referência: ' || coalesce(_reference, ''), 'Ponto de referência: ')
  ), '');

  insert into public.orders (
    user_id, store_id, customer, phone, address, district, city,
    items, total, payment, status, notes, date
  )
  values (
    _owner_id, _store_id, trim(_customer), trim(_phone), coalesce(trim(_address), ''),
    coalesce(trim(_district), ''), coalesce(trim(_city), ''),
    _built, _safe_total, _payment, 'aguardando', _combined_notes, now()
  )
  returning id into _order_id;

  return _order_id;
end;
$function$;
