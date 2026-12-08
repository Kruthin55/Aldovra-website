-- Storage: closed jobs in opportunities_archive kept their full description (~5 KB each, ~1,100 rows a week,
-- 34 MB by 8 Dec 2026, on a 500 MB free database). After 14 days the description text is no longer needed
-- (nothing reads it), so it is trimmed; title, company, links and dates stay for history and de-duplication.
create or replace function public.trim_job_archive()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare n int;
begin
  update public.opportunities_archive
     set original_row = original_row - 'description' - 'description_feed' - 'raw_payload' - 'requirements' || jsonb_build_object('description_trimmed', true)
   where archived_at < now() - interval '14 days'
     and not coalesce((original_row->>'description_trimmed')::boolean, false);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.trim_job_archive() from public, anon, authenticated;

select cron.schedule('aldovra-job-archive-trim', '53 21 * * *', $c$select public.trim_job_archive()$c$);
