-- 14 Dec 2026: Kruthin's screen recording: a Cognizant job page opens fine, but its "Apply now" button goes to
-- talent.cognizant.com, which answered his phone with "403 Forbidden" on two different jobs (from the database the same
-- links load, so the refusal is on Cognizant's side and can't be checked from here). Students can't apply, so Cognizant
-- jobs are hidden. They are still imported: drop the "= 'cognizant'" line to bring them back.
create or replace view public.student_active_opportunities as
 SELECT id, title, company_name, location, work_mode, employment_type, description, experience_level, salary_text,
    application_url, active, created_at, source_provider, source_external_id, source_url, source_last_seen_at,
    source_board_token, application_checked_at, application_check_status, application_check_failures, posting_date,
    expires_at, first_seen_at, COALESCE(description_feed, description) AS description_feed
   FROM opportunities o
  WHERE active = true AND fresher_ok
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
