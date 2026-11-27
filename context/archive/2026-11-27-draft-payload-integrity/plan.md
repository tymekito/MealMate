# Draft Payload Integrity Implementation Plan

## Overview

Once the member has seen a draft's summary, the draft must not change, and its status may only move forward. Today the owner can rewrite `payload`, `summary`, `action` and `status` of their own `assistant_drafts` row through REST, so an edited but still-valid payload is executed by `add_recipe` while the card shows the old summary; an `applied` draft can be reset to `pending` and run again; a draft stuck in `applying` is never recovered. This plan closes those gaps with a database trigger (decision: DB trigger, no signed integrity), stores the schema-validated payload instead of the raw model input, and marks a stale `applying` draft as `failed`.

## Current State Analysis

- **No column protection.** `assistant_drafts` insert/update policies check only `user_id = auth.uid()` (`supabase/migrations/20261111200000_assistant_drafts_and_usage.sql:47-58`); there is no trigger. The Phase 3 characterization tests pin the consequences (`src/lib/assistant/drafts.integration.test.ts`, describe "characterization (pins current behaviour…)").
- **`payload` is the model's raw input, not the validated value.** `proposeDraft` validates `toolUse.input` with the action schema but stores `toolUse.input` (`src/lib/assistant/chat.ts:76`; comment at `:20`). `addRecipeInputSchema` is a plain `z.object` (`src/lib/assistant/add-recipe.ts:36`), so unknown keys are stripped when parsing but survive in the stored payload.
- **`summary` is generated at proposal time from live data** (catalog, duplicate-name check, macros: `add-recipe.ts:179-209`), so recomputing it at approval and comparing would flag legitimate catalog changes. The invariant to protect is "the payload that executes is the payload the summary was built from".
- **Execution already re-validates the stored payload** (`src/lib/assistant/drafts.ts:59-64`) and claims the draft atomically (`repository.ts:16-28`); drafts are created through the member's own session (`repository.ts:42-47`), so only the database can enforce immutability.
- **`applying` has no timestamp and nobody leaves it** after a crash between claim and result; `execute` is not idempotent (`saveRecipe` creates a new recipe on retry). The UI loads drafts with `GET /api/assistant/drafts`, which lists only `pending` drafts (`src/components/hooks/useAssistantChat.ts:102`, `repository.ts:78-88`), so a stuck `applying` draft is invisible after a reload.
- **Patterns to reuse:** a trigger in a migration (`remember_deleted_recipe_name`, `supabase/migrations/20261115130000_meal_plan.sql:70-90`); column-privilege precedent (`shopping_list_items`, `…140000_shopping_list.sql:102-105`); the draft card already renders `failed` with its error (`src/components/assistant/DraftCard.tsx`).

## Desired End State

A trigger rejects every update that changes `action`, `payload`, `summary`, `user_id` or `created_at`, allows only the status edges `pending→applying`, `pending→rejected`, `applying→applied`, `applying→failed`, and freezes terminal rows (`applied`, `failed`, `rejected`). `updated_at` records the last change. `proposeDraft` stores the parsed payload, so the stored payload is exactly what `summarize` received. A draft in `applying` for more than 5 minutes becomes `failed` with a Polish message when the member next loads drafts, and the card shows it. The Phase 3 characterization tests about tampering are rewritten as requirements; `npm run test:integration`, `npm test`, `npm run lint` and `npx astro check` are green, and each protection is proven by a deliberate regression.

### Key Discoveries:

- `chat.ts:76` stores `toolUse.input`; `add-recipe.ts:36` strips unknown keys on parse, so the stored payload can differ from the validated one.
- The member's own session creates drafts, so the guard must be in the database; a trigger covers REST and app paths alike.
- `GET /api/assistant/drafts` returns only `pending` drafts, so recovery has to run inside that request and return the drafts it just failed.
- The existing rest-isolation case for `assistant_drafts` uses `ownPatch: { summary: "edited by owner" }` (`src/test/isolation/rest-isolation.integration.test.ts:331`), which the trigger will refuse and must be rewritten as a legal change.

## What We're NOT Doing

- No signed or hashed integrity (HMAC with a server secret, or a payload hash column): decided against; a member can still insert a crafted draft for themselves via REST, which is equivalent to adding that recipe through the form.
- No pending-only insert policy and no size cap on `payload`/`summary`: the "no size cap" characterization test stays pinned as current behaviour.
- No automatic retry of a stuck `applying` draft (it could create a duplicate recipe), no change to the approve flow's claim/execute/finish sequence, no change to what `add_recipe` does.
- No UI change (the card already renders `failed` and its error), no change to the roadmap (no item tracks this change), no backport of the deferred test-plan §2 corrections.
- No push of the migration to the hosted Supabase project from this plan; that is a manual, outward-facing step (Phase 3).

## Implementation Approach

Database first, because the trigger closes the live gap by itself and is independently verifiable: a migration adds `updated_at` and the guard trigger, and the existing tampering characterization tests (and the one rest-isolation patch) become requirements in the same phase so the suite stays green. Phase 2 then changes the application: store the validated payload (with a documented idempotent-schema contract), and add the stale-`applying` sweep to `GET /api/assistant/drafts`. Phase 3 records the new rules in the test-plan cookbook, adds the rollout order for the hosted database, and re-runs the whole gate stack with a mutation check per protection.

## Critical Implementation Details

- **Deploy order is load-bearing.** The sweep filters on `updated_at`; if the Phase 2 code reaches the hosted app before the migration reaches the hosted database, `GET /api/assistant/drafts` fails and the chat UI breaks. Migration first, code second.
- **Sweep versus a slow approval.** If a sweep fails a draft while its `execute` is still running, the final `applying→applied` update finds no `applying` row and `approveDraft` throws (existing behaviour at `drafts.ts:84-86`). A 5-minute threshold makes this practically unreachable for a request that normally finishes in seconds; do not shorten it.
- **Trigger sets `updated_at` itself.** A client cannot backdate it through REST; tests that need a stale draft pass a future cutoff to the sweep instead of editing the column.

## Phase 1: Database guard

### Overview

Adds the guard trigger and `updated_at`, regenerates types, and rewrites the tampering tests as requirements. Closes the live `add_recipe` gap at the database level.

### Changes Required:

#### 1. Guard migration

**File**: `supabase/migrations/20261127220000_assistant_draft_guard.sql` (new)

**Intent**: Make a draft immutable after creation and its status one-way, enforced for every client including direct REST; record when a draft last changed so a stuck `applying` draft can be recognised.

**Contract**: adds `updated_at timestamptz not null default now()` to `public.assistant_drafts`. Adds `public.assistant_drafts_guard()` (`returns trigger`, `security invoker`, `set search_path = ''`) and a `BEFORE UPDATE … FOR EACH ROW` trigger. Rules, each raising `insufficient_privilege` (`42501`) with a readable message: (1) a row whose old status is `applied`, `failed` or `rejected` cannot be updated at all; (2) `action`, `payload`, `summary`, `user_id` and `created_at` cannot change; (3) a status change must be `pending→applying`, `pending→rejected`, `applying→applied` or `applying→failed`; (4) `result_message`, `error` and `decided_at` may change only in the same update that moves the status to a terminal value. The function sets `new.updated_at := now()`. Existing rows are untouched; policies are not changed.

#### 2. Regenerated types

**File**: `src/db/database.types.ts`

**Intent**: Pick up the new column so the app and tests type-check against it.

**Contract**: regenerate with `npm run db:types` against the local database after `npx supabase db reset` (requires `npx supabase start`); the diff should only add `updated_at` to the `assistant_drafts` row/insert/update types.

#### 3. Tampering tests become requirements

**File**: `src/lib/assistant/drafts.integration.test.ts`

**Intent**: Replace the four characterization tests that pinned tampering (invalid payload edit, valid payload edit, `applied→pending` reset) with requirement tests, and keep every other test untouched.

**Contract**: a new describe "draft integrity (database guard)": the owner's REST update of `payload`, `summary`, `action` or `user_id` is refused with `42501` and the row is unchanged (full-row snapshot); `applied`, `failed` and `rejected` rows cannot be moved to `pending` or changed in any column; `pending→applied` and `pending→failed` through REST are refused (execution cannot be skipped); a positive control proves legal edges still work (the owner can reject a pending draft through REST; a normal approval still ends `applied`) and that `updated_at` advances on each change; after a refused tamper, approval still executes the original payload exactly once. The "owner forces `applying`" test stays unchanged in this phase (Phase 2 rewrites it). The "no size cap" and "loose-schema extra key" characterization tests stay as they are.

#### 4. Isolation test adapts to the trigger

**File**: `src/test/isolation/rest-isolation.integration.test.ts`

**Intent**: Keep the `assistant_drafts` owner-control case meaningful now that editing `summary` is refused.

**Contract**: change the `assistant_drafts` entry's `ownPatch` from `{ summary: "edited by owner" }` to a legal change (a `pending→rejected` update with `decided_at`); the foreign-patch, delete and insert cases are unchanged because B's updates match 0 rows and inserts are not guarded. Update the header wording that mentions editing a draft's summary.

### Success Criteria:

#### Automated Verification:

- Migration applies on a clean database: `npx supabase db reset`
- Types regenerated with only the `updated_at` addition: `npm run db:types`
- Draft integration tests pass: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts`
- Isolation tests pass: `npm run test:integration -- src/test/isolation/rest-isolation.integration.test.ts`
- Full integration suite passes: `npm run test:integration`
- Unit suite passes: `npm test`
- Lint and type check pass: `npm run lint` and `npx astro check`

#### Manual Verification:

- Mutation check: temporarily drop the trigger locally (or let the function allow a `summary` change) via psql, confirm the new requirement tests go red, restore with `npx supabase db reset`, confirm green.
- Read the migration once: every error is `42501` with a message a person can act on, and the allowed status edges match the list above.

**Implementation Note**: After this phase and its automated verification, pause for manual confirmation before Phase 2.

---

## Phase 2: Validated payload and `applying` recovery

### Overview

Makes the stored payload exactly what the summary was built from, and gives a stuck `applying` draft a clean end state the member can see.

### Changes Required:

#### 1. Store the validated payload

**File**: `src/lib/assistant/chat.ts`

**Intent**: Persist the schema-parsed value instead of the raw model input, so unknown keys never reach the stored payload.

**Contract**: `proposeDraft` passes `parsed.data` as `payload` to `createDraft`; the doc comment on `CreateDraftInput.payload` (`chat.ts:20`) changes to "the schema-validated action input, exactly what `summarize` received".

#### 2. Idempotent input schemas

**File**: `src/lib/assistant/actions.ts`, `src/lib/assistant/add-recipe.test.ts`

**Intent**: Storing the parsed value is only safe if parsing it again gives the same value, because approval re-validates the stored payload.

**Contract**: the `inputSchema` doc comment in `AssistantAction` states the rule: `parse(parse(x))` must equal `parse(x)` (no transform that changes the shape). A unit test in `add-recipe.test.ts` asserts it for representative `add_recipe` inputs (with and without optional fields, with an unknown key that gets stripped); new actions copy that test.

#### 3. Stale `applying` sweep

**File**: `src/lib/assistant/drafts.ts`, `src/lib/assistant/repository.ts`, `src/pages/api/assistant/drafts/index.ts`

**Intent**: Turn a draft stuck in `applying` into a visible `failed` card without retrying it.

**Contract**: `DraftStore` gains `expireStale(before: string, update: <the failed DraftTransition>): Promise<DraftRow[]>`, implemented in the repository as `update(update).eq("status","applying").lt("updated_at", before).select()`. `drafts.ts` exports `STALE_APPLYING_MS = 5 * 60 * 1000` and `expireStaleApplying(store, now = new Date()): Promise<AssistantDraftDTO[]>`, which fails drafts in `applying` since before `now - STALE_APPLYING_MS` with `error` = "Zapis został przerwany, więc nie wiadomo, czy przepis trafił do biblioteki. Sprawdź swoje przepisy i poproś asystenta ponownie." and `decided_at = now`, and never runs an action. `GET /api/assistant/drafts` runs the sweep, then lists pending drafts, and returns the pending drafts followed by the drafts it just failed (the DTO's `status` makes the card show "Nie udało się zapisać").

#### 4. Tests

**File**: `src/lib/assistant/drafts.test.ts`, `src/lib/assistant/chat.test.ts`, `src/lib/assistant/drafts.integration.test.ts`, `src/test/api/assistant-drafts.integration.test.ts`

**Intent**: Prove both behaviours at the cheapest layer that can fail, then end to end.

**Contract**: unit (`drafts.test.ts`, in-memory store gets `expireStale`): only `applying` rows older than the cutoff are failed; fresh `applying`, `pending` and terminal rows are untouched; the returned DTOs are `failed` with the message; no action runs. Unit (`chat.test.ts`): `createDraft` receives the parsed payload without unknown keys. Integration (`drafts.integration.test.ts`): the loose-schema characterization test becomes "the extra key is not stored; payload and summary describe the same input"; the "forced `applying` is never recovered" test becomes recovery — the owner moves a draft `pending→applying` through REST (a legal edge), a sweep with a future cutoff fails it with the message, `execute` is not called, no recipe exists, a second approval is `not_pending`; a fresh `applying` draft is not touched by a sweep with the real clock; B's sweep leaves A's draft alone. Integration (`assistant-drafts.integration.test.ts`): `GET /api/assistant/drafts` as A returns its pending drafts and, with the app clock advanced past the threshold (fake timers around the call only), the stale `applying` draft as `failed`; B's list does not contain it.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm test`
- Draft integration tests pass: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts`
- Route integration tests pass: `npm run test:integration -- src/test/api/assistant-drafts.integration.test.ts`
- Full integration suite passes: `npm run test:integration`
- Lint and type check pass: `npm run lint` and `npx astro check`

#### Manual Verification:

- Mutation checks, each reverted afterwards: make `proposeDraft` store `toolUse.input` again (the extra-key test goes red); make `expireStaleApplying` return without updating (the recovery tests go red); drop the `status = 'applying'` filter in `expireStale` (the fresh/pending/terminal tests go red).
- In the running app (`npm run dev`), approve a draft normally, reload the chat, and confirm nothing about a normal draft changed.

---

## Phase 3: Documentation and rollout

### Overview

Records the new rules for the next test author, states the rollout order for the hosted database, and re-runs the whole gate stack.

### Changes Required:

#### 1. Test-plan cookbook

**File**: `context/foundation/test-plan.md`

**Intent**: Replace the "pinned gap" with the guarantees that now hold, and keep the one behaviour still pinned (no size cap).

**Contract**: §6.5 rules gain the integrity requirements (immutable content, one-way status, terminal rows frozen, validated payload, stale-`applying` sweep) and the note that characterization tests remain only for what is still current behaviour (size cap); §6.6 gets a short note for this change that closes the Phase 3 follow-up bullet (what shipped, the residual: a member can still insert a crafted draft for themselves, and the deferred decisions: no HMAC, no insert-pending policy, no size cap); the earlier Phase 3 "pinned gap" and "follow-up due" wording is updated to point at this change.

#### 2. Rollout note

**File**: `context/changes/draft-payload-integrity/plan.md` (this file, Migration Notes)

**Intent**: Make the deploy order explicit so the app is never ahead of the database.

**Contract**: see Migration Notes; no file other than the plan changes for the rollout, and nothing is pushed to the hosted project by this plan.

### Success Criteria:

#### Automated Verification:

- Full integration suite passes: `npm run test:integration`
- Unit suite passes: `npm test`
- Lint and type check pass: `npm run lint` and `npx astro check`
- Prettier check on the edited markdown: `npx prettier --check context/foundation/test-plan.md`

#### Manual Verification:

- test-plan §6.5/§6.6 read correctly to someone who has not seen this change, and no statement still claims the registry is empty or the payload gap is open.
- Before deploying the app: apply the migration to the hosted Supabase project (`npx supabase db push`, done by you) and confirm the trigger exists (`select tgname from pg_trigger where tgrelid = 'public.assistant_drafts'::regclass and not tgisinternal`).
- After deploying: a normal draft approval and a chat reload work on the hosted app.

---

## Testing Strategy

### Unit Tests:

- Idempotent `add_recipe` input schema; `proposeDraft` stores the parsed payload; the stale sweep against an in-memory store (what is expired, what is not, no action runs).

### Integration Tests:

- Trigger requirements against the real database (immutability, one-way status, frozen terminal rows, legal edges still work); recovery of a stale `applying` draft and its visibility through `GET /api/assistant/drafts`; the isolation case adapted to the trigger.

### Manual Testing Steps:

1. Per phase, run the listed mutation check, see the named tests go red, restore, see green.
2. Before the hosted deploy, apply and verify the migration; after it, approve one draft and reload the chat.

## Performance Considerations

One trigger per draft update (a handful of row comparisons) and one extra update-by-filter per `GET /api/assistant/drafts`, both on a table that holds a few rows per member; the `(user_id, status)` index already supports the status filter.

## Migration Notes

New migration `20261127220000_assistant_draft_guard.sql`: additive (`updated_at` with a default) plus a trigger; existing rows keep working and get `updated_at = now()` at migration time, so any draft currently stuck in `applying` is swept five minutes after the first `GET`. **Order: migration to the hosted project first, then deploy the app code**; local order: `npx supabase db reset`, then `npm run db:types`. No rollback script: dropping the trigger and the column restores the old behaviour, and nothing else depends on them.

## References

- Related research: none for this change; Phase 3 research of `testing-data-isolation-and-draft-approval` (`context/archive/2026-11-27-testing-data-isolation-and-draft-approval/research.md` §3) and its review report document the gap.
- Pinned behaviour being replaced: `src/lib/assistant/drafts.integration.test.ts` (describe "characterization…"), `context/foundation/test-plan.md` §6.6 Phase 3.
- Patterns: `supabase/migrations/20261115130000_meal_plan.sql:70-90` (trigger), `…140000_shopping_list.sql:102-105` (column privileges).

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Database guard

#### Automated

- [x] 1.1 Migration applies on a clean database: `npx supabase db reset` — 74d9858
- [x] 1.2 Types regenerated with only the `updated_at` addition: `npm run db:types` — 74d9858
- [x] 1.3 Draft integration tests pass: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts` — 74d9858
- [x] 1.4 Isolation tests pass: `npm run test:integration -- src/test/isolation/rest-isolation.integration.test.ts` — 74d9858
- [x] 1.5 Full integration suite passes: `npm run test:integration` — 74d9858
- [x] 1.6 Unit suite passes: `npm test` — 74d9858
- [x] 1.7 Lint and type check pass: `npm run lint` and `npx astro check` — 74d9858

#### Manual

- [x] 1.8 Mutation check: drop the trigger locally (or let the function allow a `summary` change), confirm the requirement tests go red, restore with `npx supabase db reset`, confirm green — 74d9858
- [x] 1.9 Read the migration once: every error is `42501` with an actionable message and the allowed status edges match the plan — 74d9858

### Phase 2: Validated payload and `applying` recovery

#### Automated

- [x] 2.1 Unit tests pass: `npm test` — 21acbc0
- [x] 2.2 Draft integration tests pass: `npm run test:integration -- src/lib/assistant/drafts.integration.test.ts` — 21acbc0
- [x] 2.3 Route integration tests pass: `npm run test:integration -- src/test/api/assistant-drafts.integration.test.ts` — 21acbc0
- [x] 2.4 Full integration suite passes: `npm run test:integration` — 21acbc0
- [x] 2.5 Lint and type check pass: `npm run lint` and `npx astro check` — 21acbc0

#### Manual

- [x] 2.6 Mutation checks reverted afterwards: store `toolUse.input` again, make `expireStaleApplying` a no-op, drop the `status = 'applying'` filter; each turns its named tests red — 21acbc0
- [x] 2.7 In `npm run dev`, approve a draft normally and reload the chat; nothing about a normal draft changed — 21acbc0

### Phase 3: Documentation and rollout

#### Automated

- [x] 3.1 Full integration suite passes: `npm run test:integration` — 4951cc2
- [x] 3.2 Unit suite passes: `npm test` — 4951cc2
- [x] 3.3 Lint and type check pass: `npm run lint` and `npx astro check` — 4951cc2
- [x] 3.4 Prettier check on the edited markdown: `npx prettier --check context/foundation/test-plan.md` — 4951cc2

#### Manual

- [x] 3.5 test-plan §6.5/§6.6 read correctly to someone new and no statement still claims the registry is empty or the payload gap is open — 4951cc2
- [x] 3.6 Before deploying the app: apply the migration to the hosted Supabase project and confirm the trigger exists — 93ca676
- [x] 3.7 After deploying: a normal draft approval and a chat reload work on the hosted app — 93ca676
