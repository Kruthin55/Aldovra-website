-- 15 Dec 2026: send-job-push (service_role) also calls push_today_message(); the first dry run got permission denied.
grant execute on function public.push_today_message(), public.push_public_key() to service_role;
