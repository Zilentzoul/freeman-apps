-- ════════════════════════════════════════════════════════════════════
--  LetxCode: the app list, versions, ratings and the Engine Room.
--  Supabase project "LetxCode" (vzxizzehiqqtnurjqzoj).
--  Safe to run more than once.
--
--  Rules for this file:
--  - every table has row security on, no policies, and no rights for anon or authenticated;
--  - the public reaches data only through the security definer functions below, which check every argument;
--  - errors the public can see are "CODE: plain words", never SQL text.
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto with schema extensions;

-- New tables, sequences and functions are not handed to the API roles by default (Supabase does, unless told).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

create or replace function public.lx_version() returns text language sql immutable as $$ select '1.0.0' $$;

-- ─────────────────────────── Helpers ───────────────────────────

-- Text from a person or an app: control characters and direction marks out, spaces trimmed, cut to length.
create or replace function public.lx_clean(p text, p_max int) returns text
language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(coalesce(p, ''),
    E'[\\x00-\\x08\\x0B-\\x1F\\x7F\u061C\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]', '', 'g')), greatest(p_max, 0))
$$;

create or replace function public.lx_is_version(p text) returns boolean
language sql immutable set search_path = public as $$ select coalesce(p ~ '^\d{1,6}(\.\d{1,6}){0,3}$', false) $$;

create or replace function public.lx_https(p text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?(/[^\s<>"]*)?$' and length(p) <= 500, false)
$$;

-- ─────────────────────────── Tables ───────────────────────────

create table if not exists public.lx_apps (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null check (length(name) between 1 and 40),
  tagline text not null default '' check (length(tagline) <= 90),
  description text not null default '' check (length(description) <= 600),
  category text not null default 'school' check (category in ('school', 'business', 'tools')),
  colour text not null default '#3b4fd8' check (colour ~ '^#[0-9a-f]{6}$'),
  icon_url text check (icon_url is null or public.lx_https(icon_url)),
  open_url text not null check (public.lx_https(open_url)),
  mirror_url text check (mirror_url is null or public.lx_https(mirror_url)),
  version_source text not null default 'none' check (version_source in ('file', 'github', 'none')),
  version_url text check (version_url is null or public.lx_https(version_url)),
  github_repo text check (github_repo is null or github_repo ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  listed boolean not null default false,
  removed_at timestamptz,
  unlisted_at timestamptz,          -- when it was last taken off the list (launchers label installed copies)
  position int not null default 100,
  created_at timestamptz not null default now()
);

alter table public.lx_apps add column if not exists unlisted_at timestamptz;

create table if not exists public.lx_versions (
  app_id text not null references public.lx_apps(id) on delete cascade,
  version text not null check (public.lx_is_version(version)),
  built text not null default '' check (length(built) <= 40),
  notes jsonb not null default '[]'::jsonb,
  seen_at timestamptz not null default now(),
  primary key (app_id, version)
);

create table if not exists public.lx_checks (
  id bigserial primary key,
  app_id text not null references public.lx_apps(id) on delete cascade,
  at timestamptz not null default now(),
  ok boolean not null,
  message text not null default '' check (length(message) <= 200)
);
create index if not exists lx_checks_app_at on public.lx_checks (app_id, at desc);

create table if not exists public.lx_ratings (
  id bigserial primary key,
  app_id text not null references public.lx_apps(id) on delete cascade,
  device_hash text not null,
  stars smallint not null check (stars between 1 and 5),
  review text not null default '' check (length(review) <= 600),
  name text not null default '' check (length(name) <= 40),
  status text not null default 'published' check (status in ('pending', 'published', 'hidden')),
  ip_hash text not null default '',
  changes_day date not null default current_date,
  changes int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (app_id, device_hash)
);
create index if not exists lx_ratings_app_status on public.lx_ratings (app_id, status, updated_at desc);

create table if not exists public.lx_rate_log (ip_hash text not null, at timestamptz not null default now());
create index if not exists lx_rate_log_ip_at on public.lx_rate_log (ip_hash, at);

create table if not exists public.lx_owners (email text primary key check (email = lower(email)));

create table if not exists public.lx_activity (
  id bigserial primary key,
  at timestamptz not null default now(),
  who text not null default '',
  action text not null,
  app_id text,
  detail jsonb not null default '{}'::jsonb
);

create table if not exists public.lx_pending (
  request_id bigint primary key,
  app_id text not null references public.lx_apps(id) on delete cascade,
  kind text not null check (kind in ('file', 'github')),
  at timestamptz not null default now()
);

-- Every table: row security on, no policies, no rights for the API roles.
do $$
declare t text;
begin
  foreach t in array array['lx_apps','lx_versions','lx_checks','lx_ratings','lx_rate_log','lx_owners','lx_activity','lx_pending'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke all on all sequences in schema public from public, anon, authenticated;

-- Version strings as numbers, so 2.11.0 sorts above 2.10.0.
create or replace function public.lx_vkey(p text) returns int[]
language sql immutable set search_path = public as $$ select string_to_array(p, '.')::int[] $$;

-- ─────────────────────────── The public catalog ───────────────────────────
-- Listed apps with their current version and notes, the stars (hidden ratings left out) and the last good check,
-- plus the apps taken off the list in the last year, so a launcher can label an installed copy "No longer offered".
create or replace function public.lx_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'apps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'tagline', a.tagline, 'description', a.description, 'category', a.category,
        'colour', a.colour, 'icon_url', a.icon_url, 'open_url', a.open_url, 'mirror_url', a.mirror_url,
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
      where not (a.listed and a.removed_at is null)
        and coalesce(a.removed_at, a.unlisted_at) > now() - interval '365 days'), '[]'::jsonb),
    'checked_at', now())
$$;
revoke all on function public.lx_catalog() from public;
grant execute on function public.lx_catalog() to anon, authenticated;
grant execute on function public.lx_version() to anon, authenticated;

-- ─────────────────────────── Rating and reviews ───────────────────────────

-- A one-way fingerprint: devices and addresses are never stored as they are.
create or replace function public.lx_hash(p text) returns text
language sql immutable set search_path = public as $$ select encode(extensions.digest(coalesce(p, '') || 'lx', 'sha256'), 'hex') $$;

-- The caller's address: the first entry Supabase's gateway puts in x-forwarded-for.
create or replace function public.lx_caller_ip() returns text
language sql stable set search_path = public as $$
  select btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json->>'x-forwarded-for', ''), ',', 1))
$$;

-- Rate an app from a launcher. The stars count at once; a review waits for LetxCode to read it. One rating per
-- device per app (rating again changes it), at most 3 changes a day per device, and 20 ratings an hour per address.
create or replace function public.lx_rate(p_app text, p_device uuid, p_stars int, p_review text default '', p_name text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_dev text; v_ip text; v_review text; v_name text; r lx_ratings; v_status text; v_avg numeric; v_n int;
begin
  if p_device is null then raise exception 'BAD_INPUT: This device could not be recognised. Try again.'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'BAD_STARS: Choose from 1 to 5 stars.'; end if;
  if not exists (select 1 from lx_apps where id = p_app and listed and removed_at is null) then
    raise exception 'NO_APP: That app is not in the list.';
  end if;
  v_review := lx_clean(p_review, 100000);
  if length(v_review) > 600 then raise exception 'TOO_LONG: Keep the review to 600 characters.'; end if;
  v_name := lx_clean(p_name, 40);
  v_dev := lx_hash(p_device::text);
  v_ip := lx_hash(lx_caller_ip());

  delete from lx_rate_log where at < now() - interval '1 day';
  if (select count(*) from lx_rate_log where ip_hash = v_ip and at > now() - interval '1 hour') >= 20 then
    raise exception 'TOO_MANY: Too many ratings from this connection. Try again in an hour.';
  end if;

  select * into r from lx_ratings where app_id = p_app and device_hash = v_dev for update;
  if found then
    if r.changes_day = current_date and r.changes >= 3 then
      raise exception 'TOO_MANY: You have changed this rating 3 times today. Try again tomorrow.';
    end if;
    -- new text is read first; the same text keeps where it was (a hidden review stays hidden)
    v_status := case when v_review = '' then 'published' when v_review = r.review then r.status else 'pending' end;
    update lx_ratings set stars = p_stars, review = v_review, name = v_name, status = v_status, ip_hash = v_ip,
      changes = case when changes_day = current_date then changes + 1 else 1 end, changes_day = current_date,
      updated_at = now()
    where id = r.id;
  else
    v_status := case when v_review = '' then 'published' else 'pending' end;
    begin
      insert into lx_ratings (app_id, device_hash, stars, review, name, status, ip_hash)
      values (p_app, v_dev, p_stars, v_review, v_name, v_status, v_ip);
    exception when unique_violation then   -- the same device sent twice at once: the first one counts
      raise exception 'BUSY: That rating was just sent. Try again in a moment.';
    end;
  end if;
  insert into lx_rate_log (ip_hash) values (v_ip);

  select round(avg(stars)::numeric, 1), count(*) into v_avg, v_n from lx_ratings where app_id = p_app and status <> 'hidden';
  return jsonb_build_object('stars_avg', v_avg, 'stars_n', v_n,
                            'review_status', case when v_review = '' then 'none' else v_status end);
end $$;

-- Published reviews of one app, 10 at a time, newest first. Never the device, the address or waiting text.
create or replace function public.lx_reviews(p_app text, p_page int default 0) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('stars', stars, 'review', review,
           'name', coalesce(nullif(name, ''), 'Someone'), 'at', updated_at) order by updated_at desc, id desc), '[]'::jsonb)
  from (select * from lx_ratings
        where app_id = p_app and status = 'published' and review <> ''
          and exists (select 1 from lx_apps a where a.id = p_app and a.listed and a.removed_at is null)
        order by updated_at desc, id desc
        limit 10 offset 10 * least(greatest(coalesce(p_page, 0), 0), 1000)) x
$$;

revoke all on function public.lx_rate(text, uuid, int, text, text), public.lx_reviews(text, int) from public;
grant execute on function public.lx_rate(text, uuid, int, text, text), public.lx_reviews(text, int) to anon, authenticated;
