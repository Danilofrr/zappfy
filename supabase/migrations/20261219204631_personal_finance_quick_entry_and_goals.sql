-- Add optional presentation details without changing existing personal balances.
alter table public.personal_transactions add column notes text not null default '' check (char_length(notes)<=500);
alter table public.personal_accounts add column emoji text not null default '' check(char_length(emoji)<=16),
  add column target_date date check(target_date is null or kind='jar');

-- Initial entry and optional bank-linked payment must be one database transaction.
-- Caller identity and RLS remain authoritative; no elevated privileges.
create function public.personal_register_transactions(_items jsonb, _bank_id uuid default null)
returns uuid[] language plpgsql security invoker set search_path='' as $$
declare uid uuid:=auth.uid(); item record; entry_id uuid; ids uuid[]:='{}'; entry_amount numeric(14,2);
begin
  if uid is null then raise exception 'Acesso negado'; end if;
  if _items is null or jsonb_typeof(_items)<>'array' then raise exception 'Lançamentos inválidos'; end if;
  if jsonb_array_length(_items) not between 1 and 12 then raise exception 'Informe de 1 a 12 lançamentos'; end if;
  if _bank_id is not null and not exists(select 1 from public.personal_accounts a where a.id=_bank_id and a.user_id=uid and a.kind='bank') then
    raise exception 'Conta bancária inválida';
  end if;
  for item in select * from jsonb_to_recordset(_items) as x(kind text,description text,category text,expense_type text,amount numeric,due_date date,status text,settled_date date,card_id uuid,notes text)
  loop
    if item.status is null or item.status not in ('pending','settled') then raise exception 'Situação inválida'; end if;
    if item.status='settled' and item.settled_date is null then raise exception 'Informe a data do pagamento ou recebimento'; end if;
    if item.card_id is not null and not exists(select 1 from public.personal_cards c where c.id=item.card_id and c.user_id=uid) then raise exception 'Cartão inválido'; end if;
    insert into public.personal_transactions(user_id,kind,description,category,expense_type,amount,due_date,status,card_id,notes)
    values(uid,item.kind,btrim(item.description),btrim(item.category),item.expense_type,item.amount,item.due_date,'pending',item.card_id,coalesce(btrim(item.notes),''))
    returning id,amount into entry_id,entry_amount;
    if item.status='settled' then
      insert into public.personal_payments(user_id,transaction_id,amount,payment_date,bank_id)
      values(uid,entry_id,entry_amount,item.settled_date,_bank_id);
    end if;
    ids:=array_append(ids,entry_id);
  end loop;
  return ids;
end;
$$;
revoke execute on function public.personal_register_transactions(jsonb,uuid) from public,anon;
grant execute on function public.personal_register_transactions(jsonb,uuid) to authenticated;
