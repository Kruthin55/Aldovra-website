-- 25 Dec 2026 (founder: Payments still says PayU; show only genuine payments; ask students who left checkout what went wrong).
-- Test rows (platform_settings.payments_test_users) are hidden from every admin number and list, never deleted (tax/audit trail).
-- All providers count now (the summary was provider = 'payu' only). "left" = checkout opened and closed without paying.
alter table public.admin_mail_log add column if not exists payment_id uuid;
create index if not exists admin_mail_log_payment_idx on public.admin_mail_log (payment_id);

create or replace function public.is_test_payer(p_user uuid)
returns boolean language sql stable security definer set search_path to ''
as $$ select coalesce((select value ? p_user::text from public.platform_settings where key = 'payments_test_users'), false) $$;
revoke all on function public.is_test_payer(uuid) from public, anon, authenticated;

create or replace function public.admin_list_payments(p_status text default 'all', p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
begin
  perform public.assert_aldovra_admin();
  return (
    with pay as (
      select p.*, case when p.status in ('created', 'pending') or p.failure_reason = 'checkout_closed' then 'left'
                       when p.status in ('failed', 'cancelled') then 'failed' else p.status end as state
      from public.assessment_payments p where not public.is_test_payer(p.user_id)
    )
    select jsonb_build_object(
      'summary', (select jsonb_build_object(
        'paid_count', count(*) filter (where status = 'paid'),
        'paid_amount', coalesce(sum(amount) filter (where status = 'paid'), 0),
        'paid_30d', coalesce(sum(amount) filter (where status = 'paid' and coalesce(paid_at, created_at) > now() - interval '30 days'), 0),
        'open_count', count(*) filter (where state = 'left'),
        'failed_count', count(*) filter (where state = 'failed'),
        'unused_paid', count(*) filter (where status = 'paid' and not coalesce(entitlement_used, false))) from pay),
      'rows', coalesce((select jsonb_agg(row_to_json(x) order by x.created_at desc) from (
        select pay.id, pay.created_at, pay.paid_at, pay.amount, pay.currency, pay.status, pay.state, pay.purpose, pay.provider,
               coalesce(pay.provider_txn_id, pay.razorpay_order_id) as provider_txn_id,
               coalesce(pay.provider_payment_id, pay.razorpay_payment_id) as provider_payment_id,
               pay.failure_reason, pay.entitlement_used, coalesce(cardinality(pay.bundle_request_ids), 0) as bundle_size,
               coalesce(nullif(btrim(p.full_name), ''), 'Student') as student, u.email, a.title as assessment,
               (select max(l.sent_at) from public.admin_mail_log l where l.payment_id = pay.id) as last_mailed_at
        from pay
        left join public.profiles p on p.id = pay.user_id
        left join auth.users u on u.id = pay.user_id
        left join public.assessments a on a.id = pay.assessment_id
        where coalesce(p_status, 'all') = 'all' or (p_status = 'open' and pay.state = 'left') or pay.state = p_status
        order by pay.created_at desc
        limit least(greatest(coalesce(p_limit, 200), 1), 500)) x), '[]'::jsonb)));
end;
$function$;
revoke all on function public.admin_list_payments(text, integer) from public, anon;
grant execute on function public.admin_list_payments(text, integer) to authenticated;

-- Overview revenue: same rule.
do $do$
declare d text := pg_get_functiondef('public.admin_overview'::regproc); n text;
begin
  n := replace(d, 'from public.assessment_payments where status', 'from public.assessment_payments where not public.is_test_payer(user_id) and status');
  if n = d and position('is_test_payer' in d) = 0 then raise exception 'admin_overview not patched'; end if;
  execute n;
end $do$;

grant select, insert on public.admin_mail_log to service_role;
grant select on public.assessment_payments to service_role;
