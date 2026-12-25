-- Tradepit platform features:
--   options (OCC symbols, traded as 100-share contracts) and crypto (BTC/USD, fractional), stop-limit / trailing /
--   bracket and OCO orders, trade journal notes, chart preferences and drawings, research universe, teams, contest
--   chat, assignments, badges and weekly challenges, lesson progress, push subscriptions, option expiry settlement.

-- ---------- Symbols: stocks, crypto (XXX/USD) and options (OCC: AAPL261218C00250000) ----------
create or replace function public.mc_asset_kind(p_symbol text) returns text
language sql immutable set search_path = '' as $$
  select case when p_symbol ~ '^[A-Z]{1,6}[0-9]{6}[CP][0-9]{8}$' then 'option'
              when p_symbol ~ '^[A-Z]{2,6}/USD$' then 'crypto' else 'stock' end
$$;
create or replace function public.mc_valid_symbol(p_symbol text) returns boolean
language sql immutable set search_path = '' as $$
  select p_symbol ~ '^([A-Z][A-Z0-9.]{0,9}|[A-Z]{2,6}/USD|[A-Z]{1,6}[0-9]{6}[CP][0-9]{8})$'
$$;
create or replace function public.mc_option_parts(p_symbol text)
returns table (underlying text, expiry date, opt_type text, strike numeric)
language sql immutable set search_path = '' as $$
  select m[1], make_date(2000 + m[2]::int, m[3]::int, m[4]::int), case m[5] when 'C' then 'call' else 'put' end, m[6]::numeric / 1000
    from regexp_match(p_symbol, '^([A-Z]{1,6})([0-9]{2})([0-9]{2})([0-9]{2})([CP])([0-9]{8})$') m
   where m is not null
$$;

alter table public.mc_orders drop constraint mc_orders_symbol_check;
alter table public.mc_orders add constraint mc_orders_symbol_check check (public.mc_valid_symbol(symbol));
alter table public.mc_watchlist drop constraint mc_watchlist_symbol_check;
alter table public.mc_watchlist add constraint mc_watchlist_symbol_check check (public.mc_valid_symbol(symbol));
alter table public.mc_alerts drop constraint mc_alerts_symbol_check;
alter table public.mc_alerts add constraint mc_alerts_symbol_check check (public.mc_valid_symbol(symbol));

-- ---------- Fractional quantities (crypto) ----------
alter table public.mc_positions alter column qty type numeric(24,8);
alter table public.mc_trades alter column qty type numeric(24,8);
alter table public.mc_orders alter column qty type numeric(24,8);
alter table public.mc_adjustments alter column qty_before type numeric(24,8), alter column qty_after type numeric(24,8);

drop function if exists public.mc_qty_at_start_of(uuid, text, date);
create function public.mc_qty_at_start_of(p_portfolio uuid, p_symbol text, p_day date)
returns numeric language sql stable set search_path = '' as $$
  select coalesce((select qty from public.mc_positions where portfolio_id = p_portfolio and symbol = p_symbol), 0)
       - coalesce((select sum(case when side in ('buy','cover') then qty else -qty end) from public.mc_trades
                    where portfolio_id = p_portfolio and symbol = p_symbol
                      and created_at >= (p_day::timestamp at time zone 'America/New_York')), 0)
$$;
revoke execute on function public.mc_qty_at_start_of(uuid, text, date) from public, anon, authenticated;

-- ---------- Contests: which asset classes, teams, chat ----------
alter table public.mc_contests
  add column allow_options boolean not null default true,
  add column allow_crypto boolean not null default true,
  add column teams_enabled boolean not null default false,
  add column chat_enabled boolean not null default true;

-- ---------- Trade journal ----------
alter table public.mc_trades add column note text check (note is null or char_length(note) <= 500);

-- ---------- Trades: options, crypto, notes ----------
drop function if exists public.mc_execute_trade(uuid, uuid, text, text, bigint, numeric);
create function public.mc_execute_trade(
  p_user uuid, p_portfolio uuid, p_symbol text, p_side text, p_qty numeric, p_price numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pf public.mc_portfolios%rowtype;
  c public.mc_contests%rowtype;
  kind text := public.mc_asset_kind(p_symbol);
  opt record;
  base_sym text := p_symbol;
  pos_qty numeric; pos_avg numeric; mv numeric; short_liab numeric; equity numeric;
  gross numeric; fee numeric; new_qty numeric; new_avg numeric; new_cash numeric;
  today_trades int; cap numeric; cap_shares numeric;
  opening boolean := p_side in ('buy', 'short');
  unit text := case when public.mc_asset_kind(p_symbol) = 'crypto' then 'units' else 'shares' end;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Enter a quantity above 0.'; end if;
  if p_qty > 10000000 then raise exception 'That order is too large.'; end if;
  if p_side not in ('buy','sell','short','cover') then raise exception 'Unknown order type.'; end if;
  if p_price is null or p_price <= 0 then raise exception 'No live price is available for % right now.', p_symbol; end if;
  if kind <> 'crypto' and p_qty <> trunc(p_qty) then raise exception 'Enter a whole number of shares.'; end if;
  if kind = 'crypto' and p_qty * 100000000 <> trunc(p_qty * 100000000) then raise exception 'Use at most 8 decimal places.'; end if;
  if kind = 'option' then
    select * into opt from public.mc_option_parts(p_symbol);
    if opt is null then raise exception 'Unknown option symbol.'; end if;
    if p_qty % 100 <> 0 then raise exception 'Options trade in whole contracts (100 shares each).'; end if;
    if opt.expiry < public.mc_et_today() then raise exception 'This option has expired.'; end if;
    base_sym := opt.underlying;
  end if;
  if kind = 'crypto' and p_side in ('short', 'cover') then raise exception 'Crypto can''t be sold short in Tradepit.'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'Keep journal notes under 500 characters.'; end if;

  select * into pf from public.mc_portfolios where id = p_portfolio for update;
  if not found or pf.user_id <> p_user then raise exception 'Portfolio not found.'; end if;
  select * into c from public.mc_contests where id = pf.contest_id;
  if public.mc_et_today() < c.starts_on then raise exception 'Trading in this contest opens %.', to_char(c.starts_on, 'FMMonth FMDD, YYYY'); end if;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  if kind = 'option' and not c.allow_options and opening then raise exception 'Options trading is turned off in this contest.'; end if;
  if kind = 'crypto' and not c.allow_crypto and opening then raise exception 'Crypto trading is turned off in this contest.'; end if;

  -- Contest rules (selling and covering are always allowed, except for the daily trade limit).
  if opening and c.allowed_symbols is not null and not (base_sym = any (c.allowed_symbols)) then
    raise exception '% isn''t on this contest''s list of allowed stocks.', base_sym;
  end if;
  if opening and kind = 'stock' and c.min_price is not null and p_price < c.min_price then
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
      cap_shares := greatest(0, floor((cap - abs(pos_qty) * p_price) / p_price));
      raise exception 'One position can be at most % of your account here. You can add up to % more % of %.',
        trim_scale(c.max_position_pct)::text || '%', cap_shares, unit, p_symbol;
    end if;
  end if;

  if p_side = 'buy' then
    if pos_qty < 0 then raise exception 'You are short %. Use Cover to buy it back.', p_symbol; end if;
    if gross + fee > pf.cash - short_liab + 0.005 then
      raise exception 'Not enough buying power. You can afford % %.',
        case when kind = 'crypto' then trim_scale(round(greatest(0, (pf.cash - short_liab - fee) / p_price), 6))
             when kind = 'option' then floor(greatest(0, (pf.cash - short_liab - fee) / p_price) / 100) * 100
             else floor(greatest(0, (pf.cash - short_liab - fee) / p_price)) end, unit;
    end if;
    new_qty := pos_qty + p_qty;
    new_avg := (pos_qty * pos_avg + gross) / new_qty;
    new_cash := pf.cash - gross - fee;
  elsif p_side = 'sell' then
    if pos_qty <= 0 then raise exception 'You don''t own any %.', p_symbol; end if;
    if p_qty > pos_qty then raise exception 'You own % % of %.', trim_scale(pos_qty), unit, p_symbol; end if;
    new_qty := pos_qty - p_qty;
    new_avg := pos_avg;
    new_cash := pf.cash + gross - fee;
  elsif p_side = 'short' then
    if not c.allow_shorts then raise exception 'Short selling is turned off in this contest.'; end if;
    if pos_qty > 0 then raise exception 'Sell your % % before shorting it.', p_symbol, unit; end if;
    if short_liab + gross > equity + 0.005 then
      raise exception 'Shorts can''t exceed your account value. Your limit is % shares.', greatest(0, floor((equity - short_liab) / p_price));
    end if;
    if fee > pf.cash then raise exception 'Not enough cash for the trade fee.'; end if;
    new_qty := pos_qty - p_qty;
    new_avg := ((-pos_qty) * pos_avg + gross) / (-new_qty);
    new_cash := pf.cash + gross - fee;
  else
    if pos_qty >= 0 then raise exception 'You have no short position in %.', p_symbol; end if;
    if p_qty > -pos_qty then raise exception 'You are short % shares of %.', trim_scale(-pos_qty), p_symbol; end if;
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
  insert into public.mc_trades (portfolio_id, symbol, side, qty, price, fee, note)
  values (p_portfolio, p_symbol, p_side, p_qty, p_price, fee, nullif(trim(coalesce(p_note, '')), ''));

  return jsonb_build_object('symbol', p_symbol, 'side', p_side, 'qty', p_qty, 'price', p_price,
                            'fee', fee, 'cash', round(new_cash, 2), 'position', new_qty);
end $$;
revoke execute on function public.mc_execute_trade(uuid, uuid, text, text, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.mc_execute_trade(uuid, uuid, text, text, numeric, numeric, text) to service_role;

create or replace function public.mc_set_trade_note(p_trade bigint, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_note is not null and char_length(p_note) > 500 then raise exception 'Keep journal notes under 500 characters.'; end if;
  update public.mc_trades t set note = nullif(trim(coalesce(p_note, '')), '')
   where t.id = p_trade and exists (select 1 from public.mc_portfolios p where p.id = t.portfolio_id and p.user_id = auth.uid());
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Trade not found.'; end if;
  return true;
end $$;

-- ---------- Orders: stop-limit, trailing stop, bracket (OCO exits) ----------
alter table public.mc_orders drop constraint mc_orders_type_check;
alter table public.mc_orders add constraint mc_orders_type_check check (type in ('limit','stop','stop_limit','trailing'));
alter table public.mc_orders drop constraint mc_orders_status_check;
alter table public.mc_orders add constraint mc_orders_status_check check (status in ('open','held','filled','canceled','expired','rejected'));
alter table public.mc_orders drop constraint mc_orders_check;
alter table public.mc_orders
  add column trail_pct numeric(6,3) check (trail_pct is null or (trail_pct >= 0.1 and trail_pct <= 50)),
  add column high_water numeric(18,4),
  add column triggered boolean not null default false,
  add column parent_id bigint references public.mc_orders(id) on delete cascade,
  add column oco_group bigint,
  add column note text check (note is null or char_length(note) <= 500);
alter table public.mc_orders add constraint mc_orders_price_check check (
  (type = 'limit' and limit_price is not null) or (type = 'stop' and stop_price is not null)
  or (type = 'stop_limit' and stop_price is not null and limit_price is not null) or (type = 'trailing' and trail_pct is not null));
create index if not exists mc_orders_parent_idx on public.mc_orders(parent_id) where parent_id is not null;
create index if not exists mc_orders_oco_idx on public.mc_orders(oco_group) where oco_group is not null;

-- What can be ordered: listed stocks and crypto (mc_symbols), and options on listed stocks that haven't expired.
create or replace function public.mc_orderable(p_symbol text) returns boolean
language plpgsql stable set search_path = '' as $$
declare o record;
begin
  if public.mc_asset_kind(p_symbol) = 'option' then
    select * into o from public.mc_option_parts(p_symbol);
    return o is not null and o.expiry >= public.mc_et_today()
       and exists (select 1 from public.mc_symbols where symbol = o.underlying and tradable);
  end if;
  return exists (select 1 from public.mc_symbols where symbol = p_symbol and tradable);
end $$;

drop function if exists public.mc_place_order(uuid, text, text, text, bigint, numeric, text);
create function public.mc_place_order(p_portfolio uuid, p_symbol text, p_side text, p_type text, p_qty numeric,
  p_price numeric, p_tif text, p_limit numeric default null, p_trail_pct numeric default null,
  p_take_profit numeric default null, p_stop_loss numeric default null, p_note text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  pf public.mc_portfolios%rowtype;
  c public.mc_contests%rowtype;
  sym text := upper(trim(p_symbol));
  kind text := public.mc_asset_kind(upper(trim(p_symbol)));
  oid bigint;
  px numeric;
  exit_side text := case when p_side = 'buy' then 'sell' else 'cover' end;
begin
  select * into pf from public.mc_portfolios where id = p_portfolio;
  if not found or pf.user_id is distinct from auth.uid() then raise exception 'Portfolio not found.'; end if;
  select * into c from public.mc_contests where id = pf.contest_id;
  if public.mc_et_today() > c.ends_on then raise exception 'This contest has ended.'; end if;
  if p_side not in ('buy','sell','short','cover') then raise exception 'Unknown order side.'; end if;
  if p_type not in ('limit','stop','stop_limit','trailing') then raise exception 'Unknown order type.'; end if;
  if p_tif not in ('day','gtc') then raise exception 'Choose Today only or Until canceled.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000000 then raise exception 'Enter a quantity above 0.'; end if;
  if kind <> 'crypto' and p_qty <> trunc(p_qty) then raise exception 'Enter a whole number of shares.'; end if;
  if kind = 'option' and p_qty % 100 <> 0 then raise exception 'Options trade in whole contracts (100 shares each).'; end if;
  if kind = 'crypto' and p_side in ('short','cover') then raise exception 'Crypto can''t be sold short in Tradepit.'; end if;
  if p_type = 'trailing' then
    if p_trail_pct is null or p_trail_pct < 0.1 or p_trail_pct > 50 then raise exception 'Choose a trail between 0.1%% and 50%%.'; end if;
  elsif p_price is null or p_price <= 0 then raise exception 'Enter a price above $0.';
  end if;
  if p_type = 'stop_limit' and (p_limit is null or p_limit <= 0) then raise exception 'Enter a limit price for the stop-limit order.'; end if;
  if p_side = 'short' and not c.allow_shorts then raise exception 'Short selling is turned off in this contest.'; end if;
  if kind = 'option' and not c.allow_options and p_side in ('buy','short') then raise exception 'Options trading is turned off in this contest.'; end if;
  if kind = 'crypto' and not c.allow_crypto and p_side = 'buy' then raise exception 'Crypto trading is turned off in this contest.'; end if;
  if not public.mc_orderable(sym) then raise exception '% isn''t tradable in Tradepit.', sym; end if;
  if (select count(*) from public.mc_orders where portfolio_id = p_portfolio and status in ('open','held')) >= 50 then
    raise exception 'You can have up to 50 open orders. Cancel one first.';
  end if;
  if (p_take_profit is not null or p_stop_loss is not null) then
    if p_side not in ('buy','short') then raise exception 'Exit orders attach to buy or short orders.'; end if;
    if p_type <> 'limit' then raise exception 'Attach exits to a market or limit order.'; end if;
    if p_side = 'buy' and ((p_take_profit is not null and p_take_profit <= p_price) or (p_stop_loss is not null and p_stop_loss >= p_price)) then
      raise exception 'For a buy, the take-profit must be above your limit price and the stop-loss below it.';
    end if;
    if p_side = 'short' and ((p_take_profit is not null and p_take_profit >= p_price) or (p_stop_loss is not null and p_stop_loss <= p_price)) then
      raise exception 'For a short, the take-profit must be below your limit price and the stop-loss above it.';
    end if;
  end if;
  select price into px from public.mc_quotes where symbol = sym;
  insert into public.mc_orders (portfolio_id, symbol, side, type, qty, limit_price, stop_price, trail_pct, high_water, tif, note)
  values (p_portfolio, sym, p_side, p_type, p_qty,
          case when p_type = 'limit' then round(p_price, 4) when p_type = 'stop_limit' then round(p_limit, 4) end,
          case when p_type in ('stop','stop_limit') then round(p_price, 4) end,
          case when p_type = 'trailing' then p_trail_pct end,
          case when p_type = 'trailing' then px end,
          p_tif, nullif(trim(coalesce(p_note, '')), ''))
  returning id into oid;
  -- Bracket: exits wait ("held") until the entry fills, then cancel each other.
  if p_take_profit is not null then
    insert into public.mc_orders (portfolio_id, symbol, side, type, qty, limit_price, tif, status, parent_id, oco_group)
    values (p_portfolio, sym, exit_side, 'limit', p_qty, round(p_take_profit, 4), 'gtc', 'held', oid, oid);
  end if;
  if p_stop_loss is not null then
    insert into public.mc_orders (portfolio_id, symbol, side, type, qty, stop_price, tif, status, parent_id, oco_group)
    values (p_portfolio, sym, exit_side, 'stop', p_qty, round(p_stop_loss, 4), 'gtc', 'held', oid, oid);
  end if;
  return oid;
end $$;

-- Take-profit and stop-loss for a position you already hold (one cancels the other).
create or replace function public.mc_place_exits(p_portfolio uuid, p_symbol text, p_take_profit numeric, p_stop_loss numeric)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  pf public.mc_portfolios%rowtype;
  q numeric; px numeric; grp bigint; side text;
begin
  select * into pf from public.mc_portfolios where id = p_portfolio;
  if not found or pf.user_id is distinct from auth.uid() then raise exception 'Portfolio not found.'; end if;
  select qty into q from public.mc_positions where portfolio_id = p_portfolio and symbol = p_symbol;
  if q is null then raise exception 'You don''t hold %.', p_symbol; end if;
  if p_take_profit is null and p_stop_loss is null then raise exception 'Enter a take-profit or a stop-loss price.'; end if;
  select price into px from public.mc_quotes where symbol = p_symbol;
  side := case when q > 0 then 'sell' else 'cover' end;
  if px is not null then
    if q > 0 and ((p_take_profit is not null and p_take_profit <= px) or (p_stop_loss is not null and p_stop_loss >= px)) then
      raise exception 'Take-profit must be above the current price ($%) and stop-loss below it.', to_char(px, 'FM999999990.00');
    end if;
    if q < 0 and ((p_take_profit is not null and p_take_profit >= px) or (p_stop_loss is not null and p_stop_loss <= px)) then
      raise exception 'For a short, take-profit must be below the current price ($%) and stop-loss above it.', to_char(px, 'FM999999990.00');
    end if;
  end if;
  grp := nextval(pg_get_serial_sequence('public.mc_orders', 'id'));
  if p_take_profit is not null then
    insert into public.mc_orders (portfolio_id, symbol, side, type, qty, limit_price, tif, oco_group)
    values (p_portfolio, p_symbol, side, 'limit', abs(q), round(p_take_profit, 4), 'gtc', grp);
  end if;
  if p_stop_loss is not null then
    insert into public.mc_orders (portfolio_id, symbol, side, type, qty, stop_price, tif, oco_group)
    values (p_portfolio, p_symbol, side, 'stop', abs(q), round(p_stop_loss, 4), 'gtc', grp);
  end if;
  return grp;
end $$;

create or replace function public.mc_cancel_order(p_order bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mc_orders o set status = 'canceled', closed_at = now(), reason = 'Canceled by you.'
   where o.id = p_order and o.status in ('open','held')
     and exists (select 1 from public.mc_portfolios p where p.id = o.portfolio_id and p.user_id = auth.uid());
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That order is no longer open.'; end if;
  update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'The entry order was canceled.'
   where parent_id = p_order and status = 'held';
  return true;
end $$;

create or replace function public.mc_fill_orders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record; hit boolean; trig boolean; hw numeric; lvl numeric; n int := 0; verb text; label text;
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
    if r.type = 'trailing' then
      if r.side in ('sell','short') then hw := greatest(coalesce(r.high_water, r.px), r.px); lvl := hw * (1 - r.trail_pct / 100); hit := r.px <= lvl;
      else hw := least(coalesce(r.high_water, r.px), r.px); lvl := hw * (1 + r.trail_pct / 100); hit := r.px >= lvl; end if;
      if hw is distinct from r.high_water then update public.mc_orders set high_water = hw where id = r.id; end if;
    elsif r.type = 'stop_limit' then
      trig := r.triggered or (case when r.side in ('buy','cover') then r.px >= r.stop_price else r.px <= r.stop_price end);
      if trig and not r.triggered then update public.mc_orders set triggered = true where id = r.id; end if;
      hit := trig and (case when r.side in ('buy','cover') then r.px <= r.limit_price else r.px >= r.limit_price end);
    else
      hit := case
        when r.type = 'limit' and r.side in ('buy','cover') then r.px <= r.limit_price
        when r.type = 'limit' then r.px >= r.limit_price
        when r.side in ('buy','cover') then r.px >= r.stop_price
        else r.px <= r.stop_price end;
    end if;
    continue when not hit;
    verb := case r.side when 'buy' then 'Bought' when 'sell' then 'Sold' when 'short' then 'Shorted' else 'Covered' end;
    label := case r.type when 'stop_limit' then 'stop-limit' when 'trailing' then 'trailing stop' else r.type end;
    begin
      perform public.mc_execute_trade(r.user_id, r.portfolio_id, r.symbol, r.side, r.qty, r.px, r.note);
      update public.mc_orders set status = 'filled', fill_price = r.px, closed_at = now() where id = r.id;
      update public.mc_orders set status = 'open' where parent_id = r.id and status = 'held';
      if r.oco_group is not null then
        update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'The other exit order filled.'
         where oco_group = r.oco_group and id <> r.id and status in ('open','held');
      end if;
      perform public.mc_notify(r.user_id, 'fill', format('%s %s %s at $%s', verb, trim_scale(r.qty), r.symbol, to_char(r.px, 'FM999999990.0099')),
        format('Your %s %s order filled in %s.', label, r.side, r.contest_name), r.symbol, r.contest_id);
      n := n + 1;
    exception when others then
      update public.mc_orders set status = 'rejected', reason = left(sqlerrm, 300), closed_at = now() where id = r.id;
      update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'The entry order didn''t fill.' where parent_id = r.id and status = 'held';
      perform public.mc_notify(r.user_id, 'rejected', format('%s order for %s couldn''t fill', initcap(label), r.symbol), sqlerrm, r.symbol, r.contest_id);
    end;
  end loop;
  return n;
end $$;

create or replace function public.mc_expire_orders()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mc_orders o set status = 'expired', closed_at = now(),
         reason = case when o.tif = 'day' then 'Day order expired at the close.' else 'The contest ended.' end
    from public.mc_portfolios pf join public.mc_contests c on c.id = pf.contest_id
   where pf.id = o.portfolio_id and o.status in ('open','held')
     and ((o.tif = 'day' and o.status = 'open' and o.created_at < now()) or c.ends_on <= public.mc_et_today());
  get diagnostics n = row_count;
  update public.mc_orders ch set status = 'canceled', closed_at = now(), reason = 'The entry order expired.'
    from public.mc_orders p where ch.parent_id = p.id and ch.status = 'held' and p.status in ('expired','canceled','rejected');
  return n;
end $$;

-- ---------- Options expiry: cash-settled at intrinsic value after the close ----------
alter table public.mc_adjustments drop constraint mc_adjustments_kind_check;
alter table public.mc_adjustments add constraint mc_adjustments_kind_check
  check (kind in ('split', 'dividend', 'rename', 'cash_merger', 'stock_merger', 'worthless', 'settled', 'stock_dividend', 'spin_off', 'option_expired'));

create or replace function public.mc_settle_options(p_prices jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r record; s numeric; intrinsic numeric; cashc numeric; n int := 0; note text;
begin
  for r in
    select p.portfolio_id, p.symbol, p.qty, pf.user_id, c.id as contest_id, c.name as contest_name, o.*
      from public.mc_positions p
      join public.mc_portfolios pf on pf.id = p.portfolio_id
      join public.mc_contests c on c.id = pf.contest_id
      cross join lateral public.mc_option_parts(p.symbol) o
     where o.expiry <= public.mc_et_today()
     for update of p, pf
  loop
    s := nullif(p_prices->>r.underlying, '')::numeric;
    continue when s is null or s <= 0;
    intrinsic := greatest(0, case when r.opt_type = 'call' then s - r.strike else r.strike - s end);
    cashc := round(r.qty * intrinsic, 4);
    if cashc <> 0 then update public.mc_portfolios set cash = cash + cashc where id = r.portfolio_id; end if;
    delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = r.symbol;
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'The option expired.'
     where portfolio_id = r.portfolio_id and symbol = r.symbol and status in ('open','held');
    note := format('%s %s $%s %s expired with %s at $%s: ', r.underlying, to_char(r.expiry, 'FMMon FMDD'), trim_scale(r.strike), r.opt_type,
                   r.underlying, to_char(s, 'FM999999990.00'))
            || case when intrinsic = 0 then 'out of the money, so it expired worthless.'
                    else format('in the money by $%s a share, settled for %s$%s.', to_char(intrinsic, 'FM999999990.00'),
                                case when cashc < 0 then '−' else '' end, to_char(abs(cashc), 'FM999999990.00')) end;
    insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
    values (r.portfolio_id, r.symbol, 'option_expired', r.qty, 0, cashc, note);
    perform public.mc_notify(r.user_id, 'option_expired', r.underlying || ' option expired', note || ' (' || r.contest_name || ')', r.underlying, r.contest_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Option positions whose expiry has come, for the settlement job.
create or replace function public.mc_expiring_underlyings()
returns setof text language sql stable set search_path = '' as $$
  select distinct o.underlying from public.mc_positions p cross join lateral public.mc_option_parts(p.symbol) o
   where o.expiry <= public.mc_et_today()
$$;

-- ---------- Preferences (theme, chart setup, layouts, walkthrough) and chart drawings ----------
alter table public.mc_profiles add column prefs jsonb not null default '{}' check (pg_column_size(prefs) < 65536);
grant update (prefs) on public.mc_profiles to authenticated;

create table public.mc_drawings (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (public.mc_valid_symbol(symbol)),
  data jsonb not null default '[]' check (pg_column_size(data) < 100000),
  updated_at timestamptz not null default now(),
  primary key (user_id, symbol)
);
alter table public.mc_drawings enable row level security;
create policy "own drawings" on public.mc_drawings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------- Research universe: every listed stock with sector, size and valuation ----------
create table public.mc_universe (
  symbol text primary key,
  name text not null default '',
  kind text not null default 'stock',
  exchange text not null default '',
  cik int,
  sic int,
  sector text,
  industry text,
  city text,
  state text,
  website text,
  shares_out numeric,
  eps_ttm numeric,
  revenue_ttm numeric,
  net_income_ttm numeric,
  market_cap numeric,
  pe numeric,
  dividend_yield numeric,
  price numeric,
  prev_close numeric,
  change_pct numeric,
  volume numeric,
  profile_at timestamptz,
  price_at timestamptz,
  fundamentals_at timestamptz
);
create index mc_universe_sector_idx on public.mc_universe(sector);
create index mc_universe_cap_idx on public.mc_universe(market_cap desc nulls last);
alter table public.mc_universe enable row level security;
create policy "universe is public" on public.mc_universe for select using (true);

-- ---------- Teams ----------
create table public.mc_teams (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.mc_contests(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index mc_teams_name_idx on public.mc_teams(contest_id, lower(name));
alter table public.mc_teams enable row level security;
create policy "teams are public" on public.mc_teams for select using (true);
alter table public.mc_portfolios add column team_id uuid references public.mc_teams(id) on delete set null;

create or replace function public.mc_is_member(p_contest uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mc_portfolios where contest_id = p_contest and user_id = auth.uid())
      or exists (select 1 from public.mc_contests where id = p_contest and host_id = auth.uid())
$$;

create or replace function public.mc_create_team(p_contest uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.mc_contests%rowtype; tid uuid;
begin
  select * into c from public.mc_contests where id = p_contest;
  if not found then raise exception 'That contest no longer exists.'; end if;
  if not c.teams_enabled then raise exception 'Teams are turned off in this contest.'; end if;
  if not public.mc_is_member(p_contest) then raise exception 'Join the contest first.'; end if;
  if (select count(*) from public.mc_teams where contest_id = p_contest) >= 50 then raise exception 'This contest already has 50 teams.'; end if;
  insert into public.mc_teams (contest_id, name, created_by) values (p_contest, trim(p_name), auth.uid()) returning id into tid;
  update public.mc_portfolios set team_id = tid where contest_id = p_contest and user_id = auth.uid();
  return tid;
exception when unique_violation then raise exception 'A team called % already exists.', trim(p_name);
end $$;

create or replace function public.mc_join_team(p_team uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare t public.mc_teams%rowtype; n int;
begin
  select * into t from public.mc_teams where id = p_team;
  if not found then raise exception 'That team no longer exists.'; end if;
  if (select count(*) from public.mc_portfolios where team_id = p_team) >= 10 then raise exception 'Teams can have up to 10 players.'; end if;
  update public.mc_portfolios set team_id = p_team where contest_id = t.contest_id and user_id = auth.uid();
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Join the contest first.'; end if;
  return true;
end $$;

create or replace function public.mc_leave_team(p_contest uuid)
returns boolean language sql security definer set search_path = '' as $$
  update public.mc_portfolios set team_id = null where contest_id = p_contest and user_id = auth.uid() returning true
$$;

create or replace function public.mc_delete_team(p_team uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.mc_teams t where t.id = p_team
     and (exists (select 1 from public.mc_contests c where c.id = t.contest_id and c.host_id = auth.uid())
          or (t.created_by = auth.uid() and not exists (select 1 from public.mc_portfolios p where p.team_id = t.id and p.user_id <> auth.uid())));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Only the host, or the team''s creator once it''s empty, can delete a team.'; end if;
  return true;
end $$;

-- ---------- Contest chat ----------
create table public.mc_messages (
  id bigint generated always as identity primary key,
  contest_id uuid not null references public.mc_contests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index mc_messages_contest_idx on public.mc_messages(contest_id, created_at desc);
alter table public.mc_messages enable row level security;
create policy "members read chat" on public.mc_messages for select to authenticated using (public.mc_is_member(contest_id));
create policy "members post chat" on public.mc_messages for insert to authenticated with check (
  user_id = (select auth.uid()) and public.mc_is_member(contest_id)
  and exists (select 1 from public.mc_contests c where c.id = contest_id and c.chat_enabled)
);
create policy "authors and hosts delete chat" on public.mc_messages for delete to authenticated using (
  user_id = (select auth.uid()) or exists (select 1 from public.mc_contests c where c.id = contest_id and c.host_id = (select auth.uid()))
);
create or replace function public.mc_chat_rate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.mc_messages where user_id = new.user_id and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'Slow down: up to 10 messages a minute.';
  end if;
  return new;
end $$;
create trigger mc_chat_rate before insert on public.mc_messages for each row execute function public.mc_chat_rate();

-- ---------- Assignments (hosts and teachers) ----------
create table public.mc_assignments (
  id bigint generated always as identity primary key,
  contest_id uuid not null references public.mc_contests(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  details text not null default '' check (char_length(details) <= 500),
  kind text not null default 'free' check (kind in ('free','min_sectors','min_trades','beat_spy','journal','hold_symbol','min_positions')),
  target numeric,
  symbol text,
  due_on date,
  created_at timestamptz not null default now()
);
alter table public.mc_assignments enable row level security;
create policy "members read assignments" on public.mc_assignments for select to authenticated using (public.mc_is_member(contest_id));
create policy "hosts add assignments" on public.mc_assignments for insert to authenticated with check (
  exists (select 1 from public.mc_contests c where c.id = contest_id and c.host_id = (select auth.uid())));
create policy "hosts remove assignments" on public.mc_assignments for delete to authenticated using (
  exists (select 1 from public.mc_contests c where c.id = contest_id and c.host_id = (select auth.uid())));

-- ---------- Badges ----------
create table public.mc_badges (
  user_id uuid not null references auth.users(id) on delete cascade,
  badge text not null,
  contest_id uuid references public.mc_contests(id) on delete cascade,
  detail text not null default '',
  earned_at timestamptz not null default now()
);
create unique index mc_badges_key on public.mc_badges(user_id, badge, coalesce(contest_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.mc_badges enable row level security;
create policy "badges are public" on public.mc_badges for select using (true);

create or replace function public.mc_award(p_user uuid, p_badge text, p_contest uuid, p_title text, p_detail text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mc_badges (user_id, badge, contest_id, detail) values (p_user, p_badge, p_contest, coalesce(p_detail, ''));
  perform public.mc_notify(p_user, 'badge', 'Badge earned: ' || p_title, p_detail, null, p_contest);
  return true;
exception when unique_violation then return false;
end $$;

create or replace function public.mc_badges_on_trade()
returns trigger language plpgsql security definer set search_path = '' as $$
declare uid uuid; total int; kind text := public.mc_asset_kind(new.symbol);
begin
  select user_id into uid from public.mc_portfolios where id = new.portfolio_id;
  if uid is null then return new; end if;
  if tg_op = 'INSERT' then
    perform public.mc_award(uid, 'first_trade', null, 'First trade', format('You made your first trade: %s %s.', new.side, new.symbol));
    select count(*) into total from public.mc_trades t join public.mc_portfolios p on p.id = t.portfolio_id where p.user_id = uid;
    if total >= 10 then perform public.mc_award(uid, 'ten_trades', null, '10 trades', 'You''ve made 10 trades.'); end if;
    if total >= 50 then perform public.mc_award(uid, 'fifty_trades', null, '50 trades', 'You''ve made 50 trades.'); end if;
    if new.side = 'short' then perform public.mc_award(uid, 'first_short', null, 'Short seller', 'Your first short sale.'); end if;
    if kind = 'option' then perform public.mc_award(uid, 'first_option', null, 'Options trader', 'Your first options trade.'); end if;
    if kind = 'crypto' then perform public.mc_award(uid, 'first_crypto', null, 'Crypto curious', 'Your first crypto trade.'); end if;
  end if;
  if new.note is not null then perform public.mc_award(uid, 'journal', null, 'Journal keeper', 'You wrote a note explaining a trade.'); end if;
  return new;
end $$;
create trigger mc_badges_on_trade after insert or update of note on public.mc_trades for each row execute function public.mc_badges_on_trade();

create or replace function public.mc_badges_on_adjustment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if new.kind = 'dividend' and new.cash_change > 0 then
    select user_id into uid from public.mc_portfolios where id = new.portfolio_id;
    perform public.mc_award(uid, 'first_dividend', null, 'Dividend collector', 'You were paid your first dividend.');
  end if;
  return new;
end $$;
create trigger mc_badges_on_adjustment after insert on public.mc_adjustments for each row execute function public.mc_badges_on_adjustment();

create or replace function public.mc_badges_on_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if new.status = 'filled' and old.status is distinct from 'filled' then
    select user_id into uid from public.mc_portfolios where id = new.portfolio_id;
    if new.type = 'limit' then perform public.mc_award(uid, 'patient', null, 'Patient buyer', 'A limit order of yours filled at your price.'); end if;
    if new.type in ('stop', 'trailing') and new.side in ('sell','cover') then perform public.mc_award(uid, 'safety_net', null, 'Safety net', 'A stop order protected one of your positions.'); end if;
  end if;
  return new;
end $$;
create trigger mc_badges_on_order after update of status on public.mc_orders for each row execute function public.mc_badges_on_order();

create or replace function public.mc_badges_on_final()
returns trigger language plpgsql security definer set search_path = '' as $$
declare cname text;
begin
  select name into cname from public.mc_contests where id = new.contest_id;
  if new.rank = 1 then perform public.mc_award(new.user_id, 'champion', new.contest_id, 'Champion', 'You won ' || cname || '.'); end if;
  if new.rank <= 3 then perform public.mc_award(new.user_id, 'podium', new.contest_id, 'Podium finish', format('You finished #%s in %s.', new.rank, cname)); end if;
  if new.equity > new.starting_cash then perform public.mc_award(new.user_id, 'in_the_green', new.contest_id, 'In the green', 'You finished ' || cname || ' with a profit.'); end if;
  return new;
end $$;
create trigger mc_badges_on_final after insert on public.mc_final_standings for each row execute function public.mc_badges_on_final();

-- ---------- Lessons ----------
create table public.mc_lesson_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id text not null check (lesson_id ~ '^[a-z0-9-]{1,40}$'),
  score int not null check (score >= 0),
  total int not null check (total > 0 and score <= total),
  completed_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);
alter table public.mc_lesson_progress enable row level security;
create policy "own lessons" on public.mc_lesson_progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create or replace function public.mc_badges_on_lesson()
returns trigger language plpgsql security definer set search_path = '' as $$
declare passed int;
begin
  if new.score * 10 >= new.total * 7 then
    perform public.mc_award(new.user_id, 'first_lesson', null, 'Student', 'You passed your first lesson quiz.');
    select count(*) into passed from public.mc_lesson_progress where user_id = new.user_id and score * 10 >= total * 7;
    if passed >= 8 then perform public.mc_award(new.user_id, 'scholar', null, 'Scholar', 'You passed every lesson quiz.'); end if;
  end if;
  return new;
end $$;
create trigger mc_badges_on_lesson after insert or update on public.mc_lesson_progress for each row execute function public.mc_badges_on_lesson();

-- ---------- Weekly challenges (evaluated after Friday's close) ----------
-- Week number mod 4 picks the challenge: 0 beat the S&P 500, 1 own 5 sectors, 2 make 5 trades, 3 write 3 journal notes.
create or replace function public.mc_weekly_challenge(p_spy_week numeric)
returns int language plpgsql security definer set search_path = '' as $$
declare
  wk int := extract(week from public.mc_et_today())::int;
  yr int := extract(isoyear from public.mc_et_today())::int;
  kind int := wk % 4;
  monday date := date_trunc('week', public.mc_et_today())::date;
  since timestamptz := monday::timestamp at time zone 'America/New_York';
  title text := (array['Beat the S&P 500 this week','Own stocks in 5 sectors','Make 5 trades this week','Write 3 journal notes'])[kind + 1];
  r record; ok boolean; v numeric; n int := 0;
begin
  for r in
    select pf.id, pf.user_id, pf.cash, pf.starting_cash, pf.joined_at
      from public.mc_portfolios pf join public.mc_contests c on c.id = pf.contest_id
     where public.mc_et_today() between c.starts_on and c.ends_on
  loop
    ok := false;
    if kind = 0 and p_spy_week is not null then
      select coalesce((select equity from public.mc_equity_snapshots where portfolio_id = r.id and day < monday order by day desc limit 1), r.starting_cash) into v;
      ok := v > 0 and ((r.cash + coalesce((select sum(p.qty * coalesce(q.price, p.avg_price)) from public.mc_positions p left join public.mc_quotes q on q.symbol = p.symbol where p.portfolio_id = r.id), 0)) / v - 1) > p_spy_week;
    elsif kind = 1 then
      select count(distinct u.sector) into v from public.mc_positions p join public.mc_universe u on u.symbol = p.symbol
       where p.portfolio_id = r.id and p.qty > 0 and u.sector is not null;
      ok := v >= 5;
    elsif kind = 2 then
      select count(*) into v from public.mc_trades where portfolio_id = r.id and created_at >= since; ok := v >= 5;
    else
      select count(*) into v from public.mc_trades where portfolio_id = r.id and created_at >= since and note is not null; ok := v >= 3;
    end if;
    if ok and public.mc_award(r.user_id, format('weekly-%s-%s', yr, lpad(wk::text, 2, '0')), null, 'Weekly challenge', title) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- Push notifications ----------
create table public.mc_push_subs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.mc_push_subs enable row level security;
create policy "own push subscriptions" on public.mc_push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter table public.mc_notifications add column pushed_at timestamptz;
create or replace function public.mc_pending_push()
returns table (id bigint, user_id uuid, title text, body text, symbol text, kind text, endpoint text, p256dh text, auth text, sub_id bigint)
language sql stable security definer set search_path = '' as $$
  select n.id, n.user_id, n.title, n.body, n.symbol, n.kind, s.endpoint, s.p256dh, s.auth, s.id
    from public.mc_notifications n join public.mc_push_subs s on s.user_id = n.user_id
   where n.pushed_at is null and n.created_at > now() - interval '30 minutes'
   order by n.id limit 300
$$;
create or replace function public.mc_mark_pushed(p_ids bigint[], p_dead bigint[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.mc_notifications set pushed_at = now() where id = any (p_ids) or (pushed_at is null and created_at <= now() - interval '30 minutes');
  delete from public.mc_push_subs where id = any (p_dead);
end $$;
create or replace function public.mc_vapid()
returns text language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'mc_vapid_private'
$$;

-- ---------- Chat over realtime ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table public.mc_messages';
  end if;
end $$;

-- ---------- Privileges ----------
grant select on public.mc_universe, public.mc_teams, public.mc_badges to anon, authenticated;
grant select on public.mc_messages, public.mc_assignments, public.mc_drawings, public.mc_lesson_progress, public.mc_push_subs to authenticated;
grant insert, delete on public.mc_messages, public.mc_assignments, public.mc_push_subs to authenticated;
grant insert, update, delete on public.mc_drawings, public.mc_lesson_progress to authenticated;
revoke all on public.mc_messages, public.mc_assignments, public.mc_drawings, public.mc_lesson_progress, public.mc_push_subs from anon;
revoke insert, update, delete on public.mc_universe, public.mc_teams, public.mc_badges from anon, authenticated;
grant all on public.mc_universe, public.mc_teams, public.mc_messages, public.mc_assignments, public.mc_badges, public.mc_drawings,
  public.mc_lesson_progress, public.mc_push_subs to service_role;

revoke execute on function public.mc_fill_orders(), public.mc_expire_orders(), public.mc_settle_options(jsonb), public.mc_expiring_underlyings(),
  public.mc_award(uuid, text, uuid, text, text), public.mc_badges_on_trade(), public.mc_badges_on_adjustment(), public.mc_badges_on_order(),
  public.mc_badges_on_final(), public.mc_badges_on_lesson(), public.mc_weekly_challenge(numeric), public.mc_chat_rate(),
  public.mc_pending_push(), public.mc_mark_pushed(bigint[], bigint[]), public.mc_vapid() from public, anon, authenticated;
grant execute on function public.mc_fill_orders(), public.mc_expire_orders(), public.mc_settle_options(jsonb), public.mc_expiring_underlyings(),
  public.mc_weekly_challenge(numeric), public.mc_pending_push(), public.mc_mark_pushed(bigint[], bigint[]), public.mc_vapid() to service_role;
revoke execute on function public.mc_place_order(uuid, text, text, text, numeric, numeric, text, numeric, numeric, numeric, numeric, text),
  public.mc_place_exits(uuid, text, numeric, numeric), public.mc_set_trade_note(bigint, text), public.mc_create_team(uuid, text),
  public.mc_join_team(uuid), public.mc_leave_team(uuid), public.mc_delete_team(uuid) from public, anon;
grant execute on function public.mc_place_order(uuid, text, text, text, numeric, numeric, text, numeric, numeric, numeric, numeric, text),
  public.mc_place_exits(uuid, text, numeric, numeric), public.mc_set_trade_note(bigint, text), public.mc_create_team(uuid, text),
  public.mc_join_team(uuid), public.mc_leave_team(uuid), public.mc_delete_team(uuid) to authenticated;
grant execute on function public.mc_asset_kind(text), public.mc_valid_symbol(text), public.mc_option_parts(text), public.mc_orderable(text),
  public.mc_is_member(uuid) to anon, authenticated, service_role;
