-- LetxCode 1.0.1: fixes from the final review of part 1. Re-runnable.
--  - the owner is the signed-in user (auth.uid()), not any token naming the owner's email;
--  - the caller's address is the gateway's (cf-connecting-ip, else the last x-forwarded-for entry);
--  - device and address fingerprints use a secret key kept in the database (HMAC);
--  - a hidden rating stays hidden when its device rates again;
--  - a draft that was never shown is not named in the public removed list;
--  - addresses must name a public web host (no numbers, no localhost).


create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.0.1' $$;

-- ─────────────────────────── Helpers ───────────────────────────

-- Text from a person or an app: control characters and direction marks out, spaces trimmed, cut to length.
create or replace function public.lx_clean(p text, p_max int) returns text
language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(coalesce(p, ''),
    E'[\\x00-\\x08\\x0B-\\x1F\\x7F\u061C\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]', '', 'g')), greatest(p_max, 0))
$$;


create or replace function public.lx_https(p text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?(/[^\s<>"]*)?$' and length(p) <= 500
    -- a named public host: not an address written as numbers, not localhost or a local-only name
    and substring(p from '^https://([^/:]+)') ~ '\.[A-Za-z][A-Za-z0-9-]*$'
    and lower(substring(p from '^https://([^/:]+)')) !~ '(^|\.)(localhost|local|internal|home|lan)$', false)
$$;


create table if not exists public.lx_secret (id int primary key default 1 check (id = 1), key bytea not null);
insert into public.lx_secret (key) values (extensions.gen_random_bytes(32)) on conflict (id) do nothing;
alter table public.lx_secret enable row level security;
revoke all on public.lx_secret from public, anon, authenticated;
grant all on public.lx_secret to service_role;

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
      where not (a.listed and a.removed_at is null) and a.unlisted_at is not null   -- shown once, then taken off
        and coalesce(a.removed_at, a.unlisted_at) > now() - interval '365 days'), '[]'::jsonb),
    'checked_at', now())
$$;


create or replace function public.lx_hash(p text) returns text
language sql stable security definer set search_path = public as $$
  select encode(extensions.hmac(convert_to(coalesce(p, ''), 'UTF8'), (select key from lx_secret where id = 1), 'sha256'), 'hex')
$$;


create or replace function public.lx_caller_ip() returns text
language sql stable set search_path = public as $$
  with h as (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json j)
  select coalesce(nullif(btrim(j->>'cf-connecting-ip'), ''),
                  btrim((regexp_split_to_array(coalesce(j->>'x-forwarded-for', ''), ','))[
                    cardinality(regexp_split_to_array(coalesce(j->>'x-forwarded-for', ''), ','))]), '')
  from h
$$;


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


create or replace function public.lx_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'role', '') = 'authenticated'
     and exists (select 1 from auth.users u join lx_owners o on o.email = lower(u.email)
                 where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;


create or replace function public.lx_need_owner() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not lx_is_owner() then raise exception 'NOT_OWNER: Only LetxCode''s owner can do that. Sign in again.'; end if;
  return (select lower(email) from auth.users where id = auth.uid());
end $$;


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


create or replace function public.lx_remove_app(p_app text) returns void
language plpgsql security definer set search_path = public as $$
declare v_who text := lx_need_owner();
begin
  update lx_apps set removed_at = now(), unlisted_at = case when listed then now() else unlisted_at end, listed = false
  where id = p_app;
  if not found then raise exception 'NO_APP: That app is not in the list.'; end if;
  perform lx_log(v_who, 'remove_app', p_app);
end $$;


revoke all on function public.lx_hash(text), public.lx_caller_ip() from public, anon, authenticated;
-- earlier "removed" times for apps never shown: none exist live (only TimeMaster and VoxPulse, both shown)
