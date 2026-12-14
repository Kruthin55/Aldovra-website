-- 14 Dec 2026 (Kruthin chose "Hide on report"): some breakages only show on a student's phone (Cognizant's apply page
-- answered his phone 403 while the same link loads from the server), so a student's report now hides the job for every
-- student until an admin looks at it. Reports of type closed, already-filled, broken-link or application-form-blocked
-- hide the job while the report is open, reviewing or resolved; "Dismiss" in admin.html brings the job back.
-- "wrong-details" reports don't hide anything. The flag lives on opportunities (set by a security-definer trigger)
-- because students can only read their own reports, so the security_invoker view can't look at the reports table.

alter table public.opportunities add column if not exists student_report_hidden_at timestamptz;

create or replace function public.sync_student_report_hidden()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_opp uuid := coalesce(new.opportunity_id, old.opportunity_id);
  v_hide boolean;
begin
  select exists (
    select 1 from public.job_application_issue_reports r
    where r.opportunity_id = v_opp
      and r.issue_type in ('closed', 'already-filled', 'broken-link', 'application-form-blocked')
      and r.status in ('open', 'reviewing', 'resolved')
  ) into v_hide;
  update public.opportunities
  set student_report_hidden_at = case when v_hide then coalesce(student_report_hidden_at, now()) else null end
  where id = v_opp
    and (student_report_hidden_at is null) = v_hide;
  return null;
end;
$function$;

revoke all on function public.sync_student_report_hidden() from public, anon, authenticated;

drop trigger if exists trg_student_report_hidden on public.job_application_issue_reports;
create trigger trg_student_report_hidden
after insert or update of status, issue_type or delete on public.job_application_issue_reports
for each row execute function public.sync_student_report_hidden();

create or replace view public.student_active_opportunities as
 SELECT id, title, company_name, location, work_mode, employment_type, description, experience_level, salary_text,
    application_url, active, created_at, source_provider, source_external_id, source_url, source_last_seen_at,
    source_board_token, application_checked_at, application_check_status, application_check_failures, posting_date,
    expires_at, first_seen_at, COALESCE(description_feed, description) AS description_feed
   FROM opportunities o
  WHERE active = true AND fresher_ok
    AND student_report_hidden_at IS NULL
    AND lower(COALESCE(application_check_status, '')) <> ALL (ARRAY['suspect_http_404', 'suspect_http_410', 'dead', 'closed',
      'closed_page_marker', 'expired', 'broken', 'failed', 'blocked_or_auth_required_403'])
    AND (expires_at IS NULL OR expires_at > now())
    AND (posting_date IS NULL OR posting_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date)
    AND COALESCE(posting_date, (created_at AT TIME ZONE 'Asia/Kolkata')::date) >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - 29)
    AND source_provider IS DISTINCT FROM 'jooble'
    AND NOT (COALESCE(source_provider, '') = 'official_careers' AND COALESCE(source_board_token, '') = 'cognizant')
    AND NOT (source_provider = 'jooble' AND COALESCE(source_last_seen_at, created_at) < now() - interval '4 days')
    AND NOT (source_provider = ANY (ARRAY['workday', 'official_careers', 'jobicy', 'remoteok', 'himalayas', 'adzuna', 'jooble', 'amazon'])
      AND COALESCE(source_last_seen_at, created_at) < now() - interval '7 days');

alter view public.student_active_opportunities set (security_invoker = true);
