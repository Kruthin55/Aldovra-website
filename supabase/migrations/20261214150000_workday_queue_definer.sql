-- 14 Dec 2026: sync-job-sources (service role) got "permission denied for table workday_fetch_queue"; the RPC now runs
-- as its owner. Execute stays limited to service_role.
alter function public.workday_queue_postings(text, jsonb) security definer;
revoke all on function public.workday_queue_postings(text, jsonb) from public, anon, authenticated;
grant execute on function public.workday_queue_postings(text, jsonb) to service_role;
