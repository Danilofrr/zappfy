create table if not exists public.me_live (
 store_id uuid primary key references public.stores on delete cascade,
 owner_id uuid not null references auth.users on delete cascade,
 nonce uuid unique, valid_until timestamptz,
 access_token text, refresh_token text, expires_at timestamptz,
 origin text, packages jsonb not null default '{}',
 updated_at timestamptz not null default now()
);
alter table public.me_live enable row level security;
revoke all on public.me_live from public, anon, authenticated;
grant select, insert, update, delete on public.me_live to service_role;
create table if not exists public.me_order_live (
 order_id uuid primary key references public.orders(id) on delete cascade,
 store_id uuid not null references public.stores(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 shipment_id uuid unique,
 stage text not null check(stage in ('creating','checkout','paying','generate','generating','print','cancelled')),
 service text not null,
 price numeric(12,2) not null,
 tracking text,
 shipment_status text,
 event_at timestamptz,
 updated_at timestamptz not null default now()
);
create index if not exists me_order_live_store on public.me_order_live(store_id,owner_id);
alter table public.me_order_live enable row level security;
revoke all on public.me_order_live from public,anon,authenticated;
grant select,insert,update,delete on public.me_order_live to service_role;
create table if not exists public.me_live_senders (
  store_id uuid not null references public.stores(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sender jsonb not null check (jsonb_typeof(sender) = 'object' and octet_length(sender::text) <= 4096),
  primary key (store_id, owner_id)
);
alter table public.me_live_senders enable row level security;
revoke all on public.me_live_senders from public, anon, authenticated;
grant select, insert, update, delete on public.me_live_senders to authenticated;
drop policy if exists manage_own_sender on public.me_live_senders;
create policy manage_own_sender on public.me_live_senders for all to authenticated
using (owner_id = (select auth.uid()) and exists (
  select 1 from public.stores s where s.id = me_live_senders.store_id and s.owner_id = (select auth.uid())
))
with check (owner_id = (select auth.uid()) and exists (
  select 1 from public.stores s where s.id = me_live_senders.store_id and s.owner_id = (select auth.uid())
));

-- Preserve package preferences for the same owner only. No Sandbox OAuth, contacts or shipments.
insert into public.me_live(store_id,owner_id,origin,packages)
select m.store_id,m.owner_id,m.origin,m.packages from public.me_sandbox m
join public.stores s on s.id=m.store_id and s.owner_id=m.owner_id
on conflict(store_id) do nothing;
