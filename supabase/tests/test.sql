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

\echo '── 3: rating and reviews'
select t_as('anon', '41.66.1.1');
select t_err($$select lx_rate('timemaster', gen_random_uuid(), 0)$$, 'BAD_STARS', 'no stars is refused');
select t_err($$select lx_rate('timemaster', gen_random_uuid(), 6)$$, 'BAD_STARS', 'six stars is refused');
select t_err($$select lx_rate('oldapp', gen_random_uuid(), 5)$$, 'NO_APP', 'an app taken off the list cannot be rated');
select t_err($$select lx_rate('draft-app', gen_random_uuid(), 5)$$, 'NO_APP', 'nor one never listed');
select t_err($$select lx_rate('nope', gen_random_uuid(), 5)$$, 'NO_APP', 'nor one that does not exist');
select t_err($$select lx_rate('voxpulse', gen_random_uuid(), 5, repeat('a', 601))$$, 'TOO_LONG', 'a review over 600 characters is refused');
select t_err($$select lx_rate('voxpulse', null, 5)$$, 'BAD_INPUT', 'a rating with no device is refused');
select t_ok((lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 4)->>'stars_n')::int = 1, 'stars count at once');
select t_ok((lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 5, E'Great for our <script>x</script> election\u202e', 'Ama')->>'review_status') = 'pending', 'the same device rating again with a review: the review waits for LetxCode');
select t_ok((select (a->>'stars_n')::int = 1 and (a->>'stars_avg')::numeric = 5 from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'voxpulse'), 'the second rating changed the first (still 1 rating, now 5 stars)');
select t_ok(lx_reviews('voxpulse') = '[]'::jsonb, 'a pending review is not shown');
reset role;
select t_ok((select review = 'Great for our <script>x</script> election' and name = 'Ama' and device_hash <> '11111111-1111-4111-8111-111111111111' and ip_hash <> '' and ip_hash <> '41.66.1.1' from lx_ratings where app_id = 'voxpulse'), 'the text is kept as typed, cleaned of marks (escaping is the page''s job); device and IP are stored only hashed');
update lx_ratings set status = 'published' where app_id = 'voxpulse';
select t_as('anon', '41.66.1.1');
select t_ok((select r->>'review' = 'Great for our <script>x</script> election' and r->>'name' = 'Ama' and (r->>'stars')::int = 5 and not (r ? 'device_hash') and not (r ? 'ip_hash') from jsonb_array_elements(lx_reviews('voxpulse')) r), 'once published it is shown, with no device or IP');
select t_ok((lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 5, 'Great for our election')->>'review_status') = 'pending', 'editing a published review sends it back to waiting');
select t_ok((lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 4, 'Great for our election')->>'review_status') = 'pending', 'a third change in a day is allowed (same text stays where it was)');
select t_err($$select lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 3)$$, 'TOO_MANY', 'a fourth change in a day from one device is refused');
select t_ok((lx_rate('timemaster', gen_random_uuid(), 5, '', '')->>'review_status') = 'none', 'stars with no review have nothing waiting');
reset role;
insert into lx_rate_log (ip_hash, at) select encode(extensions.digest('41.66.9.9' || 'lx', 'sha256'), 'hex'), now() from generate_series(1, 20);
insert into lx_rate_log (ip_hash, at) values ('old', now() - interval '2 days');
select t_as('anon', '41.66.9.9, 10.0.0.1');
select t_err($$select lx_rate('timemaster', gen_random_uuid(), 4)$$, 'TOO_MANY', 'the 21st rating within an hour from one address is refused (first address in the forwarded list)');
select t_as('anon', '41.66.9.10');
select t_ok((lx_rate('timemaster', gen_random_uuid(), 4)->>'stars_n')::int > 0, 'another address can still rate');
reset role;
select t_ok(not exists (select 1 from lx_rate_log where ip_hash = 'old'), 'rating clears the log older than a day');
