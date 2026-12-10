<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Uzupełnianie i edycja wartości odżywczych składnika (B1)

- **Plan**: context/changes/ingredient-nutrition-editing/plan.md
- **Scope**: Full plan (Phases 1-5 of 5)
- **Reviewed phases**: 1, 2, 3, 4, 5
- **Date**: 2026-12-10
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 9 observations

Reviewed range: 348b1e2..16ff472 (7 commits, 37 files outside the change folder, +3260 -135). Two independent read-only reviewers (plan adherence; safety, quality and patterns) plus a re-run of every Automated criterion of Phases 1-5 on the final tree: unit 737 passed, integration 282 passed, lint clean, lint:ui 31 files clean, astro check 0 errors, build OK, E2E 6 passed, CI on main green (a11b5fd). Not verified: behaviour against a real Postgres beyond the integration suite; rows edited by hand in production after the 2026-12-10 dump (the pre-migration check covered all 67 rows at that time).

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

## Findings

### F1 — Zod and the database disagree on values with many decimals

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/ingredient-nutrition.ts:131-139 (schema) vs supabase/migrations/20261210190000_ingredient_nutrition_editing.sql:41 (constraint)
- **Detail**: The macro-sum rule in zod rounds every value to 6 decimals (`toScaled`), the database sums the exact numerics, and the schema does not limit decimal places. Verified: `{protein: 50.0000004, fat: 50.0000004, carbs: 0.9999999}` is accepted by zod (scaled sum 101000000) but refused by the database (exact sum 101.0000007, error 23514), so the member gets the generic 500 `save_failed` instead of a field message. The reverse case (33.6666665 x3) is refused by zod and would be accepted by the database. The recipe form and the 100 g / 1 kg conversion already produce one decimal, so only direct API calls reach this. It also contradicts the user's rule "at most one decimal place for B/T/W", which the server does not enforce.
- **Fix A ⭐ Recommended**: Round protein, fat and carbs to one decimal (half-up, `roundNutritionValue`) in the schema before the sum check
  - Strength: Matches the user's rule and the rounding the form already applies; the sum check then runs on the same one-decimal numbers the database stores, so zod and the constraint agree.
  - Tradeoff: The API silently rounds an input like 1.55 to 1.6 instead of rejecting it.
  - Confidence: HIGH — `roundNutritionValue` already exists and is unit-tested for half-up.
  - Blind spot: Whether any existing caller sends more than one decimal on purpose (none in the repo).
- **Fix B**: Reject macros with more than one decimal place with a Polish message
  - Strength: No silent change of what the caller sent; a clear error.
  - Tradeoff: A value like 1.55 pasted into the API is refused, so the client must round first (the form already does).
  - Confidence: MED — depends on whether callers other than the form exist.
  - Blind spot: Floating-point representation of decimals (needs a tolerance check, as in `toScaled`).
- **Decision**: FIXED via Fix A (2026-12-10): protein, fat and carbs are rounded to one decimal (half up) in `ingredientNutritionSchema` after the range check, so the sum rule and the database see the same stored value; unit tests and an API integration test (database read back) pin it.

### F2 — Two members saving recipes with the same ingredients in different order can deadlock

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/migrations/20261210190000_ingredient_nutrition_editing.sql (UPDATE inside the `save_recipe` loop)
- **Detail**: The new UPDATE takes row locks on catalog rows. Two concurrent saves that touch the same ingredients with nutrition in opposite line order can deadlock (40P01), which surfaces as a generic 500. The existing name inserts carried the same class of risk. Small closed group, so unlikely.
- **Fix**: Accept; if it ever shows up in the logs, sort lines by ingredient before writing.
- **Decision**: PENDING

### F3 — Two error codes for the same kind of 400 body

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/pages/api/ingredients/[id]/nutrition.ts:33
- **Detail**: The new route answers `{error:"invalid", issues}`; the recipes route (`validationErrorResponse`) answers `{error:"validation", issues}` with the same issue shape. The client for the new route only reads `issues`, so nothing breaks.
- **Fix**: Reuse `validationErrorResponse` (and `"validation"`) in the new route, or document the difference.
- **Decision**: PENDING

### F4 — Reload after a save drops unsaved drafts in other ingredient editors

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useIngredientNutritionEditor.ts (success branch, `window.location.assign`)
- **Detail**: Saving one ingredient reloads the page, so values typed but not yet saved in another editor on the same page are lost. This is the planned way to recompute the macros (and it also drops a stale `?warning=` banner).
- **Fix**: Accept; refresh only the macros later if it bothers anyone.
- **Decision**: PENDING

### F5 — Network failures in the editor leave no trace

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useIngredientNutritionEditor.ts (`catch`)
- **Detail**: The member sees a connection message, but the cause is not recorded anywhere. `DeleteRecipeButton` and `useRecipeForm` behave the same, so this is consistent with the existing client code, not worse.
- **Fix**: Accept, or add client-side logging for all three components together.
- **Decision**: PENDING

### F6 — Alert region inside the collapsible panel; identical toggle names

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/recipes/IngredientNutritionEditor.tsx:59 and src/components/recipes/IngredientNutritionFields.tsx:83
- **Detail**: The `role="alert"` block is rendered through `children` inside the panel that is `hidden` while collapsed. In practice the panel is open whenever a save is attempted (the save button is inside it), so the alert is visible, but a live region that appears together with its text may not be announced reliably. Several toggles are named only "Uzupełnij" or "Edytuj"; the surrounding `role="group"` label gives the context.
- **Fix**: Keep a persistent empty alert container outside the hidden panel, and add the ingredient name to each toggle's accessible name.
- **Decision**: PENDING

### F7 — One hydrated island per ingredient line

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/recipes/RecipeIngredientItem.astro:52
- **Detail**: Each line is a `client:load` island with eight inputs rendered even while collapsed (up to 50 lines). Acceptable for typical recipes.
- **Fix**: Use `client:visible` for the editor islands.
- **Decision**: PENDING

### F8 — `listIngredientOptions` duplicates `listIngredientNames`

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/lib/services/recipes-repository.ts:~376
- **Detail**: Both functions page through the same table with `fetchAllPages`; they differ only in the selected columns.
- **Fix**: Let one build on the other or share the page helper.
- **Decision**: PENDING

### F9 — Missing tests for three behaviours

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: src/test/api/ingredient-nutrition.integration.test.ts, src/lib/assistant/add-recipe.test.ts
- **Detail**: Not covered: (a) values with more than 6 decimals where zod and the database disagree (F1); (b) the 500 path of the PATCH route (a database error mapped to `save_failed`); (c) a pin that the assistant's `add_recipe` never passes `nutrition` to `save_recipe`. (c) is correct by construction today, but it guards against a prompt-injected overwrite of the shared catalog if someone later widens the lines the assistant builds.
- **Fix**: Add the three tests, (a) together with the F1 fix and (c) as a unit test next to `add-recipe.test.ts`.
- **Decision**: PENDING (part (a), values with many decimals, is covered by the F1 fix tests; (b) and (c) remain open)

### F10 — Two places where the plan text differs from the shipped behaviour

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/changes/ingredient-nutrition-editing/plan.md (Faza 4, point 2) and supabase/migrations/20261210190000_ingredient_nutrition_editing.sql:127-141
- **Detail**: (1) The plan says to reload "na bieżący adres"; the code reloads `window.location.pathname` (no query), a deliberate choice that also clears a stale `?warning=` banner. (2) `save_recipe` treats a JSON `null` in `nutrition` as "no nutrition" while the plan only names 22023 for missing keys and wrong types; the API schema rejects `null` anyway.
- **Fix**: Update the plan text to "bieżącą ścieżkę (bez zapytania)"; leave the lenient `null` as is.
- **Decision**: PENDING
