-- LetxCode 1.0.3: the Engine Room can search and filter Reviews and Activity; a review change is kept with its app. Re-runnable.
begin;
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.0.3' $$;

create or replace function public.lx_like(p text) returns text
language sql immutable set search_path = public as $$
  select case when btrim(coalesce(p, '')) = '' then null
    else '%' || replace(replace(replace(left(btrim(p), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
revoke all on function public.lx_like(text) from public, anon, authenticated;

drop function if exists public.lx_reviews_admin(text, int);
create or replace function public.lx_reviews_admin(p_status text, p_page int default 0, p_app text default null,
                                                   p_stars int default null, p_query text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_q text := lx_like(p_query);
begin
  perform lx_need_owner();
  if p_status not in ('pending', 'published', 'hidden') then raise exception 'BAD_INPUT: Choose Waiting, Published or Hidden.'; end if;
  if p_stars is not null and p_stars not between 1 and 5 then raise exception 'BAD_INPUT: Stars are 1 to 5.'; end if;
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
declare v_who text := lx_need_owner(); v_n int; v_app text;
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 200 then raise exception 'BAD_INPUT: Choose from 1 to 200 reviews.'; end if;
  if p_action not in ('publish', 'hide', 'delete') then raise exception 'BAD_INPUT: Publish, Hide or Delete.'; end if;
  -- 1.0.3: the change is kept with its app, when the reviews are all of one app
  select case when count(distinct app_id) = 1 then min(app_id) end into v_app from lx_ratings where id = any(p_ids);
  if p_action = 'delete' then
    delete from lx_ratings where id = any(p_ids);
  else
    update lx_ratings set status = case p_action when 'publish' then 'published' else 'hidden' end where id = any(p_ids);
  end if;
  get diagnostics v_n = row_count;
  perform lx_log(v_who, 'moderate', v_app, jsonb_build_object('action', p_action, 'ids', to_jsonb(p_ids), 'count', v_n));
  return v_n;
end $$;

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
    when 'checks' then array['check_now'] end;
  if coalesce(nullif(p_kind, ''), 'all') not in ('all', 'apps', 'reviews', 'checks') then
    raise exception 'BAD_INPUT: Choose all changes, apps, reviews or checks.';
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
              when 'check_now' then 'Checked version' end, coalesce(x.detail->>'name', a.name, x.app_id), x.app_id, a.name, x.who) ilike v_q)
          order by x.at desc, x.id desc
          limit 30 offset 30 * least(greatest(coalesce(p_page, 0), 0), 10000)) x), '[]'::jsonb);
end $$;

revoke all on function public.lx_reviews_admin(text, int, text, int, text), public.lx_moderate(bigint[], text), public.lx_activity_list(int, text, text) from public, anon, authenticated;
grant execute on function public.lx_reviews_admin(text, int, text, int, text), public.lx_moderate(bigint[], text), public.lx_activity_list(int, text, text) to authenticated;
commit;
