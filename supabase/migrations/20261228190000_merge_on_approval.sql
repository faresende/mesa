-- Approving can merge: an approval may name one pull request, at one commit. The owner's own computer merges exactly that.
alter table public.items
  add column merge_url text check (merge_url ~ '^https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9._-]+/pull/[1-9][0-9]*$'),
  add column merge_sha text check (merge_sha ~ '^[0-9a-f]{40}$'),
  add check ((merge_url is null) = (merge_sha is null)),
  add check (type = 'approve' or merge_url is null);
-- What the computer did, such as "Merged pull request 12".
alter table public.starts add column note text;

create function private.merges(items bigint[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('url', i.merge_url, 'sha', i.merge_sha) order by i.id), '[]') from public.items i
  where i.id = any (merges.items) and i.state = 'done' and i.outcome = 'approved' and i.merge_url is not null
$$;
revoke execute on function private.merges from public;

create or replace function private.follow_up() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Only the owner's own answer starts work, never an agent closing its own item.
  if public.is_agent() or auth.uid() is distinct from new.user_id then return null; end if;

  -- Reopening an answer, or taking a feature out of the queue, takes it out of a start that has not run.
  if (old.state = 'done' and new.state <> 'done') or (old.state = 'queued' and new.state in ('parked', 'done')) then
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

create or replace function private.dispatch() returns void
language plpgsql set search_path = ''
as $$
declare s record; r record;
begin
  -- What came back from the calls made earlier.
  for s in select st.id, h.status_code, h.error_msg, h.timed_out, h.id as answer,
      case when pg_catalog.pg_input_is_valid(h.content, 'jsonb') then h.content::jsonb end as body
    from public.starts st left join net._http_response h on h.id = st.request_id
    where st.state = 'sent' and (h.id is not null or st.updated_at < now() - interval '5 minutes')
  loop
    if s.status_code between 200 and 299 then
      update public.starts set state = 'started', updated_at = now(), error = null,
        session_url = substring(s.body ->> 'claude_code_session_url' from '^https://[^[:space:]]+$') where id = s.id;
    else
      update public.starts set state = 'failed', updated_at = now(), error = left(case
        when s.answer is null or s.timed_out then 'The agent did not answer in time, so it may have started anyway.'
        when s.status_code is null then coalesce(s.error_msg, 'The call failed.')
        else 'The agent answered ' || s.status_code || coalesce(': ' || (s.body -> 'error' ->> 'message'), '.') end, 300)
      where id = s.id;
    end if;
  end loop;

  -- A computer reports on its running work every few seconds. Silence means it stopped.
  update public.starts st set state = 'failed', updated_at = now(), error = st.agent || ' went quiet before it finished.'
    where st.state = 'started' and st.updated_at < now() - interval '10 minutes'
    and exists (select from public.runners u where u.id = st.runner_id and u.kind = 'computer');

  -- What is due now and no computer has taken.
  for s in select * from public.starts where state = 'waiting' and due_at <= now() for update skip locked
  loop
    -- One agent at a time in a project a computer is still working on, and none while the owner has paused it.
    continue when private.busy(s.user_id, s.project_id);
    -- Only a computer merges, so an approved pull request never goes to the cloud.
    if private.merges(s.items) <> '[]' then
      continue when exists (select from public.runners u where u.user_id = s.user_id and u.kind = 'computer' and s.project_id = any (u.can));
      update public.starts set state = 'failed', updated_at = now(), error = 'No computer has this project, so nothing was merged.' where id = s.id;
      continue;
    end if;
    -- A computer that is awake gets two minutes to take it.
    continue when s.due_at > now() - interval '2 minutes' and exists (select from public.runners u
      where u.user_id = s.user_id and s.project_id = any (u.can) and u.seen_at > now() - interval '2 minutes'
      and not private.paused(s.user_id, runner => u.id));
    select u.id, u.name, u.url, v.decrypted_secret as token into r
      from public.projects p join public.runners u on u.user_id = p.user_id and u.kind = 'cloud'
      join vault.decrypted_secrets v on v.id = u.secret_id
      where p.user_id = s.user_id and p.id = s.project_id and (p.resumes or s.asked) and not p.archived
      and not private.paused(s.user_id, runner => u.id)
      order by u.id limit 1;
    if not found then
      -- Without a cloud agent, the work waits for the computer to wake up. It also waits for a paused agent.
      continue when exists (select from public.runners u join public.projects p on p.user_id = u.user_id
        where u.user_id = s.user_id and (u.kind = 'cloud' or s.project_id = any (u.can)) and p.id = s.project_id and (p.resumes or s.asked) and not p.archived);
      update public.starts set state = 'failed', updated_at = now(), error = 'No agent can pick up this project.' where id = s.id;
      continue;
    end if;
    begin
      -- Ids only. What the items say is read through Mesa, where it is marked as information.
      update public.starts set state = 'sent', updated_at = now(), runner_id = r.id, agent = r.name, request_id = net.http_post(
        url := r.url, timeout_milliseconds := 30000,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || r.token, 'anthropic-version', '2026-10-21'),
        body := jsonb_build_object('text', format('Mesa project: %s. The owner just answered or started these items: %s.', s.project_id, array_to_string(s.items, ', ')))
      ) where id = s.id;
    exception when others then
      update public.starts set state = 'failed', updated_at = now(), error = 'The call could not be made.' where id = s.id;
    end;
  end loop;
end $$;

-- It now also says what to merge, and whether anything is held up that needs an agent.
drop function public.claim_start(text, text[], bigint[], boolean);
create function public.claim_start(token text, can text[], running bigint[], room boolean)
returns table (start bigint, project text, items bigint[], merges jsonb, held_up boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare me public.runners; taken public.starts;
begin
  update public.runners u set seen_at = now(), can = claim_start.can[1:100]
    where u.token_hash = sha256(token::bytea) returning u.* into me;
  if not found then raise exception 'Unknown computer.' using errcode = '28000'; end if;
  update public.starts s set updated_at = now() where s.id = any (running) and s.runner_id = me.id and s.state = 'started';
  if not room or private.paused(me.user_id, runner => me.id) then return; end if;

  update public.starts s set state = 'started', updated_at = now(), runner_id = me.id, agent = me.name, error = null
    where s.id = (select w.id from public.starts w join public.projects p on p.user_id = w.user_id and p.id = w.project_id
      where w.user_id = me.user_id and w.state = 'waiting' and w.due_at <= now() and w.project_id = any (me.can)
      and (p.resumes or w.asked) and not p.archived and not private.busy(w.user_id, w.project_id)
      order by w.due_at limit 1 for update of w skip locked)
    returning s.* into taken;
  if found then return query select taken.id, taken.project_id, taken.items, private.merges(taken.items),
    exists (select from public.items i where i.id = any (taken.items) and (i.type = 'feature' or btrim(i.blocks) <> '')); end if;
end $$;

create function public.note_start(token text, start bigint, note text) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
begin
  update public.starts s set note = left(note_start.note, 300), updated_at = now()
    from public.runners u where u.token_hash = sha256(token::bytea) and s.runner_id = u.id and s.id = start and s.state = 'started';
end $$;
revoke execute on function public.claim_start, public.note_start from public, anon, authenticated;
grant execute on function public.claim_start, public.note_start to anon;

-- The activity log follows the two new fields too.
create or replace function private.tracked(row_now jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(row_now) where key in
    ('title', 'detail', 'steps', 'links', 'options', 'blocks', 'due', 'state', 'outcome', 'shot_path', 'merge_url', 'merge_sha', 'name', 'stand', 'repos', 'source_url')
$$;

create or replace function public.undo_change(change bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); c public.changes; i public.items; p public.projects;
begin
  select * into c from public.changes where id = change and user_id = me and undone_at is null for update;
  if not found then raise exception 'This was already undone.'; end if;
  if c.item_id is null then
    select * into p from public.projects where user_id = me and id = c.project_id for update;
    if c.added or not private.untouched(to_jsonb(p), c.after) then raise exception 'This changed again since, so it was left alone.'; end if;
    p := jsonb_populate_record(p, c.before);
    update public.projects set name = p.name, stand = p.stand, repos = p.repos, source_url = p.source_url where user_id = me and id = c.project_id;
  else
    select * into i from public.items where id = c.item_id for update;
    if not private.untouched(to_jsonb(i), c.after) then raise exception 'This changed again since, so it was left alone.'; end if;
    if c.added then
      update public.items set state = 'done', outcome = 'withdrawn' where id = i.id;
    else
      i := jsonb_populate_record(i, c.before);
      update public.items set title = i.title, detail = i.detail, steps = i.steps, links = i.links, options = i.options, blocks = i.blocks,
        due = i.due, state = i.state, outcome = i.outcome, shot_path = i.shot_path, merge_url = i.merge_url, merge_sha = i.merge_sha where id = i.id;
    end if;
  end if;
  update public.changes set undone_at = now() where id = c.id;
end $$;
