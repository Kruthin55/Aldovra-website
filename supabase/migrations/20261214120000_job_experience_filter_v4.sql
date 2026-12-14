-- 14 Dec 2026: stricter "years of experience" reader (v4) so jobs that ask for 1+ years stop showing as fresher jobs.
-- Rollback: re-run the job_required_min_years definition from 20261119150000_fresher_only_jobs_v3.sql, then the update below.

CREATE OR REPLACE FUNCTION public.job_required_min_years(p_title text, p_desc text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
-- Smallest "years of experience" a job asks for (null = none found). 19 Nov 2026 (v3), 14 Dec 2026 (v4: word numbers
-- "five years", "minimum (3) three years", "one or more years", run-together text "6 to 12 yearslocation" /
-- "developerexperience: 6 years", and "up to two years" / "less than 1 year" no longer count as a requirement).
declare
  d text; m text[]; before text; best int := null; n int; pos int; i int;
  words text[] := array['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen'];
  upto text := '(\mup ?to|\mmaximum( of)?|\mmax\.?|\mless than|\munder|\mbelow|\mwithin|\mnot more than|\mno more than)\s*$';
begin
  d := lower(coalesce(p_title,'') || ' . ' || coalesce(p_desc,''));
  d := regexp_replace(d, '<[^>]*>', ' ', 'g');
  d := regexp_replace(d, '&#xa0;|&nbsp;|&#160;|' || chr(160), ' ', 'g');
  d := regexp_replace(d, '&gt;|&#62;', '>', 'g');
  d := regexp_replace(d, '&[a-z]+;|&#[0-9a-fx]+;', ' ', 'g');
  d := regexp_replace(d, 'years?\s*\(\s*s\s*\)', 'years', 'g');
  d := regexp_replace(d, '[’‘`]', '''', 'g');
  d := regexp_replace(d, '\s+', ' ', 'g');
  -- v4: number words before years ("five years", "one or more years", "three (3) years") become digits
  for i in 1..array_length(words, 1) loop
    d := regexp_replace(d, '\m' || words[i] || '\M(?=\s*(?:-\s*)?(?:\(\s*\d{1,2}\s*\)\s*)?(?:\+|or more|or above|plus)?\s*(?:years?|yrs?)\M)', i::text, 'g');
  end loop;
  d := regexp_replace(d, '\(\s*(\d{1,2})\s*\)', ' \1 ', 'g');                                   -- "(3)" -> 3
  d := regexp_replace(d, '\m(\d{1,2})\s+\1\M', '\1', 'g');                                      -- "3 3 years" -> "3 years"
  d := regexp_replace(d, '(\d\s*(?:years?|yrs?))(?=[a-z])', '\1 ', 'g');                        -- "12 yearslocation"
  d := regexp_replace(d, '([a-z])(experience\s*:)', '\1 \2', 'g');                              -- "developerexperience:"
  d := regexp_replace(d, '\m(\d{1,2})\s*(?:or more|or above|plus)\s*(years?|yrs?)\M', '\1+ \2', 'g'); -- "1 or more years"
  d := regexp_replace(d, '\s+', ' ', 'g');
  d := regexp_replace(d, '(\d)\s*-\s*(years?|yrs?)\M', '\1 \2', 'g');                  -- "8-year experience"
  d := regexp_replace(d, '\m(\d{1,2})\s*\+\s*\d{1,2}\s*(years?|yrs?)\M', '\1+ \2', 'g');  -- "4+2 years"
  for m in select regexp_matches(d, '(\m(\d{1,2})\s*\+?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*)?\+?\s*(?:years?|yrs?)\M)([^.;\n]{0,70})', 'g') loop
    if m[4] !~ '\m(experience|exp|experienced)\M' then continue; end if;
    if m[4] ~ '^\W{0,3}(degree|bachelor|undergrad|full[- ]time degree|course|program|diploma|of (study|college|university|education|schooling))' then continue; end if;
    n := m[2]::int;
    if n < 1 or n > 30 then continue; end if;
    pos := strpos(d, m[1] || m[4]);
    before := case when pos > 1 then substr(d, greatest(1, pos - 45), least(pos - 1, 45)) else '' end;
    if before ~ '(\mwe have|\mwe''ve|\mwe bring|our (company|firm|organi[sz]ation|history)|company (has|with|of)|legacy of|history of|over the (last|past)|for over|founded)[^.]{0,30}$' then continue; end if;
    if before ~ '\d\s*(-|–|—|to)\s*$' then continue; end if;
    if before ~ upto and m[3] is null then continue; end if;   -- "up to 2 years" (but not "up to 3 to 5 years")
    if n = 1 and m[3] is null and before ~ 'fresher' then continue; end if;
    best := greatest(coalesce(best, 0), n);
  end loop;
  for m in select regexp_matches(d, '(\m(?:experience|exp)\M[^.;\n0-9]{0,30}(\d{1,2})\s*\+?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*)?\+?\s*(?:years?|yrs?)\M)', 'g') loop
    if m[3] is null and substring(m[1] from '^[^0-9]*') ~ upto then continue; end if;
    n := m[2]::int;
    if n >= 1 and n <= 30 then best := greatest(coalesce(best, 0), n); end if;
  end loop;
  for m in select regexp_matches(d, '(\m(\d{1,2})\s*(\+|(?:-|–|—|to)\s*\d{1,2})\s*\+?\s*(?:years?|yrs?)\M)([^.;\n]{0,40})', 'g') loop
    n := m[2]::int;
    if n < 1 or n > 30 then continue; end if;
    if m[4] ~ '^\W{0,3}(old|of age|age\M|and above|warranty|guarantee|degree|bachelor|course|program|diploma|of (study|college|university|education|schooling))' then continue; end if;
    pos := strpos(d, m[1] || m[4]);
    before := case when pos > 1 then substr(d, greatest(1, pos - 45), least(pos - 1, 45)) else '' end;
    if before ~ '\d\s*(-|–|—|to)\s*$' then continue; end if;
    if before ~ upto and m[3] = '+' then continue; end if;
    if before ~ '(\mwe have|\mwe''ve|\mwe bring|our (company|firm|organi[sz]ation|history)|company (has|with|of)|legacy of|history of|over the (last|past)|for over|founded|aged?|age group|children|kids)[^.]{0,30}$' then continue; end if;
    best := greatest(coalesce(best, 0), n);
  end loop;
  for m in select regexp_matches(d, '(?:\m(?:minimum|min\.?|at least|atleast)|>\s*=?)\s*(?:of\s*)?(\d{1,2})\s*\+?\s*(?:years?|yrs?)\M', 'g') loop
    n := m[1]::int;
    if n >= 1 and n <= 30 then best := greatest(coalesce(best, 0), n); end if;
  end loop;
  return best;
end $function$;
;

-- recompute the stored fresher_ok column
update public.opportunities set title = title;
