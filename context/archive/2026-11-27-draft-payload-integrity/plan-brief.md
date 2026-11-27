# Draft Payload Integrity — Plan Brief

> Full plan: `context/changes/draft-payload-integrity/plan.md`

## What & Why

Once a member has seen an assistant draft's summary, the draft must not change and its status may only move forward. Today the owner can rewrite `payload`, `summary`, `action` and `status` of their own draft through REST, so a still-valid edited payload is executed by `add_recipe` while the card shows the old summary; an `applied` draft can be reset to `pending` and run again; a draft stuck in `applying` is never recovered. PRD FR-021 promises "approve, then save"; this makes the database enforce that what was approved is what runs.

## Starting Point

`assistant_drafts` policies check only `user_id = auth.uid()` and drafts are created through the member's own session, so only the database can enforce immutability. The proposal stores the model's raw input, not the schema-validated value, and `applying` has no timestamp. Phase 3 of the test rollout pinned all of this with characterization tests; S-05 (`add_recipe`) made it a live gap.

## Desired End State

A trigger refuses any change to `action`/`payload`/`summary`/`user_id`/`created_at`, allows only `pending→applying|rejected` and `applying→applied|failed`, and freezes finished drafts. The stored payload is exactly what the summary was built from. A draft stuck in `applying` for 5 minutes shows up as a normal "failed" card with a message to check the recipe library and ask again. The tampering tests are now requirements.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Guarantee level | DB trigger (immutable content, one-way status, terminal rows frozen) | Enforced for every client incl. direct REST; reuses the repo's trigger pattern; no new secret | Plan (user) |
| Signed integrity (HMAC) | Not done | Would also close crafted inserts, but a member only ever crafts a draft for themselves (same as the recipe form) | Plan (user) |
| Stuck `applying` | Stale (> 5 min) → `failed`, no retry | `execute` is not idempotent, a retry could save a duplicate recipe | Plan (user) |
| Where recovery runs | Inside `GET /api/assistant/drafts`, returning the drafts it just failed | That endpoint lists only `pending` drafts, so a stuck draft would otherwise stay invisible | Plan |
| Stored payload | The schema-parsed value, plus an idempotent-schema rule for actions | Today unknown keys survive in the stored payload but not in what the summary saw | Plan (user) |
| Summary vs payload check at approval | Not recomputed | The summary reads live catalog data, so a recompute would flag legitimate changes | Plan |
| Pending-only insert, size cap | Out of scope | Not asked for; the "no size cap" test stays pinned | Plan (user) |
| Rollout | Migration to the hosted DB first, then the app | The sweep filters on the new `updated_at` column | Plan |

## Scope

**In scope:** guard migration (`updated_at` + trigger), regenerated types, tampering tests turned into requirements, validated payload + idempotent-schema contract, stale-`applying` sweep via `GET /api/assistant/drafts`, test-plan §6.5/§6.6 update, hosted-DB rollout note.

**Out of scope:** HMAC/hash integrity, pending-only insert policy, size cap, automatic retry, UI changes, changes to what `add_recipe` does, pushing the migration to the hosted project (manual step).

## Architecture / Approach

A `BEFORE UPDATE` trigger on `assistant_drafts` (security invoker, errors as `42501`) holds the rules, so REST and app paths are treated alike; the app's own transitions are already legal edges. In the app, `proposeDraft` stores `parsed.data`, and `expireStaleApplying` marks drafts older than the threshold as `failed` using the trigger-maintained `updated_at`. Tests: real database for the trigger and the sweep, an in-memory store for the sweep's logic, fake timers only around the route call.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Database guard | Migration, regenerated types, tampering tests as requirements, adapted isolation case | The trigger must not block the app's own legal transitions |
| 2. Validated payload and `applying` recovery | Parsed payload stored, idempotent-schema contract, stale sweep behind the GET route, tests | Sweep racing a slow approval (mitigated by the 5-minute threshold) |
| 3. Documentation and rollout | test-plan cookbook updated, hosted-DB rollout order, full gate stack | App deployed before the migration breaks the draft list |

**Prerequisites:** local Supabase (`npx supabase start`); access to run `npx supabase db push` on the hosted project (manual).
**Estimated effort:** ~3 sessions across 3 phases.

## Open Risks & Assumptions

- A member can still insert a crafted draft for themselves via REST; accepted (no escalation).
- A member can still move their own `applying` draft to `applied` without running anything; harmless self-data, not blocked by the trigger.
- Assumes the `GET /api/assistant/drafts` response can carry `failed` drafts (the DTO and card already support it); verified by the route test.

## Success Criteria (Summary)

- Editing a draft's content or moving a finished draft back through REST is refused, and an approval after a refused tamper still saves the original payload exactly once.
- A stuck `applying` draft becomes a visible `failed` card without a duplicate recipe.
- Full integration, unit, lint and `astro check` runs are green, and each protection fails a named test when removed.
