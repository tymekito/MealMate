---
date: 2026-11-14T20:20:32+01:00
researcher: Claude (Opus 5.5)
git_commit: e89a36b6a9bcd0e0864f3236c2b8fe47e8f9f315
branch: main
repository: MealMate
topic: "Two-way UI audit of /dashboard against the shadcn tokens and src/components/ui"
tags: [research, ui, design-tokens, shadcn, dashboard, tailwind]
status: complete
last_updated: 2026-11-14
last_updated_by: Claude (Opus 5.5)
last_updated_note: "C5 — the Supabase-not-configured sub-claim is superseded (middleware redirects first); the thrown-error claim still holds"
---

# Research: Two-way UI audit of /dashboard against the shadcn tokens and src/components/ui

**Date**: 2026-11-14T20:20:32+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: e89a36b6a9bcd0e0864f3236c2b8fe47e8f9f315 (working tree has uncommitted edits unrelated to the files cited here)
**Branch**: main
**Repository**: MealMate

## Research Question

Two-way audit of `/dashboard` against the shadcn tokens in `src/styles/global.css` and `src/components/ui`:
confirm or reject the 4 draft charges from the `/10x-ui` pre-audit (file:line + user impact each), check
whether `buttonVariants` can be used from `.astro`, decide where `bg-cosmic` belongs, and record the result
under `## Charges`.

## Summary

- **Variant: fresh starter with a dead token file.** `global.css` defines the full shadcn token set
  (`:root` at `src/styles/global.css:6-39`, `.dark` at `:41-74`, published via `@theme inline` at `:76-111`).
  Across the 15 view/component files scanned (`src/pages/*.astro`, `src/components/*.astro`,
  `src/components/assistant/*.tsx`, `src/components/auth/*.tsx`), the count of token colour classes
  (`bg|text|border|ring-{primary,secondary,muted,accent,destructive,background,foreground,card,popover,input,border,ring}`)
  is 0 in every file. The only token consumers are the `Button` variants themselves (`src/components/ui/button.tsx:8-19`)
  and the base layer (`src/styles/global.css:118-125`).
- **No element in `src/` sets the `dark` class** (grep for `dark` as a class value returned nothing), so the
  `.dark` block is never applied, while every view paints a dark "cosmic" look with literal palette classes.
- **All 4 draft charges are confirmed**; charge 4 (Banner) is confirmed but recommended as **deferred**.
  Research added two charges: the post-sign-in redirect lands on the starter page instead of the dashboard
  (C3a), and the dashboard has no error state for a failed target query (C5).
- **`buttonVariants` can be used from `.astro`** (inference, high confidence; verify with `npm run build` in
  phase 1): it is a plain `cva` function exported from `src/components/ui/button.tsx:50`, and `.astro`
  pages in this repo already import from `.tsx` modules (`src/pages/chat.astro:3`, `src/pages/auth/signin.astro:3`).
- **`bg-cosmic` belongs in the token layer**: its hex stops (`src/styles/global.css:113-115`) should become
  `.dark` token values (`--background` plus one extra stop), with `<html class="dark">` in `Layout.astro`.
  The same hex is already duplicated as `bg-[#0a0e1a]` in `src/components/assistant/ChatAssistant.tsx:66,139`.

## Charges

Each charge: evidence (file:line), the token/component that should cover it, user impact, verdict.

### C1 — Missing tokens (confirmed)

- **Evidence (view → source):** the hardcoded-value scan from `/10x-ui` matches 13 lines in
  `src/pages/dashboard.astro`: 15, 16, 19, 20, 22, 23, 25, 27, 30, 36, 39, 48, 55. Token mapping:
  - `bg-white/10`, `bg-white/5`, `border-white/10` (`:15`, `:23`) → `bg-card`, `border-border` (card surface)
  - `text-white` (`:15`, `:20`, `:27`) → `text-foreground` / `text-card-foreground`
  - `text-blue-100/80`, `text-blue-100/50` (`:19`, `:22`, `:25`, `:36`) → `text-muted-foreground`
  - `from-blue-200 to-purple-200` gradient heading (`:16`) → `text-foreground` (or a role token if a brand accent is kept)
  - `text-purple-300` link (`:30`) and `bg-purple-600 hover:bg-purple-500` CTA (`:48`) → `text-primary` / `bg-primary hover:bg-primary/90`
  - `border-white/20 bg-white/10 hover:bg-white/20` secondary controls (`:39`, `:55`) → `outline`/`secondary` button variant
- **Evidence (source → views):** `bg-cosmic` (`src/styles/global.css:113-115`) is three hex stops outside the
  token system, used by 7 page roots: `dashboard.astro:14`, `settings.astro:24`, `chat.astro:7`,
  `auth/signin.astro:9`, `auth/signup.astro:9`, `auth/confirm-email.astro:22`, and `components/Welcome.astro:5`.
  `#0a0e1a` is repeated as `bg-[#0a0e1a]` in `ChatAssistant.tsx:66,139`.
- **Theme mismatch:** `:root` holds light neutral values (`--background: oklch(1 0 0)`, `global.css:8`) while
  the rendered look is dark. With no `dark` class, `body { @apply bg-background }` (`global.css:122-124`)
  is white under every `bg-cosmic` page, and the base `outline-ring/50` (`global.css:120`) uses the light-mode `--ring`.
- **User impact:** the brand colour and contrast can't be adjusted in one place. Each colour lives as 13
  separate literals on this page and is repeated on 6 other pages, so the next view copies the literals again.

### C2 — Missing shared component (confirmed)

- **Evidence:** three hand-built controls in `src/pages/dashboard.astro`:
  - `:37-42` "Ustaw cel" link-button: `h-11`, `rounded-lg`, white/20 border
  - `:46-51` "Asystent" primary link-button: `h-11`, `bg-purple-600`
  - `:53-58` "Sign out" submit button: `px-4 py-2` (no fixed height), `text-sm`
  
  None of them has `focus-visible` styling. `src/components/ui/button.tsx:7-33` already provides
  `default` / `outline` / `secondary` / `link` variants with `focus-visible:ring-ring/50 focus-visible:ring-[3px]` (`:8`) and
  `disabled:opacity-50` (`:8`). Cards at `dashboard.astro:15` and `:23` are hand-built `div`s. `src/components/ui/`
  contains `button.tsx` and `LibBadge.astro` only (no `card`).
- **`buttonVariants` from `.astro`:** usable as `<a href="/chat" class={buttonVariants({ size: "lg" })}>`.
  Basis: `buttonVariants` is exported at `button.tsx:50` and is a pure function (`cva`, `button.tsx:3,7`). `.astro`
  frontmatter imports from `.tsx` modules elsewhere in this repo (`chat.astro:3`, `auth/signin.astro:3`, `auth/signup.astro:3`).
  `class-variance-authority` is a dependency (`package.json:32`). Tailwind v4 generates classes from source files it
  scans, and `button.tsx` is already compiled for other pages, so the variant classes exist in the CSS bundle. This is
  **inference, not executed**; phase 1 should confirm it with `npm run build`.
- **Card:** add it with `npx shadcn@latest add card` (`components.json` points `ui` at `@/components/ui`).
  A React `Card` used in `.astro` without a `client:*` directive renders as static HTML (no hydration).
  The fallback is token classes (`bg-card text-card-foreground border rounded-xl`) directly in Astro.
- **User impact:** the three actions have three different heights (44px, 44px, ~36px) and no keyboard
  focus ring of their own. On a phone, sign-out is a smaller touch target than the other two actions.
- **Adjacent (deferred, out of this view):** the existing React consumers override the token variants with palette
  classes, e.g. `DraftCard.tsx:67,79` and `ChatAssistant.tsx:78,160` (`bg-purple-600`, `bg-white/10`). This
  needs a separate change for `/chat`.

### C3 — Accidental architecture (confirmed, with an added sub-charge)

- **C3a (new) — sign-in lands on the starter page.** `src/pages/api/auth/signin.ts:19` redirects to `/`, which
  renders `Welcome.astro` ("10x Astro Starter", `Welcome.astro:23`). On this path, the dashboard is reached only
  through the Topbar link (`Topbar.astro:10`). **User impact:** right after logging in, a family member sees a page
  about a developer starter kit and must find a small "Dashboard" link. **Fix:** redirect to `/dashboard`.
  `scripts/smoke.mjs:52-55` expects `location: "/"` with exact matching (`smoke.mjs:67-69`), so the smoke step must
  change with it. Sign-out redirecting to `/` (`signout.ts:9`, `smoke.mjs:57`) can stay.
- **C3b — starter copy and mixed language.** `dashboard.astro:22` shows "This page is only for authenticated users."
  English strings are at `:17` ("Dashboard"), `:20` ("Welcome") and `:57` ("Sign out"), next to Polish at `:26`, `:31`,
  `:36`, `:41` and `:50`. `Layout.astro:14` sets `lang="en"`, and the default title at `Layout.astro:10` is "10x Astro Starter".
  The PRD is written in Polish for a family audience (`context/foundation/prd.md:50,142`). **User impact:** the page reads
  like a demo, and screen readers pronounce the Polish text with English rules.
- **C3c — how the drift spread.** The earlier plan told the agent to copy the literals: "Styl zgodny z dashboardem
  (`Layout`, istniejące klasy)" (`context/archive/2026-11-11-daily-targets-preferences/plan.md:154`), and
  `settings.astro:19-26,78` repeats the dashboard literals. Neither `CLAUDE.md` (`:36-48`, Key conventions) nor `AGENTS.md`
  has a rule about tokens or literal colours. **User impact:** none directly. This is the mechanism that will copy the
  next view's styling from literals again unless a rule is added (see the "Utrwal to" step).
- **C3d — no navigation on the dashboard.** `dashboard.astro` does not render `Topbar` or any header. Navigation goes
  outward only through the in-card links. **Verdict:** confirmed, low impact; candidate for **deferred** (a layout/nav
  change belongs to a later view, not to the token pass).

### C4 — Banner styled with hex values (confirmed, recommended **deferred**)

- **Evidence:** `src/components/Banner.astro:27-41` uses 9 hex literals for the `info`/`warning`/`error` variants instead of
  `destructive` (and missing info/warning) tokens.
- **Scope:** it renders only when `missingConfigs` is non-empty (`Layout.astro:22`), i.e. a misconfigured deployment,
  on every page using `Layout`, not as part of the dashboard happy path.
- **Recommendation:** defer, with the reason "shared config-error banner, not a dashboard state; restyle in a follow-up
  change or when info/warning tokens are introduced". If the plan wants it now, mapping `error` to `destructive` is a small edit.

### C5 (new) — No error state for the target query (confirmed)

- **Evidence:** `dashboard.astro:10` awaits `getTargetForDate` without `try/catch`, and `getTargetForDate` throws on
  Supabase errors (`src/lib/services/daily-targets-repository.ts:29-30`, with the doc comment at `:17` leaving presentation
  to the caller). There is no `src/pages/500.astro`.
- ~~When Supabase is not configured (`supabase` null, `dashboard.astro:10`), the page shows the empty state
  "Nie ustawiono dziennego celu" (`:36`), which is misleading.~~ **Superseded (2026-11-14, during /10x-plan):** this branch
  can't be reached. `src/middleware.ts:9-17` sets `locals.user = null` when `createClient` returns null, and `/dashboard`
  is in `PROTECTED_ROUTES` (`src/middleware.ts:4,19-23`), so the request is redirected to `/auth/signin` before the page runs.
  The thrown-error case above still holds.
- **User impact:** a transient database error replaces the whole dashboard with the runtime's default error page
  instead of a message next to the target card.

## 7-state matrix inputs (for the plan's states phase)

| State | Current evidence in `dashboard.astro` | Note for the plan |
| --- | --- | --- |
| default | literal classes (C1) | rebuild from tokens + `buttonVariants` / `Card` |
| hover | `hover:bg-white/20` (`:39`, `:55`), `hover:bg-purple-500` (`:48`), `hover:underline` (`:30`) | comes from button variants once C2 is done |
| focus-visible | no per-control focus classes; only the global `outline-ring/50` (`global.css:120`) using light-mode `--ring` | check the `--ring` value in `.dark` against the background |
| disabled | no disabled controls on this view | likely N/A, with the reason "view has no submittable form; sign-out is always enabled" |
| error | none (C5) | inline message with `destructive` token in the target card |
| empty | exists: `:34-43` ("Nie ustawiono dziennego celu" + "Ustaw cel") | keep; restyle with tokens |
| loading | SSR: data resolves before first byte (`:10`) | likely N/A, with the reason "server-rendered, no client fetch" |

## Code References

- `src/styles/global.css:6-39` — `:root` token values (light neutral)
- `src/styles/global.css:41-74` — `.dark` token values (never applied)
- `src/styles/global.css:76-111` — `@theme inline` publishing tokens as `--color-*`
- `src/styles/global.css:113-115` — `bg-cosmic` utility with hex stops
- `src/styles/global.css:118-125` — base layer: `border-border outline-ring/50`, `bg-background text-foreground`
- `src/pages/dashboard.astro:10` — unguarded `getTargetForDate`
- `src/pages/dashboard.astro:14-61` — the view; 13 scan hits listed in C1
- `src/components/ui/button.tsx:7-33,50` — `buttonVariants` and its export
- `src/layouts/Layout.astro:10,14` — default title, `lang="en"`
- `src/pages/api/auth/signin.ts:19` — post-sign-in redirect to `/`
- `scripts/smoke.mjs:52-55,67-69` — smoke expectation for sign-in location (exact match)
- `src/components/Banner.astro:27-41` — hex banner variants
- `src/lib/services/daily-targets-repository.ts:17,29-30` — throws on Supabase error
- `src/components/assistant/ChatAssistant.tsx:66,139` — `bg-[#0a0e1a]` duplicate of the `bg-cosmic` stop

## Architecture Insights

- The token pipeline (values → `@theme inline` → utilities) is wired correctly; nothing consumes it. Phase 1 makes
  this view read the existing tokens; it does not need to pick a new theme.
- **Recommended token decision for `bg-cosmic` (open for the plan to confirm):** make the app dark-by-default with
  `<html lang="pl" class="dark">` in `Layout.astro`, then set `.dark --background` to the oklch equivalent of `#0a0e1a`,
  and tune `--card`, `--primary` (currently near-white `oklch(0.922 0 0)`, `global.css:49`) to the purple accent,
  plus `--ring`. Rewrite `@utility bg-cosmic` to build its gradient from `var(--background)` and one new role token
  (e.g. `--background-accent` for the `#0f1529` stop) published through `@theme inline`. Literal-class pages
  (`settings`, `chat`, `auth/*`, `Welcome`) keep their current look, because their literals don't read tokens. Only
  `body`'s background and the base border/outline colours change for them, and the new background matches what they paint.
- The `@theme inline` block publishes only `var(...)` references (`global.css:76-111`). New values must go into
  `:root`/`.dark`, not into `@theme inline` (otherwise the `.dark` values won't apply).

## Historical Context (from prior changes)

- `context/archive/2026-11-11-daily-targets-preferences/plan.md:154` — "Styl zgodny z dashboardem (`Layout`, istniejące klasy)":
  **supported** as the cause of the settings page copying dashboard literals (see `settings.astro:19-26`).
- `context/archive/2026-11-11-daily-targets-preferences/plan.md:162` — dashboard target-card contract
  (text "Cel: <kcal> kcal · <n> posiłki", "Zmień", "Nie ustawiono dziennego celu", "Ustaw cel"; "Asystent" link stays):
  **still current** and should be preserved as the copy contract for the restyle.
- `context/archive/2026-11-11-chat-assistant-scaffold/plan.md:243` — "Asystent" link on the dashboard: **still current** (`dashboard.astro:46-51`).
- `context/foundation/roadmap.md:70` — "pusty dashboard": **partially stale**, because the dashboard now shows the target card and the assistant link.

## Related Research

Not applicable. There is no earlier UI research under `context/changes/**/research.md` or `context/archive/**/research.md`.

## Open Questions

1. **Theme direction (product decision):** keep the dark "cosmic" look as the only theme (recommended above), or move
   the dashboard to the light `:root` tokens? This decides whether phase 2 edits `.dark` or `:root`.
2. **Brand accent value:** the current accent is Tailwind `purple-600`. Should `--primary` take that hue, or a new MealMate colour?
   Whatever is chosen should be written to a values file in this change folder with its source.
3. **Should `/` redirect signed-in users to `/dashboard`** in addition to fixing the sign-in redirect (C3a)? That would
   touch the landing-page entry, which `/10x-ui` treats as its own change; the sign-in redirect alone is in scope.
4. **`buttonVariants` in `.astro`:** confirm with `npm run build` and a rendered check (inference above, not executed).
