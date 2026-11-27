-- Assistant drafts: a draft is immutable once created and its status only moves forward.
-- The update policy on assistant_drafts checks only ownership (user_id = auth.uid()), and drafts
-- are created through the member's own session, so a member could rewrite the payload of their own
-- draft through REST (an edited but valid payload would run while the card shows the old summary),
-- reset an applied draft to pending (a second run) or force any status. RLS cannot restrict columns
-- or transitions, so a BEFORE UPDATE trigger holds the rules for every client, direct REST included.
--
-- Rules, each refused with insufficient_privilege (42501) and a message saying what was refused:
--   1. A draft whose status is applied, failed or rejected cannot be updated at all.
--   2. id, action, payload, summary, user_id and created_at never change.
--   3. A status change must be one of pending -> applying, pending -> rejected,
--      applying -> applied or applying -> failed.
--   4. result_message, error and decided_at change only in the same update that moves the status
--      to a terminal value (applied, failed or rejected).
-- The app's own transitions are exactly these edges: claim (pending -> applying, no other column),
-- finish (applying -> applied | failed with result_message / error and decided_at) and reject
-- (pending -> rejected with decided_at).
--
-- updated_at records when the draft last changed; the trigger sets it, so a client cannot backdate
-- it. It lets a draft stuck in applying (a crash between claim and result) be recognised as stale.
-- Existing rows get updated_at = now() at migration time. Policies are not changed.

alter table public.assistant_drafts
  add column updated_at timestamptz not null default now();

-- security invoker: the trigger only compares old and new and touches no other table.
create function public.assistant_drafts_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status in ('applied', 'failed', 'rejected') then
    raise exception 'assistant draft is already % and cannot be changed', old.status
      using errcode = '42501';
  end if;

  if new.id is distinct from old.id then
    raise exception 'assistant draft column id cannot be changed'
      using errcode = '42501';
  end if;
  if new.action is distinct from old.action then
    raise exception 'assistant draft column action cannot be changed'
      using errcode = '42501';
  end if;
  if new.payload is distinct from old.payload then
    raise exception 'assistant draft column payload cannot be changed'
      using errcode = '42501';
  end if;
  if new.summary is distinct from old.summary then
    raise exception 'assistant draft column summary cannot be changed'
      using errcode = '42501';
  end if;
  if new.user_id is distinct from old.user_id then
    raise exception 'assistant draft column user_id cannot be changed'
      using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'assistant draft column created_at cannot be changed'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('applying', 'rejected'))
    or (old.status = 'applying' and new.status in ('applied', 'failed'))
  ) then
    raise exception 'assistant draft status cannot move from % to %', old.status, new.status
      using errcode = '42501';
  end if;

  -- Reaching here the old status is pending or applying, so a status that is not terminal means
  -- this update does not finish the draft.
  if new.status not in ('applied', 'failed', 'rejected') and (
    new.result_message is distinct from old.result_message
    or new.error is distinct from old.error
    or new.decided_at is distinct from old.decided_at
  ) then
    raise exception 'assistant draft columns result_message, error and decided_at can only be set when the status moves to applied, failed or rejected'
      using errcode = '42501';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.assistant_drafts_guard() from public, anon, authenticated;

create trigger assistant_drafts_guard_before_update
  before update on public.assistant_drafts
  for each row
  execute function public.assistant_drafts_guard();
