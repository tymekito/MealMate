---
date: 2026-11-15T20:37:18+01:00
researcher: Claude (Opus 5.5) via /10x-research
git_commit: c3098d1
branch: main
repository: MealMate
topic: "Test rollout Phase 2 — forms and API routes (risk #3): 4xx not 500, atomic save, saved = entered"
tags: [research, testing, api-routes, forms, recipes, meal-plan, daily-targets, supabase, vitest, integration]
status: complete
last_updated: 2026-11-15
last_updated_by: Claude (Opus 5.5) via /10x-research
---

# Research: Test rollout Phase 2 — forms and API routes (risk #3)

**Date**: 2026-11-15T20:37:18+01:00
**Researcher**: Claude (Opus 5.5) via /10x-research
**Git Commit**: c3098d1 (working tree has uncommitted edits to `CLAUDE.md`, `.gitignore`, `test-plan.md`, CLI manifest — none in `src/` or `supabase/`)
**Branch**: main
**Repository**: MealMate

## Research Question

Ground §2 risk #3 of `context/foundation/test-plan.md` in the current code so `/10x-plan` can design Phase 2 tests (integration on API routes + component tests only where logic lives client-side):

- **#3** — a member fills a form (recipe, meal in the plan, daily target) and the save ends in a 500, saves partially, or stores values other than entered, with no readable message; the entered data is lost.
- Prove: invalid form data → 4xx with a message, never a 500; the save is atomic (a bad line rolls back the whole recipe); saved = entered.
- Must challenge: "the validation schema passes = the route handles the form".
- Context to ground: the shape of data each form sends; error translation; the recipe save transaction; how to exercise route handlers in Vitest without e2e and without mocking the DB.

Scope: the five write routes behind the three forms — `POST /api/recipes`, `PUT|DELETE /api/recipes/[id]`, `POST /api/plan/meals`, `POST /api/plan/meals/[id]/remove`, `POST /api/preferences`. Assistant, auth and shopping-list routes are out of scope (risks #5/#6 and Phase 1).

## Summary

1. **Three forms, three transport styles.** Recipe = React island sending `fetch` multipart with a JSON `payload` field, JSON responses ([useRecipeForm.ts:192-204](src/components/hooks/useRecipeForm.ts#L192-L204)). Plan meal = native HTML form POST, 303 redirects with `?error=<key>` ([AddMealView.astro:120-145](src/components/plan/AddMealView.astro#L120-L145), [plan/meals/index.ts](src/pages/api/plan/meals/index.ts)). Daily target = native form with `novalidate`, default-status (302) redirects with `?error=<message text>` ([settings.astro:52](src/pages/settings.astro#L52), [preferences.ts:28-38](src/pages/api/preferences.ts#L28-L38)). Only the recipe form has client-side logic worth a component/unit test; the other two have none.
2. **One confirmed uncaught 500 on the inspected routes:** [preferences.ts:23](src/pages/api/preferences.ts#L23) calls `context.request.formData()` without try/catch, so a signed-in POST with a non-form body (JSON, empty, wrong content type) throws → Astro 500. The same gap was fixed in both plan routes ([plan/meals/index.ts:23-29](src/pages/api/plan/meals/index.ts#L23-L29), [remove.ts:27-33](src/pages/api/plan/meals/[id]/remove.ts#L27-L33)) and is guarded for recipes ([recipe-request.ts:98-103](src/lib/services/recipe-request.ts#L98-L103)). Not reachable from the browser form (it always sends urlencoded), only by a direct request.
3. **Controlled 500s — schema passes, route still fails.** On the recipe routes every DB failure becomes `500 {error:"save_failed"}` with a generic readable message in the form; entered data stays in React state. Two concrete "schema passes, save fails" inputs:
   - a well-formed UUID `ingredientId` not in the catalog → FK violation on `recipe_ingredients.ingredient_id` → 500 (zod only checks `z.uuid`; [recipes-repository.ts:186-191](src/lib/services/recipes-repository.ts#L186-L191), [recipe_library.sql:32](supabase/migrations/20261115120000_recipe_library.sql#L32));
   - `PUT` with `removePhoto=1` when clearing the photo path fails → 500 **after** the recipe was already saved ([recipes/[id].ts:72-79](src/pages/api/recipes/[id].ts#L72-L79)).
   Whether these must become 4xx (first) or are acceptable 500s with a readable message (second) is a planning decision — see Open Questions.
4. **Recipe save is atomic by construction, untested.** `saveRecipe` makes one `supabase.rpc("save_recipe")` call ([recipes-repository.ts:169-193](src/lib/services/recipes-repository.ts#L169-L193)); the plpgsql function inserts/updates the recipe, deletes old lines on edit, inserts new catalog ingredients and all lines, and "any failing check rolls back the whole call" ([recipe_library.sql:196-205](supabase/migrations/20261115120000_recipe_library.sql#L196-L205), body :206-293). No test exercises a rollback, the edit path, P0002, or "old lines intact after a failed edit". Photo upload/path steps run after the RPC and are deliberately non-atomic (201/200 with `warning: "photo_upload_failed"`).
5. **Value fidelity — one silent change found.** The recipe client's `normalizeQuantity` replaces **every** comma with a dot ([recipe-form.ts:75-78](src/lib/services/recipe-form.ts#L75-L78)), so a typed "1,000" becomes "1.000" → stored quantity 1, no error. Otherwise: no rounding or unit conversion at save on any of the three paths; names/steps/newName trimmed (zod + SQL `btrim`); a `newName` matching a catalog name case-insensitively is stored as the catalog's spelling (by design). Servings "1,5" → 1.5 on the plan path (first comma only, [meal-plan.ts:75-92](src/lib/services/meal-plan.ts#L75-L92)); daily target has no comma handling ("2000,5" → "musi być liczbą").
6. **Entered data after an error.** Recipe: kept (state never reset on error, [useRecipeForm.ts:212-229](src/components/hooks/useRecipeForm.ts#L212-L229)). Plan meal: lost — the redirect drops the search `q` and servings resets to 1. Daily target: lost — inputs are re-filled from the **saved** target ([settings.astro:66,84](src/pages/settings.astro#L66)).
7. **No test touches a route handler** (no import of `src/pages/api/**` anywhere in tests). Existing coverage is schema-level unit tests plus `recipes.integration.test.ts` for macros only.
8. **Calling handlers in Vitest is blocked by one import.** Every handler builds its own client via `createClient(context.request.headers, context.cookies)` from [src/lib/supabase.ts](src/lib/supabase.ts), which imports `astro:env/server` (:3); the standalone [vitest.config.ts](vitest.config.ts) cannot resolve it. All service modules on the five routes are free of `astro:*` imports. Handlers need only `{request, locals.user, params, cookies, redirect}` from the APIContext.

## Detailed Findings

### A. Recipe form (create / edit / delete)

**Client** — `RecipeForm.tsx` + `src/components/hooks/useRecipeForm.ts` + pure helpers in `src/lib/services/recipe-form.ts`:
- Mounted with `client:load` on `src/pages/recipes/new.astro:50` and `src/pages/recipes/[id]/edit.astro:91`; `noValidate`, submit is intercepted ([RecipeForm.tsx:72-78](src/components/recipes/RecipeForm.tsx#L72-L78)).
- Request: multipart `FormData` with `payload = JSON.stringify({name, servings, steps, ingredients:[{ingredientId|newName, quantity, unit}]})`, optional `photo` File, `removePhoto=1` only when no new photo; POST `/api/recipes` or PUT `/api/recipes/<id>` ([useRecipeForm.ts:192-204](src/components/hooks/useRecipeForm.ts#L192-L204); payload shape [recipe-form.ts:45-50,89-107](src/lib/services/recipe-form.ts#L45-L50)). `servings`/`quantity` are sent as strings.
- Pre-send transforms: blank rows dropped; quantity through `normalizeQuantity` (all commas → dots); ingredient text matched against the catalog (trimmed, case-insensitive, `pl` locale) → `{ingredientId}` else `{newName}` ([recipe-form.ts:60-83](src/lib/services/recipe-form.ts#L60-L83)); unit select defaults to `"g"` ([useRecipeForm.ts:57-59](src/components/hooks/useRecipeForm.ts#L57-L59)).
- Client validation runs the same `recipeInputSchema` + `validatePhoto` before fetch ([recipe-form.ts:110-129](src/lib/services/recipe-form.ts#L110-L129)).
- Server error display: 400 `{error:"validation", issues}` → `issuesToFieldErrors` maps `ingredients.<i>` to rows by sent index ([recipe-form.ts:155-182](src/lib/services/recipe-form.ts#L155-L182)); other statuses → `saveErrorMessage(status)` with texts for 401/404/503 and a generic "Nie udało się zapisać przepisu. Spróbuj ponownie." for everything else incl. 500 ([recipe-form.ts:197-208](src/lib/services/recipe-form.ts#L197-L208)); network error → `NETWORK_ERROR_MESSAGE`; non-JSON body tolerated via `.json().catch(() => null)` ([useRecipeForm.ts:205](src/components/hooks/useRecipeForm.ts#L205)).
- Navigation only on `response.ok` (`window.location.assign`, :212-217) — on any error the typed state stays.
- Caveat: blank-row index mapping — rows dropped before send shift indices; `issuesToFieldErrors` maps by *sent* index (worker-reported; covered by unit tests in `recipe-form.test.ts` per the worker, not re-verified here).

**Server — `src/pages/api/recipes/index.ts` (POST)**: 401 `unauthorized` (:15-17) → 503 `not_configured` (:20-22) → `readRecipeForm` → 400 (:24-27) → `saveRecipe` in try/catch → 500 `save_failed` + `console.error` (:30-36) → photo failure → 201 `{id, warning}` (:38-42) → 201 `{id}`.

**Server — `src/pages/api/recipes/[id].ts`**:
- PUT (:25-84): non-UUID id → 404 (:31-34); 401; 503; 400; inside one try: `getRecipePhotoPath` null → 404, then `saveRecipe`; `RecipeNotFoundError` → 404, else 500 `save_failed` (:47-62). New photo upload failure → 200 `{id, warning}` (:64-68). `removePhoto` + `setRecipePhotoPath` failure → **500 after a successful save** (:72-79, verified).
- DELETE (:87-118): 401 / 404 / 500 `delete_failed` / 204; photo removal best-effort.

**Parsing — `src/lib/services/recipe-request.ts`**: every parse problem → 400 `{error:"validation", issues:[{path, message}]}` (:108-110): non-multipart content type incl. JSON (:93-96); `formData()` throw caught (:98-103); missing/empty/non-JSON/non-object `payload` (:28-34, :48-55); zod issues → dotted paths (:56-63); photo as non-empty string → 400, zero-byte file = no photo (:69-83).

**Schema — `src/lib/services/recipes.ts:56-107`**: name trim 1..120; servings via `numberField` → int 1..50; steps trim ≤5000 default ""; 1..50 lines; each line `ingredientId` (uuid) XOR `newName` (trim 1..80), quantity >0 and ≤100000, unit in enum. `numberField` maps `""` → missing, otherwise `Number(trimmed)` ([recipes.ts:38-46](src/lib/services/recipes.ts#L38-L46), verified) — accepts `"1e3"`, `"0x10"`; does **not** convert commas, so `"1,5"` sent directly to the API → NaN → 400.

**Inputs that pass the schema but fail in the DB** (inspected set; worker-reported, FK path verified via repository error mapping):
- unknown-but-valid UUID `ingredientId` → FK violation → `throw new Error("Failed to save recipe…")` ([recipes-repository.ts:186-191](src/lib/services/recipes-repository.ts#L186-L191)) → 500;
- `\u0000` in name/steps/newName — inferred (Postgres text/jsonb rejects NUL), **not verified**;
- any future drift between zod limits and SQL checks (today zod is equal or stricter; zod counts UTF-16 units vs SQL code points).
Not errors: duplicate recipe names (no unique constraint), the same ingredient on two lines, a unit without a conversion (flagged only at macro time, Phase 1 risk #2).

### B. Recipe save atomicity

- One RPC per save ([recipes-repository.ts:186](src/lib/services/recipes-repository.ts#L186)); P0002 → `RecipeNotFoundError` only when `recipeId !== null` (:188-191).
- `save_recipe` (`supabase/migrations/20261115120000_recipe_library.sql:206-293`, `security invoker`): create → INSERT with `btrim(p_name)` (:231-234); edit → UPDATE + `updated_at=now()` (:236-242), raise P0002 if no row (:244-246), `delete from recipe_ingredients` (:248); per line in array order: object + XOR check (:254-264), `new_name` → `insert into ingredients … on conflict (lower(name)) do nothing` + lookup (:268-278), insert line with `quantity::numeric`, `unit::measure_unit`, position = ordinality (:281-288).
- Inference (plpgsql + one PostgREST request = one transaction): an exception on line N rolls back the recipe insert/update, the old-line deletion and any new catalog ingredients; on edit the previous recipe and lines remain. **No test proves this today.**
- Constraints relevant to a rollback test: `recipes` name length 1..120, servings 1..50, steps ≤5000 (:16-18); `quantity > 0 and <= 100000` (:33); `unique (recipe_id, position)` (:37); ingredient name length 1..80 (:130-131); `unique lower(name)` ([ingredient_catalog.sql:22](supabase/migrations/20261111120000_ingredient_catalog.sql#L22)); member ingredient insert policy requires null nutrition and `created_by = auth.uid()` (:134-144). Because zod mirrors these, the practical way to trigger an in-function failure *through the route* is the unknown-UUID FK path; through `saveRecipe` directly a test can pass values zod would reject.
- Later migrations (`20261115130000_meal_plan.sql`, `20261115140000_shopping_list.sql`) do not redefine `save_recipe` and add no trigger on `recipe_ingredients`; the only `recipes` trigger is BEFORE DELETE (worker-reported).

### C. Plan meal (add / remove)

- Client: native form, no JS. Add: hidden `date`, hidden `recipeId`, `servings` `type=number min=0.5 max=20 step=0.5 required`, default 1, no `novalidate` → the browser blocks out-of-range/off-step values ([AddMealView.astro:120-145](src/components/plan/AddMealView.astro#L120-L145)). Remove: hidden `date` ([PlanMealItem.astro:41-50](src/components/plan/PlanMealItem.astro#L41-L50)).
- Error display: `?error=<key>` → `planErrorMessage` ([meal-plan.ts:210-228](src/lib/services/meal-plan.ts#L210-L228)); unknown keys render nothing; alert on the add page, notice on the day page; `/plan?error=` forwards known keys only ([plan/index.astro:11-14](src/pages/plan/index.astro#L11-L14)).
- `POST /api/plan/meals` ([index.ts](src/pages/api/plan/meals/index.ts)): 401 (:14-16), 503 (:18-21), `formData()` throw → 303 `/plan?error=invalid` (:23-29, verified), bad `date` via `isPlanDate` → `invalid` (:30-33), zod fail → 303 `/plan/{date}/add?error=invalid_servings|invalid` (:37-45), `PlanRecipeNotFoundError` → `recipe_not_found` (:50-51), other errors → `console.error` + `save_failed` (:53-55), success → 303 `/plan/{date}?added=1` (:58).
- `addMealToPlan` ([meal-plan-repository.ts:105-123](src/lib/services/meal-plan-repository.ts#L105-L123)) first selects the recipe under RLS; missing and foreign recipe both → `PlanRecipeNotFoundError` (deliberately indistinguishable).
- `POST /api/plan/meals/[id]/remove` ([remove.ts](src/pages/api/plan/meals/[id]/remove.ts)): 401/503 (:18-25); `formData()` throw → `remove_failed` (:27-33); invalid `date` → return path falls back to `/plan` (:12-14, no open redirect); DB error → `remove_failed` (:41-44); 0 rows deleted → `not_found` (:46-48). `removeMealFromPlan` returns false for a malformed id before querying (repository :126-137).
- Schema [meal-plan.ts:75-92](src/lib/services/meal-plan.ts#L75-L92): `recipeId` uuid; servings: trim, first `,` → `.`, `""` → missing, `Number()`, 0.5..20, multiple of 0.5. DB mirrors it: `numeric(3,1)` with check `>=0.5, <=20, servings*2 = trunc(servings*2)` ([meal_plan.sql:58-59](supabase/migrations/20261115130000_meal_plan.sql#L58-L59)). RLS insert requires own recipe (:82-94); no update policy by design (:47); **no unique constraint → a double submit adds the meal twice**.
- No uncaught 500 path found in either plan route (inspected: both handlers and the two repository functions).

### D. Daily target (`/settings` → `POST /api/preferences`)

- Client: native form with `novalidate` ([settings.astro:52](src/pages/settings.astro#L52)) — the server is the only validation. Fields `kcalTarget`, `mealsPerDay`. Error display: `?error=` carries the full message text, rendered escaped (:29-30, :48-50) — any text can be injected via a crafted link (no XSS). Inputs re-filled from the saved target, not from what was typed (:66, :84).
- Route ([preferences.ts](src/pages/api/preferences.ts), verified): 401 (:14-16); 503 (:18-21); **unguarded `formData()` (:23)**; zod fail → redirect `/settings?error=<first issue message>` (:28-30); save error → redirect "Nie udało się zapisać celu" without logging (:32-36); success → `/settings?saved=1` (:38). Redirects use Astro's default status (302 per framework default; not run-verified), unlike the 303s of the plan routes.
- Schema [daily-targets.ts:34-69](src/lib/services/daily-targets.ts#L34-L69): trim, `""` → missing, `Number()`, integer; kcal 800..6000, meals 1..8; no comma normalisation.
- Save `saveTargetFromToday` ([daily-targets-repository.ts:39-61](src/lib/services/daily-targets-repository.ts#L39-L61)): upsert `onConflict: "user_id,effective_from"` with `effective_from = todayInAppTimeZone()` (Europe/Warsaw); `user_id` filled by column default. DB: kcal check 800..6000, meals 1..8, unique `(user_id, effective_from)`, RLS select/insert/update own-only, no delete ([daily_targets.sql:11-39](supabase/migrations/20261112100000_daily_targets.sql#L11-L39)). A second save on the same day overwrites that day's row only.

### E. Exercising route handlers in tests

- Handler needs from APIContext (all five routes): `locals.user` (only `.id` and truthiness used), `request`, `cookies`, plus `params` (`[id]` routes) and `redirect` (plan, preferences). None use `url`, `site` or `clientAddress`. `App.Locals` declares only `user` ([env.d.ts:3](src/env.d.ts#L3)).
- Client acquisition: every handler calls `createClient(context.request.headers, context.cookies)`; returns 503 when env is absent. `src/lib/supabase.ts` reads cookies from the `Cookie` header and writes via `cookies.set` only on session refresh (:12-19). Its `astro:env/server` import (:3) is the only runtime `astro:*` import on the five routes' import chains (worker-verified across recipe-request, recipes-repository, recipes, nutrition, unit-conversion, ingredient-catalog, meal-plan(-repository), daily-targets(-repository), `@/types`, `@/db/database.types`).
- Middleware ([middleware.ts:4,18](src/middleware.ts#L4)): sets only `locals.user`; `PROTECTED_ROUTES` uses `startsWith` on page prefixes, so `/api/*` is never redirected — unauthenticated API calls reach the handler and get JSON 401. In direct-call tests the middleware does not run; the test supplies `locals.user`.
- Options (facts, not a choice):
  - **(a) Direct call** of exported `POST`/`PUT`/`DELETE` with a hand-built context (`redirect` = `(loc, status = 302) => new Response(null, {status, headers: {Location: loc}})`). Needs either `vi.mock("@/lib/supabase", () => ({ createClient: () => signedInClient }))` — real DB via the harness's RLS client, but skips the cookie→session wiring — or a `resolve.alias` for `astro:env/server` to a stub (scoped to the integration project) plus a real `sb-<host>-auth-token` cookie, most simply produced by a test-side `createServerClient` with an in-memory cookie jar after `signInWithPassword`. The stub would need the URL/key at module load, while `inject()` works only inside test workers.
  - **(b) `experimental_AstroContainer`** (astro 7.4.4): supports `routeType: "endpoint"` with `request`, `params`, `locals` and real `cookies`/`redirect` ([node_modules/astro/dist/container/index.d.ts:47-68](node_modules/astro/dist/container/index.d.ts), index.js:319-343). Does **not** solve `astro:env/server` — the same alias/mock is still required. Experimental API.
  - **(c) HTTP against a running server** like [scripts/smoke.mjs](scripts/smoke.mjs) (cookie jar :7-21, `Origin` header :28-29, signup/signin :51-64): fully real, but needs a server whose `SUPABASE_URL` points at local Supabase (the harness's localhost guard cannot check the server's config), server lifecycle around Vitest, and is the closest to e2e.
- Harness ([src/test/integration/](src/test/integration/)): `resolveLocalSupabase()` with `SUPABASE_TEST_*` or `npx supabase status -o env`, localhost guard ([env.ts:18,71-73](src/test/integration/env.ts#L18)); global setup checks seed and `provide("supabase", …)` ([global-setup.ts:57](src/test/integration/global-setup.ts#L57)); `createSignedInClient()` returns `{supabase, userId}` with a fresh sign-up ([supabase.ts:22](src/test/integration/supabase.ts#L22)); `uniqueName`, `seedIngredientIds`.
- Component tooling: none installed (`@testing-library/*`, `jsdom`, `happy-dom` absent); both Vitest projects use `environment: "node"`.
- Versions: astro 7.4.4, @astrojs/cloudflare 14.4.3, @supabase/ssr 0.12.7, @supabase/supabase-js 2.118.0, vitest 5.1.0.

### F. Existing test coverage vs. risk #3

| Area | Covered today | Not covered |
| --- | --- | --- |
| Recipe schema / parsing | `recipes.test.ts`, `recipe-request.test.ts` (content type, payload, photo, dotted paths) | — |
| Recipe client helpers | `recipe-form.test.ts` (matcher, comma, blank rows, `issuesToFieldErrors`, `saveErrorMessage`) | hook/fetch/state-kept-on-error; "1,000" → 1 |
| Recipe DB | `recipes.integration.test.ts` (create + macros, ingredient insert RLS :160) | edit path, P0002, rollback on bad line, stored = entered, newName reuse |
| Plan meal | `meal-plan.test.ts:77-145` schema; `addMealToPlan` as setup in `shopping-list.integration.test.ts:66-68` | `addMealToPlan` error paths, `removeMealFromPlan`, DB check |
| Daily target | `daily-targets.test.ts:50-105` schema + date helpers | any DB test, upsert overwrite, failed save keeps previous |
| Route handlers (all five) | none | status/redirect mapping, `formData` guards, `preferences.ts:23` |

## Code References

- `src/pages/api/preferences.ts:23` — unguarded `formData()` (open 500 path)
- `src/pages/api/plan/meals/index.ts:23-29`, `src/pages/api/plan/meals/[id]/remove.ts:27-33` — guarded `formData()` (pattern to copy)
- `src/lib/services/recipe-request.ts:93-110` — recipe form parsing → 400 issues
- `src/pages/api/recipes/index.ts:24-42` — POST status mapping
- `src/pages/api/recipes/[id].ts:47-62,72-79` — PUT status mapping; 500 after successful save
- `src/lib/services/recipes-repository.ts:169-193` — single RPC, error mapping
- `supabase/migrations/20261115120000_recipe_library.sql:196-293` — `save_recipe` atomic function
- `src/lib/services/recipe-form.ts:75-78` — `normalizeQuantity` replaces all commas
- `src/lib/services/recipes.ts:38-46,56-107` — `numberField`, recipe schema
- `src/lib/services/meal-plan.ts:75-92,210-228` — plan schema, error keys
- `src/lib/services/meal-plan-repository.ts:105-137` — add/remove
- `src/lib/services/daily-targets.ts:34-69`, `daily-targets-repository.ts:39-61` — target schema, upsert
- `src/lib/supabase.ts:3` — `astro:env/server` import (Vitest blocker)
- `src/components/hooks/useRecipeForm.ts:192-229` — submit, error handling, state kept
- `src/test/integration/supabase.ts:22` — `createSignedInClient`

## Architecture Insights

- **Two error contracts.** JSON island routes (recipes) return 400 `{error:"validation", issues}` / 500 `{error:"save_failed"}` and the client maps them; form routes (plan, preferences) always redirect and encode the error in the query string. Route tests must assert per contract: status + JSON body for recipes; status (303 vs 302) + `Location` (path + `error` key/text) for form routes.
- **Validation is duplicated by design** (zod mirrors SQL checks; recipe client runs the server schema). This is why schema-level tests look complete while route behaviour is untested — the gaps live at the boundaries: parsing guards, DB-only constraints (FK, RLS), post-save side effects (photo) and client-side normalisation.
- **RLS makes "not found" and "not yours" indistinguishable** on recipes and plan entries (P0002 / `PlanRecipeNotFoundError` / 0 rows). Data-isolation assertions belong to Phase 3 (risk #4); Phase 2 can rely on the "not found" branch with a missing id.
- **Repositories accept an injected `SupabaseClient<Database>`** and are `astro:*`-free, so DB-level tests (rollback, stored = entered) do not need the route at all; only status/redirect mapping and parsing guards need the handler.

## Historical Context (from prior changes)

- `context/archive/2026-11-15-day-meal-plan-with-targets/reviews/impl-review.md:60-70` — F2 "500 when parsing the form": **supported, fixed** for plan routes (commit 8eb5654). Its note at :67 "`preferences.ts` has the same gap, predates this change, out of scope": **still holds** at `preferences.ts:23` (last touched in 06af0f8, the original feature commit).
- `context/archive/2026-11-11-daily-targets-preferences/plan.md` — test-plan cites it as "luka wciąż otwarta". **Partial**: the plan itself lists no open gap (all progress `[x]`); the open gap that matches is the unguarded `formData()` above, recorded in the later review, not in this plan.
- `context/archive/2026-11-15-testing-critical-path-numbers/` — Phase 1 built the integration harness and §6.2 cookbook reused here; it explicitly kept route handlers out of scope.

## Related Research

- `context/archive/2026-11-15-testing-critical-path-numbers/research.md` — Phase 1 (risks #1, #2): harness design, `save_recipe` from the macros angle, seed fixture.

## Open Questions

Decisions for `/10x-plan` (product/test-design choices, not missing evidence):

1. **Unknown-but-valid ingredient UUID → 500.** Treat as a defect to fix (map FK violation `23503` to a 400 issue on `ingredients.<i>.ingredientId`) with a test, or pin current behaviour (readable generic message, data kept) as a characterisation test? Unreachable from the UI unless the catalog changes between page load and submit.
2. **`preferences.ts:23` unguarded `formData()`** — fix in this phase (copy the plan-route guard) with a regression test, or record as a failing/skipped test? The risk response says "never a 500".
3. **"1,000" → 1** silent change in `normalizeQuantity` — fix, or pin as a characterisation test (PRD/locale decision: is "," ever a thousands separator for this audience?).
4. **PUT + `removePhoto` failure → 500 after save** — acceptable (recipe saved, message says "nie udało się zapisać") or should return 200 with a warning like the upload path? Testing it requires forcing a storage/update failure; may not be worth the cost.
5. **Entered data lost on plan and settings errors** — in scope for Phase 2 (risk text says "wpisane dane przepadają") or accepted v1 UX? Settings could re-fill from query/flash; plan add could carry `servings`/`q` through the redirect.
6. **Harness approach** — (a) `vi.mock("@/lib/supabase")` returning the harness client (cheapest, skips cookie wiring) vs. `astro:env/server` alias + real cookie vs. Container API. Evidence is in §E; choice is cost × signal.
7. **Component test for `useRecipeForm`** (state kept on error, server issue → row mapping) — needs new tooling (jsdom/happy-dom + Testing Library). The pure helpers are already unit-tested; is the hook glue worth the new dependency, given §4 "component: only when form logic lives client-side"?
8. **Double submit adds a meal twice** (no unique constraint, no idempotency) — out of risk #3's wording ("saves values different from those entered"), probably note-only.

Unverified inferences (low impact): NUL character → 500; Astro default redirect 302; Astro `checkOrigin` affecting option (c).
