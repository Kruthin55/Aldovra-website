-- Phone exam (15 Dec 2026): phones take the test with the front camera + mic and no screen sharing.
-- On a phone, split screen / a floating window is logged as 'window_resized'. Count it as an
-- integrity event wherever the other focus events are counted (certificate proof, exam review queue).
-- Rewrites the live definitions in place so nothing else in them changes; grants are kept.
do $$
declare
  f regprocedure;
  def text;
begin
  foreach f in array array['public.certificate_proof(uuid)'::regprocedure, 'public.admin_exam_review_queue(text)'::regprocedure]
  loop
    def := pg_get_functiondef(f);
    if position('''window_resized''' in def) = 0 then
      def := replace(def, '''blocked_shortcut'')', '''blocked_shortcut'',''window_resized'')');
      execute def;
    end if;
  end loop;
end $$;
