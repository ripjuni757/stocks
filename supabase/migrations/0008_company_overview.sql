-- Company overview: extra SEC figures (revenue, net income, equity, growth) and analyst data (Nasdaq: past results
-- vs estimates, EPS forecasts, forward PEG), plus trailing dividends. Server-side caches only.
alter table public.mc_fundamentals add column if not exists extra jsonb;
create table if not exists public.mc_analyst (
  symbol text primary key,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.mc_analyst enable row level security;
revoke all on public.mc_analyst from anon, authenticated;
grant all on public.mc_analyst to service_role;
-- Refetch SEC figures with the new fields.
update public.mc_fundamentals set updated_at = now() - interval '30 days';
