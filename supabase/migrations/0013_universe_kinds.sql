-- Kind, market cap and P/E for the research universe. Prefers each company's own trailing-twelve-month figures
-- (mc_fundamentals, computed from its filings) over the calendar-year SEC frames; estimates shares as
-- net income / EPS when a company (for example one with several share classes) reports no single share count.
create or replace function public.mc_universe_recalc()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  -- What each listing is: preferred shares, warrants, units and rights are "other"; funds are "etf".
  update public.mc_universe set
    kind = case
      when symbol ~ '\.(PR[A-Z]?|WS|U|R|RT|W)$' or name ~* '\m(warrants?|units?|rights?|preferred|preference|depositary shares)\M' then 'other'
      when name ~* '\m(ETF|ETN|ETP|iShares|SPDR|ProShares|Direxion|ADRhedged)\M' or (cik is null and name ~* '\m(fund|funds|trust|portfolio|index|strategy|leaders)\M') then 'etf'
      else 'stock' end;
  update public.mc_universe set sector = case when kind = 'etf' then 'Funds (ETFs)' end
   where (kind = 'etf' and sector is distinct from 'Funds (ETFs)') or (kind <> 'etf' and sector = 'Funds (ETFs)');

  update public.mc_universe u set
    shares_out = coalesce(f.shares_out, u.shares_out),
    eps_ttm = coalesce(f.eps_ttm, u.eps_ttm),
    revenue_ttm = coalesce((f.extra->>'revenue_ttm')::numeric, u.revenue_ttm),
    net_income_ttm = coalesce((f.extra->>'net_income_ttm')::numeric, u.net_income_ttm)
  from public.mc_fundamentals f
  where f.symbol = u.symbol and f.updated_at > now() - interval '30 days' and (f.shares_out is not null or f.eps_ttm is not null);

  update public.mc_universe set
    market_cap = case
      when price > 0 and shares_out > 0 then round(shares_out * price)
      when price > 0 and eps_ttm is not null and abs(eps_ttm) >= 0.05 and net_income_ttm is not null and net_income_ttm / eps_ttm > 0
        then round(net_income_ttm / eps_ttm * price) end,
    pe = case when eps_ttm > 0 and price > 0 then round(price / eps_ttm, 2) end
   where price is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mc_universe_recalc() from public, anon, authenticated;
grant execute on function public.mc_universe_recalc() to service_role;
