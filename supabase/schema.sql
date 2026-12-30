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

create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.4.0' $$;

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
  select coalesce(p ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?(/[^\s<>"]*)?$' and length(p) <= 500
    -- a named public host: not an address written as numbers, not localhost or a local-only name
    and substring(p from '^https://([^/:]+)') ~ '\.[A-Za-z][A-Za-z0-9-]*$'
    and lower(substring(p from '^https://([^/:]+)')) !~ '(^|\.)(localhost|local|internal|home|lan)$', false)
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

-- A secret key, made once inside the database, so fingerprints of devices and addresses cannot be reversed by
-- someone who knows this file (the repository is public).
create table if not exists public.lx_secret (id int primary key default 1 check (id = 1), key bytea not null);
insert into public.lx_secret (key) values (extensions.gen_random_bytes(32)) on conflict (id) do nothing;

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

-- 1.1.1: when the keep-awake job last visited. One row.
create table if not exists public.lx_awake (id int primary key default 1 check (id = 1), at timestamptz not null default now(), visits bigint not null default 1);

-- Every table: row security on, no policies, no rights for the API roles.
do $$
declare t text;
begin
  foreach t in array array['lx_apps','lx_versions','lx_checks','lx_ratings','lx_rate_log','lx_owners','lx_activity','lx_pending','lx_secret','lx_copies','lx_awake'] loop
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
revoke all on function public.lx_catalog() from public;
grant execute on function public.lx_catalog() to anon, authenticated;
grant execute on function public.lx_version() to anon, authenticated;

-- ─────────────────────────── Rating and reviews ───────────────────────────

-- A one-way fingerprint: devices and addresses are never stored as they are.
create or replace function public.lx_hash(p text) returns text
language sql stable security definer set search_path = public as $$
  select encode(extensions.hmac(convert_to(coalesce(p, ''), 'UTF8'), (select key from lx_secret where id = 1), 'sha256'), 'hex')
$$;

-- The caller's address as Supabase's gateway (Cloudflare) saw it: cf-connecting-ip, else the last entry of
-- x-forwarded-for (the one the gateway added). The first entry is whatever the caller wrote, so it is never used.
create or replace function public.lx_caller_ip() returns text
language sql stable set search_path = public as $$
  with h as (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json j)
  select coalesce(nullif(btrim(j->>'cf-connecting-ip'), ''),
                  btrim((regexp_split_to_array(coalesce(j->>'x-forwarded-for', ''), ','))[
                    cardinality(regexp_split_to_array(coalesce(j->>'x-forwarded-for', ''), ','))]), '')
  from h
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
    v_status := case when r.status = 'hidden' then 'hidden'      -- LetxCode hid it: rating again cannot undo that
                     when v_review = '' then 'published' when v_review = r.review then r.status else 'pending' end;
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

-- ─────────────────────────── The Engine Room (owners only) ───────────────────────────

-- An owner: signed in, with an email on the owners list that Supabase has confirmed.
create or replace function public.lx_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'role', '') = 'authenticated'
     and exists (select 1 from auth.users u join lx_owners o on o.email = lower(u.email)
                 where u.id = auth.uid() and u.email_confirmed_at is not null)
     -- 1.2.0: a token works for up to an hour after its sign-in was ended elsewhere; here it stops at once
     and (coalesce(auth.jwt()->>'session_id', '') = '' or exists (select 1 from auth.sessions s
                 where s.id::text = auth.jwt()->>'session_id' and s.user_id = auth.uid()))
$$;

create or replace function public.lx_need_owner() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not lx_is_owner() then raise exception 'NOT_OWNER: Only LetxCode''s owner can do that. Sign in again.'; end if;
  return (select lower(email) from auth.users where id = auth.uid());
end $$;

create or replace function public.lx_log(p_who text, p_action text, p_app text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into lx_activity (who, action, app_id, detail) values (p_who, p_action, p_app, coalesce(p_detail, '{}'::jsonb))
$$;

-- Every app, with its current version, its last 5 checks, its stars and its waiting reviews.
create or replace function public.lx_admin_apps() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform lx_need_owner();
  return coalesce((
    select jsonb_agg(to_jsonb(a) || jsonb_build_object(
      'version', (select version from lx_versions v where v.app_id = a.id order by lx_vkey(v.version) desc limit 1),
      'checks', coalesce((select jsonb_agg(jsonb_build_object('at', c.at, 'ok', c.ok, 'message', c.message) order by c.at desc)
                          from (select * from lx_checks c where c.app_id = a.id order by at desc limit 5) c), '[]'::jsonb),
      'stars_avg', (select round(avg(stars)::numeric, 1) from lx_ratings r where r.app_id = a.id and r.status <> 'hidden'),
      'stars_n', (select count(*) from lx_ratings r where r.app_id = a.id and r.status <> 'hidden'),
      'pending', (select count(*) from lx_ratings r where r.app_id = a.id and r.status = 'pending'))
      order by a.removed_at nulls first, a.position, a.name)
    from lx_apps a), '[]'::jsonb);
end $$;

-- Add or change an app. Whether it is shown is set when it is added, then by lx_set_listed.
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

create or replace function public.lx_order_apps(p_ids text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  if p_ids is null or cardinality(p_ids) > 500 then raise exception 'BAD_INPUT: Send the apps in their new order.'; end if;
  update lx_apps a set position = 10 * o.n from unnest(p_ids) with ordinality o(id, n) where a.id = o.id;
  perform lx_log(v_who, 'order_apps', null, jsonb_build_object('ids', to_jsonb(p_ids)));
end $$;

-- Show or hide an app. Showing it again also brings back an app that was removed.
create or replace function public.lx_set_listed(p_app text, p_listed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  update lx_apps set listed = coalesce(p_listed, false),
    unlisted_at = case when coalesce(p_listed, false) then null when listed then now() else unlisted_at end,
    removed_at = case when coalesce(p_listed, false) then null else removed_at end
  where id = p_app;
  if not found then raise exception 'NO_APP: That app is not in the list.'; end if;
  perform lx_log(v_who, 'set_listed', p_app, jsonb_build_object('listed', coalesce(p_listed, false)));
end $$;

-- Remove an app: off the list for good, its rows kept so launchers can say "No longer offered by LetxCode".
create or replace function public.lx_remove_app(p_app text) returns void
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  update lx_apps set removed_at = now(), unlisted_at = case when listed then now() else unlisted_at end, listed = false
  where id = p_app;
  if not found then raise exception 'NO_APP: That app is not in the list.'; end if;
  perform lx_log(v_who, 'remove_app', p_app);
end $$;

-- Words to search for, as an ILIKE pattern that takes % _ and \\ as plain text (null when there are no words).
create or replace function public.lx_like(p text) returns text
language sql immutable set search_path = public as $$
  select case when btrim(coalesce(p, '')) = '' then null
    else '%' || replace(replace(replace(left(btrim(p), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
revoke all on function public.lx_like(text) from public, anon, authenticated;

-- 1.0.3: a search: one app, a number of stars, and words in the review or the name (taken as plain text).
drop function if exists public.lx_reviews_admin(text, int);
create or replace function public.lx_reviews_admin(p_status text, p_page int default 0, p_app text default null,
                                                   p_stars int default null, p_query text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_q text := lx_like(p_query);
begin
  perform lx_need_owner();
  if p_status not in ('pending', 'published', 'hidden', 'stars') then raise exception 'BAD_INPUT: Choose Waiting, Published, Stars only or Hidden.'; end if;
  if p_stars is not null and p_stars not between 1 and 5 then raise exception 'BAD_INPUT: Stars are 1 to 5.'; end if;
  -- 1.1.2: ratings with no words, one line for each app and connection, so many made from one place are seen and can be
  -- taken out of the score together. The connection itself is never sent.
  if p_status = 'stars' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', g.ids[1], 'ids', to_jsonb(g.ids), 'n', cardinality(g.ids), 'app_id', g.app_id, 'app', a.name,
               'stars', g.avg, 'review', '', 'name', '', 'status', 'published', 'at', g.at) order by g.at desc, g.ids[1] desc)
      from (select x.app_id, (array_agg(x.id order by x.id desc))[1:200] ids, round(avg(x.stars)::numeric, 1) avg, max(x.updated_at) at
            from lx_ratings x where x.status = 'published' and x.review = ''
              and (nullif(p_app, '') is null or x.app_id = p_app) and (p_stars is null or x.stars = p_stars) and (v_q is null or x.name ilike v_q)
            group by x.app_id, case when x.ip_hash = '' then x.id::text else x.ip_hash end
            order by max(x.updated_at) desc, max(x.id) desc limit 20 offset 20 * least(greatest(coalesce(p_page, 0), 0), 1000)) g
      join lx_apps a on a.id = g.app_id), '[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'app_id', r.app_id, 'app', a.name, 'stars', r.stars, 'review', r.review,
             'name', r.name, 'status', r.status, 'at', r.updated_at) order by r.updated_at desc, r.id desc)
    from (select * from lx_ratings x where x.status = p_status and (x.review <> '' or p_status = 'hidden')
            and (nullif(p_app, '') is null or x.app_id = p_app)
            and (p_stars is null or x.stars = p_stars)
            and (v_q is null or x.review ilike v_q or x.name ilike v_q)
          order by x.updated_at desc, x.id desc limit 20 offset 20 * least(greatest(coalesce(p_page, 0), 0), 1000)) r
    join lx_apps a on a.id = r.app_id), '[]'::jsonb);
end $$;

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

-- Check one app's version now. Where the database cannot reach the web (pg_net missing), say so in its checks.
create or replace function public.lx_check_now(p_app text) returns void
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  if not exists (select 1 from lx_apps where id = p_app) then raise exception 'NO_APP: That app is not in the list.'; end if;
  if to_regprocedure('public.lx_check_one(text)') is not null then
    execute 'select public.lx_check_one($1)' using p_app;
  else
    insert into lx_checks (app_id, ok, message) values (p_app, false, 'Version checks are not set up on this database.');
  end if;
  perform lx_log(v_who, 'check_now', p_app);
end $$;

revoke all on function public.lx_is_owner(), public.lx_need_owner(), public.lx_log(text, text, text, jsonb),
  public.lx_admin_apps(), public.lx_save_app(jsonb), public.lx_order_apps(text[]), public.lx_set_listed(text, boolean),
  public.lx_remove_app(text), public.lx_reviews_admin(text, int, text, int, text), public.lx_moderate(bigint[], text), public.lx_check_now(text)
  from public, anon, authenticated;
grant execute on function public.lx_is_owner() to anon, authenticated;
grant execute on function public.lx_admin_apps(), public.lx_save_app(jsonb), public.lx_order_apps(text[]),
  public.lx_set_listed(text, boolean), public.lx_remove_app(text), public.lx_reviews_admin(text, int, text, int, text),
  public.lx_moderate(bigint[], text), public.lx_check_now(text) to authenticated;

-- ─────────────────────────── Version checks ───────────────────────────

-- Read one answer from an app's version file (kind 'file') or its latest GitHub release (kind 'github').
-- Every answer is logged as a check; a version is added only when it is newer than the one shown.
-- Notes become plain text: at most 3 releases of 6 items, each at most 300 characters.
create or replace function public.lx_ingest(p_app text, p_status int, p_body text, p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  j jsonb; v_ver text; v_built text; v_notes jsonb := '[]'::jsonb; rel jsonb; it jsonb; items jsonb; line text;
  v_cur text; v_msg text; v_ok boolean := false;
begin
  begin
    if coalesce(p_status, 0) <> 200 then
      v_msg := case when p_kind = 'github' then 'Couldn''t reach GitHub' else 'Couldn''t reach the version file' end
               || case when coalesce(p_status, 0) = 0 then ' (no answer)' else ' (' || p_status || ')' end;
    elsif length(coalesce(p_body, '')) > 65536 then
      v_msg := 'The version file is too large';
    else
      begin
        j := p_body::jsonb;
      exception when others then j := null;
      end;
      if j is null or jsonb_typeof(j) <> 'object' then
        v_msg := 'The version file isn''t readable';
      elsif p_kind = 'github' then
        v_ver := regexp_replace(coalesce(j->>'tag_name', ''), '^[vV]', '');
        v_built := left(coalesce(j->>'published_at', ''), 10);
        items := '[]'::jsonb;
        foreach line in array string_to_array(coalesce(j->>'body', ''), E'\n') loop
          -- plain text: no carriage return, no Markdown bold or code marks
          line := lx_clean(regexp_replace(regexp_replace(line, E'\r$', ''), '\*\*|`', '', 'g'), 100000);
          if line like '- %' and jsonb_array_length(items) < 6 and lx_clean(substr(line, 3), 300) <> '' then
            items := items || to_jsonb(lx_clean(substr(line, 3), 300));
          end if;
        end loop;
        if lx_is_version(v_ver) then
          v_notes := jsonb_build_array(jsonb_build_object('version', v_ver, 'date', lx_clean(v_built, 40), 'items', items));
        end if;
      else
        v_ver := j->>'version';
        v_built := coalesce(j->>'built', j->>'date', '');
        if jsonb_typeof(j->'notes') = 'array' then
          for rel in select x from jsonb_array_elements(j->'notes') x limit 50 loop
            exit when jsonb_array_length(v_notes) >= 3;
            continue when jsonb_typeof(rel) <> 'object' or not lx_is_version(rel->>'version');
            items := '[]'::jsonb;
            if jsonb_typeof(rel->'items') = 'array' then
              for it in select x from jsonb_array_elements(rel->'items') x limit 50 loop
                exit when jsonb_array_length(items) >= 6;
                continue when jsonb_typeof(it) <> 'string' or lx_clean(it #>> '{}', 300) = '';
                items := items || to_jsonb(lx_clean(it #>> '{}', 300));
              end loop;
            end if;
            v_notes := v_notes || jsonb_build_object('version', rel->>'version',
                         'date', lx_clean(coalesce(rel->>'date', rel->>'built', ''), 40), 'items', items);
          end loop;
        end if;
      end if;
      if v_msg is null and not lx_is_version(v_ver) then
        v_msg := 'The version file has no version number like 2.11.0';
      end if;
    end if;

    if v_msg is null then
      v_ok := true;
      select version into v_cur from lx_versions where app_id = p_app order by lx_vkey(version) desc limit 1;
      if v_cur is null or lx_vkey(v_ver) > lx_vkey(v_cur) then
        insert into lx_versions (app_id, version, built, notes) values (p_app, v_ver, lx_clean(v_built, 40), v_notes)
        on conflict (app_id, version) do nothing;
        v_msg := 'New version ' || v_ver;
      else
        v_msg := 'Up to date at ' || v_cur;
      end if;
    end if;
  exception when others then
    v_ok := false; v_msg := 'The version file isn''t readable';
  end;

  insert into lx_checks (app_id, ok, message) values (p_app, v_ok, left(v_msg, 200));
  delete from lx_checks where app_id = p_app and id not in
    (select id from lx_checks where app_id = p_app order by at desc, id desc limit 50);
  return v_ok;
end $$;
revoke all on function public.lx_ingest(text, int, text, text), public.lx_hash(text), public.lx_caller_ip(),
  public.lx_clean(text, int), public.lx_is_version(text), public.lx_https(text), public.lx_vkey(text) from public, anon, authenticated;

-- The network side, made only where pg_net exists (the live project; not the local test database).
do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    execute $f$
      create or replace function public.lx_check_one(p_app text) returns bigint
      language plpgsql security definer set search_path = public as $$
      declare a lx_apps; v_id bigint; v_url text;
      begin
        select * into a from lx_apps where id = p_app;
        if not found or a.version_source = 'none' then return null; end if;
        v_url := case a.version_source when 'file' then a.version_url
                 else 'https://api.github.com/repos/' || a.github_repo || '/releases/latest' end;
        if not lx_https(v_url) then return null; end if;
        select net.http_get(url := v_url,
                            headers := jsonb_build_object('User-Agent', 'LetxCode-version-check', 'Accept', 'application/json'),
                            timeout_milliseconds := 5000) into v_id;
        insert into lx_pending (request_id, app_id, kind) values (v_id, p_app, a.version_source);
        return v_id;
      end $$;

      create or replace function public.lx_check_all() returns int
      language plpgsql security definer set search_path = public as $$
      declare a record; n int := 0;
      begin
        for a in select id from lx_apps where listed and removed_at is null and version_source <> 'none' loop
          perform lx_check_one(a.id); n := n + 1;
        end loop;
        return n;
      end $$;

      -- Read the answers that have come back and check them; give up on any with no answer after 10 minutes.
      create or replace function public.lx_collect() returns int
      language plpgsql security definer set search_path = public as $$
      declare p record; r record; n int := 0;
      begin
        for p in select * from lx_pending order by at loop
          select status_code, content, timed_out, error_msg into r from net._http_response where id = p.request_id;
          if found then
            perform lx_ingest(p.app_id, case when r.timed_out or r.error_msg is not null then 0 else r.status_code end,
                              r.content, p.kind);
            delete from lx_pending where request_id = p.request_id; n := n + 1;
          elsif p.at < now() - interval '10 minutes' then
            perform lx_ingest(p.app_id, 0, null, p.kind);
            delete from lx_pending where request_id = p.request_id; n := n + 1;
          end if;
        end loop;
        return n;
      end $$;

      revoke all on function public.lx_check_one(text), public.lx_check_all(), public.lx_collect() from public, anon, authenticated;
    $f$;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lx-check', '7 * * * *', 'select public.lx_check_all()');
    perform cron.schedule('lx-collect', '* * * * *', 'select public.lx_collect()');
    perform cron.schedule('lx-tidy', '17 3 * * *',
      $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
  end if;
end $outer$;

-- ─────────────────────────── Engine Room: Activity and System check (1.0.2) ───────────────────────────

-- Who changed what, newest first, 30 a page.
-- 1.0.3: a search (words in who, which app, or what changed) and a kind: apps, reviews or checks.
drop function if exists public.lx_activity_list(int);
create or replace function public.lx_activity_list(p_page int default 0, p_query text default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := lx_like(p_query); v_actions text[];
begin
  perform lx_need_owner();
  v_actions := case coalesce(nullif(p_kind, ''), 'all')
    when 'all' then null
    when 'apps' then array['save_app', 'order_apps', 'set_listed', 'remove_app']
    when 'reviews' then array['moderate']
    when 'checks' then array['check_now']
    when 'signin' then array['set_username', 'set_password'] end;
  if coalesce(nullif(p_kind, ''), 'all') not in ('all', 'apps', 'reviews', 'checks', 'signin') then
    raise exception 'BAD_INPUT: Choose all changes, apps, reviews, checks or sign-in.';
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
              when 'check_now' then 'Checked version' when 'save_copy' then 'Saved a copy of everything'
              when 'set_username' then case when x.detail->>'removed' = 'true' then 'Stopped using a username' else 'Changed the username' end
              when 'set_password' then 'Changed the password' end, coalesce(x.detail->>'name', a.name, x.app_id), x.app_id, a.name, x.who) ilike v_q)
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
    'last_visit_at', (select at from lx_awake),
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

-- ─────────────────────────── Signing in with a username (1.2.0) ───────────────────────────
-- The owner may choose a username. Supabase signs in with an email, so the sign-in page first asks the database which
-- email belongs to a username, and is told only when the password is right as well: a wrong password and a username that
-- does not exist get the same answer, after the same work. 10 wrong tries in 15 minutes pause that connection, and 50
-- from everywhere pause that username. 300 altogether pause every username, so checking passwords never keeps the
-- database busy. The email still signs in. Tries are kept for a day, as fingerprints only.
alter table public.lx_owners add column if not exists username text;
create unique index if not exists lx_owners_username on public.lx_owners (lower(username)) where username is not null;
create table if not exists public.lx_signin_tries (
  id bigserial primary key,
  name_hash text not null,
  ip_hash text not null,
  at timestamptz not null default now()
);
create index if not exists lx_signin_tries_ip on public.lx_signin_tries (ip_hash, at);
create index if not exists lx_signin_tries_name on public.lx_signin_tries (name_hash, at);
alter table public.lx_signin_tries enable row level security;
revoke all on public.lx_signin_tries from public, anon, authenticated;
revoke all on sequence public.lx_signin_tries_id_seq from public, anon, authenticated;
grant all on public.lx_signin_tries to service_role;

create or replace function public.lx_sign_in_email(p_username text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_name text := lower(btrim(coalesce(p_username, ''))); v_pass text := coalesce(p_password, '');
  v_nh text; v_ih text; v_try bigint; v_email text; v_hash text; v_right boolean;
begin
  v_nh := lx_hash('signin name:' || left(v_name, 200)); v_ih := lx_hash('signin from:' || lx_caller_ip());
  perform pg_advisory_xact_lock(hashtextextended(v_ih, 0));   -- tries sent at once are counted one after the other,
  perform pg_advisory_xact_lock(hashtextextended(v_nh, 0));   -- by connection first and then by username, so two never wait for each other
  delete from lx_signin_tries where at < now() - interval '1 day';
  if (select count(*) from lx_signin_tries where ip_hash = v_ih and at > now() - interval '15 minutes') >= 10
     or (select count(*) from lx_signin_tries where name_hash = v_nh and at > now() - interval '15 minutes') >= 50
     or (select count(*) from lx_signin_tries where at > now() - interval '15 minutes') >= 300 then
    return jsonb_build_object('error', 'TOO_MANY');
  end if;
  insert into lx_signin_tries (name_hash, ip_hash) values (v_nh, v_ih) returning id into v_try;
  select lower(u.email), u.encrypted_password into v_email, v_hash
    from lx_owners o join auth.users u on lower(u.email) = o.email
    where v_name <> '' and lower(o.username) = v_name and u.email_confirmed_at is not null and coalesce(u.encrypted_password, '') <> ''
    limit 1;
  -- for an unknown username the same work is done against a password nobody has, so the time taken says nothing
  v_right := extensions.crypt(left(v_pass, 200), coalesce(v_hash, '$2a$10$7EqJtq98hPqEX7fNZaFWoOhi5BWX4nHkm0yC5r3n5f8cVQ7Y2v9e6')) = v_hash;
  if v_right is not true then return jsonb_build_object('email', null); end if;
  delete from lx_signin_tries where id = v_try;
  return jsonb_build_object('email', v_email);
end $$;

-- Who is signed in, and the username they chose.
create or replace function public.lx_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  return jsonb_build_object('email', v_who, 'username', coalesce((select username from lx_owners where email = v_who), ''));
end $$;

-- Choose, change or (with nothing) stop using a username.
create or replace function public.lx_set_username(p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner(); v_name text := btrim(coalesce(p_username, ''));
begin
  if v_name <> '' and v_name !~ '^[A-Za-z0-9._-]{3,32}$' then
    raise exception 'BAD_USERNAME: Use 3 to 32 letters, numbers, dots, dashes or underscores, without spaces.';
  end if;
  begin
    update lx_owners set username = nullif(v_name, '') where email = v_who;
  exception when unique_violation then raise exception 'TAKEN: That username is taken. Choose another.';
  end;
  perform lx_log(v_who, 'set_username', null, jsonb_build_object('removed', v_name = ''));
  return jsonb_build_object('username', v_name);
end $$;

-- Supabase changes the password; this writes in Activity that it happened (never the password).
create or replace function public.lx_password_changed() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform lx_log(lx_need_owner(), 'set_password', null);
end $$;

revoke all on function public.lx_sign_in_email(text, text), public.lx_me(), public.lx_set_username(text), public.lx_password_changed()
  from public, anon, authenticated;
grant execute on function public.lx_sign_in_email(text, text) to anon, authenticated;
grant execute on function public.lx_me(), public.lx_set_username(text), public.lx_password_changed() to authenticated;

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

-- ── 1.4.0 Maintenance ──
-- ─────────────────────────── Maintenance checks (1.4.0) ───────────────────────────
-- The owner picks apps and presses one button, or sets a day. The database gives the mail script (Enquiries.gs and Care.gs, in the owner's
-- own Google account) a one-time code. The script asks what to look at with that code, looks at every address the way a visitor does,
-- emails the report as a PDF, and leaves the findings here. No visitor's page waits for any of it, and it changes nothing anywhere.
create table if not exists public.lx_care_sites (
  id bigint generated always as identity primary key, app text not null check (char_length(app) between 2 and 40), name text not null check (char_length(name) between 2 and 60),
  host text not null check (host in ('Netlify', 'Cloudflare', 'Supabase', 'Other')), url text not null unique check (url ~ '^https://[a-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$'),
  words text not null default '' check (char_length(words) <= 80), version_path text not null default '' check (version_path = '' or version_path ~ '^/[A-Za-z0-9._/-]{1,80}$'),
  key text not null default '' check (char_length(key) <= 300 and key !~* 'secret|service_role'), version_fn text not null default '' check (version_fn = '' or version_fn ~ '^[a-z][a-z0-9_]{1,60}$'), closed text not null default '' check (closed = '' or closed ~ '^[a-z][a-z0-9_]{1,60}$'),
  checked boolean not null default true, position int not null default 100);
create table if not exists public.lx_care_runs (
  id bigint generated always as identity primary key, at timestamptz not null default now(), by_owner boolean not null default true, state text not null default 'waiting' check (state in ('waiting', 'running', 'done', 'failed')),
  sites bigint[] not null, code_hash text, code_until timestamptz, done_at timestamptz, wrong int, care int, fine int, mailed boolean, problem text not null default '', result jsonb);
create index if not exists lx_care_runs_at on public.lx_care_runs (at desc);
create table if not exists public.lx_care_set (id int primary key default 1 check (id = 1), every text not null default 'off' check (every in ('off', 'day', 'week', 'month')), weekday int not null default 1 check (weekday between 0 and 6), hour int not null default 5 check (hour between 0 and 23), quiet boolean not null default false, last_due date);
insert into public.lx_care_set (id) values (1) on conflict (id) do nothing;
do $$ declare t text; begin foreach t in array array['lx_care_sites', 'lx_care_runs', 'lx_care_set'] loop execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); end loop; end $$;
revoke all on sequence public.lx_care_sites_id_seq, public.lx_care_runs_id_seq from public, anon, authenticated;

-- every address that is live on the day this was written; more are added, changed or left out in the Engine Room
insert into public.lx_care_sites (app, name, host, url, words, version_path, position) select * from (values
  ('Sankofa Schools', 'Schools site', 'Cloudflare', 'https://sankofa-schools.pages.dev', 'Sankofa', '/assets/version.json', 10), ('Sankofa Schools', 'Schools site', 'Netlify', 'https://sankofa-schools.netlify.app', 'Sankofa', '/assets/version.json', 11),
  ('Sankofa Schools', 'Engine Room', 'Cloudflare', 'https://sankofa-schools.pages.dev/engine/', 'Sankofa', '', 12), ('Sankofa Schools', 'Engine Room', 'Netlify', 'https://sankofa-schools.netlify.app/engine/', 'Sankofa', '', 13),
  ('FKA portals', 'Administrators', 'Cloudflare', 'https://admin-e.pages.dev', 'Admin', '/assets/version.json', 20), ('FKA portals', 'Administrators', 'Netlify', 'https://fka-admin.netlify.app', 'Admin', '/assets/version.json', 21),
  ('FKA portals', 'Teachers', 'Cloudflare', 'https://teach-e.pages.dev', 'Teacher', '/assets/version.json', 22), ('FKA portals', 'Teachers', 'Netlify', 'https://fka-staff.netlify.app', 'Teacher', '/assets/version.json', 23),
  ('FKA portals', 'Students', 'Cloudflare', 'https://stud-e.pages.dev', 'Student', '/assets/version.json', 24), ('FKA portals', 'Students', 'Netlify', 'https://fkakids.netlify.app', 'Student', '/assets/version.json', 25),
  ('FKA portals', 'Parents', 'Cloudflare', 'https://pa-e.pages.dev', 'Parent', '/assets/version.json', 26), ('FKA portals', 'Parents', 'Netlify', 'https://fkap.netlify.app', 'Parent', '/assets/version.json', 27),
  ('TimeMaster', 'Schools site', 'Cloudflare', 'https://timemas.pages.dev', 'TimeMaster', '/assets/version.json', 30), ('TimeMaster', 'Schools site', 'Netlify', 'https://fka-tmaster.netlify.app', 'TimeMaster', '/assets/version.json', 31),
  ('TimeMaster', 'Control Room', 'Cloudflare', 'https://timemas-control.pages.dev', 'Control Room', '/assets/version.json', 32), ('TimeMaster', 'Control Room', 'Netlify', 'https://fka-tmaster-control.netlify.app', 'Control Room', '/assets/version.json', 33),
  ('VoxPulse', 'Schools site', 'Cloudflare', 'https://fka-voxpulse.pages.dev', 'VoxPulse', '/assets/version.json', 40), ('VoxPulse', 'Schools site', 'Netlify', 'https://fka-voxpulse.netlify.app', 'VoxPulse', '/assets/version.json', 41),
  ('VoxPulse', 'Engine Room', 'Cloudflare', 'https://fka-voxpulse-engine.pages.dev', 'VoxPulse', '/assets/version.json', 42), ('VoxPulse', 'Engine Room', 'Netlify', 'https://fka-voxpulse-engine.netlify.app', 'VoxPulse', '/assets/version.json', 43),
  ('LetxCode', 'Website', 'Cloudflare', 'https://letxcode.pages.dev', 'LetxCode', '/version.json', 50), ('LetxCode', 'Website', 'Netlify', 'https://letxcode.netlify.app', 'LetxCode', '/version.json', 51),
  ('LetxCode', 'LetxCode Apps', 'Cloudflare', 'https://letxcode-apps.pages.dev', 'LetxCode', '', 52), ('LetxCode', 'LetxCode Apps', 'Netlify', 'https://letxcode-apps.netlify.app', 'LetxCode', '', 53),
  ('LetxCode', 'Apps Engine Room', 'Cloudflare', 'https://letxcode-apps.pages.dev/engine/', 'Engine Room', '/engine/version.json', 54), ('LetxCode', 'Apps Engine Room', 'Netlify', 'https://letxcode-apps.netlify.app/engine/', 'Engine Room', '/engine/version.json', 55),
  ('LetxCode', 'LetxCode Team', 'Cloudflare', 'https://letxcode-team.pages.dev', 'LetxCode', '/version.json', 56), ('LetxCode', 'LetxCode Team', 'Netlify', 'https://letxcode-team.netlify.app', 'LetxCode', '/version.json', 57),
  ('LetxCode', 'Join LetxCode', 'Cloudflare', 'https://join-letxcode.pages.dev', 'LetxCode', '/version.json', 58), ('LetxCode', 'Join LetxCode', 'Netlify', 'https://join-letxcode.netlify.app', 'LetxCode', '/version.json', 59),
  ('Freeman''s Hub', 'Hub', 'Cloudflare', 'https://hub-e.pages.dev', '', '', 60), ('Freeman''s Hub', 'Hub', 'Netlify', 'https://hub-e.netlify.app', '', '', 61),
  ('LoveToRead', 'Website', 'Netlify', 'https://lovetoread.netlify.app', '', '', 70), ('Portfolio', 'Website', 'Cloudflare', 'https://ffasante.pages.dev', 'Felix', '', 80), ('Portfolio', 'Website', 'Netlify', 'https://ffasante.netlify.app', 'Felix', '', 81)) v
  where not exists (select 1 from public.lx_care_sites);
insert into public.lx_care_sites (app, name, host, url, key, version_fn, closed, position) select * from (values
  ('Sankofa Schools', 'Database', 'Supabase', 'https://uvolckuoubmcnwmysdjz.supabase.co', 'sb_publishable_olUcf7FyA1K6m79hBwQfjg_OBOit_Xl', 'sk_version', 'learners', 19),
  ('FKA portals', 'Database', 'Supabase', 'https://ksfnwtqhrptrmfafhfap.supabase.co', 'sb_publishable_oqfEIU-OuhqhdSxCk6XCEw_YEUu8cIW', 'sk_version', 'learners', 29),
  ('TimeMaster', 'Database', 'Supabase', 'https://yfzxoeukjgeedzwkmcgo.supabase.co', 'sb_publishable_yDi5dLDHtEbFad_u1xw8Nw_NEruRDxH', '', 'tm_schools', 39),
  ('VoxPulse', 'Database', 'Supabase', 'https://irjvwzeztohfcunmvebi.supabase.co', 'sb_publishable_9MfEHbkSEBtL997CfzOnpQ_cDEGg2D9', 'vp_version', 'voters', 49),
  ('LetxCode', 'Database', 'Supabase', 'https://vzxizzehiqqtnurjqzoj.supabase.co', 'sb_publishable_SCdMt23EPCTyw6e_gjQIVQ_VWuiPhIP', 'lx_version', 'lx_requests', 59)) v
  where not exists (select 1 from public.lx_care_sites where host = 'Supabase');

create or replace function public.lx_care() returns jsonb language plpgsql security definer set search_path = public as $$ begin perform lx_need_owner(); perform lx_care_late();
  return jsonb_build_object('sites', (select coalesce(jsonb_agg(to_jsonb(s) order by s.position, s.id), '[]') from lx_care_sites s), 'set', (select to_jsonb(k) - 'id' - 'last_due' from lx_care_set k), 'ready', (select mail_url is not null from lx_join_settings limit 1),
    'runs', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'mine', r.by_owner, 'state', r.state, 'n', cardinality(r.sites), 'wrong', r.wrong, 'care', r.care, 'fine', r.fine, 'mailed', r.mailed, 'problem', r.problem) order by r.id desc), '[]') from (select * from lx_care_runs order by id desc limit 20) r)); end $$;
create or replace function public.lx_care_run(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = public as $$ declare r jsonb; begin perform lx_need_owner(); select jsonb_build_object('id', id, 'at', at, 'state', state, 'result', result) into r from lx_care_runs where id = p_id; if r is null then raise exception 'GONE: That report is not kept any more.'; end if; return r; end $$;
-- a run the script never picked up or never finished is shown as failed, so another can start
create or replace function public.lx_care_late() returns void language sql security definer set search_path = public as $$ update lx_care_runs set state = 'failed', code_hash = null, code_until = null, done_at = now(), problem = case state when 'running' then 'The check started and did not finish. Try fewer apps at a time.' else 'Google did not answer. Try again in a few minutes.' end where state in ('waiting', 'running') and code_until < now() $$;
create or replace function public.lx_care_go(p_sites bigint[], p_owner boolean) returns bigint language plpgsql security definer set search_path = public, extensions as $$ declare v_code text := encode(gen_random_bytes(24), 'hex'); v_url text; v_id bigint; begin
  select mail_url into v_url from lx_join_settings limit 1; perform lx_care_late();
  if exists (select 1 from lx_care_runs where state in ('waiting', 'running')) then raise exception 'BUSY: A check is running already. Its report comes in a few minutes.'; end if;
  if (select count(*) from lx_care_runs where at > now() - interval '1 day') >= 24 then raise exception 'MANY: That is 24 checks in a day. Try again tomorrow.'; end if;
  insert into lx_care_runs (by_owner, sites, code_hash, code_until) values (p_owner, p_sites, lx_hash('care:' || v_code), now() + interval '3 minutes') returning id into v_id; delete from lx_care_runs where id <= v_id - 60;
  if v_url is null then update lx_care_runs set state = 'failed', code_hash = null, code_until = null, problem = 'The mail script is not connected yet.' where id = v_id; return v_id; end if;
  begin perform net.http_post(url := v_url, headers := '{"Content-Type": "application/json"}'::jsonb, body := jsonb_build_object('care', v_code));
  exception when undefined_function or invalid_schema_name then update lx_care_runs set state = 'failed', code_hash = null, code_until = null, problem = 'The database could not reach the mail script.' where id = v_id; end; return v_id; end $$;
create or replace function public.lx_care_start(p_ids bigint[] default null) returns bigint language plpgsql security definer set search_path = public as $$ declare who text := lx_need_owner(); v bigint[]; n bigint; begin
  select coalesce(array_agg(id order by position, id), '{}') into v from lx_care_sites where case when p_ids is null then checked else id = any (p_ids) end; if cardinality(v) = 0 then raise exception 'EMPTY: Tick at least one app to check.'; end if;
  n := lx_care_go(v, true); perform lx_log(who, 'care_start', null, jsonb_build_object('n', cardinality(v))); return n; end $$;
create or replace function public.lx_care_save(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$ declare who text := lx_need_owner(); v_id bigint := nullif(p->>'id', '')::bigint; v_app text := lx_clean(p->>'app', 40); v_name text := lx_clean(p->>'name', 60); v_url text := regexp_replace(trim(coalesce(p->>'url', '')), '^(https://[^/]+)/$', '\1'); v_host text; begin
  if char_length(v_app) < 2 or char_length(v_name) < 2 then raise exception 'EMPTY: Write the app and what this address is.'; end if; if v_url !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/[A-Za-z0-9._~/-]*)?$' then raise exception 'BAD_URL: Type the whole address, starting with https://'; end if;
  if v_id is null and (select count(*) from lx_care_sites) >= 80 then raise exception 'MANY: Eighty addresses is the most.'; end if; if exists (select 1 from lx_care_sites where url = v_url and id is distinct from v_id) then raise exception 'TAKEN: That address is in the list already.'; end if;
  if coalesce(p->>'version_path', '') <> '' and p->>'version_path' !~ '^/[A-Za-z0-9._/-]{1,80}$' then raise exception 'BAD_PATH: The version file starts with a slash, such as /version.json'; end if;
  v_host := case when v_url ~ '\.netlify\.app(/|$)' then 'Netlify' when v_url ~ '\.pages\.dev(/|$)' then 'Cloudflare' when v_url ~ '\.supabase\.co(/|$)' then 'Supabase' else 'Other' end;
  if v_id is null then insert into lx_care_sites (app, name, host, url, words, version_path) values (v_app, v_name, v_host, v_url, lx_clean(p->>'words', 80), coalesce(p->>'version_path', '')) returning id into v_id;
  else update lx_care_sites set app = v_app, name = v_name, host = v_host, url = v_url, words = lx_clean(p->>'words', 80), version_path = coalesce(p->>'version_path', '') where id = v_id; if not found then raise exception 'GONE: That address was deleted.'; end if; end if;
  perform lx_log(who, 'care_save', null, jsonb_build_object('name', v_app || ', ' || v_name)); return v_id; end $$;
create or replace function public.lx_care_delete(p_id bigint) returns boolean language plpgsql security definer set search_path = public as $$ declare who text := lx_need_owner(); s lx_care_sites; begin delete from lx_care_sites where id = p_id returning * into s; if s.id is null then raise exception 'GONE: That address was deleted.'; end if; perform lx_log(who, 'care_delete', null, jsonb_build_object('name', s.app || ', ' || s.name)); return true; end $$;
create or replace function public.lx_care_plan(p jsonb) returns boolean language plpgsql security definer set search_path = public as $$ declare who text := lx_need_owner(); begin
  if p ? 'every' then if coalesce(p->>'every', '') not in ('off', 'day', 'week', 'month') or coalesce((p->>'weekday')::int, 1) not between 0 and 6 or coalesce((p->>'hour')::int, 5) not between 0 and 23 then raise exception 'EMPTY: Choose how often, and the hour.'; end if;
    update lx_care_set set every = p->>'every', weekday = coalesce((p->>'weekday')::int, weekday), hour = coalesce((p->>'hour')::int, hour), quiet = coalesce((p->>'quiet')::boolean, quiet); perform lx_log(who, 'care_plan', null, jsonb_build_object('every', p->>'every')); end if;
  if jsonb_typeof(p->'checked') = 'array' then update lx_care_sites set checked = id in (select x::bigint from jsonb_array_elements_text(p->'checked') x); end if; return true; end $$;
-- the clock asks once an hour whether a check is due. Ghana's time is UTC.
create or replace function public.lx_care_due() returns bigint language plpgsql security definer set search_path = public as $$ declare k lx_care_set; v bigint[]; d date := (now() at time zone 'Africa/Accra')::date; h int := extract(hour from now() at time zone 'Africa/Accra'); begin perform lx_care_late(); select * into k from lx_care_set for update;
  if k.every = 'off' or h < k.hour or k.last_due = d or (k.every = 'week' and extract(dow from d) <> k.weekday) or (k.every = 'month' and extract(day from d) <> 1) then return null; end if;
  if exists (select 1 from lx_care_runs where state in ('waiting', 'running')) then return null; end if; update lx_care_set set last_due = d; select coalesce(array_agg(id order by position, id), '{}') into v from lx_care_sites where checked; if cardinality(v) = 0 then return null; end if; return lx_care_go(v, false); end $$;
-- the script, with its one-time code: what to look at, and what was found last time
create or replace function public.lx_care_take(p_code text) returns jsonb language plpgsql security definer set search_path = public as $$ declare r lx_care_runs; old jsonb; begin if coalesce(p_code, '') !~ '^[0-9a-f]{48}$' then return null; end if;
  update lx_care_runs set state = 'running', code_until = now() + interval '9 minutes' where code_hash = lx_hash('care:' || p_code) and state = 'waiting' and code_until > now() returning * into r; if r.id is null then return null; end if;
  select jsonb_object_agg(x.key, x.value) into old from (select s->>'id' as key, jsonb_object_agg(c->>0, c->>1) as value from (select result from lx_care_runs where state = 'done' and id < r.id order by id desc limit 1) q, jsonb_array_elements(q.result->'sites') s, jsonb_array_elements(s->'checks') c group by 1) x;
  return jsonb_build_object('id', r.id, 'mine', r.by_owner, 'quiet', (select quiet from lx_care_set), 'before', coalesce(old, '{}'), 'sites', (select jsonb_agg(to_jsonb(s) - 'checked' - 'position' order by s.position, s.id) from lx_care_sites s where s.id = any (r.sites))); end $$;
create or replace function public.lx_care_done(p_code text, p_result jsonb, p_mailed boolean, p_problem text default '') returns boolean language plpgsql security definer set search_path = public as $$ begin if coalesce(p_code, '') !~ '^[0-9a-f]{48}$' or octet_length(p_result::text) > 900000 or jsonb_typeof(p_result->'sites') <> 'array' then return false; end if;
  update lx_care_runs set state = 'done', done_at = now(), code_hash = null, code_until = null, result = p_result, wrong = (p_result->>'wrong')::int, care = (p_result->>'care')::int, fine = (p_result->>'fine')::int, mailed = p_mailed, problem = lx_clean(p_problem, 200) where code_hash = lx_hash('care:' || p_code) and state = 'running'; return found; end $$;
do $$ declare f record; begin for f in select p.oid::regprocedure n, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'lx\_care%' loop execute format('revoke all on function %s from public, anon, authenticated', f.n);
  if f.proname in ('lx_care', 'lx_care_run', 'lx_care_start', 'lx_care_save', 'lx_care_delete', 'lx_care_plan') then execute format('grant execute on function %s to authenticated', f.n); elsif f.proname in ('lx_care_take', 'lx_care_done') then execute format('grant execute on function %s to anon', f.n); end if; end loop;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.schedule('lx-care', '12 * * * *', 'select public.lx_care_due()'); end if; end $$;
