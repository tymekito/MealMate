# Data Isolation and Draft Approval Tests — Plan Brief

> Full plan: `context/changes/testing-data-isolation-and-draft-approval/plan.md`
> Research: `context/changes/testing-data-isolation-and-draft-approval/research.md`

## What & Why

Rollout Phase 3 of the test plan: prove with integration tests that one member can never read, change or delete another member's recipes, plan, shopping lists, drafts or photos (Risk #4), and that the chat assistant's draft approval writes nothing without approval, writes once, and writes what was stored (Risk #5). Both are High-impact and currently have zero automated coverage.

## Starting Point

Isolation relies entirely on Supabase RLS policies; the app never filters by user. Research found no cross-user hole, but nothing would catch a regression. The draft state machine (atomic claim, re-validation) exists and is unit-tested only with an in-memory store; the action registry is empty, so there is no real assistant write yet. Existing integration tests all use a single user.

## Desired End State

Five new integration test files (plus a two-user/anonymous harness helper) run green against local Supabase, each proven non-vacuous by a deliberate regression. The test-plan cookbook (§6.4, §6.5, §6.6) documents the patterns and the one known gap: a draft's payload is not protected from tampering by its owner.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Test-only scope | No production, migration or policy changes | Keeps Phase 3 like Phases 1–2; the gaps are documented, not fixed | Plan |
| "Changed payload is rejected" | Pin current behaviour with labelled characterization tests; guard recorded as follow-up | Nothing rejects it today and no real action exists to protect yet | Plan (user) |
| Storage (photo bucket) | Included, own test file | It is the last unexercised isolation surface named in test-plan #4 | Plan (user) |
| Route-level approval seam | `vi.mock` the registry with one test action | Exercises the real route, RLS and claim SQL end to end without code changes | Plan (user) |
| Draft write for tests | Test action creating a real recipe via `saveRecipe` | "Database changed / saved = shown" is directly observable, no scratch table needed | Plan |
| Not-found contract | 404 for JSON routes, `303 ?error=` for plan form routes | Matches what the handlers do; foreign and nonexistent ids are identical | Research |
| "Unchanged" check | Read back through A's own client | No service-role client exists; no new infrastructure | Research |
| Anti-vacuity | Positive control per case + per-phase mutation check | An empty result for B proves nothing if the query was wrong | Plan |

## Scope

**In scope:** two-user REST/RPC tests on all user-owned tables; API handler tests with foreign ids; storage bucket tests; draft lifecycle on the real DB (no-write-before-approval, once, concurrent, cross-user, model edge cases); approve/reject route tests; cookbook docs.

**Out of scope:** production guard on `assistant_drafts`; `ai_usage` cost inflation and cost limits (test-plan Phase 4); middleware/cookie wiring; page rendering; GraphQL/S3 endpoints; e2e; CI gate for integration tests; backport into test-plan §2.

## Architecture / Approach

Every test: A creates data → positive control proves the query works for A → B attempts the operation → assert B's result and A's data read back through A. REST/RPC tests use the real RLS clients; route tests call real handlers with a mocked client factory (existing pattern); draft tests inject a test action through the existing `ApproveDraftDeps.actions` and `createMessage` seams. Files sit under `src/test/isolation/`, `src/test/api/`, and next to the drafts code, following test-plan §6.2/§6.3.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Harness + DB-layer isolation | `createUserPair`/`createAnonClient`, all-table REST/RPC/anon/column-grant tests | Unobserved 0-row and error-code behaviour needs tightening on first run |
| 2. API route isolation | Foreign-id tests for recipes, plan (303), shopping item (first PATCH test), 401 | Form routes assert redirects, not 404 |
| 3. Storage isolation | Foreign download/list/sign/upload/update/remove and `photo_path` redirect tests | First live Storage API use; environment quirks |
| 4. Draft lifecycle on real DB | Once/concurrent/cross-user/model-edge tests plus pinned tampering cases | Pinned behaviour may differ from the research reading |
| 5. Draft routes | 401/404/409/200 contract with mocked registry | Mock hides real registry wiring (empty today) |
| 6. Cookbook + status | §6.4, §6.5, §6.6 filled, §3 row complete | None |

**Prerequisites:** Docker + `npx supabase start`/`db reset`; the integration harness from Phases 1–2 of the rollout (done).
**Estimated effort:** ~5–6 sessions across 6 phases.

## Open Risks & Assumptions

- PostgREST 0-row results, Postgres error codes and Storage behaviour on foreign paths are from static reading only; the first live run is the real observation.
- Local sign-up limit: 17 of 30 per 5 minutes per full run — rerunning repeatedly can hit it.
- Pinned characterization tests will need deliberate updates when the follow-up guard (immutability/hash/column grants) lands, expected with S-05.

## Success Criteria (Summary)

- A dropped or loosened policy, a removed status guard, or an action executed before approval makes a named test fail.
- Full `npm run test:integration`, `npm test`, `npm run lint` and `npx astro check` are green.
- The next author can add an isolation or draft test from test-plan §6.4/§6.5 alone.
