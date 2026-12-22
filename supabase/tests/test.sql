-- LetxCode database tests. Run with: npm run test:db
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

create function t_ok(cond boolean, msg text) returns text language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  return '  ✓ ' || msg;
end $$;
create function t_err(p_sql text, p_like text, msg text) returns text language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like '%' || p_like || '%' then return '  ✓ ' || msg || '  (' || sqlerrm || ')'; end if;
    raise exception 'FAIL: % — expected "%" but got "%"', msg, p_like, sqlerrm;
  end;
  raise exception 'FAIL: % — expected "%" but it succeeded', msg, p_like;
end $$;
-- Act as a role, from an IP, with an email in the token (claims are what Supabase puts in request.jwt.claims).
create function t_as(p_role text, p_ip text default null, p_email text default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', p_role, 'email', p_email)::text, false);
  perform set_config('request.headers', case when p_ip is null then '' else json_build_object('x-forwarded-for', p_ip)::text end, false);
  execute format('set role %I', case when p_role in ('anon','authenticated','service_role') then p_role else 'postgres' end);
end $$;
grant execute on function t_ok(boolean,text), t_err(text,text,text), t_as(text,text,text) to anon, authenticated, service_role;

\echo '── 1: tables are closed, helpers clean'
select t_ok(not has_table_privilege(r, 'public.' || t, 'select') and not has_table_privilege(r, 'public.' || t, 'insert'),
            r || ' has no rights on ' || t)
  from unnest(array['lx_apps','lx_versions','lx_checks','lx_ratings','lx_rate_log','lx_owners','lx_activity','lx_pending']) t,
       unnest(array['anon','authenticated']) r;
select t_ok((select bool_and(relrowsecurity) and count(*) = 8 from pg_class
             where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'lx\_%'), 'row security is on for all 8 tables');
select t_ok(public.lx_clean(E'a\u202eb\u0007c', 10) = 'abc', 'cleaning strips direction marks and control characters');
select t_ok(public.lx_clean('  abcdef  ', 3) = 'abc', 'and trims and cuts to length');
select t_ok(public.lx_is_version('2.11.0') and public.lx_is_version('1') and not public.lx_is_version('latest') and not public.lx_is_version('1.2.3.4.5'), 'versions are dotted numbers');
select t_ok(not public.lx_https('http://x.y') and public.lx_https('https://x.y/a') and not public.lx_https('https://') and not public.lx_https(null), 'only https addresses');
select t_ok(public.lx_version() = '1.0.0', 'the database reports 1.0.0');

\echo '── 2: the public catalog'
reset role;
insert into lx_apps (id, name, tagline, open_url, listed, position, version_source, version_url, colour)
values ('timemaster', 'TimeMaster', 'School timetables', 'https://fka-tmaster.netlify.app', true, 1, 'file', 'https://fka-tmaster.netlify.app/assets/version.json', '#3b4fd8'),
       ('voxpulse', 'VoxPulse', 'School elections', 'https://fka-voxpulse.netlify.app', true, 2, 'none', null, '#4f46e5'),
       ('oldapp', 'Old App', 'Gone', 'https://old.example.org', false, 3, 'none', null, '#111111');
update lx_apps set unlisted_at = now() - interval '2 days' where id = 'oldapp';
insert into lx_apps (id, name, open_url) values ('draft-app', 'Draft', 'https://draft.example.org');
insert into lx_versions (app_id, version, built, notes, seen_at) values
  ('timemaster', '2.9.0', '2026-12-01', '[]', now() - interval '3 days'),
  ('timemaster', '2.11.0', '2026-12-21', '[{"version":"2.11.0","items":["One tap is enough"]}]', now() - interval '1 day');
insert into lx_versions (app_id, version, seen_at) values ('timemaster', '2.10.0', now());
insert into lx_ratings (app_id, device_hash, stars) values ('timemaster', 'a', 4), ('timemaster', 'b', 4), ('timemaster', 'c', 5);
insert into lx_ratings (app_id, device_hash, stars, status) values ('timemaster', 'd', 1, 'hidden');
insert into lx_checks (app_id, ok, message, at) values ('timemaster', true, '', now() - interval '1 hour'), ('timemaster', false, 'x', now());
select t_as('anon');
select t_ok(jsonb_array_length(lx_catalog()->'apps') = 2, 'the public sees the 2 listed apps');
select t_ok((select string_agg(a->>'id', ',') from jsonb_array_elements(lx_catalog()->'apps') a) = 'timemaster,voxpulse', 'in their set order');
select t_ok((select a->>'version' from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster') = '2.11.0', 'the highest version is shown (2.11.0 over 2.10.0, even though 2.10.0 was seen later)');
select t_ok((select a->'notes'->0->>'version' from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster') = '2.11.0', 'with its notes');
select t_ok((select (a->>'stars_avg')::numeric = 4.3 and (a->>'stars_n')::int = 3 from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster'), 'stars 4, 4, 5 average 4.3 from 3 ratings (a hidden rating does not count)');
select t_ok((select a->'breakdown' = '{"5":1,"4":2,"3":0,"2":0,"1":0}'::jsonb from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster'), 'with the 5 to 1 breakdown');
select t_ok((select (a->>'stars_n')::int = 0 and a->'stars_avg' = 'null'::jsonb from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'voxpulse'), 'an app with no ratings has no average');
select t_ok((select (a->>'last_ok_at') is not null from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster'), 'and the time of its last good check');
select t_ok(lx_catalog()->'removed' = '["oldapp"]'::jsonb, 'an app taken off the list is named in removed; a draft never listed is not');
select t_ok(not (lx_catalog()::text like '%device%' or lx_catalog()::text like '%ip_hash%'), 'the catalog never carries devices or IPs');
reset role;
