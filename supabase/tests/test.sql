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
