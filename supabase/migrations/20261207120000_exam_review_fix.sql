-- 7 Dec 2026 fix (founder: Approve / Reject in Admin -> Exam reviews changed nothing for students).
-- Cause: most requests have no assessment_request_details row, so admin_review_exam's UPDATE hit 0 rows:
-- no certificate (sync_certificate_for_report needs details.verification_status = 'verified') and the queue
-- kept showing the exam as waiting. Now the review UPSERTs the details row; the queue also reads the
-- report's own decision and shows the real skill name instead of "Aldovra Skill Assessment".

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
  v_skill text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_cert text;
begin
  perform public.assert_aldovra_admin();
  select ar.id, ar.user_id, ar.percentage, s.request_id, a.skill_id,
         coalesce(sk.name, regexp_replace(a.title, '\s+(Fundamentals\s+)?Assessment$', '', 'i'), s.skill_name) as skill
    into r
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
  left join public.assessments a on a.id = s.assessment_id
  left join public.skills sk on sk.id = a.skill_id
  where ar.id = p_report_id;
  if not found then raise exception 'REPORT_NOT_FOUND'; end if;
  if p_approve and coalesce(r.percentage, 0) < 75 then raise exception 'BELOW_75'; end if;
  if not p_approve and v_note is null then raise exception 'NOTE_REQUIRED'; end if;
  v_skill := coalesce(r.skill, 'your skill');

  if p_approve then
    v_status := 'eligible';
    v_msg := 'Your ' || v_skill || ' exam was reviewed and approved. Your skill is now verified by Aldovra.';
  else
    v_status := 'reattempt_required';
    v_msg := 'Your ' || v_skill || ' exam was not approved: ' || v_note;
  end if;

  update public.assessment_reports
     set verification_status = v_status, result_message = v_msg
   where id = r.id;

  if p_approve and r.skill_id is not null then
    insert into public.student_skills (user_id, skill_id, status)
    values (r.user_id, r.skill_id, 'verified')
    on conflict (user_id, skill_id) do update set status = 'verified';
  end if;

  if r.request_id ~ '^\d+$' and exists (select 1 from public.assessment_requests q where q.id = r.request_id::bigint) then
    insert into public.assessment_request_details (request_id, score, verification_status, admin_notes, updated_at)
    values (r.request_id::bigint, round(r.percentage)::int,
            case when p_approve then 'verified' else 'rejected' end, v_note, now())
    on conflict (request_id) do update
      set verification_status = excluded.verification_status,
          admin_notes = coalesce(excluded.admin_notes, public.assessment_request_details.admin_notes),
          score = coalesce(public.assessment_request_details.score, excluded.score),
          updated_at = now();
  end if;

  perform public.sync_certificate_for_report(r.id);
  select c.code into v_cert from public.skill_certificates c
   where c.user_id = r.user_id and c.skill_id = r.skill_id and c.revoked_at is null;

  insert into public.notifications (user_id, title, message, type, is_read)
  values (r.user_id,
          case when p_approve then 'Verified: ' || v_skill else 'Exam not approved: ' || v_skill end,
          v_msg || case when v_cert is not null then ' Certificate: aldovra.com/cert/?' || v_cert else '' end,
          case when p_approve then 'certificate' else 'assessment' end, false);

  return jsonb_build_object('ok', true, 'status', v_status, 'certificate', v_cert);
end;
$function$;
revoke all on function public.admin_review_exam(bigint, boolean, text) from public, anon;
grant execute on function public.admin_review_exam(bigint, boolean, text) to authenticated;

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

-- Backfill the two decisions already taken on 5–7 Dec 2026 that never reached the details table:
-- report 17 (approved, 100%) and report 5 (rejected, note "copy").
insert into public.assessment_request_details (request_id, score, verification_status, admin_notes, updated_at)
select s.request_id::bigint, round(ar.percentage)::int,
       case when ar.verification_status = 'eligible' then 'verified' else 'rejected' end,
       case when ar.verification_status = 'reattempt_required' then regexp_replace(ar.result_message, '^Your exam was not approved: ', '') end,
       now()
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
 where ar.id in (17, 5) and s.request_id ~ '^\d+$'
   and exists (select 1 from public.assessment_requests q where q.id = s.request_id::bigint)
on conflict (request_id) do update
  set verification_status = excluded.verification_status,
      admin_notes = coalesce(excluded.admin_notes, public.assessment_request_details.admin_notes),
      updated_at = now();
select public.sync_certificate_for_report(17);
