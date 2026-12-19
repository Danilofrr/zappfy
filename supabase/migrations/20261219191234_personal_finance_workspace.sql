-- Personal finance data belongs to the authenticated account, never to a store.
create table public.personal_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  credit_limit numeric(14,2) check (credit_limit is null or credit_limit > 0),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table public.personal_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  description text not null check (char_length(btrim(description)) between 1 and 180),
  category text not null check (char_length(btrim(category)) between 1 and 60),
  expense_type text not null default 'variable' check (expense_type in ('fixed', 'variable')),
  amount numeric(14,2) not null check (amount > 0),
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'settled')),
  settled_date date,
  card_id uuid,
  created_at timestamptz not null default now(),
  constraint personal_transaction_settlement_consistent check ((status = 'settled') = (settled_date is not null)),
  constraint personal_transaction_card_expense check (card_id is null or kind = 'expense'),
  constraint personal_transaction_card_owner foreign key (user_id, card_id)
    references public.personal_cards(user_id, id) on delete restrict
);

create index personal_transactions_user_due_idx on public.personal_transactions(user_id, due_date desc);
create index personal_transactions_user_card_idx on public.personal_transactions(user_id, card_id) where card_id is not null;

alter table public.personal_cards enable row level security;
alter table public.personal_transactions enable row level security;
revoke all on public.personal_cards, public.personal_transactions from public, anon, authenticated;
grant select, insert, update, delete on public.personal_cards, public.personal_transactions to authenticated;

create policy personal_cards_account_only on public.personal_cards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy personal_transactions_account_only on public.personal_transactions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
