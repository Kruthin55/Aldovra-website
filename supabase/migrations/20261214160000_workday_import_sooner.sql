-- 14 Dec 2026: when Workday details arrive, move that board to the front of the sync queue so they are imported
-- within minutes (sources otherwise come round about every 4 hours).
create or replace function public.workday_fetch_collect()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v_total int; v_closed_n int; v_trip boolean; j jsonb; is_closed boolean;
  c_live int := 0; c_closed int := 0; c_other int := 0; c_fetched int := 0; c_gone int := 0; c_retry int := 0;
begin
  select count(*), count(*) filter (where resp.status_code in (404, 410) or (resp.status_code = 403 and resp.content like '%"S22"%'))
  into v_total, v_closed_n
  from public.workday_fetch_queue q join net._http_response resp on resp.id = q.request_id
  where q.status = 'sent' and q.kind = 'check';
  v_trip := v_total >= 10 and v_closed_n > 0.6 * v_total;

  for r in
    select q.id, q.kind, q.opportunity_id, q.attempts, resp.status_code sc, resp.content body
    from public.workday_fetch_queue q join net._http_response resp on resp.id = q.request_id
    where q.status = 'sent'
  loop
    is_closed := r.sc in (404, 410) or (r.sc = 403 and coalesce(r.body, '') like '%"S22"%');
    if r.kind = 'check' then
      if r.sc = 200 then
        update public.opportunities set application_checked_at = now(), application_check_status = 'available', application_check_failures = 0 where id = r.opportunity_id;
        c_live := c_live + 1;
      elsif is_closed and not v_trip then
        update public.opportunities set application_checked_at = now(), application_check_status = 'closed', active = false where id = r.opportunity_id and active;
        c_closed := c_closed + 1;
      elsif r.sc = 429 then
        update public.opportunities set application_checked_at = now() - interval '10 hours', application_check_status = 'rate_limited' where id = r.opportunity_id;
        c_other := c_other + 1;
      else
        update public.opportunities set application_checked_at = now() - interval '10 hours',
          application_check_status = case when r.sc is null then 'transient_network_error' else 'transient_http_' || r.sc end
        where id = r.opportunity_id;
        c_other := c_other + 1;
      end if;
      update public.workday_fetch_queue set status = 'done', http_status = r.sc, updated_at = now() where id = r.id;
    else
      j := null;
      if r.sc = 200 then
        begin j := r.body::jsonb; exception when others then j := null; end;
      end if;
      if j is not null and j ? 'jobPostingInfo' then
        update public.workday_fetch_queue set status = 'fetched', http_status = 200,
          content = jsonb_build_object('jobPostingInfo', j->'jobPostingInfo'), updated_at = now() where id = r.id;
        c_fetched := c_fetched + 1;
      elsif is_closed then
        update public.workday_fetch_queue set status = 'gone', http_status = r.sc, updated_at = now() where id = r.id;
        c_gone := c_gone + 1;
      else
        update public.workday_fetch_queue set status = case when r.attempts + 1 >= 5 then 'failed' else 'new' end,
          attempts = r.attempts + 1, http_status = r.sc,
          next_try_at = now() + (case when r.sc = 429 then interval '30 minutes' else interval '15 minutes' end) * (r.attempts + 1),
          updated_at = now() where id = r.id;
        c_retry := c_retry + 1;
      end if;
    end if;
  end loop;

  -- housekeeping: finished checks after 2 days; details after 30 days (a posting may then be looked at once more);
  -- fetched details nobody imported (board switched off) after 14 days
  delete from public.workday_fetch_queue where kind = 'check' and status in ('done', 'failed') and updated_at < now() - interval '2 days';
  delete from public.workday_fetch_queue where kind = 'detail' and status in ('done', 'gone', 'failed') and updated_at < now() - interval '30 days';
  delete from public.workday_fetch_queue where kind = 'detail' and status = 'fetched' and updated_at < now() - interval '14 days';

  -- a board whose details just arrived is synced next (oldest-first order), so new jobs show within minutes, not hours
  update public.job_sources s set last_synced_at = now() - interval '1 day'
  where s.provider = 'workday' and s.enabled
    and s.last_synced_at between now() - interval '1 day' and now() - interval '20 minutes'
    and exists (select 1 from public.workday_fetch_queue q where q.kind = 'detail' and q.status = 'fetched' and q.board_token = s.board_token);

  return jsonb_build_object('checks_live', c_live, 'checks_closed', c_closed, 'checks_other', c_other, 'circuit_breaker', v_trip,
    'details_fetched', c_fetched, 'details_gone', c_gone, 'retries', c_retry);
end $$;
revoke all on function public.workday_fetch_collect() from public, anon, authenticated;
