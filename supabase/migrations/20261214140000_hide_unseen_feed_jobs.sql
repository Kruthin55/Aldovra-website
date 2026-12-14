-- 14 Dec 2026: students no longer see feed jobs the source stopped listing.
-- Jooble rows are short snippets that cannot be link-checked (Jooble pages answer 403 to bots), so a Jooble row not
-- returned by the Jooble API for 4 days is hidden. Other feed providers are hidden once unseen for 7 days, the same rule
-- refresh_job_freshness() uses to retire them; before this, rows a student had tracked stayed visible (tracked rows
-- stay active so the tracker keeps working, they are only hidden from the job list).
-- Rollback: re-create the view without the two "not (...)" conditions.
create or replace view public.student_active_opportunities as
 SELECT id,
    title,
    company_name,
    location,
    work_mode,
    employment_type,
    description,
    experience_level,
    salary_text,
    application_url,
    active,
    created_at,
    source_provider,
    source_external_id,
    source_url,
    source_last_seen_at,
    source_board_token,
    application_checked_at,
    application_check_status,
    application_check_failures,
    posting_date,
    expires_at,
    first_seen_at,
    COALESCE(description_feed, description) AS description_feed
   FROM opportunities o
  WHERE active = true AND fresher_ok
    AND (lower(COALESCE(application_check_status, ''::text)) <> ALL (ARRAY['suspect_http_404'::text, 'dead'::text, 'closed'::text, 'expired'::text, 'broken'::text, 'failed'::text, 'blocked_or_auth_required_403'::text]))
    AND (expires_at IS NULL OR expires_at > now())
    AND (posting_date IS NULL OR posting_date <= (now() AT TIME ZONE 'Asia/Kolkata'::text)::date)
    AND COALESCE(posting_date, (created_at AT TIME ZONE 'Asia/Kolkata'::text)::date) >= ((now() AT TIME ZONE 'Asia/Kolkata'::text)::date - 29)
    AND NOT (source_provider = 'jooble' AND COALESCE(source_last_seen_at, created_at) < now() - interval '4 days')
    AND NOT (source_provider IN ('workday', 'official_careers', 'jobicy', 'remoteok', 'himalayas', 'adzuna', 'jooble', 'amazon')
             AND COALESCE(source_last_seen_at, created_at) < now() - interval '7 days');

alter view public.student_active_opportunities set (security_invoker = true);
