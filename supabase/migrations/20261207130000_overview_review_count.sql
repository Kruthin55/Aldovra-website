-- Exam reviews badge: rejected exams (report reattempt_required, often with no request details row) no longer count as waiting.
-- Applied live by patching admin_overview(): the pending_video_reviews filter gained
--   and coalesce(ar.verification_status, '') not in ('reattempt_required', 'rejected')
do $$ declare src text; begin
  select pg_get_functiondef('public.admin_overview()'::regprocedure) into src;
  if position('ar.verification_status, '''') not in' in src) = 0 then
    src := replace(src, $a$and coalesce(d.verification_status, 'pending') not in ('verified', 'rejected', 'not_verified', 'reattempt_required'))$a$,
      $a$and coalesce(d.verification_status, 'pending') not in ('verified', 'rejected', 'not_verified', 'reattempt_required') and coalesce(ar.verification_status, '') not in ('reattempt_required', 'rejected'))$a$);
    execute src;
  end if;
end $$;
