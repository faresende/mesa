-- One owner, many agents. Agents sign in through OAuth as the owner, and their
-- tokens carry a client_id claim. The owner's own sessions do not.

create function public.is_agent() returns boolean
language sql stable set search_path = ''
as $$ select (auth.jwt() ->> 'client_id') is not null $$;

create function public.all_https(urls text[]) returns boolean
language sql immutable set search_path = ''
as $$ select coalesce(bool_and(u ~ '^https://'), true) from unnest(urls) u $$;

create table public.projects (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null check (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  name       text not null check (length(name) between 1 and 80),
  stand      text not null default '' check (length(stand) <= 1000),
  source_url text check (source_url ~ '^https?://'),
  repos      text[] not null default '{}' check (public.all_https(repos)),
  archived   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.items (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid(),
  project_id  text not null,
  type        text not null check (type in ('do', 'approve', 'decide', 'feature')),
  state       text not null,
  title       text not null check (length(title) between 1 and 200),
  detail      text not null default '' check (length(detail) <= 4000),
  steps       text[] not null default '{}',
  links       jsonb not null default '[]' check (jsonb_typeof(links) = 'array'),
  blocks      text check (length(blocks) <= 200),
  due         date,
  shot_path   text,
  -- What an agent calls this item, such as pr-359, so logging it twice updates one row.
  ref         text check (length(ref) between 1 and 80),
  logged_by   text,
  outcome     text check (outcome in ('done', 'approved', 'sent back', 'decided', 'withdrawn')),
  comment     text check (length(comment) <= 4000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade,
  unique (user_id, project_id, ref),
  check (state = 'done' or state = any (case when type = 'feature'
    then array['queued', 'flight', 'parked'] else array['open'] end)),
  check ((state = 'done') = (outcome is not null)),
  check (outcome is null or outcome = 'withdrawn' or outcome = any (case type
    when 'approve' then array['approved', 'sent back']
    when 'decide'  then array['decided']
    else array['done'] end))
);
create index items_state on public.items (user_id, state, resolved_at);

create function public.guard_item() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.state <> 'done' then new.resolved_at := null;
  elsif tg_op = 'INSERT' or old.state <> 'done' then new.resolved_at := now();
  end if;

  if public.is_agent() then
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
create trigger guard_item before insert or update on public.items
  for each row execute function public.guard_item();

create function public.guard_project() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if public.is_agent() and new.archived <> old.archived then
    raise exception 'Only the owner can remove or restore a project.';
  end if;
  return new;
end $$;
create trigger guard_project before update on public.projects
  for each row execute function public.guard_project();

alter table public.projects enable row level security;
alter table public.items enable row level security;

create policy "owner reads" on public.projects for select to authenticated using (user_id = (select auth.uid()));
create policy "owner adds" on public.projects for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner edits" on public.projects for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "owner reads" on public.items for select to authenticated using (user_id = (select auth.uid()));
create policy "owner adds" on public.items for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner edits" on public.items for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- No delete policy on purpose: items close and projects archive, so nothing is lost by mistake.
revoke all on public.projects, public.items from anon, authenticated;
grant select, insert, update on public.projects, public.items to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shots', 'shots', false, 10485760, array['image/png', 'image/jpeg', 'image/webp']);

-- Files live under the owner's id. No update or delete: a picture cannot change after it was approved.
create policy "owner reads shots" on storage.objects for select to authenticated
  using (bucket_id = 'shots' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner adds shots" on storage.objects for insert to authenticated
  with check (bucket_id = 'shots' and (storage.foldername(name))[1] = (select auth.uid())::text);
