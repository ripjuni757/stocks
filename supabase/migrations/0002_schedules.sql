-- Scheduled jobs for Market Cup. Run after the edge functions are deployed.
-- Replace __FUNCTIONS_URL__ (e.g. https://abcdefghijkl.supabase.co/functions/v1). The cron secret is generated here.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret('__FUNCTIONS_URL__', 'mc_functions_url', 'Market Cup: edge function base URL');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'mc_cron_secret', 'Market Cup: shared secret for scheduled calls');

create or replace function public.mc_call(op text)
returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mc_functions_url') || '/mc-cron?op=' || op,
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mc_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 90000)
$$;
revoke execute on function public.mc_call(text) from public, anon, authenticated;

create or replace function public.mc_cron_token()
returns text language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'mc_cron_secret'
$$;
revoke execute on function public.mc_cron_token() from public, anon, authenticated;
grant execute on function public.mc_cron_token() to service_role;

-- Live prices: every minute on weekdays 13:00–21:59 UTC (covers 9:30 a.m.–4:00 p.m. ET in both EST and EDT).
-- Each run refreshes 4 times, 15 seconds apart; outside market hours it refreshes once and stops.
select cron.schedule('mc-refresh-prices', '* 13-21 * * 1-5', $$ select public.mc_call('refresh') $$);
-- Market clock, movers and one price refresh every 30 minutes, around the clock.
select cron.schedule('mc-market-state', '*/30 * * * *', $$ select public.mc_call('state') $$);
-- End-of-day account values for the performance charts: 4:20 p.m. ET (21:20 UTC in winter, 20:20 UTC in summer; both run, the later one wins).
select cron.schedule('mc-close-snapshot-est', '20 21 * * 1-5', $$ select public.mc_call('snapshot') $$);
select cron.schedule('mc-close-snapshot-edt', '20 20 * * 1-5', $$ select public.mc_call('snapshot') $$);
-- Reload the list of every tradable US stock each morning.
select cron.schedule('mc-sync-assets', '0 11 * * *', $$ select public.mc_call('assets') $$);
