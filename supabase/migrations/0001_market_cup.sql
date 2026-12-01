-- Market Cup: stock market competition schema (all objects prefixed mc_ so they can share a project)
-- Tables: profiles, contests, portfolios, positions, trades, quotes, symbols, equity_snapshots
-- Writes to money tables happen only through security-definer functions; clients read.

create extension if not exists pg_trgm with schema extensions;

-- ---------- Profiles ----------
create table public.mc_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Trader' check (char_length(display_name) between 1 and 32),
  created_at timestamptz not null default now()
);

create or replace function public.mc_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mc_profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
                  nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                  'Trader'), 32)
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger mc_on_auth_user_created
  after insert on auth.users
  for each row execute function public.mc_handle_new_user();

-- ---------- Contests ----------
create table public.mc_contests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 280),
  host_id uuid references auth.users(id) on delete cascade,
  is_official boolean not null default false,
  starting_cash numeric(14,2) not null check (starting_cash > 0 and starting_cash <= 10000000),
  fee numeric(8,2) not null default 0 check (fee >= 0 and fee <= 100),
  allow_shorts boolean not null default true,
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index mc_contests_host_idx on public.mc_contests(host_id);

-- ---------- Portfolios, positions, trades ----------
create table public.mc_portfolios (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.mc_contests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  cash numeric(18,4) not null,
  starting_cash numeric(14,2) not null,
  joined_at timestamptz not null default now(),
  unique (contest_id, user_id)
);
create index mc_portfolios_user_idx on public.mc_portfolios(user_id);

create table public.mc_positions (
  portfolio_id uuid not null references public.mc_portfolios(id) on delete cascade,
  symbol text not null,
  qty bigint not null check (qty <> 0),
  avg_price numeric(18,4) not null,
  primary key (portfolio_id, symbol)
);
create index mc_positions_symbol_idx on public.mc_positions(symbol);

create table public.mc_trades (
  id bigint generated always as identity primary key,
  portfolio_id uuid not null references public.mc_portfolios(id) on delete cascade,
  symbol text not null,
  side text not null check (side in ('buy','sell','short','cover')),
  qty bigint not null check (qty > 0),
  price numeric(18,4) not null,
  fee numeric(8,2) not null default 0,
  created_at timestamptz not null default now()
);
create index mc_trades_portfolio_idx on public.mc_trades(portfolio_id, created_at desc);

create table public.mc_equity_snapshots (
  portfolio_id uuid not null references public.mc_portfolios(id) on delete cascade,
  day date not null,
  equity numeric(18,2) not null,
  primary key (portfolio_id, day)
);

-- ---------- Market data cache ----------
create table public.mc_quotes (
  symbol text primary key,
  price numeric(18,4) not null,
  prev_close numeric(18,4),
  day_open numeric(18,4),
  day_high numeric(18,4),
  day_low numeric(18,4),
  quote_time timestamptz,
  watch_until timestamptz,
  updated_at timestamptz not null default now()
);

-- Clock, top movers and most active, written by the scheduled job; one row.
create table public.mc_market_state (
  id int primary key default 1 check (id = 1),
  clock jsonb,
  gainers jsonb not null default '[]',
  losers jsonb not null default '[]',
  actives jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

create table public.mc_symbols (
  symbol text primary key,
  name text not null default '',
  exchange text not null default '',
  tradable boolean not null default true,
  updated_at timestamptz not null default now()
);
create index mc_symbols_name_trgm on public.mc_symbols using gin (lower(name) extensions.gin_trgm_ops);

-- ---------- Row level security ----------
alter table public.mc_profiles enable row level security;
alter table public.mc_contests enable row level security;
alter table public.mc_portfolios enable row level security;
alter table public.mc_positions enable row level security;
alter table public.mc_trades enable row level security;
alter table public.mc_equity_snapshots enable row level security;
alter table public.mc_quotes enable row level security;
alter table public.mc_symbols enable row level security;
alter table public.mc_market_state enable row level security;

create policy "profiles are public" on public.mc_profiles for select using (true);
create policy "users edit own profile" on public.mc_profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "contests are public" on public.mc_contests for select using (true);
create policy "users host contests" on public.mc_contests for insert to authenticated
  with check ((select auth.uid()) = host_id and is_official = false);
create policy "hosts delete own contests" on public.mc_contests for delete to authenticated
  using ((select auth.uid()) = host_id and is_official = false);

create policy "portfolios are public" on public.mc_portfolios for select using (true);
create policy "positions are public" on public.mc_positions for select using (true);
create policy "snapshots are public" on public.mc_equity_snapshots for select using (true);
create policy "own trades" on public.mc_trades for select to authenticated
  using (exists (select 1 from public.mc_portfolios p where p.id = portfolio_id and p.user_id = (select auth.uid())));
create policy "quotes are public" on public.mc_quotes for select using (true);
create policy "symbols are public" on public.mc_symbols for select using (true);
create policy "market state is public" on public.mc_market_state for select using (true);

-- Table privileges (row-level security above decides which rows).
-- Clients may only update display_name on profiles and create/delete their own contests; no direct writes to money tables.
grant select on public.mc_profiles, public.mc_contests, public.mc_portfolios, public.mc_positions, public.mc_trades,
  public.mc_equity_snapshots, public.mc_quotes, public.mc_symbols, public.mc_market_state to anon, authenticated;
revoke insert, update, delete on public.mc_profiles, public.mc_portfolios, public.mc_positions, public.mc_trades,
  public.mc_equity_snapshots, public.mc_quotes, public.mc_symbols, public.mc_market_state from anon, authenticated;
revoke update on public.mc_contests from anon, authenticated;
revoke insert, delete on public.mc_contests from anon;
grant insert, delete on public.mc_contests to authenticated;
grant update (display_name) on public.mc_profiles to authenticated;
grant all on public.mc_profiles, public.mc_contests, public.mc_portfolios, public.mc_positions, public.mc_trades,
  public.mc_equity_snapshots, public.mc_quotes, public.mc_symbols, public.mc_market_state to service_role;

-- ---------- Functions ----------
create or replace function public.mc_et_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/New_York')::date $$;

-- Join a contest: creates the portfolio with the contest's starting cash.
create or replace function public.mc_join_contest(p_contest uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  c public.mc_contests%rowtype;
  pid uuid;
begin
  if uid is null then raise exception 'Sign in to join a contest.'; end if;
  select * into c from public.mc_contests where id = p_contest;
  if not found then raise exception 'That contest no longer exists.'; end if;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  insert into public.mc_profiles (id) values (uid) on conflict (id) do nothing;
  insert into public.mc_portfolios (contest_id, user_id, cash, starting_cash)
  values (c.id, uid, c.starting_cash, c.starting_cash)
  on conflict (contest_id, user_id) do nothing
  returning id into pid;
  if pid is null then
    select id into pid from public.mc_portfolios where contest_id = c.id and user_id = uid;
  end if;
  return pid;
end $$;

-- Execute an order at a server-fetched price. Called only by the place-order edge function.
create or replace function public.mc_execute_trade(
  p_user uuid, p_portfolio uuid, p_symbol text, p_side text, p_qty bigint, p_price numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pf public.mc_portfolios%rowtype;
  c public.mc_contests%rowtype;
  pos_qty bigint;
  pos_avg numeric;
  mv numeric;
  short_liab numeric;
  equity numeric;
  gross numeric;
  fee numeric;
  new_qty bigint;
  new_avg numeric;
  new_cash numeric;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Enter a whole number of shares.'; end if;
  if p_qty > 10000000 then raise exception 'That order is too large.'; end if;
  if p_side not in ('buy','sell','short','cover') then raise exception 'Unknown order type.'; end if;
  if p_price is null or p_price <= 0 then raise exception 'No live price is available for % right now.', p_symbol; end if;

  select * into pf from public.mc_portfolios where id = p_portfolio for update;
  if not found or pf.user_id <> p_user then raise exception 'Portfolio not found.'; end if;
  select * into c from public.mc_contests where id = pf.contest_id;
  if public.mc_et_today() < c.starts_on then raise exception 'Trading in this contest opens %.', to_char(c.starts_on, 'FMMonth FMDD, YYYY'); end if;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;

  select qty, avg_price into pos_qty, pos_avg from public.mc_positions where portfolio_id = p_portfolio and symbol = p_symbol;
  pos_qty := coalesce(pos_qty, 0);
  pos_avg := coalesce(pos_avg, 0);

  select coalesce(sum(p.qty * (case when p.symbol = p_symbol then p_price else coalesce(q.price, p.avg_price) end)), 0),
         coalesce(sum(case when p.qty < 0 then -p.qty * (case when p.symbol = p_symbol then p_price else coalesce(q.price, p.avg_price) end) else 0 end), 0)
    into mv, short_liab
    from public.mc_positions p left join public.mc_quotes q on q.symbol = p.symbol
   where p.portfolio_id = p_portfolio;
  equity := pf.cash + mv;
  gross := p_qty * p_price;
  fee := c.fee;

  if p_side = 'buy' then
    if pos_qty < 0 then raise exception 'You are short %. Use Cover to buy it back.', p_symbol; end if;
    if gross + fee > pf.cash - short_liab + 0.005 then
      raise exception 'Not enough buying power. You can afford % shares.', greatest(0, floor((pf.cash - short_liab - fee) / p_price))::bigint;
    end if;
    new_qty := pos_qty + p_qty;
    new_avg := (pos_qty * pos_avg + gross) / new_qty;
    new_cash := pf.cash - gross - fee;
  elsif p_side = 'sell' then
    if pos_qty <= 0 then raise exception 'You don''t own any %.', p_symbol; end if;
    if p_qty > pos_qty then raise exception 'You own % shares of %.', pos_qty, p_symbol; end if;
    new_qty := pos_qty - p_qty;
    new_avg := pos_avg;
    new_cash := pf.cash + gross - fee;
  elsif p_side = 'short' then
    if not c.allow_shorts then raise exception 'Short selling is turned off in this contest.'; end if;
    if pos_qty > 0 then raise exception 'Sell your % shares before shorting it.', p_symbol; end if;
    if short_liab + gross > equity + 0.005 then
      raise exception 'Shorts can''t exceed your account value. Your limit is % shares.', greatest(0, floor((equity - short_liab) / p_price))::bigint;
    end if;
    if fee > pf.cash then raise exception 'Not enough cash for the trade fee.'; end if;
    new_qty := pos_qty - p_qty;
    new_avg := ((-pos_qty) * pos_avg + gross) / (-new_qty);
    new_cash := pf.cash + gross - fee;
  else
    if pos_qty >= 0 then raise exception 'You have no short position in %.', p_symbol; end if;
    if p_qty > -pos_qty then raise exception 'You are short % shares of %.', -pos_qty, p_symbol; end if;
    if gross + fee > pf.cash + 0.005 then raise exception 'Not enough cash to cover.'; end if;
    new_qty := pos_qty + p_qty;
    new_avg := pos_avg;
    new_cash := pf.cash - gross - fee;
  end if;

  update public.mc_portfolios set cash = round(new_cash, 4) where id = p_portfolio;
  if new_qty = 0 then
    delete from public.mc_positions where portfolio_id = p_portfolio and symbol = p_symbol;
  else
    insert into public.mc_positions (portfolio_id, symbol, qty, avg_price)
    values (p_portfolio, p_symbol, new_qty, round(new_avg, 4))
    on conflict (portfolio_id, symbol) do update set qty = excluded.qty, avg_price = excluded.avg_price;
  end if;
  insert into public.mc_trades (portfolio_id, symbol, side, qty, price, fee)
  values (p_portfolio, p_symbol, p_side, p_qty, p_price, fee);

  return jsonb_build_object('symbol', p_symbol, 'side', p_side, 'qty', p_qty, 'price', p_price,
                            'fee', fee, 'cash', round(new_cash, 2), 'position', new_qty);
end $$;

-- Standings for one contest, valued at the latest cached quotes.
create or replace function public.mc_leaderboard(p_contest uuid)
returns table (portfolio_id uuid, user_id uuid, display_name text, equity numeric, starting_cash numeric,
               day_change numeric, positions int)
language sql stable set search_path = '' as $$
  select pf.id, pf.user_id, pr.display_name,
         round(pf.cash + coalesce(sum(p.qty * coalesce(q.price, p.avg_price)), 0), 2) as equity,
         pf.starting_cash,
         round(coalesce(sum(p.qty * (coalesce(q.price, p.avg_price) - coalesce(q.prev_close, q.price, p.avg_price))), 0), 2),
         count(p.symbol)::int
    from public.mc_portfolios pf
    join public.mc_profiles pr on pr.id = pf.user_id
    left join public.mc_positions p on p.portfolio_id = pf.id
    left join public.mc_quotes q on q.symbol = p.symbol
   where pf.contest_id = p_contest
   group by pf.id, pr.display_name
   order by 4 desc, pf.joined_at asc
$$;

-- Symbol search across every listed stock.
create or replace function public.mc_search_symbols(q text)
returns table (symbol text, name text, exchange text)
language sql stable set search_path = '' as $$
  select s.symbol, s.name, s.exchange
    from public.mc_symbols s
   where s.tradable
     and length(trim(q)) > 0
     and (s.symbol ilike upper(trim(q)) || '%' or lower(s.name) like '%' || lower(trim(q)) || '%')
   order by (s.symbol = upper(trim(q))) desc, (s.symbol ilike upper(trim(q)) || '%') desc, length(s.symbol), s.symbol
   limit 12
$$;

-- Symbols that need fresh prices: everything held in a live contest.
create or replace function public.mc_held_symbols()
returns setof text language sql stable set search_path = '' as $$
  select distinct p.symbol
    from public.mc_positions p
    join public.mc_portfolios pf on pf.id = p.portfolio_id
    join public.mc_contests c on c.id = pf.contest_id
   where public.mc_et_today() between c.starts_on and c.ends_on + 1
  union
  select q.symbol from public.mc_quotes q where q.watch_until > now()
$$;

-- End-of-day equity snapshot for every portfolio in a running contest.
create or replace function public.mc_snapshot_equity()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.mc_equity_snapshots (portfolio_id, day, equity)
  select pf.id, public.mc_et_today(), round(pf.cash + coalesce(sum(p.qty * coalesce(q.price, p.avg_price)), 0), 2)
    from public.mc_portfolios pf
    join public.mc_contests c on c.id = pf.contest_id
    left join public.mc_positions p on p.portfolio_id = pf.id
    left join public.mc_quotes q on q.symbol = p.symbol
   where public.mc_et_today() between c.starts_on and c.ends_on
   group by pf.id
  on conflict (portfolio_id, day) do update set equity = excluded.equity;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lock down function access.
revoke execute on function public.mc_execute_trade(uuid, uuid, text, text, bigint, numeric) from public, anon, authenticated;
revoke execute on function public.mc_snapshot_equity() from public, anon, authenticated;
revoke execute on function public.mc_held_symbols() from public, anon, authenticated;
revoke execute on function public.mc_handle_new_user() from public, anon, authenticated;
revoke execute on function public.mc_join_contest(uuid) from public, anon;
grant execute on function public.mc_join_contest(uuid) to authenticated;
grant execute on function public.mc_execute_trade(uuid, uuid, text, text, bigint, numeric) to service_role;
grant execute on function public.mc_snapshot_equity() to service_role;
grant execute on function public.mc_held_symbols() to service_role;
grant execute on function public.mc_leaderboard(uuid), public.mc_search_symbols(text), public.mc_et_today() to anon, authenticated;

-- ---------- Seed: the official contest ----------
insert into public.mc_contests (name, description, is_official, starting_cash, fee, allow_shorts, starts_on, ends_on)
values ('Winter Open 2026',
        'The official Market Cup season. Start with $100,000 in practice cash, no trading fees, short selling allowed. Highest account value at the final bell wins.',
        true, 100000, 0, true, date '2026-11-30', date '2027-02-26');
