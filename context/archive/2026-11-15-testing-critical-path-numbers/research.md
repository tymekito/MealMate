---
date: 2026-11-15T19:44:46+01:00
researcher: Claude (Opus 5.5) via /10x-research
git_commit: 99a6b31e948aa96177cd2f33ad18b82bb724543b
branch: main
repository: MealMate
topic: "Test rollout Phase 1 — critical-path numbers: shopping list totals (risk #1) and recipe macros with incompleteness signal (risk #2)"
tags: [research, testing, shopping-list, nutrition, unit-conversion, supabase, vitest, integration]
status: complete
last_updated: 2026-11-15
last_updated_by: Claude (Opus 5.5) via /10x-research
---

# Research: Test rollout Phase 1 — critical-path numbers

**Date**: 2026-11-15T19:44:46+01:00
**Researcher**: Claude (Opus 5.5) via /10x-research
**Git Commit**: 99a6b31 (HEAD moved from 928f01b during research; the two new commits only archive `assistant-openrouter-gateway` context files)
**Branch**: main
**Repository**: MealMate

## Research Question

Ground §2 risks #1 and #2 of `context/foundation/test-plan.md` in the current code so `/10x-plan` can design Phase 1 tests (unit + integration on local Supabase) with a PRD-based oracle:

- **#1** — for a known multi-day plan every ingredient appears exactly once with its total in grams; a missing conversion or a deleted recipe is a visible gap, not a silently vanished item.
- **#2** — a recipe with an ingredient lacking nutrition data or a unit conversion is marked "incomplete" and names the ingredient; a complete recipe matches a hand calculation.

Plus: what infrastructure exists (or is missing) for the project's first DB-backed integration tests.

## Summary

1. **Shopping list = TS aggregation + SQL snapshot.** On the inspected path `POST /api/shopping-list` → `createShoppingList`, plan entries are loaded with one PostgREST join, aggregated by the pure `buildShoppingList` (merge key = `ingredientId` only), and persisted verbatim through RPC `replace_shopping_list`, which does no math ([shopping-list-repository.ts:55-88](src/lib/services/shopping-list-repository.ts#L55-L88), [shopping-list.ts:70-120](src/lib/services/shopping-list.ts#L70-L120), [20261115140000_shopping_list.sql:116-146](supabase/migrations/20261115140000_shopping_list.sql#L116-L146)). The saved list is a snapshot; later plan/recipe edits do not change it.
2. **Gaps are designed and persisted.** A deleted recipe yields `recipe: null` (FK `on delete set null` + BEFORE DELETE trigger copying the name), which `buildShoppingList` turns into a `{date, name}` gap persisted in `shopping_lists.gaps` and shown in the "Lista niepełna" banner. A missing conversion keeps the amount with `grams: null` in the same row and shows a "brak przelicznika" badge.
3. **Pieces + grams of one ingredient = ONE row with two `amounts`** (e.g. "2 szt. + 50 g · ok. 170 g"). This is a recorded design decision (S-04), not a duplicate. **Name variants ("jajko" vs "jajka") are different ids → two rows**; this is an accepted v1 compromise (S-02), so it breaches the PRD guardrail "nic nie jest zdublowane" by decision.
4. **Macros are computed on every read, never stored.** `save_recipe` only writes lines; `getRecipe`/`listRecipes` build the catalog and call pure `summarizeRecipe` → `computeNutrition` ([recipes-repository.ts:100,143](src/lib/services/recipes-repository.ts#L100), [nutrition.ts:9-37](src/lib/services/nutrition.ts#L9-L37)). `computeNutrition` skips a failing line, records it in `missing[]` with one reason, and sets `complete = missing.length === 0`. The recipe detail page lists "Niepełne — nie policzono: <name> — <reason>"; list, add-meal, plan-meal and dashboard screens show only a "niepełne dane" badge.
5. **Existing unit tests already use hand-computed literals** for both pure cores (`shopping-list.test.ts`, `nutrition.test.ts`, `recipes.test.ts`). Their fixtures mirror the seed approximately (e.g. egg fat 9.5 in nutrition fixtures vs 9.9 in seed). **No test touches the DB**: the repository wiring, RPCs, trigger, jsonb round-trip and snapshot behaviour were verified by hand only (archive S-02/S-03/S-04).
6. **Integration infra is absent, and two blockers exist:** (a) `vitest.config.ts` includes `src/**/*.test.ts`, so any `*.integration.test.ts` would run in the CI `ci` job, which has no Supabase; (b) no CI job runs Vitest with Supabase up. Repositories accept an injected `SupabaseClient<Database>` and do not import `astro:*`, so a plain supabase-js client signed in as a test user works.

## Detailed Findings

### A. Shopping list path (risk #1)

**Flow** (inspected path only):
- `POST /api/shopping-list` validates `dates` with `shoppingInputSchema` (dedupe, sort, 1–14 dates) ([shopping-list.ts:212-219](src/lib/services/shopping-list.ts#L212-L219)) and calls `createShoppingList` ([api/shopping-list/index.ts:27-63](src/pages/api/shopping-list/index.ts#L27-L63)).
- `createShoppingList` ([shopping-list-repository.ts:55-88](src/lib/services/shopping-list-repository.ts#L55-L88)):
  1. `loadPlanEntries(supabase, dates)` — one join `meal_plan_entries → recipes → recipe_ingredients`; `recipe` is `null` when the join returns none; `name = recipe.name ?? recipe_name ?? ""` ([meal-plan-repository.ts:37-77](src/lib/services/meal-plan-repository.ts#L37-L77), name at :65, null mapping at :66-68).
  2. No entries → throws `NoPlannedMealsError` (:60-62) → API redirects with `?error=no_meals`.
  3. `loadIngredientCatalog` → `buildCatalog` ([ingredient-catalog.ts:31-90](src/lib/services/ingredient-catalog.ts#L31-L90)).
  4. Pure `buildShoppingList(dates, entries, catalog)` → RPC `replace_shopping_list` (:70-83). Amounts are persisted as `{unit, quantity, grams, reason}` (:76-81).
- RPC deletes the previous list and inserts list + items in array order; one list per user via `unique (user_id)` ([shopping_list.sql:19,133-146](supabase/migrations/20261115140000_shopping_list.sql#L133-L146)).
- `getCurrentShoppingList` only reads stored rows and zod-parses the jsonb (`storedAmountsSchema` / `storedGapsSchema`, [shopping-list.ts:224-236](src/lib/services/shopping-list.ts#L224-L236); [repository.ts:91-124](src/lib/services/shopping-list-repository.ts#L91-L124)).
- View: `formatShoppingItem` runs per row on every read; `missingCount = rows.filter(row => row.hasGap).length` is computed inline in [ShoppingListView.astro:26-27](src/components/shopping/ShoppingListView.astro#L26-L27), so it is not an exported pure function.

**Aggregation rules** ([shopping-list.ts:70-120](src/lib/services/shopping-list.ts#L70-L120), verified):
- Scale per line: `factor = entry.servings / entry.recipe.servings` (:79), then `normalizeUnit` (kg→g ×1000, l→ml ×1000, :46-54), then summed into `sums[ingredientId][unit]` (:80-88).
- Merge key is `line.ingredientId`; names are never compared. Case/whitespace variants collapse to one id earlier, at recipe save (`unique lower(name)` index, [ingredient_catalog.sql:22](supabase/migrations/20261111120000_ingredient_catalog.sql#L22); case-insensitive reuse in `save_recipe`, [recipe_library.sql:269-278](supabase/migrations/20261115120000_recipe_library.sql#L269-L278)). Any other variant is a separate id → separate row.
- Per ingredient, one `toGrams` call per unit sum in the fixed order piece, cup, tbsp, tsp, ml, g (:25-32, :95-106). A failure keeps `{grams: null, reason}`.
- Unknown id → `ingredientId: null`, name "Nieznany składnik" (:107-111). Two different unknown ids → two identically named rows.
- Sorting: `localeCompare(name, "pl")`, then id (:115-117). `dates` deduped + sorted (:119).
- No rounding before persistence: raw float sums go into jsonb. Display only: `formatQuantity` ≤2 decimals with a decimal comma and "< 0,01" (:122-138); weight `Math.round` (:194).

**`toGrams` resolution order** ([unit-conversion.ts:18-51](src/lib/services/unit-conversion.ts#L18-L51)): invalid quantity → unknown ingredient → `g`/`kg` mass → ingredient-specific factor → generic factor (never for `piece`, :45) → `missing_conversion`. Generic factors ml=1, tbsp=15, tsp=5, cup=250 come from the migration ([ingredient_catalog.sql:37-42](supabase/migrations/20261111120000_ingredient_catalog.sql#L37-L42)), not the seed.

**Gap surfacing** (verified):
- Row badge "brak przelicznika" whenever `item.hasGap` ([ShoppingItemRow.tsx:52-56](src/components/shopping/ShoppingItemRow.tsx#L52-L56)); `hasGap = any amount with grams === null` ([shopping-list.ts:186-201](src/lib/services/shopping-list.ts#L186-L201)).
- Banner "Lista niepełna" lists each gap as "<name> (<date>) — przepis usunięty, składniki nieznane" and "N pozycji bez przelicznika" ([ShoppingGapsBanner.astro:20-35](src/components/shopping/ShoppingGapsBanner.astro#L20-L35)).
- `weight` (`ok. N g` + "… bez przelicznika") is `null` when all amounts are already in `g`, or when nothing converted (:190-193). So an item whose only amount is unconvertible shows no grams at all, only the badge.
- **Label inaccuracy (verified):** an `unknown_ingredient` amount also sets `hasGap`, so it is labelled "brak przelicznika" and counted in "bez przelicznika". `gapReasonLabel` (which maps `unknown_ingredient` → "nieznany składnik", :270-279) is referenced only in `shopping-list.test.ts:9,395-399`, not in any view. Reachability is low (see below).
- Gaps are not deduplicated: two deleted meals with the same name on the same day → two entries.

**Deleted recipe (DB side):** `meal_plan_entries.recipe_id … on delete set null` ([meal_plan.sql:15](supabase/migrations/20261115130000_meal_plan.sql#L15)); `SECURITY DEFINER` BEFORE DELETE trigger `remember_deleted_recipe_name()` copies the name (:67-90); check `recipe_id or recipe_name` present (:22). Code side: `buildShoppingList` pushes `{date, name}` and skips the entry ([shopping-list.ts:75-78](src/lib/services/shopping-list.ts#L75-L78)). Only meals from deleted recipes → list saved with 0 items + gaps ("Brak składników do kupienia" + banner, [ShoppingListView.astro:78-85](src/components/shopping/ShoppingListView.astro#L78-L85)). Deleting a recipe *after* list creation does not change the existing list (snapshot).

**Practically unreachable states:** `unknown_ingredient` needs a line pointing at a missing catalog id, but `recipe_ingredients.ingredient_id` is `on delete restrict` ([recipe_library.sql:32](supabase/migrations/20261115120000_recipe_library.sql#L32)), members have no update/delete policy on `ingredients`, and catalog SELECT is open to `authenticated` ([ingredient_catalog.sql:48-52](supabase/migrations/20261111120000_ingredient_catalog.sql#L48-L52)). `invalid_quantity` needs `quantity <= 0`, blocked by `quantity > 0` (recipe_library.sql:33). Both are reachable in pure unit tests only.

### B. Recipe macros path (risk #2)

**When computed:** never stored. `recipes` and `recipe_ingredients` have no macro columns ([recipe_library.sql:13-38](supabase/migrations/20261115120000_recipe_library.sql#L13-L38)). `save_recipe` ([:206-293](supabase/migrations/20261115120000_recipe_library.sql#L206-L293), `SECURITY INVOKER`) writes the recipe and lines and inserts name-only ingredients for `new_name` lines (:272-278). Read paths call `summarizeRecipe` per recipe in `listRecipes` ([recipes-repository.ts:54-101](src/lib/services/recipes-repository.ts#L54-L101)) and `getRecipe` (:105-146). The plan uses `summarizePlanMeal` ([meal-plan.ts:110-122](src/lib/services/meal-plan.ts#L110-L122)). Values cannot go stale. RecipeForm has no live macro preview; after save it redirects to `/recipes/:id` ([recipe-form.ts:218-221](src/lib/services/recipe-form.ts#L218-L221)).

**Computation** ([nutrition.ts:9-37](src/lib/services/nutrition.ts#L9-L37), verified): per line `toGrams`. On failure → `missing.push({line, ingredientName, reason})` and skip. Then `nutritionPer100g === null` → `missing_nutrition` and skip. Else add `grams/100 × per100g` for kcal, protein, fat and carbs. `complete = missing.length === 0`. Conversion is checked before nutrition, so a no-nutrition ingredient entered in an unconvertible unit reports only `missing_conversion`. `summarizeRecipe` divides totals by `servings` ([recipes.ts:126-139](src/lib/services/recipes.ts#L126-L139)). There is no computational rounding; `formatMacros` rounds for display only (kcal 0 decimals, B/T/W 1 decimal, decimal comma, [recipes.ts:176-191](src/lib/services/recipes.ts#L176-L191)). Plan kcal uses `Math.round` (meal-plan.ts:126, :234). Plan meal nutrition = per serving × meal servings (meal-plan.ts:118).

**Incompleteness representation:** `MissingLine { line, ingredientName: string|null, reason: invalid_quantity|unknown_ingredient|missing_conversion|missing_nutrition }`, `RecipeNutritionSummary { totals, perServing, complete, missing }` ([types.ts:36-44,64-69](src/types.ts#L36-L69)). The DB requires all four nutrition values or none (ingredient_catalog.sql:17-19); `toNutrition` maps any null to `nutritionPer100g: null` ([ingredient-catalog.ts:17-24](src/lib/services/ingredient-catalog.ts#L17-L24)).

**New-ingredient path:** the insert policy `ingredients_insert_authenticated` forces null nutrition for member-created ingredients ([recipe_library.sql:134-144](supabase/migrations/20261115120000_recipe_library.sql#L134-L144)). The form matcher compares trimmed, case-insensitive names only ([recipe-form.ts:60-73](src/lib/services/recipe-form.ts#L60-L73)). So any unrecognised name (including a typo) → name-only ingredient → `missing_nutrition` on every read until the catalog is filled in Studio. This is the most frequent real-world incompleteness source; the archive notes the production catalog starts empty.

**Where incompleteness reaches the UI:**

| Screen | Partial totals shown | Signal | Names missing ingredient? |
|---|---|---|---|
| Recipe detail — [RecipeMacros.astro:16-75](src/components/recipes/RecipeMacros.astro#L16-L75) | yes (totals + per serving) | "Niepełne — nie policzono:" list | yes, `ingredientName ?? "nieznany składnik"` — `missingReasonLabel(reason)` |
| Recipe list — RecipeListItem.astro:16,36-37 | per-serving kcal | "niepełne dane" badge | no |
| Add-meal list — AddMealView.astro:116-118 | per-serving kcal | badge | no |
| Plan meal — PlanMealItem.astro:19,36-38 | kcal | badge | no |
| Day totals — [DayTotals.astro:25-90](src/components/plan/DayTotals.astro#L25-L90) | yes | "niepełne" badge + per-meal "meal — ingredient: reason" list | yes |
| Dashboard "Dziś" — meal-plan.ts:231-239, DashboardView.astro:36 | rounded partial kcal | badge | no |

Within the inspected screens, no screen presents a `complete=false` sum without some signal. Weak spot (verified): DayTotals renders "Zostało {remainingKcal} kcal" and the progress bar from the partial total even when the day is incomplete ([DayTotals.astro:43-57](src/components/plan/DayTotals.astro#L43-L57)), so remaining kcal is overstated, though a "niepełne" badge sits in the header (:40).

### C. Pure vs DB-bound surface

**Pure (unit-testable, no DB):** `toGrams`, `computeNutrition`, `buildCatalog(ingredientRows, conversionRows)` (snake_case DB rows → catalog; use it to build seed-like fixtures), `summarizeRecipe(lines, servings, catalog)`, `formatMacros`, `missingReasonLabel`, `toRpcLines`, `recipeInputSchema`, `summarizePlanMeal`, `summarizeDay`, `kcalProgress`, `toDashboardToday`, `createIngredientMatcher`, `buildShoppingList(dates, entries: PlanEntry[], catalog)`, `formatShoppingItem`, `formatQuantity`, `unitAmountLabel`, `storedAmountsSchema`, `storedGapsSchema`, `shoppingInputSchema`, `gapReasonLabel`. Types: `PlanEntry = {id, date, servings, recipeId, name, recipe: {servings, lines: QuantityLine[]} | null}`, `QuantityLine = {ingredientId, quantity, unit}`, `IngredientCatalog = {ingredients: Map<id, {id, name, nutritionPer100g|null, conversions}>, genericConversions}` ([types.ts:14-26,148-155,205-266](src/types.ts#L14-L26)).

**DB-bound:** `loadIngredientCatalog`, `loadPlanEntries`, `createShoppingList` (RPC payload mapping), `getCurrentShoppingList` (jsonb round-trip + zod), `setShoppingItemChecked`, `saveRecipe` (RPC `save_recipe`), `getRecipe`, `listRecipes`, `deleteRecipe`, `addMealToPlan`, `removeMealFromPlan`, the delete trigger, RLS and the `checked`-only column grant ([shopping_list.sql:104-105](supabase/migrations/20261115140000_shopping_list.sql#L104-L105)). Repository signatures take `supabase: SupabaseClient<Database>` as the first argument; none import `astro:*` (only [src/lib/supabase.ts:3](src/lib/supabase.ts#L3) does).

### D. Existing test coverage (unit only)

- **shopping-list.test.ts:** in-test fixture catalog mirroring the seed (:18-31); expected values are hand-computed literals (300, 180, 1300, "ok. 170 g"), except the scaling test, which uses `toBeCloseTo(1.25)` / `toBeCloseTo(75)` (:73-83). It covers:
  - same ingredient across meals and days
  - duplicate lines in one recipe
  - servings scaling
  - piece + g as two amounts of one item
  - kg/l normalisation
  - missing_conversion next to a converted unit
  - unknown ingredient
  - deleted recipe → gap with no items
  - sort and unit order
  - empty input
  - `formatShoppingItem` cases (:235-294)
  - `gapReasonLabel` (:395-399)
- **nutrition.test.ts / recipes.test.ts:** hand-computed literals with the arithmetic in comments (e.g. nutrition.test.ts:39, recipes.test.ts:179,215). They cover:
  - a complete sum
  - `missing_nutrition`, `missing_conversion`, `unknown_ingredient` and `invalid_quantity`
  - the empty list
  - 1 vs 4 servings
  - partial sums at 2 servings
  - the same ingredient on two lines
  - `missingReasonLabel`
  - `formatMacros` rounding
- **unit-conversion.test.ts:** every `toGrams` branch, including the ingredient ml factor 0.92 for litres and "no generic piece".
- **meal-plan.test.ts:** incomplete meal and incomplete days (:229-237, :312-334); nothing on `loadPlanEntries` or the shopping list.

**Not covered:**
- **Pure layer, shopping list:**
  - the archive's three-day scenario as one assertion
  - a gap and items in the same draft
  - duplicate gaps
  - an empty day among non-empty days
  - two unknown ids → two "Nieznany składnik" rows
  - name variants as two rows
  - generic tbsp/tsp/cup grams inside `buildShoppingList`
  - float accumulation across fractional servings
  - a missing conversion summed across days with different factors
  - `unknown_ingredient` display labelling
- **Pure layer, nutrition:**
  - kg, l and cup amounts
  - generic tbsp/tsp with real nutrition
  - the ingredient ml factor
  - reason precedence (`missing_conversion` before `missing_nutrition`)
  - several missing lines for one ingredient
  - hand-computed values against actual seed numbers
- **DB layer — everything:**
  - `NoPlannedMealsError`
  - the RPC payload + jsonb round-trip
  - list replacement
  - snapshot stability after recipe edit/delete
  - the trigger copying `recipe_name`
  - PostgREST returning `recipe: null` for a set-null FK
  - numeric → JSON number
  - the new-ingredient path end to end
  - `getRecipe().summary` from real lines and catalog
- **Rendering:** no harness. Vitest is node-only with `include: ["src/**/*.test.ts"]`; `.astro` output has kitchen-sink fixtures only.

### E. Integration-test infrastructure

- **Vitest config** ([vitest.config.ts:5-14](vitest.config.ts#L5-L14), verified): standalone (not built on astro config), `@` alias absolute, `include: ["src/**/*.test.ts"]`, `environment: "node"`. It has no setupFiles, globalSetup, projects or exclude. **Blocker:** a `*.integration.test.ts` file matches the include and would run in `npm test`.
- **Versions** (package.json): vitest 5.1.0, @supabase/supabase-js 2.118.0, @supabase/ssr 0.12.7, supabase CLI 2.122.0 (CI pins the same). Scripts: `test: vitest run` (:30); no integration script.
- **Local Supabase** (`supabase/config.toml`): API 54321, DB 54322, Studio 54323; `enable_confirmations = false` (:209), so `signUp` returns a session; signup enabled; `minimum_password_length = 6`; rate limit `sign_in_sign_ups = 30` per 5 min per IP (near :190). Admin `createUser` with the service-role key avoids that limit for many users. The seed is enabled (`./seed.sql`).
- **Seed** ([supabase/seed.sql](supabase/seed.sql), verified, 29 lines): 7 ingredients, no users.
  - Nutrition per 100 g:
    - jajko 143/12.6/9.9/0.7
    - mąka pszenna 364/10.3/1.0/76.3
    - mleko 2% 50/3.3/2.0/4.8
    - olej rzepakowy 884/0/100/0
    - cukier 400/0/0/100
    - awokado 160/2.0/14.7/8.5
    - przyprawa domowa all null
  - Own conversions: jajko piece 60, mąka tbsp 10, olej tbsp 14 / ml 0.92, cukier tsp 4.
  - Deliberate gaps documented at :6-9:
    - mleko 2% has no own conversions, so ml and cup use the generic factors
    - awokado has no `piece` conversion
    - przyprawa domowa has no nutrition values
- **Fixture constraints from RLS:**
  - Members can insert only name-only ingredients, so catalog rows with nutrition must come from the seed or the service role.
  - Ingredient names are globally unique (`lower(name)`), so test-created ingredients need unique names per run.
  - Ingredients survive user deletion (`created_by` set null), and `on delete restrict` blocks deleting them while a recipe line references them.
  - `shopping_lists unique(user_id)`: tests that create lists must not share a user across parallel files. Vitest runs files in parallel by default.
  - Deleting the auth user cascades to recipes, lines, plan entries, lists, items and daily targets.
  - `meal_plan_entries` insert policy requires one's own recipe and `recipe_name IS NULL`; there is no update policy.
- **Client:** `createClient<Database>(API_URL, ANON_KEY)` + `signInWithPassword` gives an RLS-scoped client that can be passed straight to the repositories. Keys come from `supabase status -o env` (`API_URL`, `ANON_KEY`; the exact service-role variable name in CLI 2.122.0 — `SERVICE_ROLE_KEY` vs `SECRET_KEY` — was not confirmed). No `service_role` usage exists in `src/` or `scripts/`.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml), verified):
  - Job `ci` runs `npm test` without Supabase (:22).
  - Job `smoke` runs `supabase start -x …storage-api…` and writes only `API_URL`/`ANON_KEY` to `supabase.env` (:42-44), then builds, previews and runs smoke.
  - No job runs Vitest against Supabase. Storage is excluded, so photo paths cannot be tested there.
  - test-plan §5 marks integration "required after §3 Phase 4 (lokalnie od Phase 1)", so CI wiring is not required in Phase 1.
- **Helpers:** there are none for the DB (no factories, test users, setup files or Supabase mocks). Unit tests use small local builders (`shopping-list.test.ts:36,42`, `meal-plan.test.ts:178,190`).

### F. Hand-computed oracles (from PRD rules + seed values, not from the implementation)

**Three-day shopping scenario** (archive S-04 manual check 3.9, [shopping-list-from-plan/plan.md:360](context/archive/2026-11-15-shopping-list-from-plan/plan.md), ticked `[x]` at :567 with commit f9a9a8d):
- Recipes:
  - Recipe A = 2 szt. jajko + 100 g mąka pszenna, 2 servings.
  - Recipe B = 1 szt. awokado + 200 ml mleko 2%, 1 serving.
- Plan:
  - Mon: A × 1 → factor 0.5 → jajko 1 szt., mąka 50 g.
  - Tue: A × 1.5 → factor 0.75 → jajko 1.5 szt., mąka 75 g; B × 1 → factor 1 → awokado 1 szt., mleko 200 ml.
  - Wed: a meal whose recipe was deleted after it was planned.
- Expected list, 4 rows in Polish alphabetical order:
  - awokado 1 szt., grams null, missing_conversion
  - jajko 2.5 szt. → 150 g
  - mąka pszenna 125 g
  - mleko 2% 200 ml → 200 g (generic ml = 1)
- Expected gaps: 1 (the Wednesday meal by name).

**Recipe A macros from seed values:**
- jajko: 120 g → kcal 171.6, protein 15.12, fat 11.88, carbs 0.84.
- mąka: 100 g → kcal 364, protein 10.3, fat 1.0, carbs 76.3.
- Total: kcal 535.6, protein 25.42, fat 12.88, carbs 77.14.
- Per serving (÷2): kcal 267.8, protein 12.71, fat 6.44, carbs 38.57; `complete = true`.

**Incomplete-recipe fixtures from seed:**
- "przyprawa domowa" in any convertible unit → `missing_nutrition`.
- "awokado" in `piece` → `missing_conversion`.
- A new name typed in the form → name-only ingredient → `missing_nutrition` with the typed name.

## Code References

- [src/lib/services/shopping-list.ts:70-120](src/lib/services/shopping-list.ts#L70-L120) — `buildShoppingList` aggregation, gaps, sort
- [src/lib/services/shopping-list.ts:183-201](src/lib/services/shopping-list.ts#L183-L201) — `formatShoppingItem`, `hasGap`, weight
- [src/lib/services/shopping-list.ts:268-279](src/lib/services/shopping-list.ts#L268-L279) — `gapReasonLabel` (used only in tests)
- [src/lib/services/shopping-list-repository.ts:55-124](src/lib/services/shopping-list-repository.ts#L55-L124) — create/read list, RPC mapping
- [src/lib/services/meal-plan-repository.ts:37-77](src/lib/services/meal-plan-repository.ts#L37-L77) — `loadPlanEntries`, deleted recipe → `recipe: null`
- [src/lib/services/unit-conversion.ts:18-51](src/lib/services/unit-conversion.ts#L18-L51) — `toGrams` resolution order
- [src/lib/services/nutrition.ts:9-37](src/lib/services/nutrition.ts#L9-L37) — `computeNutrition`, `missing[]`, `complete`
- [src/lib/services/recipes.ts:126-191](src/lib/services/recipes.ts#L126-L191) — `summarizeRecipe`, labels, `formatMacros`
- [src/lib/services/recipes-repository.ts:54-194](src/lib/services/recipes-repository.ts#L54-L194) — list/get (compute on read), `saveRecipe`
- [src/components/recipes/RecipeMacros.astro:61-75](src/components/recipes/RecipeMacros.astro#L61-L75) — incomplete box naming ingredients
- [src/components/shopping/ShoppingGapsBanner.astro:20-35](src/components/shopping/ShoppingGapsBanner.astro#L20-L35), [ShoppingItemRow.tsx:52-56](src/components/shopping/ShoppingItemRow.tsx#L52-L56) — gap banner and badge
- [src/components/plan/DayTotals.astro:43-57](src/components/plan/DayTotals.astro#L43-L57) — remaining kcal from partial total
- [supabase/migrations/20261115140000_shopping_list.sql](supabase/migrations/20261115140000_shopping_list.sql) — snapshot tables, `replace_shopping_list`, column grant
- [supabase/migrations/20261115130000_meal_plan.sql:15,22,67-90](supabase/migrations/20261115130000_meal_plan.sql) — set-null FK, trigger
- [supabase/migrations/20261115120000_recipe_library.sql:32,134-144,206-296](supabase/migrations/20261115120000_recipe_library.sql) — restrict FK, name-only insert policy, `save_recipe`
- [supabase/seed.sql](supabase/seed.sql) — catalog fixtures with deliberate gaps
- [vitest.config.ts:11](vitest.config.ts#L11), [.github/workflows/ci.yml:22,42-44](.github/workflows/ci.yml) — include glob and CI jobs

## Architecture Insights

- **Functional core, imperative shell.** All number logic (conversion, aggregation, nutrition, formatting) is pure TS in `src/lib/services/*.ts`; repositories take an injected client; SQL functions only persist. This makes the classic split cheap:
  - unit tests with hand-computed oracles for the numbers;
  - a thin integration layer for the wiring the unit layer cannot see: the join shape, the deleted-recipe trigger, the jsonb round-trip, RLS-forced name-only ingredients, and the snapshot.
- **Two different "incomplete" models.** Recipes and plans recompute on read, so they always reflect the current catalog. The shopping list is frozen at creation, gaps included. Tests for the list must assert on the persisted snapshot, not on a recomputation.
- **Fixture source of truth = seed.sql + migration generic factors.** Existing unit fixtures diverge slightly from the seed in nutrition values, which is harmless for unit tests. Integration oracles must use seed numbers.

## Historical Context (from prior changes)

- `context/archive/2026-11-15-shopping-list-from-plan/plan-brief.md:35-41,77-78`, `plan.md:41,46-48,55-57,193-209` — **supported**:
  - one row per ingredient with per-unit sums plus a grams total
  - fixed unit order
  - snapshot list replaced on recreate (ticks reset)
  - unconvertible amounts kept in the row with a badge, giving partial grams
  - deleted-recipe meals become persisted gaps
  - Code matches all of these (§A).
- `context/archive/2026-11-15-shopping-list-from-plan/plan.md:239-241,488` — DB paths (RPC, RLS, column grant, the full `createShoppingList` chain) were verified by hand only. **Supported**: no integration tests exist.
- `context/archive/2026-11-15-recipe-library-with-macros/plan.md:63`, `plan-brief.md:89` — name-variant detection ("jajko"/"jajka") is out of scope and accepted for v1. **Supported**: the code merges by id only.
- `context/archive/2026-11-15-day-meal-plan-with-targets/plan-brief.md:33-35,75` — set-null + name trigger for deleted recipes, macros computed on read, and per-meal servings 0.5–20 are a conscious deviation from the PRD FR-012 note "brak wyboru liczby porcji". **Supported**: meal_plan.sql:15,19-20,67-90.
- `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan.md:53,56,82-83,227` — partial result + explicit list of missing lines with a reason; `piece` never uses a generic factor; all-or-none nutrition. **Supported**: nutrition.ts, unit-conversion.ts:45, ingredient_catalog.sql:17-19.
- **PRD vs decisions:**
  - FR-015 / business logic (prd.md:122,147-149) promises a total in grams per ingredient. Open Question 8 (prd.md:187) leaves unconvertible ingredients undecided, and the roadmap F-01 risk (roadmap.md:91) requires them to be "widoczny, nie cicho pomijany".
  - The PRD example "2 jajka — ok. 60 g" (prd.md:122) is internally inconsistent with the 60 g/piece seed; F-01 rewrote it as "ok. 120 g". **Do not use PRD example numbers as an oracle.**
  - The PRD does not itself require an "incomplete" label for recipes. That rule comes from roadmap.md:91 and the F-01 decision.

## Related Research

- `context/archive/2026-11-14-dashboard-design-tokens/research.md` — unrelated (UI tokens); not applicable.
- No prior research artifact covers shopping list or nutrition testing.

## Open Questions

These are decisions for `/10x-plan`/the user, not missing evidence:

1. **Name variants ("jajko" vs "jajka" → 2 rows).** The test could pin it as an accepted limitation (characterization test plus a §7 note) or treat it as a defect against the PRD guardrail. The archive says accepted for v1.
2. **`unknown_ingredient` labelled "brak przelicznika"** on the shopping list (the badge and the banner count). This is low reachability in production. Options: test the pure labelling and fix the copy, or record it as out of scope.
3. **DayTotals "Zostało X kcal" computed from a partial total** on incomplete days. Is it in scope for risk #2 (wrong numbers without a sufficient signal), or is the header badge enough?
4. **"Exactly once with total in grams"** vs the designed partial grams when a conversion is missing. The oracle should assert "one row + visible gap", not a full grams total, for such items. Confirm this reading in the plan.
5. **Integration harness shape:**
   - Vitest `projects` or exclude, plus a `test:integration` script.
   - How keys reach tests (`supabase status -o env` vs env vars).
   - Per-file test users via admin API (service role) vs `signUp`.
   - Unique ingredient names per run.
   - Whether the CI step is added now or deferred to Phase 4 (test-plan §5 allows deferral).
6. **Unconfirmed runtime facts** (to check in the first integration run, not blocking planning):
   - PostgREST returns `recipe: null` for a set-null FK in the nested join;
   - `numeric` arrives as a JSON number;
   - the service-role variable name in `supabase status -o env` for CLI 2.122.0.
