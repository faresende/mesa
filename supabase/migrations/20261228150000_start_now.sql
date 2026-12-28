-- The owner can start a queued feature at once. Asking for it is enough: the project's switch in Settings
-- is only about work that starts by itself.
alter table public.starts add column asked boolean not null default false;

create function public.start_item(item bigint) returns void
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
  if exists (select from public.starts s left join public.runners u on u.id = s.runner_id
    where s.user_id = me and i.id = any (s.items) and (s.state = 'sent' or s.state = 'started' and u.kind = 'computer')) then
    raise exception 'An agent is already on it.';
  end if;
  delete from public.starts where user_id = me and state = 'failed' and items = array[i.id];
  perform private.queue(me, i.project_id, array[i.id], now(), true);
end $$;
revoke execute on function public.start_item from public, anon, authenticated;
grant execute on function public.start_item to authenticated;

-- The functions below are the earlier ones, with "asked" carried along.
drop function private.queue(uuid, text, bigint[], timestamptz);
create function private.queue(owner uuid, project text, answered bigint[], due timestamptz, asked boolean default false) returns void
language sql set search_path = ''
as $$
  insert into public.starts as s (user_id, project_id, items, due_at, asked) values (owner, project, answered, due, asked)
  on conflict (user_id, project_id) where state = 'waiting' do update set
    items = (select array_agg(distinct i) from unnest(s.items || excluded.items) i),
    due_at = excluded.due_at, asked = s.asked or excluded.asked, updated_at = now()
$$;
revoke execute on function private.queue from public;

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
  if old.state <> 'done' and new.state = 'done' and new.outcome <> 'withdrawn' and btrim(new.blocks) <> '' then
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
    -- One agent at a time in a project a computer is still working on.
    continue when private.busy(s.user_id, s.project_id);
    -- A computer that is awake gets two minutes to take it.
    continue when s.due_at > now() - interval '2 minutes' and exists (select from public.runners u
      where u.user_id = s.user_id and s.project_id = any (u.can) and u.seen_at > now() - interval '2 minutes');
    select u.id, u.name, u.url, v.decrypted_secret as token into r
      from public.projects p join public.runners u on u.user_id = p.user_id and u.kind = 'cloud'
      join vault.decrypted_secrets v on v.id = u.secret_id
      where p.user_id = s.user_id and p.id = s.project_id and (p.resumes or s.asked) and not p.archived
      order by u.id limit 1;
    if not found then
      -- Without a cloud agent, the work waits for the computer to wake up.
      continue when exists (select from public.runners u join public.projects p on p.user_id = u.user_id
        where u.user_id = s.user_id and s.project_id = any (u.can) and p.id = s.project_id and (p.resumes or s.asked) and not p.archived);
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

create or replace function private.daily() returns void
language plpgsql set search_path = ''
as $$
declare s record;
begin
  for s in delete from public.starts t using public.projects p
    where p.user_id = t.user_id and p.id = t.project_id and (p.resumes or t.asked) and not p.archived
    and t.state = 'failed' and t.created_at > now() - interval '3 days' returning t.*
  loop
    perform private.queue(s.user_id, s.project_id, s.items, now(), s.asked);
    -- Keep the first date, so a start that keeps failing is given up after three days.
    update public.starts set created_at = least(created_at, s.created_at)
      where user_id = s.user_id and project_id = s.project_id and state = 'waiting';
  end loop;
  delete from cron.job_run_details where end_time < now() - interval '3 days';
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
  if not room then return; end if;

  update public.starts s set state = 'started', updated_at = now(), runner_id = me.id, agent = me.name, error = null
    where s.id = (select w.id from public.starts w join public.projects p on p.user_id = w.user_id and p.id = w.project_id
      where w.user_id = me.user_id and w.state = 'waiting' and w.due_at <= now() and w.project_id = any (me.can)
      and (p.resumes or w.asked) and not p.archived and not private.busy(w.user_id, w.project_id)
      order by w.due_at limit 1 for update of w skip locked)
    returning s.* into taken;
  if found then return query select taken.id, taken.project_id, taken.items; end if;
end $$;

create or replace function public.retry_start(start bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); s record;
begin
  delete from public.starts where id = start and user_id = me and state = 'failed' returning * into s;
  if not found then raise exception 'This was already tried again.'; end if;
  perform private.queue(me, s.project_id, s.items, now(), s.asked);
end $$;
