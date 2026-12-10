-- Production ingredient catalog: nutrition values per 100 g and ingredient-specific unit conversions.
--
-- Until now the catalog held data only in supabase/seed.sql, which `supabase db push` does not apply, so every
-- production ingredient had no nutrition values and every recipe showed incomplete kcal/B/T/W.
--
-- Values: protein, fat and available carbohydrates (fibre excluded, as on EU labels) per 100 g of the edible
-- part, raw unless the name says otherwise; typical values from USDA FoodData Central and EU product labels,
-- rounded. Energy is computed with the EU Regulation 1169/2011 factors (4 protein + 9 fat + 4 carbs + 2 fibre),
-- so the four numbers always agree. Approximate data for meal planning, not a medical reference.
--
-- Safe to run on a database with data: an existing ingredient of the same name (case-insensitive) only gets
-- values when it has none, and an existing conversion is never replaced. Nothing is deleted.

-- 1. Catalog ingredients.
insert into public.ingredients (name, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g)
values
  ('jajko', 140, 12.5, 9.7, 0.6),
  ('mleko 2%', 51, 3.4, 2, 4.9),
  ('mleko 3,2%', 61, 3.3, 3.2, 4.7),
  ('śmietana 12%', 134, 2.7, 12, 3.9),
  ('śmietana 18%', 186, 2.5, 18, 3.6),
  ('śmietanka 30%', 291, 2.2, 30, 3.1),
  ('jogurt naturalny', 60, 4.3, 2, 6.2),
  ('jogurt grecki', 120, 4, 10, 3.5),
  ('twaróg półtłusty', 132, 18.7, 4.7, 3.7),
  ('ser żółty', 345, 25, 27, 0.5),
  ('mozzarella', 247, 18, 19, 1),
  ('parmezan', 388, 35.8, 25.8, 3.2),
  ('masło', 748, 0.7, 82.5, 0.7),
  ('mąka pszenna', 348, 10, 1.2, 73),
  ('ryż biały', 348, 7, 0.6, 78),
  ('makaron pszenny', 352, 12, 1.5, 71),
  ('kasza gryczana', 342, 12.6, 3.1, 63),
  ('kasza jaglana', 347, 10.5, 2.9, 68),
  ('płatki owsiane', 373, 13.5, 7, 59),
  ('bułka tarta', 356, 11, 2, 72),
  ('chleb pszenny', 249, 8.5, 1.5, 49),
  ('pierś z kurczaka', 113, 22.5, 2.6, 0),
  ('mięso mielone wieprzowe', 258, 16.9, 21.2, 0),
  ('mięso mielone wołowe', 249, 17.2, 20, 0),
  ('łosoś', 202, 20.4, 13.4, 0),
  ('tuńczyk w sosie własnym', 109, 25.5, 0.8, 0),
  ('cebula', 39, 1.1, 0.1, 7.6),
  ('czosnek', 158, 6.4, 0.5, 31),
  ('marchew', 38, 0.9, 0.2, 6.8),
  ('ziemniak', 75, 2, 0.1, 15.4),
  ('pomidor', 19, 0.9, 0.2, 2.7),
  ('ogórek', 17, 0.7, 0.1, 3.1),
  ('papryka czerwona', 26, 1, 0.3, 3.9),
  ('brokuł', 36, 2.8, 0.4, 4),
  ('groszek', 73, 5.4, 0.4, 9.4),
  ('szpinak', 25, 2.9, 0.4, 1.4),
  ('pieczarki', 26, 3.1, 0.3, 2.3),
  ('cukinia', 18, 1.2, 0.3, 2.1),
  ('kapusta biała', 24, 1.3, 0.1, 3.3),
  ('awokado', 161, 2, 14.7, 1.8),
  ('pomidory krojone z puszki', 22, 1.1, 0.2, 3.5),
  ('passata pomidorowa', 30, 1.5, 0.2, 5),
  ('koncentrat pomidorowy', 89, 4.3, 0.5, 14.8),
  ('bulion warzywny', 5, 0.2, 0.1, 0.9),
  ('jabłko', 53, 0.3, 0.2, 11.4),
  ('banan', 93, 1.1, 0.3, 20.2),
  ('cytryna', 39, 1.1, 0.3, 6.5),
  ('sok z cytryny', 30, 0.4, 0.2, 6.6),
  ('olej rzepakowy', 900, 0, 100, 0),
  ('oliwa z oliwek', 900, 0, 100, 0),
  ('majonez', 681, 1, 75, 0.6),
  ('orzechy włoskie', 689, 15.2, 65.2, 7),
  ('cukier', 400, 0, 0, 100),
  ('cukier puder', 400, 0, 0, 100),
  ('miód', 330, 0.3, 0, 82.2),
  ('sos sojowy', 56, 8.1, 0.6, 4.1),
  ('woda', 0, 0, 0, 0),
  ('sól', 0, 0, 0, 0),
  ('pieprz czarny mielony', 277, 10.4, 3.3, 38.7),
  ('papryka słodka mielona', 319, 14.1, 12.9, 19.1),
  ('cynamon', 243, 4, 1.2, 27.5),
  ('oregano suszone', 265, 9, 4.3, 26.4),
  ('bazylia suszona', 245, 23, 4.1, 10.1)
on conflict ((lower(name))) do update
  set kcal_per_100g = excluded.kcal_per_100g,
      protein_per_100g = excluded.protein_per_100g,
      fat_per_100g = excluded.fat_per_100g,
      carbs_per_100g = excluded.carbs_per_100g
  where public.ingredients.kcal_per_100g is null;

-- 2. Ingredient-specific conversions (piece = typical edible weight; ml = density; spoons and cups = weighed).
insert into public.unit_conversions (ingredient_id, unit, grams_per_unit)
select i.id, c.unit::public.measure_unit, c.grams_per_unit
from (values
  ('jajko', 'piece', 50),
  ('mleko 2%', 'ml', 1.03),
  ('mleko 3,2%', 'ml', 1.03),
  ('śmietana 12%', 'ml', 1.01),
  ('śmietana 18%', 'ml', 1.01),
  ('śmietanka 30%', 'ml', 1),
  ('jogurt naturalny', 'ml', 1.03),
  ('mozzarella', 'piece', 125),
  ('parmezan', 'tbsp', 5),
  ('masło', 'piece', 200),
  ('masło', 'tbsp', 14),
  ('masło', 'tsp', 5),
  ('mąka pszenna', 'tbsp', 10),
  ('mąka pszenna', 'tsp', 3),
  ('mąka pszenna', 'cup', 140),
  ('ryż biały', 'cup', 200),
  ('kasza gryczana', 'cup', 180),
  ('kasza jaglana', 'cup', 200),
  ('płatki owsiane', 'tbsp', 8),
  ('płatki owsiane', 'cup', 90),
  ('bułka tarta', 'tbsp', 10),
  ('cebula', 'piece', 100),
  ('czosnek', 'piece', 5),
  ('marchew', 'piece', 70),
  ('ziemniak', 'piece', 150),
  ('pomidor', 'piece', 130),
  ('papryka czerwona', 'piece', 150),
  ('cukinia', 'piece', 250),
  ('awokado', 'piece', 140),
  ('passata pomidorowa', 'ml', 1.04),
  ('koncentrat pomidorowy', 'tbsp', 16),
  ('bulion warzywny', 'ml', 1),
  ('jabłko', 'piece', 170),
  ('banan', 'piece', 120),
  ('cytryna', 'piece', 100),
  ('sok z cytryny', 'ml', 1.03),
  ('olej rzepakowy', 'ml', 0.92),
  ('olej rzepakowy', 'tbsp', 14),
  ('olej rzepakowy', 'tsp', 4.5),
  ('oliwa z oliwek', 'ml', 0.92),
  ('oliwa z oliwek', 'tbsp', 14),
  ('oliwa z oliwek', 'tsp', 4.5),
  ('cukier', 'tbsp', 12),
  ('cukier', 'tsp', 4),
  ('cukier', 'cup', 220),
  ('cukier puder', 'tbsp', 8),
  ('cukier puder', 'tsp', 3),
  ('cukier puder', 'cup', 150),
  ('miód', 'ml', 1.42),
  ('miód', 'tbsp', 21),
  ('miód', 'tsp', 7),
  ('sos sojowy', 'ml', 1.17),
  ('woda', 'ml', 1),
  ('sól', 'tbsp', 18),
  ('sól', 'tsp', 6),
  ('pieprz czarny mielony', 'tsp', 2),
  ('papryka słodka mielona', 'tsp', 2.5),
  ('cynamon', 'tsp', 2.5),
  ('oregano suszone', 'tbsp', 3),
  ('oregano suszone', 'tsp', 1),
  ('bazylia suszona', 'tbsp', 3),
  ('bazylia suszona', 'tsp', 1)
) as c (ingredient_name, unit, grams_per_unit)
join public.ingredients i on lower(i.name) = lower(c.ingredient_name)
on conflict on constraint unit_conversions_ingredient_unit_key do nothing;

-- 3. Names members already saved without values take the values and conversions of the catalog entry they mean.
--    Only rows that exist and still have no values are touched; elsewhere this is a no-op.
with alias (name, catalog_name) as (values
  ('mleko', 'mleko 2%'),
  ('mąka', 'mąka pszenna'),
  ('jajka', 'jajko'),
  ('pomidory z puszki (passata lub krojone)', 'pomidory krojone z puszki')
)
update public.ingredients target
set kcal_per_100g = source.kcal_per_100g,
    protein_per_100g = source.protein_per_100g,
    fat_per_100g = source.fat_per_100g,
    carbs_per_100g = source.carbs_per_100g
from alias
join public.ingredients source on lower(source.name) = lower(alias.catalog_name)
where lower(target.name) = lower(alias.name)
  and target.kcal_per_100g is null;

with alias (name, catalog_name) as (values
  ('mleko', 'mleko 2%'),
  ('mąka', 'mąka pszenna'),
  ('jajka', 'jajko'),
  ('pomidory z puszki (passata lub krojone)', 'pomidory krojone z puszki')
)
insert into public.unit_conversions (ingredient_id, unit, grams_per_unit)
select target.id, conversion.unit, conversion.grams_per_unit
from alias
join public.ingredients target on lower(target.name) = lower(alias.name)
join public.ingredients source on lower(source.name) = lower(alias.catalog_name)
join public.unit_conversions conversion on conversion.ingredient_id = source.id
on conflict on constraint unit_conversions_ingredient_unit_key do nothing;
