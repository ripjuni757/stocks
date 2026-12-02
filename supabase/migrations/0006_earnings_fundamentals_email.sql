-- Earnings calendar, fundamentals (market cap, P/E from SEC filings), email alerts, and more corporate actions
-- (stock dividends, spin-offs, stock-and-cash mergers).

-- ---------- Earnings calendar (from Nasdaq's public calendar, refreshed daily by mc-cron?op=earnings) ----------
create table public.mc_earnings (
  symbol text not null,
  report_date date not null,
  time text not null default 'unknown' check (time in ('bmo', 'amc', 'unknown')),
  name text not null default '',
  fiscal_quarter text not null default '',
  eps_forecast numeric(14,4),
  num_ests int,
  eps_actual numeric(14,4),
  surprise_pct numeric(10,2),
  last_year_date date,
  last_year_eps numeric(14,4),
  market_cap numeric(20,0),
  updated_at timestamptz not null default now(),
  primary key (symbol, report_date)
);
create index mc_earnings_date_idx on public.mc_earnings(report_date);
alter table public.mc_earnings enable row level security;
create policy "earnings are public" on public.mc_earnings for select using (true);

-- ---------- Fundamentals from SEC filings (server-side cache; the profile endpoint returns them) ----------
create table public.mc_sec_ciks (
  ticker text primary key,
  cik int not null,
  title text not null default ''
);
create table public.mc_fundamentals (
  symbol text primary key,
  cik int,
  shares_out numeric(20,0),
  shares_as_of date,
  eps_ttm numeric(14,4),
  eps_as_of date,
  updated_at timestamptz not null default now()
);
alter table public.mc_sec_ciks enable row level security;
alter table public.mc_fundamentals enable row level security;

-- ---------- Email alerts (opt-in) ----------
alter table public.mc_profiles add column email_alerts boolean not null default false;
grant update (email_alerts) on public.mc_profiles to authenticated;
alter table public.mc_notifications add column emailed_at timestamptz;
create index mc_notifications_email_idx on public.mc_notifications(created_at) where emailed_at is null;

-- Notifications waiting to be emailed, with the address (service role only).
create or replace function public.mc_pending_emails()
returns table (id bigint, user_id uuid, email text, display_name text, kind text, title text, body text, symbol text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id, n.user_id, u.email::text, p.display_name, n.kind, n.title, n.body, n.symbol, n.created_at
    from public.mc_notifications n
    join public.mc_profiles p on p.id = n.user_id and p.email_alerts
    join auth.users u on u.id = n.user_id
   where n.emailed_at is null and n.created_at > now() - interval '1 day' and u.email is not null
   order by n.user_id, n.id
   limit 500
$$;
-- Older notifications are never emailed late.
create or replace function public.mc_mark_emailed(p_ids bigint[])
returns void language sql security definer set search_path = '' as $$
  update public.mc_notifications set emailed_at = now()
   where id = any (p_ids) or (emailed_at is null and created_at <= now() - interval '1 day')
$$;

-- ---------- Earnings notifications: holders and watchers hear about report days and results ----------
create table public.mc_earnings_sent (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  report_date date not null,
  kind text not null,
  primary key (user_id, symbol, report_date, kind)
);
alter table public.mc_earnings_sent enable row level security;

create or replace function public.mc_notify_earnings()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; today date := public.mc_et_today();
begin
  -- Report day (today), for stocks you hold in a running contest or have on your watchlist.
  for r in
    with interested as (
      select distinct pf.user_id, p.symbol from public.mc_positions p
        join public.mc_portfolios pf on pf.id = p.portfolio_id
        join public.mc_contests c on c.id = pf.contest_id
       where today between c.starts_on and c.ends_on
      union select w.user_id, w.symbol from public.mc_watchlist w)
    select i.user_id, e.* from interested i join public.mc_earnings e on e.symbol = i.symbol
     where e.report_date = today and e.eps_actual is null
       and not exists (select 1 from public.mc_earnings_sent s where s.user_id = i.user_id and s.symbol = e.symbol and s.report_date = e.report_date and s.kind = 'today')
  loop
    insert into public.mc_earnings_sent values (r.user_id, r.symbol, r.report_date, 'today');
    perform public.mc_notify(r.user_id, 'earnings', format('%s reports earnings %s', r.symbol,
        case r.time when 'bmo' then 'before the open today' when 'amc' then 'after the close today' else 'today' end),
      case when r.eps_forecast is not null then format('Analysts expect EPS of $%s.%s', to_char(r.eps_forecast, 'FM999990.00'),
             case when r.last_year_eps is not null then format(' A year ago it was $%s.', to_char(r.last_year_eps, 'FM999990.00')) else '' end)
           else 'Expect a bigger move than usual.' end,
      r.symbol, null);
    n := n + 1;
  end loop;
  -- Results, once the actual EPS is in (reported in the last 3 days).
  for r in
    with interested as (
      select distinct pf.user_id, p.symbol from public.mc_positions p
        join public.mc_portfolios pf on pf.id = p.portfolio_id
        join public.mc_contests c on c.id = pf.contest_id
       where today between c.starts_on and c.ends_on + 1
      union select w.user_id, w.symbol from public.mc_watchlist w)
    select i.user_id, e.* from interested i join public.mc_earnings e on e.symbol = i.symbol
     where e.report_date between today - 3 and today and e.eps_actual is not null
       and not exists (select 1 from public.mc_earnings_sent s where s.user_id = i.user_id and s.symbol = e.symbol and s.report_date = e.report_date and s.kind = 'result')
  loop
    insert into public.mc_earnings_sent values (r.user_id, r.symbol, r.report_date, 'result');
    perform public.mc_notify(r.user_id, 'earnings', format('%s %s earnings estimates', r.symbol,
        case when r.eps_forecast is null then 'reported; no' when r.eps_actual > r.eps_forecast then 'beat' when r.eps_actual < r.eps_forecast then 'missed' else 'matched' end),
      format('EPS $%s', to_char(r.eps_actual, 'FM999990.00'))
        || case when r.eps_forecast is not null then format(' vs $%s expected', to_char(r.eps_forecast, 'FM999990.00')) else '' end
        || case when r.surprise_pct is not null then format(' (%s%s%% surprise)', case when r.surprise_pct > 0 then '+' else '' end, to_char(r.surprise_pct, 'FM99990.0')) else '' end
        || '.',
      r.symbol, null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- More corporate actions ----------
alter table public.mc_adjustments drop constraint mc_adjustments_kind_check;
alter table public.mc_adjustments add constraint mc_adjustments_kind_check
  check (kind in ('split', 'dividend', 'rename', 'cash_merger', 'stock_merger', 'worthless', 'settled', 'stock_dividend', 'spin_off'));

-- Stock dividends work like splits (ratio = 1 + rate). Spin-offs add shares of a new company and move part of the
-- cost basis to it; data {new_symbol, ratio, price_new, price_src}. Stock-and-cash mergers are stock mergers with
-- data.cash per share.
create or replace function public.mc_apply_corporate_action(p_id text, p_kind text, p_symbol text, p_date date, p_data jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  q0 bigint; whole bigint; frac numeric; newq bigint; cashc numeric; newavg numeric; f numeric;
  ratio numeric := nullif(p_data->>'ratio', '')::numeric;
  rate numeric := nullif(p_data->>'rate', '')::numeric;
  price numeric := coalesce(nullif(p_data->>'price', '')::numeric, 0);
  cash_per numeric := coalesce(nullif(p_data->>'cash', '')::numeric, 0);
  price_new numeric := coalesce(nullif(p_data->>'price_new', '')::numeric, 0);
  price_src numeric := coalesce(nullif(p_data->>'price_src', '')::numeric, 0);
  new_sym text := upper(coalesce(p_data->>'new_symbol', ''));
  kind_eff text := case when p_kind = 'stock_dividend' then 'split' else p_kind end;
  ex record;
  note text;
begin
  insert into public.mc_corporate_actions (id, kind, symbol, effective, data) values (p_id, p_kind, p_symbol, p_date, p_data)
  on conflict (id) do nothing;
  if not found then return -1; end if;
  if p_kind = 'stock_dividend' then ratio := 1 + coalesce(rate, 0); end if;
  if kind_eff in ('split', 'stock_merger', 'spin_off') and (ratio is null or ratio <= 0) then raise exception 'Bad ratio for %', p_id; end if;
  if p_kind in ('dividend', 'cash_merger') and (rate is null or rate < 0) then raise exception 'Bad rate for %', p_id; end if;
  if p_kind in ('rename', 'stock_merger', 'spin_off') and new_sym !~ '^[A-Z][A-Z0-9.]{0,9}$' then raise exception 'Bad symbol for %', p_id; end if;
  -- Share of the cost basis that moves to a spun-off company, by market value (0 if it can't be priced yet).
  f := case when p_kind = 'spin_off' and price_src > 0 and price_new > 0 then least(0.95, ratio * price_new / price_src) else 0 end;

  for r in
    select p.portfolio_id, p.qty, p.avg_price, pf.user_id, c.id as contest_id, c.name as contest_name
      from public.mc_positions p
      join public.mc_portfolios pf on pf.id = p.portfolio_id
      join public.mc_contests c on c.id = pf.contest_id
     where p.symbol = p_symbol and c.ends_on >= p_date
       for update of p, pf
  loop
    cashc := 0; note := '';
    if kind_eff = 'split' then
      q0 := public.mc_qty_at_start_of(r.portfolio_id, p_symbol, p_date);
      continue when q0 = 0;
      whole := trunc(q0 * ratio); frac := q0 * ratio - whole; cashc := round(frac * price, 4);
      newq := r.qty - q0 + whole;
      newavg := round(r.avg_price / ratio, 4);
      if p_kind = 'stock_dividend' then
        note := format('%s stock dividend of %s%%: %s shares became %s', p_symbol, trim_scale(round(rate * 100, 4)), abs(q0), abs(whole));
      else
        note := format('%s %s-for-%s %ssplit: %s shares became %s', p_symbol,
                       coalesce(p_data->>'new_rate', trim(to_char(ratio, 'FM999999990.######'))), coalesce(p_data->>'old_rate', '1'),
                       case when ratio < 1 then 'reverse ' else '' end, abs(q0), abs(whole));
      end if;
      note := note || case when frac <> 0 then format(', plus $%s cash for the fractional share', to_char(abs(cashc), 'FM999999990.00')) else '' end || '.';
      if newq = 0 then delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      else update public.mc_positions set qty = newq, avg_price = newavg where portfolio_id = r.portfolio_id and symbol = p_symbol; end if;
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, p_kind, r.qty, newq, cashc, note);
    elsif p_kind = 'spin_off' then
      q0 := public.mc_qty_at_start_of(r.portfolio_id, p_symbol, p_date);
      continue when q0 = 0;
      whole := trunc(q0 * ratio); frac := q0 * ratio - whole; cashc := round(frac * price_new, 4);
      if f > 0 then update public.mc_positions set avg_price = round(avg_price * (1 - f), 4) where portfolio_id = r.portfolio_id and symbol = p_symbol; end if;
      if whole <> 0 then
        newavg := round(case when f > 0 then r.avg_price * f / ratio else 0 end, 4);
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
      note := format('%s spun off %s: your %s shares received %s shares of %s', p_symbol, new_sym, abs(q0), abs(whole), new_sym)
              || case when q0 < 0 then ' (as a short, since you were short)' else '' end
              || case when frac <> 0 and cashc <> 0 then format(', plus $%s cash for the fractional share', to_char(abs(cashc), 'FM999999990.00')) else '' end || '.';
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'spin_off', r.qty, r.qty, cashc, note);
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
      note := format('%s now trades as %s.', p_symbol, new_sym);
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'rename', r.qty, r.qty, 0, note);
    elsif p_kind = 'cash_merger' then
      cashc := round(r.qty * rate, 4);
      delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      note := format('%s was acquired for $%s a share in cash. Your %s shares were closed.', p_symbol, to_char(rate, 'FM999999990.0099'), abs(r.qty));
      insert into public.mc_adjustments (portfolio_id, symbol, kind, qty_before, qty_after, cash_change, note)
      values (r.portfolio_id, p_symbol, 'cash_merger', r.qty, 0, cashc, note);
    elsif p_kind = 'stock_merger' then
      whole := trunc(r.qty * ratio); frac := r.qty * ratio - whole; cashc := round(frac * price + r.qty * cash_per, 4);
      delete from public.mc_positions where portfolio_id = r.portfolio_id and symbol = p_symbol;
      if whole <> 0 then
        newavg := round(greatest(r.qty * r.avg_price - r.qty * cash_per, 0) / whole, 4);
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
              || case when cash_per > 0 then format(' plus $%s a share in cash', to_char(cash_per, 'FM999999990.0099')) else '' end
              || case when frac <> 0 then format(', plus $%s for the fractional share', to_char(abs(round(frac * price, 4)), 'FM999999990.00')) else '' end || '.';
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
                  when 'stock_dividend' then p_symbol || ' stock dividend' when 'spin_off' then p_symbol || ' spin-off'
                  when 'rename' then p_symbol || ' changed its symbol' when 'worthless' then p_symbol || ' removed'
                  else p_symbol || ' merger' end,
      note || ' (' || r.contest_name || ')', p_symbol, r.contest_id);
    n := n + 1;
  end loop;

  -- Open orders follow the stock.
  if kind_eff = 'split' then
    update public.mc_orders set qty = trunc(qty * ratio)::bigint, limit_price = round(limit_price / ratio, 4), stop_price = round(stop_price / ratio, 4)
     where symbol = p_symbol and status = 'open' and trunc(qty * ratio) >= 1;
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = 'Canceled after a reverse split.'
     where symbol = p_symbol and status = 'open' and trunc(qty * ratio) < 1;
  elsif p_kind = 'spin_off' then
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = p_symbol || ' spun off ' || new_sym || '; prices changed, so the order was canceled.'
     where symbol = p_symbol and status = 'open';
  elsif p_kind = 'rename' then
    update public.mc_orders set symbol = new_sym where symbol = p_symbol and status = 'open';
  elsif p_kind in ('cash_merger', 'stock_merger', 'worthless') then
    update public.mc_orders set status = 'canceled', closed_at = now(), reason = p_symbol || ' stopped trading.'
     where symbol = p_symbol and status = 'open';
  end if;

  update public.mc_corporate_actions set positions = n where id = p_id;
  return n;
end $$;

-- ---------- Privileges ----------
grant select on public.mc_earnings to anon, authenticated;
revoke insert, update, delete on public.mc_earnings from anon, authenticated;
revoke all on public.mc_sec_ciks, public.mc_fundamentals, public.mc_earnings_sent from anon, authenticated;
grant all on public.mc_earnings, public.mc_sec_ciks, public.mc_fundamentals, public.mc_earnings_sent to service_role;
revoke execute on function public.mc_pending_emails(), public.mc_mark_emailed(bigint[]), public.mc_notify_earnings(),
  public.mc_apply_corporate_action(text, text, text, date, jsonb) from public, anon, authenticated;
grant execute on function public.mc_pending_emails(), public.mc_mark_emailed(bigint[]), public.mc_notify_earnings(),
  public.mc_apply_corporate_action(text, text, text, date, jsonb) to service_role;
