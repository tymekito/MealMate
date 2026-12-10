-- Local development / CI seed for the ingredient catalog.
-- SAMPLE DATA ONLY: nutrition values (per 100 g) and conversions are approximate and exist
-- solely for local verification. This file is applied by `supabase db reset` and is NOT
-- applied to production by `supabase db push`.
--
-- The production catalog comes from migration 20261210170000_ingredient_catalog_data.sql, which runs
-- before this file and already holds most of these names. The seed overrides those rows, values and
-- own conversions alike, so tests keep computing against the numbers in src/test/fixtures/seed-catalog.ts.
--
-- Deliberate gaps, so missing-data paths can be exercised on real rows:
--   - "mleko 2%" has no own conversions (falls back to generic ml/cup),
--   - "awokado" has nutrition but no "piece" conversion,
--   - "przyprawa domowa" has no nutrition values at all.

insert into public.ingredients (name, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g) values
  ('jajko', 143, 12.6, 9.9, 0.7),
  ('mąka pszenna', 364, 10.3, 1.0, 76.3),
  ('mleko 2%', 50, 3.3, 2.0, 4.8),
  ('olej rzepakowy', 884, 0, 100, 0),
  ('cukier', 400, 0, 0, 100),
  ('awokado', 160, 2.0, 14.7, 8.5),
  ('przyprawa domowa', null, null, null, null)
on conflict ((lower(name))) do update
  set kcal_per_100g = excluded.kcal_per_100g,
      protein_per_100g = excluded.protein_per_100g,
      fat_per_100g = excluded.fat_per_100g,
      carbs_per_100g = excluded.carbs_per_100g;

-- Drop the catalog's own conversions of the seed ingredients, so only the ones below (and the gaps above) remain.
delete from public.unit_conversions
where ingredient_id in (
  select id from public.ingredients
  where lower(name) in ('jajko', 'mąka pszenna', 'mleko 2%', 'olej rzepakowy', 'cukier', 'awokado', 'przyprawa domowa')
);

insert into public.unit_conversions (ingredient_id, unit, grams_per_unit)
select i.id, c.unit::public.measure_unit, c.grams_per_unit
from (values
  ('jajko', 'piece', 60),
  ('mąka pszenna', 'tbsp', 10),
  ('olej rzepakowy', 'tbsp', 14),
  ('olej rzepakowy', 'ml', 0.92),
  ('cukier', 'tsp', 4)
) as c (ingredient_name, unit, grams_per_unit)
join public.ingredients i on lower(i.name) = lower(c.ingredient_name);
