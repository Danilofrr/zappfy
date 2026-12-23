\set ON_ERROR_STOP on
-- This script runs only in the disposable PostgreSQL CI container.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,anon;
CREATE TABLE public.stores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL,name text NOT NULL,is_default boolean DEFAULT false);
CREATE TABLE public.products(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,user_id uuid NOT NULL,name text NOT NULL,stock integer DEFAULT 0);
CREATE TABLE public.orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,user_id uuid NOT NULL,customer text NOT NULL,items jsonb DEFAULT '[]'::jsonb,status text DEFAULT 'aguardando');
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.stores TO authenticated;
CREATE POLICY own_store ON public.stores FOR SELECT TO authenticated USING (owner_id=auth.uid());
\ir ../supabase/migrations/20261223132621_packaging_inventory_auto_order_consumption.sql
\ir ../supabase/migrations/20261223132711_packaging_order_or_unit_and_bulk_links.sql
DO $test$
DECLARE owner uuid; sid uuid; sid2 uuid; pkg uuid; pkg2 uuid; p1 uuid; p2 uuid; oid uuid; oldoid uuid; coid uuid; n bigint; b bigint;
BEGIN
 owner:='11111111-1111-1111-1111-111111111111';
 PERFORM set_config('request.jwt.claim.sub',owner::text,true);
 BEGIN
  INSERT INTO public.stores(owner_id,name,is_default) VALUES(owner,'TESTE TEMPORARIO EMBALAGENS',false) RETURNING id INTO sid;
  INSERT INTO public.stores(owner_id,name,is_default) VALUES(owner,'TESTE TEMPORARIO EMBALAGENS 2',false) RETURNING id INTO sid2;
  INSERT INTO public.products(store_id,user_id,name,stock) VALUES(sid,owner,'Produto teste A',20) RETURNING id INTO p1;
  INSERT INTO public.products(store_id,user_id,name,stock) VALUES(sid,owner,'Produto teste B',20) RETURNING id INTO p2;
  INSERT INTO public.orders(store_id,user_id,customer,items) VALUES(sid,owner,'Teste preexistente',jsonb_build_array(jsonb_build_object('productId',p1,'qty',1))) RETURNING id INTO oldoid;
  INSERT INTO public.packaging_supplies(store_id,name,stock,min_stock) VALUES(sid,'TESTE por pedido',500,50) RETURNING id INTO pkg;
  INSERT INTO public.packaging_supplies(store_id,name,stock,min_stock,consumption_mode) VALUES(sid,'TESTE por unidade',500,50,'per_unit') RETURNING id INTO pkg2;
  PERFORM public.packaging_link_products(sid,pkg,ARRAY[p1,p2],1);
  PERFORM public.packaging_link_products(sid,pkg2,ARRAY[p1,p2],1);
  UPDATE public.orders SET status='pago' WHERE id=oldoid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>500 THEN RAISE EXCEPTION 'historical order deducted'; END IF;
  INSERT INTO public.orders(store_id,user_id,customer,items) VALUES(sid,owner,'Teste novo',
   jsonb_build_array(jsonb_build_object('productId',p1,'qty',2),jsonb_build_object('productId',p2,'qty',1))) RETURNING id INTO oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>499 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>497 THEN RAISE EXCEPTION 'insert deduction incorrect'; END IF;
  UPDATE public.orders SET status='pago' WHERE id=oid;
  UPDATE public.orders SET status='separando' WHERE id=oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>499 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>497 THEN RAISE EXCEPTION 'duplicate deduction'; END IF;
  UPDATE public.orders SET items=jsonb_build_array(jsonb_build_object('productId',p1,'qty',4),jsonb_build_object('productId',p2,'qty',1)) WHERE id=oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>499 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>495 THEN RAISE EXCEPTION 'quantity edit incorrect'; END IF;
  PERFORM public.packaging_link_products(sid,pkg,ARRAY[p1,p2],2);
  UPDATE public.orders SET status='cancelado' WHERE id=oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>500 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>500 THEN RAISE EXCEPTION 'cancel refund incorrect'; END IF;
  UPDATE public.orders SET status='cancelado' WHERE id=oid;
  UPDATE public.orders SET status='aguardando' WHERE id=oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>499 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>495 THEN RAISE EXCEPTION 'reopen incorrect or changed link retroactive'; END IF;
  DELETE FROM public.orders WHERE id=oid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>500 OR (SELECT stock FROM public.packaging_supplies WHERE id=pkg2)<>500 THEN RAISE EXCEPTION 'delete refund incorrect'; END IF;
  INSERT INTO public.orders(store_id,user_id,customer,status,items) VALUES(sid,owner,'Teste cancelado','cancelado',jsonb_build_array(jsonb_build_object('productId',p1,'qty',1))) RETURNING id INTO coid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>500 THEN RAISE EXCEPTION 'canceled order consumed stock'; END IF;
  UPDATE public.orders SET status='aguardando' WHERE id=coid;
  IF (SELECT stock FROM public.packaging_supplies WHERE id=pkg)<>498 THEN RAISE EXCEPTION 'new mapping not applied'; END IF;
  b:=public.packaging_adjust_stock(sid,pkg,500,'entrada','Teste');
  IF b<>998 THEN RAISE EXCEPTION 'manual entry incorrect'; END IF;
  BEGIN
    INSERT INTO public.packaging_product_links(store_id,packaging_id,product_id) VALUES(sid2,pkg,p1);
    RAISE EXCEPTION USING ERRCODE='Z0002',MESSAGE='cross store link allowed';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  BEGIN
    PERFORM public.packaging_adjust_stock(sid,pkg,1,'entrada','Teste');
    RAISE EXCEPTION USING ERRCODE='Z0002',MESSAGE='unauthorized adjustment allowed';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM <> 'Sem permissão para movimentar embalagens' THEN RAISE; END IF; END;
  IF has_table_privilege('anon','public.packaging_supplies','SELECT') OR has_column_privilege('authenticated','public.packaging_supplies','stock','UPDATE') OR has_table_privilege('authenticated','public.packaging_movements','INSERT') THEN RAISE EXCEPTION 'incorrect grants'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback complete';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END
$test$;
SELECT 'PASS: per-order, per-unit, historical, status, order edit, cancellation, reactivation, deletion, frozen links, entry, cross-store, grants; synthetic rows rolled back' AS result;

-- Exercise the actual authenticated role and column grants, not just the DB owner.
INSERT INTO public.stores(id,owner_id,name) VALUES('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','RLS test');
INSERT INTO public.products(id,store_id,user_id,name) VALUES('33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Product');
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',true);
DO $role$
DECLARE pid uuid;
BEGIN
  INSERT INTO public.packaging_supplies(store_id,name,stock,min_stock,consumption_mode) VALUES('22222222-2222-2222-2222-222222222222','Box',500,10,'per_order') RETURNING id INTO pid;
  PERFORM public.packaging_link_products('22222222-2222-2222-2222-222222222222',pid,ARRAY['33333333-3333-3333-3333-333333333333'::uuid],1);
  PERFORM public.packaging_link_products('22222222-2222-2222-2222-222222222222',pid,ARRAY['33333333-3333-3333-3333-333333333333'::uuid],2);
  IF public.packaging_adjust_stock('22222222-2222-2222-2222-222222222222',pid,5,'entrada')<>505 THEN RAISE EXCEPTION 'authenticated adjustment failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.packaging_movements WHERE packaging_id=pid AND reason='inicial') THEN RAISE EXCEPTION 'initial movement missing'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.packaging_product_links WHERE packaging_id=pid AND units_per_product=2) THEN RAISE EXCEPTION 'link update failed'; END IF;
  PERFORM set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',true);
  IF EXISTS(SELECT 1 FROM public.packaging_supplies WHERE id=pid) OR EXISTS(SELECT 1 FROM public.packaging_movements WHERE packaging_id=pid) THEN RAISE EXCEPTION 'cross-store read leaked'; END IF;
END
$role$;
ROLLBACK;
SELECT 'PASS: authenticated management and tenant isolation' AS result;
