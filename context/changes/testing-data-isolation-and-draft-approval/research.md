---
date: 2026-11-27T19:05:00+01:00
researcher: Tymoteusz Słobodzian
git_commit: b6a83c8704c9cb09411e40549162247b27469e70
branch: chore/agent-hooks-pre-commit
repository: MealMate
topic: "Rollout Phase 3 — data isolation (Risk #4) and draft approval (Risk #5)"
tags: [research, testing, rls, idor, assistant-drafts, supabase, integration-tests]
status: complete
last_updated: 2026-11-27
last_updated_by: Tymoteusz Słobodzian
---

# Research: Rollout Phase 3 — data isolation (#4) and draft approval (#5)

**Date**: 2026-11-27T19:05:00+01:00
**Researcher**: Tymoteusz Słobodzian
**Git Commit**: b6a83c8704c9cb09411e40549162247b27469e70 (working tree has uncommitted edits to `CLAUDE.md`, `context/foundation/test-plan.md`, `supabase/config.toml`; none touches the isolation or draft code inspected here)
**Branch**: chore/agent-hooks-pre-commit
**Repository**: MealMate

## Research Question

Ground rollout Phase 3 of `context/foundation/test-plan.md` (§2 Risk #4 and #5, with their Risk Response Guidance):

- **#4** — prove user B gets 404/no data when reading, editing and deleting user A's recipes, plans and shopping lists, through the API and directly through the database REST layer; challenge "logged in = authorized"; avoid anonymous-only tests.
- **#5** — prove that without approval the database does not change, double approval writes once, the saved result matches the shown draft and a changed payload is rejected; challenge "status 200 = correct write"; avoid a model mock returning a perfect draft as the only case.

For each risk: ground the real failure path in code, verify or correct the response guidance, locate existing tests, name the cheapest useful layer, flag speculative or misleading evidence.

Method: three read-only workers (database layer, API layer, assistant draft lifecycle) plus the parent re-reading the decisive lines (migration policies, `drafts.ts`, `approve.ts`, `remove.ts`, harness). Nothing was executed — no tests, no queries, no local Supabase. All behavioural statements are from static reading of the repo at the commit above.

## Summary

**Risk #4 — no cross-user hole found on the inspected paths; the risk is real as a regression risk, and it is completely untested.**

- Every user-owned table has RLS enabled and own-row policies for `authenticated`; no policy names `anon` (migrations, e.g. `recipe_library.sql:44-120`, `meal_plan.sql:33-61`, `shopping_list.sql:41-100`, `daily_targets.sql:20-39`, `assistant_drafts_and_usage.sql:38-70`). The three RPCs that write user data (`save_recipe`, `replace_shopping_list`) are `security invoker` with `search_path = ''` and EXECUTE limited to `authenticated`.
- Foreign keys, which RLS does not check, have explicit ownership checks in the policies: `meal_plan_entries.recipe_id` (`meal_plan.sql:43-55`), `recipe_ingredients.recipe_id` (`recipe_library.sql:83-92`, `94-109`), `shopping_list_items.list_id` (`shopping_list.sql:73-100`). `shopping_list_items` also has a column-level grant, `update (checked)` only (`shopping_list.sql:104-105`).
- The application never filters by `user_id`: for the inspected repositories and routes, isolation rests **entirely** on RLS applied to the cookie-session client. A policy regression would therefore not be caught by anything in the app — only by a two-user test.
- For a foreign id, the inspected id-taking endpoints behave identically to a nonexistent id (no existence oracle): recipes (page 404, `PUT`/`DELETE` → `404 {error:"not_found"}`), shopping item `PATCH` → `404`. **Mismatch with the plan's "404" wording:** the two plan form routes (`POST /api/plan/meals`, `POST /api/plan/meals/[id]/remove`) answer `303` with `?error=recipe_not_found` / `?error=not_found`, not HTTP 404.
- **Existing coverage:** zero. No integration test creates a second user, uses a foreign id, hits storage, calls an RPC as another user, or tests `anon`. Existing "not found" tests use a random UUID or a double delete of the caller's own row.

**Risk #5 — the state machine is sound, but there is no real write path to protect yet, and "changed payload is rejected" is not implemented.**

- `assistantActions` is an empty array (`src/lib/assistant/registry.ts:7`). With an empty registry no chat turn exposes tools, so in production no draft can be created and no action can execute. The roadmap items that add the first actions (S-05–S-08) are not built.
- What does exist and is worth testing against a real database: `assistant_drafts` with status enum `pending|applying|applied|rejected|failed` (`assistant_drafts_and_usage.sql:5-18`), the atomic claim `UPDATE … WHERE id = $1 AND status = 'pending' … RETURNING` (`repository.ts:16-28`), `approveDraft`/`rejectDraft` (`drafts.ts:76-99`), the approve/reject routes (`approve.ts:10-38`) and RLS on drafts.
- Approval takes the payload from the **stored row**, never from the request (`approve.ts` reads no body; `drafts.ts:59,64`). It re-validates with the action's zod schema before executing; invalid → `failed` without calling `execute` (`drafts.ts:59-62`). Double approval: second call → `409 {error:"not_pending"}`; foreign or unknown id → `404 {error:"not_found"}` (`approve.ts:34-36`, `drafts.ts:48-50`). These are unit-tested only against an in-memory store (`drafts.test.ts:77-83`).
- **Gap A (plan wording vs code):** nothing rejects a "changed payload". There is no payload hash or version. If the stored row is edited between creation and approval (possible by the owner through PostgREST, see Gap B) and the new payload is still schema-valid, it is executed; the `summary` shown to the user is a stale free-text snapshot (`chat.ts:64-66` stores `toolUse.input` raw and `summarize(parsed.data)`).
- **Gap B (DB level):** the `assistant_drafts` insert/update policies check only `user_id = auth.uid()` (`assistant_drafts_and_usage.sql:47-58`) — no column limit, no trigger. The owner can insert a draft with any `action`/`payload`/`status`, or reset `applied` → `pending`, via REST. This is a self-attack, not cross-user, but it breaks "applied exactly once" and "saved = shown" at the database level.
- **Gap C:** exactly-once covers the claim, not the side effect: no transaction around `execute` + final transition (`drafts.ts:82-87`); a crash leaves the draft in `applying` forever, and a failed final transition throws (500).

**Consequence for the plan:** #4 can be fully tested now. #5 can be tested now only at the draft/state-machine/route/RLS level using a **test-registered action** injected through `ApproveDraftDeps.actions`; "saved result matches the shown draft" has to be defined against a test action's own write, and "changed payload is rejected" needs a product decision (pin current behaviour vs. add a guard).

## Detailed Findings

### 1. Database layer (Risk #4)

**Policy inventory** (all `to authenticated`; none for `anon`; anchors are migration `file:line`):

| Table | SELECT | INSERT (WITH CHECK) | UPDATE | DELETE |
|---|---|---|---|---|
| `recipes` | own (`recipe_library:47`) | own (`:53`) | own, USING+CHECK (`:59`) | own (`:66`) |
| `recipe_ingredients` | parent recipe owned (`:72`) | same `exists` (`:83`) | same, USING+CHECK (`:94`) | same (`:111`) |
| `meal_plan_entries` | own (`meal_plan:35`) | own + `recipe_id` must be own recipe (`:43-55`) | **no policy** | own (`:57`) |
| `shopping_lists` | own (`shopping_list:44`) | own (`:50`) | **no policy** | own (`:56`) |
| `shopping_list_items` | list owned (`:62`) | list owned (`:73`) | list owned + column grant `checked` only (`:85-105`) | **no policy** (cascade) |
| `daily_targets` | own (`daily_targets:22`) | own (`:28`) | own (`:34`) | **no policy** |
| `assistant_drafts` | own (`assistant_drafts_and_usage:41`) | own (`:47`) | own, USING+CHECK (`:53`) | **no policy** |
| `ai_usage` | own (`:60`) | own (`:66`) | **no policy** | **no policy** |
| `ingredients`, `unit_conversions` (shared catalog) | `using (true)` (`ingredient_catalog:48-58`) | `ingredients`: nutrition columns null and `created_by = auth.uid()` (`recipe_library:134-144`) | none | none |
| `storage.objects`, bucket `recipe-photos` | first folder = `auth.uid()` (`recipe_library:155`) | same (`:164`) | same (`:173`) | same (`:186`) |

- Where "no policy" appears, RLS denies the verb, but PostgREST returns success with **0 rows affected** rather than an error for UPDATE/DELETE on RLS-hidden rows (stated by the workers from PostgREST behaviour and relied on by the code's `.select()` row-count checks; not observed live). A test must therefore assert **database state**, not just the response.
- **Functions:** `save_recipe` (`recipe_library.sql:206-296`) — `security invoker`, `search_path ''`, foreign `p_recipe_id` → the `UPDATE` matches 0 rows → `raise … P0002` (`:236-246`), same as a nonexistent id. `replace_shopping_list` (`shopping_list.sql:116-153`) — `security invoker`, `delete … where user_id = auth.uid()`. `ai_cost_this_month()` (`assistant_drafts_and_usage.sql:74-87`) is `security definer` and returns one cross-user aggregate, by design (global spend limit). Trigger function `remember_deleted_recipe_name` (`meal_plan.sql:70-85`) is `security definer`, EXECUTE revoked from `authenticated`; it only fires on `BEFORE DELETE` of a recipe the caller already owns.
- **No views** exist (no `create view` in `supabase/migrations/`; `Views` empty in `src/db/database.types.ts`). No service-role client in `src/` (worker grep).
- **Config:** `enable_signup = true` (`supabase/config.toml:170`), `enable_anonymous_sign_ins = false` (`:172`), `[auth.email] enable_confirmations = false` (`:210`) — a second test user can be created instantly. `sign_in_sign_ups = 30` (`:191`; limit 30 per 5 min per IP per `test-plan.md` §6.6).
- **Weak spots worth characterising (none is a cross-user read/write):**
  1. `recipes.photo_path` is free text with full-column update; the owner can point it at `<A_id>/…`. App code signs/removes photos with the caller's RLS client (`recipes-repository.ts`), so storage policy should deny it — **to be tested, not confirmed**.
  2. `ai_usage` insert has only `cost_usd >= 0` (`assistant_drafts_and_usage.sql:26-30`, `:66-70`): a member can insert an arbitrary own cost row that inflates the global `ai_cost_this_month()` — relevant to Phase 4 (#6), not Phase 3; recorded here so Phase 4 research does not rediscover it.
  3. `ingredients.created_by` (user UUID) is readable by all members through `using (true)`. Data-sharing choice, outside the Phase 3 risk.

### 2. API layer (Risk #4)

- **Identity:** `src/middleware.ts:4` lists `PROTECTED_ROUTES` as `/dashboard /chat /settings /recipes /plan /shopping`; matching is by path prefix, so `/api/*` is not covered by middleware. Every inspected API handler checks `locals.user` itself and returns `401 {error:"unauthorized"}` (e.g. `approve.ts:11-14`), then builds its own client from request cookies (`src/lib/supabase.ts`). `locals.user.id` is used to build the photo path; all data access uses the session client.
- **Foreign id behaviour** (workers' reading of handlers and repositories; confirmed for `remove.ts`, `approve.ts`):

| Endpoint | Foreign id result | Same as nonexistent? |
|---|---|---|
| `GET /recipes/[id]`, `/recipes/[id]/edit` | 404 page "nie istnieje albo nie należy do Ciebie" | yes |
| `PUT /api/recipes/[id]` | `404 {error:"not_found"}` (ownership pre-check, then `save_recipe` P0002 as backstop) | yes |
| `DELETE /api/recipes/[id]` | `404 {error:"not_found"}`; `deleted = data !== null` (`recipes-repository.ts:264`) | yes |
| `POST /api/plan/meals` (body `recipeId`) | `303 → …/add?error=recipe_not_found` | yes |
| `POST /api/plan/meals/[id]/remove` | `303 → <day>?error=not_found` (`remove.ts:35,46-47`) | yes |
| `PATCH /api/shopping-list/items/[id]` | `404 {error:"not_found"}` (`updated = data.length > 0`) | yes |
| `POST /api/assistant/drafts/[id]/approve` / `reject` | `404 {error:"not_found"}` (`approve.ts:34-36`) | yes |

- **Plan wording correction:** "user B gets 404" holds as HTTP 404 for recipes, shopping items and drafts; for plan add/remove the observable contract is a `303` + `error` key, asserted through `redirectTarget()` (`src/test/integration/route-context.ts`). Foreign and nonexistent are indistinguishable in every row above.
- **Validation order:** `PUT` recipe and `PATCH` item validate the body before ownership, so a foreign id with an invalid body returns 400 — identical to a nonexistent id, no leak, but a test that sends an invalid body will not reach the ownership check.
- **Defence in depth is absent by construction:** no `.eq("user_id", …)` in `src/lib/services/*-repository.ts` (worker grep). `getCurrentShoppingList` and `getTargetForDate` read without an id or user filter (`shopping-list-repository.ts`, `daily-targets-repository.ts`); if RLS regressed, the latter would silently return someone else's row.
- **Body fields that could reference foreign rows:** `recipeId` in plan add — blocked twice (app lookup + RLS FK check). `user_id` — never read from input. `ingredientId` — points into the intentionally shared catalog. Photo path — built server-side as `<user.id>/<recipeId>/<uuid>.<ext>`, never from input.

### 3. Assistant draft lifecycle (Risk #5)

- **Creation:** `runAssistantTurn` → `proposeDraft` (`chat.ts`): action must exist in the registry, `inputSchema.safeParse(toolUse.input)` (`chat.ts:59`), then `createDraft({ action, payload: toolUse.input, summary: action.summarize(parsed.data) })` (`chat.ts:64-66`). The **raw** model input is stored, the **parsed** data is summarised. `toTools` sends `additionalProperties:false` to the model (`actions.ts:43`), but the server-side check uses the action's own schema; a non-strict schema would strip unknown keys from `parsed.data` while storing them in `payload`.
- **No direct writes from chat:** `chat.ts` never calls `execute`; a model `tool_use` produces only an `assistant_drafts` insert (and `ai_usage`). Verified by unit tests with a faked `createMessage` (`chat.test.ts`, worker-reported).
- **Approval:** (1) 401 without a user, 404 for a non-UUID id (`approve.ts:11-19`); (2) atomic claim `pending → applying` (`drafts.ts:77`, SQL in `repository.ts:16-28`); not claimed → `exists()` decides 404 vs 409 (`drafts.ts:48-50`); (3) `runAction` re-validates the stored payload and runs `execute` with the **parsed stored payload** (`drafts.ts:59,64`); (4) final `applying → applied|failed` (`drafts.ts:83`), throwing if it matches nothing (`:84-86`).
- **Observed unit coverage:** in-memory `DraftStore`; execute-once, second approval → `not_pending`, invalid payload → `failed` w/o execute, unknown action, thrown `execute`, reject paths (`drafts.test.ts`). **Not covered anywhere:** the real SQL claim, RLS on drafts, a concurrent double approval (`Promise.all`), the route layer, or any cross-user draft access. No integration test touches `assistant_drafts` (worker grep of `src/test/**`, `src/**/*.integration.test.ts`).
- **What is testable today:** `createAssistantRepository(supabase).drafts` + `approveDraft`/`rejectDraft` with a test-only action passed via `ApproveDraftDeps.actions` (injectable); the approve/reject route handlers through `routeContext` (note: they import `registry.ts`, whose registry is empty, so route-level tests cannot execute a real action without `vi.mock` of the registry); `runAssistantTurn` with an injected `createMessage` for creation-side cases (malformed, unknown tool, truncated `max_tokens` at `chat.ts:123`, extra keys, oversized payload).

### 4. Existing test harness

- `createSignedInClient()` (`src/test/integration/supabase.ts:22-39`) signs up a fresh user per call, `persistSession:false`, returns `{ supabase, userId }`; documented "call once per test file". Calling it twice in one file is possible (independent sessions).
- Route tests mock `@/lib/supabase` via `vi.hoisted` holder + `vi.mock` (test-plan §6.3); a two-user route test switches `holder.client` and the `userId` passed to `routeContext` per call. This exercises handler logic and RLS, **not** middleware or cookie parsing.
- Integration files today: `harness`, `src/test/api/{recipes,plan-meals,preferences}`, `src/lib/services/{recipes,shopping-list}` — each with exactly one user. `PATCH /api/shopping-list/items/[id]` has no test at all (worker grep).
- App code has no service-role client and the repo has none in the harness, so "A's data is intact" is best asserted by reading back through **A's own client** — no new infrastructure.

## Code References

- `supabase/migrations/20261115120000_recipe_library.sql:44-120` — recipes / recipe_ingredients RLS; `:134-144` catalog insert; `:155-193` photo storage policies; `:206-296` `save_recipe` (invoker, P0002 at `:236-246`).
- `supabase/migrations/20261115130000_meal_plan.sql:33-61` — plan entry policies incl. FK ownership check (`:43-55`); no UPDATE policy.
- `supabase/migrations/20261115140000_shopping_list.sql:41-105` — list/items policies and `update (checked)` column grant; `:116-153` `replace_shopping_list`.
- `supabase/migrations/20261111200000_assistant_drafts_and_usage.sql:5-18,38-87` — drafts table, status enum, own-row policies without column limits, `ai_cost_this_month`.
- `src/lib/assistant/registry.ts:7` — `assistantActions = []`.
- `src/lib/assistant/drafts.ts:48-99` — claim, re-validate, execute, final transition, reject.
- `src/lib/assistant/repository.ts:16-28` — conditional `UPDATE … WHERE status = from … RETURNING`.
- `src/lib/assistant/chat.ts:59-66` — raw `toolUse.input` stored, parsed data summarised; `:123` truncation check.
- `src/pages/api/assistant/drafts/[id]/approve.ts:10-38` — approve route (no request body read; 401/404/409/200).
- `src/pages/api/plan/meals/[id]/remove.ts:28-50` — foreign id → `303 ?error=not_found`.
- `src/pages/api/recipes/[id].ts` — `PUT`/`DELETE` → `notFound()` (lines 22-23, 39, 57-63, 103, 120).
- `src/middleware.ts:4` — `PROTECTED_ROUTES` (no `/api`).
- `src/test/integration/supabase.ts:22-39` — `createSignedInClient`; `src/test/integration/route-context.ts` — `routeContext`, `redirectTarget`.
- `supabase/config.toml:170,172,191,210` — signup on, anonymous off, 30 sign-ups, no email confirmation.

## Architecture Insights

- **RLS-only isolation by design:** repositories take the session client and trust the database; the migrations document the FK-bypass pitfall explicitly (`meal_plan.sql:41-42`). The test must therefore target the database/REST layer, not mock it — a unit test of the repositories proves nothing about isolation.
- **Two contracts for "not yours":** JSON routes return 404, form routes return 303 + error key. A shared two-user assertion helper should accept either shape per route.
- **Draft table is a user-writable state machine:** the guarantees "once" and "as shown" are enforced by app code (conditional update, re-validation), not by the database. This is the layer where a test adds real signal; model mocks are not needed to test it.
- **Injectable seams already exist:** `ApproveDraftDeps.actions`, `runAssistantTurn`'s `createMessage` — enough to test #5 without touching production code.

## Historical Context (from prior changes)

- `context/foundation/test-plan.md` §2 row #4 / #5 and Risk Response Guidance — source of the response intent verified above; §6.4 and §6.5 are "TBD" and are to be filled by this phase.
- `context/foundation/test-plan.md` §6.6 Phase 2 note: "izolacja danych (cudze id) — §3 Phase 3" and photo paths explicitly deferred to this phase — **supported** (still uncovered).
- `context/foundation/test-plan.md` §6.2: one signed-in user per test file; sign-ups limited to 30 per 5 min — **supported** by `supabase.ts:22` and `config.toml:191`; a two-user file consumes two sign-ups.
- Worker-reported: `context/archive/2026-11-11-chat-assistant-scaffold` defers the e2e draft → approve → write test to S-05 and the live checks of draft approval until an API key and a first action exist — **supported** for "no first action yet" (`registry.ts:7`); archive text itself was only grepped, not read in full.
- Worker-reported: roadmap S-05–S-08 are the first features that register actions; status `proposed`/not started — only the table rows were read.

## Related Research

- `context/archive/2026-11-15-testing-forms-and-api-routes/` — route-context harness and `vi.mock` pattern reused here (§6.3).
- `context/archive/2026-11-15-testing-critical-path-numbers/` — integration harness (§6.2).

## Open Questions

1. **Changed payload (Risk #5):** pin the current behaviour (tampered-but-valid payload executes; tampered-invalid → `failed`) with a characterization test, or add a guard (e.g. payload hash/immutability trigger/column grant on `assistant_drafts`)? This is a product/scope decision for `/10x-plan`; research only establishes that rejection does not exist today.
2. **Test action for #5:** since the registry is empty, which test-only action and which observable write should stand for "saved = shown" (a scratch row through the user client, a spy)? The plan should keep the real registry untouched.
3. **Unverified runtime behaviour** (static reading only): PostgREST returns 0 rows (not an error) for UPDATE/DELETE on RLS-hidden rows with no policy; Storage API behaviour for foreign paths and `..` keys; `storage.buckets` visibility; default `anon`/`authenticated` table grants. The two-user tests would be the first live observation — the plan should expect surprises here and assert state, not status.
4. **Route-level approval test:** `approve.ts` imports the empty production registry; to run a successful route-level approval the test must `vi.mock("@/lib/assistant/registry")` — confirm this is acceptable or test only at `approveDraft` level plus 404/409/401 at route level.
5. **Out of scope, recorded for Phase 4:** unbounded own `cost_usd` insert into `ai_usage` inflating the global monthly sum (`assistant_drafts_and_usage.sql:26-30`, `:66-70`).

## Corrections to surface for test-plan §2 (not applied)

Per the test-plan hand-off rule, these are candidates for a backport; nothing in `test-plan.md` was edited by this research.

- **#4 response wording:** "404" is not the contract on plan add/remove (303 + `?error=`); wording could say "404 or the route's not-found redirect, indistinguishable from a nonexistent id".
- **#5 premise:** "zmieniony payload jest odrzucany" and "zapis odpowiada pokazanemu szkicowi" describe behaviour that is not implemented today and, for the real write, cannot be exercised until S-05+ registers an action. The risk is real for the future write path; today only the draft/state-machine/RLS layer is testable.
- **#4 likelihood evidence:** the hot-spot directory `supabase/migrations/` is accurate; no code defect was found, so the risk is "regression without any test", not "known vulnerability".
