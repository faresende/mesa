-- A key can also be allowed to hand work to an agent, so a button on another page of the owner's can start one.
-- The page sends its own name for the work. It is kept as ask-<name>, so a key never touches an item it did not make.
alter table public.readers add column starts boolean not null default false,
  -- How often it was used in the hour that began at used_from.
  add column used int not null default 0, add column used_from timestamptz not null default now();
grant select (starts) on public.readers to authenticated;

drop function public.add_reader(text, text);
create function public.add_reader(name text, project text, starts boolean default false) returns text
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); token text := 'mesa_read_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.readers (user_id, project_id, name, token_hash, starts)
    values (me, project, btrim(add_reader.name), sha256(token::bytea), coalesce(add_reader.starts, false));
  return token;
end $$;

-- An agent has it or is about to. A cloud agent never says that it ended, so it can be asked again.
create function private.under_way(owner uuid, item bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = owner and item = any (s.items) and item <> all (s.off)
    and (s.state in ('waiting', 'sent') or s.state = 'started' and u.kind = 'computer'))
$$;

-- What start_item did, for an owner who is known in another way than by their session.
create function private.start_item(me uuid, item bigint) returns void
language plpgsql set search_path = ''
as $$
declare i record;
begin
  select t.id, t.project_id into i from public.items t join public.projects p on p.user_id = t.user_id and p.id = t.project_id
    where t.id = item and t.user_id = me and t.type = 'feature' and t.state in ('queued', 'parked') and not p.archived
    for update of t;
  if not found then raise exception 'This is not queued or parked any more.'; end if;
  if not exists (select from public.runners u where u.user_id = me and (u.kind = 'cloud' or i.project_id = any (u.can))) then
    raise exception 'No agent can pick up this project. Add one in Settings.' using detail = 'no_agent';
  end if;
  if private.paused(me, i.project_id) then raise exception 'You paused agents here. Resume them first.' using detail = 'paused'; end if;
  if exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = me and i.id = any (s.items) and i.id <> all (s.off) and (s.state = 'sent' or s.state = 'started' and u.kind = 'computer')) then
    raise exception 'An agent is already on it.';
  end if;
  delete from public.starts where user_id = me and state = 'failed' and items = array[i.id];
  update public.items set state = 'flight' where id = i.id;
  perform private.queue(me, i.project_id, array[i.id], now(), true);
end $$;
create or replace function public.start_item(item bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.start_item(private.owner_only(), item);
end $$;

-- Makes the work a feature and starts an agent on it. Asking again while one has it changes nothing; asking after it ended starts it again.
create function public.ask_agent(token text, ref text, title text, detail text) returns bigint
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare me public.readers; name text := 'ask-' || ref; it public.items;
begin
  update public.readers r set used = case when r.used_from > now() - interval '1 hour' then r.used + 1 else 1 end,
      used_from = case when r.used_from > now() - interval '1 hour' then r.used_from else now() end
    where r.token_hash = sha256(token::bytea) returning r.* into me;
  if not found then raise exception 'Unknown key.' using errcode = '28000'; end if;
  if not me.starts then raise exception 'This key only reads.' using errcode = '42501'; end if;
  if me.used > 30 then raise exception 'This key started too much in the last hour.' using detail = 'too_many'; end if;
  if btrim(coalesce(ref, '')) = '' or btrim(coalesce(title, '')) = '' then raise exception 'Say what the work is.'; end if;

  insert into public.items (user_id, project_id, type, state, title, detail, ref, logged_by)
    values (me.user_id, me.project_id, 'feature', 'queued', title, coalesce(detail, ''), name, me.name)
    on conflict on constraint items_user_id_project_id_ref_key do nothing;
  select i.* into it from public.items i where i.user_id = me.user_id and i.project_id = me.project_id and i.ref = name for update;
  if it.type <> 'feature' then raise exception 'That name is taken.'; end if;
  if private.under_way(me.user_id, it.id) then return it.id; end if;
  update public.items i set state = 'queued', outcome = null, title = ask_agent.title, detail = coalesce(ask_agent.detail, '') where i.id = it.id;
  perform private.start_item(me.user_id, it.id);
  return it.id;
end $$;

-- Where the work this key's project was asked for stands. Null: the key only reads, so the page should not offer to ask.
create function public.asked_work(token text, refs text[]) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare me public.readers;
begin
  select r.* into me from public.readers r where r.token_hash = sha256(token::bytea);
  if not found then raise exception 'Unknown key.' using errcode = '28000'; end if;
  if not me.starts then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('ref', substr(i.ref, 5), 'item', i.id, 'agent', s.agent, 'state', case
      when i.state = 'done' then 'done'
      when s.state = 'waiting' then 'waiting'
      when s.state in ('sent', 'started') and s.updated_at > now() - interval '10 minutes' then 'working'
      when s.state = 'failed' then 'failed'
      else 'ended' end) order by i.id)
    from public.items i left join lateral (select t.state, t.agent, t.updated_at from public.starts t
      where t.user_id = i.user_id and i.id = any (t.items) and i.id <> all (t.off) order by t.id desc limit 1) s on true
    where i.user_id = me.user_id and i.project_id = me.project_id and i.type = 'feature'
      and i.ref = any (select 'ask-' || r from unnest(refs[1:500]) r)), '[]');
end $$;

revoke execute on function private.under_way, private.start_item from public;
revoke execute on function public.add_reader, public.ask_agent, public.asked_work from public, anon, authenticated;
grant execute on function public.add_reader to authenticated;
grant execute on function public.ask_agent, public.asked_work to anon;
