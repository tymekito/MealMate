-- Meal plan: a member's meals for a calendar day — which recipe and how many servings.
-- Nutrition is not stored: it is computed live from the recipe, so editing a recipe (or filling in
-- ingredient data in Studio) changes every day it is planned on, past days included.
-- Deleting a recipe keeps its plan entries: recipe_id becomes NULL (on delete set null) and a
-- BEFORE DELETE trigger on recipes first copies the recipe's current name into recipe_name, so the
-- meal stays in the plan as "recipe deleted" and counts as missing in the day's totals.
-- Authenticated users see, add and remove only their own entries. No policies for anon by design.
-- No update policy: changing servings means removing the meal and adding it again.
-- Check constraints mirror the zod validation in src/lib/services/meal-plan.ts.

create table public.meal_plan_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plan_date date not null,
  recipe_id uuid references public.recipes (id) on delete set null,
  -- Filled only by the trigger below when the recipe is deleted; NULL while the recipe exists.
  recipe_name text,
  -- 0.5 to 20 in steps of 0.5.
  servings numeric(3, 1) not null default 1
    check (servings >= 0.5 and servings <= 20 and servings * 2 = trunc(servings * 2)),
  created_at timestamptz not null default now(),
  constraint meal_plan_entries_recipe_or_name check (recipe_id is not null or recipe_name is not null)
);

-- Reading a day (and a range of days for the shopping list, S-04) in the order meals were added.
create index meal_plan_entries_user_id_plan_date_created_at_idx
  on public.meal_plan_entries (user_id, plan_date, created_at);

-- Supports the name trigger and the on delete set null action when a recipe is deleted.
create index meal_plan_entries_recipe_id_idx on public.meal_plan_entries (recipe_id);

-- Row Level Security: own entries only for authenticated users.
alter table public.meal_plan_entries enable row level security;

create policy "meal_plan_entries_select_authenticated"
  on public.meal_plan_entries
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- A foreign key is not subject to RLS, so ownership of the recipe is checked explicitly:
-- a member can plan only their own recipes. recipe_name is reserved for the trigger.
create policy "meal_plan_entries_insert_authenticated"
  on public.meal_plan_entries
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and recipe_id is not null
    and recipe_name is null
    and exists (
      select 1 from public.recipes r
      where r.id = meal_plan_entries.recipe_id and r.user_id = (select auth.uid())
    )
  );

create policy "meal_plan_entries_delete_authenticated"
  on public.meal_plan_entries
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------------
-- Remember the recipe's name when it is deleted
-- ---------------------------------------------------------------------------------------------

-- Must run BEFORE DELETE: the foreign key's set null action runs after BEFORE triggers, so here
-- recipe_id still points at the recipe being deleted. security definer because members have no
-- update policy on meal_plan_entries; it touches only rows that reference the deleted recipe.
create function public.remember_deleted_recipe_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.meal_plan_entries
  set recipe_name = old.name
  where recipe_id = old.id;

  return old;
end;
$$;

revoke execute on function public.remember_deleted_recipe_name() from public, anon, authenticated;

create trigger recipes_remember_name_before_delete
  before delete on public.recipes
  for each row
  execute function public.remember_deleted_recipe_name();
