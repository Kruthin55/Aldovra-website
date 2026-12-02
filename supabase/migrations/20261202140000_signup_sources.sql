-- 2 Dec 2026: where do students come from? First-touch referrer/UTM (captured in the browser on the
-- first public page) + a one-tap "How did you find Aldovra?" answer on the dashboard. One row per student.

create table if not exists public.signup_sources (
  user_id uuid primary key default auth.uid() references auth.users(id) on update cascade on delete cascade,
  answer text check (answer is null or char_length(answer) <= 40),
  referrer text check (referrer is null or char_length(referrer) <= 300),
  utm_source text check (utm_source is null or char_length(utm_source) <= 80),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 80),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 120),
  landing text check (landing is null or char_length(landing) <= 300),
  device text check (device is null or char_length(device) <= 20),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
alter table public.signup_sources enable row level security;
revoke all on public.signup_sources from anon, authenticated;
grant select, insert on public.signup_sources to authenticated;
grant update (answer, answered_at) on public.signup_sources to authenticated;
create policy "Own source read" on public.signup_sources for select to authenticated using (user_id = (select auth.uid()));
create policy "Own source insert" on public.signup_sources for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Own source update" on public.signup_sources for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.admin_signup_sources(p_days int default 30)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare res jsonb;
begin
  perform public.assert_aldovra_admin();
  with base as (
    select s.*, p.created_at as signed_up
      from public.profiles p
      left join public.signup_sources s on s.user_id = p.id
     where coalesce(p.role, 'student') = 'student'
       and p.created_at > now() - make_interval(days => greatest(1, least(p_days, 365)))
  )
  select jsonb_build_object(
    'students', (select count(*) from base),
    'answered', (select count(*) from base where answer is not null),
    'by_answer', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc) from
                  (select coalesce(answer, 'Not answered') k, count(*) n from base group by 1) a), '[]'::jsonb),
    'by_referrer', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc) from
                  (select coalesce(nullif(substring(referrer from '^https?://(?:www\.)?([^/:]+)'), ''), case when user_id is null then 'Unknown (before tracking)' else 'Direct / app' end) k,
                          count(*) n from base group by 1) r), '[]'::jsonb),
    'by_utm', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc) from
                  (select utm_source || coalesce(' / ' || utm_campaign, '') k, count(*) n from base where utm_source is not null group by 1) u), '[]'::jsonb),
    'by_device', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc) from
                  (select coalesce(device, 'unknown') k, count(*) n from base where user_id is not null group by 1) d), '[]'::jsonb)
  ) into res;
  return res;
end;
$function$;
revoke all on function public.admin_signup_sources(int) from public, anon;
grant execute on function public.admin_signup_sources(int) to authenticated;
