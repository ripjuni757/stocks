-- Corporate actions (splits, dividends, symbol changes, mergers, worthless removals) are applied each morning
-- before the open: 11:05, 12:05 and 13:05 UTC (6:05–9:05 a.m. ET depending on daylight time). Each action applies once.
select cron.schedule('mc-corporate-actions', '5 11,12,13 * * *', $$ select public.mc_call('actions') $$);
