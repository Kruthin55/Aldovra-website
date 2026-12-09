-- Admin "Verified students": each skill now carries exam_seconds (submitted_at - started_at of the exam behind the
-- certificate) and questions, so the certificate email can mention how fast the student finished.
do $$ declare src text; begin
  select pg_get_functiondef('public.admin_verified_students()'::regprocedure) into src;
  if position('exam_seconds' in src) = 0 then
    src := replace(src,
      $a$'code', c.code, 'issued_at', c.issued_at)$a$,
      $a$'code', c.code, 'issued_at', c.issued_at,
        'exam_seconds', (select extract(epoch from (es.submitted_at - es.started_at))::int
                           from public.assessment_reports er join public.assessment_sessions es on es.id = er.session_id
                          where er.id = c.report_id),
        'questions', (select er.total_questions from public.assessment_reports er where er.id = c.report_id))$a$);
    execute src;
  end if;
end $$;
