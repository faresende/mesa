-- When the owner answers an item that holds work up, start an agent to carry on.
-- One of the owner's computers comes first: it asks for due work every few seconds, so nothing on it
-- has to be reachable from outside. When none is awake, pg_cron and pg_net call an agent in the cloud.
create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema private;

create table public.runners (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (length(name) between 1 and 80),
  kind       text not null check (kind in ('computer', 'cloud')),
  -- In the cloud: the address to call, and its token in Vault.
  url        text check (length(url) <= 500),
  secret_id  uuid,
  -- On a computer: the hash of its token, when it last asked for work, and the projects it has a folder for.
  token_hash bytea unique,
  seen_at    timestamptz,
  can        text[] not null default '{}',
  created_at timestamptz not null default now(),
  check ((kind = 'cloud') = (url is not null and secret_id is not null)),
  check ((kind = 'computer') = (token_hash is not null))
);
alter table public.projects add column resumes boolean not null default false;

-- One row per start. A project has at most one waiting, so ten answers in a row start one agent.
create table public.starts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null,
  project_id  text not null,
  items       bigint[] not null,
  state       text not null default 'waiting' check (state in ('waiting', 'sent', 'started', 'finished', 'failed')),
  due_at      timestamptz not null,
  request_id  bigint,
  runner_id   bigint references public.runners (id) on delete set null,
  agent       text,
  session_url text,
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade
);
create unique index starts_waiting on public.starts (user_id, project_id) where state = 'waiting';
create index starts_project on public.starts (user_id, project_id, created_at);

-- The owner reads both tables in Mesa and changes them only through the functions below.
alter table public.runners enable row level security;
alter table public.starts enable row level security;
create policy "owner reads" on public.runners for select to authenticated
  using (user_id = (select auth.uid()) and not (select public.is_agent()));
create policy "owner reads" on public.starts for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.runners, public.starts from anon, authenticated;
grant select (id, user_id, name, kind, url, seen_at, can, created_at) on public.runners to authenticated;
grant select on public.starts to authenticated;

create function private.queue(owner uuid, project text, answered bigint[], due timestamptz) returns void
language sql set search_path = ''
as $$
  insert into public.starts as s (user_id, project_id, items, due_at) values (owner, project, answered, due)
  on conflict (user_id, project_id) where state = 'waiting' do update set
    items = (select array_agg(distinct i) from unnest(s.items || excluded.items) i),
    due_at = excluded.due_at, updated_at = now()
$$;

create function private.follow_up() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Only the owner's own answer starts work, never an agent closing its own item.
  if public.is_agent() or auth.uid() is distinct from new.user_id then return null; end if;

  if old.state <> 'done' and new.state = 'done' and new.outcome <> 'withdrawn' and btrim(new.blocks) <> '' then
    if exists (select from public.projects p where p.user_id = new.user_id and p.id = new.project_id
      and p.resumes and not p.archived) then
      perform private.queue(new.user_id, new.project_id, array[new.id], now() + interval '1 minute');
    end if;
  elsif old.state = 'done' and new.state <> 'done' then
    delete from public.starts where user_id = new.user_id and project_id = new.project_id
      and state in ('waiting', 'failed') and items = array[new.id];
    update public.starts set items = array_remove(items, new.id), updated_at = now()
      where user_id = new.user_id and project_id = new.project_id
      and state in ('waiting', 'failed') and new.id = any (items);
  end if;
  return null;
end $$;
create trigger follow_up after update of state on public.items
  for each row execute function private.follow_up();

create function private.busy(owner uuid, project text) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select from public.starts s join public.runners u on u.id = s.runner_id
    where s.user_id = owner and s.project_id = project and s.state = 'started' and u.kind = 'computer')
$$;

create function private.dispatch() returns void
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
      where p.user_id = s.user_id and p.id = s.project_id and p.resumes and not p.archived
      order by u.id limit 1;
    if not found then
      -- Without a cloud agent, the work waits for the computer to wake up.
      continue when exists (select from public.runners u join public.projects p on p.user_id = u.user_id
        where u.user_id = s.user_id and s.project_id = any (u.can) and p.id = s.project_id and p.resumes and not p.archived);
      update public.starts set state = 'failed', updated_at = now(), error = 'No agent can pick up this project.' where id = s.id;
      continue;
    end if;
    begin
      -- Ids only. What the items say is read through Mesa, where it is marked as information.
      update public.starts set state = 'sent', updated_at = now(), runner_id = r.id, agent = r.name, request_id = net.http_post(
        url := r.url, timeout_milliseconds := 30000,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || r.token, 'anthropic-version', '2026-10-21'),
        body := jsonb_build_object('text', format('Mesa project: %s. The owner just answered these items: %s.', s.project_id, array_to_string(s.items, ', ')))
      ) where id = s.id;
    exception when others then
      update public.starts set state = 'failed', updated_at = now(), error = 'The call could not be made.' where id = s.id;
    end;
  end loop;
end $$;

-- Once a day: try again what failed in the last three days, and drop old scheduler logs.
create function private.daily() returns void
language plpgsql set search_path = ''
as $$
declare s record;
begin
  for s in delete from public.starts t using public.projects p
    where p.user_id = t.user_id and p.id = t.project_id and p.resumes and not p.archived
    and t.state = 'failed' and t.created_at > now() - interval '3 days' returning t.*
  loop
    perform private.queue(s.user_id, s.project_id, s.items, now());
    -- Keep the first date, so a start that keeps failing is given up after three days.
    update public.starts set created_at = least(created_at, s.created_at)
      where user_id = s.user_id and project_id = s.project_id and state = 'waiting';
  end loop;
  delete from cron.job_run_details where end_time < now() - interval '3 days';
end $$;

create function private.owner_only() returns uuid
language plpgsql set search_path = ''
as $$
begin
  if auth.uid() is null or public.is_agent() then raise exception 'Only the owner can do this.'; end if;
  return auth.uid();
end $$;

create function public.add_runner(name text, url text, token text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); made bigint;
begin
  if url !~ '^https://[^[:space:]]+$' then raise exception 'The address must start with https://'; end if;
  if token !~ '^[[:graph:]]+$' or length(token) not between 8 and 500 then raise exception 'That does not look like a token.'; end if;
  insert into public.runners (user_id, name, kind, url, secret_id) values (me, btrim(add_runner.name), 'cloud', add_runner.url, vault.create_secret(token))
    returning id into made;
  return made;
end $$;

-- Returns the computer's token. Only its hash is kept, so this is the one time it can be read.
create function public.add_computer(name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); token text := 'mesa_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.runners (user_id, name, kind, token_hash) values (me, btrim(add_computer.name), 'computer', sha256(token::bytea));
  return token;
end $$;

-- A computer's token lets it do the next two things and nothing else: it cannot read or change items.
-- claim_start says "I am awake, I hold these projects, I am running these", and takes one start if there is room.
create function public.claim_start(token text, can text[], running bigint[], room boolean)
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
      and p.resumes and not p.archived and not private.busy(w.user_id, w.project_id)
      order by w.due_at limit 1 for update of w skip locked)
    returning s.* into taken;
  if found then return query select taken.id, taken.project_id, taken.items; end if;
end $$;

create function public.report_start(token text, start bigint, error text default null) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
begin
  update public.starts s set state = case when error is null then 'finished' else 'failed' end, updated_at = now(), error = left(report_start.error, 300)
    from public.runners u where u.token_hash = sha256(token::bytea) and s.runner_id = u.id and s.id = start and s.state = 'started';
end $$;

create function public.remove_runner(runner bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); old_secret uuid;
begin
  delete from public.runners where id = runner and user_id = me returning secret_id into old_secret;
  delete from vault.secrets where id = old_secret;
end $$;

create function public.retry_start(start bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only(); s record;
begin
  delete from public.starts where id = start and user_id = me and state = 'failed' returning * into s;
  if not found then raise exception 'This was already tried again.'; end if;
  perform private.queue(me, s.project_id, s.items, now());
end $$;

revoke execute on all functions in schema private from public;
revoke execute on function public.add_runner, public.add_computer, public.remove_runner, public.retry_start, public.claim_start, public.report_start from public, anon, authenticated;
grant execute on function public.add_runner, public.add_computer, public.remove_runner, public.retry_start to authenticated;
grant execute on function public.claim_start, public.report_start to anon;

create or replace function public.guard_project() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if public.is_agent() then
    if tg_op = 'UPDATE' and new.archived <> old.archived then
      raise exception 'Only the owner can remove or restore a project.';
    end if;
    if new.resumes and not (tg_op = 'UPDATE' and old.resumes) then
      raise exception 'Only the owner can let work resume by itself.';
    end if;
  end if;
  return new;
end $$;
drop trigger guard_project on public.projects;
create trigger guard_project before insert or update on public.projects
  for each row execute function public.guard_project();

select cron.schedule('mesa-starts', '30 seconds', 'select private.dispatch()');
select cron.schedule('mesa-daily', '17 6 * * *', 'select private.daily()');
