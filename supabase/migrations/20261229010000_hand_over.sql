-- The owner can hand a to-do to an agent with a note. It becomes agents' work, keeps the note, and starts within a minute.
create function public.hand_over(item bigint, note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only();
begin
  if btrim(coalesce(note, '')) = '' then raise exception 'Say what the agent should do first.'; end if;
  update public.items i set type = 'feature', state = 'queued', comment = btrim(note)
    where i.id = item and i.user_id = me and i.type = 'do' and i.state = 'open';
  if not found then raise exception 'This is not on your list any more.'; end if;
  perform public.start_item(item);
  -- The minute in which Undo still works.
  update public.starts s set due_at = now() + interval '1 minute' where s.user_id = me and s.state = 'waiting' and item = any (s.items);
end $$;

create function public.take_back(item bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only();
begin
  -- Waits for a computer that is taking this start right now.
  perform from public.starts s where s.user_id = me and item = any (s.items) for update;
  if exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = me and item = any (s.items) and (s.state = 'sent' or s.state = 'started' and u.kind = 'computer')) then
    raise exception 'An agent is already on it.';
  end if;
  update public.items i set type = 'do', state = 'open', comment = null
    where i.id = item and i.user_id = me and i.type = 'feature' and i.state <> 'done' and i.comment is not null;
  if not found then raise exception 'This was not handed to an agent.'; end if;
  delete from public.starts s where s.user_id = me and s.state in ('waiting', 'failed') and s.items = array[item];
  update public.starts s set items = array_remove(s.items, item), updated_at = now()
    where s.user_id = me and s.state in ('waiting', 'failed') and item = any (s.items);
end $$;
revoke execute on function public.hand_over, public.take_back from public, anon, authenticated;
grant execute on function public.hand_over, public.take_back to authenticated;
