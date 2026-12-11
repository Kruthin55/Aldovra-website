-- 11 Dec 2026 (founder: we do not know the student's email in Exam reviews; wants to email from the review itself).
-- admin_exam_review_queue now returns the student's email + how many mails we sent for that exam.
-- admin_mail_log records every mail sent from Admin (edge function send-review-email, service role only).

create table if not exists public.admin_mail_log (
  id bigint generated always as identity primary key,
  report_id bigint,
  user_id uuid,
  to_email text not null,
  subject text not null,
  has_attachment boolean not null default false,
  sent_by uuid,
  sent_at timestamptz not null default now()
);
alter table public.admin_mail_log enable row level security;
revoke all on public.admin_mail_log from anon, authenticated;
create index if not exists admin_mail_log_report_idx on public.admin_mail_log (report_id);

create or replace function public.admin_exam_review_queue(p_status text default 'pending')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare res jsonb;
begin
  perform public.assert_aldovra_admin();
  select coalesce(jsonb_agg(x order by x.pending desc, x.submitted_at desc), '[]'::jsonb) into res
  from (
    select ar.id as report_id, s.request_id, s.id as session_id, ar.user_id,
           coalesce(p.full_name, 'Student') as student_name,
           (select u.email from auth.users u where u.id = ar.user_id) as email,
           (select max(l.sent_at) from public.admin_mail_log l where l.report_id = ar.id) as last_mailed_at,
           (select count(*)::int from public.admin_mail_log l where l.report_id = ar.id) as mails_sent,
           coalesce(sk.name, regexp_replace(a.title, '\s+(Fundamentals\s+)?Assessment$', '', 'i'), s.skill_name, 'Skill test') as skill,
           round(ar.percentage, 1) as score, ar.score as correct, ar.total_questions,
           coalesce(s.submitted_at, ar.created_at) as submitted_at,
           case when d.verification_status in ('verified','rejected') then d.verification_status
                when ar.verification_status = 'reattempt_required' then 'rejected'
                else 'pending' end as review_status,
           coalesce(d.admin_notes, case when ar.verification_status = 'reattempt_required' then ar.result_message end) as admin_notes,
           (coalesce(d.verification_status, '') not in ('verified','rejected','not_verified','reattempt_required')
             and ar.verification_status <> 'reattempt_required') as pending,
           (select c.code from public.skill_certificates c where c.report_id = ar.id and c.revoked_at is null limit 1) as certificate,
           e.snapshot_count, e.timeline_path,
           (select count(*)::int from public.assessment_monitor_events m
             where m.session_id = s.id
               and m.event_type in ('tab_hidden','window_blur','fullscreen_exit','screen_share_stopped','blocked_shortcut')) as integrity_events
    from public.assessment_reports ar
    join public.assessment_sessions s on s.id = ar.session_id
    left join public.assessments a on a.id = s.assessment_id
    left join public.skills sk on sk.id = a.skill_id
    left join public.profiles p on p.id = ar.user_id
    left join public.assessment_request_details d on d.request_id::text = s.request_id
    left join public.assessment_evidence e on e.session_id = s.id
    where ar.percentage >= 75
      and coalesce(ar.evaluation_status, 'completed') = 'completed'
  ) x
  where p_status = 'all' or (p_status = 'pending' and x.pending) or (p_status = 'done' and not x.pending);
  return res;
end;
$function$;
revoke all on function public.admin_exam_review_queue(text) from public, anon;
grant execute on function public.admin_exam_review_queue(text) to authenticated;

