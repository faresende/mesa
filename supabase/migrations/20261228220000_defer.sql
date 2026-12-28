-- The owner can put an item away until a day. It stays open, and the page leaves it out until then.
alter table public.items add column deferred_until date;

create function private.guard_defer() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if public.is_agent() and new.deferred_until is distinct from (case when tg_op = 'UPDATE' then old.deferred_until end) then
    raise exception 'Only the owner can defer an item.';
  end if;
  -- Answered, or moved to other work: there is nothing left to put away.
  if new.state not in ('open', 'queued') or tg_op = 'UPDATE' and new.state <> old.state then new.deferred_until := null; end if;
  -- It comes back in time for a deadline that is still ahead.
  if new.deferred_until > new.due and new.due > current_date then new.deferred_until := new.due; end if;
  return new;
end $$;
create trigger guard_defer before insert or update on public.items for each row execute function private.guard_defer();
revoke execute on function private.guard_defer from public;

-- Waits until nothing was added for 45 seconds, so several items logged together make one notification.
create or replace function private.tell() returns void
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
        where w.user_id = o.user_id and w.told_at is null and i.state = 'open' and coalesce(i.deferred_until <= current_date, true) and (i.type <> 'approve' or i.shot_path is not null or i.links <> '[]') and not p.archived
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
        where i.user_id = o.user_id and i.state = 'open' and coalesce(i.deferred_until <= current_date, true) and not p.archived;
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
