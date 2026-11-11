-- Daily targets: a member's kcal target and meals per day, with history.
-- Each row applies from `effective_from` until the next row; a change made on the same day
-- overwrites that day's row (unique per user and date), so earlier days keep their target.
-- Authenticated users see and write only their own rows. No policies for anon by design.
-- Rows are never deleted by users; history is kept.

create table public.daily_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  effective_from date not null,
  kcal_target integer not null check (kcal_target between 800 and 6000),
  meals_per_day integer not null check (meals_per_day between 1 and 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Also serves as the index for "target in effect on date X" (user_id = ? and effective_from <= ?).
  constraint daily_targets_user_id_effective_from_key unique (user_id, effective_from)
);

-- Row Level Security: own rows only for authenticated users.
alter table public.daily_targets enable row level security;

create policy "daily_targets_select_authenticated"
  on public.daily_targets
  for select
  to authenticated
  using (user_id = auth.uid());

create policy "daily_targets_insert_authenticated"
  on public.daily_targets
  for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "daily_targets_update_authenticated"
  on public.daily_targets
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
