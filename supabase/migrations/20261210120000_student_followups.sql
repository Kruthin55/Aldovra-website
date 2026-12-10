-- Admin "Follow-ups" tab (10 Dec 2026, founder: nudge registered students who stopped half way).
-- One row per student with their stage, so the admin can send a personal email for that stage.
create table if not exists public.student_nudges (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  stage text not null,
  sent_at timestamptz not null default now()
);
alter table public.student_nudges enable row level security;
revoke all on public.student_nudges from anon, authenticated;

create or replace function public.admin_student_followups()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare res jsonb; proof jsonb;
begin
  perform public.assert_aldovra_admin();
  select jsonb_build_object(
    'verified_students', (select count(distinct user_id) from public.skill_certificates where revoked_at is null),
    'certificates', (select count(*) from public.skill_certificates where revoked_at is null),
    'tests_taken', (select count(*) from public.assessment_reports),
    'live_jobs', (select count(*) from public.student_active_opportunities)
  ) into proof;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb) into res from (
    select u.id as user_id, u.email, u.created_at, u.last_sign_in_at,
      coalesce(p.full_name, u.raw_user_meta_data->>'full_name', '') as full_name,
      p.college, p.city, p.career_track, coalesce(p.profile_completion, 0) as profile_completion,
      (select r.status from public.student_resumes r where r.user_id = u.id and coalesce(r.status,'') <> 'deleted' order by r.uploaded_at desc limit 1) as resume_status,
      (select count(*) from public.assessment_requests q where q.user_id = u.id and q.status = 'approved') as tests_ready,
      (select count(*) from public.assessment_requests q where q.user_id = u.id) as tests_found,
      (select count(*) from public.assessment_reports ar where ar.user_id = u.id) as tests_taken,
      (select max(ar.percentage) from public.assessment_reports ar where ar.user_id = u.id) as best_score,
      (select count(*) from public.skill_certificates c where c.user_id = u.id and c.revoked_at is null) as certificates,
      (select max(n.sent_at) from public.student_nudges n where n.user_id = u.id) as last_nudged_at
    from auth.users u
    left join public.profiles p on p.id = u.id
    where coalesce(p.role, 'student') not in ('recruiter', 'admin', 'super_admin')
      and not exists (select 1 from public.admin_users a where a.user_id = u.id)
      and u.email_confirmed_at is not null
  ) t;
  return jsonb_build_object('proof', proof, 'students', res);
end $$;
revoke all on function public.admin_student_followups() from public, anon;
grant execute on function public.admin_student_followups() to authenticated;

create or replace function public.admin_mark_nudged(p_user uuid, p_stage text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.assert_aldovra_admin();
  insert into public.student_nudges (user_id, stage) values (p_user, left(coalesce(p_stage, ''), 40));
end $$;
revoke all on function public.admin_mark_nudged(uuid, text) from public, anon;
grant execute on function public.admin_mark_nudged(uuid, text) to authenticated;
