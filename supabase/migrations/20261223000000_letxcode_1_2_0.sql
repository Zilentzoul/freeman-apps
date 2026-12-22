-- LetxCode 1.2.0: the owner signs in to the Engine Room with a username or an email, and changes the password there.
-- Adds lx_signin_tries, lx_sign_in_email, lx_me, lx_set_username and lx_password_changed; Activity lists them. An owner's session that was signed out stops working at once.

create or replace function public.lx_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'role', '') = 'authenticated'
     and exists (select 1 from auth.users u join lx_owners o on o.email = lower(u.email)
                 where u.id = auth.uid() and u.email_confirmed_at is not null)
     -- 1.2.0: a token works for up to an hour after its sign-in was ended elsewhere; here it stops at once
     and (coalesce(auth.jwt()->>'session_id', '') = '' or exists (select 1 from auth.sessions s
                 where s.id::text = auth.jwt()->>'session_id' and s.user_id = auth.uid()))
$$;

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

create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.2.0' $$;
