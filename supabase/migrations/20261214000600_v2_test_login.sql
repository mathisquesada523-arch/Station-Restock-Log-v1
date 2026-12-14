-- Testing-phase badge + PIN sign-in (owner decision, Dec 14, 2026). See supabase/functions/pin-login.
-- Holds only the SHA-256 hash of the shared PIN; the PIN itself is never in Git.
-- RLS on with no policies and no grants: only the service role (the Edge Function) can read it.
-- Drop this table and the pin-login function before real use.
create table public.test_login (
  id boolean primary key default true check (id),
  pin_sha256 text not null check (pin_sha256 ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);

alter table public.test_login enable row level security;
revoke all on public.test_login from anon, authenticated;
