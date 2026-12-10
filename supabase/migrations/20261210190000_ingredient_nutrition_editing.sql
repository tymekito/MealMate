-- Ingredient nutrition editing: any signed-in member may fill in and correct the four nutrition
-- values (per 100 g) of a shared catalog ingredient. Renaming and deleting stay forbidden.
-- Also teaches save_recipe to write a line's nutrition atomically with the recipe.

-- ---------------------------------------------------------------------------------------------
-- Update policy and column privileges
-- ---------------------------------------------------------------------------------------------

-- The catalog is shared, so any member may update any row; there is no policy for anon and none for
-- delete. Which columns may change is a privilege matter, handled below.
create policy "ingredients_update_authenticated"
  on public.ingredients
  for update
  to authenticated
  using (true)
  with check (true);

-- RLS does not restrict columns, and Supabase grants authenticated full privileges on new tables
-- in public. Drop the table-wide update privilege first; a column grant alone would restrict nothing.
-- Members can then change the four nutrition values and nothing else (a name update fails with 42501).
-- anon keeps its default table privileges: with no UPDATE policy for it, an update matches 0 rows.
revoke update on public.ingredients from authenticated;
grant update (kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g) on public.ingredients to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Value ranges (next to ingredients_nutrition_all_or_none)
-- ---------------------------------------------------------------------------------------------

-- Whole kcal in 0..900, macros in 0..100 g per 100 g, and protein + fat + carbs <= 101 (one gram of
-- slack for rounding). The columns are all non-null whenever kcal is, by ingredients_nutrition_all_or_none.
-- Existing rows must satisfy this, otherwise the migration (and its transaction) fails.
alter table public.ingredients
  add constraint ingredients_nutrition_ranges check (
    kcal_per_100g is null
    or (
      kcal_per_100g = round(kcal_per_100g)
      and kcal_per_100g between 0 and 900
      and protein_per_100g between 0 and 100
      and fat_per_100g between 0 and 100
      and carbs_per_100g between 0 and 100
      and protein_per_100g + fat_per_100g + carbs_per_100g <= 101
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Atomic save: new ingredients + their nutrition + recipe + all its lines in one transaction
-- ---------------------------------------------------------------------------------------------

-- p_recipe_id NULL creates a recipe; otherwise updates the caller's recipe (P0002 when RLS hides it
-- or it does not exist; the two cases are deliberately indistinguishable).
-- p_lines: JSON array of
--   {ingredient_id?: uuid, new_name?: text, quantity: numeric, unit: text,
--    nutrition?: {kcal: number, protein: number, fat: number, carbs: number}}
-- with exactly one of ingredient_id / new_name per line. Lines replace the recipe's lines;
-- position follows array order (1-based). A new_name is trimmed and reused case-insensitively
-- if it already exists in the catalog.
-- nutrition (values per 100 g, all four required, all numbers) overwrites the four nutrition values
-- of the line's ingredient, whether it is new, found by name, or given by id; when several lines name
-- the same ingredient the last one wins. A missing key or a non-number is 22023; a value outside the
-- ingredients_nutrition_ranges limits is 23514.
-- Any failing check rolls back the whole call, including new ingredients and nutrition updates.
-- security invoker: everything runs under the caller's RLS and column privileges.
create or replace function public.save_recipe(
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
  v_nutrition jsonb;
  v_key text;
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

    -- Shape of the optional nutrition, checked before anything is written for this line. An absent
    -- key and a JSON null both mean "no nutrition".
    v_nutrition := v_line -> 'nutrition';
    if v_nutrition is not null and jsonb_typeof(v_nutrition) <> 'null' then
      if jsonb_typeof(v_nutrition) <> 'object' then
        raise exception 'line % nutrition must be a JSON object', v_position using errcode = '22023';
      end if;

      foreach v_key in array array['kcal', 'protein', 'fat', 'carbs']
      loop
        if jsonb_typeof(v_nutrition -> v_key) is distinct from 'number' then
          raise exception 'line % nutrition.% must be a number', v_position, v_key using errcode = '22023';
        end if;
      end loop;
    else
      v_nutrition := null;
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

    if v_nutrition is not null then
      -- Only the four granted columns; the ingredients_nutrition_ranges check is the backstop for ranges.
      update public.ingredients
      set kcal_per_100g = (v_nutrition ->> 'kcal')::numeric,
          protein_per_100g = (v_nutrition ->> 'protein')::numeric,
          fat_per_100g = (v_nutrition ->> 'fat')::numeric,
          carbs_per_100g = (v_nutrition ->> 'carbs')::numeric
      where id = v_ingredient_id;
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
