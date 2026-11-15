# Test Rollout Phase 1 — Critical-Path Numbers Implementation Plan

## Overview

Prove that recipe → macros → plan → shopping list neither drops nor duplicates ingredients and that every gap is visible, covering test-plan §2 risks #1 (shopping list) and #2 (recipe macros without an "incomplete" signal). The pure layer gets the missing hand-computed unit cases. The project gets its first DB-backed integration tests on local Supabase, which cover the wiring that unit tests cannot see. Every expected value comes from seed.sql numbers and PRD rules, never from running the implementation.

## Current State Analysis

- All number logic is pure TS: `toGrams`, `computeNutrition`, `buildShoppingList`, `summarizeRecipe`, `formatShoppingItem`. Repositories take an injected `SupabaseClient<Database>` and import nothing from `astro:*` (research §C).
- Unit tests already use hand-computed literals (`shopping-list.test.ts`, `nutrition.test.ts`, `recipes.test.ts`). Their fixtures only approximate the seed (egg fat 9.5 vs 9.9 in seed). Research §D lists the cases that are still missing.
- **Nothing touches the DB.** These were all verified by hand only (archive S-02/S-03/S-04):
  - the join in `loadPlanEntries`;
  - the deleted-recipe trigger and set-null FK;
  - the `replace_shopping_list` payload and its jsonb round-trip;
  - the snapshot behaviour of the saved list;
  - RLS forcing name-only ingredients;
  - `getRecipe().summary` built from real rows.
- `vitest.config.ts:11` includes `src/**/*.test.ts`. Any integration file would run in `npm test` and fail in the CI `ci` job, which has no Supabase.
- Local Supabase has `enable_confirmations = false`, so `signUp` returns a session. The seed provides 7 ingredients with deliberate gaps: "mleko 2%" has no own conversions, "awokado" has no `piece`, and "przyprawa domowa" has no nutrition. Generic factors (ml 1, tbsp 15, tsp 5, cup 250) come from the migration.

## Desired End State

- `npm test` runs only the unit project (unchanged CI behaviour) and includes the new unit cases.
- `npm run test:integration` runs against a running local Supabase (after `npx supabase db reset`). It proves the following for risk #1:
  - the three-day plan with a deleted recipe persists 4 rows + 1 gap;
  - the saved list is a snapshot;
  - recreating the list replaces it;
  - "no meals" is an error.

  It proves the following for risk #2:
  - a complete recipe matches the hand calculation;
  - each incomplete recipe has `complete = false` and names the missing ingredient with its reason.
- The harness refuses any non-local Supabase host, so a `.env` pointing at the cloud can never receive test writes.
- test-plan §6.1/§6.2/§6.6 describe how to add the next such test. §7 records the pinned name-variant limit.

### Key Discoveries:

- Merging is by `ingredientId` only ([shopping-list.ts:70-120](src/lib/services/shopping-list.ts#L70-L120)). Case and whitespace variants collapse earlier, in `save_recipe` ([recipe_library.sql:269-278](supabase/migrations/20261115120000_recipe_library.sql#L269-L278)).
- A deleted recipe gives `recipe: null` + `recipe_name` via the trigger ([meal_plan.sql:15,67-90](supabase/migrations/20261115130000_meal_plan.sql)). That becomes a persisted gap ([shopping-list.ts:75-78](src/lib/services/shopping-list.ts#L75-L78)).
- `computeNutrition` checks conversion before nutrition ([nutrition.ts:9-37](src/lib/services/nutrition.ts#L9-L37)), and `piece` never uses a generic factor ([unit-conversion.ts:45](src/lib/services/unit-conversion.ts#L45)).
- Member-created ingredients are forced to null nutrition by `ingredients_insert_authenticated` ([recipe_library.sql:134-144](supabase/migrations/20261115120000_recipe_library.sql#L134-L144)). Ingredient names are globally unique (`lower(name)`).
- `shopping_lists unique(user_id)`: one list per user, so parallel test files must not share a user.
- Meal servings range 0.5–20 in steps of 0.5 ([meal-plan.ts:15-17](src/lib/services/meal-plan.ts#L15-L17)).
- Do not use the PRD example numbers as an oracle. "2 jajka — ok. 60 g" contradicts the seed's 60 g per piece (research, Historical Context).

## What We're NOT Doing

- **No product code changes.** This is a test-only phase.
- **`unknown_ingredient` labelled "brak przelicznika"** on the shopping list (badge + banner count): not fixed and not tested in the view. It cannot occur in practice: `on delete restrict` on `recipe_ingredients.ingredient_id`, no member update/delete on `ingredients`, and `quantity > 0`. The existing pure `gapReasonLabel` test stays as is.
- **DayTotals "Zostało X kcal" from a partial total:** out of scope for risk #2. The "niepełne" badge and the per-meal missing list are the required signal, and that signal exists.
- **Merging name variants ("jajko"/"jajka"):** not implemented. It is pinned as an accepted v1 limit by a characterization test plus a §7 note.
- **No CI job for integration tests.** Deferred to test-plan §3 Phase 4 per §5 ("required after §3 Phase 4 (lokalnie od Phase 1)"). No `.github/workflows` edits.
- **No service-role key and no admin API.** No user cleanup either: users accumulate locally until `supabase db reset`.
- **No rendering harness** for `.astro`/`.tsx`. Views are covered only through the pure `formatShoppingItem` / `summarizeRecipe` outputs they render.
- **No API-route tests** (test-plan Phase 2) and **no data-isolation tests** (Phase 3).
- **No changes to the existing unit fixtures** (egg fat 9.5 etc.). New seed-accurate cases use the new shared fixture.

## Implementation Approach

The pure layer stays the main oracle surface. It is cheap and deterministic, and it can reach states the DB forbids. A single seed-mirroring fixture keeps the unit and integration expected values on the same numbers. The integration layer stays thin: it checks only what the DB adds (the join shape, the trigger, RLS, jsonb round-trip, snapshot, replacement) and reuses the hand-computed values from research §F. Each integration file signs up its own user, so files can run in parallel despite `unique(user_id)`, and each run uses unique recipe/ingredient names.

## Critical Implementation Details

- **Never trust `SUPABASE_URL` from `.env`.** It may point at the production project. The harness reads only `SUPABASE_TEST_URL`/`SUPABASE_TEST_ANON_KEY`, falling back to `npx supabase status -o env` (`API_URL`, `ANON_KEY`). It then rejects any host other than `localhost`/`127.0.0.1` before a client is created.
- **Pass connection data through Vitest's `provide`/`inject`, not `process.env`.** `globalSetup` runs in the main process, and setting env there is not a reliable channel to workers.
- **Integration scenarios must not depend on test order.** Each `it` creates its own recipes, uses its own dates, and builds the list it asserts on. The single shopping list per user is shared within a file, so tests in one file stay sequential (the Vitest default within a file).

## Phase 1: Seed fixture + unit gaps

### Overview

Add a fixture that mirrors seed.sql exactly. Then close the pure-layer gaps for risks #1 and #2 with hand-computed literals, writing the arithmetic in comments.

### Changes Required:

#### 1. Seed-mirroring catalog fixture

**File**: `src/test/fixtures/seed-catalog.ts` (new)

**Intent**: One place that turns the seed numbers into an `IngredientCatalog`, so seed-accurate unit tests and the integration oracles share the same values.

**Contract**:
- Exports `SEED_INGREDIENTS`: the 7 seed ingredients with stable fake UUIDs, as `IngredientRow[]` with the seed's per-100 g values; "przyprawa domowa" is all null.
- Exports `SEED_CONVERSIONS: UnitConversionRow[]`:
  - the 5 own conversions (jajko piece 60, mąka tbsp 10, olej tbsp 14, olej ml 0.92, cukier tsp 4);
  - the migration's generic factors (ml 1, tbsp 15, tsp 5, cup 250), in the row shape `buildCatalog` expects for generic rows (check [ingredient_catalog.sql:37-42](supabase/migrations/20261111120000_ingredient_catalog.sql#L37-L42) and `buildCatalog`).
- Exports `seedCatalog()` (built via `buildCatalog`) and `seedId(name)`.
- A header comment states that values must match `supabase/seed.sql` and the generic factors in the migration.

#### 2. Shopping list unit gaps (risk #1)

**File**: `src/lib/services/shopping-list.test.ts` (extend, new `describe` using `seedCatalog()`)

**Intent**: Pin the PRD expectations that are still missing: each ingredient appears once with grams where convertible, and every gap stays visible. Each expected value is hand-computed in a comment.

**Contract**: New cases (dates are arbitrary ISO strings):
- **Three-day scenario as one assertion.**
  - Setup:
    - Recipe A = 2 szt. jajko + 100 g mąka, 2 servings.
    - Recipe B = 1 szt. awokado + 200 ml mleko 2%, 1 serving.
    - Mon: A × 1. Tue: A × 1.5 and B × 1. Wed: a deleted-recipe entry (`recipe: null`, name "Zupa").
  - Expected items, in this order:
    1. awokado `[{piece, 1, grams null, missing_conversion}]`
    2. jajko `[{piece, 2.5, 150}]`
    3. mąka pszenna `[{g, 125, 125}]`
    4. mleko 2% `[{ml, 200, 200}]`
  - Expected gaps: `[{Wed, "Zupa"}]`.
  - Gap and items appear in the same draft.
- **Generic units inside aggregation.** mleko 1 cup in one meal + 2 tbsp in another gives one row with amounts in unit order cup → tbsp: cup 1 → 250 g, tbsp 2 → 30 g. `formatShoppingItem` weight reads "ok. 280 g".
- **Fractional servings without float drift.** mąka 100 g in a 3-serving recipe, planned 0.5 serving on 3 days. Quantity is 50 g (`toBeCloseTo(50, 9)`), not 49.999….
- **Missing conversion across days with different factors.** awokado 1 szt. in a 2-serving recipe, planned 1 serving then 3 servings. Result: one row, piece 2, grams null, `hasGap` true.
- **Empty day.** A date with no entries is kept in `draft.dates` and produces neither a gap nor an item.
- **Duplicate gaps (characterization).** Two deleted meals with the same name on the same date give two gap entries.
- **Two unknown ids (characterization).** Two different ids missing from the catalog give two "Nieznany składnik" rows.
- **Name variants (characterization, accepted v1 limit).** A catalog with distinct ids for "jajko" and "jajka" (same conversions) gives two rows. The test name and a comment reference the archive decision (S-02) and test-plan §7.

#### 3. Nutrition unit gaps (risk #2)

**File**: `src/lib/services/nutrition.test.ts` (extend) and/or `src/lib/services/recipes.test.ts` (for `summarizeRecipe`), using `seedCatalog()`

**Intent**: Check `complete`/`missing` and the totals against hand calculations from seed values, for units and reasons the existing tests skip.

**Contract**: New cases (macro order kcal/protein/fat/carbs, `toBeCloseTo` with arithmetic in comments):
- **Recipe A with seed numbers via `summarizeRecipe`.**
  - Totals: 535.6 / 25.42 / 12.88 / 77.14.
  - Per serving (÷2): 267.8 / 12.71 / 6.44 / 38.57.
  - `complete` true, `missing` [].
- **Units:**
  - mąka 0.5 kg → 500 g → 1820 kcal.
  - mleko 0.25 l → 250 ml → 250 g → 125 kcal.
  - mleko 1 cup → generic 250 g → 125 / 8.25 / 5 / 12.
  - olej 1 tbsp → own 14 g → 123.76 kcal, fat 14.
  - olej 100 ml → ingredient ml factor 0.92 → 92 g → 813.28 kcal, fat 92.
  - cukier 2 tsp → own 4 g → 8 g → 32 kcal, carbs 8.
- **Reason precedence.** przyprawa domowa 1 piece gives exactly one missing entry with reason `missing_conversion`, not `missing_nutrition`.
- **przyprawa domowa 1 tsp** (generic 5 g) gives `missing_nutrition` naming "przyprawa domowa".
- **Partial total stays partial.** awokado 1 piece + jajko 1 piece: `complete` false, `missing` = `[{ingredientName: "awokado", reason: "missing_conversion"}]`, totals equal jajko 60 g only (85.8 / 7.56 / 5.94 / 0.42).
- **Several missing lines for one ingredient.** awokado piece on two lines gives two missing entries with their line indices.

### Success Criteria:

#### Automated Verification:

- Unit tests pass, including the new cases: `npm test`
- Linting passes: `npm run lint`
- Type checking passes: `npx astro check`

#### Manual Verification:

- Every new expected value has its hand arithmetic in a comment that traces to seed.sql or the migration's generic factors, not to a captured run output

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: Integration harness

### Overview

Split Vitest into `unit` and `integration` projects and add `npm run test:integration`. Add helpers to resolve a local-only Supabase, check that the seed is present, sign up a fresh user per file and build unique names. Prove the harness works with one self-check test.

### Changes Required:

#### 1. Vitest projects

**File**: `vitest.config.ts`

**Intent**: Keep `npm test` unit-only so CI is unaffected, and give integration tests their own project with global setup and longer timeouts.

**Contract**:
- `test.projects` with two entries, each `extends: true` so the root `@` alias applies:
  - `unit`: include `src/**/*.test.ts`, exclude `src/**/*.integration.test.ts`.
  - `integration`: include `src/**/*.integration.test.ts`, `globalSetup: src/test/integration/global-setup.ts`, `testTimeout` ≈ 20 s.
- Both use `environment: "node"`.

**File**: `package.json`

**Intent**: Expose both runs explicitly.

**Contract**: `"test": "vitest run --project unit"`, `"test:integration": "vitest run --project integration"`.

#### 2. Local-only connection resolution

**File**: `src/test/integration/env.ts` (new)

**Intent**: Resolve the URL and anon key for local Supabase, and refuse anything that is not local.

**Contract**:
- `resolveLocalSupabase(): { url: string; anonKey: string }`:
  1. Use `SUPABASE_TEST_URL` + `SUPABASE_TEST_ANON_KEY` if both are set.
  2. Otherwise parse `API_URL`/`ANON_KEY` from `npx supabase status -o env`.
  3. Throw a message telling the user to run `npx supabase start` if neither works.
- Pure `assertLocalUrl(url)` throws unless the hostname is `localhost` or `127.0.0.1`.
- Never reads `SUPABASE_URL`/`SUPABASE_KEY`.

**File**: `src/test/integration/env.test.ts` (new, unit project)

**Intent**: Unit-test the guard.

**Contract**: `assertLocalUrl` accepts `http://127.0.0.1:54321` and `http://localhost:54321`, and rejects `https://<ref>.supabase.co` and `http://127.0.0.1.evil.com`.

#### 3. Global setup

**File**: `src/test/integration/global-setup.ts` (new)

**Intent**: Fail fast with an actionable message when Supabase is down or the seed is missing, and hand connection data to workers.

**Contract**:
- The default export receives the Vitest project and calls `resolveLocalSupabase()`.
- With an anon client, it checks that the `ingredients` rows named "jajko" and "przyprawa domowa" exist. If the catalog SELECT needs `authenticated`, it signs up a throwaway user first. If they are missing, it throws "run `npx supabase db reset`".
- `project.provide("supabase", { url, anonKey })`, plus a `declare module "vitest"` `ProvidedContext` augmentation.

#### 4. Test-user and naming helpers

**File**: `src/test/integration/supabase.ts` (new)

**Intent**: A reusable way to get an RLS-scoped client the repositories accept, and names that cannot collide across runs.

**Contract**:
- `createSignedInClient(): Promise<{ supabase: SupabaseClient<Database>; userId: string }>`:
  - uses `inject("supabase")`;
  - signs up a unique email, using the smoke script's pattern (`it-<timestamp>-<random>@mailinator.com`) with a fixed strong password;
  - creates the client with `persistSession: false, autoRefreshToken: false`;
  - throws if no session is returned.
- `uniqueName(prefix: string): string` (run-unique suffix).
- `seedIngredientIds(supabase, names: string[]): Promise<Record<string, string>>`: resolves real seed ids by name and throws if one is missing.

#### 5. Harness self-check

**File**: `src/test/integration/harness.integration.test.ts` (new)

**Intent**: Prove the wiring end to end before the real scenarios depend on it.

**Contract**:
- A signed-in client runs `loadIngredientCatalog` for the seed ids of "jajko" and "przyprawa domowa".
- Expected: jajko has `nutritionPer100g` 143/12.6/9.9/0.7 and a `piece` conversion of 60; przyprawa domowa has `nutritionPer100g: null`; generic factors are ml 1, tbsp 15, tsp 5, cup 250.
- It also asserts that numeric columns arrive as JS `number`.

### Success Criteria:

#### Automated Verification:

- Unit project passes and does not pick up integration files: `npm test`
- Integration project passes against a freshly reset local Supabase: `npx supabase db reset && npm run test:integration`
- Linting passes: `npm run lint`
- Type checking passes: `npx astro check`

#### Manual Verification:

- With Supabase stopped, `npm run test:integration` fails fast with the "start Supabase" message instead of timing out
- Running with `SUPABASE_TEST_URL` set to a non-local host fails before any request is sent

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Shopping list integration (risk #1)

### Overview

Run the PRD scenario through the real repositories and the DB: save recipes, plan meals, delete a recipe, create the list. Assert on the persisted snapshot that `getCurrentShoppingList` returns, not on a recomputation.

### Changes Required:

#### 1. Shopping list integration tests

**File**: `src/lib/services/shopping-list.integration.test.ts` (new)

**Intent**: Prove that the DB wiring keeps the pure-layer guarantees: every ingredient exactly once, gaps persisted and visible, the list frozen at creation, recreation replacing it, and "no meals" reported.

**Contract**:
- `beforeAll`: `createSignedInClient()` and `seedIngredientIds`.
- Recipes are created with `saveRecipe` under `uniqueName` names, and meals are added with `addMealToPlan`.
- Each `it` uses its own dates and its own recipes.

Cases:
- **Three-day plan with a deleted recipe.** Same setup as the Phase 1 scenario:
  - A = jajko 2 piece + mąka 100 g, 2 servings; B = awokado 1 piece + mleko 200 ml, 1 serving; C = jajko 1 piece.
  - Mon A×1. Tue A×1.5 and B×1. Wed C×1, then `deleteRecipe(C)`.
  - `loadPlanEntries` returns the Wed entry with `recipe: null` and `name` = C's name. This confirms the trigger and the set-null join at runtime.
  - `createShoppingList` followed by `getCurrentShoppingList` returns exactly 4 items in the order awokado, jajko, mąka pszenna, mleko 2%, with the same amounts as the Phase 1 oracle:
    - awokado piece 1, grams null, reason `missing_conversion`;
    - jajko piece 2.5 → 150;
    - mąka g 125 → 125;
    - mleko ml 200 → 200.
  - Gaps are `[{date: Wed, name: C's name}]`.
  - `formatShoppingItem` on the stored items gives `hasGap` only for awokado.
- **Snapshot.** After creating the list, `saveRecipe` edits A (mąka → 300 g) and `deleteRecipe(B)` removes B. `getCurrentShoppingList` must deep-equal the list read right after creation.
- **Replacement.**
  - Create a list for day X, tick one item with `setShoppingItemChecked`.
  - Create a list for day Y. Expected: only Y's items, a new list id, and every item `checked: false`.
- **Only deleted meals.** The plan for a day holds only a meal whose recipe was deleted. The list is saved with 0 items and 1 gap.
- **No meals.** Dates with no planned meals make `createShoppingList` reject with `NoPlannedMealsError`. The previously saved list is unchanged.
- **Case variant collapses to one row.**
  - Two recipes with new ingredient names that differ only in case/whitespace (e.g. `uniqueName("Sól")` and its lower-case, padded form), each 5 g, planned on the same day.
  - Expected: one shopping row with g 10 (the `lower(name)` reuse in `save_recipe`).

### Success Criteria:

#### Automated Verification:

- Integration tests pass: `npx supabase db reset && npm run test:integration`
- Unit tests still pass: `npm test`
- Linting passes: `npm run lint`
- Type checking passes: `npx astro check`

#### Manual Verification:

- Temporarily breaking `buildShoppingList` merging (e.g. keying by name+unit) makes the three-day case fail, which confirms the test can detect the bug; revert afterwards
- Opening `/shopping` while signed in as a test user (credentials logged on failure, or a manual run) shows the "Lista niepełna" banner with the deleted meal and the "brak przelicznika" badge on awokado

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 4: Recipe macros integration (risk #2)

### Overview

Save recipes through `saveRecipe` (RPC `save_recipe`) and read them back with `getRecipe`/`listRecipes`. Prove that the summary computed on read matches the hand calculation, and that each incomplete case is flagged and names the ingredient.

### Changes Required:

#### 1. Recipe macros integration tests

**File**: `src/lib/services/recipes.integration.test.ts` (new)

**Intent**: Cover the save → read path with the real catalog, including the RLS-forced name-only ingredient, the most frequent real-world incompleteness source.

**Contract**:
- `beforeAll`: `createSignedInClient()` and `seedIngredientIds`.
- Expected macros use `toBeCloseTo`, in the order kcal/protein/fat/carbs.

Cases:
- **Complete recipe A** (jajko 2 piece + mąka 100 g, 2 servings).
  - `getRecipe(id).summary`: `complete` true, `missing` [].
  - Totals 535.6 / 25.42 / 12.88 / 77.14.
  - Per serving 267.8 / 12.71 / 6.44 / 38.57.
- **awokado 1 piece + mąka 100 g.**
  - `complete` false, `missing` = `[{ingredientName: "awokado", reason: "missing_conversion"}]`.
  - Totals equal mąka only: 364 / 10.3 / 1.0 / 76.3.
- **przyprawa domowa 1 tsp + jajko 1 piece.**
  - `complete` false, missing names "przyprawa domowa" with `missing_nutrition`.
  - Totals 85.8 / 7.56 / 5.94 / 0.42.
- **New ingredient typed in the form.**
  - A line `{newName: uniqueName("sos"), quantity: 50, unit: "g"}` creates a name-only ingredient (null nutrition per RLS).
  - The summary is `complete` false and missing names exactly the typed name with `missing_nutrition`.
- **List view source.** `listRecipes` returns the incomplete recipes with `summary.complete === false` and the complete one with `true`. That flag drives the "niepełne dane" badge.
- **Member cannot add nutrition.** A direct `supabase.from("ingredients").insert` of a name with `kcal_per_100g` set is rejected. This proves that incompleteness from typed names cannot be "fixed" with fake data by a member.

### Success Criteria:

#### Automated Verification:

- Integration tests pass: `npx supabase db reset && npm run test:integration`
- Unit tests still pass: `npm test`
- Linting passes: `npm run lint`
- Type checking passes: `npx astro check`

#### Manual Verification:

- Temporarily making `computeNutrition` skip a failing line without pushing it to `missing` makes the incomplete cases fail; revert afterwards
- The recipe detail page for the "new ingredient" case shows "Niepełne — nie policzono:" with the typed name

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 5: Cookbook and docs

### Overview

Turn the delivered tests into the canonical "how to add a test for X" entries and record the decisions taken in this phase.

### Changes Required:

#### 1. Test plan cookbook

**File**: `context/foundation/test-plan.md`

**Intent**: Fill the cookbook entries for Phase 1 so later phases and `/10x-tdd` reuse the pattern.

**Contract**:
- **§6.1:** replace the "Wzorzec wyroczni… TBD" bullet with the oracle pattern:
  - `seedCatalog()` from `src/test/fixtures/seed-catalog.ts`;
  - hand arithmetic in comments;
  - `toBeCloseTo` for fractional sums;
  - reference test: the three-day scenario in `shopping-list.test.ts`.
- **§6.2:** fill in:
  - location `src/**/<module>.integration.test.ts`;
  - helpers `src/test/integration/*` (`createSignedInClient`, `uniqueName`, `seedIngredientIds`);
  - run `npx supabase start` → `npx supabase db reset` → `npm run test:integration`;
  - the local-only guard;
  - one user per file;
  - reference test `shopping-list.integration.test.ts`.
- **§6.6:** add Phase 1 notes:
  - the two characterization pins (duplicate gaps, unknown ids);
  - CI wiring deferred to Phase 4;
  - users accumulate until `db reset`.
- **§7:** add "Scalanie wariantów nazw składników (jajko/jajka)". It is pinned as an accepted v1 limit by a characterization test. Re-evaluate if name-variant merging lands in the roadmap or a member reports a duplicated item. Source: archive S-02, Phase 1 plan.
- Do not edit §1–§5 or the §3 Status column (owned by `/10x-test-plan`).

#### 2. Project instructions

**File**: `CLAUDE.md`

**Intent**: Document the new command and the unit/integration split.

**Contract**:
- Commands: `npm test` = unit project only; add `npm run test:integration`, which needs local Supabase + `db reset` and never hits a non-local host.
- In "Tests:", mention `*.integration.test.ts` and `src/test/`.

### Success Criteria:

#### Automated Verification:

- Formatting passes for docs: `npx prettier --check context/foundation/test-plan.md CLAUDE.md`
- No `TBD — see §3 Phase 1` remains in test-plan §6: `grep -c "see §3 Phase 1" context/foundation/test-plan.md` returns 0

#### Manual Verification:

- §6.1/§6.2 let someone add a new integration test without reading this plan

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- Hand-computed oracles from the seed for list aggregation and nutrition (Phase 1). This layer also covers states the DB forbids: unknown ids, duplicate gaps, name variants.
- The guard against non-local hosts (`env.test.ts`).

### Integration Tests:

- The three-day plan with a deleted recipe → persisted list + gap; snapshot; replacement; no meals; collapse of case variants (risk #1).
- Complete vs incomplete recipe summaries from real rows, including the RLS-forced name-only ingredient (risk #2).

### Manual Testing Steps:

1. Mutation checks: break merging / drop a `missing` push and confirm the tests fail; revert.
2. `/shopping` and `/recipes/:id` as a test user show the banner, badge and "Niepełne" list.
3. Stopped Supabase and a non-local `SUPABASE_TEST_URL` both fail fast.

## Performance Considerations

There are 3 integration files, each doing 1 signup, which is well under the 30 signups per 5 min rate limit. Adding many more files in later phases may need the admin API (deferred).

## Migration Notes

None. No schema changes. Local runs need `npx supabase db reset` so the seed is present.

## References

- Research: `context/changes/testing-critical-path-numbers/research.md`
- Test plan: `context/foundation/test-plan.md` (§2 #1/#2, §5, §6)
- Hand-computed oracle origin: `context/archive/2026-11-15-shopping-list-from-plan/plan.md:360` (manual check 3.9)
- Existing oracle-style tests: `src/lib/services/shopping-list.test.ts`, `src/lib/services/nutrition.test.ts`, `src/lib/services/recipes.test.ts`
- Seed: `supabase/seed.sql`; generic factors: `supabase/migrations/20261111120000_ingredient_catalog.sql:37-42`
- Signup pattern: `scripts/smoke.mjs`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Seed fixture + unit gaps

#### Automated

- [x] 1.1 Unit tests pass, including the new cases: `npm test` — 0966744
- [x] 1.2 Linting passes: `npm run lint` — 0966744
- [x] 1.3 Type checking passes: `npx astro check` — 0966744

#### Manual

- [x] 1.4 Every new expected value has its hand arithmetic in a comment that traces to seed.sql or the migration's generic factors — 0966744

### Phase 2: Integration harness

#### Automated

- [x] 2.1 Unit project passes and does not pick up integration files: `npm test` — 7279a45
- [x] 2.2 Integration project passes against a freshly reset local Supabase: `npx supabase db reset && npm run test:integration` — 7279a45
- [x] 2.3 Linting passes: `npm run lint` — 7279a45
- [x] 2.4 Type checking passes: `npx astro check` — 7279a45

#### Manual

- [x] 2.5 With Supabase stopped, `npm run test:integration` fails fast with the "start Supabase" message — 7279a45
- [x] 2.6 Non-local `SUPABASE_TEST_URL` fails before any request is sent — 7279a45

### Phase 3: Shopping list integration (risk #1)

#### Automated

- [x] 3.1 Integration tests pass: `npx supabase db reset && npm run test:integration` — 47ce14c
- [x] 3.2 Unit tests still pass: `npm test` — 47ce14c
- [x] 3.3 Linting passes: `npm run lint` — 47ce14c
- [x] 3.4 Type checking passes: `npx astro check` — 47ce14c

#### Manual

- [x] 3.5 Breaking `buildShoppingList` merging makes the three-day case fail (reverted) — 47ce14c
- [x] 3.6 `/shopping` as a test user shows the "Lista niepełna" banner and the "brak przelicznika" badge on awokado — 47ce14c

### Phase 4: Recipe macros integration (risk #2)

#### Automated

- [x] 4.1 Integration tests pass: `npx supabase db reset && npm run test:integration` — df9b741
- [x] 4.2 Unit tests still pass: `npm test` — df9b741
- [x] 4.3 Linting passes: `npm run lint` — df9b741
- [x] 4.4 Type checking passes: `npx astro check` — df9b741

#### Manual

- [x] 4.5 Dropping a `missing` push in `computeNutrition` makes the incomplete cases fail (reverted) — df9b741
- [x] 4.6 Recipe detail for the new-ingredient case shows "Niepełne — nie policzono:" with the typed name — df9b741

### Phase 5: Cookbook and docs

#### Automated

- [x] 5.1 Formatting passes for docs: `npx prettier --check context/foundation/test-plan.md CLAUDE.md` — e6a738d
- [x] 5.2 No `TBD — see §3 Phase 1` remains in test-plan §6 — e6a738d

#### Manual

- [x] 5.3 §6.1/§6.2 let someone add a new integration test without reading this plan — e6a738d
