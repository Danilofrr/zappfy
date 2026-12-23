-- Preserve stored images when existing clients save a snapshot's lazy asset URL.
-- Product references for duplicates resolve only within the same authorized store.
CREATE OR REPLACE FUNCTION public.preserve_product_image_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
DECLARE
  source_id uuid;
  source_image text;
BEGIN
  IF split_part(COALESCE(NEW.image_url,''),'?',1) !~ '^/api/public/product-image/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN NEW;
  END IF;
  source_id := split_part(split_part(NEW.image_url,'?',1),'/',5)::uuid;
  IF TG_OP = 'UPDATE' THEN
    IF source_id = OLD.id AND NEW.store_id = OLD.store_id THEN
      NEW.image_url := OLD.image_url;
      RETURN NEW;
    END IF;
  END IF;
  SELECT p.image_url INTO source_image FROM public.products p
    WHERE p.id = source_id AND p.store_id = NEW.store_id;
  IF NOT FOUND OR source_image IS NULL OR source_image LIKE '/api/public/product-image/%' THEN
    RAISE EXCEPTION 'Imagem de origem indisponível nesta loja';
  END IF;
  NEW.image_url := source_image;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_preserve_product_image_reference ON public.products;
CREATE TRIGGER trg_preserve_product_image_reference
  BEFORE INSERT OR UPDATE OF image_url ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.preserve_product_image_reference();

CREATE OR REPLACE FUNCTION public.preserve_store_asset_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(OLD.slug,'') <> '' THEN
    IF split_part(COALESCE(NEW.checkout_logo_url,''),'?',1) = '/api/public/store-asset/' || OLD.slug || '/logo' THEN
      NEW.checkout_logo_url := OLD.checkout_logo_url;
    END IF;
    IF split_part(COALESCE(NEW.checkout_footer_cards_image_url,''),'?',1) = '/api/public/store-asset/' || OLD.slug || '/cards' THEN
      NEW.checkout_footer_cards_image_url := OLD.checkout_footer_cards_image_url;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_preserve_store_asset_reference ON public.settings;
CREATE TRIGGER trg_preserve_store_asset_reference
  BEFORE UPDATE OF checkout_logo_url, checkout_footer_cards_image_url ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.preserve_store_asset_reference();

-- Keep the entire financial/order history, but defer large inline images.
CREATE OR REPLACE FUNCTION public.owner_store_snapshot(_store_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  store_slug text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.stores s
    WHERE s.id = _store_id AND s.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Acesso negado aos dados da loja';
  END IF;

  SELECT slug INTO store_slug FROM public.settings WHERE store_id = _store_id LIMIT 1;

  RETURN jsonb_build_object(
    'products', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC, p.id)
      FROM (
        SELECT id,name,category,cost,price,stock,min_stock,description,
          CASE WHEN btrim(COALESCE(store_slug, '')) <> '' AND left(image_url, 11) = 'data:image/'
            THEN '/api/public/product-image/' || id::text || '?v=' || COALESCE(extract(epoch FROM updated_at)::text, '0')
            ELSE image_url END AS image_url,
          created_at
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
    'settings', (
      SELECT (to_jsonb(s) - ARRAY['checkout_logo_url','checkout_footer_cards_image_url']::text[])
        || jsonb_build_object(
          'checkout_logo_url', CASE WHEN COALESCE(s.slug,'') <> '' AND left(s.checkout_logo_url,11) = 'data:image/'
            THEN '/api/public/store-asset/' || s.slug || '/logo?v=' || COALESCE(extract(epoch FROM s.updated_at)::text, '0')
            ELSE s.checkout_logo_url END,
          'checkout_footer_cards_image_url', CASE WHEN COALESCE(s.slug,'') <> '' AND left(s.checkout_footer_cards_image_url,11) = 'data:image/'
            THEN '/api/public/store-asset/' || s.slug || '/cards?v=' || COALESCE(extract(epoch FROM s.updated_at)::text, '0')
            ELSE s.checkout_footer_cards_image_url END
        )
      FROM public.settings s WHERE s.store_id=_store_id LIMIT 1
    )
  );
END;
$function$;
