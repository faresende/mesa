-- When an agent took the work. updated_at moves every few seconds while a computer runs, so it cannot say that.
alter table public.starts add column started_at timestamptz;

create function private.note_started() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.state = 'started' and old.state <> 'started' then new.started_at := now(); end if;
  return new;
end $$;
create trigger note_started before update on public.starts for each row execute function private.note_started();
revoke execute on function private.note_started from public;
