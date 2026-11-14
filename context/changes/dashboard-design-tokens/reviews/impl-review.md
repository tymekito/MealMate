<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Dashboard na tokenach shadcn

- **Plan**: context/changes/dashboard-design-tokens/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4, 5
- **Date**: 2026-11-14
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | WARNING |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | WARNING |

Evidence summary:
- Drift check, every planned change in phases 1–5: MATCH, with no DRIFT and nothing MISSING. There are two EXTRA files. `src/components/ui/button.tsx:8` makes the focus ring full strength; the user decided this in phase 4 and `theme-values.md` records it. `src/types.ts:76-78` adds the shared `DashboardTarget` type, which keeps the props contract the same.
- Automated criteria re-run on `d0e3fbc`: all pass. That covers lint, astro check, 76 tests, build, `lint:ui` (3 files clean), 0 hits from the hardcoded-value scan on all 3 view files, no hex in `bg-cosmic`, the CI step present, `/dev/kitchen-sink` returning 404 in the production preview, and smoke 8/8 including sign-in → `/dashboard`.
- Manual criteria: all 20 are ticked and confirmed by the user during `/10x-implement`.
- Checked and dropped: the `/chat` header `bg-[#0a0e1a]/90` still matches `bg-cosmic`, because `--background` is the exact oklch conversion of `#0a0e1a` (theme-values.md).

## Findings

### F1 — Outline buttons on /chat lost most of their hover feedback

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Scope Discipline
- **Location**: src/components/ui/button.tsx:16 (consumers: src/components/assistant/ChatAssistant.tsx:78, src/components/assistant/DraftCard.tsx:79)
- **Detail**: With `<html class="dark">` switched on, the outline variant's `dark:bg-input/30 dark:hover:bg-input/50` beat the consumers' literal `bg-white/10 hover:bg-white/20`. The `:is(.dark *)` selector is more specific, and tailwind-merge doesn't remove classes across the `dark:` modifier. As a result the resting background went from 10% white to 6%, and the hover background from 20% to 10%. The plan expected the resting change (manual check 2.7, accepted). Hover was not checked. This affects "Nowa rozmowa" and "Odrzuć".
- **Fix A ⭐ Recommended**: Defer to the `/chat` token migration and record it in the follow-ups
  - Strength: Keeps this change to one view. The plan already defers the palette overrides in these two components, and a token migration of `/chat` removes the cause rather than patching it.
  - Tradeoff: Weaker hover on "Nowa rozmowa" and "Odrzuć" until that change ships.
  - Confidence: MED — the app is phone-first (PRD), so hover matters little on touch devices, but desktop users will notice it.
  - Blind spot: How soon a `/chat` change will happen.
- **Fix B**: Add `dark:bg-white/10 dark:hover:bg-white/20` to the two `className` strings
  - Strength: Restores the exact previous look with a 2-line edit.
  - Tradeoff: Adds more literals to files the next change has to clean up, and touches components the plan put out of scope.
  - Confidence: HIGH — same specificity as the variant classes, so they win again.
  - Blind spot: None significant.
- **Decision**: FIXED via Fix A — deferred to the `/chat` token migration; queued in `follow-ups/review-fixes.md`

### F2 — Smoke doesn't guard the new behaviour (error state, dev-only page)

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: scripts/smoke.mjs:56
- **Detail**: A failing target query now renders the error state with HTTP 200, where it used to return a 500. The step "dashboard renders for signed-in user" checks only the status, so it can no longer catch a broken `daily_targets` query or RLS policy. Nothing automated checks that `/dev/kitchen-sink` stays 404 in production; it was only verified by hand with curl.
- **Fix**: Add a smoke step expecting `/dev/kitchen-sink` → 404, and make the dashboard step also read the body and fail if it contains "Nie udało się wczytać" (this needs `request()` to return the text).
- **Decision**: FIXED — `scripts/smoke.mjs`: `request()` returns `body`, new step "dev kitchen sink hidden in production" (404), dashboard step has `bodyExcludes`; smoke 9/9 against the production preview

### F3 — lint:ui pre-commit covers only .astro; the directory scan reads any file type

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: package.json (lint-staged `"*.astro"` key); scripts/check-ui-literals.mjs:25-29
- **Detail**: A `.tsx`/`.ts` file added under `src/components/dashboard/` would be caught only by CI, not at commit time. The script already ignores unguarded paths, so a wider glob costs nothing. In the other direction, the recursive scan reads every file in the folder, so a future `.svg` with `fill="#fff"` or a `.md` note would fail CI.
- **Fix**: Change the lint-staged key to `"*.{astro,ts,tsx}"`, and have the directory scan include only `.astro`, `.ts`, `.tsx` and `.css` files.
- **Decision**: FIXED — lint-staged key is now `*.{astro,ts,tsx}`; `check-ui-literals.mjs` scans only `.astro/.ts/.tsx/.css` (directory scan and arguments)

### F4 — lint:ui regex has gaps that matter for the next guarded view

- **Severity**: 💡 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: scripts/check-ui-literals.mjs:13
- **Detail**: The plan uses the `/10x-ui` scan verbatim. It misses palette classes with other prefixes (`placeholder-white/40`, `border-t-red-500`, `caret-*`, `accent-*`, `ring-offset-*`), arbitrary values that aren't px/rem (`bg-[red]`, `w-[50%]`, `p-[1.5em]`) and `color-mix(`/`lab(`/`lch(`. It also flags in-page anchors (`href="#add"`) and numeric entities (`&#8203;`). The 3 files guarded today are clean either way. However, `settings.astro:20` uses `placeholder-white/40`, so the guard would miss it if `/settings` were added unchanged.
- **Fix A ⭐ Recommended**: Widen the regex in the change that adds the next view to `lint:ui`, and record it as a lesson
  - Strength: The wider pattern gets tested against real code (settings, chat) instead of guesses, and the lesson makes sure the next change does it.
  - Tradeoff: The guard stays narrower than its rule in CLAUDE.md until then.
  - Confidence: HIGH — all 3 currently guarded files are clean under both patterns.
  - Blind spot: Whether the next UI change will remember to read lessons.md.
- **Fix B**: Widen it now (optional side segment `-(t|r|b|l|x|y|s|e|offset)`, `placeholder|caret|accent|decoration`, arbitrary values `-\[(?!--)[^\]]*\]`, skip `href="#` and `&#`)
  - Strength: The guard matches its rule immediately.
  - Tradeoff: A wider arbitrary-value pattern may flag legitimate layout values (`grid-cols-[...]`) and need an allowlist designed without real cases.
  - Confidence: MED — not tested against the non-guarded views yet.
  - Blind spot: False-positive rate on future files.
- **Decision**: FIXED via Fix B (user: implement all findings) — regex widened: side/offset segments, `placeholder|caret|accent|decoration`, any arbitrary value except `-[--x]`, `hwb/oklab/lab/lch/color-mix(`, hex no longer matched after `& " ' /` or word chars; probe: 12/12 literal samples caught, anchors/entities/tokens ignored; 3 guarded files still clean

### F5 — Dark-only app without `color-scheme: dark`

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/styles/global.css (`.dark` block); src/layouts/Layout.astro:15
- **Detail**: The document is now declared dark through tokens, but the browser isn't told. Native parts (the number spinners on `/settings`, scrollbars, autofill, date pickers) still render in light UA styling. This predates the change, but the change made "dark-only" an explicit decision at the token layer, which is where this belongs.
- **Fix**: Add `color-scheme: dark;` to the `.dark` block in `global.css` and re-check `/settings` inputs.
- **Decision**: FIXED — `color-scheme: dark;` added to `.dark` in `src/styles/global.css`

### F6 — Dashboard and /settings handle the same query failure differently

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/pages/dashboard.astro:17-25 vs src/pages/settings.astro:14
- **Detail**: The dashboard catches the `getTargetForDate` error, logs it and shows an error state. `/settings` calls the same function unguarded, so a failure there is still a 500. This is consistent with the plan's scope (settings untouched), but the two callers now behave differently.
- **Fix**: Bring `/settings` to the same pattern in its own token-migration change, and list it in the follow-ups.
- **Decision**: FIXED (user: implement all findings) — `src/pages/settings.astro` wraps `getTargetForDate` in try/catch, logs, and shows „Nie udało się wczytać bieżącego celu. Odśwież stronę.” through the existing error message instead of a 500
