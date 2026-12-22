-- LetxCode 1.1.2: the owner sees star-only ratings, one line for each app and connection, and can stop counting them.
create or replace function public.lx_version() returns text language sql immutable set search_path = public as $$ select '1.1.2' $$;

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
