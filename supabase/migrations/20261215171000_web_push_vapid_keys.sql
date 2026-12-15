-- VAPID keys for web push (15 Dec 2026). The key pair is made by send-job-push itself on its first run
-- (WebCrypto), so the private key never leaves Supabase: private JWK in Vault 'vapid_private_jwk',
-- public key (not secret) in platform_settings 'push_vapid_public', read by browsers via push_public_key().
create or replace function public.push_vapid_keys()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'private', (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private_jwk' limit 1),
    'public', (select value #>> '{}' from public.platform_settings where key = 'push_vapid_public'));
$$;

create or replace function public.push_vapid_store(p_private text, p_public text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if exists (select 1 from vault.secrets where name = 'vapid_private_jwk') then
    return jsonb_build_object('ok', false, 'error', 'exists');
  end if;
  perform vault.create_secret(p_private, 'vapid_private_jwk', 'Web push VAPID private key (send-job-push)');
  insert into public.platform_settings (key, value) values ('push_vapid_public', to_jsonb(p_public))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.push_public_key()
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select value #>> '{}' from public.platform_settings where key = 'push_vapid_public';
$$;

revoke all on function public.push_vapid_keys(), public.push_vapid_store(text, text) from public, anon, authenticated;
grant execute on function public.push_vapid_keys(), public.push_vapid_store(text, text) to service_role;
revoke all on function public.push_public_key() from public;
grant execute on function public.push_public_key() to anon, authenticated;
