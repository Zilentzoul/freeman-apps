create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.3.0' $$;

-- ── 1.3.0 Storage ──
-- Storage (1.3.0): how full the database, the files, Google Drive and the Google Sheets are, against the Supabase plan. Safe to run again.
-- One choice, the plan, sets every limit. Nothing here runs when a school opens a page: the owner's Storage page and the reader that
-- runs once a night in the owner's Google account are the only two that ask. No key, name or record is ever in a reading.
create table if not exists public.lx_room (
  id int primary key default 1 check (id = 1),
  plan text not null default 'auto' check (plan in ('auto', 'free', 'pro', 'team', 'own')),
  space_mb int not null default 500 check (space_mb between 100 and 1000000),       -- used with 'own' only
  files_mb int not null default 1024 check (files_mb between 100 and 100000000),    -- used with 'own' only
  warn int not null default 70 check (warn between 10 and 99),
  stop int not null default 90 check (stop between 11 and 100),
  google jsonb not null default '[]' check (jsonb_typeof(google) = 'array'),        -- the last reading of each Google account
  reader_key text                                                                   -- a fingerprint: the reader's key opens room_report and nothing else
);
alter table public.lx_room enable row level security;
revoke all on public.lx_room from public, anon, authenticated;
insert into public.lx_room (id) values (1) on conflict (id) do nothing;

-- One page for every app: after its round the reader leaves each app's own numbers here, so LetxCode's owner sees them together.
create table if not exists public.lx_room_apps (app text primary key check (char_length(app) between 2 and 40), at timestamptz not null default now(), ok boolean not null, data jsonb not null default '{}');
alter table public.lx_room_apps enable row level security;
revoke all on public.lx_room_apps from public, anon, authenticated;
create or replace function public.lx_room_plans() returns table (code text, name text, space_mb int, files_mb int) language sql immutable set search_path = '' as $$
  values ('free', 'Free', 500, 1024), ('pro', 'Pro', 8192, 102400), ('team', 'Team', 8192, 102400) $$;
-- A database can't ask which plan it is on. Its computer tells one half: a free one has half a gigabyte of memory, and only paid plans have more.
create or replace function public.lx_room_seen() returns text language sql stable set search_path = '' as $$
  select case when pg_catalog.pg_size_bytes(current_setting('effective_cache_size')) > 419430400 then 'pro' else 'free' end $$;
create or replace function public.lx_room_full(p_used bigint, p_limit bigint, p_warn int, p_stop int) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('used', p_used, 'limit', p_limit, 'pct', round(100.0 * p_used / nullif(p_limit, 0), 1),
    'state', case when 100.0 * p_used / nullif(p_limit, 0) >= p_stop then 'full' when 100.0 * p_used / nullif(p_limit, 0) >= p_warn then 'warn' else 'ok' end) $$;
create or replace function public.lx_room_all() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; u bigint := 0; n bigint := 0;
begin
  select x.plan picked, coalesce(h.code, 'own') plan, coalesce(h.name, 'Your own numbers') plan_name, coalesce(h.space_mb, x.space_mb) space_mb, coalesce(h.files_mb, x.files_mb) files_mb, x.warn, x.stop, x.google into r
    from public.lx_room x left join public.lx_room_plans() h on h.code = case x.plan when 'auto' then public.lx_room_seen() else x.plan end where x.id = 1;
  if to_regclass('storage.objects') is not null then begin execute 'select coalesce(sum((metadata->>''size'')::bigint), 0)::bigint, count(*) from storage.objects' into u, n; exception when others then u := 0; n := 0; end; end if;
  return jsonb_build_object('plan', r.plan, 'plan_name', r.plan_name, 'picked', r.picked, 'seen', public.lx_room_seen(), 'warn', r.warn, 'stop', r.stop,
    'space', public.lx_room_full(pg_catalog.pg_database_size(current_database()), r.space_mb::bigint * 1048576, r.warn, r.stop) || jsonb_build_object('limit_mb', r.space_mb),
    'files', public.lx_room_full(u, r.files_mb::bigint * 1048576, r.warn, r.stop) || jsonb_build_object('limit_mb', r.files_mb, 'files', n),
    'google', coalesce((select jsonb_agg(jsonb_build_object('account', a->>'account', 'at', a->>'at', 'old', (a->>'at')::timestamptz < now() - interval '3 days',
        'drive', public.lx_room_full((a->>'used')::bigint, (a->>'limit')::bigint, r.warn, r.stop) || jsonb_build_object('ours', (a->>'ours')::bigint),
        'sheets', coalesce((select jsonb_agg(jsonb_build_object('name', s->>'name') || public.lx_room_full((s->>'cells')::bigint, 10000000, r.warn, r.stop) order by (s->>'cells')::bigint desc) from jsonb_array_elements(a->'sheets') s), '[]')) order by a->>'account') from jsonb_array_elements(r.google) a), '[]'));
end $$;
-- the owner's page: the readings, the plans to choose from and what takes the most room
create or replace function public.lx_room_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.lx_need_owner();
  return public.lx_room_all() || jsonb_build_object('apps', coalesce((select jsonb_agg(jsonb_build_object('app', x.app, 'at', x.at, 'ok', x.ok) || x.data order by x.app) from public.lx_room_apps x), '[]'), 'plans', (select jsonb_agg(to_jsonb(h)) from public.lx_room_plans() h),
    'big', coalesce((select jsonb_agg(jsonb_build_object('name', relname, 'bytes', b) order by b desc) from (select c.relname, pg_catalog.pg_total_relation_size(c.oid) b from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 2 desc limit 5) t), '[]'));
end $$;
create or replace function public.lx_room_set(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.lx_room; o jsonb;
begin
  perform public.lx_need_owner();
  select * into r from public.lx_room where id = 1 for update; o := public.lx_room_all();
  begin
    r.plan := coalesce(p->>'plan', r.plan); r.warn := coalesce((p->>'warn')::int, r.warn); r.stop := coalesce((p->>'stop')::int, r.stop);
    if r.plan = 'own' then r.space_mb := coalesce((p->>'space_mb')::int, (o->'space'->>'limit_mb')::int); r.files_mb := coalesce((p->>'files_mb')::int, (o->'files'->>'limit_mb')::int); end if;
    if r.warn >= r.stop then raise exception 'x'; end if;
    update public.lx_room set plan = r.plan, warn = r.warn, stop = r.stop, space_mb = r.space_mb, files_mb = r.files_mb where id = 1;
  exception when others then raise exception 'BAD_ROOM: Use whole numbers: limits of at least 100 MB, and a warning below the point where it counts as full.'; end;
  perform public.lx_log((select lower(email) from auth.users where id = auth.uid()), 'set_room', null, jsonb_build_object('plan', r.plan));
  return public.lx_room_get();
end $$;

-- Once a night the reader leaves what it counted in Google and takes this app's own numbers away.
create or replace function public.room_report(p_key text, p_google jsonb default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; g jsonb; acc text := btrim(coalesce(p_google->>'account', ''));
begin
  select reader_key into k from public.lx_room where id = 1;
  if k is null or char_length(coalesce(p_key, '')) not between 32 and 200 or encode(sha256(convert_to(p_key, 'UTF8')), 'hex') <> k then raise exception 'NOT_ALLOWED'; end if;
  if p_google is not null then
    begin
      if acc = '' or char_length(acc) > 40 or jsonb_typeof(coalesce(p_google->'sheets', '[]')) <> 'array' or jsonb_array_length(coalesce(p_google->'sheets', '[]')) > 40 or (p_google->>'used')::bigint not between 0 and 1000000000000000 or (p_google->>'used') is null
        or (p_google->>'limit')::bigint not between 1 and 1000000000000000 or coalesce((p_google->>'ours')::bigint, 0) not between 0 and 1000000000000000 then raise exception 'x'; end if;
      select jsonb_build_object('account', acc, 'at', now(), 'used', (p_google->>'used')::bigint, 'limit', (p_google->>'limit')::bigint, 'ours', coalesce((p_google->>'ours')::bigint, 0),
        'sheets', coalesce((select jsonb_agg(jsonb_build_object('name', left(btrim(s->>'name'), 80), 'cells', least(greatest((s->>'cells')::bigint, 0), 100000000))) from jsonb_array_elements(p_google->'sheets') s where btrim(coalesce(s->>'name', '')) <> '' and s->>'cells' is not null), '[]')) into g;
    exception when others then raise exception 'BAD_READING'; end;
    update public.lx_room set google = (select coalesce(jsonb_agg(x), '[]') from (select x from jsonb_array_elements(google) x where x->>'account' <> acc order by x->>'at' desc limit 3) o) || g where id = 1;
  end if;
  return public.lx_room_all();
end $$;

create or replace function public.lx_room_part(m jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('used', greatest((m->>'used')::bigint, 0), 'limit', greatest((m->>'limit')::bigint, 1), 'pct', round((m->>'pct')::numeric, 1), 'state', case m->>'state' when 'full' then 'full' when 'warn' then 'warn' else 'ok' end) $$;
create or replace function public.room_board(p_key text, p_apps jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare k text; a jsonb; n int := 0;
begin
  select reader_key into k from public.lx_room where id = 1;
  if k is null or char_length(coalesce(p_key, '')) not between 32 and 200 or encode(sha256(convert_to(p_key, 'UTF8')), 'hex') <> k then raise exception 'NOT_ALLOWED'; end if;
  begin
    if jsonb_typeof(p_apps) <> 'array' or jsonb_array_length(p_apps) > 20 then raise exception 'x'; end if;
    for a in select * from jsonb_array_elements(p_apps) loop
      insert into public.lx_room_apps (app, at, ok, data) values (btrim(a->>'app'), now(), (a->'space'->>'used') is not null,
        case when (a->'space'->>'used') is null then '{}'::jsonb else jsonb_build_object('plan', left(coalesce(a->>'plan_name', ''), 30), 'space', public.lx_room_part(a->'space'), 'files', public.lx_room_part(a->'files')) end)
      on conflict (app) do update set at = case when excluded.ok then excluded.at else lx_room_apps.at end, ok = excluded.ok, data = case when excluded.ok then excluded.data else lx_room_apps.data end;
      n := n + 1;
    end loop;
  exception when others then raise exception 'BAD_READING'; end;
  delete from public.lx_room_apps where at < now() - interval '60 days';
  return n;
end $$;
revoke all on function public.lx_room_part(jsonb), public.room_board(text, jsonb) from public, anon, authenticated;
grant execute on function public.room_board(text, jsonb) to anon;

revoke all on function public.lx_room_plans(), public.lx_room_seen(), public.lx_room_full(bigint, bigint, int, int), public.lx_room_all(), public.lx_room_get(), public.lx_room_set(jsonb), public.room_report(text, jsonb) from public, anon, authenticated;
grant execute on function public.room_report(text, jsonb) to anon;
grant execute on function public.lx_room_get(), public.lx_room_set(jsonb) to authenticated;
