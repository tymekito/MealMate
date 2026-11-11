-- Chat assistant: drafts of proposed actions awaiting user decision, and a per-call AI cost log.
-- Authenticated users see and write only their own rows. No policies for anon by design.
-- Drafts are never deleted by users; usage rows are append-only.

create type public.assistant_draft_status as enum ('pending', 'applying', 'applied', 'rejected', 'failed');

create table public.assistant_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  action text not null,
  payload jsonb not null,
  summary text not null,
  status public.assistant_draft_status not null default 'pending',
  result_message text,
  error text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create index assistant_drafts_user_id_status_idx on public.assistant_drafts (user_id, status);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  model text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_creation_input_tokens integer not null default 0 check (cache_creation_input_tokens >= 0),
  cache_read_input_tokens integer not null default 0 check (cache_read_input_tokens >= 0),
  cost_usd numeric(12, 6) not null check (cost_usd >= 0),
  created_at timestamptz not null default now()
);

-- Supports the monthly cost sum used for limit enforcement.
create index ai_usage_created_at_idx on public.ai_usage (created_at);

-- Row Level Security: own rows only for authenticated users.
alter table public.assistant_drafts enable row level security;
alter table public.ai_usage enable row level security;

create policy "assistant_drafts_select_authenticated"
  on public.assistant_drafts
  for select
  to authenticated
  using (user_id = auth.uid());

create policy "assistant_drafts_insert_authenticated"
  on public.assistant_drafts
  for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "assistant_drafts_update_authenticated"
  on public.assistant_drafts
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "ai_usage_select_authenticated"
  on public.ai_usage
  for select
  to authenticated
  using (user_id = auth.uid());

create policy "ai_usage_insert_authenticated"
  on public.ai_usage
  for insert
  to authenticated
  with check (user_id = auth.uid());

-- Total AI cost of the current calendar month (UTC) across all users, for the global spend limit.
-- security definer so it can sum rows that RLS hides from the caller; exposes only the aggregate.
create function public.ai_cost_this_month()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0)
  from public.ai_usage
  where created_at >= date_trunc('month', now(), 'UTC');
$$;

revoke execute on function public.ai_cost_this_month() from public, anon;
grant execute on function public.ai_cost_this_month() to authenticated;
