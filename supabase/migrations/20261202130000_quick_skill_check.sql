-- 2 Dec 2026: "Quick skill check" — 10 questions, 5 minutes, works on a phone, no camera or screen sharing.
-- A practice score only (never a certificate). Questions come from the same bank but are recorded in
-- question_exposures (session_id null), so they never appear again in that student's real test.
-- Limit: 2 quick checks per skill per 24 hours. Scored on the server.

create table if not exists public.quick_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on update cascade on delete cascade,
  skill_id bigint not null,
  skill_name text,
  question_ids uuid[] not null,
  answers jsonb,
  score int,
  total int not null default 10,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes',
  submitted_at timestamptz,
  device text
);
create index if not exists quick_checks_user_idx on public.quick_checks (user_id, started_at desc);
alter table public.quick_checks enable row level security;
revoke all on public.quick_checks from anon, authenticated;
grant select on public.quick_checks to authenticated;
create policy "Own quick checks" on public.quick_checks for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.start_quick_check(p_skill_id bigint, p_device text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_recent int;
  v_ids uuid[];
  v_id uuid;
  v_qs jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select a.title into v_name
    from public.assessment_requests r
    join public.assessments a on a.id = r.assessment_id
   where r.user_id = v_uid and a.skill_id = p_skill_id
     and r.status in ('approved', 'pending', 'payment_pending', 'completed')
   limit 1;
  if not found then raise exception 'NO_SKILL'; end if;

  select count(*) into v_recent from public.quick_checks
   where user_id = v_uid and skill_id = p_skill_id and started_at > now() - interval '24 hours';
  if v_recent >= 2 then raise exception 'QUICK_LIMIT'; end if;

  with fresh as (
    select q.id, coalesce(q.difficulty, 'medium') as diff
      from public.question_bank q
     where q.skill_id = p_skill_id and q.status = 'active'
       and not exists (select 1 from public.question_exposures e where e.user_id = v_uid and e.question_id = q.id)
  ), ranked as (
    select id, diff, row_number() over (partition by diff order by random()) as rn from fresh
  ), pick as (
    select id from ranked
     where (diff = 'easy' and rn <= 4) or (diff = 'medium' and rn <= 4) or (diff = 'hard' and rn <= 2)
  )
  select array_agg(id order by random()) into v_ids from pick;

  if v_ids is null or array_length(v_ids, 1) < 10 then
    -- top up from any difficulty
    select array_agg(id) into v_ids from (
      select id from (
        select q.id from public.question_bank q
         where q.skill_id = p_skill_id and q.status = 'active'
           and not exists (select 1 from public.question_exposures e where e.user_id = v_uid and e.question_id = q.id)
         order by (q.id = any(coalesce(v_ids, '{}'::uuid[]))) desc, random()
         limit 10) z) y;
  end if;
  if v_ids is null or array_length(v_ids, 1) < 5 then raise exception 'NO_QUESTIONS'; end if;

  insert into public.question_exposures (user_id, question_id, skill_id, session_id, served_at)
  select v_uid, x, p_skill_id, null, now() from unnest(v_ids) x
  on conflict do nothing;

  insert into public.quick_checks (user_id, skill_id, skill_name, question_ids, total, device)
  values (v_uid, p_skill_id, v_name, v_ids, array_length(v_ids, 1), left(p_device, 20))
  returning id into v_id;

  select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options) order by o.ord)
    into v_qs
    from unnest(v_ids) with ordinality o(qid, ord)
    join public.question_bank q on q.id = o.qid;

  return jsonb_build_object('id', v_id, 'skill', v_name, 'seconds', 300, 'questions', v_qs);
end;
$function$;
revoke all on function public.start_quick_check(bigint, text) from public, anon;
grant execute on function public.start_quick_check(bigint, text) to authenticated;

-- p_answers: {"<question uuid>": <selected index 0-3>, ...}
create or replace function public.submit_quick_check(p_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  c record;
  v_score int := 0;
  v_review jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into c from public.quick_checks where id = p_id and user_id = v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.submitted_at is not null then raise exception 'ALREADY_SUBMITTED'; end if;

  select count(*) filter (where (p_answers ->> q.id::text) ~ '^[0-3]$' and (p_answers ->> q.id::text)::int = q.correct_index),
         jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options,
                                      'correct', q.correct_index,
                                      'chosen', case when (p_answers ->> q.id::text) ~ '^[0-3]$' then (p_answers ->> q.id::text)::int end,
                                      'category', q.category) order by o.ord)
    into v_score, v_review
    from unnest(c.question_ids) with ordinality o(qid, ord)
    join public.question_bank q on q.id = o.qid;

  update public.quick_checks
     set answers = p_answers, score = v_score, submitted_at = now()
   where id = c.id;

  return jsonb_build_object('score', v_score, 'total', c.total,
                            'percentage', round(100.0 * v_score / greatest(c.total, 1)),
                            'late', now() > c.expires_at + interval '30 seconds',
                            'skill', c.skill_name, 'review', v_review);
end;
$function$;
revoke all on function public.submit_quick_check(uuid, jsonb) from public, anon;
grant execute on function public.submit_quick_check(uuid, jsonb) to authenticated;
