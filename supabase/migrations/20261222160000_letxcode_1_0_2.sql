-- LetxCode 1.0.2: the Engine Room's Activity and System check, and an add that never overwrites. Re-runnable.
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.0.2' $$;

-- Adding an app whose link name is taken is refused (TAKEN) instead of becoming an edit.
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
          case when v_src = 'file' then p->>'version_url' end, case when v_src = 'github' then p->>'github_repo' end,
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

-- ─────────────────────────── Engine Room: Activity and System check (1.0.2) ───────────────────────────

-- Who changed what, newest first, 30 a page.
create or replace function public.lx_activity_list(p_page int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform lx_need_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object('at', at, 'who', who, 'action', action, 'app_id', app_id, 'detail', detail)
                     order by at desc, id desc)
    from (select * from lx_activity order by at desc, id desc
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
    'checked_at', now());
end $$;

revoke all on function public.lx_activity_list(int), public.lx_system() from public, anon, authenticated;
grant execute on function public.lx_activity_list(int), public.lx_system() to authenticated;
