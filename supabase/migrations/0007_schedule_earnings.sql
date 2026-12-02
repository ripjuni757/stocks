-- Earnings calendar: full refresh (last week to ~2.5 months ahead) at 10:35 UTC every day; quick refreshes of
-- yesterday-to-tomorrow at 13:25 UTC (after morning reports) and 22:05 UTC (after the close) on weekdays, so results
-- and the "reports today" / "beat or missed" notifications arrive the same day.
select cron.schedule('mc-earnings-full', '35 10 * * *', $$ select public.mc_call('earnings') $$);
select cron.schedule('mc-earnings-quick', '25 13 * * 1-5', $$ select public.mc_call('earnings&days=short') $$);
select cron.schedule('mc-earnings-evening', '5 22 * * 1-5', $$ select public.mc_call('earnings&days=short') $$);
