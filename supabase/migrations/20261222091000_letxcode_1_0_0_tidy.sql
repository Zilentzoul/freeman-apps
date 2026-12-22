-- Applied once after 1.0.0 on the live project: pg_net's extension record out of public (advisor 0014; its
-- functions stay in schema net), and lx_version gets a fixed search_path (advisor 0011). 1.0.0 now does both itself.
drop extension if exists pg_net;
create extension if not exists pg_net with schema extensions;
alter function public.lx_version() set search_path = public;
