-- LetxCode 1.0.2: the Engine Room's Activity and System check. Re-runnable.
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.0.2' $$;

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
    'api_grants', (select count(*) from information_schema.role_table_grants where table_schema = 'public'
                    and table_name like 'lx\_%' and grantee in ('anon', 'authenticated')),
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
