-- 14 Dec 2026: Workday job details and link checks now go out from the database (pg_net) instead of the edge function.
-- Why: Workday answers the shared edge-function IPs with HTTP 429, so 78 of 94 Workday boards imported nothing
-- ("candidates=24 details=0") and 120 visible Workday jobs were never verified (rate_limited). The same requests sent
-- from Postgres succeed. sync-job-sources now hands each board's early-career postings to workday_queue_postings();
-- a cron job sends the requests a few per employer host at a time and stores the answers; the next sync of that board
-- imports the fetched details. Postings that are already imported are not fetched again; seeing them in the employer's
-- search keeps them alive (source_last_seen_at).
-- Rollback: select cron.unschedule('aldovra-workday-fetch'); drop function public.workday_fetch_collect(),
-- public.workday_fetch_dispatch(int, int), public.workday_queue_postings(text, jsonb), public.workday_cxs_url(text, text);
-- drop table public.workday_fetch_queue; and deploy the previous sync-job-sources / check-job-links commits.

create table if not exists public.workday_fetch_queue (
  id bigserial primary key,
  kind text not null check (kind in ('detail', 'check')),
  board_token text,
  external_path text,
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  url text not null check (url like 'https://%'),
  host text generated always as (split_part(split_part(url, '://', 2), '/', 1)) stored,
  title text,
  locations_text text,
  status text not null default 'new' check (status in ('new', 'sent', 'fetched', 'done', 'gone', 'failed')),
  request_id bigint,
  http_status int,
  content jsonb,
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists workday_fetch_queue_detail_uidx on public.workday_fetch_queue (board_token, external_path) where kind = 'detail';
create unique index if not exists workday_fetch_queue_check_uidx on public.workday_fetch_queue (opportunity_id) where kind = 'check' and status in ('new', 'sent');
create index if not exists workday_fetch_queue_status_idx on public.workday_fetch_queue (status, next_try_at);
create index if not exists workday_fetch_queue_board_idx on public.workday_fetch_queue (board_token, status) where kind = 'detail';
alter table public.workday_fetch_queue enable row level security;
revoke all on public.workday_fetch_queue from anon, authenticated;

-- CXS (JSON) address of a Workday posting, same mapping as check-job-links apiCheckUrl().
create or replace function public.workday_cxs_url(p_token text, p_url text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when x.m is not null and x.host like '%.myworkdayjobs.com' and position('/job/' in x.path) > 0
      then 'https://' || x.m[1] || '.' || x.m[2] || '.myworkdayjobs.com/wday/cxs/' || x.m[1] || '/' || x.m[3] || substr(x.path, position('/job/' in x.path))
    when x.s is not null and x.host like '%.myworkdaysite.com'
      then 'https://' || x.host || '/wday/cxs/' || x.s[1] || '/' || x.s[2] || x.s[3]
  end
  from (select regexp_match(coalesce(p_token, ''), '^([A-Za-z0-9-]+)__(wd\d{1,3})__([A-Za-z0-9_-]+)$') m,
               coalesce(substring(p_url from '^https://[^/?#]+(/[^?#]*)'), '') path,
               lower(coalesce(substring(p_url from '^https://([^/?#:]+)'), '')) host,
               regexp_match(coalesce(substring(p_url from '^https://[^/?#]+(/[^?#]*)'), ''), '^/(?:[a-z]{2}-[A-Z]{2}/)?recruiting/([^/]+)/([^/]+)(/job/.*)$') s) x
$$;

-- Called by sync-job-sources for one Workday board with the early-career postings its search returned
-- ([{path, url, title, locations}]). Keeps already-imported postings alive, queues new ones for a detail fetch,
-- and hands back details fetched since the last sync (marked done, so each is imported once).
create or replace function public.workday_queue_postings(p_board_token text, p_postings jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare v_known int := 0; v_queued int := 0; v_details jsonb; v_waiting int := 0;
begin
  create temporary table if not exists _wd_postings (path text primary key, url text, title text, loc text) on commit drop;
  truncate _wd_postings;
  insert into _wd_postings (path, url, title, loc)
  select distinct on (x->>'path') x->>'path', x->>'url', left(x->>'title', 240), left(x->>'locations', 240)
  from jsonb_array_elements(case when jsonb_typeof(p_postings) = 'array' then p_postings else '[]'::jsonb end) x
  where coalesce(x->>'path', '') like '/job/%' and coalesce(x->>'url', '') ~ '^https://[a-z0-9.-]+\.myworkday(jobs|site)\.com/'
  on conflict do nothing;

  with known as (
    select o.id, o.active from public.opportunities o join _wd_postings p
      on o.source_provider = 'workday' and o.source_board_token = p_board_token and right(o.application_url, length(p.path)) = p.path
  ), bumped as (
    update public.opportunities o set source_last_seen_at = now()
    from known k where o.id = k.id and k.active and (o.source_last_seen_at is null or o.source_last_seen_at < now() - interval '6 hours')
    returning 1
  )
  select count(*) into v_known from bumped;

  insert into public.workday_fetch_queue (kind, board_token, external_path, url, title, locations_text)
  select 'detail', p_board_token, p.path, p.url, p.title, p.loc from _wd_postings p
  where not exists (select 1 from public.opportunities o where o.source_provider = 'workday' and o.source_board_token = p_board_token and right(o.application_url, length(p.path)) = p.path)
  on conflict (board_token, external_path) where kind = 'detail' do nothing;
  get diagnostics v_queued = row_count;

  with picked as (
    select id from public.workday_fetch_queue
    where kind = 'detail' and board_token = p_board_token and status = 'fetched'
    order by updated_at limit 40 for update skip locked
  ), handed as (
    update public.workday_fetch_queue q set status = 'done', updated_at = now()
    from picked where q.id = picked.id
    returning q.external_path, q.locations_text, q.content
  )
  select coalesce(jsonb_agg(jsonb_build_object('path', external_path, 'locations', locations_text, 'detail', content)), '[]'::jsonb)
  into v_details from handed;

  select count(*) into v_waiting from public.workday_fetch_queue where kind = 'detail' and board_token = p_board_token and status in ('new', 'sent');
  return jsonb_build_object('kept_alive', v_known, 'queued', v_queued, 'waiting', v_waiting, 'details', v_details);
end $$;

-- Sends queued requests: never more than p_per_host at once to one employer host, and none to a host that answered
-- 429 in the last 20 minutes. Also queues the 12-hourly liveness check of every active Workday job.
create or replace function public.workday_fetch_dispatch(p_limit int default 60, p_per_host int default 4)
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  insert into public.workday_fetch_queue (kind, opportunity_id, url)
  select 'check', o.id, public.workday_cxs_url(o.source_board_token, o.application_url)
  from public.opportunities o
  where o.active and o.source_provider = 'workday'
    and (o.application_checked_at is null or o.application_checked_at < now() - interval '12 hours')
    and public.workday_cxs_url(o.source_board_token, o.application_url) is not null
    and not exists (select 1 from public.workday_fetch_queue q where q.kind = 'check' and q.opportunity_id = o.id and q.status in ('new', 'sent'))
  order by o.application_checked_at nulls first
  limit 300
  on conflict do nothing;

  -- requests that never got an answer
  update public.workday_fetch_queue set status = 'new', attempts = attempts + 1, next_try_at = now() + interval '20 minutes', updated_at = now()
  where status = 'sent' and sent_at < now() - interval '15 minutes';
  update public.workday_fetch_queue set status = 'failed', updated_at = now() where status = 'new' and attempts >= 5;

  for r in
    select s.id, s.url from (
      select q.id, q.url, q.kind, q.next_try_at,
             row_number() over (partition by q.host order by q.next_try_at, q.id) rn,
             (select count(*) from public.workday_fetch_queue f where f.host = q.host and f.status = 'sent') in_flight
      from public.workday_fetch_queue q
      where q.status = 'new' and q.next_try_at <= now()
        and not exists (select 1 from public.workday_fetch_queue b where b.host = q.host and b.http_status = 429 and b.updated_at > now() - interval '20 minutes')
    ) s
    where s.rn + s.in_flight <= p_per_host
    order by s.next_try_at, s.id
    limit p_limit
  loop
    update public.workday_fetch_queue
      set request_id = net.http_get(r.url, '{}'::jsonb,
            jsonb_build_object('Accept', 'application/json', 'Accept-Language', 'en-US', 'User-Agent', 'AldovraJobDiscovery/1.0 (+https://aldovra.com)'), 15000),
          status = 'sent', sent_at = now(), updated_at = now()
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Reads the answers. Checks: 200 = open, 404/410 or Workday's 403 "S22" = closed (job hidden), 429 = retry in ~2 hours.
-- Circuit breaker as in check-job-links: if more than 60% of 10+ answers look closed, close nothing this round.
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

  return jsonb_build_object('checks_live', c_live, 'checks_closed', c_closed, 'checks_other', c_other, 'circuit_breaker', v_trip,
    'details_fetched', c_fetched, 'details_gone', c_gone, 'retries', c_retry);
end $$;

revoke all on function public.workday_queue_postings(text, jsonb) from public, anon, authenticated;
revoke all on function public.workday_fetch_dispatch(int, int) from public, anon, authenticated;
revoke all on function public.workday_fetch_collect() from public, anon, authenticated;
grant execute on function public.workday_queue_postings(text, jsonb) to service_role;

select cron.schedule('aldovra-workday-fetch', '*/2 * * * *',
  $cron$ select public.workday_fetch_collect(); select public.workday_fetch_dispatch(60, 4); $cron$);
