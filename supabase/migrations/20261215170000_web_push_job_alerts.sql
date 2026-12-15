-- Free phone notifications for new jobs (15 Dec 2026, founder: "Build it").
-- Browser web push: a student (or a visitor on the job pages) taps "Get job alerts", the browser gives a
-- push endpoint, we store it here. Every evening send-job-push sends an EMPTY push (no payload, so no
-- encryption is needed); the service worker /sw.js then asks push_today_message() what to show.
-- Only security-definer RPCs touch the table.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text,
  auth text,
  user_id uuid references auth.users(id) on delete cascade,
  src text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  fail_count int not null default 0,
  disabled_at timestamptz,
  disabled_reason text
);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
create index if not exists push_subscriptions_active_idx on public.push_subscriptions (created_at) where disabled_at is null;

-- Save or refresh a subscription. Endpoint must belong to a real browser push service.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text default null, p_auth text default null,
                                                        p_src text default null, p_user_agent text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  host text;
begin
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~ '^https://[^/]+/' then
    return jsonb_build_object('ok', false, 'error', 'bad_endpoint');
  end if;
  host := lower(substring(p_endpoint from '^https://([^/:]+)'));
  if not (host = 'fcm.googleapis.com' or host = 'updates.push.services.mozilla.com' or host = 'web.push.apple.com'
          or host like '%.push.apple.com' or host like '%.notify.windows.com' or host like '%.push.services.mozilla.com') then
    return jsonb_build_object('ok', false, 'error', 'unknown_push_service');
  end if;
  insert into public.push_subscriptions as ps (endpoint, p256dh, auth, user_id, src, user_agent)
  values (p_endpoint, left(p_p256dh, 200), left(p_auth, 100), auth.uid(), left(p_src, 60), left(p_user_agent, 300))
  on conflict (endpoint) do update
    set p256dh = coalesce(excluded.p256dh, ps.p256dh),
        auth = coalesce(excluded.auth, ps.auth),
        user_id = coalesce(auth.uid(), ps.user_id),
        disabled_at = null, disabled_reason = null, fail_count = 0;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns jsonb
language sql
security definer
set search_path to ''
as $$
  update public.push_subscriptions set disabled_at = now(), disabled_reason = 'user_off'
  where endpoint = p_endpoint and disabled_at is null;
  select jsonb_build_object('ok', true);
$$;

-- What the notification says. Public on purpose (the service worker calls it with the publishable key).
create or replace function public.push_today_message()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with fresh as (
    select company_name from public.student_active_opportunities
    where created_at > now() - interval '24 hours'
  ), top as (
    select company_name, count(*) n from fresh where coalesce(company_name, '') <> ''
    group by company_name order by count(*) desc, company_name limit 3
  )
  select jsonb_build_object(
    'count', (select count(*) from fresh),
    'title', case when (select count(*) from fresh) > 0
                  then (select count(*) from fresh)::text || ' new fresher jobs today'
                  else 'Fresher jobs on Aldovra' end,
    'body', case when (select count(*) from top) > 0
                 then (select string_agg(company_name, ', ' order by n desc, company_name) from top)
                      || ' and more. Checked today, apply on the company site.'
                 else 'Open today''s list of live fresher jobs.' end,
    'url', '/jobs/today/?src=push'
  );
$$;

-- For the sender only.
create or replace function public.push_targets(p_user uuid default null, p_limit int default 5000)
returns table (id uuid, endpoint text)
language sql
stable
security definer
set search_path to ''
as $$
  select s.id, s.endpoint from public.push_subscriptions s
  where s.disabled_at is null and (p_user is null or s.user_id = p_user)
  order by s.created_at
  limit greatest(1, least(p_limit, 20000));
$$;

-- p_results: [{"id": uuid, "status": int}]. 2xx = sent; 404/410 = gone; other = failure (5 in a row disables).
create or replace function public.push_mark_results(p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r jsonb; st int; n_ok int := 0; n_gone int := 0; n_fail int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) loop
    st := coalesce((r->>'status')::int, 0);
    if st between 200 and 299 then
      update public.push_subscriptions set last_sent_at = now(), fail_count = 0 where id = (r->>'id')::uuid; n_ok := n_ok + 1;
    elsif st in (404, 410) then
      update public.push_subscriptions set disabled_at = now(), disabled_reason = 'gone_' || st where id = (r->>'id')::uuid; n_gone := n_gone + 1;
    else
      update public.push_subscriptions set fail_count = fail_count + 1,
        disabled_at = case when fail_count + 1 >= 5 then now() end,
        disabled_reason = case when fail_count + 1 >= 5 then 'failed_' || st end
      where id = (r->>'id')::uuid; n_fail := n_fail + 1;
    end if;
  end loop;
  return jsonb_build_object('sent', n_ok, 'gone', n_gone, 'failed', n_fail);
end $$;

revoke all on function public.save_push_subscription(text, text, text, text, text) from public;
revoke all on function public.remove_push_subscription(text) from public;
revoke all on function public.push_today_message() from public;
revoke all on function public.push_targets(uuid, int) from public, anon, authenticated;
revoke all on function public.push_mark_results(jsonb) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, text, text) to anon, authenticated;
grant execute on function public.remove_push_subscription(text) to anon, authenticated;
grant execute on function public.push_today_message() to anon, authenticated;
grant execute on function public.push_targets(uuid, int), public.push_mark_results(jsonb) to service_role;

-- Every evening at 18:33 IST (13:03 UTC), when students are free.
select cron.unschedule('aldovra-job-push') where exists (select 1 from cron.job where jobname = 'aldovra-job-push');
select cron.schedule('aldovra-job-push', '3 13 * * *', $cron$
  select net.http_post(
    url := 'https://lgefwfrjzweayfxahogs.supabase.co/functions/v1/send-job-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aldovra_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
$cron$);
