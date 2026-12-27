-- Dedicated TEST project only. No caller-supplied Vault name.
-- The invoker must already have Vault privileges and an active lab admin.
create function public.sfp_test_pair_key(principal text)
returns text language sql stable security invoker set search_path='' as $$
  select s.decrypted_secret
  from vault.decrypted_secrets s
  where s.name='SFP_TEST_BOT_TOKEN'
    and principal like 'lab:%'
    and exists (
      select 1 from sfp_test.members m
      where m.subject=principal and m.kind='ADMIN' and m.active
        and (m.expires is null or m.expires>now())
    )
$$;
revoke all on function public.sfp_test_pair_key(text) from public,anon,authenticated;
grant execute on function public.sfp_test_pair_key(text) to service_role;
notify pgrst,'reload schema';
