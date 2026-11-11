-- Ingredient catalog: nutrition values per 100 g and unit-to-gram conversions.
-- Read-only for authenticated members; rows are written only by roles that bypass RLS
-- (Supabase Studio, SQL editor). No policies for anon and no write policies by design.

-- Units used by recipes. UI labels (PL): g, kg, ml, l, szt., łyżka, łyżeczka, szklanka.
create type public.measure_unit as enum ('g', 'kg', 'ml', 'l', 'piece', 'tbsp', 'tsp', 'cup');

create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kcal_per_100g numeric check (kcal_per_100g >= 0),
  protein_per_100g numeric check (protein_per_100g >= 0),
  fat_per_100g numeric check (fat_per_100g >= 0),
  carbs_per_100g numeric check (carbs_per_100g >= 0),
  created_at timestamptz not null default now(),
  -- Either all four nutrition values are present or none of them.
  constraint ingredients_nutrition_all_or_none check (
    num_nulls(kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g) in (0, 4)
  )
);

create unique index ingredients_name_lower_key on public.ingredients (lower(name));

create table public.unit_conversions (
  id uuid primary key default gen_random_uuid(),
  -- NULL = generic conversion applying to every ingredient without its own row.
  ingredient_id uuid references public.ingredients (id) on delete cascade,
  unit public.measure_unit not null,
  grams_per_unit numeric not null check (grams_per_unit > 0),
  constraint unit_conversions_ingredient_unit_key unique nulls not distinct (ingredient_id, unit),
  -- g/kg are fixed in code; l derives from ml.
  constraint unit_conversions_unit_convertible check (unit in ('ml', 'piece', 'tbsp', 'tsp', 'cup')),
  -- A "piece" only makes sense per ingredient.
  constraint unit_conversions_piece_per_ingredient check (ingredient_id is not null or unit <> 'piece')
);

-- Generic conversions (needed in production as well, hence in the migration, not the seed).
insert into public.unit_conversions (ingredient_id, unit, grams_per_unit) values
  (null, 'ml', 1),
  (null, 'tbsp', 15),
  (null, 'tsp', 5),
  (null, 'cup', 250);

-- Row Level Security: read-only catalog for authenticated users.
alter table public.ingredients enable row level security;
alter table public.unit_conversions enable row level security;

create policy "ingredients_select_authenticated"
  on public.ingredients
  for select
  to authenticated
  using (true);

create policy "unit_conversions_select_authenticated"
  on public.unit_conversions
  for select
  to authenticated
  using (true);
