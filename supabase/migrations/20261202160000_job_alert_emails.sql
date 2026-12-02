-- 2 Dec 2026: daily job-alert emails (opt-in). 5 newest live fresher jobs matched to the student's resume
-- skills / career track, sent each morning by edge function send-job-alerts through the Brevo API
-- (free plan: 300 emails/day, shared with auth emails, so the function sends at most 200 a day).
-- Without the Supabase secret BREVO_API_KEY the function does nothing.

create table if not exists public.job_alert_prefs (
  user_id uuid primary key default auth.uid() references auth.users(id) on update cascade on delete cascade,
  enabled boolean not null default true,
  unsub_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_sent_at timestamptz,
  sent_count int not null default 0,
  last_job_ids uuid[] not null default '{}'
);
create unique index if not exists job_alert_prefs_token_idx on public.job_alert_prefs (unsub_token);
alter table public.job_alert_prefs enable row level security;
revoke all on public.job_alert_prefs from anon, authenticated;
grant select (user_id, enabled, created_at, last_sent_at, sent_count) on public.job_alert_prefs to authenticated;
create policy "Own alert prefs" on public.job_alert_prefs for select to authenticated using (user_id = (select auth.uid()));

-- the only way students change it
create or replace function public.set_job_alerts(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into public.job_alert_prefs (user_id, enabled) values (v_uid, coalesce(p_enabled, false))
  on conflict (user_id) do update set enabled = excluded.enabled, updated_at = now();
  return jsonb_build_object('enabled', coalesce(p_enabled, false));
end $$;
revoke all on function public.set_job_alerts(boolean) from public, anon;
grant execute on function public.set_job_alerts(boolean) to authenticated;

-- unsubscribe link (no sign-in needed), called by edge function job-alert-unsubscribe
create or replace function public.job_alert_unsubscribe(p_token uuid)
returns boolean language plpgsql security definer set search_path to '' as $$
begin
  update public.job_alert_prefs set enabled = false, updated_at = now() where unsub_token = p_token;
  return found;
end $$;
revoke all on function public.job_alert_unsubscribe(uuid) from public, anon, authenticated;

-- who gets an email today + their 5 jobs (service role only)
create or replace function public.job_alert_batch(p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare res jsonb;
begin
  with jobs as (
    select o.id, o.title, o.company_name, o.location, o.application_url, o.source_url,
           coalesce(o.posting_date, o.created_at::date) as posted,
           lower(o.title) as lt, lower(coalesce(o.description_feed, '')) as ld
      from public.student_active_opportunities o
     where coalesce(o.posting_date, o.created_at::date) >= (now() at time zone 'Asia/Kolkata')::date - 3
       and (o.location is null or o.location ~* '(india|remote|bengal|bangalore|hyderabad|chennai|pune|mumbai|delhi|gurgaon|gurugram|noida|kolkata|ahmedabad|kochi|coimbatore|jaipur|indore|chandigarh|trivandrum|thiruvananthapuram|mysore|nagpur|vizag|visakhapatnam|vadodara|lucknow|bhubaneswar|mohali)')
  ), people as (
    select p.user_id, p.unsub_token, p.last_job_ids, u.email,
           coalesce(nullif(split_part(pr.full_name, ' ', 1), ''), 'there') as first_name,
           lower(coalesce(pr.career_track, '')) as track,
           (select array_agg(distinct lower(btrim(k))) from (
              select jsonb_array_elements_text(coalesce(r.parsed_data -> 'skills', '[]'::jsonb)) k
              union all select jsonb_array_elements_text(coalesce(r.parsed_data -> 'programming_languages', '[]'::jsonb))
              union all select jsonb_array_elements_text(coalesce(r.parsed_data -> 'tools', '[]'::jsonb))
              union all select jsonb_array_elements_text(coalesce(r.parsed_data -> 'technologies', '[]'::jsonb))
            ) kk where char_length(btrim(k)) between 3 and 30) as kw
      from public.job_alert_prefs p
      join auth.users u on u.id = p.user_id
      left join public.profiles pr on pr.id = p.user_id
      left join lateral (select parsed_data from public.student_resumes s
                          where s.user_id = p.user_id and s.parsed_data is not null and coalesce(s.status, '') <> 'deleted'
                          order by s.uploaded_at desc nulls last limit 1) r on true
     where p.enabled and u.email is not null and u.email_confirmed_at is not null
       and (p.last_sent_at is null or p.last_sent_at < now() - interval '20 hours')
     order by p.last_sent_at nulls first
     limit greatest(1, least(p_limit, 250))
  ), scored as (
    select pe.user_id, j.*,
           (select count(*) from unnest(coalesce(pe.kw, '{}'::text[])) k where position(k in j.lt) > 0) * 3
         + (select count(*) from unnest(coalesce(pe.kw, '{}'::text[])) k where position(k in j.ld) > 0)
         + case when pe.track <> '' and pe.track !~ 'not sure' and position(split_part(pe.track, ' ', 1) in j.lt) > 0 then 4 else 0 end as score,
           row_number() over (partition by pe.user_id, lower(j.company_name) order by j.posted desc) as per_co
      from people pe cross join jobs j
     where not (j.id = any(pe.last_job_ids))
  ), top5 as (
    select user_id, jsonb_agg(jsonb_build_object('id', id, 'title', title, 'company', company_name, 'location', location,
                     'url', coalesce(application_url, source_url), 'posted', posted, 'match', score > 0) order by score desc, posted desc) as jobs,
           array_agg(id) as ids
      from (select s.*, row_number() over (partition by s.user_id order by s.score desc, s.posted desc, s.id) rn
              from scored s where s.per_co = 1) x
     where rn <= 5
     group by user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', pe.user_id, 'email', pe.email, 'name', pe.first_name,
           'token', pe.unsub_token, 'jobs', t.jobs, 'ids', to_jsonb(t.ids))), '[]'::jsonb)
    into res
    from people pe join top5 t on t.user_id = pe.user_id;
  return res;
end $$;
revoke all on function public.job_alert_batch(int) from public, anon, authenticated;

create or replace function public.job_alert_mark_sent(p_user uuid, p_ids uuid[])
returns void language sql security definer set search_path to '' as $$
  update public.job_alert_prefs
     set last_sent_at = now(), sent_count = sent_count + 1,
         last_job_ids = (coalesce(p_ids, '{}') || last_job_ids)[1:60]
   where user_id = p_user;
$$;
revoke all on function public.job_alert_mark_sent(uuid, uuid[]) from public, anon, authenticated;

-- cron: every morning 08:07 IST (02:37 UTC), same cron-secret pattern as the other jobs
select cron.schedule('aldovra-job-alerts', '37 2 * * *', $cron$
  select net.http_post(
    url := 'https://lgefwfrjzweayfxahogs.supabase.co/functions/v1/send-job-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aldovra_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$cron$);

grant execute on function public.job_alert_batch(int), public.job_alert_mark_sent(uuid, uuid[]), public.job_alert_unsubscribe(uuid) to service_role;
