-- A key that lets another page show what agents are working on now in one project. It reads that and nothing else.
create table public.readers (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  project_id text not null,
  name       text not null check (length(name) between 1 and 80),
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade
);
alter table public.readers enable row level security;
create policy "owner reads" on public.readers for select to authenticated
  using (user_id = (select auth.uid()) and not (select public.is_agent()));
revoke all on public.readers from anon, authenticated;
grant select (id, user_id, project_id, name, created_at) on public.readers to authenticated;

-- Returns the key. Only its hash is kept, so this is the one time it can be read.
create function public.add_reader(name text, project text) returns text
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); token text := 'mesa_read_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.readers (user_id, project_id, name, token_hash) values (me, project, btrim(add_reader.name), sha256(token::bytea));
  return token;
end $$;

create function public.remove_reader(reader bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only();
begin
  delete from public.readers r where r.id = reader and r.user_id = me;
end $$;

-- The runs that reported in the last ten minutes, as list_items tells agents, without the items the owner paused.
create function public.running_work(token text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare me public.readers;
begin
  select r.* into me from public.readers r where r.token_hash = sha256(token::bytea);
  if not found then raise exception 'Unknown key.' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'agent', s.agent, 'since', coalesce(s.started_at, s.updated_at),
      'items', (select jsonb_agg(i.title order by i.id) from public.items i
        where i.user_id = me.user_id and i.id = any (s.items) and i.id <> all (s.off))) order by s.id)
    from public.starts s where s.user_id = me.user_id and s.project_id = me.project_id and s.state = 'started'
      and s.updated_at > now() - interval '10 minutes' and not s.items <@ s.off), '[]');
end $$;

revoke execute on function public.add_reader, public.remove_reader, public.running_work from public, anon, authenticated;
grant execute on function public.add_reader, public.remove_reader to authenticated;
grant execute on function public.running_work to anon;
