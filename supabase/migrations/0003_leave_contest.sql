-- Leave a contest: deletes the caller's own portfolio in it (positions, trades and snapshots cascade).
create or replace function public.mc_leave_contest(p_contest uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null then raise exception 'Sign in to leave a contest.'; end if;
  delete from public.mc_portfolios where contest_id = p_contest and user_id = uid;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'You are not in that contest.'; end if;
  return true;
end $$;
revoke execute on function public.mc_leave_contest(uuid) from public, anon;
grant execute on function public.mc_leave_contest(uuid) to authenticated;
