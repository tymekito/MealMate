# Test Rollout Phase 2 — Forms and API Routes — Plan Brief

> Full plan: `context/changes/testing-forms-and-api-routes/plan.md`
> Research: `context/changes/testing-forms-and-api-routes/research.md`

## What & Why

Risk #3 of the test plan: a member fills a form (recipe, meal in the plan, daily target) and the save ends in a 500, saves only part of the data, or stores values other than those typed — with no readable message. This phase proves, through the real route handlers and the real local database, that bad input gets a 4xx or a readable redirect, a recipe save is all-or-nothing, and what is stored is what was entered.

## Starting Point

No test calls any of the five write routes; coverage stops at zod schemas plus one macros-only DB test. Research found one uncaught 500 (`/api/preferences` with a non-form body), one "schema passes, DB fails" 500 (a recipe line with an unknown ingredient UUID), and an atomic-by-design but untested `save_recipe` RPC. Handlers cannot be imported in Vitest as-is because `src/lib/supabase.ts` imports `astro:env/server`.

## Desired End State

`npm run test:integration` runs three new route test files under `src/test/api/` that call each handler in-process with the harness's signed-in client and verify status/redirect, "nothing written on failure", rollback on create and edit, and stored = entered by reading the database back. The two 500s are gone: preferences redirects with "Nieprawidłowe dane formularza.", and an unknown ingredient answers 400 on its row (which the form already displays). test-plan §6.3 explains how to add the next route test.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Test layer | In-process route calls against local Supabase, no e2e/HTTP | Cheapest layer that exercises parsing, error mapping and the real DB together | Research / Plan |
| Calling handlers | `vi.mock("@/lib/supabase")` returns the harness RLS client; small fake `APIContext` | Avoids `astro:env/server` without new deps; DB, RLS and `save_recipe` stay real | Plan |
| `preferences.ts:23` 500 | Fix (copy plan-route guard) + regression test | Risk response says "never a 500"; ~5-line change following an existing pattern | Plan |
| Unknown ingredient UUID | Map FK `23503` → 400 on `ingredients.<i>.ingredientId` | Clearest "schema passes ≠ route handles it" case; form already shows such issues on the row | Plan |
| "1,000" → 1 | Pin with unit tests, no code change | In Polish "1,000" is 1; multi-separator inputs already fail; rejecting `,ddd` would block "0,125" | Plan (corrected during interview) |
| Lost input on plan/settings errors | Out of scope, recorded in §7 | Two short fields; keeps the phase a test phase | Plan |
| Component tests | None; recorded in §7 | Relevant client logic is in pure, already unit-tested helpers | Plan |
| Test location | `src/test/api/`, not `src/pages/` | Astro would route a `.ts` file under `src/pages/` as an endpoint | Plan |

## Scope

**In scope:**
- Route-call helper (`src/test/integration/route-context.ts`)
- Tests for `POST /api/preferences`, `POST|PUT|DELETE /api/recipes`, `POST /api/plan/meals`, `POST /api/plan/meals/[id]/remove`
- Fixes: preferences `formData` guard; `UnknownIngredientError` → 400
- Unit pins for PL quantity parsing
- test-plan §6.3, §6.6, §7, §4 updates

**Out of scope:**
- e2e/browser, component tests, cookie→session wiring (smoke covers auth)
- Photo upload/replace/remove paths (incl. the `PUT + removePhoto` 500 after save)
- Lost-input UX fixes, double-submit idempotency, redirect status changes
- Data isolation (§3 Phase 3), CI gate for integration tests (§3 Phase 4)

## Architecture / Approach

Test file → hoisted `vi.mock("@/lib/supabase")` → exported handler called with `routeContext({ request, userId, params })` → real services/repositories → real local Supabase (RLS, `save_recipe`, constraints) → assertions on the response contract plus a DB read-back through the repositories.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Harness + daily target | Route-call helper, preferences fix, target tests | Mock hoisting; same-day row shared within the file |
| 2. Recipe routes | FK → 400 fix, create/edit/delete tests incl. rollback, quantity unit pins | FK `details` format must match the parser |
| 3. Plan meal routes | Add/remove redirect + read-back tests | Date collisions between `it`s (one date per test) |
| 4. Cookbook and docs | §6.3 pattern, §6.6 notes, §7 gaps, §4 row | Docs drift from the reference tests |

**Prerequisites:** Docker + `npx supabase start` + `npx supabase db reset`; Phase 1 harness (`src/test/integration/`) in place (it is).
**Estimated effort:** ~2–3 sessions across 4 phases.

## Open Risks & Assumptions

- PostgREST returns FK violations from inside the RPC with `code: "23503"` and the key in `details`; if the shape differs, the mapper falls back to path `ingredients` (still 400).
- Daily-target tests may flake if a run straddles midnight Europe/Warsaw.
- `vi.mock` of an aliased path (`@/lib/supabase`) resolves to the same module the routes import (same alias config).

## Success Criteria (Summary)

- A bad value in any of the three forms gives a 4xx or a redirect with a readable message — never a 500 — and nothing is written.
- A recipe save with one bad line leaves no new recipe, no new catalog ingredient, and on edit the previous version intact.
- What the database holds after a save equals what was typed (trimmed, PL decimals, catalog spelling by design).
