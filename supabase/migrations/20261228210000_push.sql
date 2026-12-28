-- Notifications on the owner's devices: when something needs them, and when a merge ends.
-- Everything is in the private schema. The page uses the functions below, and an agent can use none of them.
create table private.push_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Made in the owner's browser the first time. Push services use it to check that a message comes from this Mesa.
  public_key text not null,
  secret_id  uuid not null,
  -- Where the push function answers, and which page a tap opens.
  server     text
);
create table private.devices (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh   text not null,
  auth     text not null,
  added_at timestamptz not null default now()
);
create index devices_owner on private.devices (user_id);
-- What to tell the owner. An item is told once, and again if it is closed and comes back.
create table private.news (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  item_id    bigint unique references public.items (id) on delete cascade,
  start_id   bigint references public.starts (id) on delete cascade,
  created_at timestamptz not null default now(),
  told_at    timestamptz
);
create index news_waiting on private.news (user_id) where told_at is null;
-- One message on its way. The function can take it once, within five minutes, and only with this id.
create table private.pushes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  message    jsonb not null,
  created_at timestamptz not null default now(),
  taken_at   timestamptz
);

create function private.note_item() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  needs boolean := new.state = 'open' and (new.type in ('approve', 'decide') or btrim(coalesce(new.blocks, '')) <> '');
begin
  if not needs or not public.is_agent() then return null; end if;
  if tg_op = 'UPDATE' and old.state = 'open' and (old.type in ('approve', 'decide') or btrim(coalesce(old.blocks, '')) <> '') then return null; end if;
  if exists (select from private.devices d where d.user_id = new.user_id) then
    insert into private.news (user_id, item_id) values (new.user_id, new.id) on conflict (item_id) do update set created_at = now(), told_at = null;
  end if;
  return null;
end $$;
create trigger note_item after insert or update on public.items for each row execute function private.note_item();

create function private.note_end() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.state <> new.state and (new.state = 'failed' or new.state = 'finished' and new.note is not null)
    and exists (select from private.devices d where d.user_id = new.user_id) then
    insert into private.news (user_id, start_id) values (new.user_id, new.id);
  end if;
  return null;
end $$;
create trigger note_end after update of state on public.starts for each row execute function private.note_end();

create function private.send_push(owner uuid, message jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare server text; push uuid;
begin
  select k.server into server from private.push_keys k where k.user_id = owner;
  if server is null or not exists (select from private.devices d where d.user_id = owner) then return; end if;
  insert into private.pushes (user_id, message) values (owner, message) returning id into push;
  perform net.http_post(url := server || '/functions/v1/push', headers := '{"Content-Type": "application/json"}', body := jsonb_build_object('push', push));
end $$;

-- Waits until nothing was added for 45 seconds, so several items logged together make one notification.
create function private.tell() returns void
language plpgsql security definer set search_path = ''
as $$
declare o record; n record; lines text[]; tops text[]; paths text[]; ids bigint[]; needs int;
begin
  for o in select user_id from private.news where told_at is null group by user_id having max(created_at) < now() - interval '45 seconds' or min(created_at) < now() - interval '5 minutes'
  loop
    lines := '{}'; tops := '{}'; paths := '{}'; ids := '{}';
    for n in
      select w.id, 'item/' || i.id as path, case i.type when 'approve' then 'To approve' when 'decide' then 'To decide' else 'To do' end || ', ' || p.name as top, i.title as line
        from private.news w join public.items i on i.id = w.item_id join public.projects p on p.user_id = i.user_id and p.id = i.project_id
        -- An approval waits until there is something to look at.
        where w.user_id = o.user_id and w.told_at is null and i.state = 'open' and (i.type <> 'approve' or i.shot_path is not null or i.links <> '[]') and not p.archived
      union all
      select w.id, coalesce('item/' || s.items[1], 'home'), p.name, coalesce(case when s.state = 'failed' then s.error else s.note end, 'An agent stopped.')
        from private.news w join public.starts s on s.id = w.start_id join public.projects p on p.user_id = s.user_id and p.id = s.project_id
        where w.user_id = o.user_id and w.told_at is null and s.state in ('failed', 'finished')
      order by 1
    loop
      ids := ids || n.id; paths := paths || n.path; tops := tops || n.top; lines := lines || n.line;
    end loop;
    if cardinality(ids) > 0 then
      select count(*) into needs from public.items i join public.projects p on p.user_id = i.user_id and p.id = i.project_id
        where i.user_id = o.user_id and i.state = 'open' and not p.archived;
      perform private.send_push(o.user_id, case when cardinality(ids) = 1
        then jsonb_build_object('title', tops[1], 'body', left(lines[1], 300), 'path', paths[1], 'badge', needs)
        else jsonb_build_object('title', cardinality(ids) || ' updates in Mesa', 'body', left(array_to_string(lines[1:4], E'\n'), 600), 'path', 'home', 'badge', needs) end);
      update private.news set told_at = now() where id = any (ids);
    end if;
  end loop;
  -- Answered or withdrawn before it was told, or never ready.
  delete from private.news w where w.told_at is null and (w.created_at < now() - interval '1 day'
    or exists (select from public.items i where i.id = w.item_id and i.state <> 'open'));
  delete from private.pushes where created_at < now() - interval '1 day';
end $$;

-- The page calls these three.
create function public.push_key(public_key text default null, private_key text default null) returns text
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare me uuid := private.owner_only(); found_key text;
begin
  select k.public_key into found_key from private.push_keys k where k.user_id = me;
  if found_key is null and public_key is not null then
    if public_key !~ '^[A-Za-z0-9_-]{87}$' or private_key !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'That is not a key.'; end if;
    insert into private.push_keys (user_id, public_key, secret_id) values (me, public_key, vault.create_secret(private_key)) returning push_keys.public_key into found_key;
  end if;
  return found_key;
end $$;

create function public.add_device(endpoint text, p256dh text, auth text) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare me uuid := private.owner_only();
begin
  if endpoint !~ '^https://[^[:space:]]+$' or length(endpoint) > 2000 or p256dh !~ '^[A-Za-z0-9_-]{87}$' or auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'This browser gave an address that cannot be used.';
  end if;
  -- The sign-in token names the server it comes from, so the address needs no setting.
  update private.push_keys set server = substring(auth.jwt() ->> 'iss' from '^(https?://[^/]+)/auth/v1$') where user_id = me;
  if not found then raise exception 'Load this page again and try once more.'; end if;
  delete from private.devices d where d.endpoint = endpoint;
  insert into private.devices (user_id, endpoint, p256dh, auth) values (me, endpoint, p256dh, auth);
  perform private.send_push(me, '{"title": "Notifications are on", "body": "Mesa tells you when something needs you.", "path": "home"}');
end $$;

create function public.remove_device(endpoint text) returns void
language sql security definer set search_path = ''
as $$ delete from private.devices d where d.user_id = private.owner_only() and d.endpoint = remove_device.endpoint $$;

create function public.has_device(endpoint text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select from private.devices d where d.user_id = private.owner_only() and d.endpoint = has_device.endpoint) $$;

-- The push function calls these two, with the id it was sent. Nobody can guess one, and it works once.
create function public.take_push(push uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare p private.pushes;
begin
  update private.pushes t set taken_at = now() where t.id = push and t.taken_at is null and t.created_at > now() - interval '5 minutes' returning * into p;
  if not found then return null; end if;
  return (select jsonb_build_object('message', p.message, 'publicKey', k.public_key, 'privateKey', s.decrypted_secret,
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'keys', jsonb_build_object('p256dh', d.p256dh, 'auth', d.auth))), '[]') from private.devices d where d.user_id = p.user_id))
    from private.push_keys k join vault.decrypted_secrets s on s.id = k.secret_id where k.user_id = p.user_id);
end $$;
-- A push service answers "gone" for a device that turned notifications off or removed the app.
create function public.drop_devices(push uuid, gone text[]) returns void
language sql security definer set search_path = ''
as $$
  delete from private.devices d using private.pushes p where p.id = push and p.taken_at > now() - interval '5 minutes' and d.user_id = p.user_id and d.endpoint = any (gone)
$$;

revoke execute on function private.note_item, private.note_end, private.send_push, private.tell from public;
revoke execute on function public.push_key, public.add_device, public.remove_device, public.has_device, public.take_push, public.drop_devices from public, anon, authenticated;
grant execute on function public.push_key, public.add_device, public.remove_device, public.has_device to authenticated;
grant execute on function public.take_push, public.drop_devices to anon;

select cron.schedule('mesa-tell', '30 seconds', 'select private.tell()');
