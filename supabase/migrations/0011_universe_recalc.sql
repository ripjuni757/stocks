-- Market cap and P/E for the research universe, from stored shares outstanding, EPS and the latest price.
create or replace function public.mc_universe_recalc()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mc_universe set
    market_cap = case when shares_out > 0 and price > 0 then round(shares_out * price) end,
    pe = case when eps_ttm > 0 and price > 0 then round(price / eps_ttm, 2) end
   where price is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mc_universe_recalc() from public, anon, authenticated;
grant execute on function public.mc_universe_recalc() to service_role;
