-- 2 Dec 2026: the exam no longer needs a YouTube environment video (students stopped at that step).
-- Proctoring = screen sharing + screenshots only. A certificate now needs:
--   report eligible/verified with 75%+  AND  admin review of the exam recording
--   (assessment_request_details.verification_status = 'verified').
-- Admin reviews passed exams in Admin -> Exam reviews (admin_exam_review_queue / admin_review_exam).

create or replace function public.sync_certificate_for_report(p_report_id bigint)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r record;
  best record;
begin
  select ar.id, ar.user_id, a.skill_id
    into r
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
  join public.assessments a on a.id = s.assessment_id
  where ar.id = p_report_id;
  if not found or r.skill_id is null then
    return;
  end if;

  select ar.id, ar.percentage, s.assessment_id
    into best
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
  join public.assessments a on a.id = s.assessment_id
  join public.assessment_request_details d
    on d.request_id::text = s.request_id::text and d.verification_status = 'verified'
  where ar.user_id = r.user_id and a.skill_id = r.skill_id
    and ar.verification_status in ('eligible', 'verified') and ar.percentage >= 75
  order by ar.percentage desc, ar.created_at asc
  limit 1;

  if found then
    insert into public.skill_certificates (code, user_id, skill_id, assessment_id, report_id, score)
    values (public.new_certificate_code(), r.user_id, r.skill_id, best.assessment_id, best.id, round(best.percentage, 2))
    on conflict (user_id, skill_id) do update
      set score = excluded.score,
          report_id = excluded.report_id,
          assessment_id = excluded.assessment_id,
          revoked_at = null,
          updated_at = now()
      where public.skill_certificates.score is distinct from excluded.score
         or public.skill_certificates.report_id is distinct from excluded.report_id
         or public.skill_certificates.revoked_at is not null;
  else
    update public.skill_certificates
       set revoked_at = now(), updated_at = now()
     where user_id = r.user_id and skill_id = r.skill_id and revoked_at is null;
  end if;
end;
$function$;

-- "environment_reviewed" now means: the exam recording was reviewed and approved by Aldovra.
create or replace function public.certificate_proof(p_certificate_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  select jsonb_build_object(
    'questions', r.total_questions,
    'minutes', case when s.expires_at is not null and s.started_at is not null
                    then round(extract(epoch from (s.expires_at - s.started_at)) / 60)::int end,
    'proctored', (e.id is not null and (coalesce(e.snapshot_count, 0) > 0 or e.camera_path is not null or e.audio_path is not null)),
    'environment_reviewed', (coalesce(d.verification_status, '') = 'verified'),
    'integrity_events', (select count(*)::int from public.assessment_monitor_events m
                          where m.session_id = r.session_id
                            and m.event_type in ('tab_hidden','window_blur','fullscreen_exit','screen_share_stopped','blocked_shortcut'))
  )
  from public.skill_certificates c
  left join public.assessment_reports r on r.id = c.report_id
  left join public.assessment_sessions s on s.id = r.session_id
  left join public.assessment_evidence e on e.session_id = r.session_id
  left join public.assessment_request_details d on d.request_id::text = s.request_id
  where c.id = p_certificate_id
  limit 1;
$function$;
revoke all on function public.certificate_proof(uuid) from public, anon, authenticated;

-- Passed exams waiting for (or done with) admin review.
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
           coalesce(s.skill_name, a.title, 'Skill test') as skill,
           round(ar.percentage, 1) as score, ar.score as correct, ar.total_questions,
           coalesce(s.submitted_at, ar.created_at) as submitted_at,
           coalesce(d.verification_status, 'pending') as review_status,
           d.admin_notes,
           (coalesce(d.verification_status, 'pending') not in ('verified','rejected','not_verified','reattempt_required')) as pending,
           e.snapshot_count, e.timeline_path,
           (select count(*)::int from public.assessment_monitor_events m
             where m.session_id = s.id
               and m.event_type in ('tab_hidden','window_blur','fullscreen_exit','screen_share_stopped','blocked_shortcut')) as integrity_events
    from public.assessment_reports ar
    join public.assessment_sessions s on s.id = ar.session_id
    left join public.assessments a on a.id = s.assessment_id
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

create or replace function public.admin_review_exam(p_report_id bigint, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r record;
  v_status text;
  v_msg text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform public.assert_aldovra_admin();
  select ar.id, ar.user_id, ar.percentage, s.request_id, s.skill_name, a.skill_id
    into r
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
  left join public.assessments a on a.id = s.assessment_id
  where ar.id = p_report_id;
  if not found then raise exception 'REPORT_NOT_FOUND'; end if;
  if p_approve and coalesce(r.percentage, 0) < 75 then raise exception 'BELOW_75'; end if;
  if not p_approve and v_note is null then raise exception 'NOTE_REQUIRED'; end if;

  if p_approve then
    v_status := 'eligible';
    v_msg := 'Your exam recording was reviewed and your skill is verified by Aldovra.';
  else
    v_status := 'reattempt_required';
    v_msg := 'Your exam was not approved: ' || v_note;
  end if;

  update public.assessment_reports
     set verification_status = v_status, result_message = v_msg
   where id = r.id;

  if p_approve and r.skill_id is not null then
    insert into public.student_skills (user_id, skill_id, status)
    values (r.user_id, r.skill_id, 'verified')
    on conflict (user_id, skill_id) do update set status = 'verified';
  end if;

  update public.assessment_request_details
     set verification_status = case when p_approve then 'verified' else 'rejected' end,
         admin_notes = coalesce(v_note, admin_notes),
         updated_at = now()
   where request_id::text = r.request_id;

  -- the request_details trigger normally does this; run it again in case no details row exists
  perform public.sync_certificate_for_report(r.id);

  insert into public.notifications (user_id, title, message, type, is_read)
  values (r.user_id,
          case when p_approve then 'Skill verified: ' || coalesce(r.skill_name, 'your test') else 'Exam not approved' end,
          v_msg, 'assessment', false);

  return jsonb_build_object('ok', true, 'status', v_status);
end;
$function$;
revoke all on function public.admin_review_exam(bigint, boolean, text) from public, anon;
grant execute on function public.admin_review_exam(bigint, boolean, text) to authenticated;

-- Overview KPI: "pending_video_reviews" now counts passed exams waiting for review; revenue counts every provider.
create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  today_ist timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  res jsonb;
begin
  perform public.assert_aldovra_admin();
  select jsonb_build_object(
    'students_total', (select count(*) from public.profiles where coalesce(role, 'student') = 'student'),
    'students_7d', (select count(*) from public.profiles where coalesce(role, 'student') = 'student' and created_at > now() - interval '7 days'),
    'exams_today', (select count(*) from public.assessment_reports where created_at >= today_ist),
    'exams_7d', (select count(*) from public.assessment_reports where created_at > now() - interval '7 days'),
    'pass_rate_30d', (select round(100.0 * count(*) filter (where percentage >= 75) / nullif(count(*), 0), 1)
                        from public.assessment_reports where created_at > now() - interval '30 days'),
    'pending_video_reviews', (
      select count(*)
      from public.assessment_reports ar
      join public.assessment_sessions s on s.id = ar.session_id
      left join public.assessment_request_details d on d.request_id::text = s.request_id::text
      where ar.percentage >= 75 and coalesce(ar.evaluation_status, 'completed') = 'completed'
        and coalesce(d.verification_status, 'pending') not in ('verified', 'rejected', 'not_verified', 'reattempt_required')),
    'certificates_active', (select count(*) from public.skill_certificates where revoked_at is null),
    'certificates_30d', (select count(*) from public.skill_certificates where revoked_at is null and issued_at > now() - interval '30 days'),
    'public_profiles', (select count(*) from public.public_profiles where is_public),
    'revenue_total', (select coalesce(sum(amount), 0) from public.assessment_payments where status = 'paid'),
    'revenue_30d', (select coalesce(sum(amount), 0) from public.assessment_payments where status = 'paid' and coalesce(paid_at, created_at) > now() - interval '30 days'),
    'payments_open', (select count(*) from public.assessment_payments where status in ('created', 'pending')),
    'payments_live', coalesce((select (value #>> '{}')::boolean from public.platform_settings where key = 'reattempt_payments_live'), false),
    'jobs_visible', (public.job_pipeline_health() ->> 'student_visible_jobs')::int,
    'daily', (
      select jsonb_agg(jsonb_build_object(
        'day', to_char(d, 'YYYY-MM-DD'),
        'signups', (select count(*) from public.profiles p where coalesce(p.role, 'student') = 'student'
                     and p.created_at >= d::timestamp at time zone 'Asia/Kolkata' and p.created_at < (d + 1)::timestamp at time zone 'Asia/Kolkata'),
        'exams', (select count(*) from public.assessment_reports r
                   where r.created_at >= d::timestamp at time zone 'Asia/Kolkata' and r.created_at < (d + 1)::timestamp at time zone 'Asia/Kolkata'),
        'certificates', (select count(*) from public.skill_certificates c
                   where c.issued_at >= d::timestamp at time zone 'Asia/Kolkata' and c.issued_at < (d + 1)::timestamp at time zone 'Asia/Kolkata'))
        order by d)
      from generate_series((now() at time zone 'Asia/Kolkata')::date - 13, (now() at time zone 'Asia/Kolkata')::date, interval '1 day') g(d0),
           lateral (select g.d0::date as d) x)
  ) into res;
  return res;
end;
$function$;
