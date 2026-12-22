-- LetxCode 1.1.1: keep-awake visits written down by the database, and version addresses in the public list for launcher 1.6.0.
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.1.1' $$;

-- 1.1.1: when the keep-awake job last visited. One row.
create table if not exists public.lx_awake (id int primary key default 1 check (id = 1), at timestamptz not null default now(), visits bigint not null default 1);
alter table public.lx_awake enable row level security;
revoke all on public.lx_awake from public, anon, authenticated;
grant all on public.lx_awake to service_role;

create or replace function public.lx_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'apps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'tagline', a.tagline, 'description', a.description, 'category', a.category,
        'colour', a.colour, 'icon_url', a.icon_url, 'open_url', a.open_url, 'mirror_url', a.mirror_url,
        'version_url', case when a.version_source = 'file' then a.version_url end,
        'version', v.version, 'built', v.built, 'notes', coalesce(v.notes, '[]'::jsonb),
        'stars_avg', r.avg, 'stars_n', coalesce(r.n, 0),
        'breakdown', jsonb_build_object('5', coalesce(r.s5, 0), '4', coalesce(r.s4, 0), '3', coalesce(r.s3, 0),
                                        '2', coalesce(r.s2, 0), '1', coalesce(r.s1, 0)),
        'last_ok_at', c.last_ok
      ) order by a.position, a.name)
      from lx_apps a
      left join lateral (select x.version, x.built, x.notes from lx_versions x where x.app_id = a.id
                         order by lx_vkey(x.version) desc limit 1) v on true
      left join lateral (select round(avg(stars)::numeric, 1) avg, count(*) n,
                                count(*) filter (where stars = 5) s5, count(*) filter (where stars = 4) s4,
                                count(*) filter (where stars = 3) s3, count(*) filter (where stars = 2) s2,
                                count(*) filter (where stars = 1) s1
                         from lx_ratings x where x.app_id = a.id and x.status <> 'hidden') r on true
      left join lateral (select max(at) last_ok from lx_checks x where x.app_id = a.id and x.ok) c on true
      where a.listed and a.removed_at is null), '[]'::jsonb),
    'removed', coalesce((
      select jsonb_agg(a.id order by a.id) from lx_apps a
      where not (a.listed and a.removed_at is null) and a.unlisted_at is not null   -- shown once, then taken off
        and coalesce(a.removed_at, a.unlisted_at) > now() - interval '365 days'), '[]'::jsonb),
    'checked_at', now())
$$;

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
    'last_visit_at', (select at from lx_awake),
    'last_copy_at', (select max(at) from lx_copies),
    'last_saved_at', (select max(at) from lx_activity where action = 'save_copy'),
    'checked_at', now());
end $$;

-- ─────────────────────────── Kept awake (1.1.1) ───────────────────────────
-- The keep-awake job calls this from outside every other day, and the System check shows when. Any visit from outside
-- keeps the project awake, so a call by anyone else does no harm; it writes at most once in 5 minutes.
create or replace function public.lx_visit() returns timestamptz
language plpgsql security definer set search_path = public as $$
begin
  insert into lx_awake as a (id) values (1)
    on conflict (id) do update set at = now(), visits = a.visits + 1 where a.at < now() - interval '5 minutes';
  return now();
end $$;
revoke all on function public.lx_visit() from public, anon, authenticated;
grant execute on function public.lx_visit() to anon, authenticated;
