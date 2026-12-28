-- An approved merge does not wait for running agents. It is a run of its own, and what it held up follows as the next one.
alter table public.items add column merged_at timestamptz;

create function private.forget_merge() returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- Only a merge that ran after the owner's answer counts.
  if tg_op = 'INSERT' or old.state <> 'done' or new.state <> 'done' or new.merge_sha is distinct from old.merge_sha then new.merged_at := null; end if;
  return new;
end $$;
create trigger forget_merge before insert or update on public.items for each row execute function private.forget_merge();

create or replace function private.merges(items bigint[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('url', i.merge_url, 'sha', i.merge_sha) order by i.id), '[]') from public.items i
  where i.id = any (merges.items) and i.state = 'done' and i.outcome = 'approved' and i.merge_url is not null and i.merged_at is null
$$;

-- The end of the merge is news. The end of the agent that carries on is not.
create or replace function private.note_end() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.state <> new.state and (new.state = 'failed' or new.state = 'finished' and private.merges(new.items) <> '[]')
    and exists (select from private.devices d where d.user_id = new.user_id) then
    insert into private.news (user_id, start_id) values (new.user_id, new.id);
  end if;
  return null;
end $$;

drop function public.claim_start(text, text[], bigint[], boolean);
create function public.claim_start(token text, can text[], running bigint[], room boolean)
returns table (start bigint, project text, items bigint[], merges jsonb, held_up boolean, note text, orders jsonb)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare me public.runners; taken public.starts; todo jsonb;
begin
  update public.runners u set seen_at = now(), can = claim_start.can[1:100]
    where u.token_hash = sha256(token::bytea) returning u.* into me;
  if not found then raise exception 'Unknown computer.' using errcode = '28000'; end if;
  update public.starts s set updated_at = now() where s.id = any (running) and s.runner_id = me.id and s.state = 'started';
  if private.paused(me.user_id, runner => me.id) then return; end if;

  -- Merges need no room and pass a running agent, but go one at a time in a project, so two never go live together.
  update public.starts s set state = 'started', updated_at = now(), runner_id = me.id, agent = me.name, error = null
    where s.id = (select w.id from public.starts w join public.projects p on p.user_id = w.user_id and p.id = w.project_id
      cross join lateral (select private.merges(w.items) <> '[]' as merging) m
      where w.user_id = me.user_id and w.state = 'waiting' and w.due_at <= now() and w.project_id = any (me.can)
      and (p.resumes or w.asked) and not p.archived
      and case when m.merging then not private.paused(w.user_id, w.project_id) and not exists (select from public.starts r
          where r.user_id = w.user_id and r.project_id = w.project_id and r.state = 'started' and private.merges(r.items) <> '[]')
        else room and not private.busy(w.user_id, w.project_id) end
      order by m.merging desc, w.due_at limit 1 for update of w skip locked)
    returning s.* into taken;
  if not found then return; end if;
  todo := private.merges(taken.items);
  return query select taken.id, taken.project_id, taken.items, todo, todo = '[]' and private.held_up(taken.items), taken.note,
    -- What the owner wrote on work they handed over. Only the owner can write a comment.
    (select coalesce(jsonb_agg(jsonb_build_object('item', i.id, 'note', i.comment) order by i.id), '[]') from public.items i
      where i.id = any (taken.items) and i.type = 'feature' and i.state <> 'done' and i.comment is not null);
end $$;

create function private.held_up(items bigint[]) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select from public.items i where i.id = any (held_up.items) and (i.type = 'feature' or btrim(i.blocks) <> ''))
$$;

create or replace function public.report_start(token text, start bigint, error text default null) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare run public.starts;
begin
  update public.starts s set state = case when error is null then 'finished' else 'failed' end, updated_at = now(), error = left(report_start.error, 300)
    from public.runners u where u.token_hash = sha256(token::bytea) and s.runner_id = u.id and s.id = start and s.state = 'started'
    returning s.* into run;
  if not found or error is not null or private.merges(run.items) = '[]' then return; end if;

  update public.items i set merged_at = now() where i.id = any (run.items) and i.state = 'done' and i.outcome = 'approved' and i.merge_url is not null;
  if private.held_up(run.items) then
    -- An answer that is still in its minute keeps it.
    perform private.queue(run.user_id, run.project_id, run.items, greatest(now(), (select w.due_at from public.starts w
      where w.user_id = run.user_id and w.project_id = run.project_id and w.state = 'waiting')), run.asked);
    update public.starts w set note = run.note where w.user_id = run.user_id and w.project_id = run.project_id and w.state = 'waiting';
  end if;
end $$;
revoke execute on function private.held_up from public;
revoke execute on function public.claim_start from public, anon, authenticated;
grant execute on function public.claim_start to anon;
