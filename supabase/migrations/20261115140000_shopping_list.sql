-- Shopping list: a member's current shopping list built from selected days of the meal plan.
-- The list is a snapshot: ingredient names and summed amounts are copied in when the list is
-- created, so later changes to the plan, a recipe or the catalog do not change it.
-- One current list per member (unique user_id); creating a new list replaces the old one through
-- the atomic replace_shopping_list function below.
-- Authenticated users see only their own list and its items. No policies for anon by design.
-- The only in-place change a member can make is ticking an item off: no update policy on lists,
-- and on items a column grant limits updates to "checked". Items are never deleted one by one;
-- they go with their list (on delete cascade).

create table public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The plan days the list was built from.
  plan_dates date[] not null check (cardinality(plan_dates) between 1 and 14),
  -- Meals whose recipe was deleted, so their ingredients are missing: [{date, name}].
  gaps jsonb not null default '[]' check (jsonb_typeof(gaps) = 'array'),
  created_at timestamptz not null default now(),
  constraint shopping_lists_user_id_key unique (user_id)
);

create table public.shopping_list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.shopping_lists (id) on delete cascade,
  -- NULL once the catalog ingredient is removed; the item keeps its snapshot name.
  ingredient_id uuid references public.ingredients (id) on delete set null,
  ingredient_name text not null,
  -- One entry per normalized unit: [{unit, quantity, grams, reason}].
  amounts jsonb not null
    check (jsonb_typeof(amounts) = 'array' and jsonb_array_length(amounts) >= 1),
  position integer not null,
  checked boolean not null default false,
  -- Also serves as the index for loading a list's items in order.
  constraint shopping_list_items_list_id_position_key unique (list_id, position)
);

-- Supports the on delete set null action when a catalog ingredient is removed.
create index shopping_list_items_ingredient_id_idx on public.shopping_list_items (ingredient_id);

-- Row Level Security: own list only for authenticated users; items follow their list.
alter table public.shopping_lists enable row level security;
alter table public.shopping_list_items enable row level security;

create policy "shopping_lists_select_authenticated"
  on public.shopping_lists
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "shopping_lists_insert_authenticated"
  on public.shopping_lists
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "shopping_lists_delete_authenticated"
  on public.shopping_lists
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

create policy "shopping_list_items_select_authenticated"
  on public.shopping_list_items
  for select
  to authenticated
  using (
    exists (
      select 1 from public.shopping_lists l
      where l.id = shopping_list_items.list_id and l.user_id = (select auth.uid())
    )
  );

create policy "shopping_list_items_insert_authenticated"
  on public.shopping_list_items
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.shopping_lists l
      where l.id = shopping_list_items.list_id and l.user_id = (select auth.uid())
    )
  );

-- Row ownership for ticking off; which columns may change is limited by the grant below.
create policy "shopping_list_items_update_authenticated"
  on public.shopping_list_items
  for update
  to authenticated
  using (
    exists (
      select 1 from public.shopping_lists l
      where l.id = shopping_list_items.list_id and l.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.shopping_lists l
      where l.id = shopping_list_items.list_id and l.user_id = (select auth.uid())
    )
  );

-- RLS does not restrict columns, and Supabase grants authenticated full privileges on new tables
-- in public. Drop the table-wide update privilege first; a column grant alone would restrict nothing.
revoke update on public.shopping_list_items from authenticated, anon;
grant update (checked) on public.shopping_list_items to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Atomic replace: drop the member's current list and insert the new one with its items
-- ---------------------------------------------------------------------------------------------

-- p_items: JSON array of {ingredient_id: uuid | null, ingredient_name: text, amounts: jsonb} in
-- display order; position follows array order (1-based). Returns the new list's id.
-- Any failing check (e.g. empty amounts, more than 14 dates) rolls back the whole call, leaving
-- the previous list untouched.
-- security invoker: everything runs under the caller's RLS.
create function public.replace_shopping_list(
  p_dates date[],
  p_gaps jsonb,
  p_items jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_list_id uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items must be a JSON array' using errcode = '22023';
  end if;

  delete from public.shopping_lists where user_id = auth.uid();

  insert into public.shopping_lists (plan_dates, gaps)
  values (p_dates, p_gaps)
  returning id into v_list_id;

  insert into public.shopping_list_items (list_id, ingredient_id, ingredient_name, amounts, position)
  select
    v_list_id,
    (i.value ->> 'ingredient_id')::uuid,
    i.value ->> 'ingredient_name',
    i.value -> 'amounts',
    i.ordinality::integer
  from jsonb_array_elements(p_items) with ordinality as i (value, ordinality);

  return v_list_id;
end;
$$;

revoke execute on function public.replace_shopping_list(date[], jsonb, jsonb) from public, anon;
grant execute on function public.replace_shopping_list(date[], jsonb, jsonb) to authenticated;
