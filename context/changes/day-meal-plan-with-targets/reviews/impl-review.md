<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Plan dnia z celem

- **Plan**: context/changes/day-meal-plan-with-targets/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-11-15
- **Verdict**: APPROVED
- **Findings**: 0 critical, 2 warnings, 1 observation

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | WARNING |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Notes:

- **Plan Adherence.** Every contract item in Phases 1–4 matches the plan. The documented adaptations are:
  - `progress.tsx` is hand-written on `@radix-ui/react-progress`, because the shadcn CLI output was broken.
  - The DayNav arrows are hidden at the edges of the 2000–2099 range.
  - `removeMealFromPlan` returns `false` for a non-uuid id without querying.
  - The recipe lines are sorted by `position` in JS.
  - `PlanErrorKey` is exported.
- **Scope Discipline.** The only additions are small: aria-labels, `min`/`max` on the date input, and the search box hidden when the library is empty. Nothing crosses the "What We're NOT Doing" list.
- **Success Criteria.** All automated criteria were re-run on the final code and passed: `supabase db reset`, `db:types` (no diff), `npm test` (162), `lint`, `lint:ui` (20 files), `astro check`, `build`, and `smoke` against the production preview. The manual items have evidence:
  - an SQL script in a rolled-back transaction (1.6–1.8);
  - HTTP checks against the preview (3.7–3.11, 4.7–4.12);
  - user confirmation (3.12, 4.13, 4.14).

## Findings

### F1 — Dashboard runs the target query twice, and its independence only works one way

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Architecture
- **Location**: src/pages/dashboard.astro:24-27, src/lib/services/meal-plan-repository.ts:77
- **Detail**:
  - The dashboard runs `getTargetForDate(date)` and `getDayPlan(date)` side by side, but `getDayPlan` also calls `getTargetForDate` internally. Every dashboard load therefore queries the target twice.
  - The plan says the two cards load independently. That holds in one direction only: a failing plan query leaves the target card intact, but a failing target query also fails `getDayPlan`, so both cards show errors. The comment in `dashboard.astro` claims full independence.
- **Fix A ⭐ Recommended**: The dashboard calls only `getDayPlan`. On success, both cards come from it (the target card reads `day.target`). Only when it fails does the dashboard call `getTargetForDate` as a fallback for the target card.
  - Strength: One target query on the happy path (3 queries instead of 4). The failure behaviour is the same as today. `getDayPlan` keeps its signature, which S-04 and S-07 rely on.
  - Tradeoff: The fallback adds a sequential round-trip, but only when the plan query fails.
  - Confidence: HIGH — `DayPlan.target` already holds a `DailyTarget | null`, which maps directly to `DashboardTarget`.
  - Blind spot: The dashboard kitchen-sink states use fixtures and don't exercise this path; it is verified only by reading the code.
- **Fix B**: Keep the code and correct the comment so it describes the one-way independence and the duplicate query.
  - Strength: No change in behaviour; zero risk.
  - Tradeoff: The duplicate query stays on every dashboard load.
  - Confidence: HIGH — documentation only.
  - Blind spot: None significant.
- **Decision**: FIXED (Fix A) — dashboard loads once via getDayPlan; getTargetForDate only as fallback when the plan fails (src/pages/dashboard.astro). Verified over HTTP on the preview.

### F2 — Form parsing is unguarded in both new API routes

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/pages/api/plan/meals/index.ts:23, src/pages/api/plan/meals/[id]/remove.ts:27
- **Detail**:
  - Both routes call `await context.request.formData()` with no guard. A signed-in POST whose body isn't a form (JSON, empty, or the wrong content type) throws, and the user gets an unhandled 500 instead of the route's `?error=` redirect.
  - The recipe routes guard this call (`src/lib/services/recipe-request.ts:98-103`). `preferences.ts` has the same gap, but it predates this change and is out of scope.
  - Anonymous requests get 401 before reaching this code (verified).
- **Fix**: Wrap `formData()` in try/catch. On failure, the add route redirects to `/plan?error=invalid` (303) and the remove route to `/plan?error=remove_failed` (303).
- **Decision**: FIXED — try/catch around formData(): add → 303 /plan?error=invalid, remove → 303 /plan?error=remove_failed. Verified: JSON/broken multipart bodies now redirect instead of 500.

### F3 — Unbounded reads on the add page and for plan entries

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/pages/plan/[date]/add.astro (`listRecipes`), src/lib/services/meal-plan-repository.ts:33-45
- **Detail**:
  - The add page loads the member's whole library (recipes, lines and catalog) only to show kcal per serving.
  - `loadPlanEntries` has no limit either.
  - The number of queries is fixed (no N+1), and `/recipes` already loads the library the same way. At family scale this is fine, and the plan's Performance section accepts it.
  - It will matter once S-04 reads date ranges.
- **Fix**: None now. Add a limit or pagination to `loadPlanEntries` when S-04 starts reading ranges.
- **Decision**: FIXED — loadPlanEntries dedupes dates and throws above PLAN_DATES_MAX = 31 days (src/lib/services/meal-plan-repository.ts); add-page library read left as is (same as /recipes).
