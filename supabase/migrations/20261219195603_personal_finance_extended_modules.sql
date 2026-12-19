-- Additive, account-scoped personal finance expansion.
alter table public.personal_transactions
  add column installment_group_id uuid,
  add column installment_number integer,
  add column installment_count integer,
  add constraint personal_installment_metadata check (
    (installment_group_id is null and installment_number is null and installment_count is null)
    or (installment_group_id is not null and installment_number is not null and installment_count is not null
      and kind = 'expense' and installment_count between 2 and 120 and installment_number between 1 and installment_count)
  ),
  add constraint personal_transactions_owner_key unique (user_id,id);
create unique index personal_installment_group_number on public.personal_transactions(user_id,installment_group_id,installment_number) where installment_group_id is not null;

create table public.personal_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('bank','jar','investment','asset','liability')),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  opening_amount numeric(14,2) not null default 0 check (kind = 'bank' or opening_amount >= 0),
  target_amount numeric(14,2) check (target_amount is null or (kind = 'jar' and target_amount > 0)),
  current_value numeric(14,2) check (current_value is null or (kind in ('investment','asset','liability') and current_value >= 0)),
  notes text not null default '' check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  unique(user_id,id)
);
create index personal_accounts_user_kind on public.personal_accounts(user_id,kind);

create table public.personal_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  transaction_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  payment_date date not null,
  bank_id uuid,
  created_at timestamptz not null default now(),
  constraint personal_payment_transaction_owner foreign key (user_id,transaction_id) references public.personal_transactions(user_id,id) on delete cascade,
  constraint personal_payment_bank_owner foreign key (user_id,bank_id) references public.personal_accounts(user_id,id) on delete restrict
);
create index personal_payments_user_transaction on public.personal_payments(user_id,transaction_id);
create index personal_payments_user_date on public.personal_payments(user_id,payment_date desc);
create index personal_payments_user_bank on public.personal_payments(user_id,bank_id) where bank_id is not null;

create table public.personal_account_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  from_account_id uuid,
  to_account_id uuid,
  amount numeric(14,2) not null check (amount > 0),
  movement_date date not null,
  description text not null check (char_length(btrim(description)) between 1 and 180),
  created_at timestamptz not null default now(),
  check (from_account_id is not null or to_account_id is not null),
  check (from_account_id is null or to_account_id is null or from_account_id <> to_account_id),
  constraint personal_movement_source_owner foreign key(user_id,from_account_id) references public.personal_accounts(user_id,id) on delete restrict,
  constraint personal_movement_destination_owner foreign key(user_id,to_account_id) references public.personal_accounts(user_id,id) on delete restrict
);
create index personal_movements_user_date on public.personal_account_movements(user_id,movement_date desc);
create index personal_movements_user_source on public.personal_account_movements(user_id,from_account_id) where from_account_id is not null;
create index personal_movements_user_destination on public.personal_account_movements(user_id,to_account_id) where to_account_id is not null;

alter table public.personal_accounts enable row level security;
alter table public.personal_payments enable row level security;
alter table public.personal_account_movements enable row level security;
revoke all on public.personal_accounts,public.personal_payments,public.personal_account_movements from public,anon,authenticated;
grant select,insert,update,delete on public.personal_accounts to authenticated;
grant select,insert,delete on public.personal_payments,public.personal_account_movements to authenticated;
create policy personal_accounts_account_only on public.personal_accounts for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy personal_payments_account_only on public.personal_payments for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy personal_movements_account_only on public.personal_account_movements for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Preserve historical paid entries as one payment event, without duplicating revenue or expenses.
insert into public.personal_payments(user_id,transaction_id,amount,payment_date)
select user_id,id,amount,coalesce(settled_date,due_date) from public.personal_transactions where status='settled';

-- Lock the parent before recording a payment: simultaneous partial payments cannot overpay it.
create function public.personal_payment_validate() returns trigger language plpgsql security invoker set search_path='' as $$
declare expected numeric; already numeric;
begin
  select t.amount into expected from public.personal_transactions t where t.user_id=new.user_id and t.id=new.transaction_id for update;
  if not found then raise exception 'Lançamento indisponível'; end if;
  if new.bank_id is not null and not exists (
    select 1 from public.personal_accounts a where a.user_id=new.user_id and a.id=new.bank_id and a.kind='bank'
  ) then raise exception 'Conta bancária inválida'; end if;
  select coalesce(sum(p.amount),0) into already from public.personal_payments p where p.user_id=new.user_id and p.transaction_id=new.transaction_id;
  if already+new.amount>expected then raise exception 'O valor da baixa ultrapassa o saldo pendente'; end if;
  return new;
end;
$$;
create trigger personal_payment_validate_before before insert on public.personal_payments for each row execute function public.personal_payment_validate();

create function public.personal_payment_sync() returns trigger language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; txn uuid; expected numeric; paid numeric; last_paid date;
begin
  if tg_op='DELETE' then owner_id:=old.user_id; txn:=old.transaction_id; else owner_id:=new.user_id; txn:=new.transaction_id; end if;
  select t.amount into expected from public.personal_transactions t where t.user_id=owner_id and t.id=txn for update;
  if not found then return null; end if;
  select coalesce(sum(p.amount),0), max(p.payment_date) into paid,last_paid from public.personal_payments p where p.user_id=owner_id and p.transaction_id=txn;
  update public.personal_transactions set
    status=case when paid=expected then 'settled' else 'pending' end,
    settled_date=case when paid=expected then last_paid else null end
  where user_id=owner_id and id=txn;
  return null;
end;
$$;
create trigger personal_payment_sync_after after insert or delete on public.personal_payments for each row execute function public.personal_payment_sync();

-- Do not let editing a transaction change the original amount or direction of completed cash events.
create function public.personal_transaction_protect_payment() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (new.amount is distinct from old.amount or new.kind is distinct from old.kind) and exists(
    select 1 from public.personal_payments p where p.user_id=old.user_id and p.transaction_id=old.id
  ) then raise exception 'Remova as baixas antes de alterar o valor ou tipo do lançamento'; end if;
  return new;
end;
$$;
create trigger personal_transaction_protect_before before update on public.personal_transactions for each row execute function public.personal_transaction_protect_payment();

-- Keep already-open older Zappfy clients compatible while the UI is updated.
create function public.personal_transaction_legacy_status() returns trigger language plpgsql security invoker set search_path='' as $$
declare already numeric;
begin
  if pg_trigger_depth()>1 then return null; end if;
  if tg_op='UPDATE' and old.status='settled' and new.status='pending' then
    delete from public.personal_payments where user_id=new.user_id and transaction_id=new.id;
  elsif new.status='settled' then
    select coalesce(sum(amount),0) into already from public.personal_payments where user_id=new.user_id and transaction_id=new.id;
    if already<new.amount then
      insert into public.personal_payments(user_id,transaction_id,amount,payment_date)
      values(new.user_id,new.id,new.amount-already,coalesce(new.settled_date,new.due_date));
    end if;
  end if;
  return null;
end;
$$;
create trigger personal_transaction_legacy_after after insert or update on public.personal_transactions for each row execute function public.personal_transaction_legacy_status();

create function public.personal_account_kind_immutable() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.kind is distinct from old.kind then raise exception 'O tipo de conta não pode ser alterado'; end if;
  return new;
end;
$$;
create trigger personal_account_kind_before before update on public.personal_accounts for each row execute function public.personal_account_kind_immutable();

create function public.personal_movement_validate() returns trigger language plpgsql security invoker set search_path='' as $$
declare source_kind text; dest_kind text; opening numeric; balance numeric;
begin
  -- Deterministic lock ordering also serializes concurrent withdrawals.
  perform a.id from public.personal_accounts a where a.user_id=new.user_id and a.id in (new.from_account_id,new.to_account_id) order by a.id for update;
  if new.from_account_id is not null then
    select a.kind,a.opening_amount into source_kind,opening from public.personal_accounts a where a.user_id=new.user_id and a.id=new.from_account_id;
    if source_kind is null or source_kind not in ('bank','jar','investment') then raise exception 'Conta de origem inválida'; end if;
    if source_kind in ('jar','investment') then
      select opening+coalesce(sum(case when to_account_id=new.from_account_id then amount else -amount end),0) into balance
      from public.personal_account_movements where user_id=new.user_id and (from_account_id=new.from_account_id or to_account_id=new.from_account_id);
      if new.amount>balance then raise exception 'Saldo insuficiente para retirar'; end if;
    end if;
  end if;
  if new.to_account_id is not null then
    select a.kind into dest_kind from public.personal_accounts a where a.user_id=new.user_id and a.id=new.to_account_id;
    if dest_kind is null or dest_kind not in ('bank','jar','investment') then raise exception 'Conta de destino inválida'; end if;
  end if;
  return new;
end;
$$;
create trigger personal_movement_validate_before before insert on public.personal_account_movements for each row execute function public.personal_movement_validate();

revoke execute on function public.personal_payment_validate(),public.personal_payment_sync(),public.personal_transaction_protect_payment(),public.personal_transaction_legacy_status(),public.personal_account_kind_immutable(),public.personal_movement_validate() from public,anon,authenticated;
