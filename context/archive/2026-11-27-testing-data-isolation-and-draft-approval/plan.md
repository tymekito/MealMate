# Data Isolation and Draft Approval Tests Implementation Plan

## Overview

Rollout Phase 3 of `context/foundation/test-plan.md` (Risks #4 and #5). Adds integration tests against the real local Supabase that prove (a) user B cannot read, edit or delete user A's recipes, plan entries, shopping lists, drafts or photos — through the API handlers and directly through the database REST layer, with anonymous access as one case among many — and (b) the assistant draft lifecycle writes nothing without approval, writes once under double and concurrent approval, writes exactly what the stored draft says, and is isolated per user. **No production code changes.** The owner's ability to tamper with a draft is pinned by characterization tests; the missing guard is recorded as a follow-up.

## Current State Analysis

- **Isolation is RLS-only.** Every user-owned table has RLS and own-row policies for `authenticated`; no policy names `anon`; FK ownership is checked inside the policies; `shopping_list_items` has an `update (checked)` column grant. The app never filters by `user_id`, so only a two-user test can catch a policy regression (`research.md` §1–§2).
- **Zero existing coverage.** No integration test uses a second user, a foreign id, `anon`, storage or an RPC as another user; "not found" tests use random UUIDs or double deletes of the caller's own rows. `PATCH /api/shopping-list/items/[id]` has no test at all.
- **Draft state machine is real, write path is not.** `assistantActions = []` (`src/lib/assistant/registry.ts:7`). The claim is a conditional `UPDATE … WHERE status = 'pending' … RETURNING` (`src/lib/assistant/repository.ts:16-28`); approval re-validates the stored payload and executes the parsed stored payload (`src/lib/assistant/drafts.ts:59,64`); only in-memory unit tests exist (`drafts.test.ts`).
- **Known gaps (pinned, not fixed here):** no payload hash or immutability; `assistant_drafts` insert/update policies have no column limits (`supabase/migrations/20261111200000_assistant_drafts_and_usage.sql:47-58`); no recovery from `applying`; payload stored raw while summary derives from parsed data (`src/lib/assistant/chat.ts:64-66`).
- **Harness:** `createSignedInClient()` signs up one user per call (`src/test/integration/supabase.ts:22-39`); route tests mock `@/lib/supabase` through a `vi.hoisted` holder and call real handlers via `routeContext` (`src/test/integration/route-context.ts`; pattern in `src/test/api/plan-meals.integration.test.ts`). Local sign-up limit is 30 per 5 min (`supabase/config.toml:191`), email confirmations are off (`:210`).

## Desired End State

Five new integration test files plus a small harness extension, all green under `npm run test:integration`, each proven non-vacuous by a deliberate regression (mutation check). `context/foundation/test-plan.md` §6.4 and §6.5 hold the cookbook patterns, §6.6 holds the Phase 3 notes (including the pinned payload gap), and the §3 Phase 3 row is complete. Verified by: full integration run green, `npm test`, `npm run lint`, `npx astro check`, and the per-phase mutation checks failing when the protection is removed.

### Key Discoveries:

- A foreign id is indistinguishable from a nonexistent id on every inspected id-taking route; JSON routes answer 404, the two plan form routes answer `303 …?error=not_found|recipe_not_found` (`src/pages/api/plan/meals/[id]/remove.ts:35,46-47`), so assertions use `redirectTarget()` there.
- PostgREST answers UPDATE/DELETE on RLS-hidden rows with success and 0 rows, not an error — tests must assert database state read back through A's client (no service-role client exists in `src/` or the harness).
- `approve.ts` imports the empty production registry (`src/pages/api/assistant/drafts/[id]/approve.ts:4`), so a route-level successful approval needs the registry module mocked.
- `approveDraft` accepts injected `actions` (`ApproveDraftDeps.actions`, `drafts.ts:23-27`) and `runAssistantTurn` accepts an injected `createMessage` (`chat.ts`), so the draft lifecycle needs no production change.

## What We're NOT Doing

- No production code, migration, `db:types` or policy changes — including the payload/status guard on `assistant_drafts` (recorded as a follow-up; see Phase 4 and 6).
- No `ai_usage` cost-inflation test or cost-limit behaviour (Phase 4 / Risk #6 of the test plan).
- No service-role harness, no middleware/cookie-session wiring test (`npm run smoke` covers auth), no page rendering of the 404 view, no GraphQL or S3-protocol endpoint tests, no e2e or component tests.
- No real model calls and no LLM-as-judge (nothing here is non-deterministic; AI-native guidance: none used — checked 2026-11-27).
- No backport of the research corrections into `test-plan.md` §2 (deferred to `/10x-test-plan --refresh`); §6/§3 only.
- No CI gate for integration tests (test-plan §5: Phase 4).

## Implementation Approach

Order by cost × signal: the database/REST layer first (cheapest, catches the worst regression — a dropped or loosened policy — without any app code), then the API handlers, then storage (first live use of the Storage API, so isolated in its own file), then the draft lifecycle at repository level, then the route level, then docs. Every test follows the same shape: **A creates data → positive control proves the query works for A → B attempts the operation → assertion on B's result _and_ on A's data read back through A's client**. Expected outcomes are derived from the policies and PRD access rules, not from a run; where runtime behaviour is unobserved (0-row outcomes, Storage on foreign paths, Postgres error codes) the first green run is the observation and the assertion is tightened to what was seen, noted in the file header.

Files, using existing conventions (§6.2/§6.3): REST and storage tests in `src/test/isolation/`, route tests in `src/test/api/` (never under `src/pages/`), the draft repository test colocated at `src/lib/assistant/drafts.integration.test.ts`. One file = two users (two sign-ups); five files + 7 existing sign-up sources stay under the 30-per-5-min limit (17 per full run).

## Phase 1: Two-user harness and database-layer isolation

### Overview

Extends the harness for two users and anonymous access, then proves at the PostgREST/RPC layer that B cannot touch A's rows on any user-owned table. Risk #4, DB layer (highest signal, no app code involved).

### Changes Required:

#### 1. Harness helpers

**File**: `src/test/integration/supabase.ts` (and the header comments of `src/test/integration/route-context.ts`)

**Intent**: Let one test file create two independent signed-in users and an unauthenticated client, and relax the "one user per file" note to "up to two".

**Contract**: `createUserPair(): Promise<{ a: { supabase, userId }, b: { supabase, userId } }>` (two `createSignedInClient()` calls) and `createAnonClient(): SupabaseClient<Database>` (anon key, `persistSession:false`, no sign-in, same localhost-only environment guard).

#### 2. REST/RPC isolation test

**File**: `src/test/isolation/rest-isolation.integration.test.ts`

**Intent**: For each user-owned table, create A's rows (through A's client and the existing repositories: `saveRecipe`, `addMealToPlan`, `createShoppingList`, daily target, a draft insert) and B's own rows, then attempt the cross-user operations as B and read A's state back through A.

**Contract**: parameterized by table (`recipes`, `recipe_ingredients`, `meal_plan_entries`, `shopping_lists`, `shopping_list_items`, `daily_targets`, `assistant_drafts`, `ai_usage`). Per table: positive control (A selects own row by id), B select by id and by `.eq("user_id", A)` → empty; B update (including `user_id`/`status` fields) and B delete → 0 rows and A's row unchanged; B insert with `user_id = A` → error; FK-to-foreign-parent inserts (`recipe_ingredients` into A's recipe, `meal_plan_entries` pointing at A's recipe, `shopping_list_items` with A's `list_id`) and "move my own line/item to A's parent" updates → error; `upsert` with A's id as B → no change; `save_recipe` with A's recipe id as B → `P0002` and A's recipe unchanged; `replace_shopping_list` as B leaves A's list; B updating own `shopping_list_items.amounts`/`list_id` → permission denied while `checked` still works; anonymous client → select returns empty, insert/update/RPCs fail. Shared catalog (`ingredients`, `unit_conversions`) is asserted readable by B and not writable (no update/delete), as the intended exception.

### Success Criteria:

#### Automated Verification:

- Local stack ready: `npx supabase start` then `npx supabase db reset`
- New file passes: `npm run test:integration -- src/test/isolation/rest-isolation.integration.test.ts`
- Existing integration suite still passes: `npm run test:integration`
- Lint passes: `npm run lint`

#### Manual Verification:

- Mutation check: temporarily drop one policy locally (e.g. `recipes_update_authenticated`, or loosen `meal_plan_entries_insert_authenticated`'s recipe-ownership clause) via psql on the local DB, run the file, confirm the matching test fails, then restore with `npx supabase db reset` and confirm green.
- Spot-read the test names: each states table × operation × expected outcome.

**Implementation Note**: After this phase and automated verification pass, pause for manual confirmation of the mutation check before Phase 2.

---

## Phase 2: API route isolation

### Overview

Calls the real route handlers as B with A's ids and proves the response contract and that A's data is untouched. Risk #4, API layer.

### Changes Required:

#### 1. Route isolation test

**File**: `src/test/api/isolation.integration.test.ts`

**Intent**: Cover every id-taking mutation route and the page read logic with a foreign id, reusing the `holder`/`routeContext` pattern and switching `holder.client` and `userId` between A and B per call.

**Contract**: fixtures created through A (recipe, plan entry on a unique 2045 date, shopping list with items). Cases, each with a positive control as A and A-readback after: `PUT /api/recipes/[id]` as B → `404 {error:"not_found"}` and A's recipe unchanged; `DELETE /api/recipes/[id]` as B → 404 (not 204) and A's recipe still exists; `POST /api/plan/meals` with A's `recipeId` as B → `303` with `error=recipe_not_found`, no entry created; `POST /api/plan/meals/[id]/remove` with A's entry id as B → `303` `error=not_found`, entry still in A's plan; `PATCH /api/shopping-list/items/[id]` with A's item id as B → `404 {error:"not_found"}`, A's `checked` unchanged (first test of this route, including A's own successful tick as control); `getRecipe(B, A.recipeId)` → `null` (the logic behind the recipe pages); foreign and nonexistent ids give the identical response (no existence oracle); B's `GET`-equivalent reads of own list/plan/target contain none of A's rows; one unauthenticated (`userId` undefined) → `401` case. Validation-order note: foreign id with a valid body is the isolation case; invalid-body-first behaviour is not asserted as isolation.

### Success Criteria:

#### Automated Verification:

- New file passes: `npm run test:integration -- src/test/api/isolation.integration.test.ts`
- Full integration suite passes: `npm run test:integration`
- Lint passes: `npm run lint`

#### Manual Verification:

- Mutation check: temporarily make `deleteRecipe` report success regardless of the row count (or drop the recipes delete policy locally), confirm the DELETE case fails, then revert.

---

## Phase 3: Storage isolation

### Overview

Exercises the `recipe-photos` bucket policies and the free-text `photo_path` column. Isolated in its own file because it is the first live use of the Storage API in the test suite. Risk #4, photo bucket.

### Changes Required:

#### 1. Storage isolation test

**File**: `src/test/isolation/storage-isolation.integration.test.ts`

**Intent**: Upload a small valid image as A under `<A>/<recipe>/<file>` and show B cannot read, list, sign, overwrite or remove it, and that B pointing own `recipes.photo_path` at A's path yields no access.

**Contract**: positive control — A downloads and signs its own object. As B: `download`, `list` on `<A>/…`, `createSignedUrl`, `upload` to `<A>/…`, `update`, `remove` → denied/empty, and A's object still downloadable with identical bytes afterwards. B sets own recipe `photo_path = "<A>/…"`, then `signRecipePhotoUrls`/`removeRecipePhotos` (the app's helpers) → no URL and A's object intact. A key containing `..` from B's folder (`<B>/../<A>/x`) must not overwrite A's object. Anonymous client: list and upload denied. Bucket limits (5 MB, mime allow-list) are Storage-API behaviour and not asserted here.

### Success Criteria:

#### Automated Verification:

- New file passes: `npm run test:integration -- src/test/isolation/storage-isolation.integration.test.ts`
- Full integration suite passes: `npm run test:integration`
- Lint passes: `npm run lint`

#### Manual Verification:

- Mutation check: temporarily replace the `recipe_photos_select_authenticated` folder predicate with `bucket_id = 'recipe-photos'` locally; confirm B's download/list cases fail; restore with `npx supabase db reset`.
- If Storage behaves differently from the research reading (e.g. list returns an error instead of empty), tighten assertions to the observed behaviour and note it in the file header.

---

## Phase 4: Draft lifecycle on the real database

### Overview

Tests the draft/approval state machine against the real `assistant_drafts` table with a **test-only action** whose `execute` creates a real recipe, so "the database changed" is directly observable. Risk #5.

### Changes Required:

#### 1. Draft lifecycle integration test

**File**: `src/lib/assistant/drafts.integration.test.ts`

**Intent**: Drive `runAssistantTurn` (scripted `createMessage`), `createAssistantRepository(supabase).drafts` and `approveDraft`/`rejectDraft` with real Supabase and an injected test action; assert on database state, not on the return value alone.

**Contract**: test action `create_test_recipe` (strict zod schema: unique `name`, `servings`), `summarize` → text containing name and servings, `execute` → `saveRecipe` as the approving user. Cases:

- _No write without approval:_ a scripted model `tool_use` creates a draft via real `createDraft`; draft is `pending`, zero recipes with that name; after `rejectDraft` → `rejected`, still zero; reject after approve → `not_pending`.
- _Saved = shown:_ after approval exactly one recipe exists; its name/servings equal the stored payload and the values embedded in the stored summary; draft is `applied` with `result_message`.
- _Once:_ sequential second approval → `{ok:false, reason:"not_pending"}`, still one recipe; concurrent `Promise.all` of 5 approvals → exactly one `{ok:true}`, four `not_pending`, exactly one recipe.
- _Model inputs that are not the perfect draft:_ invalid input, unknown tool name, truncated (`stop_reason:"max_tokens"`) call → no draft row and no recipe; a loose-schema action receiving extra keys → pinned: raw payload stored with the extra key while the summary uses parsed data (characterization); oversized summary/payload recorded as pinned (no cap).
- _Failure handling:_ `execute` throwing → `failed` with `error`, no recipe, second approval `not_pending` (no retry).
- _Cross-user:_ B's `approveDraft`/`rejectDraft` on A's draft → `not_found` with A's draft still `pending` and no recipe; B's `listPendingDrafts` excludes A's draft; B's REST select/update of A's draft touches nothing.
- _Characterization — owner tampering (labelled "pins current behaviour, not a requirement; see follow-up"):_ owner edits `payload` to an invalid shape → approve → `failed`, `execute` not called, no recipe; owner edits `payload` to another _valid_ value → executes with the tampered payload while the summary is stale; owner resets `applied → pending` via REST → second execution creates a second recipe; draft forced to `applying` → approve returns `not_pending` (no recovery).

### Success Criteria:

#### Automated Verification:

- New file passes: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts`
- Unit suite unchanged and green: `npm test`
- Full integration suite passes: `npm run test:integration`
- Lint passes: `npm run lint`

#### Manual Verification:

- Mutation checks, each reverted afterwards: remove `.eq("status", from)` in `src/lib/assistant/repository.ts` → the concurrent/double-approval tests fail; make `runAction` skip the `inputSchema.safeParse` → the invalid-tampered-payload case fails; make `proposeDraft` call `execute` → the no-write-without-approval case fails.
- Confirm the characterization tests are visibly labelled so a future fix of the gap updates them deliberately.

**Implementation Note**: The tampering cases pin the current behaviour. If implementation shows the tests contradict the research reading (e.g. REST update of `status` is rejected), keep the observed behaviour, update the header comment, and adjust the follow-up note in Phase 6.

---

## Phase 5: Draft approve/reject routes

### Overview

Exercises the real `approve`/`reject`/list route handlers end to end (route → repository → RLS → claim SQL). Risk #5, route layer.

### Changes Required:

#### 1. Route test with a mocked registry

**File**: `src/test/api/assistant-drafts.integration.test.ts`

**Intent**: Call `POST /api/assistant/drafts/[id]/approve`, `…/reject` and `GET /api/assistant/drafts` with the real handlers; replace only `@/lib/supabase` (client holder) and `@/lib/assistant/registry` (one test-only action writing a real recipe).

**Contract**: `vi.mock("@/lib/assistant/registry", …)` returns `assistantActions` containing the test action and `findAction`. Cases: unauthenticated → `401 {error:"unauthorized"}`; non-UUID id → `404 {error:"not_found"}`; foreign draft id as B → `404` and A's draft still `pending`, no recipe; first approval as A → `200` JSON with `status:"applied"` and the recipe exists (read back); second approval → `409 {error:"not_pending"}`, still one recipe; reject then approve → `409`; approve then reject → `409`; response body never contains the payload; `GET /api/assistant/drafts` as A lists only A's pending drafts.

### Success Criteria:

#### Automated Verification:

- New file passes: `npm run test:integration -- src/test/api/assistant-drafts.integration.test.ts`
- Full integration suite passes: `npm run test:integration`
- Lint passes: `npm run lint`

#### Manual Verification:

- Mutation check: change the `409`/`404` mapping in `approve.ts:35` (or return 200 for `not_pending`) locally, confirm the double-approval case fails, then revert.

---

## Phase 6: Cookbook patterns and status

### Overview

Records the shipped patterns so the next test author reuses them, and closes the rollout row.

### Changes Required:

#### 1. Test plan cookbook

**File**: `context/foundation/test-plan.md`

**Intent**: Fill §6.4 and §6.5 (replacing "TBD"), add the Phase 3 note under §6.6, and mark the §3 Phase 3 row complete. Leave §1–§2 untouched.

**Contract**: §6.4 — location (`src/test/isolation/`, `src/test/api/isolation…`), helpers (`createUserPair`, `createAnonClient`), the "A creates → positive control → B attempts → A-readback" shape, rules (assert state not status; 0-row outcomes; forged `user_id` → error; per-file two sign-ups and the 30-per-5-min budget), reference tests. §6.5 — location, test-action pattern (`ApproveDraftDeps.actions` injection; `vi.mock` of the registry for route tests), the scratch write via `saveRecipe`, the concurrency pattern, rules (never only a perfect model draft; assert DB state). §6.6 Phase 3 — the 303-vs-404 contract, observed runtime behaviours confirmed or corrected, **the pinned changed-payload gap with the follow-up (immutability trigger or column grants on `assistant_drafts`, hash/version, recovery from `applying`) to revisit when S-05 registers the first real action**, out-of-scope list (ai_usage inflation → Phase 4, middleware/cookies → smoke).

### Success Criteria:

#### Automated Verification:

- Full integration suite passes: `npm run test:integration`
- Unit suite passes: `npm test`
- Lint and type check pass: `npm run lint` and `npx astro check`
- Prettier check on the edited markdown: `npx prettier --check context/foundation/test-plan.md`

#### Manual Verification:

- A reader unfamiliar with the change can add a new isolation test from §6.4 alone.
- The §3 Phase 3 row status is `complete` and the pinned-gap follow-up is visible in §6.6.

---

## Testing Strategy

### Unit Tests:

- None added; existing `drafts.test.ts`/`chat.test.ts` stay as they are (in-memory store tests are not isolation evidence).

### Integration Tests:

- Phases 1–5 as above; each phase has a mutation check proving the tests fail when the protection is removed.

### Manual Testing Steps:

1. Run the per-phase mutation check (drop/loosen the named policy or guard locally), see the named test fail, restore, see it pass.
2. After Phase 3, re-read the Storage assertions against what the first live run actually returned.

## Performance Considerations

The full integration run adds 10 sign-ups (5 files × 2 users) to the 7 existing sources: 17 of the 30 allowed per 5 minutes per IP. Concurrent-approval tests use 5 parallel calls only.

## Migration Notes

None — no schema or data changes. Test users and rows stay in the local DB until `npx supabase db reset`.

## Addendum (post-implementation, recorded from `reviews/impl-review.md` F6)

Edits to `context/foundation/test-plan.md` beyond the Phase 6 contract ("mark the §3 Phase 3 row complete; leave §1–§2 untouched"):

- §3 Phase 2 row: `change opened` → `complete` with the archive path (`context/archive/2026-11-15-testing-forms-and-api-routes/`). This was a pre-existing uncommitted edit; the archive folder exists, so it is accurate. Accepted explicitly at the Phase 6 commit. Prettier also re-padded the whole §3 table.
- §6.2: one line now allows two users per file for isolation and draft tests (the old "one user per file" rule would have contradicted §6.4/§6.5).
- §6.4 and §6.5: added mutation-check recipes (with the note that SELECT, UPDATE and DELETE must be loosened together).
- §6.6 Phase 3 note: extra bullets for the `astro check` Blob/Uint8Array gotcha, the sign-up budget, `ingredients.created_by` visibility and the deferred §2 corrections.
- After the review: §6.4 anon/catalog bullet and the §6.6 sign-up budget corrected (review F1, F2); §6.4 helper list now names `TestUser` and `src/test/integration/fixtures.ts` (review F5).

Test-code changes made after the review (see `reviews/impl-review.md`, F3–F5, F7–F9), beyond the phase contracts: new `src/test/integration/fixtures.ts` (`saveEggRecipe`, `draftRow`, `recipesNamed`) and an exported `TestUser` type in `src/test/integration/supabase.ts`; the catalog test attacks an ingredient it created itself; brittle assertions loosened to the property that matters; extra in-test positive controls; header comments trimmed. Open follow-ups: the scripted-model helpers duplicated from `chat.test.ts`, and the two `asUser` variants.

## References

- Related research: `context/changes/testing-data-isolation-and-draft-approval/research.md`
- Test plan: `context/foundation/test-plan.md` (§2 Risk #4/#5, §6.2, §6.3)
- Pattern to follow: `src/test/api/plan-meals.integration.test.ts`, `src/test/integration/route-context.ts`
- Policies under test: `supabase/migrations/20261115120000_recipe_library.sql`, `…20261115130000_meal_plan.sql`, `…20261115140000_shopping_list.sql`, `…20261112100000_daily_targets.sql`, `…20261111200000_assistant_drafts_and_usage.sql`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Two-user harness and database-layer isolation

#### Automated

- [x] 1.1 Local stack ready: `npx supabase start` then `npx supabase db reset` — fcd10b1
- [x] 1.2 New file passes: `npm run test:integration -- src/test/isolation/rest-isolation.integration.test.ts` — fcd10b1
- [x] 1.3 Existing integration suite still passes: `npm run test:integration` — fcd10b1
- [x] 1.4 Lint passes: `npm run lint` — fcd10b1

#### Manual

- [x] 1.5 Mutation check: temporarily drop one policy locally, confirm the matching test fails, restore with `npx supabase db reset`, confirm green — fcd10b1
- [x] 1.6 Spot-read the test names: each states table × operation × expected outcome — fcd10b1

### Phase 2: API route isolation

#### Automated

- [x] 2.1 New file passes: `npm run test:integration -- src/test/api/isolation.integration.test.ts` — a2d7647
- [x] 2.2 Full integration suite passes: `npm run test:integration` — a2d7647
- [x] 2.3 Lint passes: `npm run lint` — a2d7647

#### Manual

- [x] 2.4 Mutation check: make `deleteRecipe` report success regardless of the row count (or drop the recipes delete policy locally), confirm the DELETE case fails, then revert — a2d7647

### Phase 3: Storage isolation

#### Automated

- [x] 3.1 New file passes: `npm run test:integration -- src/test/isolation/storage-isolation.integration.test.ts` — ae7c55f
- [x] 3.2 Full integration suite passes: `npm run test:integration` — ae7c55f
- [x] 3.3 Lint passes: `npm run lint` — ae7c55f

#### Manual

- [x] 3.4 Mutation check: loosen the `recipe_photos_select_authenticated` folder predicate locally, confirm B's download/list cases fail, restore with `npx supabase db reset` — ae7c55f
- [x] 3.5 Re-read Storage assertions against the first live run and tighten to observed behaviour, noting it in the file header — ae7c55f

### Phase 4: Draft lifecycle on the real database

#### Automated

- [x] 4.1 New file passes: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts` — 5b9badf
- [x] 4.2 Unit suite unchanged and green: `npm test` — 5b9badf
- [x] 4.3 Full integration suite passes: `npm run test:integration` — 5b9badf
- [x] 4.4 Lint passes: `npm run lint` — 5b9badf

#### Manual

- [x] 4.5 Mutation checks reverted afterwards: remove the status guard in `repository.ts`, skip re-validation in `runAction`, make `proposeDraft` call `execute`; each makes its named test fail — 5b9badf
- [x] 4.6 Confirm the characterization tests are visibly labelled as pinned current behaviour — 5b9badf

### Phase 5: Draft approve/reject routes

#### Automated

- [x] 5.1 New file passes: `npm run test:integration -- src/test/api/assistant-drafts.integration.test.ts` — d323b11
- [x] 5.2 Full integration suite passes: `npm run test:integration` — d323b11
- [x] 5.3 Lint passes: `npm run lint` — d323b11

#### Manual

- [x] 5.4 Mutation check: change the 409/404 mapping in `approve.ts` locally, confirm the double-approval case fails, then revert — d323b11

### Phase 6: Cookbook patterns and status

#### Automated

- [x] 6.1 Full integration suite passes: `npm run test:integration` — 38a07c3
- [x] 6.2 Unit suite passes: `npm test` — 38a07c3
- [x] 6.3 Lint and type check pass: `npm run lint` and `npx astro check` — 38a07c3
- [x] 6.4 Prettier check on the edited markdown: `npx prettier --check context/foundation/test-plan.md` — 38a07c3

#### Manual

- [x] 6.5 A reader unfamiliar with the change can add a new isolation test from §6.4 alone — 38a07c3
- [x] 6.6 The §3 Phase 3 row status is `complete` and the pinned-gap follow-up is visible in §6.6 — 38a07c3
