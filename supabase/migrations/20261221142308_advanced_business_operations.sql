
alter table public.settings add column delivery_config jsonb not null default '{}'::jsonb;
alter table public.orders add column fulfillment text not null default 'delivery' check(fulfillment in ('delivery','pickup','counter'));
alter table public.orders add column kitchen_ready_at timestamptz;

create function public.delivery_normal_place(v text) returns text language sql immutable set search_path='' as $$
 select trim(regexp_replace(translate(lower(coalesce(v,'')), 'áàâãäéêèëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '\s+', ' ', 'g'))
$$;
create function public.valid_delivery_config(cfg jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare z jsonb; d jsonb;
begin
 if jsonb_typeof(cfg)<>'object' or cfg-array['mode','days','opens','closes','pickup','zones']<>'{}'::jsonb then return false; end if;
 if cfg ? 'mode' and coalesce(cfg->>'mode','') not in ('always','schedule','closed') then return false; end if;
 if cfg ? 'pickup' and jsonb_typeof(cfg->'pickup')<>'boolean' then return false; end if;
 if cfg ? 'opens' and coalesce(cfg->>'opens','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
 if cfg ? 'closes' and coalesce(cfg->>'closes','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
 if cfg->>'mode'='schedule' and (not (cfg ? 'opens' and cfg ? 'closes' and cfg ? 'days') or cfg->>'opens'=cfg->>'closes') then return false; end if;
 if cfg ? 'days' then
   if jsonb_typeof(cfg->'days')<>'array' or jsonb_array_length(cfg->'days')>7 then return false; end if;
   for d in select value from jsonb_array_elements(cfg->'days') loop
     if d::text !~ '^[0-6]$' then return false; end if;
   end loop;
 end if;
 if cfg ? 'zones' then
   if jsonb_typeof(cfg->'zones')<>'array' or jsonb_array_length(cfg->'zones')>200 then return false; end if;
   for z in select value from jsonb_array_elements(cfg->'zones') loop
      if jsonb_typeof(z)<>'object' or z-array['city','district','fee']<>'{}'::jsonb
      or coalesce(length(trim(z->>'city')),0) not between 1 and 150 or coalesce(length(trim(z->>'district')),0) not between 1 and 150
      or jsonb_typeof(z->'city')<>'string' or jsonb_typeof(z->'district')<>'string' or coalesce(jsonb_typeof(z->'fee'),'')<>'number' then return false; end if;
      if (z->>'fee')::numeric not between 0 and 10000 or round((z->>'fee')::numeric,2)<>(z->>'fee')::numeric then return false; end if;
   end loop;
   if exists(select 1 from jsonb_array_elements(cfg->'zones') x group by public.delivery_normal_place(split_part(x->>'city','/',1)),public.delivery_normal_place(x->>'district') having count(*)>1) then return false; end if;
 end if;
 return true;
end $$;
alter table public.settings add constraint settings_delivery_config_valid check (public.valid_delivery_config(delivery_config));
create function public.delivery_is_open(cfg jsonb, at_time timestamptz) returns boolean language plpgsql stable set search_path='' as $$
declare loc timestamp:=at_time at time zone 'America/Recife'; d int; prev int; t time; start_at time; end_at time;
begin
 if cfg->>'mode'='closed' then return false; end if;
 if coalesce(cfg->>'mode','always')<>'schedule' then return true; end if;
 d:=extract(dow from loc)::int; prev:=(d+6)%7; t:=loc::time; start_at:=(cfg->>'opens')::time; end_at:=(cfg->>'closes')::time;
 if start_at<end_at then return cfg->'days' @> to_jsonb(array[d]) and t>=start_at and t<end_at; end if;
 return (cfg->'days' @> to_jsonb(array[d]) and t>=start_at) or (cfg->'days' @> to_jsonb(array[prev]) and t<end_at);
end $$;

create table public.segment_product_details (
 store_id uuid not null references public.stores(id) on delete cascade,
 product_id uuid primary key references public.products(id) on delete cascade,
 barcode text check(barcode is null or length(barcode) between 1 and 80), expires_on date,
 family text not null default '', size text not null default '', color text not null default '',
 unique(store_id,barcode)
);
create table public.delivery_ingredients (
 id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id) on delete cascade,
 name text not null check(length(trim(name)) between 1 and 150), unit text not null check(unit in ('g','ml','un')),
 quantity numeric(14,3) not null default 0 check(quantity>=0), unit_cost numeric(14,5) not null default 0 check(unit_cost>=0), unique(store_id,id)
);
create table public.delivery_recipes (
 store_id uuid not null references public.stores(id) on delete cascade, product_id uuid not null references public.products(id) on delete cascade,
 ingredient_id uuid not null, quantity numeric(14,3) not null check(quantity>0),
 primary key(product_id,ingredient_id), foreign key(store_id,ingredient_id) references public.delivery_ingredients(store_id,id) on delete cascade
);
create index delivery_recipes_store_idx on public.delivery_recipes(store_id);
create table public.barber_services (
 id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id) on delete cascade,
 name text not null check(length(trim(name)) between 1 and 150), minutes int not null check(minutes between 5 and 480),
 price numeric(12,2) not null check(price>=0), unique(store_id,id)
);
create table public.barber_professionals (
 id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id) on delete cascade,
 name text not null check(length(trim(name)) between 1 and 150), commission_pct numeric(5,2) not null default 0 check(commission_pct between 0 and 100), unique(store_id,id)
);
create table public.barber_appointments (
 id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id) on delete cascade,
 service_id uuid not null, professional_id uuid not null, customer text not null check(length(trim(customer)) between 1 and 200),
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at), price numeric(12,2) not null check(price>=0),
 commission numeric(12,2) not null check(commission>=0 and commission<=price),
 status text not null default 'agendado' check(status in ('agendado','concluido','cancelado')),
 foreign key(store_id,service_id) references public.barber_services(store_id,id), foreign key(store_id,professional_id) references public.barber_professionals(store_id,id)
);
create index barber_appointments_store_start_idx on public.barber_appointments(store_id,starts_at);
create index barber_appointments_professional_start_idx on public.barber_appointments(professional_id,starts_at) where status<>'cancelado';
alter table public.segment_product_details enable row level security;
revoke all on public.segment_product_details from public,anon,authenticated;
grant select,insert,update,delete on public.segment_product_details to authenticated;
create policy owner_only on public.segment_product_details for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
alter table public.delivery_ingredients enable row level security;
revoke all on public.delivery_ingredients from public,anon,authenticated;
grant select,insert,update,delete on public.delivery_ingredients to authenticated;
create policy owner_only on public.delivery_ingredients for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
alter table public.delivery_recipes enable row level security;
revoke all on public.delivery_recipes from public,anon,authenticated;
grant select,insert,update,delete on public.delivery_recipes to authenticated;
create policy owner_only on public.delivery_recipes for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
alter table public.barber_services enable row level security;
revoke all on public.barber_services from public,anon,authenticated;
grant select,insert,update,delete on public.barber_services to authenticated;
create policy owner_only on public.barber_services for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
alter table public.barber_professionals enable row level security;
revoke all on public.barber_professionals from public,anon,authenticated;
grant select,insert,update,delete on public.barber_professionals to authenticated;
create policy owner_only on public.barber_professionals for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
alter table public.barber_appointments enable row level security;
revoke all on public.barber_appointments from public,anon,authenticated;
grant select,insert,update,delete on public.barber_appointments to authenticated;
create policy owner_only on public.barber_appointments for all to authenticated using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
create function public.check_segment_product_store() returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.products p where p.id=new.product_id and p.store_id=new.store_id) then raise exception 'Produto não pertence à loja'; end if; return new;
end $$;
create trigger segment_product_details_store_check before insert or update on public.segment_product_details for each row execute function public.check_segment_product_store();
create trigger delivery_recipes_store_check before insert or update on public.delivery_recipes for each row execute function public.check_segment_product_store();

create function public.validate_barber_appointment() returns trigger language plpgsql set search_path='' as $$
declare svc public.barber_services; pro public.barber_professionals;
begin
 perform pg_advisory_xact_lock(hashtextextended(new.store_id::text||':'||new.professional_id::text,0));
 if tg_op='INSERT' or new.service_id<>old.service_id or new.professional_id<>old.professional_id or new.starts_at<>old.starts_at then
   select * into svc from public.barber_services where store_id=new.store_id and id=new.service_id;
   select * into pro from public.barber_professionals where store_id=new.store_id and id=new.professional_id;
   if svc.id is null or pro.id is null then raise exception 'Serviço ou profissional inválido'; end if;
   new.ends_at:=new.starts_at+make_interval(mins=>svc.minutes); new.price:=svc.price; new.commission:=round(svc.price*pro.commission_pct/100,2);
 else new.ends_at:=old.ends_at; new.price:=old.price; new.commission:=old.commission;
 end if;
 if new.status<>'cancelado' and exists(select 1 from public.barber_appointments a where a.store_id=new.store_id and a.professional_id=new.professional_id and a.id<>new.id and a.status<>'cancelado' and a.starts_at<new.ends_at and a.ends_at>new.starts_at) then raise exception 'Este profissional já tem um atendimento nesse horário'; end if;
 return new;
end $$;
create trigger barber_appointment_validation before insert or update on public.barber_appointments for each row execute function public.validate_barber_appointment();

create function public.segment_counter_sale(_store_id uuid,_items jsonb,_payment text,_customer text default 'Cliente balcão') returns uuid language plpgsql security invoker set search_path='' as $$
declare line record; p public.products; owner_id uuid; built jsonb:='[]'; total numeric:=0; result uuid;
begin
 if not public.user_owns_store(_store_id) then raise exception 'Acesso negado'; end if;
 select s.owner_id into owner_id from public.stores s where s.id=_store_id;
 if not exists(select 1 from public.settings s where s.store_id=_store_id and s.business_segment in ('supermarket','clothing')) then raise exception 'PDV indisponível'; end if;
 if _payment not in ('pix','cartao','debito','dinheiro') or _payment is null then raise exception 'Pagamento inválido'; end if;
 if _items is null or jsonb_typeof(_items)<>'array' or jsonb_array_length(_items) not between 1 and 200 then raise exception 'Carrinho inválido'; end if;
 for line in select (e->>'productId')::uuid as pid,sum((e->>'qty')::integer) as qty,min((e->>'qty')::integer) as min_qty from jsonb_array_elements(_items) e group by 1 order by 1 loop
   if line.qty is null or line.qty not between 1 and 10000 or line.min_qty<1 then raise exception 'Quantidade inválida'; end if;
   select * into p from public.products where id=line.pid and store_id=_store_id for update;
   if p.id is null or p.stock<line.qty then raise exception 'Estoque insuficiente'; end if;
   if exists(select 1 from public.segment_product_details d where d.store_id=_store_id and d.product_id=p.id and d.expires_on<(now() at time zone 'America/Recife')::date) then raise exception 'Produto vencido: %',p.name; end if;
   update public.products set stock=stock-line.qty::int where id=p.id and store_id=_store_id;
   built:=built||jsonb_build_object('productId',p.id,'name',p.name,'qty',line.qty,'price',p.price,'cost',p.cost); total:=total+p.price*line.qty;
 end loop;
 if total<=0 then raise exception 'Total inválido'; end if;
 insert into public.orders(user_id,store_id,customer,phone,address,district,city,items,total,payment,status,notes,date,fulfillment)
 values(owner_id,_store_id,coalesce(nullif(trim(_customer),''),'Cliente balcão'),'','Venda no balcão','','',built,total,_payment,'entregue','Venda no PDV',now(),'counter') returning id into result;
 return result;
end $$;
revoke all on function public.segment_counter_sale(uuid,jsonb,text,text) from public,anon;
grant execute on function public.segment_counter_sale(uuid,jsonb,text,text) to authenticated;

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
      'delivery_config', CASE WHEN s.business_segment='delivery' THEN s.delivery_config ELSE '{}'::jsonb END,
      'delivery_open', CASE WHEN s.business_segment='delivery' THEN public.delivery_is_open(s.delivery_config,now()) ELSE true END,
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
$function$
;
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
  _delivery_config jsonb;
  _fulfillment text := 'delivery';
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

  select s.store_id, s.user_id, s.business_segment, s.shipping_options, s.delivery_config
  into _store_id, _owner_id, _business_segment, _shipping_options, _delivery_config
  from public.settings s
  where lower(s.slug) = lower(trim(_slug))
  limit 1;

  if _store_id is null then raise exception 'Loja não encontrada'; end if;

  if _business_segment='delivery' then
    if not public.delivery_is_open(_delivery_config,now()) then raise exception 'Loja fechada no momento'; end if;
    if _address='Retirada na loja' and coalesce(trim(_district),'')='' and coalesce(trim(_city),'')='' then
      if coalesce((_delivery_config->>'pickup')::boolean,false) is not true or _safe_shipping<>0 then raise exception 'Retirada indisponível'; end if;
      _fulfillment:='pickup';
    else
      if coalesce(trim(_district),'')='' or coalesce(trim(_city),'')='' then raise exception 'Informe bairro e cidade'; end if;
      if jsonb_array_length(coalesce(_delivery_config->'zones','[]'::jsonb))>0 then
        if not exists(select 1 from jsonb_array_elements(_delivery_config->'zones') z where public.delivery_normal_place(split_part(z->>'city','/',1))=public.delivery_normal_place(split_part(_city,'/',1)) and public.delivery_normal_place(z->>'district')=public.delivery_normal_place(_district) and (z->>'fee')::numeric=_safe_shipping) then raise exception 'Bairro não atendido ou taxa de entrega inválida'; end if;
      elsif not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(_shipping_options)='array' then _shipping_options else '[]'::jsonb end) opt where coalesce(trim(opt->>'id'),'')<>'' and lower(opt->>'id') not in ('pac','sedex') and (case when coalesce(opt->>'price','') ~ '^[0-9]+([.][0-9]+)?$' then (opt->>'price')::numeric=_safe_shipping else false end)) then raise exception 'Taxa de entrega inválida. Atualize o cardápio.'; end if;
    end if;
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
    items, total, payment, status, notes, date, fulfillment
  )
  values (
    _owner_id, _store_id, trim(_customer), trim(_phone), coalesce(trim(_address), ''),
    coalesce(trim(_district), ''), coalesce(trim(_city), ''),
    _built, _safe_total, _payment, 'aguardando', _combined_notes, now(), _fulfillment
  )
  returning id into _order_id;

  return _order_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.auto_create_delivery_tracking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _initial_status text;
BEGIN
  IF NEW.fulfillment IN ('pickup','counter') THEN RETURN NEW; END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION zappfy_route_private.planner(_store_id uuid, _route_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      WHERE o.store_id = _store_id AND o.fulfillment='delivery' AND (o.status IN ('aguardando','pago') OR (o.status='separando' AND o.kitchen_ready_at IS NOT NULL))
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
$function$
;

CREATE OR REPLACE FUNCTION zappfy_route_private.save_route(_store_id uuid, _order_ids uuid[], _courier_id uuid, _scheduled_for date, _route_name text, _existing_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    IF NOT FOUND OR ord.fulfillment<>'delivery' OR (ord.status NOT IN ('aguardando','pago') AND NOT (ord.status='separando' AND ord.kitchen_ready_at IS NOT NULL)) OR COALESCE(ord.shipping_queue,false) THEN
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
$function$
;

CREATE OR REPLACE FUNCTION zappfy_route_private.planner_for_period(_store_id uuid, _route_date date, _order_from date, _order_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      WHERE o.store_id = _store_id AND o.fulfillment='delivery' AND (o.status IN ('aguardando','pago') OR (o.status='separando' AND o.kitchen_ready_at IS NOT NULL))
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
$function$
;

create function public.check_delivery_fulfillment() returns trigger language plpgsql set search_path='' as $$
begin
 if coalesce(new.operation_type,'delivery')='delivery' and exists(select 1 from public.orders o where o.id=new.order_id and o.store_id=new.store_id and o.fulfillment<>'delivery') then raise exception 'Este pedido não é uma entrega'; end if;
 return new;
end $$;
create trigger delivery_fulfillment_guard before insert or update of order_id,store_id,operation_type on public.delivery_tracking for each row execute function public.check_delivery_fulfillment();
