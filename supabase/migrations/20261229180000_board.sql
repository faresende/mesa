-- The board: a feature dropped in "In flight" starts, one that leaves it stops, and each one in flight can be paused.

-- What the owner took off a run that a computer is still busy with. The computer stops that run and carries on with the rest.
alter table public.starts add column off bigint[] not null default '{}';

-- One feature. `run` says that the pause took it off a run, so resuming starts it again.
alter table public.pauses add column run boolean not null default false;
alter table public.pauses drop constraint pauses_kind_check, add constraint pauses_kind_check check (kind in ('all', 'project', 'client', 'runner', 'item'));

create function private.without(items bigint[], off bigint[]) returns bigint[]
language sql immutable set search_path = ''
as $$ select coalesce(array_agg(i order by i), '{}') from unnest(items) i where i <> all (off) $$;

-- Takes one item off the work that waits or runs, and says whether there was any. An agent in the cloud cannot be stopped.
create function private.take_off(owner uuid, item bigint) returns boolean
language plpgsql set search_path = ''
as $$
declare hit boolean := false;
begin
  delete from public.starts s where s.user_id = owner and s.state in ('waiting', 'failed') and s.items = array[item];
  hit := found;
  update public.starts s set items = array_remove(s.items, item), updated_at = now()
    where s.user_id = owner and s.state in ('waiting', 'failed') and item = any (s.items);
  hit := hit or found;
  -- After the waiting ones: a computer may have taken it in between.
  update public.starts s set off = s.off || item from public.runners u
    where s.user_id = owner and u.id = s.runner_id and u.kind = 'computer' and s.state = 'started' and item = any (s.items) and item <> all (s.off);
  return hit or found;
end $$;

-- A run that fails after part of it was taken off is only tried again for the rest.
create function private.drop_off() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.state = 'failed' and new.off <> '{}' then
    if private.without(new.items, new.off) = '{}' then new.state := 'finished'; new.error := null;
    else new.items := private.without(new.items, new.off); new.off := '{}'; end if;
  end if;
  return new;
end $$;
create trigger drop_off before update on public.starts for each row execute function private.drop_off();

create function private.pause_item() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.run := false;
  if new.kind = 'item' then
    perform from public.items i where i.user_id = new.user_id and i.id::text = new.target and i.type = 'feature' and i.state = 'flight' for update;
    if not found then raise exception 'This is not in flight any more.'; end if;
    new.run := private.take_off(new.user_id, new.target::bigint);
  end if;
  return new;
end $$;
create trigger pause_item before insert on public.pauses for each row execute function private.pause_item();

create or replace function private.resumed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.kind = 'item' then
    if old.run then
      perform private.queue(i.user_id, i.project_id, array[i.id], now(), true) from public.items i
        where i.user_id = old.user_id and i.id::text = old.target and i.state = 'flight';
    end if;
    return null;
  end if;
  update public.starts set due_at = now() where user_id = old.user_id and state = 'waiting' and due_at < now();
  return null;
end $$;

-- A pause belongs to work in flight. It goes when the item leaves that column or the board.
create function private.end_pause() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.pauses p where p.user_id = old.user_id and p.kind = 'item' and p.target = old.id::text;
  return null;
end $$;
create trigger end_pause after update on public.items for each row when (old.state = 'flight' and new.state <> 'flight') execute function private.end_pause();
create trigger end_pause_deleted after delete on public.items for each row execute function private.end_pause();

-- An agent cannot change an item the owner paused.
create function private.guard_paused_item() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_agent() and exists (select from public.pauses p where p.user_id = old.user_id and p.kind = 'item' and p.target = old.id::text) then
    raise exception 'The owner paused item %. Stop the work on it now and do not try again: only the owner can resume it.', old.id;
  end if;
  return new;
end $$;
create trigger guard_paused_item before update on public.items for each row execute function private.guard_paused_item();

create or replace function private.follow_up() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Only the owner's own answer starts work, never an agent closing its own item.
  if public.is_agent() or auth.uid() is distinct from new.user_id then return null; end if;

  -- Reopening an answer takes it out of a start that has not run. Moving a feature back stops its run too.
  if new.type = 'feature' and new.state <> old.state and new.state in ('queued', 'parked', 'done') and old.state in ('queued', 'flight') then
    perform private.take_off(new.user_id, new.id);
  elsif old.state = 'done' and new.state <> 'done' then
    delete from public.starts where user_id = new.user_id and project_id = new.project_id
      and state in ('waiting', 'failed') and items = array[new.id];
    update public.starts set items = array_remove(items, new.id), updated_at = now()
      where user_id = new.user_id and project_id = new.project_id
      and state in ('waiting', 'failed') and new.id = any (items);
  end if;
  -- Approving a pull request is asking for the merge, so it does not matter whether the project is switched on.
  if old.state <> 'done' and new.outcome = 'approved' and new.merge_url is not null then
    perform private.queue(new.user_id, new.project_id, array[new.id], now() + interval '1 minute', true);
  elsif old.state <> 'done' and new.state = 'done' and new.outcome <> 'withdrawn' and btrim(new.blocks) <> '' then
    if exists (select from public.projects p where p.user_id = new.user_id and p.id = new.project_id
      and p.resumes and not p.archived) then
      perform private.queue(new.user_id, new.project_id, array[new.id], now() + interval '1 minute');
    end if;
  end if;
  return null;
end $$;

-- A computer asks which of its runs to stop. What is left of their work waits, and starts again. A merge is never cut short.
create or replace function public.paused_starts(token text, running bigint[]) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare me public.runners; s public.starts; rest bigint[];
begin
  select * into me from public.runners u where u.token_hash = sha256(token::bytea);
  if not found then raise exception 'Unknown computer.' using errcode = '28000'; end if;
  for s in delete from public.starts t where t.id = any (running) and t.runner_id = me.id and t.state = 'started'
    and (private.paused(t.user_id, t.project_id, runner => me.id) or t.off <> '{}' and private.merges(t.items) = '[]') returning t.*
  loop
    rest := private.without(s.items, s.off);
    if rest <> '{}' then perform private.queue(s.user_id, s.project_id, rest, now(), s.asked); end if;
    return next s.id;
  end loop;
end $$;

create or replace function public.report_start(token text, start bigint, error text default null) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare run public.starts; rest bigint[];
begin
  update public.starts s set state = case when error is null then 'finished' else 'failed' end, updated_at = now(), error = left(report_start.error, 300)
    from public.runners u where u.token_hash = sha256(token::bytea) and s.runner_id = u.id and s.id = start and s.state = 'started'
    returning s.* into run;
  if not found or error is not null or private.merges(run.items) = '[]' then return; end if;

  update public.items i set merged_at = now() where i.id = any (run.items) and i.state = 'done' and i.outcome = 'approved' and i.merge_url is not null;
  rest := private.without(run.items, run.off);
  if private.held_up(rest) then
    -- An answer that is still in its minute keeps it.
    perform private.queue(run.user_id, run.project_id, rest, greatest(now(), (select w.due_at from public.starts w
      where w.user_id = run.user_id and w.project_id = run.project_id and w.state = 'waiting')), run.asked);
    update public.starts w set note = run.note where w.user_id = run.user_id and w.project_id = run.project_id and w.state = 'waiting';
  end if;
end $$;

-- Start now, also from Parked. The feature is in flight from that moment.
create or replace function public.start_item(item bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); i record;
begin
  select t.id, t.project_id into i from public.items t join public.projects p on p.user_id = t.user_id and p.id = t.project_id
    where t.id = item and t.user_id = me and t.type = 'feature' and t.state in ('queued', 'parked') and not p.archived
    for update of t;
  if not found then raise exception 'This is not queued or parked any more.'; end if;
  if not exists (select from public.runners u where u.user_id = me and (u.kind = 'cloud' or i.project_id = any (u.can))) then
    raise exception 'No agent can pick up this project. Add one in Settings.';
  end if;
  if private.paused(me, i.project_id) then raise exception 'You paused agents here. Resume them first.'; end if;
  if exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = me and i.id = any (s.items) and i.id <> all (s.off) and (s.state = 'sent' or s.state = 'started' and u.kind = 'computer')) then
    raise exception 'An agent is already on it.';
  end if;
  delete from public.starts where user_id = me and state = 'failed' and items = array[i.id];
  update public.items set state = 'flight' where id = i.id;
  perform private.queue(me, i.project_id, array[i.id], now(), true);
end $$;
revoke execute on function private.without, private.take_off, private.drop_off, private.pause_item, private.end_pause, private.guard_paused_item from public;
