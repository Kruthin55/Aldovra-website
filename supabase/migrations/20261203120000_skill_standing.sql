-- 3 Dec 2026: "Where you stand" on the result page. For one of the caller's reports: how many freshers
-- have taken this skill test, and (only once 10+ have) the share of other students whose best score is
-- lower. Live job demand comes from skill_job_demand(). No other student's data leaves the function.
create or replace function public.skill_standing(p_report_id bigint)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  r record;
  v_takers int;
  v_lower int;
  v_mybest numeric;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select ar.id, ar.percentage, a.skill_id, coalesce(sk.name, s.skill_name, a.title) as skill
    into r
  from public.assessment_reports ar
  join public.assessment_sessions s on s.id = ar.session_id
  join public.assessments a on a.id = s.assessment_id
  left join public.skills sk on sk.id = a.skill_id
  where ar.id = p_report_id and ar.user_id = v_uid;
  if not found or r.skill_id is null then return null; end if;

  with best as (
    select ar.user_id, max(ar.percentage) as pct
      from public.assessment_reports ar
      join public.assessment_sessions s on s.id = ar.session_id
      join public.assessments a on a.id = s.assessment_id
     where a.skill_id = r.skill_id and coalesce(ar.evaluation_status, 'completed') = 'completed'
     group by ar.user_id
  )
  select count(*)::int,
         count(*) filter (where user_id <> v_uid and pct < r.percentage)::int,
         max(pct) filter (where user_id = v_uid)
    into v_takers, v_lower, v_mybest
    from best;

  return jsonb_build_object(
    'skill', regexp_replace(r.skill, '\s+(Fundamentals\s+)?Assessment$', '', 'i'),
    'score', round(r.percentage, 1),
    'best', round(coalesce(v_mybest, r.percentage), 1),
    'takers', v_takers,
    'beat_pct', case when v_takers >= 10 then round(100.0 * v_lower / greatest(v_takers - 1, 1)) end
  );
end;
$function$;
revoke all on function public.skill_standing(bigint) from public, anon;
grant execute on function public.skill_standing(bigint) to authenticated;
