# Test Rollout Phase 2 — Forms and API Routes Implementation Plan

## Overview

Cover test-plan §2 risk #3 (a form save ends in a 500, saves partially, or stores values other than entered) for the three member forms — recipe, meal in the plan, daily target — by calling the five write route handlers directly against the real local Supabase. Only the Supabase *client factory* is replaced (by the harness's signed-in RLS client); the database, RLS, `save_recipe` and constraints stay real. Two small production fixes close the gaps the research found: the unguarded `formData()` in `/api/preferences` (500 → readable redirect) and the unknown-ingredient FK violation in the recipe routes (500 → 400 on the offending row).

## Current State Analysis

- **No test imports any route handler.** Coverage is schema-level unit tests (`recipes.test.ts`, `recipe-request.test.ts`, `recipe-form.test.ts`, `meal-plan.test.ts`, `daily-targets.test.ts`) plus `recipes.integration.test.ts` (macros only) and `shopping-list.integration.test.ts` (uses `addMealToPlan` as setup). Research §F.
- **Two error contracts.** Recipe routes answer JSON (`400 {error:"validation", issues:[{path,message}]}`, `500 {error:"save_failed"}`, `201/200 {id}`, `204`, `404`). Plan routes answer `303` redirects with `?error=<PlanErrorKey>` / `?added=1` / `?removed=1`. Preferences answers default-status (302) redirects with `?error=<message text>` / `?saved=1`. Research §A, §C, §D.
- **One uncaught 500**: [preferences.ts:23](src/pages/api/preferences.ts#L23) `await context.request.formData()` without try/catch. The plan routes guard the same call ([plan/meals/index.ts:23-29](src/pages/api/plan/meals/index.ts#L23-L29)).
- **Schema passes, route 500s**: a well-formed but unknown `ingredientId` passes `z.uuid` and fails the FK inside `save_recipe`; `saveRecipe` rethrows it as a plain `Error` ([recipes-repository.ts:186-191](src/lib/services/recipes-repository.ts#L186-L191)) → `500 save_failed` in both POST and PUT.
- **Atomicity is by construction, unproven**: one `supabase.rpc("save_recipe")` per save; the plpgsql function rolls back the recipe row, the old-line deletion (edit) and any new catalog ingredients on any failure ([recipe_library.sql:196-293](supabase/migrations/20261115120000_recipe_library.sql#L196-L293)).
- **Vitest blocker**: every handler calls `createClient(context.request.headers, context.cookies)` from [src/lib/supabase.ts](src/lib/supabase.ts), which imports `astro:env/server` (:3) — unresolvable in the standalone [vitest.config.ts](vitest.config.ts). All other modules on the five routes' import chains are `astro:*`-free (research §E).

## Desired End State

- `npm run test:integration` (local Supabase up + `db reset`) runs three new route test files under `src/test/api/` that prove, per route, the status/redirect contract, "invalid input → 4xx/readable redirect and nothing written", "never a 500" for the found paths, recipe save atomicity on create and edit, and "stored = entered" read back from the database.
- `POST /api/preferences` with a non-form body redirects to `/settings?error=…` instead of throwing.
- `POST`/`PUT /api/recipes` with an unknown `ingredientId` answer `400` with an issue on `ingredients.<i>.ingredientId`, which the existing form already shows on that row.
- `npm test` additionally pins the PL-locale quantity parsing contract.
- test-plan §6.3 is the canonical "how to test an API route / form" answer; §6.6 has Phase 2 notes; §7 records the deliberately untested lost-input UX and component tests; §4 component row updated.

### Key Discoveries:

- Handlers use only `request`, `locals.user` (`.id` + truthiness), `params` (`[id]` routes), `cookies` (passed to `createClient`) and `redirect` (plan, preferences) — research §E. `App.Locals` declares only `user` ([env.d.ts:3](src/env.d.ts#L3)).
- `issuesToFieldErrors` already maps `ingredients.<i>.ingredientId` to the row's ingredient field ([recipe-form.ts:132-144](src/lib/services/recipe-form.ts#L132-L144)) — the FK fix needs no client change.
- `readRecipeForm` requires `multipart/form-data` ([recipe-request.ts:93-96](src/lib/services/recipe-request.ts#L93-L96)); a `Request` built with a `FormData` body gets the multipart content type with boundary automatically.
- Recipe client sends `servings`/`quantity` as strings after `normalizeQuantity` (all commas → dots, [recipe-form.ts:76-78](src/lib/services/recipe-form.ts#L76-L78)); the server `numberField` does `Number(trimmed)` with no comma handling ([recipes.ts:38-46](src/lib/services/recipes.ts#L38-L46)).
- `save_recipe` reuses a `new_name` case-insensitively from the catalog ([recipe_library.sql:268-278](supabase/migrations/20261115120000_recipe_library.sql#L268-L278)) — "stored = entered" for names means "catalog spelling", by design.
- Plan error keys and messages: `planErrorMessage` ([meal-plan.ts:210-228](src/lib/services/meal-plan.ts#L210-L228)); `removeMealFromPlan` returns `false` for a malformed id without querying ([meal-plan-repository.ts:126-137](src/lib/services/meal-plan-repository.ts#L126-L137)).
- `saveTargetFromToday` upserts on `(user_id, effective_from = todayInAppTimeZone())` ([daily-targets-repository.ts:39-61](src/lib/services/daily-targets-repository.ts#L39-L61)); `getTargetForDate(supabase, date)` reads it back.

## What We're NOT Doing

- **No e2e, no browser, no HTTP server** — handlers are called in-process (decision: cheapest layer with real DB signal; test-plan §1 cost × signal).
- **No component tests / no jsdom or Testing Library.** The client logic that matters (`normalizeQuantity`, `buildRecipePayload`, `issuesToFieldErrors`, `saveErrorMessage`) is pure and unit-tested; "the hook keeps state on error" is not worth a new dependency. Recorded in test-plan §7.
- **No fix for lost input on plan/settings errors** (servings/search reset; settings re-filled from the saved target). Accepted v1 UX, recorded in test-plan §7 with a re-evaluate trigger. Tests still assert the redirect carries a readable error.
- **No quantity-parsing behaviour change.** "1,000" → 1 is a correct Polish decimal reading; multi-separator inputs already fail. Pinned by unit tests only.
- **No photo tests** (upload, replace, `removePhoto`). They need the storage bucket and forced storage failures; the `PUT + removePhoto` 500-after-save path stays as is.
- **No cookie→session wiring tests** for `src/lib/supabase.ts` (auth; covered by `npm run smoke`).
- **No data-isolation assertions** (foreign recipe / foreign plan entry) — that is §3 Phase 3, risk #4. "Not found" branches are tested with missing ids only.
- **No double-submit / idempotency work** on plan entries (outside risk #3's wording).
- **No CI wiring** for integration tests — stays required after §3 Phase 4 (test-plan §5).
- **No change to redirect statuses** (preferences keeps Astro's default; plan routes keep 303).

## Implementation Approach

Build one tiny shared helper for in-process route calls, prove it on the simplest route (preferences) together with its fix, then apply it to the recipe routes (where the atomicity and fidelity signal is highest) and the plan routes, and finish with the cookbook. Every assertion on "what was saved" reads back through the repositories/DB, never from the response alone. Every expected value is written from the input and the PRD/schema rules, not copied from a run (test-plan §6.1 oracle rule).

## Critical Implementation Details

- **Test location**: route tests must NOT live under `src/pages/` — Astro routes every `.ts` file there as an endpoint. Use `src/test/api/<area>.integration.test.ts`; the integration project's `src/**/*.integration.test.ts` include already matches.
- **Mock wiring**: `vi.mock` is hoisted above imports, so the factory cannot close over a `let` assigned in `beforeAll` at factory-execution time. Hold the client in a `vi.hoisted(() => ({ client: null as … }))` object and have the mocked `createClient` return `holder.client` when called (calls happen inside tests, after `beforeAll`). One signed-in user per file (§6.2 rule), so one holder per file.
- **Same-day state for daily targets**: all saves in one file land on the same `(user, today)` row. Each `it` must first save its own baseline and assert relative to it — never on a value left by another `it`. Compute "today" with `todayInAppTimeZone()` at assertion time (a run straddling midnight Europe/Warsaw may flake; acceptable, note in §6.6).
- **FK error shape**: the PostgREST error from `save_recipe` carries `code: "23503"` and `details` like `Key (ingredient_id)=(<uuid>) is not present in table "ingredients".` Map by extracting the UUID from `details` and finding the first input line whose `ingredientId` equals it; only treat it as an unknown-ingredient error when `details` mentions `ingredient_id`.

## Phase 1: Route-test harness + daily target

### Overview

Add the in-process route-call helper and the mock pattern, fix the unguarded `formData()` in `/api/preferences`, and prove the daily-target form's contract against the real database.

### Changes Required:

#### 1. Route-call helper

**File**: `src/test/integration/route-context.ts` (new)

**Intent**: Build the minimal `APIContext` a handler needs so tests can call exported `POST`/`PUT`/`DELETE` directly, plus request builders for the two body styles.

**Contract**: exports
- `routeContext({ request, userId, params? })` → object cast to `APIContext` with `locals: { user: userId ? { id: userId } : null }` (cast to `User`), `params ?? {}`, `cookies` stub (`set`/`get`/`delete` no-ops — the mocked client never calls them), `redirect(location, status = 302)` returning `new Response(null, { status, headers: { Location: location } })` (mirrors Astro's default status).
- `formRequest(path, fields)` → `POST` `Request` with an `application/x-www-form-urlencoded` body (what native forms send).
- `multipartRequest(path, method, fields)` → `Request` with a `FormData` body (recipe island).
- `jsonRequest(path, method, body)` → `Request` with `content-type: application/json` (the "not a form" case).
- `redirectTarget(response)` → `{ status, pathname, searchParams }` parsed from `Location` (relative URLs resolved against a dummy origin).
The mock itself stays in each test file (hoisting); the helper's file comment shows the `vi.hoisted` + `vi.mock("@/lib/supabase", …)` snippet to copy.

#### 2. Guard `formData()` in preferences

**File**: `src/pages/api/preferences.ts`

**Intent**: A body that is not a form must redirect back with a readable message instead of throwing (risk #3: never a 500).

**Contract**: wrap `context.request.formData()` in try/catch like [plan/meals/index.ts:23-29](src/pages/api/plan/meals/index.ts#L23-L29); on failure `return context.redirect(settingsError("Nieprawidłowe dane formularza."))` (same helper, same default status as the file's other redirects).

#### 3. Daily-target route tests

**File**: `src/test/api/preferences.integration.test.ts` (new)

**Intent**: Prove the daily-target form contract through the real handler and database.

**Contract**: one signed-in user via `createSignedInClient()`; mocked `createClient` returns it. Cases (each `it` saves its own baseline first):
- valid `kcalTarget=" 2000 "`, `mealsPerDay="4"` → 302 to `/settings?saved=1`; `getTargetForDate(supabase, todayInAppTimeZone())` returns `{ kcalTarget: 2000, mealsPerDay: 4 }` (trimmed string → integer, nothing else changed).
- second valid save the same day (`2200`, `3`) → read-back shows the second values (overwrite, one row for today).
- invalid `kcalTarget="799"` after baseline `2000/4` → 302 to `/settings` with an `error` param equal to the schema's range message (read the expected text from the schema's message constant/literal in `daily-targets.ts`, not from a run); read-back still `2000/4`.
- invalid `kcalTarget="2000,5"` → `error` = the "musi być liczbą" message; baseline unchanged (pins the no-comma rule).
- missing `mealsPerDay` → error redirect, baseline unchanged.
- `jsonRequest` body (not a form) → status is a redirect (not 500), `error` = "Nieprawidłowe dane formularza.", baseline unchanged. Regression test for the Phase 1 fix.
- `userId` absent → `401` JSON `{ error: "unauthorized" }` (harness sanity: handler sees `locals.user`).

### Success Criteria:

#### Automated Verification:

- Daily-target route tests pass: `npm run test:integration -- src/test/api/preferences.integration.test.ts`
- The non-form-body test fails when the Phase 1 guard is reverted (checked once by temporarily reverting, then restored)
- Unit tests still pass: `npm test`
- Lint and type check pass: `npm run lint` and `npx astro check`

#### Manual Verification:

- On `/settings`, submitting `799` shows the range message and the saved target is unchanged after reload

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Recipe routes

### Overview

Turn the unknown-ingredient FK violation into a field-level 400, then prove the recipe create/edit/delete contract: parsing and validation 400s with nothing written, atomic rollback on create and edit, and stored = entered. Pin the PL quantity parsing contract in unit tests.

### Changes Required:

#### 1. Unknown ingredient → typed error

**File**: `src/lib/services/recipes-repository.ts`

**Intent**: Let callers distinguish "a line names an ingredient that does not exist" from a generic save failure.

**Contract**: new exported `UnknownIngredientError extends Error` with `lineIndex: number | null`. In `saveRecipe`, after the existing P0002 branch: when `error.code === "23503"` and `error.details` mentions `ingredient_id`, extract the UUID from `details`, set `lineIndex` to the first index in `input.ingredients` whose `ingredientId` matches (else `null`) and throw `UnknownIngredientError`. Other errors unchanged. The RPC has already rolled back by then.

#### 2. Map it to 400 in both recipe routes

**File**: `src/pages/api/recipes/index.ts`, `src/pages/api/recipes/[id].ts`

**Intent**: Invalid form data (an ingredient that is not in the catalog) is a 4xx with a message on the row, not a 500.

**Contract**: in the `saveRecipe` catch of POST and PUT, `UnknownIngredientError` → `validationErrorResponse([{ path: lineIndex === null ? "ingredients" : \`ingredients.${lineIndex}.ingredientId\`, message: "Nie ma takiego składnika w katalogu — wybierz go ponownie." }])`. Checked before the generic `500 save_failed`; PUT keeps `RecipeNotFoundError` → 404 first. No console.error for this case (it is input, not a server fault).

#### 3. Recipe route tests

**File**: `src/test/api/recipes.integration.test.ts` (new)

**Intent**: Prove 4xx-not-500, atomicity and stored = entered for create, edit and delete through the real handlers.

**Contract**: one signed-in user; seed ids via `seedIngredientIds` (`jajko`, `mąka pszenna`, `awokado`); names via `uniqueName`. Requests built with `multipartRequest` and a `payload` JSON string in the shape the client sends (`servings`/`quantity` as strings, units from the enum). Read-backs via `getRecipe` / a direct `ingredients` select. Cases:
- **Create, stored = entered**: name `"  <unique>  "`, servings `"2"`, steps `"  Wymieszaj.  "`, lines `[{ingredientId: EGG, quantity: "2", unit: "piece"}, {newName: "  <unique składnik>  ", quantity: "1.5", unit: "tbsp"}, {newName: "JAJKO", quantity: "50", unit: "g"}]` → `201 {id}`; `getRecipe` returns trimmed name/steps, servings 2, three lines in submit order with quantities 2 / 1.5 / 50 and units as sent; line 2's ingredient is a new catalog row named the trimmed name; line 3 resolves to the seed `jajko` id (case-insensitive reuse).
- **Create, validation 400 writes nothing**: quantity `"0"` on the line at index 1 (of two) → `400`, issues contain `ingredients.1.quantity`; no recipe with that name exists.
- **Create, not multipart** (`jsonRequest`) → `400`, issue path `payload`; **non-JSON `payload`** → `400` path `payload`.
- **Create, atomic rollback**: lines `[{newName: <unique new>}, {ingredientId: EGG}, {ingredientId: crypto.randomUUID()}]` → `400`, issues `[{ path: "ingredients.2.ingredientId" }]`; no recipe with that name; no `ingredients` row with the new name (the catalog insert was rolled back too).
- **Edit, stored = entered**: create via the route, then `PUT` with a changed name, servings `"4"`, and lines reordered/replaced → `200 {id}`; `getRecipe` shows exactly the new lines in the new order (old lines gone).
- **Edit, atomic rollback**: create `[EGG 2 piece, FLOUR 100 g]`, then `PUT` with a new name and lines `[{ingredientId: AVOCADO}, {ingredientId: <random uuid>}]` → `400` on `ingredients.1.ingredientId`; `getRecipe` still has the original name, servings and the two original lines.
- **Edit, missing recipe**: `PUT /api/recipes/<random uuid>` → `404`; malformed id → `404`.
- **Delete**: own recipe → `204`, `getRecipe` → `null`; deleting again → `404`.

#### 4. Quantity parsing unit pins

**File**: `src/lib/services/recipe-form.test.ts`, `src/lib/services/recipes.test.ts`

**Intent**: Pin the PL-locale fidelity contract so a future change cannot silently alter what is stored.

**Contract**: `normalizeQuantity`: `"1,5"` → `"1.5"`, `"1,000"` → `"1.000"`, `"1.000,5"` → `"1.000.5"`; `recipeInputSchema` with those normalized strings: `"1.5"` → 1.5, `"1.000"` → 1 (comment: Polish decimal "1,000" = 1, decided in plan), `"1.000.5"` → error "musi być liczbą"-style message on `ingredients.0.quantity`; raw `"1,5"` sent straight to the schema (bypassing the client) → error (server does not normalize commas).

### Success Criteria:

#### Automated Verification:

- Recipe route tests pass: `npm run test:integration -- src/test/api/recipes.integration.test.ts`
- The two rollback tests and the unknown-ingredient test fail when the `UnknownIngredientError` mapping is reverted (expect 500) — checked once, then restored
- Existing recipe integration tests still pass: `npm run test:integration -- src/lib/services/recipes.integration.test.ts`
- Unit tests pass, including the new quantity pins: `npm test`
- Lint and type check pass: `npm run lint` and `npx astro check`

#### Manual Verification:

- In the recipe form, an ingredient that disappears from the catalog after page load (simulate by editing the payload in devtools, or by deleting a member-added ingredient locally) shows the message on that row and keeps all typed values

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Plan meal routes

### Overview

Prove the add/remove meal form contract: every failure is a 303 to a page with a known `error` key (never a 500), nothing is written on failure, and the stored servings equal what was typed.

### Changes Required:

#### 1. Plan meal route tests

**File**: `src/test/api/plan-meals.integration.test.ts` (new)

**Intent**: Cover `POST /api/plan/meals` and `POST /api/plan/meals/[id]/remove` through the real handlers and database.

**Contract**: one signed-in user; one recipe created via `saveRecipe` in `beforeAll`; each `it` uses its own date (distinct `YYYY-MM-DD` in 2000–2099) so day reads never overlap. Read-back via `getDayPlan(supabase, date)` (or `loadPlanEntries`). Requests via `formRequest`. Every assertion that a key is "readable" also asserts `planErrorMessage(key)` is a non-empty string. Cases:
- **Add, stored = entered**: `servings="1,5"` → 303 to `/plan/<date>?added=1`; the day has exactly one entry for the recipe with servings 1.5.
- **Add, invalid servings** (`"0,3"`, `"21"`, `""`) → 303 to `/plan/<date>/add?error=invalid_servings`; the day stays empty.
- **Add, missing recipe** (`recipeId=<random uuid>`) → 303 `…/add?error=recipe_not_found`; day empty.
- **Add, malformed recipe id** (`"abc"`) → 303 `…/add?error=invalid`; day empty.
- **Add, invalid date** (`"2026-02-30"`) → 303 `/plan?error=invalid`.
- **Add, not a form** (`jsonRequest`) → 303 `/plan?error=invalid` (regression for the archived review F2 fix).
- **Remove**: add an entry, then remove it → 303 `/plan/<date>?removed=1`, day empty; removing the same id again → 303 `/plan/<date>?error=not_found`; malformed id → `not_found`; invalid `date` field → `Location` falls back to `/plan?…` (no open redirect); not a form → 303 `/plan?error=remove_failed`.

### Success Criteria:

#### Automated Verification:

- Plan meal route tests pass: `npm run test:integration -- src/test/api/plan-meals.integration.test.ts`
- Full integration suite passes together (parallel files, one user each): `npm run test:integration`
- Lint and type check pass: `npm run lint` and `npx astro check`

#### Manual Verification:

- Adding a meal with `1,5` servings shows 1,5 porcji on the day page

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 4: Cookbook and docs

### Overview

Make test-plan §6.3 the canonical answer to "how do I test an API route / form here", and record Phase 2's deliberate gaps.

### Changes Required:

#### 1. Cookbook §6.3

**File**: `context/foundation/test-plan.md`

**Intent**: Replace the §6.3 TBD with the pattern this phase established.

**Contract**: §6.3 lists — location `src/test/api/<area>.integration.test.ts` (never under `src/pages/`); run command (same as §6.2); helpers from `src/test/integration/route-context.ts`; the `vi.hoisted` + `vi.mock("@/lib/supabase")` snippet with the one-line reason (`astro:env/server`); rules: assert the response contract (status + JSON for island routes, status + `Location` path + `error` param for form routes), assert "nothing written" by DB read-back on every failure case, assert "stored = entered" by read-back not by response, never mock the DB or repositories; reference tests `src/test/api/recipes.integration.test.ts` (atomicity) and `src/test/api/preferences.integration.test.ts` (form redirect).

#### 2. §6.6, §7, §4

**File**: `context/foundation/test-plan.md`

**Intent**: Record Phase 2 notes and deliberate gaps.

**Contract**: §6.6 "Phase 2 — Forms and API routes" notes: the two production fixes (preferences `formData` guard; unknown ingredient → 400), the PL quantity pins ("1,000" = 1 by decision), cookie wiring not covered (smoke), photo paths not covered, midnight flake note for daily targets. §7 new entries: "Utrata wpisanych wartości po błędzie w formularzach planu i celu" (accepted v1 UX; re-evaluate if a member reports retyping or a form grows beyond two fields) and "Testy komponentów formularza przepisu" (pure helpers unit-tested; re-evaluate if form logic moves out of pure helpers). §4 `component` row: "none — deliberately (Phase 2): logic in pure helpers, unit-tested".

### Success Criteria:

#### Automated Verification:

- No `TBD — see §3 Phase 2` remains: `grep -n "TBD — see §3 Phase 2" context/foundation/test-plan.md` returns nothing
- Every file path named in §6.3 exists
- Formatting check passes: `npx prettier --check context/foundation/test-plan.md`

#### Manual Verification:

- A reader can add a route test for a new form using only §6.3 + the reference tests

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Testing Strategy

### Unit Tests:

- PL quantity parsing pins (`normalizeQuantity`, `recipeInputSchema`) — Phase 2.

### Integration Tests:

- Three route test files under `src/test/api/`, each with its own signed-in user, calling handlers in-process against local Supabase with a mocked client factory only.
- Failure cases always assert "nothing written / previous state intact" by DB read-back.
- Expected values derive from the input and schema/PRD rules, not from a run.

### Manual Testing Steps:

1. `/settings`: submit `799` → range message, saved target unchanged.
2. Recipe form: an ingredient missing from the catalog → message on its row, typed values kept.
3. Plan: add a meal with `1,5` servings → shown as 1,5 porcji.

## Performance Considerations

Three extra sign-ups per integration run (one per new file) on top of Phase 1's N+1; well inside the 30 / 5 min limit.

## Migration Notes

None — no schema change. Users and ingredients created by tests stay in the local DB until `npx supabase db reset` (as in Phase 1).

## References

- Related research: `context/changes/testing-forms-and-api-routes/research.md`
- Test plan: `context/foundation/test-plan.md` §2 risk #3, §3 Phase 2, §6.2
- Phase 1 plan (harness): `context/archive/2026-11-15-testing-critical-path-numbers/plan.md`
- Pattern to copy for the guard: `src/pages/api/plan/meals/index.ts:23-29`
- Archived review F2: `context/archive/2026-11-15-day-meal-plan-with-targets/reviews/impl-review.md:60-70`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Route-test harness + daily target

#### Automated

- [x] 1.1 Daily-target route tests pass: `npm run test:integration -- src/test/api/preferences.integration.test.ts` — 3f4e738
- [x] 1.2 The non-form-body test fails when the Phase 1 guard is reverted (checked once by temporarily reverting, then restored) — 3f4e738
- [x] 1.3 Unit tests still pass: `npm test` — 3f4e738
- [x] 1.4 Lint and type check pass: `npm run lint` and `npx astro check` — 3f4e738

#### Manual

- [x] 1.5 On `/settings`, submitting `799` shows the range message and the saved target is unchanged after reload — 3f4e738

### Phase 2: Recipe routes

#### Automated

- [x] 2.1 Recipe route tests pass: `npm run test:integration -- src/test/api/recipes.integration.test.ts` — 64c707e
- [x] 2.2 The two rollback tests and the unknown-ingredient test fail when the `UnknownIngredientError` mapping is reverted (expect 500) — checked once, then restored — 64c707e
- [x] 2.3 Existing recipe integration tests still pass: `npm run test:integration -- src/lib/services/recipes.integration.test.ts` — 64c707e
- [x] 2.4 Unit tests pass, including the new quantity pins: `npm test` — 64c707e
- [x] 2.5 Lint and type check pass: `npm run lint` and `npx astro check` — 64c707e

#### Manual

- [x] 2.6 In the recipe form, an ingredient that disappears from the catalog after page load shows the message on that row and keeps all typed values — 64c707e

### Phase 3: Plan meal routes

#### Automated

- [x] 3.1 Plan meal route tests pass: `npm run test:integration -- src/test/api/plan-meals.integration.test.ts` — 69e2a17
- [x] 3.2 Full integration suite passes together (parallel files, one user each): `npm run test:integration` — 69e2a17
- [x] 3.3 Lint and type check pass: `npm run lint` and `npx astro check` — 69e2a17

#### Manual

- [x] 3.4 Adding a meal with `1,5` servings shows 1,5 porcji on the day page — 69e2a17

### Phase 4: Cookbook and docs

#### Automated

- [x] 4.1 No `TBD — see §3 Phase 2` remains: `grep -n "TBD — see §3 Phase 2" context/foundation/test-plan.md` returns nothing — b8421e9
- [x] 4.2 Every file path named in §6.3 exists — b8421e9
- [x] 4.3 Formatting check passes: `npx prettier --check context/foundation/test-plan.md` — b8421e9

#### Manual

- [x] 4.4 A reader can add a route test for a new form using only §6.3 + the reference tests — b8421e9
