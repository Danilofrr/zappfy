
-- Recipes consume ingredients for new delivery orders only. The private ledger
-- preserves the actual quantities so cancellation/restoration never uses a changed recipe.
create schema if not exists zappfy_segment_private;
revoke all on schema zappfy_segment_private from public,anon,authenticated;
create table zappfy_segment_private.recipe_order (
 order_id uuid primary key references public.orders(id) on delete cascade,
 store_id uuid not null references public.stores(id) on delete cascade,
 active boolean not null
);
create table zappfy_segment_private.recipe_use (
 order_id uuid not null references zappfy_segment_private.recipe_order(order_id) on delete cascade,
 ingredient_id uuid not null,
 quantity numeric(18,3) not null check(quantity>0), primary key(order_id,ingredient_id)
);
alter table zappfy_segment_private.recipe_order enable row level security;
alter table zappfy_segment_private.recipe_use enable row level security;

create function zappfy_segment_private.sync_recipe_usage() returns trigger language plpgsql security definer set search_path='' as $$
declare sid uuid; oid uuid; current_active boolean; next_active boolean; has_marker boolean; desired jsonb; old_usage jsonb; target record; i public.delivery_ingredients;
begin
 if tg_op='DELETE' then sid:=old.store_id;oid:=old.id;if not exists(select 1 from public.stores where id=sid) then return old;end if;else sid:=new.store_id;oid:=new.id;end if;
 select r.active into current_active from zappfy_segment_private.recipe_order r where r.order_id=oid and r.store_id=sid for update;
 has_marker:=found;
 if tg_op='INSERT' then
   if new.fulfillment='counter' or not exists(select 1 from public.settings s where s.store_id=sid and s.business_segment='delivery') then return new; end if;
   current_active:=false;
   insert into zappfy_segment_private.recipe_order(order_id,store_id,active) values(oid,sid,false);
 elsif not has_marker then
   if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_op='UPDATE' and new.store_id<>old.store_id then raise exception 'Não é possível transferir pedido com ficha técnica'; end if;
 old_usage:=coalesce((select jsonb_object_agg(ingredient_id::text,quantity) from zappfy_segment_private.recipe_use r where r.order_id=oid),'{}');
 if tg_op='DELETE' then desired:='{}';next_active:=false;
 else
   next_active:=new.status not in ('cancelado','cancelada');
   if tg_op='INSERT' or new.items is distinct from old.items then
     select coalesce(jsonb_object_agg(ingredient_id::text,qty),'{}') into desired from (
       select r.ingredient_id,sum(r.quantity*(el->>'qty')::numeric) as qty
       from jsonb_array_elements(coalesce(new.items,'[]')) el
       join public.delivery_recipes r on r.store_id=sid and r.product_id::text=el->>'productId'
       where coalesce(el->>'qty','') ~ '^[0-9]+$' and (el->>'qty')::numeric>0
       group by r.ingredient_id
     ) a;
   else desired:=old_usage;
   end if;
 end if;
 -- Lock in stable order for all shared ingredients. A single order transaction
 -- rolls back both finished product stock and all ingredient changes on shortage.
 for target in select k::uuid as ingredient_id,
     (case when next_active then coalesce((desired->>k)::numeric,0) else 0 end) -
     (case when current_active then coalesce((old_usage->>k)::numeric,0) else 0 end) as delta
   from (select jsonb_object_keys(old_usage) as k union select jsonb_object_keys(desired)) a order by 1
 loop
   if target.delta=0 then continue; end if;
   select * into i from public.delivery_ingredients where id=target.ingredient_id and store_id=sid for update;
   if i.id is null or i.quantity<target.delta then raise exception 'Estoque de ingrediente insuficiente: %',coalesce(i.name,'ingrediente removido'); end if;
   update public.delivery_ingredients set quantity=quantity-target.delta where id=i.id and store_id=sid;
 end loop;
 if tg_op='DELETE' then return old;end if;
 if desired is distinct from old_usage then
   delete from zappfy_segment_private.recipe_use where order_id=oid;
   insert into zappfy_segment_private.recipe_use(order_id,ingredient_id,quantity)
   select oid,key::uuid,value::numeric from jsonb_each_text(desired);
 end if;
 update zappfy_segment_private.recipe_order set active=next_active where order_id=oid;
 return new;
end $$;
revoke all on function zappfy_segment_private.sync_recipe_usage() from public,anon,authenticated;
create trigger recipe_usage_insert after insert on public.orders for each row execute function zappfy_segment_private.sync_recipe_usage();
create trigger recipe_usage_update after update of items,status,store_id on public.orders for each row execute function zappfy_segment_private.sync_recipe_usage();
create trigger recipe_usage_delete before delete on public.orders for each row execute function zappfy_segment_private.sync_recipe_usage();

-- Disallow removing ingredients referenced by a consumption record: an eventual
-- cancellation needs the original ingredient to exist.
create function zappfy_segment_private.guard_ingredient_delete() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from zappfy_segment_private.recipe_use r where r.ingredient_id=old.id) and exists(select 1 from public.stores where id=old.store_id) then raise exception 'Ingrediente utilizado por pedidos existentes';end if;
 return old;
end $$;
revoke all on function zappfy_segment_private.guard_ingredient_delete() from public,anon,authenticated;
create trigger recipe_ingredient_delete before delete on public.delivery_ingredients for each row execute function zappfy_segment_private.guard_ingredient_delete();

create table public.delivery_addon_links (
 store_id uuid not null references public.stores(id) on delete cascade,
 product_id uuid not null references public.products(id) on delete cascade,
 addon_id uuid not null references public.products(id) on delete cascade,
 primary key(product_id,addon_id), check(product_id<>addon_id)
);
create index delivery_addon_links_store_idx on public.delivery_addon_links(store_id);
alter table public.delivery_addon_links enable row level security;
revoke all on public.delivery_addon_links from public,anon,authenticated;
grant select,insert,update,delete on public.delivery_addon_links to authenticated;
create policy owner_only on public.delivery_addon_links for all to authenticated
 using(public.user_owns_store(store_id)) with check(public.user_owns_store(store_id));
create function public.validate_delivery_addon() returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.products where id=new.product_id and store_id=new.store_id)
 or not exists(select 1 from public.products where id=new.addon_id and store_id=new.store_id) then raise exception 'Itens precisam pertencer à mesma loja';end if;
 return new;
end $$;
create trigger delivery_addon_check before insert or update on public.delivery_addon_links for each row execute function public.validate_delivery_addon();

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
        'stock', (CASE WHEN s.business_segment='delivery' THEN least(greatest(COALESCE(p.stock, 0) + COALESCE(m.qty, 0) - COALESCE(pd.qty, 0), 0), coalesce((select min(floor(i.quantity/r.quantity)) from public.delivery_recipes r join public.delivery_ingredients i on i.id=r.ingredient_id and i.store_id=r.store_id where r.store_id=s.store_id and r.product_id=p.id),2147483647)) ELSE greatest(COALESCE(p.stock, 0) + COALESCE(m.qty, 0) - COALESCE(pd.qty, 0), 0) END),
        'addon_ids', CASE WHEN s.business_segment='delivery' THEN coalesce((select jsonb_agg(l.addon_id) from public.delivery_addon_links l where l.store_id=s.store_id and l.product_id=p.id),'[]'::jsonb) ELSE '[]'::jsonb END,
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
