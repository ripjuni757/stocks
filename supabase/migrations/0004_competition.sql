-- Tradepit competition features:
--   private contests with join codes, host tools, contest rules, limit/stop orders, corporate actions
--   (splits, dividends, renames, mergers, worthless removals), final standings, watchlists, price alerts,
--   notifications.

-- ---------- Contests: visibility, join codes, rules, final standings ----------
create or replace function public.mc_new_join_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(6);
  out text := '';
begin
  for i in 0..5 loop out := out || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  return out;
end $$;

alter table public.mc_contests
  add column visibility text not null default 'public' check (visibility in ('public', 'private')),
  add column join_code text not null default public.mc_new_join_code(),
  add column max_position_pct numeric(5,2) check (max_position_pct is null or (max_position_pct >= 1 and max_position_pct <= 100)),
  add column min_price numeric(10,2) check (min_price is null or (min_price > 0 and min_price <= 1000)),
  add column max_trades_per_day int check (max_trades_per_day is null or (max_trades_per_day between 1 and 1000)),
  add column allowed_symbols text[] check (allowed_symbols is null or cardinality(allowed_symbols) <= 500),
  add column finalized_at timestamptz;
alter table public.mc_contests add constraint mc_contests_join_code_key unique (join_code);

-- Server-managed fields can't be chosen by the host.
create or replace function public.mc_contest_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.join_code := public.mc_new_join_code();
  new.finalized_at := null;
  new.created_at := now();
  if new.allowed_symbols is not null then
    new.allowed_symbols := (select array_agg(distinct upper(trim(s))) from unnest(new.allowed_symbols) s
                             where upper(trim(s)) ~ '^[A-Z][A-Z0-9.]{0,9}$');
    if new.allowed_symbols is not null and cardinality(new.allowed_symbols) = 0 then new.allowed_symbols := null; end if;
  end if;
  return new;
end $$;
create trigger mc_contest_defaults before insert on public.mc_contests
  for each row execute function public.mc_contest_defaults();

-- Private contests are visible only to their host and players.
drop policy "contests are public" on public.mc_contests;
create policy "contests are visible" on public.mc_contests for select using (
  visibility = 'public'
  or host_id = (select auth.uid())
  or exists (select 1 from public.mc_portfolios p where p.contest_id = mc_contests.id and p.user_id = (select auth.uid()))
);

-- Hosts can see every trade in their contests; players see their own.
create policy "hosts see contest trades" on public.mc_trades for select to authenticated using (
  exists (select 1 from public.mc_portfolios p join public.mc_contests c on c.id = p.contest_id
           where p.id = portfolio_id and c.host_id = (select auth.uid()))
);

-- Join a public contest by id, or any contest you host.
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
  if c.visibility = 'private' and c.host_id is distinct from uid
     and not exists (select 1 from public.mc_portfolios where contest_id = c.id and user_id = uid) then
    raise exception 'This contest is private. Ask the host for its join code.';
  end if;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  insert into public.mc_profiles (id) values (uid) on conflict (id) do nothing;
  insert into public.mc_portfolios (contest_id, user_id, cash, starting_cash)
  values (c.id, uid, c.starting_cash, c.starting_cash)
  on conflict (contest_id, user_id) do nothing
  returning id into pid;
  if pid is null then select id into pid from public.mc_portfolios where contest_id = c.id and user_id = uid; end if;
  return pid;
end $$;

-- Look up a contest by its join code (for the invite link preview).
create or replace function public.mc_contest_by_code(p_code text)
returns table (id uuid, name text, description text, visibility text, starting_cash numeric, fee numeric, allow_shorts boolean,
               starts_on date, ends_on date, players int, max_position_pct numeric, min_price numeric,
               max_trades_per_day int, allowed_symbols text[], joined boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.description, c.visibility, c.starting_cash, c.fee, c.allow_shorts, c.starts_on, c.ends_on,
         (select count(*)::int from public.mc_portfolios p where p.contest_id = c.id),
         c.max_position_pct, c.min_price, c.max_trades_per_day, c.allowed_symbols,
         exists (select 1 from public.mc_portfolios p where p.contest_id = c.id and p.user_id = auth.uid())
    from public.mc_contests c
   where c.join_code = upper(trim(p_code)) and auth.uid() is not null
$$;

create or replace function public.mc_join_by_code(p_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  c public.mc_contests%rowtype;
begin
  if uid is null then raise exception 'Sign in to join a contest.'; end if;
  select * into c from public.mc_contests where join_code = upper(trim(p_code));
  if not found then raise exception 'No contest has the code %.', upper(trim(p_code)); end if;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  insert into public.mc_profiles (id) values (uid) on conflict (id) do nothing;
  insert into public.mc_portfolios (contest_id, user_id, cash, starting_cash)
  values (c.id, uid, c.starting_cash, c.starting_cash)
  on conflict (contest_id, user_id) do nothing;
  return c.id;
end $$;

-- Host tools: remove a player, settle a stock that stopped trading.
create or replace function public.mc_remove_player(p_contest uuid, p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not exists (select 1 from public.mc_contests where id = p_contest and host_id = auth.uid() and not is_official) then
    raise exception 'Only the host can remove players.';
  end if;
  if p_user = auth.uid() then raise exception 'Use Leave contest to remove yourself.'; end if;
  delete from public.mc_portfolios where contest_id = p_contest and user_id = p_user;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- ---------- Activity log for corporate actions and settlements ----------
create table public.mc_adjustments (
  id bigint generated always as identity primary key,
  portfolio_id uuid not null references public.mc_portfolios(id) on delete cascade,
  symbol text not null,
  kind text not null check (kind in ('split', 'dividend', 'rename', 'cash_merger', 'stock_merger', 'worthless', 'settled')),
  qty_before bigint,
  qty_after bigint,
  cash_change numeric(18,4) not null default 0,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index mc_adjustments_portfolio_idx on public.mc_adjustments(portfolio_id, created_at desc);
alter table public.mc_adjustments enable row level security;
create policy "own adjustments" on public.mc_adjustments for select to authenticated using (
  exists (select 1 from public.mc_portfolios p where p.id = portfolio_id and p.user_id = (select auth.uid()))
  or exists (select 1 from public.mc_portfolios p join public.mc_contests c on c.id = p.contest_id
              where p.id = portfolio_id and c.host_id = (select auth.uid()))
);

-- ---------- Notifications ----------
create table public.mc_notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  symbol text,
  contest_id uuid,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index mc_notifications_user_idx on public.mc_notifications(user_id, created_at desc);
alter table public.mc_notifications enable row level security;
create policy "own notifications" on public.mc_notifications for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.mc_notify(p_user uuid, p_kind text, p_title text, p_body text, p_symbol text, p_contest uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.mc_notifications (user_id, kind, title, body, symbol, contest_id)
  values (p_user, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 600), p_symbol, p_contest)
$$;

create or replace function public.mc_mark_notifications_read()
returns void language sql security definer set search_path = '' as $$
  update public.mc_notifications set read_at = now() where user_id = auth.uid() and read_at is null
$$;

-- Settle every position in a stock that is no longer trading, at a price the host chooses.
create or replace function public.mc_settle_position(p_contest uuid, p_symbol text, p_price numeric)
returns int language plpgsql security definer set search_path = '' as $$
declare
  c public.mc_contests%rowtype;
  r record;
  n int := 0;
begin
  select * into c from public.mc_contests where id = p_contest;
  if not found or (c.host_id is distinct from auth.uid() and auth.role() <> 'service_role') then
    raise exception 'Only the host can settle positions.';
  end if;
  if p_price is null or p_price < 0 then raise exception 'Enter a settlement price of $0 or more.'; end if;
  if exists (select 1 from public.mc_symbols where symbol = p_symbol and tradable) then
    raise exception '% is still trading. Players can sell or cover it themselves.', p_symbol;
  end if;
  for r in select p.portfolio_id, p.qty, pf.user_id from public.mc_positions p
             join public.mc_portfolios pf on pf.id = p.portfolio_id
            where pf.contest_id = p_contest and p.symbol = p_symbol for update of p loop
    update public.mc_portfolios set cash = cash + r.qty * p_price where id = r.portfolio_id;
    delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
    insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
    values (r.portfolio_id, p_symbol, 'settled', r.qty, 0, r.qty * p_price,
            format('%s stopped trading. The host settled it at $%s a share.', p_symbol, to_char(p_price, 'FM999999990.00')));
    perform public.mc_notify(r.user_id, 'settled', format('%s position settled', p_symbol),
      format('%s stopped trading. The host of %s closed your %s shares at $%s.', p_symbol, c.name, abs(r.qty), to_char(p_price, 'FM999999990.00')),
      p_symbol, p_contest);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- Trades: contest rules ----------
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
  today_trades int;
  cap numeric;
  cap_shares bigint;
  opening boolean := p_side in ('buy', 'short');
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

  -- Contest rules (selling and covering are always allowed, except for the daily trade limit).
  if opening and c.allowed_symbols is not null and not (p_symbol = any (c.allowed_symbols)) then
    raise exception '% isn''t on this contest''s list of allowed stocks.', p_symbol;
  end if;
  if opening and c.min_price is not null and p_price < c.min_price then
    raise exception 'This contest only allows stocks priced at $% or more.', to_char(c.min_price, 'FM999990.00');
  end if;
  if c.max_trades_per_day is not null then
    select count(*) into today_trades from public.mc_trades
     where portfolio_id = p_portfolio and created_at >= (public.mc_et_today()::timestamp at time zone 'America/New_York');
    if today_trades >= c.max_trades_per_day then
      raise exception 'You''ve used all % trades allowed today in this contest.', c.max_trades_per_day;
    end if;
  end if;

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

  if opening and c.max_position_pct is not null then
    cap := equity * c.max_position_pct / 100;
    if (abs(pos_qty) + p_qty) * p_price > cap + 0.005 then
      cap_shares := greatest(0, floor((cap - abs(pos_qty) * p_price) / p_price))::bigint;
      raise exception 'One stock can be at most % of your account here. You can add up to % more shares of %.',
        trim_scale(c.max_position_pct)::text || '%', cap_shares, p_symbol;
    end if;
  end if;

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

-- ---------- Limit and stop orders ----------
create table public.mc_orders (
  id bigint generated always as identity primary key,
  portfolio_id uuid not null references public.mc_portfolios(id) on delete cascade,
  symbol text not null check (symbol ~ '^[A-Z][A-Z0-9.]{0,9}$'),
  side text not null check (side in ('buy','sell','short','cover')),
  type text not null check (type in ('limit','stop')),
  qty bigint not null check (qty > 0 and qty <= 10000000),
  limit_price numeric(18,4) check (limit_price is null or limit_price > 0),
  stop_price numeric(18,4) check (stop_price is null or stop_price > 0),
  tif text not null default 'day' check (tif in ('day','gtc')),
  status text not null default 'open' check (status in ('open','filled','canceled','expired','rejected')),
  fill_price numeric(18,4),
  reason text not null default '',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((type = 'limit' and limit_price is not null) or (type = 'stop' and stop_price is not null))
);
create index mc_orders_open_idx on public.mc_orders(symbol) where status = 'open';
create index mc_orders_portfolio_idx on public.mc_orders(portfolio_id, created_at desc);
alter table public.mc_orders enable row level security;
create policy "own orders" on public.mc_orders for select to authenticated using (
  exists (select 1 from public.mc_portfolios p where p.id = portfolio_id and p.user_id = (select auth.uid()))
);

create or replace function public.mc_place_order(p_portfolio uuid, p_symbol text, p_side text, p_type text, p_qty bigint,
                                                 p_price numeric, p_tif text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  pf public.mc_portfolios%rowtype;
  c public.mc_contests%rowtype;
  sym text := upper(trim(p_symbol));
  oid bigint;
begin
  select * into pf from public.mc_portfolios where id = p_portfolio;
  if not found or pf.user_id is distinct from auth.uid() then raise exception 'Portfolio not found.'; end if;
  select * into c from public.mc_contests where id = pf.contest_id;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  if p_side not in ('buy','sell','short','cover') then raise exception 'Unknown order side.'; end if;
  if p_type not in ('limit','stop') then raise exception 'Unknown order type.'; end if;
  if p_tif not in ('day','gtc') then raise exception 'Choose Day or Good till canceled.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000000 then raise exception 'Enter a whole number of shares.'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a % price above $0.', p_type; end if;
  if p_side = 'short' and not c.allow_shorts then raise exception 'Short selling is turned off in this contest.'; end if;
  if not exists (select 1 from public.mc_symbols where symbol = sym and tradable) then
    raise exception '% isn''t a tradable US stock.', sym;
  end if;
  if (select count(*) from public.mc_orders where portfolio_id = p_portfolio and status = 'open') >= 50 then
    raise exception 'You can have up to 50 open orders. Cancel one first.';
  end if;
  insert into public.mc_orders (portfolio_id, symbol, side, type, qty, limit_price, stop_price, tif)
  values (p_portfolio, sym, p_side, p_type, p_qty,
          case when p_type = 'limit' then round(p_price, 4) end, case when p_type = 'stop' then round(p_price, 4) end, p_tif)
  returning id into oid;
  return oid;
end $$;

create or replace function public.mc_cancel_order(p_order bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mc_orders o set status = 'canceled', closed_at = now(), reason = 'Canceled by you.'
   where o.id = p_order and o.status = 'open'
     and exists (select 1 from public.mc_portfolios p where p.id = o.portfolio_id and p.user_id = auth.uid());
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That order is no longer open.'; end if;
  return true;
end $$;

-- Fill open orders whose conditions are met at the latest live prices. Called by the scheduled job while the
-- market is open, right after each price refresh.
create or replace function public.mc_fill_orders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  hit boolean;
  n int := 0;
  verb text;
begin
  for r in
    select o.*, pf.user_id, q.price as px, c.name as contest_name, c.id as contest_id
      from public.mc_orders o
      join public.mc_portfolios pf on pf.id = o.portfolio_id
      join public.mc_contests c on c.id = pf.contest_id
      join public.mc_quotes q on q.symbol = o.symbol
     where o.status = 'open'
       and q.updated_at > now() - interval '2 minutes'
       and c.starts_on <= public.mc_et_today()
     order by o.created_at
     for update of o skip locked
  loop
    hit := case
      when r.type = 'limit' and r.side in ('buy','cover') then r.px <= r.limit_price
      when r.type = 'limit' then r.px >= r.limit_price
      when r.side in ('buy','cover') then r.px >= r.stop_price
      else r.px <= r.stop_price end;
    continue when not hit;
    verb := case r.side when 'buy' then 'Bought' when 'sell' then 'Sold' when 'short' then 'Shorted' else 'Covered' end;
    begin
      perform public.mc_execute_trade(r.user_id, r.portfolio_id, r.symbol, r.side, r.qty, r.px);
      update public.mc_orders set status = 'filled', fill_price = r.px, closed_at = now() where id = r.id;
      perform public.mc_notify(r.user_id, 'fill', format('%s %s %s at $%s', verb, r.qty, r.symbol, to_char(r.px, 'FM999999990.0099')),
        format('Your %s %s order filled in %s.', r.type, r.side, r.contest_name), r.symbol, r.contest_id);
      n := n + 1;
    exception when others then
      update public.mc_orders set status = 'rejected', reason = left(sqlerrm, 300), closed_at = now() where id = r.id;
      perform public.mc_notify(r.user_id, 'rejected', format('%s order for %s couldn''t fill', initcap(r.type), r.symbol), sqlerrm, r.symbol, r.contest_id);
    end;
  end loop;
  return n;
end $$;

-- Day orders expire at the close; every open order expires when its contest ends.
create or replace function public.mc_expire_orders()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mc_orders o set status = 'expired', closed_at = now(),
         reason = case when o.tif = 'day' then 'Day order expired at the close.' else 'The contest ended.' end
    from public.mc_portfolios pf join public.mc_contests c on c.id = pf.contest_id
   where pf.id = o.portfolio_id and o.status = 'open'
     and ((o.tif = 'day' and o.created_at < now()) or c.ends_on <= public.mc_et_today());
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- Corporate actions ----------
create table public.mc_corporate_actions (
  id text primary key,
  kind text not null,
  symbol text not null,
  effective date not null,
  data jsonb not null default '{}',
  positions int not null default 0,
  applied_at timestamptz not null default now()
);
alter table public.mc_corporate_actions enable row level security;
create policy "corporate actions are public" on public.mc_corporate_actions for select using (true);

-- Shares a portfolio held when a day began (New York time): current shares minus that day's and later trades.
create or replace function public.mc_qty_at_start_of(p_portfolio uuid, p_symbol text, p_day date)
returns bigint language sql stable set search_path = '' as $$
  select coalesce((select qty from public.mc_positions where portfolio_id = p_portfolio and symbol = p_symbol), 0)
       - coalesce((select sum(case when side in ('buy','cover') then qty else -qty end) from public.mc_trades
                    where portfolio_id = p_portfolio and symbol = p_symbol
                      and created_at >= (p_day::timestamp at time zone 'America/New_York')), 0)
$$;

-- Apply one corporate action to every affected portfolio in contests still running on its date. Idempotent per id.
--   split         data {ratio, price}          ratio = new shares per old share; price = post-split price for cash in lieu
--   dividend      data {rate}                  cash per share; shorts pay it
--   rename        data {new_symbol}
--   cash_merger   data {rate}                  cash per share; position closed
--   stock_merger  data {new_symbol, ratio, price}  new shares per old share; price of the new stock for cash in lieu
--   worthless     data {}                      position removed at $0
create or replace function public.mc_apply_corporate_action(p_id text, p_kind text, p_symbol text, p_date date, p_data jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  q0 bigint; whole bigint; frac numeric; newq bigint; cashc numeric; newavg numeric;
  ratio numeric := nullif(p_data->>'ratio', '')::numeric;
  rate numeric := nullif(p_data->>'rate', '')::numeric;
  price numeric := coalesce(nullif(p_data->>'price', '')::numeric, 0);
  new_sym text := upper(coalesce(p_data->>'new_symbol', ''));
  ex record;
  note text;
begin
  insert into public.mc_corporate_actions (id, kind, symbol, effective, data) values (p_id, p_kind, p_symbol, p_date, p_data)
  on conflict (id) do nothing;
  if not found then return -1; end if;
  if p_kind in ('split', 'stock_merger') and (ratio is null or ratio <= 0) then raise exception 'Bad ratio for %', p_id; end if;
  if p_kind in ('dividend', 'cash_merger') and (rate is null or rate < 0) then raise exception 'Bad rate for %', p_id; end if;
  if p_kind in ('rename', 'stock_merger') and new_sym !~ '^[A-Z][A-Z0-9.]{0,9}$' then raise exception 'Bad symbol for %', p_id; end if;

  for r in
    select p.portfolio_id, p.qty, p.avg_price, pf.user_id, c.id as contest_id, c.name as contest_name
      from public.mc_positions p
      join public.mc_portfolios pf on pf.id = p.portfolio_id
      join public.mc_contests c on c.id = pf.contest_id
     where p.symbol = p_symbol and c.ends_on >= p_date
       for update of p, pf
  loop
    cashc := 0; note := '';
    if p_kind = 'split' then
      q0 := public.mc_qty_at_start_of(r.portfolio_id, p_symbol, p_date);
      continue when q0 = 0;
      whole := trunc(q0 * ratio); frac := q0 * ratio - whole; cashc := round(frac * price, 4);
      newq := r.qty - q0 + whole;
      newavg := round(r.avg_price / ratio, 4);
      note := format('%s %s-for-%s %ssplit: %s shares became %s', p_symbol,
                     coalesce(p_data->>'new_rate', trim(to_char(ratio, 'FM999999990.######'))), coalesce(p_data->>'old_rate', '1'),
                     case when ratio < 1 then 'reverse ' else '' end, abs(q0), abs(whole))
              || case when frac <> 0 then format(', plus $%s cash for the fractional share', to_char(abs(cashc), 'FM999999990.00')) else '' end || '.';
      if newq = 0 then delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      else update public.mc_positions set qty = newq, avg_price = newavg where portfolio_id = r.portfolio_id and symbol = p_symbol; end if;
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'split', r.qty, newq, cashc, note);
    elsif p_kind = 'dividend' then
      q0 := public.mc_qty_at_start_of(r.portfolio_id, p_symbol, p_date);
      continue when q0 = 0;
      cashc := round(q0 * rate, 4);
      note := case when q0 > 0 then format('%s dividend: $%s a share on %s shares.', p_symbol, to_char(rate, 'FM999999990.0099'), q0)
                   else format('%s dividend: you were short %s shares, so you paid $%s a share.', p_symbol, -q0, to_char(rate, 'FM999999990.0099')) end;
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'dividend', r.qty, r.qty, cashc, note);
    elsif p_kind = 'rename' then
      select * into ex from public.mc_positions where portfolio_id = r.portfolio_id and symbol = new_sym;
      if found then
        newq := ex.qty + r.qty;
        delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
        if newq = 0 then delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = new_sym;
        else update public.mc_positions set qty = newq,
               avg_price = round(case when sign(ex.qty) = sign(r.qty) then (ex.qty * ex.avg_price + r.qty * r.avg_price) / newq else ex.avg_price end, 4)
             where portfolio_id = r.portfolio_id and symbol = new_sym; end if;
      else
        update public.mc_positions set symbol = new_sym where portfolio_id = r.portfolio_id and symbol = p_symbol;
      end if;
      update public.mc_orders set symbol = new_sym where portfolio_id = r.portfolio_id and symbol = p_symbol and status = 'open';
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'rename', r.qty, r.qty, 0, format('%s now trades as %s.', p_symbol, new_sym));
      note := format('%s now trades as %s.', p_symbol, new_sym);
    elsif p_kind = 'cash_merger' then
      cashc := round(r.qty * rate, 4);
      delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      note := format('%s was acquired for $%s a share in cash. Your %s shares were closed.', p_symbol, to_char(rate, 'FM999999990.0099'), abs(r.qty));
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'cash_merger', r.qty, 0, cashc, note);
    elsif p_kind = 'stock_merger' then
      whole := trunc(r.qty * ratio); frac := r.qty * ratio - whole; cashc := round(frac * price, 4);
      delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      if whole <> 0 then
        newavg := round(r.qty * r.avg_price / whole, 4);
        select * into ex from public.mc_positions where portfolio_id = r.portfolio_id and symbol = new_sym;
        if found then
          newq := ex.qty + whole;
          if newq = 0 then delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = new_sym;
          else update public.mc_positions set qty = newq,
                 avg_price = round(case when sign(ex.qty) = sign(whole) then (ex.qty * ex.avg_price + whole * newavg) / newq else ex.avg_price end, 4)
               where portfolio_id = r.portfolio_id and symbol = new_sym; end if;
        else
          insert into public.mc_positions (portfolio_id, symbol, qty, avg_price) values (r.portfolio_id, new_sym, whole, newavg);
        end if;
      end if;
      note := format('%s merged into %s: %s shares became %s shares of %s', p_symbol, new_sym, abs(r.qty), abs(whole), new_sym)
              || case when frac <> 0 then format(', plus $%s cash for the fractional share', to_char(abs(cashc), 'FM999999990.00')) else '' end || '.';
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'stock_merger', r.qty, whole, cashc, note);
    elsif p_kind = 'worthless' then
      delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      note := case when r.qty > 0 then format('%s was removed as worthless. Your %s shares are now worth $0.', p_symbol, r.qty)
                   else format('%s was removed as worthless, so your short of %s shares closed at $0.', p_symbol, -r.qty) end;
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'worthless', r.qty, 0, 0, note);
    else
      raise exception 'Unknown corporate action %', p_kind;
    end if;
    if cashc <> 0 then update public.mc_portfolios set cash = cash + cashc where id = r.portfolio_id; end if;
    perform public.mc_notify(r.user_id, p_kind,
      case p_kind when 'split' then p_symbol || ' split' when 'dividend' then p_symbol || ' dividend'
                  when 'rename' then p_symbol || ' changed its symbol' when 'worthless' then p_symbol || ' removed'
                  else p_symbol || ' merger' end,
      note || ' (' || r.contest_name || ')', p_symbol, r.contest_id);
    n := n + 1;
  end loop;

  -- Open orders follow the stock.
  if p_kind = 'split' then
    update public.mc_orders set qty = trunc(qty * ratio)::bigint, limit_price = round(limit_price / ratio, 4), stop_price = round(stop_price / ratio, 4)
     where symbol = p_symbol and status = 'open' and trunc(qty * ratio) >= 1;
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'Canceled after a reverse split.'
     where symbol = p_symbol and status = 'open' and trunc(qty * ratio) < 1;
  elsif p_kind = 'rename' then
    update public.mc_orders set symbol = new_sym where symbol = p_symbol and status = 'open';
  elsif p_kind in ('cash_merger', 'stock_merger', 'worthless') then
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = p_symbol || ' stopped trading.'
     where symbol = p_symbol and status = 'open';
  end if;

  update public.mc_corporate_actions set positions = n where id = p_id;
  return n;
end $$;

-- Symbols the corporate-actions check needs: held or ordered in a contest that hasn't ended.
create or replace function public.mc_action_symbols()
returns setof text language sql stable set search_path = '' as $$
  select distinct p.symbol from public.mc_positions p
    join public.mc_portfolios pf on pf.id = p.portfolio_id
    join public.mc_contests c on c.id = pf.contest_id
   where c.ends_on >= public.mc_et_today() - 7
  union
  select distinct o.symbol from public.mc_orders o where o.status = 'open'
$$;

-- ---------- Final standings ----------
create table public.mc_final_standings (
  contest_id uuid not null references public.mc_contests(id) on delete cascade,
  rank int not null,
  portfolio_id uuid not null,
  user_id uuid not null,
  display_name text not null,
  equity numeric(18,2) not null,
  starting_cash numeric(14,2) not null,
  primary key (contest_id, rank)
);
alter table public.mc_final_standings enable row level security;
create policy "final standings follow the contest" on public.mc_final_standings for select using (
  exists (select 1 from public.mc_contests c where c.id = contest_id)
);

-- Freeze the standings of contests whose last day has closed and tell the players.
create or replace function public.mc_finalize_contests()
returns int language plpgsql security definer set search_path = '' as $$
declare
  c record;
  r record;
  n int := 0;
  total int;
  et_now timestamp := now() at time zone 'America/New_York';
begin
  for c in select * from public.mc_contests
            where finalized_at is null
              and (ends_on < et_now::date or (ends_on = et_now::date and et_now::time >= time '16:15'))
            for update loop
    insert into public.mc_final_standings (contest_id, rank, portfolio_id, user_id, display_name, equity, starting_cash)
    select c.id, row_number() over (order by l.equity desc, pf.joined_at), l.portfolio_id, l.user_id, l.display_name, l.equity, l.starting_cash
      from public.mc_leaderboard(c.id) l join public.mc_portfolios pf on pf.id = l.portfolio_id;
    get diagnostics total = row_count;
    update public.mc_contests set finalized_at = now() where id = c.id;
    for r in select * from public.mc_final_standings where contest_id = c.id loop
      perform public.mc_notify(r.user_id, 'final', format('%s is over', c.name),
        format('You finished #%s of %s with %s (%s%s%%).', r.rank, total, to_char(r.equity, 'FM$999,999,999,990.00'),
               case when r.equity >= r.starting_cash then '+' else '' end, to_char((r.equity / r.starting_cash - 1) * 100, 'FM9999990.00')),
        null, c.id);
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- Watchlists ----------
create table public.mc_watchlist (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (symbol ~ '^[A-Z][A-Z0-9.]{0,9}$'),
  added_at timestamptz not null default now(),
  primary key (user_id, symbol)
);
alter table public.mc_watchlist enable row level security;
create policy "own watchlist" on public.mc_watchlist for select to authenticated using (user_id = (select auth.uid()));
create policy "add to own watchlist" on public.mc_watchlist for insert to authenticated with check (user_id = (select auth.uid()));
create policy "remove from own watchlist" on public.mc_watchlist for delete to authenticated using (user_id = (select auth.uid()));

-- ---------- Price alerts ----------
create table public.mc_alerts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (symbol ~ '^[A-Z][A-Z0-9.]{0,9}$'),
  direction text not null check (direction in ('above', 'below')),
  price numeric(18,4) not null check (price > 0),
  created_at timestamptz not null default now(),
  triggered_at timestamptz
);
create index mc_alerts_open_idx on public.mc_alerts(symbol) where triggered_at is null;
alter table public.mc_alerts enable row level security;
create policy "own alerts" on public.mc_alerts for select to authenticated using (user_id = (select auth.uid()));
create policy "create own alerts" on public.mc_alerts for insert to authenticated with check (user_id = (select auth.uid()) and triggered_at is null);

-- Per-user limits: 100 watchlist symbols, 50 active alerts.
create or replace function public.mc_limit_rows()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'mc_watchlist' and (select count(*) from public.mc_watchlist where user_id = new.user_id) >= 100 then
    raise exception 'Your watchlist can hold up to 100 stocks.';
  end if;
  if tg_table_name = 'mc_alerts' and (select count(*) from public.mc_alerts where user_id = new.user_id and triggered_at is null) >= 50 then
    raise exception 'You can have up to 50 active alerts.';
  end if;
  return new;
end $$;
create trigger mc_watchlist_limit before insert on public.mc_watchlist for each row execute function public.mc_limit_rows();
create trigger mc_alerts_limit before insert on public.mc_alerts for each row execute function public.mc_limit_rows();
create policy "delete own alerts" on public.mc_alerts for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.mc_check_alerts()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select a.*, q.price as px from public.mc_alerts a join public.mc_quotes q on q.symbol = a.symbol
            where a.triggered_at is null and q.updated_at > now() - interval '5 minutes'
              and ((a.direction = 'above' and q.price >= a.price) or (a.direction = 'below' and q.price <= a.price))
            for update of a skip locked loop
    update public.mc_alerts set triggered_at = now() where id = r.id;
    perform public.mc_notify(r.user_id, 'alert', format('%s is %s $%s', r.symbol, r.direction, to_char(r.price, 'FM999999990.0099')),
      format('%s traded at $%s.', r.symbol, to_char(r.px, 'FM999999990.0099')), r.symbol, null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- Price refresh list: also open orders and active alerts ----------
create or replace function public.mc_held_symbols()
returns setof text language sql stable set search_path = '' as $$
  select distinct p.symbol
    from public.mc_positions p
    join public.mc_portfolios pf on pf.id = p.portfolio_id
    join public.mc_contests c on c.id = pf.contest_id
   where public.mc_et_today() between c.starts_on and c.ends_on + 1
  union select q.symbol from public.mc_quotes q where q.watch_until > now()
  union select o.symbol from public.mc_orders o where o.status = 'open'
  union select a.symbol from public.mc_alerts a where a.triggered_at is null
$$;

-- ---------- Privileges ----------
revoke insert, update, delete on public.mc_adjustments, public.mc_notifications, public.mc_orders, public.mc_corporate_actions,
  public.mc_final_standings from anon, authenticated;
revoke update on public.mc_watchlist, public.mc_alerts from anon, authenticated;
revoke all on public.mc_watchlist, public.mc_alerts, public.mc_orders, public.mc_notifications, public.mc_adjustments from anon;
grant select on public.mc_adjustments, public.mc_notifications, public.mc_orders, public.mc_corporate_actions,
  public.mc_final_standings, public.mc_watchlist, public.mc_alerts to authenticated;
grant select on public.mc_corporate_actions, public.mc_final_standings to anon;
grant insert, delete on public.mc_watchlist, public.mc_alerts to authenticated;
grant all on public.mc_adjustments, public.mc_notifications, public.mc_orders, public.mc_corporate_actions,
  public.mc_final_standings, public.mc_watchlist, public.mc_alerts to service_role;
revoke update (finalized_at, join_code) on public.mc_contests from anon, authenticated;

revoke execute on function public.mc_contest_defaults(), public.mc_limit_rows(), public.mc_notify(uuid, text, text, text, text, uuid),
  public.mc_fill_orders(), public.mc_expire_orders(), public.mc_apply_corporate_action(text, text, text, date, jsonb),
  public.mc_action_symbols(), public.mc_finalize_contests(), public.mc_check_alerts(),
  public.mc_qty_at_start_of(uuid, text, date) from public, anon, authenticated;
grant execute on function public.mc_fill_orders(), public.mc_expire_orders(), public.mc_apply_corporate_action(text, text, text, date, jsonb),
  public.mc_action_symbols(), public.mc_finalize_contests(), public.mc_check_alerts(), public.mc_held_symbols() to service_role;
revoke execute on function public.mc_contest_by_code(text), public.mc_join_by_code(text), public.mc_remove_player(uuid, uuid),
  public.mc_settle_position(uuid, text, numeric), public.mc_mark_notifications_read(), public.mc_place_order(uuid, text, text, text, bigint, numeric, text),
  public.mc_cancel_order(bigint) from public, anon;
grant execute on function public.mc_contest_by_code(text), public.mc_join_by_code(text), public.mc_remove_player(uuid, uuid),
  public.mc_settle_position(uuid, text, numeric), public.mc_mark_notifications_read(), public.mc_place_order(uuid, text, text, text, bigint, numeric, text),
  public.mc_cancel_order(bigint) to authenticated;
grant execute on function public.mc_settle_position(uuid, text, numeric) to service_role;

update public.mc_contests set description = replace(description, 'Market Cup', 'Tradepit') where is_official;
