-- LetxCode 1.1.0: a weekly copy made by the database itself, saved to a computer from the System check.
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.1.0' $$;

-- 1.1.0: copies of the app list, versions, ratings and activity, made by the database itself every week.
create table if not exists public.lx_copies (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('weekly', 'manual')),
  apps int not null default 0,
  ratings int not null default 0,
  downloaded_at timestamptz,
  data jsonb not null
);
alter table public.lx_copies enable row level security;
revoke all on public.lx_copies from public, anon, authenticated;
grant all on public.lx_copies to service_role;
revoke all on sequence public.lx_copies_id_seq from public, anon, authenticated;

-- An app remembers the GitHub project it came from, whatever its updates follow.
create or replace function public.lx_save_app(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_who text := lx_need_owner();
  v_id text := coalesce(p->>'id', '');
  v_name text := lx_clean(p->>'name', 40);
  v_src text := coalesce(nullif(p->>'version_source', ''), 'none');
  v_cat text := coalesce(nullif(p->>'category', ''), 'school');
  v_col text := lower(coalesce(nullif(p->>'colour', ''), '#3b4fd8'));
  u text; r lx_apps;
begin
  if v_id !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' then
    raise exception 'BAD_ID: The link name uses small letters, numbers and dashes (3 to 40), like "timemaster".';
  end if;
  if v_name = '' then raise exception 'BAD_INPUT: The app needs a name.'; end if;
  foreach u in array array[p->>'open_url', nullif(p->>'icon_url', ''), nullif(p->>'mirror_url', ''), nullif(p->>'version_url', '')] loop
    if u is not null and not lx_https(u) then raise exception 'BAD_URL: Every address must start with https:// and name a public web address.'; end if;
  end loop;
  if p->>'open_url' is null then raise exception 'BAD_URL: The app needs its address.'; end if;
  if v_col !~ '^#[0-9a-f]{6}$' then raise exception 'BAD_INPUT: The colour is written like #3b4fd8.'; end if;
  if v_cat not in ('school', 'business', 'tools') then raise exception 'BAD_INPUT: The category is School, Business or Tools.'; end if;
  if v_src not in ('file', 'github', 'none') then raise exception 'BAD_INPUT: Updates come from a version file, GitHub, or nowhere.'; end if;
  if v_src = 'file' and nullif(p->>'version_url', '') is null then raise exception 'BAD_INPUT: Give the version file''s address.'; end if;
  if v_src = 'github' and coalesce(p->>'github_repo', '') !~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$' then
    raise exception 'BAD_INPUT: Give the GitHub project as owner/name.';
  end if;

  -- 1.0.2: an add never overwrites (the Engine Room's list can be out of date, e.g. after a change in another tab).
  if p->>'mode' = 'add' and exists (select 1 from lx_apps where id = v_id) then
    raise exception 'TAKEN: The link name "%" is taken. Choose another.', v_id;
  end if;
  insert into lx_apps as a (id, name, tagline, description, category, colour, icon_url, open_url, mirror_url,
                            version_source, version_url, github_repo, listed, position)
  values (v_id, v_name, lx_clean(p->>'tagline', 90), lx_clean(p->>'description', 600), v_cat, v_col,
          nullif(p->>'icon_url', ''), p->>'open_url', nullif(p->>'mirror_url', ''), v_src,
          case when v_src = 'file' then p->>'version_url' end, case when p->>'github_repo' ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$' then p->>'github_repo' end,
          coalesce((p->>'listed')::boolean, false),
          coalesce((select max(position) + 10 from lx_apps), 10))
  on conflict (id) do update set name = excluded.name, tagline = excluded.tagline, description = excluded.description,
    category = excluded.category, colour = excluded.colour, icon_url = excluded.icon_url, open_url = excluded.open_url,
    mirror_url = excluded.mirror_url, version_source = excluded.version_source, version_url = excluded.version_url,
    github_repo = excluded.github_repo
  returning * into r;
  perform lx_log(v_who, 'save_app', v_id, jsonb_build_object('name', v_name));
  return to_jsonb(r);
end $$;

create or replace function public.lx_activity_list(p_page int default 0, p_query text default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := lx_like(p_query); v_actions text[];
begin
  perform lx_need_owner();
  v_actions := case coalesce(nullif(p_kind, ''), 'all')
    when 'all' then null
    when 'apps' then array['save_app', 'order_apps', 'set_listed', 'remove_app']
    when 'reviews' then array['moderate']
    when 'checks' then array['check_now'] end;
  if coalesce(nullif(p_kind, ''), 'all') not in ('all', 'apps', 'reviews', 'checks') then
    raise exception 'BAD_INPUT: Choose all changes, apps, reviews or checks.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('at', at, 'who', who, 'action', action, 'app_id', app_id, 'detail', detail)
                     order by at desc, id desc)
    from (select x.* from lx_activity x left join lx_apps a on a.id = x.app_id
          where (v_actions is null or x.action = any(v_actions))
            -- the words as the Engine Room shows them, so what is read on screen can be searched
            and (v_q is null or concat_ws(' ', case x.action when 'save_app' then 'Saved' when 'order_apps' then 'Changed the order of the apps'
              when 'set_listed' then case when x.detail->>'listed' = 'true' then 'Showed' else 'Hid' end when 'remove_app' then 'Removed'
              when 'moderate' then concat_ws(' ', case x.detail->>'action' when 'publish' then 'Published' when 'hide' then 'Hid' else 'Deleted' end, x.detail->>'count', 'reviews of')
              when 'check_now' then 'Checked version' when 'save_copy' then 'Saved a copy of everything' end, coalesce(x.detail->>'name', a.name, x.app_id), x.app_id, a.name, x.who) ilike v_q)
          order by x.at desc, x.id desc
          limit 30 offset 30 * least(greatest(coalesce(p_page, 0), 0), 10000)) x), '[]'::jsonb);
end $$;

-- What the Engine Room's System check shows: the database's version, row security on every table, the scheduled
-- version checks and when they last ran, the last check and the last good one, and how many owners there are.
create or replace function public.lx_system() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_jobs jsonb := '[]'::jsonb;
begin
  perform lx_need_owner();
  if to_regclass('cron.job') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
               'last_run', r.end_time, 'last_status', r.status) order by j.jobname), '[]'::jsonb)
      from cron.job j
      left join lateral (select end_time, status from cron.job_run_details d where d.jobid = j.jobid
                         order by d.start_time desc limit 1) r on true
      where j.jobname like 'lx-%'$q$ into v_jobs;
  end if;
  return jsonb_build_object(
    'version', lx_version(),
    'tables', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'lx\_%'),
    'tables_without_rls', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
                            and relname like 'lx\_%' and not relrowsecurity),
    'api_grants', (select count(*) from pg_class c cross join (values ('anon'), ('authenticated')) g(r)
                    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'lx\_%'
                      and has_table_privilege(g.r, c.oid, 'SELECT,INSERT,UPDATE,DELETE')),
    'jobs', v_jobs,
    'checks_set_up', to_regprocedure('public.lx_check_one(text)') is not null
                     and exists (select 1 from jsonb_array_elements(v_jobs) j where j->>'name' = 'lx-check' and (j->>'active')::boolean),
    'last_check_at', (select max(at) from lx_checks),
    'last_ok_at', (select max(at) from lx_checks where ok),
    'failing', (select count(distinct app_id) from (select distinct on (app_id) app_id, ok from lx_checks order by app_id, at desc) c where not ok),
    'owners', (select count(*) from lx_owners),
    'last_copy_at', (select max(at) from lx_copies),
    'last_saved_at', (select max(at) from lx_activity where action = 'save_copy'),
    'checked_at', now());
end $$;

revoke all on function public.lx_activity_list(int, text, text), public.lx_system() from public, anon, authenticated;
grant execute on function public.lx_activity_list(int, text, text), public.lx_system() to authenticated;

-- ─────────────────────────── Weekly copies (1.1.0) ───────────────────────────
-- Made inside the database every Sunday, so nothing has to be set up anywhere else. A copy can also be saved to a
-- computer from the System check, which is what protects against losing the whole project.
-- It never holds the secret key, the list of owners, or the fingerprint of anyone's address.

create or replace function public.lx_make_copy(p_kind text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v jsonb;
begin
  v := jsonb_build_object('what', 'LetxCode copy', 'version', lx_version(), 'made_at', now(),
    'apps', (select coalesce(jsonb_agg(to_jsonb(a) order by a.position, a.id), '[]'::jsonb) from lx_apps a),
    'versions', (select coalesce(jsonb_agg(to_jsonb(x) order by x.app_id, x.seen_at), '[]'::jsonb) from lx_versions x),
    'ratings', (select coalesce(jsonb_agg(to_jsonb(r) - 'ip_hash' order by r.id), '[]'::jsonb) from lx_ratings r),
    'activity', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)
                 from (select * from lx_activity order by id desc limit 5000) x));
  insert into lx_copies (kind, apps, ratings, data)
    values (p_kind, jsonb_array_length(v->'apps'), jsonb_array_length(v->'ratings'), v) returning id into v_id;
  -- the newest 12 weekly copies and the newest 3 made by hand, so pressing the button never pushes out the weekly ones
  delete from lx_copies where id in (
    select id from (select id, kind, row_number() over (partition by kind order by id desc) n from lx_copies) x
    where n > case kind when 'weekly' then 12 else 3 end);
  return v_id;
end $$;

-- Deleting a review removes it from the kept copies too.
create or replace function public.lx_moderate(p_ids bigint[], p_action text) returns int
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner(); v_n int; v_app text; v_gone text[];
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 200 then raise exception 'BAD_INPUT: Choose from 1 to 200 reviews.'; end if;
  if p_action not in ('publish', 'hide', 'delete') then raise exception 'BAD_INPUT: Publish, Hide or Delete.'; end if;
  -- 1.0.3: the change is kept with its app, when the reviews are all of one app
  select case when count(distinct app_id) = 1 then min(app_id) end into v_app from lx_ratings where id = any(p_ids);
  if p_action = 'delete' then
    select coalesce(array_agg(app_id || ' ' || device_hash), '{}') into v_gone from lx_ratings where id = any(p_ids);
    delete from lx_ratings where id = any(p_ids);
    get diagnostics v_n = row_count;
    -- 1.1.0: deleted means gone, so it leaves the kept copies as well
    -- (found by app and device, as a review put back from a copy can have a new number)
    update lx_copies set data = jsonb_set(data, '{ratings}', (select coalesce(jsonb_agg(x), '[]'::jsonb)
        from jsonb_array_elements(data->'ratings') x where not ((x->>'app_id') || ' ' || (x->>'device_hash')) = any(v_gone)))
      where exists (select 1 from jsonb_array_elements(data->'ratings') x where ((x->>'app_id') || ' ' || (x->>'device_hash')) = any(v_gone));
  else
    update lx_ratings set status = case p_action when 'publish' then 'published' else 'hidden' end where id = any(p_ids);
    get diagnostics v_n = row_count;
  end if;
  perform lx_log(v_who, 'moderate', v_app, jsonb_build_object('action', p_action, 'ids', to_jsonb(p_ids), 'count', v_n));
  return v_n;
end $$;

create or replace function public.lx_copy_now() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform lx_need_owner();
  v_id := lx_make_copy('manual');
  return (select jsonb_build_object('id', id, 'at', at, 'apps', apps, 'ratings', ratings) from lx_copies where id = v_id);
end $$;

create or replace function public.lx_copy_data(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_who text; v jsonb;
begin
  v_who := lx_need_owner();
  update lx_copies set downloaded_at = now() where id = p_id returning data into v;
  if v is null then raise exception 'NO_COPY: That copy is no longer kept. Save a new one.'; end if;
  perform lx_log(v_who, 'save_copy', null, '{}'::jsonb);
  return v;
end $$;

-- Puts back what is missing and never changes what is there. Written reviews come back as waiting, since one may have
-- been hidden or deleted after the copy was made. Run from the SQL editor only: nobody can call it online.
create or replace function public.lx_restore(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_apps int; n_ver int; n_rat int; n_act int;
begin
  insert into lx_apps select * from jsonb_populate_recordset(null::lx_apps, coalesce(p->'apps', '[]')) on conflict do nothing;
  get diagnostics n_apps = row_count;
  insert into lx_versions select x.* from jsonb_populate_recordset(null::lx_versions, coalesce(p->'versions', '[]')) x
    where exists (select 1 from lx_apps a where a.id = x.app_id) on conflict do nothing;
  get diagnostics n_ver = row_count;

  -- a number already used by something newer is swapped for a fresh one, so nothing is skipped
  perform setval(pg_get_serial_sequence('public.lx_ratings', 'id'), greatest((select max(id) from lx_ratings),
    (select max((r->>'id')::bigint) from jsonb_array_elements(coalesce(p->'ratings', '[]')) r), 1));
  insert into lx_ratings (id, app_id, device_hash, stars, review, name, status, changes_day, changes, created_at, updated_at)
    select case when exists (select 1 from lx_ratings o where o.id = x.id) then nextval(pg_get_serial_sequence('public.lx_ratings', 'id')) else x.id end,
           x.app_id, x.device_hash, x.stars, x.review, x.name,
           case when x.status = 'published' and x.review <> '' then 'pending' else x.status end, x.changes_day, x.changes, x.created_at, x.updated_at
    from jsonb_populate_recordset(null::lx_ratings, coalesce(p->'ratings', '[]')) x
    where exists (select 1 from lx_apps a where a.id = x.app_id)
      and not exists (select 1 from lx_ratings o where o.app_id = x.app_id and o.device_hash = x.device_hash);
  get diagnostics n_rat = row_count;

  perform setval(pg_get_serial_sequence('public.lx_activity', 'id'), greatest((select max(id) from lx_activity),
    (select max((r->>'id')::bigint) from jsonb_array_elements(coalesce(p->'activity', '[]')) r), 1));
  insert into lx_activity (id, at, who, action, app_id, detail)
    select case when exists (select 1 from lx_activity o where o.id = x.id) then nextval(pg_get_serial_sequence('public.lx_activity', 'id')) else x.id end,
           x.at, x.who, x.action, x.app_id, x.detail
    from jsonb_populate_recordset(null::lx_activity, coalesce(p->'activity', '[]')) x
    where not exists (select 1 from lx_activity o where o.at = x.at and o.who = x.who and o.action = x.action and o.app_id is not distinct from x.app_id);
  get diagnostics n_act = row_count;
  return jsonb_build_object('apps', n_apps, 'versions', n_ver, 'ratings', n_rat, 'activity', n_act);
end $$;

revoke all on function public.lx_make_copy(text), public.lx_restore(jsonb), public.lx_copy_now(), public.lx_copy_data(bigint) from public, anon, authenticated;
grant execute on function public.lx_copy_now(), public.lx_copy_data(bigint) to authenticated;

do $do$
begin
  if not exists (select 1 from lx_copies) then perform lx_make_copy('weekly'); end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lx-copy', '41 2 * * 0', $$select public.lx_make_copy('weekly')$$);
  end if;
end $do$;
