# Test Rollout Phase 1 — Critical-Path Numbers — Plan Brief

> Full plan: `context/changes/testing-critical-path-numbers/plan.md`
> Research: `context/changes/testing-critical-path-numbers/research.md`

## What & Why

This change tests test-plan §2 risks #1 and #2:
- **#1:** the shopping list drops or duplicates an ingredient, so the member comes home without a product.
- **#2:** a recipe shows wrong or missing kcal/protein/fat/carbs without an "incomplete" signal.

Expected values are computed by hand from seed.sql and the PRD rules, never captured from the implementation.

## Starting Point

All number logic is pure TS and already has some hand-computed unit tests. No test touches the DB. Five things were checked by hand only: the plan join, the deleted-recipe trigger, the jsonb list snapshot, RLS name-only ingredients, and summaries built from real rows. The Vitest include glob would also pull integration files into `npm test`, which runs in CI without Supabase.

## Desired End State

- `npm test` stays unit-only and gains seed-accurate cases for list aggregation and nutrition.
- A new `npm run test:integration` runs on local Supabase only. It proves:
  - the three-day plan with a deleted recipe persists 4 rows + 1 visible gap;
  - the list is a snapshot, recreation replaces it, and "no meals" is an error;
  - each incomplete recipe is flagged and names its missing ingredient.
- The test-plan cookbook (§6.1/§6.2) explains how to add the next such test.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Expected-value source | Hand-computed from seed.sql + generic factors in the migration; PRD example numbers not used | The PRD's "2 jajka — ok. 60 g" contradicts the seed (60 g per piece) | Research |
| Missing conversion | Assert "one row + visible gap", not a full grams total | Partial grams + badge is the recorded F-01/S-04 design | Research |
| Pieces + grams of one ingredient | One row with two amounts is correct | S-04 design decision, not a duplicate | Research |
| Name variants (jajko/jajka) | Pin 2 rows as an accepted v1 limit + test-plan §7 note | Archive S-02 accepted it; the test fails loudly if merging changes | Plan |
| `unknown_ingredient` shown as "brak przelicznika" | Record only; no fix, no view test | DB constraints make it practically unreachable; this phase is test-only | Plan |
| DayTotals "Zostało X kcal" from a partial total | Out of scope | The "niepełne" badge + missing list are the signal risk #2 requires | Plan |
| Harness | Vitest projects `unit`/`integration`, a signed-up user per file, unique names, local-only host guard | CI unchanged, no service-role key, files isolated despite `unique(user_id)` | Plan |
| CI job for integration | Deferred to test-plan Phase 4 | §5: required in CI only after Phase 4 | Research (test-plan) |

## Scope

**In scope:**
- A fixture that mirrors seed.sql exactly.
- Unit gap cases for `buildShoppingList` and nutrition.
- The Vitest split, the integration harness and its self-check.
- Shopping list and recipe-macro integration tests.
- test-plan §6/§7 and CLAUDE.md updates.

**Out of scope:**
- Product code changes.
- CI YAML.
- Service-role/admin users.
- API-route tests (test-plan Phase 2) and data-isolation tests (Phase 3).
- Rendering tests.
- Fixing name-variant merging, the unknown-ingredient label or the remaining kcal shown by DayTotals.

## Architecture / Approach

Functional core, imperative shell. The pure layer carries most of the expected values and can reach states the DB forbids. A thin integration layer drives the real repositories (`saveRecipe`, `addMealToPlan`, `deleteRecipe`, `createShoppingList`, `getCurrentShoppingList`, `getRecipe`) as a signed-up user, and asserts on what the DB adds: the join shape, the trigger, RLS, the jsonb round-trip and the snapshot. Connection data comes only from `SUPABASE_TEST_*` or `supabase status`, never from `.env`, and must point at `localhost`/`127.0.0.1`.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Seed fixture + unit gaps | `seedCatalog()`; three-day scenario, generic units, float drift, reason precedence, characterization pins | Fixture drifting from seed.sql |
| 2. Integration harness | `unit`/`integration` projects, `test:integration`, local guard, seed check, per-file user, self-check | Accidentally hitting a non-local DB |
| 3. Shopping list integration (#1) | Persisted 4 rows + gap, snapshot, replacement, no-meals, case-variant collapse | Tests depending on order through the one list per user |
| 4. Recipe macros integration (#2) | Complete = hand calculation; awokado piece / przyprawa / typed name → incomplete with name | Name-only ingredients piling up across runs (unique names) |
| 5. Cookbook and docs | test-plan §6.1/§6.2/§6.6/§7, CLAUDE.md | — |

**Prerequisites:** Docker + `npx supabase start`; `npx supabase db reset` before integration runs.
**Estimated effort:** ~3 sessions across 5 phases (phases 4–5 are small).

## Open Risks & Assumptions

These runtime facts are confirmed by the Phase 2/3 tests rather than assumed:
- PostgREST returns `recipe: null` for a set-null FK.
- `numeric` arrives as a JSON number.
- `supabase status -o env` exposes `API_URL`/`ANON_KEY` in CLI 2.122.0.

Other risks:
- Signup rate limit (30 per 5 min): fine for 3 files, and may need the admin API as later phases add files.
- Test users and name-only ingredients accumulate locally until `db reset`.

## Success Criteria (Summary)

- A regression that drops, duplicates or silently hides an ingredient on the list fails a test.
- A recipe with missing data can't read as complete without a test failing, and the missing ingredient is named.
- The next contributor adds an integration test by following test-plan §6.2 alone.
