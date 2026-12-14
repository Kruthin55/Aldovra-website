-- 14 Dec 2026: students opened jobs that said "The Job is no longer available" (EY) or "Sorry, this position has been
-- filled" (Capgemini). Those SuccessFactors boards keep filled jobs in their sitemaps and were never page-checked
-- (check-job-links treated them as feed-verified). check-job-links now page-checks them and hides a job at once when its
-- page says it is closed. This migration:
--   1. hides the 4 jobs found closed by a page check of every visible job today,
--   2. hides statuses that mean the page itself said closed (closed_page_marker) or returned 410,
--   3. stops showing Jooble jobs to students: Jooble answers every automated check with 403 and its "away" links lead
--      to third-party sites, so these jobs cannot be checked before a student opens them. They are still imported,
--      so removing the "IS DISTINCT FROM 'jooble'" line brings them back,
--   4. queues the SuccessFactors boards for a page check on the next check-job-links runs.

update public.opportunities
set active = false, application_check_status = 'closed_page_marker', application_checked_at = now()
where active and source_provider = 'official_careers'
  and source_external_id in (
    'https://careers.capgemini.com/job/Navi-Mumbai-Performance-Analyst/1461619633/',
    'https://careers.capgemini.com/job/Navi-Mumbai-Performance-Analyst/1461618033/',
    'https://careers.ey.com/ey/job/New-Delhi-Analyst-TAX-National-TAX-Indirect-Tax-Core-New-Delhi-Nati-110037/1455352533/',
    'https://careers.ey.com/ey/job/Ahmedabad-Analyst-Business-Consulting-Risk-AMI-CNS-Risk-Process-&amp;-Controls-Ahmedabad-GJ-380059/1461247833/'
  );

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
    AND NOT (source_provider = 'jooble' AND COALESCE(source_last_seen_at, created_at) < now() - interval '4 days')
    AND NOT (source_provider = ANY (ARRAY['workday', 'official_careers', 'jobicy', 'remoteok', 'himalayas', 'adzuna', 'jooble', 'amazon'])
      AND COALESCE(source_last_seen_at, created_at) < now() - interval '7 days');

alter view public.student_active_opportunities set (security_invoker = true);

update public.opportunities
set application_checked_at = null
where active and source_provider = 'official_careers' and application_check_status = 'feed_verified';

-- Follow-up (applied live as restore_wipro_hcl_feed_verified): Wipro and HCLTech answer check-job-links with 403, which
-- hid their open jobs for one run, so they stay feed-verified.
update public.opportunities
set application_check_status = 'feed_verified', application_checked_at = now(), application_check_failures = 0
where active and source_provider = 'official_careers' and source_board_token in ('wipro', 'hcltech')
  and application_check_status = 'blocked_or_auth_required_403';
