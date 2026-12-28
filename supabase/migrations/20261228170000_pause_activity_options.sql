-- Pausing agents, a short log of what they changed with a way to undo it, and answers to pick from.

-- 1. Pause: every agent, one connected assistant, one computer or cloud agent, or one project.
create table public.pauses (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind    text not null check (kind in ('all', 'project', 'client', 'runner')),
  target  text not null default '' check ((kind = 'all') = (target = '')),
  since   timestamptz not null default now(),
  primary key (user_id, kind, target)
);
alter table public.pauses enable row level security;
create policy "owner reads" on public.pauses for select to authenticated using (user_id = (select auth.uid()));
create policy "owner pauses" on public.pauses for insert to authenticated
  with check (user_id = (select auth.uid()) and not (select public.is_agent()));
create policy "owner resumes" on public.pauses for delete to authenticated
  using (user_id = (select auth.uid()) and not (select public.is_agent()));
revoke all on public.pauses from anon, authenticated;
grant select, insert, delete on public.pauses to authenticated;

create function private.paused(owner uuid, project text default null, client text default null, runner bigint default null) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select from public.pauses p where p.user_id = owner and (p.kind = 'all'
    or p.kind = 'project' and p.target = project or p.kind = 'client' and p.target = client or p.kind = 'runner' and p.target = runner::text))
$$;

-- An agent that is paused can still read, so it can see why and stop.
create function private.stop_if_paused(owner uuid, project text) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if private.paused(owner, project, auth.jwt() ->> 'client_id') then
    raise exception 'The owner paused agents here. Stop this work now and do not try again: only the owner can resume it.';
  end if;
end $$;
revoke execute on function private.paused, private.stop_if_paused from public;
grant usage on schema private to authenticated;
grant execute on function private.stop_if_paused to authenticated;

create or replace function public.guard_item() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  -- Logging the same thing again is not activity, so it does not hide that an item is idle.
  if tg_op = 'UPDATE' and to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then new.updated_at := old.updated_at; end if;
  if new.state <> 'done' then new.resolved_at := null;
  elsif tg_op = 'INSERT' or old.state <> 'done' then new.resolved_at := now();
  end if;

  if public.is_agent() then
    perform private.stop_if_paused(new.user_id, new.project_id);
    if tg_op = 'INSERT' then
      if new.comment is not null or (new.type <> 'feature' and new.state = 'done') then
        raise exception 'Agents log open items. Only the owner answers them.';
      end if;
    else
      if old.type <> 'feature' and old.state = 'done' then
        raise exception 'Item % is already answered. Log a new item instead.', old.id;
      end if;
      if old.state = 'done' and new.state <> 'done' and new.outcome is not null then
        raise exception 'Item % is already done. To reopen it, call update_item with a state.', old.id;
      end if;
      if new.type <> old.type or new.comment is distinct from old.comment then
        raise exception 'Agents cannot change an item''s type or the owner''s comment.';
      end if;
      if new.type in ('approve', 'decide') and new.outcome is not null and new.outcome <> 'withdrawn' then
        raise exception 'Only the owner can approve, send back or decide. An agent can withdraw an ask that no longer applies.';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_project() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if public.is_agent() then
    perform private.stop_if_paused(new.user_id, new.id);
    if tg_op = 'UPDATE' and new.archived <> old.archived then
      raise exception 'Only the owner can remove or restore a project.';
    end if;
    if new.resumes and not (tg_op = 'UPDATE' and old.resumes) then
      raise exception 'Only the owner can let work resume by itself.';
    end if;
  end if;
  return new;
end $$;

-- The dispatcher and the computers both ask this before they take waiting work.
create or replace function private.busy(owner uuid, project text) returns boolean
language sql stable set search_path = ''
as $$
  select private.paused(owner, project) or exists (select from public.starts s join public.runners u on u.id = s.runner_id
    where s.user_id = owner and s.project_id = project and s.state = 'started' and u.kind = 'computer')
$$;

-- A computer asks which of its runs to stop. Their work waits, and starts again when the owner resumes.
create function public.paused_starts(token text, running bigint[]) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare me public.runners; s public.starts;
begin
  select * into me from public.runners u where u.token_hash = sha256(token::bytea);
  if not found then raise exception 'Unknown computer.' using errcode = '28000'; end if;
  for s in delete from public.starts t where t.id = any (running) and t.runner_id = me.id and t.state = 'started'
    and private.paused(t.user_id, t.project_id, runner => me.id) returning t.*
  loop
    perform private.queue(s.user_id, s.project_id, s.items, now(), s.asked);
    return next s.id;
  end loop;
end $$;
revoke execute on function public.paused_starts from public, anon, authenticated;
grant execute on function public.paused_starts to anon;

-- What waited during a pause is due when it ends, so the computer gets its two minutes again.
create function private.resumed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.starts set due_at = now() where user_id = old.user_id and state = 'waiting' and due_at < now();
  return null;
end $$;
create trigger resumed after delete on public.pauses for each row execute function private.resumed();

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

create or replace function public.claim_start(token text, can text[], running bigint[], room boolean)
returns table (start bigint, project text, items bigint[])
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
  if found then return query select taken.id, taken.project_id, taken.items; end if;
end $$;

create or replace function public.start_item(item bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); i record;
begin
  select t.id, t.project_id into i from public.items t join public.projects p on p.user_id = t.user_id and p.id = t.project_id
    where t.id = item and t.user_id = me and t.type = 'feature' and t.state = 'queued' and not p.archived
    for update of t;
  if not found then raise exception 'This is not in the queue any more.'; end if;
  if not exists (select from public.runners u where u.user_id = me and (u.kind = 'cloud' or i.project_id = any (u.can))) then
    raise exception 'No agent can pick up this project. Add one in Settings.';
  end if;
  if private.paused(me, i.project_id) then raise exception 'You paused agents here. Resume them first.'; end if;
  if exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = me and i.id = any (s.items) and (s.state = 'sent' or s.state = 'started' and u.kind = 'computer')) then
    raise exception 'An agent is already on it.';
  end if;
  delete from public.starts where user_id = me and state = 'failed' and items = array[i.id];
  perform private.queue(me, i.project_id, array[i.id], now(), true);
end $$;

-- 2. Answers to pick from: two to four, at most one recommended.
create function public.valid_options(options jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(options) <> 'array' then false when options = '[]' then true else (
    select count(*) between 2 and 4 and count(distinct lower(btrim(o ->> 'label'))) = count(*)
      and bool_and(coalesce(length(btrim(o ->> 'label')) between 1 and 80 and length(coalesce(o ->> 'note', '')) <= 200, false))
      and count(*) filter (where o -> 'recommended' = 'true') <= 1
    from jsonb_array_elements(options) o) end
$$;
alter table public.items add column options jsonb not null default '[]' check (public.valid_options(options)),
  add check (type = 'decide' or options = '[]');

-- 3. What agents changed. One row holds everything one agent did to one item in six hours, so the log stays short.
create table public.changes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  project_id text not null,
  -- Empty when it is the project's own status, name or links that changed.
  item_id    bigint references public.items (id) on delete cascade,
  client_id  text not null,
  agent      text not null,
  added      boolean not null,
  -- Only the fields that changed, as they were and as the agent left them.
  before     jsonb not null,
  after      jsonb not null,
  first_at   timestamptz not null default now(),
  at         timestamptz not null default now(),
  undone_at  timestamptz,
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade
);
create index changes_recent on public.changes (user_id, at);
create index changes_item on public.changes (item_id);
alter table public.changes enable row level security;
create policy "owner reads" on public.changes for select to authenticated
  using (user_id = (select auth.uid()) and not (select public.is_agent()));
revoke all on public.changes from anon, authenticated;
grant select on public.changes to authenticated;

-- What an undo can put back.
create function private.tracked(row_now jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(row_now) where key in
    ('title', 'detail', 'steps', 'links', 'options', 'blocks', 'due', 'state', 'outcome', 'shot_path', 'name', 'stand', 'repos', 'source_url')
$$;
-- True while everything the agent left is still as the agent left it.
create function private.untouched(row_now jsonb, left_by_agent jsonb) returns boolean
language sql immutable set search_path = ''
as $$ select not exists (select from jsonb_each(left_by_agent) where row_now -> key is distinct from value) $$;
revoke execute on function private.tracked, private.untouched from public;

create function private.log_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  now_row jsonb := private.tracked(to_jsonb(new));
  was jsonb := case when tg_op = 'UPDATE' then private.tracked(to_jsonb(old)) else '{}' end;
  item bigint := case when tg_table_name = 'items' then (to_jsonb(new) ->> 'id')::bigint end;
  project text := coalesce(to_jsonb(new) ->> 'project_id', to_jsonb(new) ->> 'id');
  client text := auth.jwt() ->> 'client_id';
  b jsonb; a jsonb; last public.changes;
begin
  if not public.is_agent() then return null; end if;
  select coalesce(jsonb_object_agg(key, value), '{}') into a from jsonb_each(now_row) where value is distinct from was -> key;
  if a = '{}' then return null; end if;
  select coalesce(jsonb_object_agg(key, value), '{}') into b from jsonb_each(was) where a ? key;

  select * into last from public.changes c where c.user_id = new.user_id and c.project_id = project and c.item_id is not distinct from item
    order by c.id desc limit 1;
  if last.client_id = client and last.undone_at is null and last.first_at > now() - interval '6 hours'
    and tg_op = 'UPDATE' and private.untouched(was, last.after) then
    b := b || last.before;
    a := last.after || a;
    -- Drop what is back to how it was.
    if not last.added then
      select coalesce(jsonb_object_agg(key, value), '{}') into a from jsonb_each(a) where value is distinct from b -> key;
      select coalesce(jsonb_object_agg(key, value), '{}') into b from jsonb_each(b) where a ? key;
    end if;
    if a = '{}' then delete from public.changes where id = last.id;
    else update public.changes set before = case when last.added then '{}' else b end, after = a, at = now() where id = last.id;
    end if;
  else
    insert into public.changes (user_id, project_id, item_id, client_id, agent, added, before, after)
    values (new.user_id, project, item, client, coalesce((select left(o.client_name, 80) from auth.oauth_clients o where o.id::text = client), 'An assistant'),
      tg_op = 'INSERT', b, a);
  end if;
  return null;
end $$;
create trigger log_change after insert or update on public.items for each row execute function private.log_change();
create trigger log_change after insert or update on public.projects for each row execute function private.log_change();

-- The last two weeks, newest first. "undoable" is false once anything it changed was changed again.
create function public.activity() returns table (id bigint, at timestamptz, project_id text, item_id bigint, agent text, added boolean, after jsonb, title text, undone boolean, undoable boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.at, c.project_id, c.item_id, c.agent, c.added, c.after, i.title, c.undone_at is not null,
    c.undone_at is null and case when c.item_id is null then not c.added and private.untouched(to_jsonb(p), c.after)
      else private.untouched(to_jsonb(i), c.after) and not (c.added and i.state = 'done' and i.outcome = 'withdrawn') end
  from public.changes c join public.projects p on p.user_id = c.user_id and p.id = c.project_id left join public.items i on i.id = c.item_id
  where c.user_id = private.owner_only() and c.at > now() - interval '14 days'
  order by c.at desc limit 500
$$;

-- Puts the fields back. Something an agent added is withdrawn, because nothing in Mesa is ever deleted.
create function public.undo_change(change bigint) returns void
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
        due = i.due, state = i.state, outcome = i.outcome, shot_path = i.shot_path where id = i.id;
    end if;
  end if;
  update public.changes set undone_at = now() where id = c.id;
end $$;
revoke execute on function private.log_change, private.resumed from public;
revoke execute on function public.activity, public.undo_change from public, anon, authenticated;
grant execute on function public.activity, public.undo_change to authenticated;

select cron.schedule('mesa-changes', '23 6 * * *', $$delete from public.changes where at < now() - interval '30 days'$$);
