alter table public.agent_settings alter column domain_whitelist set default array['*']::text[];
update public.agent_settings set domain_whitelist = array['*']::text[];