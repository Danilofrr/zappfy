-- Integration test on a seeded Supabase database. Synthetic data always rolls back.
begin;
do $$declare u uuid;begin select id into u from auth.users order by created_at limit 1;if u is null then raise exception 'No seeded user';end if;perform set_config('request.jwt.claim.sub',u::text,true);end$$;
set local role authenticated;
do $$
declare u uuid:=auth.uid(); bank uuid; jar uuid; ids uuid[]; income uuid; handled boolean:=false;
begin
  insert into public.personal_accounts(user_id,kind,name,opening_amount) values(u,'bank','TEST quick entry',0) returning id into bank;
  insert into public.personal_accounts(user_id,kind,name,target_amount,emoji,target_date) values(u,'jar','TEST goal',1000,'✈️','2027-12-31') returning id into jar;
  ids:=public.personal_register_transactions('[{"kind":"income","description":"TEST receipt","category":"Salário","expense_type":"variable","amount":280,"due_date":"2026-12-19","status":"settled","settled_date":"2026-12-19","notes":"test note"}]'::jsonb,bank);
  income:=ids[1];
  if array_length(ids,1)<>1 then raise exception 'Unexpected count';end if;
  if not exists(select 1 from public.personal_transactions where id=income and status='settled' and notes='test note') then raise exception 'Receipt not settled';end if;
  if (select count(*) from public.personal_payments where transaction_id=income and bank_id=bank and amount=280)<>1 or (select count(*) from public.personal_payments where transaction_id=income)<>1 then raise exception 'Duplicate or unlinked payment';end if;
  ids:=public.personal_register_transactions('[{"kind":"expense","description":"TEST rent","category":"Moradia","expense_type":"fixed","amount":1200,"due_date":"2026-12-19","status":"settled","settled_date":"2026-12-19"},{"kind":"expense","description":"TEST rent","category":"Moradia","expense_type":"fixed","amount":1200,"due_date":"2027-01-19","status":"pending"}]'::jsonb,bank);
  if array_length(ids,1)<>2 or (select count(*) from public.personal_payments where transaction_id=any(ids))<>1 or (select status from public.personal_transactions where id=ids[2])<>'pending' then raise exception 'Recurring paid first month duplicated';end if;
  begin perform public.personal_register_transactions('[{"kind":"income","description":"TEST invalid","category":"Salário","expense_type":"variable","amount":10,"due_date":"2026-12-19","status":"settled","settled_date":"2026-12-19"}]'::jsonb,jar);exception when raise_exception then if sqlerrm='Conta bancária inválida' then handled:=true;else raise;end if;end;
  if not handled then raise exception 'Non-bank account was accepted';end if;
  if exists(select 1 from public.personal_transactions where user_id=u and description='TEST invalid') then raise exception 'Invalid receipt persisted';end if;
  if not exists(select 1 from public.personal_accounts where id=jar and emoji='✈️' and target_date='2027-12-31') then raise exception 'Goal details not saved';end if;
end$$;
rollback;
