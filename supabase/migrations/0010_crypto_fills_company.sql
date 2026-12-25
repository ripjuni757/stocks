-- Crypto trades around the clock: a crypto-only fill pass for nights and weekends, so stock orders never fill
-- outside market hours. Cache for company profiles and insider trades (SEC).
drop function if exists public.mc_fill_orders();
create or replace function public.mc_fill_orders(p_crypto_only boolean default false)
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
       and (not p_crypto_only or public.mc_asset_kind(o.symbol) = 'crypto')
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

revoke execute on function public.mc_fill_orders(boolean) from public, anon, authenticated;
grant execute on function public.mc_fill_orders(boolean) to service_role;

create table if not exists public.mc_company_cache (
  symbol text primary key,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.mc_company_cache enable row level security;
revoke all on public.mc_company_cache from anon, authenticated;
grant all on public.mc_company_cache to service_role;
