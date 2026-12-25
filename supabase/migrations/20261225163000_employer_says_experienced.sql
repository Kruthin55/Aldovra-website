-- 25 Dec 2026 (founder: "teesey"): 10 Capgemini jobs shown as fresher say "Experience Level: Experienced Professionals" themselves.
create or replace function public.job_fresher_ok(p_title text, p_desc text)
 returns boolean
 language sql
 immutable parallel safe
 set search_path to ''
as $function$
  -- false for senior titles or any job asking for 1+ years (except "fresher or 1 year"). 19 Nov 2026.
  -- ("expert" is not a seniority word here: "Expert Talent Pool, Annotation Associate" are entry roles)
  -- 25 Dec 2026: also false when the employer itself labels the job "Experience Level: Experienced" (Capgemini).
  select not (lower(regexp_replace(coalesce(p_title,''), '[_|/]+', ' ', 'g'))
               ~ '\m(senior|sr|lead|principal|staff|manager|director|head|architect|experienced|vp|avp)\M')
     and not (coalesce(p_desc,'') ~* 'experience level:\s*experienced')
     and coalesce(public.job_required_min_years(p_title, p_desc), 0) < 1;
$function$;
update public.opportunities set title = title where fresher_ok and description ~* 'experience level:\s*experienced';
