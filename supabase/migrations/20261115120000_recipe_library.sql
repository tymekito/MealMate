-- Recipe library: a member's own recipes with ingredient lines, a private photo bucket and an
-- atomic save function.
-- Authenticated users see and write only their own recipes and lines. No policies for anon by design.
-- Members may add an ingredient to the shared catalog by name only (no nutrition values); nutrition
-- and conversions are still filled in by roles that bypass RLS (Supabase Studio, SQL editor).
-- Catalog rows are never updated or deleted by members (no update/delete policies on ingredients).
-- Check constraints mirror the zod validation in src/lib/services/recipes.ts.

-- ---------------------------------------------------------------------------------------------
-- Recipes
-- ---------------------------------------------------------------------------------------------

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  servings integer not null default 1 check (servings between 1 and 50),
  steps text not null default '' check (char_length(steps) <= 5000),
  -- Object path in the "recipe-photos" bucket: <user_id>/<recipe_id>/<file_id>.<ext>.
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Supports the member's library sorted and searched by name.
create index recipes_user_id_name_idx on public.recipes (user_id, lower(name));

create table public.recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  -- restrict: a catalog ingredient used by any recipe cannot be removed from under it.
  ingredient_id uuid not null references public.ingredients (id) on delete restrict,
  quantity numeric not null check (quantity > 0 and quantity <= 100000),
  unit public.measure_unit not null,
  position integer not null,
  -- Also serves as the index for loading a recipe's lines in order.
  constraint recipe_ingredients_recipe_id_position_key unique (recipe_id, position)
);

-- Supports "which recipes use ingredient X" (shopping list, S-04).
create index recipe_ingredients_ingredient_id_idx on public.recipe_ingredients (ingredient_id);

-- Row Level Security: own recipes only for authenticated users; lines follow their recipe.
alter table public.recipes enable row level security;
alter table public.recipe_ingredients enable row level security;

create policy "recipes_select_authenticated"
  on public.recipes
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "recipes_insert_authenticated"
  on public.recipes
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "recipes_update_authenticated"
  on public.recipes
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "recipes_delete_authenticated"
  on public.recipes
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

create policy "recipe_ingredients_select_authenticated"
  on public.recipe_ingredients
  for select
  to authenticated
  using (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_ingredients.recipe_id and r.user_id = (select auth.uid())
    )
  );

create policy "recipe_ingredients_insert_authenticated"
  on public.recipe_ingredients
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_ingredients.recipe_id and r.user_id = (select auth.uid())
    )
  );

create policy "recipe_ingredients_update_authenticated"
  on public.recipe_ingredients
  for update
  to authenticated
  using (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_ingredients.recipe_id and r.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_ingredients.recipe_id and r.user_id = (select auth.uid())
    )
  );

create policy "recipe_ingredients_delete_authenticated"
  on public.recipe_ingredients
  for delete
  to authenticated
  using (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_ingredients.recipe_id and r.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Ingredient catalog: narrow insert path for members
-- ---------------------------------------------------------------------------------------------

-- Who added the ingredient; NULL for rows written outside the app (seed, Studio).
alter table public.ingredients
  add column created_by uuid default auth.uid() references auth.users (id) on delete set null;

alter table public.ingredients
  add constraint ingredients_name_length check (char_length(btrim(name)) between 1 and 80);

-- A member may add a name-only ingredient as themselves. Update and delete stay forbidden.
create policy "ingredients_insert_authenticated"
  on public.ingredients
  for insert
  to authenticated
  with check (
    kcal_per_100g is null
    and protein_per_100g is null
    and fat_per_100g is null
    and carbs_per_100g is null
    and created_by = (select auth.uid())
  );

-- ---------------------------------------------------------------------------------------------
-- Storage: private bucket for recipe photos
-- ---------------------------------------------------------------------------------------------

-- 5 MB limit; JPEG, PNG and WebP only. Private: read through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-photos', 'recipe-photos', false, 5242880, '{image/jpeg,image/png,image/webp}');

-- Members read and write only objects under their own top-level folder (<user_id>/...).
create policy "recipe_photos_select_authenticated"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'recipe-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "recipe_photos_insert_authenticated"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'recipe-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "recipe_photos_update_authenticated"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'recipe-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'recipe-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "recipe_photos_delete_authenticated"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'recipe-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------------------------
-- Atomic save: new ingredients + recipe + all its lines in one transaction
-- ---------------------------------------------------------------------------------------------

-- p_recipe_id NULL creates a recipe; otherwise updates the caller's recipe (P0002 when RLS hides it
-- or it does not exist; the two cases are deliberately indistinguishable).
-- p_lines: JSON array of {ingredient_id?: uuid, new_name?: text, quantity: numeric, unit: text}
-- with exactly one of ingredient_id / new_name per line. Lines replace the recipe's lines;
-- position follows array order (1-based). A new_name is trimmed and reused case-insensitively
-- if it already exists in the catalog. Any failing check rolls back the whole call.
-- security invoker: everything runs under the caller's RLS.
create function public.save_recipe(
  p_recipe_id uuid,
  p_name text,
  p_servings integer,
  p_steps text,
  p_lines jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_recipe_id uuid;
  v_line jsonb;
  v_position bigint;
  v_has_id boolean;
  v_has_name boolean;
  v_new_name text;
  v_ingredient_id uuid;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'p_lines must be a JSON array' using errcode = '22023';
  end if;

  if p_recipe_id is null then
    insert into public.recipes (name, servings, steps)
    values (btrim(p_name), p_servings, p_steps)
    returning id into v_recipe_id;
  else
    update public.recipes
    set name = btrim(p_name),
        servings = p_servings,
        steps = p_steps,
        updated_at = now()
    where id = p_recipe_id
    returning id into v_recipe_id;

    if v_recipe_id is null then
      raise exception 'recipe % not found', p_recipe_id using errcode = 'P0002';
    end if;

    delete from public.recipe_ingredients where recipe_id = v_recipe_id;
  end if;

  for v_line, v_position in
    select l.value, l.ordinality from jsonb_array_elements(p_lines) with ordinality as l (value, ordinality)
  loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line % must be a JSON object', v_position using errcode = '22023';
    end if;

    v_has_id := (v_line ->> 'ingredient_id') is not null;
    v_has_name := (v_line ->> 'new_name') is not null;

    if v_has_id = v_has_name then
      raise exception 'line % must have exactly one of ingredient_id or new_name', v_position
        using errcode = '22023';
    end if;

    if v_has_id then
      v_ingredient_id := (v_line ->> 'ingredient_id')::uuid;
    else
      v_new_name := btrim(v_line ->> 'new_name');

      -- The conflict target must match the ingredients_name_lower_key index expression exactly.
      insert into public.ingredients (name)
      values (v_new_name)
      on conflict ((lower(name))) do nothing;

      select i.id into v_ingredient_id
      from public.ingredients i
      where lower(i.name) = lower(v_new_name);
    end if;

    insert into public.recipe_ingredients (recipe_id, ingredient_id, quantity, unit, position)
    values (
      v_recipe_id,
      v_ingredient_id,
      (v_line ->> 'quantity')::numeric,
      (v_line ->> 'unit')::public.measure_unit,
      v_position
    );
  end loop;

  return v_recipe_id;
end;
$$;

revoke execute on function public.save_recipe(uuid, text, integer, text, jsonb) from public, anon;
grant execute on function public.save_recipe(uuid, text, integer, text, jsonb) to authenticated;
