create table if not exists public.me_sandbox_senders (
  store_id uuid not null references public.stores(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sender jsonb not null check (jsonb_typeof(sender) = 'object' and octet_length(sender::text) <= 4096),
  primary key (store_id, owner_id)
);
alter table public.me_sandbox_senders enable row level security;
revoke all on public.me_sandbox_senders from public, anon, authenticated;
grant select, insert, update, delete on public.me_sandbox_senders to authenticated;
drop policy if exists manage_own_sender on public.me_sandbox_senders;
create policy manage_own_sender on public.me_sandbox_senders for all to authenticated
using (owner_id = (select auth.uid()) and exists (
  select 1 from public.stores s where s.id = me_sandbox_senders.store_id and s.owner_id = (select auth.uid())
))
with check (owner_id = (select auth.uid()) and exists (
  select 1 from public.stores s where s.id = me_sandbox_senders.store_id and s.owner_id = (select auth.uid())
));
