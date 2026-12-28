-- What sort of work an item is. Agents can set it, and the owner can change it.
alter table public.items add column category text check (category in ('bug', 'new', 'improvement', 'upkeep'));

-- A change of category shows in Activity and can be undone, like the rest.
create or replace function private.tracked(row_now jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(row_now) where key in
    ('title', 'detail', 'steps', 'links', 'options', 'blocks', 'due', 'category', 'state', 'outcome', 'shot_path', 'merge_url', 'merge_sha', 'name', 'stand', 'repos', 'source_url')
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
        due = i.due, category = i.category, state = i.state, outcome = i.outcome, shot_path = i.shot_path, merge_url = i.merge_url, merge_sha = i.merge_sha where id = i.id;
    end if;
  end if;
  update public.changes set undone_at = now() where id = c.id;
end $$;
