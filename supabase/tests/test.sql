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
create function t_as(p_role text, p_ip text default null, p_email text default null, p_sub uuid default null, p_headers jsonb default null) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('role', p_role, 'email', p_email,
    'sub', coalesce(p_sub, (select id from auth.users where lower(email) = lower(p_email) limit 1)))::text, false);
  perform set_config('request.headers', coalesce(p_headers::text, case when p_ip is null then '' else json_build_object('x-forwarded-for', p_ip)::text end), false);
  execute format('set role %I', case when p_role in ('anon','authenticated','service_role') then p_role else 'postgres' end);
end $$;
grant execute on function t_ok(boolean,text), t_err(text,text,text), t_as(text,text,text,uuid,jsonb) to anon, authenticated, service_role;

\echo '── 1: tables are closed, helpers clean'
select t_ok(not has_table_privilege(r, 'public.' || t, 'select') and not has_table_privilege(r, 'public.' || t, 'insert'),
            r || ' has no rights on ' || t)
  from unnest(array['lx_apps','lx_versions','lx_checks','lx_ratings','lx_rate_log','lx_owners','lx_activity','lx_pending','lx_secret','lx_copies','lx_awake','lx_signin_tries','lx_room','lx_room_apps']) t,
       unnest(array['anon','authenticated']) r;
select t_ok((select bool_and(relrowsecurity) and count(*) = 14 from pg_class
             where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'lx\_%'), 'row security is on for all 14 tables');
select t_ok(public.lx_clean(E'a\u202eb\u0007c', 10) = 'abc', 'cleaning strips direction marks and control characters');
select t_ok(public.lx_clean('  abcdef  ', 3) = 'abc', 'and trims and cuts to length');
select t_ok(public.lx_is_version('2.11.0') and public.lx_is_version('1') and not public.lx_is_version('latest') and not public.lx_is_version('1.2.3.4.5'), 'versions are dotted numbers');
select t_ok(not public.lx_https('http://x.y') and public.lx_https('https://x.y/a') and not public.lx_https('https://') and not public.lx_https(null), 'only https addresses');
select t_ok(public.lx_version() = '1.3.0', 'the database reports 1.3.0');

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
insert into lx_rate_log (ip_hash, at) select lx_hash('41.66.9.9'), now() from generate_series(1, 20);
insert into lx_rate_log (ip_hash, at) values ('old', now() - interval '2 days');
select t_as('anon', '10.0.0.1, 41.66.9.9');
select t_err($$select lx_rate('timemaster', gen_random_uuid(), 4)$$, 'TOO_MANY', 'the 21st rating within an hour from one address is refused (the address the gateway added last)');
select t_as('anon', '41.66.9.10');
select t_ok((lx_rate('timemaster', gen_random_uuid(), 4)->>'stars_n')::int > 0, 'another address can still rate');
reset role;
select t_ok(not exists (select 1 from lx_rate_log where ip_hash = 'old'), 'rating clears the log older than a day');

\echo '── 4: owner functions'
reset role;
insert into auth.users (email, email_confirmed_at) values ('felix@example.com', now()), ('someone@example.com', now()), ('unconfirmed@example.com', null);
insert into lx_owners values ('felix@example.com'), ('unconfirmed@example.com');
create temp table owner_calls (sql text);
insert into owner_calls values
  ($$select lx_admin_apps()$$),
  ($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org"}')$$),
  ($$select lx_order_apps(array['voxpulse','timemaster'])$$),
  ($$select lx_set_listed('timemaster', false)$$),
  ($$select lx_remove_app('timemaster')$$),
  ($$select lx_reviews_admin('pending', 0)$$),
  ($$select lx_moderate(array[1::bigint], 'delete')$$),
  ($$select lx_check_now('timemaster')$$);
grant select on owner_calls to anon, authenticated;
select t_as('authenticated', null, null);
select t_err(sql, 'NOT_OWNER', 'signed in with no email: ' || left(sql, 40)) from owner_calls;
select t_as('authenticated', null, 'someone@example.com');
select t_err(sql, 'NOT_OWNER', 'a confirmed user who is not an owner: ' || left(sql, 40)) from owner_calls;
select t_as('authenticated', null, 'unconfirmed@example.com');
select t_err(sql, 'NOT_OWNER', 'an owner whose email is not confirmed: ' || left(sql, 40)) from owner_calls;
select t_as('anon');
select t_err(sql, 'permission denied', 'the public cannot call it at all: ' || left(sql, 40)) from owner_calls;
select t_ok(not lx_is_owner(), 'the public is not an owner');
select t_as('authenticated', null, 'Felix@Example.com');
select t_ok(lx_is_owner(), 'a confirmed owner is (whatever the capitals)');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"http://newapp.example.org"}')$$, 'BAD_URL', 'an http address is refused');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org","icon_url":"javascript:alert(1)"}')$$, 'BAD_URL', 'so is any other address that is not https');
select t_err($$select lx_save_app('{"id":"New App!","name":"NewApp","open_url":"https://newapp.example.org"}')$$, 'BAD_ID', 'a link name with spaces or capitals is refused');
select t_err($$select lx_save_app('{"id":"newapp","name":"","open_url":"https://newapp.example.org"}')$$, 'BAD_INPUT', 'an app needs a name');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org","colour":"red"}')$$, 'BAD_INPUT', 'a colour must be #rrggbb');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org","category":"games"}')$$, 'BAD_INPUT', 'a category must be school, business or tools');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org","version_source":"file"}')$$, 'BAD_INPUT', 'a version file source needs its address');
select t_err($$select lx_save_app('{"id":"newapp","name":"NewApp","open_url":"https://newapp.example.org","version_source":"github","github_repo":"bad repo"}')$$, 'BAD_INPUT', 'a GitHub source needs owner/repo');
reset role;
select t_ok((select count(*) from lx_activity) = 0, 'nothing refused was logged');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(lx_save_app(E'{"id":"newapp","name":"New\u202eApp","tagline":"Track fees","open_url":"https://newapp.example.org","colour":"#0F766E","version_source":"file","version_url":"https://newapp.example.org/assets/version.json","listed":true}')->>'name' = 'NewApp', 'a good app saves, cleaned');
reset role;
select t_ok((select count(*) from lx_activity where action = 'save_app' and app_id = 'newapp' and who = 'felix@example.com') = 1, 'and Activity gains one row, with who');
select t_ok((select colour from lx_apps where id = 'newapp') = '#0f766e', 'colours are kept in small letters');
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_save_app('{"id":"newapp","name":"NewApp 2","open_url":"https://newapp.example.org"}')->>'listed')::boolean, 'saving again updates it, and leaves whether it is shown alone');
select t_err($$select lx_save_app('{"mode":"add","id":"newapp","name":"Someone else","open_url":"https://other.example.org"}')$$, 'TAKEN', 'adding an app whose link name is taken is refused, never an overwrite');
select lx_order_apps(array['newapp','voxpulse','timemaster']);
select t_ok((select string_agg(a->>'id', ',') from jsonb_array_elements(lx_catalog()->'apps') a) = 'newapp,voxpulse,timemaster', 'the order set in the Engine Room is the catalog''s order');
select lx_set_listed('newapp', false);
select t_ok(lx_catalog()->'removed' ? 'newapp' and not (lx_catalog()::text like '%"id": "newapp"%'), 'hiding takes it off the list and names it in removed');
select lx_set_listed('newapp', true);
select lx_remove_app('newapp');
select t_ok((select a->>'removed_at' is not null and not (a->>'listed')::boolean from jsonb_array_elements(lx_admin_apps()) a where a->>'id' = 'newapp') and lx_catalog()->'removed' ? 'newapp', 'removing keeps the app''s rows and names it in removed');
select t_ok((select count(*) from jsonb_array_elements(lx_admin_apps()) a) = 5 and (select (a->>'pending')::int from jsonb_array_elements(lx_admin_apps()) a where a->>'id' = 'voxpulse') = 1, 'the Engine Room sees every app, with its waiting reviews');
select t_ok(jsonb_array_length(lx_reviews_admin('pending', 0)) = 1, 'and the waiting review');
select t_err($$select lx_moderate((select array_agg(g::bigint) from generate_series(1, 201) g), 'publish')$$, 'BAD_INPUT', 'moderating more than 200 at once is refused');
select t_err($$select lx_moderate(array[1::bigint], 'ban')$$, 'BAD_INPUT', 'and an unknown action');
select t_ok(lx_moderate((select array_agg((r->>'id')::bigint) from jsonb_array_elements(lx_reviews_admin('pending', 0)) r), 'publish') = 1, 'publishing a review');
select t_as('anon');
select t_ok(jsonb_array_length(lx_reviews('voxpulse')) = 1, 'shows it to the public');
select t_as('authenticated', null, 'felix@example.com');
select lx_check_now('timemaster');
reset role;
select t_ok((select count(*) from lx_activity where action in ('save_app','order_apps','set_listed','remove_app','moderate','check_now')) = 8, 'every change is in Activity');
reset role;

\echo '── 5: reading version files'
reset role;
select t_ok(not has_function_privilege('anon', 'lx_ingest(text,int,text,text)', 'execute') and not has_function_privilege('authenticated', 'lx_ingest(text,int,text,text)', 'execute'), 'only the database itself reads version files');
select t_ok(lx_ingest('timemaster', 200, '{"version":"2.11.1","date":"2026-12-21","notes":[{"version":"2.11.1","date":"2026-12-21","items":["Control Room: every button works again","Security: newest PDF library"]},{"version":"2.11.0","items":["One tap"]}]}', 'file'), 'TimeMaster''s real version file is read');
select t_ok((select built = '2026-12-21' and notes->0->'items'->>0 = 'Control Room: every button works again' from lx_versions where app_id = 'timemaster' and version = '2.11.1'), 'its version, date and notes are kept');
select t_ok((select a->>'version' from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster') = '2.11.1', 'and the catalog shows 2.11.1');
select t_ok(lx_ingest('timemaster', 200, '{"version":"2.11.1","built":"2026-12-21","notes":[]}', 'file') and (select count(*) from lx_versions where app_id = 'timemaster' and version = '2.11.1') = 1, 'the same version again adds nothing, and the check is good');
select t_ok((select ok and message like '%2.11.1%' from lx_checks where app_id = 'timemaster' order by id desc limit 1), 'and says which version it found');
select t_ok(not lx_ingest('timemaster', 404, 'Not found', 'file'), 'a 404 is a failed check');
select t_ok((select not ok and message = 'Couldn''t reach the version file (404)' from lx_checks where app_id = 'timemaster' order by id desc limit 1), 'with a plain message');
select t_ok(not lx_ingest('timemaster', 200, '<!doctype html><html>Welcome</html>', 'file'), 'a page instead of a version file fails');
select t_ok((select message = 'The version file isn''t readable' from lx_checks where app_id = 'timemaster' order by id desc limit 1), 'and says the file isn''t readable');
select t_ok(not lx_ingest('timemaster', 200, '', 'file') and not lx_ingest('timemaster', 200, '[1,2]', 'file'), 'an empty or non-object answer fails');
select t_ok(not lx_ingest('timemaster', 200, '{"version":"latest"}', 'file'), '"latest" is not a version');
select t_ok(not lx_ingest('timemaster', 200, '{"version":"9.9.9","pad":"' || repeat('x', 70000) || '"}', 'file'), 'a file over 64 KB fails');
select t_ok((select a->>'version' from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster') = '2.11.1', 'after all those failures the version shown is unchanged');
select t_ok(lx_ingest('timemaster', 200, (select jsonb_build_object('version', '2.12.0', 'notes',
  (select jsonb_agg(jsonb_build_object('version', '2.12.' || g, 'items', (select jsonb_agg(case when g = 1 and i = 1 then repeat('n', 400) else 'n' end) from generate_series(1, 50) i))) from generate_series(1, 100) g))::text), 'file'), 'a version file with 5,000 notes (under 64 KB) is read');
select t_ok((select jsonb_array_length(notes) = 3 and jsonb_array_length(notes->0->'items') = 6 and length(notes->0->'items'->>0) = 300 from lx_versions where app_id = 'timemaster' and version = '2.12.0'), 'but keeps 3 releases of 6 notes, each cut to 300 characters');
select t_ok(lx_ingest('timemaster', 200, E'{"version":"2.12.1","notes":[{"version":"2.12.1","items":["<b>bold</b> \u202eflip", 5, ""]},{"version":"latest","items":["x"]}]}', 'file'), 'notes with marks, numbers and blanks are read');
select t_ok((select notes = '[{"version":"2.12.1","date":"","items":["<b>bold</b> flip"]}]'::jsonb from lx_versions where app_id = 'timemaster' and version = '2.12.1'), 'notes are plain cleaned text; numbers, blanks and bad versions are dropped');
select t_ok(lx_ingest('timemaster', 200, '{"version":"2.0.0"}', 'file'), 'an older version is a good check');
select t_ok((select a->>'version' from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'timemaster') = '2.12.1', 'but is not added');
select t_ok(lx_ingest('voxpulse', 200, '{"tag_name":"v1.4.0","published_at":"2026-12-20T10:00:00Z","body":"Intro\n- **Update** button\n- Faster `now`\nNot a note"}', 'github'), 'a GitHub release is read');
select t_ok((select built = '2026-12-20' and notes = '[{"version":"1.4.0","date":"2026-12-20","items":["Update button","Faster now"]}]'::jsonb from lx_versions where app_id = 'voxpulse' and version = '1.4.0'), 'as version 1.4.0 with its "- " lines as notes');
select t_ok(not lx_ingest('voxpulse', 403, '{"message":"rate limit"}', 'github'), 'a refused GitHub call fails');
select t_ok((select message = 'Couldn''t reach GitHub (403)' from lx_checks where app_id = 'voxpulse' order by id desc limit 1), 'and says GitHub could not be reached');
select count(*) from (select lx_ingest('voxpulse', 500, '', 'github') from generate_series(1, 60)) x;
select t_ok((select count(*) from lx_checks where app_id = 'voxpulse') = 50, 'only the last 50 checks are kept');
select t_ok(to_regprocedure('public.lx_check_one(text)') is null, 'without pg_net (here) the network functions are not made, and the schema still applies');


\echo '── final review fixes'
reset role;
-- I-3: the owner is the signed-in user, not any token that names the owner's email
insert into auth.users (id, email, email_confirmed_at) values ('22222222-2222-4222-8222-222222222222', 'other@example.com', now());
select t_as('authenticated', null, 'felix@example.com', '22222222-2222-4222-8222-222222222222');
select t_ok(not lx_is_owner(), 'a token that names the owner''s email but belongs to another user is not the owner');
select t_err($$select lx_admin_apps()$$, 'NOT_OWNER', 'and is refused');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(lx_is_owner(), 'the owner''s own sign-in still is');
-- I-1: the address is the one the gateway saw (cf-connecting-ip), not what the caller wrote first in x-forwarded-for
select t_as('anon', null, null, null, '{"x-forwarded-for":"1.1.1.1, 41.66.7.7","cf-connecting-ip":"41.66.7.7"}');
reset role;
select t_ok(lx_caller_ip() = '41.66.7.7', 'the caller''s address comes from cf-connecting-ip');
select t_as('anon', null, null, null, '{"x-forwarded-for":"1.1.1.1, 9.9.9.9, 41.66.7.8"}');
reset role;
select t_ok(lx_caller_ip() = '41.66.7.8', 'without it, the last x-forwarded-for entry (the one the gateway added)');
-- I-2: re-rating cannot undo Hide
reset role;
update lx_ratings set status = 'hidden', changes = 0 where app_id = 'voxpulse';
select t_as('anon', '41.66.1.2');
select lx_rate('voxpulse', '11111111-1111-4111-8111-111111111111', 5, '', '');
reset role;
select t_ok((select status from lx_ratings where app_id = 'voxpulse') = 'hidden', 'a hidden rating stays hidden when its device rates again');
-- M-3: addresses are kept as keyed fingerprints that the public code alone cannot reverse
select t_ok(lx_hash('41.66.1.1') <> encode(extensions.digest('41.66.1.1' || 'lx', 'sha256'), 'hex'), 'fingerprints use a secret key kept in the database');
select t_ok(not has_table_privilege('anon', 'lx_secret', 'select') and not has_table_privilege('authenticated', 'lx_secret', 'select'), 'which nobody outside can read');
-- M-2: a draft that was never shown is not named publicly when removed
insert into lx_apps (id, name, open_url) values ('draft-two', 'Draft 2', 'https://draft2.example.org');
select t_as('authenticated', null, 'felix@example.com');
select lx_remove_app('draft-two');
select lx_set_listed('draft-app', false);
select t_ok(not (lx_catalog()->'removed' ? 'draft-two') and not (lx_catalog()->'removed' ? 'draft-app'), 'a draft never shown is not named in removed, whether hidden or removed');
-- M-4: the owner cannot point version checks at a private or local address
select t_err($$select lx_save_app('{"id":"local","name":"Local","open_url":"https://local.example.org","version_source":"file","version_url":"https://127.0.0.1/v.json"}')$$, 'BAD_URL', 'an address written as numbers is refused');
select t_err($$select lx_save_app('{"id":"local","name":"Local","open_url":"https://localhost/x"}')$$, 'BAD_URL', 'so is localhost');
reset role;

\echo '── Engine Room: activity and System check'
select t_as('authenticated', null, 'someone@example.com');
select t_err($$select lx_activity_list(0)$$, 'NOT_OWNER', 'Activity is the owner''s alone');
select t_err($$select lx_system()$$, 'NOT_OWNER', 'and so is the System check');
select t_as('anon');
select t_err($$select lx_system()$$, 'permission denied', 'the public cannot call the System check at all');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(jsonb_array_length(lx_activity_list(0)) between 1 and 30 and (lx_activity_list(0)->0->>'action') is not null, 'Activity lists the changes, newest first, 30 a page');
select t_ok((lx_activity_list(0)->0->>'at')::timestamptz >= (lx_activity_list(0)->-1->>'at')::timestamptz, 'newest first');
select t_ok(lx_activity_list(1000) = '[]'::jsonb, 'a page past the end is empty');
select t_ok(jsonb_array_length(lx_activity_list(0, 'newapp')) >= 1 and not exists (select 1 from jsonb_array_elements(lx_activity_list(0, 'newapp')) x where (x::text) not ilike '%newapp%'), 'Activity can be searched: only rows that mention the words');
select t_ok(jsonb_array_length(lx_activity_list(0, null, 'reviews')) >= 1 and not exists (select 1 from jsonb_array_elements(lx_activity_list(0, null, 'reviews')) x where x->>'action' <> 'moderate'), 'and filtered to review changes');
select t_ok(not exists (select 1 from jsonb_array_elements(lx_activity_list(0, null, 'apps')) x where x->>'action' not in ('save_app','order_apps','set_listed','remove_app')), 'or to app changes');
select t_ok(not exists (select 1 from jsonb_array_elements(lx_activity_list(0, 'Removed')) x where x->>'action' <> 'remove_app') and jsonb_array_length(lx_activity_list(0, 'Removed NewApp')) = 1, 'the words shown on screen can be searched: Removed, and Removed with the app''s name');
select t_ok(jsonb_array_length(lx_activity_list(0, 'Published')) >= 1 and jsonb_array_length(lx_activity_list(0, 'hid')) >= 1 and lx_activity_list(0, 'moderate') = '[]'::jsonb, 'Published and Hid too; the database''s own action names are not');
select t_ok(exists (select 1 from jsonb_array_elements(lx_activity_list(0, 'VoxPulse', 'reviews')) x where x->>'app_id' = 'voxpulse'), 'a review change is kept with its app, so the app''s name finds it');
select t_ok(exists (select 1 from jsonb_array_elements(lx_activity_list(0, 'NewApp 2')) x where x->>'action' in ('set_listed','remove_app')), 'an app is found by its name too, on changes that only hold its link name');
select t_ok(lx_activity_list(0, '100%_') = '[]'::jsonb, 'a search with % or _ in it is taken as plain text');
select t_err($$select lx_activity_list(0, null, 'everything')$$, 'BAD_INPUT', 'an unknown kind is refused');
reset role;
insert into lx_ratings (app_id, device_hash, stars, review, name, status) values
  ('voxpulse', 'search-1', 5, 'Results on 100% of screens, fast', 'Ama', 'published'),
  ('timemaster', 'search-2', 3, 'Easy timetable', 'Kofi', 'published');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(jsonb_array_length(lx_reviews_admin('published', 0, 'voxpulse')) >= 1 and not exists (select 1 from jsonb_array_elements(lx_reviews_admin('published', 0, 'voxpulse')) r where r->>'app_id' <> 'voxpulse'), 'Reviews can be filtered to one app');
select t_ok((select string_agg(r->>'name', ',') from jsonb_array_elements(lx_reviews_admin('published', 0, 'timemaster')) r) = 'Kofi', 'and to another');
select t_ok((select string_agg(r->>'name', ',') from jsonb_array_elements(lx_reviews_admin('published', 0, null, 5)) r) = 'Ama', 'to a number of stars');
select t_ok((select string_agg(r->>'name', ',') from jsonb_array_elements(lx_reviews_admin('published', 0, null, null, 'kofi')) r) = 'Kofi', 'by the reviewer''s name');
select t_ok((select string_agg(r->>'name', ',') from jsonb_array_elements(lx_reviews_admin('published', 0, null, null, '100%')) r) = 'Ama' and lx_reviews_admin('published', 0, null, null, '1_0') = '[]'::jsonb, 'with % and _ taken as plain text');
select t_ok(lx_reviews_admin('published', 0, null, null, 'no review says this') = '[]'::jsonb, 'and searched by words');
select t_err($$select lx_reviews_admin('published', 0, null, 9)$$, 'BAD_INPUT', 'stars outside 1 to 5 are refused');
select t_ok((lx_system()->>'version') = lx_version() and (lx_system()->>'tables')::int = 14 and (lx_system()->>'tables_without_rls')::int = 0 and (lx_system()->>'api_grants')::int = 0, 'the System check counts 14 tables, none without row security, no rights for the public');
reset role;
grant select on lx_versions to anon;
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_system()->>'api_grants')::int >= 1, 'a right given to the public on any LetxCode table shows in the System check');
reset role;
revoke select on lx_versions from anon;
select t_as('authenticated', null, 'felix@example.com');
select t_ok(lx_system()->'jobs' = '[]'::jsonb and (lx_system()->>'checks_set_up')::boolean = false, 'here, with no schedules, it says version checks are not set up');
select t_ok(lx_system() ? 'last_check_at' and lx_system() ? 'last_ok_at' and (lx_system()->>'owners')::int = 2, 'it gives the last check, the last good check and the number of owners');
reset role;

\echo '── weekly copies: made by the database itself, saved to a computer with one button'
reset role;
select t_ok((select count(*) from lx_copies) >= 1, 'the first copy is made when the database is set up, not a week later');
select t_as('anon');
select t_err($$select lx_copy_now()$$, 'permission denied', 'the public cannot make a copy');
select t_err($$select lx_copy_data(1)$$, 'permission denied', 'nor read one');
select t_err($$select * from lx_copies$$, 'permission denied', 'nor see the table');
select t_as('authenticated', null, 'someone@example.com');
select t_err($$select lx_copy_now()$$, 'NOT_OWNER', 'nor can a signed-in stranger make one');
select t_err($$select lx_copy_data(1)$$, 'NOT_OWNER', 'or read one');
select t_err($$select lx_make_copy('weekly')$$, 'permission denied', 'the weekly job''s own function is the database''s alone');
select t_err($$select lx_restore('{}')$$, 'permission denied', 'and so is putting a copy back');
select t_as('authenticated', null, 'felix@example.com');
create temp table t_copy as select lx_copy_now() c;
select t_ok((select (c->>'apps')::int > 0 and (c->>'ratings')::int > 0 from t_copy), 'the owner makes a copy with one call');
create temp table t_data as select lx_copy_data((select (c->>'id')::bigint from t_copy)) d;
reset role;
select t_ok((select jsonb_array_length(d->'apps') = (select count(*) from lx_apps) and jsonb_array_length(d->'ratings') = (select count(*) from lx_ratings) and jsonb_array_length(d->'activity') > 0 and jsonb_array_length(d->'versions') = (select count(*) from lx_versions) from t_data), 'it holds every app, version, rating and change');
select t_ok((select d::text !~ 'ip_hash' and not d ? 'secret' and not d ? 'owners' and position(encode((select key from lx_secret), 'hex') in d::text) = 0 from t_data), 'and never the secret key, the owners or anyone''s address');
select t_ok((select downloaded_at is not null from lx_copies where id = (select (c->>'id')::bigint from t_copy)), 'saving one is remembered');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(lx_system()->>'last_copy_at' is not null and lx_system()->>'last_saved_at' is not null, 'the System check knows the last copy and the last one saved');
select t_err($$select lx_copy_data(999999)$$, 'NO_COPY', 'a copy that is gone says so');
reset role;
do $$ begin for i in 1..20 loop perform lx_make_copy('weekly'); end loop; end $$;
do $$ begin for i in 1..5 loop perform lx_make_copy('manual'); end loop; end $$;
select t_ok((select count(*) filter (where kind = 'weekly') = 12 and count(*) filter (where kind = 'manual') = 3 from lx_copies), 'the newest 12 weekly and 3 by hand are kept, so it never fills up and the button never pushes out the weekly ones');
-- the point of a copy: everything can be put back
create temp table t_was as select (select jsonb_agg(to_jsonb(a) order by id) from lx_apps a) apps, (select jsonb_agg(to_jsonb(r) - 'ip_hash' - 'status' order by id) from lx_ratings r) ratings;
delete from lx_apps;
select t_ok((select count(*) from lx_ratings) = 0, '(every app and rating is lost)');
select lx_restore((select d from t_data));
select t_ok((select (select jsonb_agg(to_jsonb(a) order by id) from lx_apps a) = apps and (select jsonb_agg(to_jsonb(r) - 'ip_hash' - 'status' order by id) from lx_ratings r) = ratings from t_was), 'putting the copy back restores every app and rating exactly');
select t_ok((select count(*) from lx_ratings where status = 'published' and review <> '') = 0 and (select count(*) from lx_ratings where status = 'pending') > 0, 'but written reviews wait to be looked at again, in case one was hidden or deleted after the copy');
update lx_apps set name = 'Changed since' where id = 'voxpulse';
select lx_restore((select d from t_data));
select t_ok((select name from lx_apps where id = 'voxpulse') = 'Changed since', 'putting it back only adds what is missing: it never undoes newer work');
insert into lx_ratings (app_id, device_hash, stars) values ('voxpulse', 'after-restore', 4);
select t_ok(true, 'and new ratings still save afterwards');
-- a rating made after the loss took the old number: the restored one gets a new number instead of being skipped
delete from lx_apps;
insert into lx_apps (id, name, open_url) values ('voxpulse', 'VoxPulse', 'https://fka-voxpulse.netlify.app');
insert into lx_ratings (id, app_id, device_hash, stars) select (d->'ratings'->0->>'id')::bigint, 'voxpulse', 'someone-new', 2 from t_data;
select lx_restore((select d from t_data));
select t_ok((select count(*) = (select jsonb_array_length(d->'ratings') + 1 from t_data) from lx_ratings), 'a number used since the copy never makes a restored rating go missing');

\echo '── an app remembers the GitHub project it came from, whatever its updates follow'
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_save_app('{"mode":"add","id":"from-github","name":"From GitHub","open_url":"https://from-github.pages.dev","version_source":"none","github_repo":"Zilentzoul/from-github"}')->>'github_repo') = 'Zilentzoul/from-github', 'so the Engine Room can say it is already added');
select t_ok((lx_save_app('{"id":"from-github","name":"From GitHub","open_url":"https://from-github.pages.dev","version_source":"none","github_repo":"not a project"}')->>'github_repo') is null, 'and something that is not a project name is not kept');
reset role;

\echo '── a deleted review is gone from the copies too'
reset role;
insert into lx_ratings (app_id, device_hash, stars, review, status) values ('voxpulse', 'with-number', 1, 'Call me on 024 000 0000', 'published'), ('voxpulse', 'keeps', 5, 'Kept words', 'published');
select lx_make_copy('weekly'), lx_make_copy('manual');
create temp table t_del as select id from lx_ratings where device_hash = 'with-number'; grant select on t_del to authenticated;
select t_as('authenticated', null, 'felix@example.com');
select lx_moderate((select array_agg(id) from t_del), 'delete');
reset role;
select t_ok((select count(*) from lx_copies where data::text like '%024 000 0000%') = 0 and (select count(*) from lx_copies where data::text like '%Kept words%') >= 2, 'its words are in none of them, and the others still are');

insert into lx_ratings (app_id, device_hash, stars, review, status) values ('voxpulse', 'moved', 1, 'Private words', 'published');
select lx_make_copy('weekly');
update lx_ratings set id = id + 5000 where device_hash = 'moved';
drop table t_del; create temp table t_del as select id from lx_ratings where device_hash = 'moved'; grant select on t_del to authenticated;
select t_as('authenticated', null, 'felix@example.com');
select lx_moderate((select array_agg(id) || null::bigint from t_del), 'delete');
reset role;
select t_ok((select count(*) from lx_copies where data::text like '%Private words%') = 0, 'even when it had a different number in an older copy');
select t_ok((select count(*) from lx_copies where data::text like '%Kept words%') >= 2, 'and nothing else is taken out of them');

\echo '── keep-awake: each visit is written down by the database'
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_system() ? 'last_visit_at') and lx_system()->>'last_visit_at' is null, 'none yet is said as none');
select t_as('anon');
select t_ok(lx_visit() is not null, 'the keep-awake job needs only the public key');
select t_err($$select * from lx_awake$$, 'permission denied', 'and can read nothing with it');
reset role;
update lx_awake set at = now() - interval '2 minutes';
select t_as('anon'); select lx_visit(); reset role;
select t_ok((select at < now() - interval '1 minute' and visits = 1 from lx_awake), 'calling it over and over writes at most once in 5 minutes');
update lx_awake set at = now() - interval '2 days';
select t_as('anon'); select lx_visit(); reset role;
select t_ok((select count(*) = 1 and bool_and(at > now() - interval '1 minute' and visits = 2) from lx_awake), 'the next visit is written down, in the same one row');
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_system()->>'last_visit_at')::timestamptz > now() - interval '1 minute', 'and the System check shows it');
reset role;

\echo '── the launcher reads the public list, with where each app says its version'
select t_as('anon');
select t_ok((select bool_and(a ? 'version_url') from jsonb_array_elements(lx_catalog()->'apps') a), 'each app carries the address of its version file, or nothing');
select t_ok((select count(*) from jsonb_array_elements(lx_catalog()->'apps') a where a ? 'github_repo' or a ? 'listed') = 0, 'and nothing meant only for the Engine Room');
reset role;

\echo '── star-only ratings: the owner sees them, grouped by connection, and can stop counting them'
delete from lx_ratings; delete from lx_rate_log; update lx_apps set listed = true, removed_at = null where id in ('voxpulse', 'timemaster');
select t_as('anon', '41.66.200.9');
select lx_rate('voxpulse', gen_random_uuid(), 1) from generate_series(1, 12);
select t_as('anon', '154.160.1.7');
select lx_rate('voxpulse', gen_random_uuid(), 5); select lx_rate('timemaster', gen_random_uuid(), 4);
select t_err($$select lx_reviews_admin('stars')$$, 'permission denied', 'the public cannot see them');
select t_as('authenticated', null, 'felix@example.com');
create temp table t_st as select r from jsonb_array_elements(lx_reviews_admin('stars', 0, 'voxpulse')) r;
select t_ok((select count(*) = 2 and max((r->>'n')::int) = 12 from t_st), 'twelve from one connection are one line, with how many');
select t_ok((select bool_and(r::text !~ 'ip_hash|device') from t_st), 'and nothing that names the connection or the device');
select t_ok(jsonb_array_length(lx_reviews_admin('stars')) = 3 and jsonb_array_length(lx_reviews_admin('stars', 0, null, 5)) = 1, 'the app and stars filters work here too');
select t_ok(lx_moderate((select array_agg(x::bigint) from t_st, jsonb_array_elements_text(r->'ids') x where (r->>'n')::int = 12), 'hide') = 12, 'one press stops counting all of them');
select t_as('anon');
select t_ok((select (a->>'stars_avg')::numeric = 5.0 and (a->>'stars_n')::int = 1 from jsonb_array_elements(lx_catalog()->'apps') a where a->>'id' = 'voxpulse'), 'and the score is the honest one again');
reset role;

\echo '── signing in with a username (1.2.0)'
reset role;
update auth.users set encrypted_password = extensions.crypt('right-password', extensions.gen_salt('bf', 6)) where email = 'felix@example.com';
insert into auth.users (email, email_confirmed_at, encrypted_password) values ('stranger@example.com', now(), extensions.crypt('right-password', extensions.gen_salt('bf', 6))) on conflict do nothing;
select t_as('anon', '41.66.200.9');
select t_err($$select lx_me()$$, 'permission denied', 'the public cannot read who the owner is');
select t_err($$select lx_set_username('felix')$$, 'permission denied', 'or choose a username');
select t_err($$select lx_password_changed()$$, 'permission denied', 'or write a password change down');
select t_as('authenticated', null, 'stranger@example.com');
select t_err($$select lx_me()$$, 'NOT_OWNER', 'a stranger who is signed in cannot read it');
select t_err($$select lx_set_username('felix')$$, 'NOT_OWNER', 'or choose one');
select t_err($$select lx_password_changed()$$, 'NOT_OWNER', 'or write a password change down');
select t_as('authenticated', null, 'felix@example.com');
select t_ok(lx_me() = '{"email":"felix@example.com","username":""}'::jsonb, 'the owner starts with no username');
select t_err($$select lx_set_username('fe')$$, 'BAD_USERNAME', 'too short is refused');
select t_err($$select lx_set_username('felix asante')$$, 'BAD_USERNAME', 'a space is refused');
select t_err($$select lx_set_username('felix@example.com')$$, 'BAD_USERNAME', 'an email is not a username');
select t_err($$select lx_set_username('<b>felix')$$, 'BAD_USERNAME', 'nor is HTML');
select t_ok(lx_set_username('  Felix.LetxCode ')->>'username' = 'Felix.LetxCode', 'a good one is kept as typed, without the spaces round it');
select t_ok(lx_me()->>'username' = 'Felix.LetxCode', 'and read back');
reset role;
insert into lx_owners (email) values ('second@example.com');
insert into auth.users (email, email_confirmed_at, encrypted_password) values ('second@example.com', now(), extensions.crypt('another-password', extensions.gen_salt('bf', 6)));
select t_as('authenticated', null, 'second@example.com');
select t_err($$select lx_set_username('FELIX.letxcode')$$, 'TAKEN', 'another owner cannot take it, whatever the capitals');
reset role;

select t_as('anon', '41.66.200.9');
select t_ok(lx_sign_in_email('felix.letxcode', 'right-password') = '{"email":"felix@example.com"}'::jsonb, 'the right username and password give the email to sign in with');
select t_ok(lx_sign_in_email(' FELIX.LETXCODE ', 'right-password')->>'email' = 'felix@example.com', 'capitals and spaces round it do not matter');
create temp table t_no as select lx_sign_in_email('felix.letxcode', 'wrong') a, lx_sign_in_email('nobody', 'wrong') b, lx_sign_in_email('felix.letxcode', null) c, lx_sign_in_email(null, null) d;
select t_ok((select a = b and b = c and c = d and a::text !~ '@' from t_no), 'a wrong password and an unknown username get the same answer, with no email in it');
select t_ok(lx_sign_in_email('second@example.com', 'another-password')->>'email' is null, 'an email is not looked up here');
select t_ok(lx_sign_in_email('felix.letxcode%', 'right-password')->>'email' is null, 'and nothing is matched as a pattern');
reset role;
update auth.users set email_confirmed_at = null where email = 'felix@example.com';
select t_as('anon', '41.66.200.10'); select t_ok(lx_sign_in_email('felix.letxcode', 'right-password')->>'email' is null, 'an email that was never confirmed opens nothing'); reset role;
update auth.users set email_confirmed_at = now() where email = 'felix@example.com';

delete from lx_signin_tries;
select t_as('anon', '41.66.200.9');
select lx_sign_in_email('felix.letxcode', 'guess ' || g) from generate_series(1, 10) g \g /dev/null
select t_ok(lx_sign_in_email('felix.letxcode', 'right-password') = '{"error":"TOO_MANY"}'::jsonb, 'ten wrong tries pause that connection, even for the right password');
select t_ok(lx_sign_in_email('nobody', 'x') = '{"error":"TOO_MANY"}'::jsonb, 'for every username, so trying many names gains nothing');
select t_as('anon', '154.160.1.7');
select t_ok(lx_sign_in_email('felix.letxcode', 'right-password')->>'email' = 'felix@example.com', 'the owner on another connection still gets in');
reset role;
select t_ok((select count(*) = 10 from lx_signin_tries), 'a good sign-in leaves the other connection''s tries counted, and none of its own');
select t_ok((select bool_and(name_hash !~* 'felix' and ip_hash !~ '41\.66') from lx_signin_tries), 'what was typed and where from are kept only as fingerprints');
insert into lx_signin_tries (name_hash, ip_hash) select lx_hash('signin name:felix.letxcode'), 'c' || g from generate_series(1, 50) g;
select t_as('anon', '154.160.1.7'); select t_ok(lx_sign_in_email('felix.letxcode', 'right-password')->>'error' = 'TOO_MANY', 'fifty wrong tries from many connections pause the username'); reset role;
update lx_signin_tries set at = now() - interval '16 minutes';
select t_as('anon', '41.66.200.9'); select t_ok(lx_sign_in_email('felix.letxcode', 'right-password')->>'email' = 'felix@example.com', 'after 15 minutes it opens again'); reset role;
update lx_signin_tries set at = now() - interval '2 days';
select t_as('anon', '41.66.200.9'); select lx_sign_in_email('nobody', 'x') \g /dev/null
reset role;
select t_ok((select count(*) = 1 from lx_signin_tries), 'old tries are cleared away');
select t_as('anon'); select t_err($$select * from lx_signin_tries$$, 'permission denied', 'nobody outside can read the tries'); reset role;

select t_as('authenticated', null, 'felix@example.com');
select lx_password_changed();
select t_ok((select count(*) = 1 from jsonb_array_elements(lx_activity_list(0, null, 'signin')) a where a->>'action' = 'set_password'), 'a new password is written in Activity');
select t_ok((select count(*) = 1 from jsonb_array_elements(lx_activity_list(0, 'username', 'signin')) a where a->>'action' = 'set_username'), 'so is a new username, and the words on screen find it');
select t_ok(jsonb_array_length(lx_activity_list(0, null, 'apps')) = (select count(*) from jsonb_array_elements(lx_activity_list(0, null, 'apps')) a where a->>'action' in ('save_app', 'order_apps', 'set_listed', 'remove_app')), 'and neither is listed under Apps');
select lx_set_username('') \g /dev/null
select t_ok(lx_me()->>'username' = '', 'an empty username goes back to the email only');
reset role;
select t_as('anon', '41.66.200.11'); select t_ok(lx_sign_in_email('felix.letxcode', 'right-password')->>'email' is null and lx_sign_in_email('', 'right-password')->>'email' is null, 'and the old one stops working at once'); reset role;
delete from lx_owners where email = 'second@example.com';

\echo '── a sign-in that was signed out stops at once (1.2.0)'
insert into auth.sessions (id, user_id) select '33333333-3333-4333-8333-333333333333', id from auth.users where email = 'felix@example.com';
insert into auth.sessions (id, user_id) select '44444444-4444-4444-8444-444444444444', id from auth.users where email = 'someone@example.com';
select t_as('authenticated', null, 'felix@example.com');
select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"session_id":"33333333-3333-4333-8333-333333333333"}')::text, false) \g /dev/null
select t_ok(lx_is_owner(), 'the owner''s own open session is the owner');
reset role; delete from auth.sessions where id = '33333333-3333-4333-8333-333333333333'; set role authenticated;
select t_ok(not lx_is_owner(), 'once it is signed out elsewhere its token opens nothing, though the token itself has not run out');
select t_err($$select lx_admin_apps()$$, 'NOT_OWNER', 'and no owner''s action works with it');
select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"session_id":"44444444-4444-4444-8444-444444444444"}')::text, false) \g /dev/null
select t_ok(not lx_is_owner(), 'nor does somebody else''s session');
reset role;

\echo '── review: trying from many places at once'
delete from lx_signin_tries;
insert into lx_signin_tries (name_hash, ip_hash) select 'n' || g, 'c' || g from generate_series(1, 300) g;
select t_as('anon', '154.160.1.9'); select t_ok(lx_sign_in_email('somebody', 'x')->>'error' = 'TOO_MANY', 'three hundred wrong tries from everywhere pause username sign-ins, so the database is never kept busy'); reset role;
delete from lx_signin_tries;
select t_ok((select prosrc ~ 'advisory_xact_lock\(hashtextextended\(v_nh' from pg_proc where proname = 'lx_sign_in_email'), 'tries at one username are counted one after the other');
select t_as('anon', '41.66.200.77'); select lx_sign_in_email('41.66.200.77', 'x') \g /dev/null
reset role; select t_ok((select bool_and(name_hash <> ip_hash) from lx_signin_tries), 'an address typed as a username never shares a lock with that connection');

\echo '── 1.3.0 Storage'
delete from lx_signin_tries;
select t_as('anon'); select t_err($$select lx_room_get()$$, 'permission denied', 'the public can''t read it'); select t_err($$select room_report('00000000000000000000000000000000aa')$$, 'NOT_ALLOWED', 'with no key set, the reader''s door is shut'); select t_err($$select room_board('00000000000000000000000000000000aa', '[]')$$, 'NOT_ALLOWED', 'and the board''s'); reset role;
select t_as('authenticated', null, 'someone@example.com'); select t_err($$select lx_room_get()$$, 'NOT_OWNER', 'a login that is not the owner''s sees nothing'); select t_err($$select lx_room_set('{"plan":"pro"}')$$, 'NOT_OWNER', 'and changes nothing'); reset role;
select t_as('authenticated', null, 'felix@example.com');
select t_ok((lx_room_get()->'space'->>'used')::bigint > 1000000 and jsonb_array_length(lx_room_get()->'plans') = 3, 'the owner reads how full the database is');
select t_ok((lx_room_set('{"plan":"pro"}')->'space'->>'limit_mb')::int = 8192 and (lx_room_get()->'files'->>'limit_mb')::int = 102400, 'the plan sets every limit');
select t_err($$select lx_room_set('{"plan":"huge"}')$$, 'BAD_ROOM', 'a plan that does not exist is refused'); select t_err($$select lx_room_set('{"plan":"own","space_mb":5}')$$, 'BAD_ROOM', 'and a limit too small to be true');
reset role; select t_ok((select detail->>'plan' = 'pro' from lx_activity where action = 'set_room' order by id desc limit 1), 'the change is in Activity');
update lx_room set reader_key = encode(sha256(convert_to('a-key-only-for-this-test-0123456789', 'UTF8')), 'hex'), plan = 'free';
select t_as('anon');
select t_ok((room_report('a-key-only-for-this-test-0123456789', '{"account":"Team account","used":15000000000,"limit":16106127360,"sheets":[{"name":"Interns","cells":7500000}]}')->'google'->0->'drive'->>'state') = 'full', 'the right key leaves the Google reading');
select t_ok(room_board('a-key-only-for-this-test-0123456789', '[{"app":"TimeMaster","plan_name":"Free","space":{"used":450000000,"limit":524288000,"pct":85.8,"state":"warn","x":"<b>"},"files":{"used":0,"limit":1073741824,"pct":0,"state":"ok"}},{"app":"Sankofa"}]') = 2, 'and every app''s numbers');
select t_ok(room_board('a-key-only-for-this-test-0123456789', '[{"app":"TimeMaster"}]') = 1, 'an app that did not answer');
select t_err($$select room_board('a-key-only-for-this-test-0123456789', '{"app":"x"}')$$, 'BAD_READING', 'a board that is not a list is refused'); select t_err($$select room_board('a-key-only-for-this-test-0123456789', '[{"app":"TimeMaster","space":{"used":"lots"}}]')$$, 'BAD_READING', 'and words for numbers');
reset role; select t_as('authenticated', null, 'felix@example.com');
select t_ok((select (x->>'ok')::boolean is false and x->'space'->>'state' = 'warn' and not (x->'space') ? 'x' from jsonb_array_elements(lx_room_get()->'apps') x where x->>'app' = 'TimeMaster'), 'keeps its last numbers and says so, and nothing else that was sent is kept');
reset role; delete from lx_room_apps; update lx_room set reader_key = null, plan = 'auto', google = '[]';
