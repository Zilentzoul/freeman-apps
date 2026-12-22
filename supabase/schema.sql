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
  position int not null default 100,
  created_at timestamptz not null default now()
);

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
