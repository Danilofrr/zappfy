-- Integration test for a seeded Supabase database. All records are synthetic and rolled back.
begin;
do $$declare own uuid; sid uuid; foreign_id uuid; begin
  select s.owner_id,s.id into own,sid from public.stores s where s.owner_id is not null order by s.created_at limit 1;
  if sid is null then raise exception 'No test store'; end if;
  select p.id into foreign_id from public.products p where p.store_id<>sid limit 1;
  perform set_config('request.jwt.claim.sub',own::text,true);
  perform set_config('zappfy.test_store',sid::text,true);
  perform set_config('zappfy.test_foreign',coalesce(foreign_id::text,''),true);
end$$;
set local role authenticated;
do $$
declare owner_id uuid:=auth.uid(); sid uuid:=current_setting('zappfy.test_store')::uuid;
  mini uuid; pro uuid; alt uuid; ret uuid; finished uuid; same uuid; plain uuid; n int; handled boolean;
begin
  insert into public.products(user_id,store_id,name,stock) values(owner_id,sid,'TEST stock mini',5) returning id into mini;
  insert into public.products(user_id,store_id,name,stock) values(owner_id,sid,'TEST stock pro',10) returning id into pro;
  insert into public.products(user_id,store_id,name,stock) values(owner_id,sid,'TEST stock alternate',2) returning id into alt;
  insert into public.returns(user_id,store_id,type,party_name,product_id,product_name,new_product_id,new_product_name,quantity,resolution_type,status)
    values(owner_id,sid,'cliente','TEST',mini,'TEST stock mini',pro,'TEST stock pro',2,'exchange_other','parado_loja') returning id into ret;
  if (select stock from public.products where id=mini)<>5 or (select stock from public.products where id=pro)<>8 then raise exception 'Wrong product or quantity deducted'; end if;
  if (select replacement_stock_quantity from public.returns where id=ret)<>2 then raise exception 'Missing audit quantity'; end if;
  update public.returns set reason='test metadata edit',status='com_fornecedor' where id=ret;
  if (select stock from public.products where id=pro)<>8 then raise exception 'Duplicate deduction on edit'; end if;
  update public.returns set quantity=3 where id=ret;
  if (select stock from public.products where id=pro)<>7 then raise exception 'Quantity adjustment failed'; end if;
  update public.returns set new_product_id=alt,quantity=1 where id=ret;
  if (select stock from public.products where id=pro)<>10 or (select stock from public.products where id=alt)<>1 then raise exception 'Product change failed'; end if;
  handled:=false;
  begin update public.returns set quantity=5 where id=ret; exception when raise_exception then if sqlerrm like 'Estoque insuficiente%' then handled:=true; else raise; end if; end;
  if not handled or (select stock from public.products where id=alt)<>1 or (select quantity from public.returns where id=ret)<>1 then raise exception 'Insufficient stock not rolled back'; end if;
  if current_setting('zappfy.test_foreign')<>'' then
    handled:=false;
    begin update public.returns set new_product_id=current_setting('zappfy.test_foreign')::uuid where id=ret;
    exception when raise_exception then if sqlerrm like '%não pertence ao estoque%' then handled:=true; else raise; end if; end;
    if not handled then raise exception 'Cross-store product was accepted'; end if;
  end if;
  delete from public.returns where id=ret;
  if (select stock from public.products where id=alt)<>2 then raise exception 'Pending deletion did not restore stock'; end if;
  insert into public.returns(user_id,store_id,type,party_name,product_id,product_name,new_product_id,quantity,resolution_type,status)
    values(owner_id,sid,'cliente','TEST',mini,'TEST stock mini',pro,1,'exchange_other','parado_loja') returning id into finished;
  update public.returns set status='resolvido',courier_status='completed' where id=finished;
  update public.returns set status='resolvido',courier_status='completed' where id=finished;
  if (select stock from public.products where id=pro)<>9 then raise exception 'Completion deducted twice'; end if;
  handled:=false;
  begin update public.returns set quantity=2 where id=finished; exception when raise_exception then if sqlerrm like '%não podem ser alterados%' then handled:=true; else raise; end if; end;
  if not handled then raise exception 'Completed exchange was changed'; end if;
  delete from public.returns where id=finished;
  if (select stock from public.products where id=pro)<>9 then raise exception 'Delivered item incorrectly restored'; end if;
  insert into public.returns(user_id,store_id,type,party_name,product_id,product_name,quantity,resolution_type,status)
    values(owner_id,sid,'cliente','TEST',mini,'TEST stock mini',1,'exchange_same','parado_loja') returning id into same;
  if (select stock from public.products where id=mini)<>4 then raise exception 'Same product was not deducted'; end if;
  update public.returns set status='devolvido_estoque' where id=same;
  update public.returns set status='devolvido_estoque' where id=same;
  if (select stock from public.products where id=mini)<>5 or not (select restocked from public.returns where id=same) then raise exception 'Explicit restock incorrect'; end if;
  insert into public.returns(user_id,store_id,type,party_name,product_id,product_name,quantity,resolution_type,status)
    values(owner_id,sid,'cliente','TEST',mini,'TEST stock mini',1,'return','parado_loja') returning id into plain;
  if (select stock from public.products where id=mini)<>5 or (select replacement_stock_quantity from public.returns where id=plain)<>0 then raise exception 'Plain return incorrectly deducted'; end if;
end$$;
rollback;
