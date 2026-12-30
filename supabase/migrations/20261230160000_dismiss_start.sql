-- The owner can put a failure away: it was sorted out elsewhere, or trying again would fail the same way.
-- The run keeps its error, so the item still says what happened. Only a dismissed run is finished and has one.
create function public.dismiss_start(start bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := private.owner_only();
begin
  update public.starts set state = 'finished', error = coalesce(error, 'It did not get done.'), updated_at = now()
    where id = start and user_id = me and state = 'failed';
  if not found then raise exception 'This was already dismissed or tried again.'; end if;
  -- No device needs to hear about it any more.
  delete from private.news where start_id = start and told_at is null;
end $$;
revoke execute on function public.dismiss_start from public, anon, authenticated;
grant execute on function public.dismiss_start to authenticated;
