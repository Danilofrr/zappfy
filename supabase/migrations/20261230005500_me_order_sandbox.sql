-- Sandbox state never changes delivery, payment, inventory or courier assignments.
create table if not exists public.me_order_sandbox (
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
create index if not exists me_order_sandbox_store on public.me_order_sandbox(store_id,owner_id);
alter table public.me_order_sandbox enable row level security;
revoke all on public.me_order_sandbox from public,anon,authenticated;
grant select,insert,update,delete on public.me_order_sandbox to service_role;
