create table if not exists public.me_sandbox (
 store_id uuid primary key references public.stores on delete cascade,
 owner_id uuid not null references auth.users on delete cascade,
 nonce uuid unique, valid_until timestamptz,
 access_token text, refresh_token text, expires_at timestamptz,
 origin text, packages jsonb not null default '{}',
 updated_at timestamptz not null default now()
);
alter table public.me_sandbox enable row level security;
revoke all on public.me_sandbox from public, anon, authenticated;
grant select, insert, update, delete on public.me_sandbox to service_role;
