# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

MealMate — a meal app with AI, built on the 10x Astro Starter (Astro 7 SSR + React 19 islands + Tailwind 4 + Supabase auth + shadcn/ui), deployed to Cloudflare Workers.

## Commands

- `npm run dev` — start dev server (Cloudflare workerd runtime)
- `npm run build` — production build (SSR via `@astrojs/cloudflare`)
- `npm run preview` — preview production build
- `npm run lint` / `npm run lint:fix` — ESLint (type-checked rules)
- `npm run lint:ui` — dependency-free check (`scripts/check-ui-literals.mjs`) that fails on literal colours, Tailwind palette classes and arbitrary `px`/`rem` values in the token-guarded views; also runs in pre-commit on staged `.astro`/`.ts`/`.tsx`/`.css` files and in CI.
- `npm run format` — Prettier (includes prettier-plugin-astro + prettier-plugin-tailwindcss)
- `npm run smoke` — dependency-free auth-flow smoke test (`scripts/smoke.mjs`) against a running server; `BASE_URL` env, default `http://localhost:4321`. Run after dependency upgrades.
- `npm test` — Vitest unit project only (`src/**/*.test.ts` minus `*.integration.test.ts`, colocated with the code under test)
- `npm run test:integration` — Vitest integration project (`src/**/*.integration.test.ts`) against local Supabase; needs `npx supabase start` + `npx supabase db reset` (seed). Refuses any host other than localhost/127.0.0.1 and never reads `SUPABASE_URL` from `.env`.
- `npm run db:types` — regenerate `src/db/database.types.ts` from the local Supabase schema (requires `npx supabase start`)

Pre-commit hooks: husky (installed by `npm install` via the `prepare` script) + lint-staged (`lint-staged.config.js`) on staged files only — `eslint --fix` then `vitest related --project unit` on `*.{ts,tsx,js,jsx,mjs,cjs,astro}`, `lint:ui` on `*.{astro,ts,tsx,css}`, `prettier --write` on `*.{json,css,md}`, and the agent-hook test when `.claude/hooks/` or `.claude/settings.json` is staged. A failure blocks the commit; never bypass it with `--no-verify`.

Tests: Vitest covers pure logic (unit tests in `src/**/*.test.ts`, node environment, no database) and repository/DB wiring (integration tests in `src/**/*.integration.test.ts`, local Supabase); shared test code lives in `src/test/` (`fixtures/seed-catalog.ts` mirrors `supabase/seed.sql`, `integration/` holds the harness). How to add either kind: `context/foundation/test-plan.md` §6. `npm run smoke` covers the auth flow against a running server.

## Architecture

### Rendering mode

Full server-side rendering (`output: "server"` in `astro.config.mjs`). All pages are server-rendered by default. API routes must export `const prerender = false`.

### Auth flow

- `src/lib/supabase.ts` — creates a Supabase SSR client using `@supabase/ssr` with cookie-based sessions. Reads `SUPABASE_URL` / `SUPABASE_KEY` via `astro:env/server` (server-only secrets declared in `astro.config.mjs` → `env.schema`).
- `src/middleware.ts` — runs on every request, resolves the current user via `supabase.auth.getUser()`, attaches to `context.locals.user`. Redirects unauthenticated users away from routes listed in the `PROTECTED_ROUTES` array to `/auth/signin`.
- API endpoints: `src/pages/api/auth/{signin,signup,signout}.ts`
- Auth pages: `src/pages/auth/{signin,signup,confirm-email}.astro`
- Protected page example: `src/pages/dashboard.astro`

### Key conventions

- **Path alias**: `@/*` → `./src/*` (tsconfig paths; same aliases registered in `components.json` for shadcn).
- **Astro components** for static content/layout; **React components** only when interactivity is needed.
- **Tailwind class merging**: use the `cn()` helper from `@/lib/utils` (clsx + tailwind-merge) instead of concatenating class strings.
- **shadcn/ui**: components live in `src/components/ui/`, "new-york" style, neutral base color. Install new ones with `npx shadcn@latest add [name]`.
- **Design tokens & views**: tokens live in `src/styles/global.css` — values in `:root`/`.dark`, published to Tailwind via `@theme inline`; the app is dark-only (`<html class="dark">`), so change values in `.dark` (sources in `context/changes/dashboard-design-tokens/theme-values.md`). Before creating a component check `src/components/ui/` and add missing ones with `npx shadcn@latest add <name>`; in `.astro` use `buttonVariants()` and `Card`. Views use role tokens (`bg-primary`, `text-muted-foreground`, …) — no literal colours, palette classes (`bg-purple-600`) or arbitrary values (`p-[12px]`); `npm run lint:ui` enforces this for `src/components/dashboard/**`, `src/components/recipes/**`, `src/pages/recipes/**`, `src/components/plan/**`, `src/pages/plan/**`, `src/components/shopping/**`, `src/pages/shopping/**`, `src/pages/dashboard.astro` and `src/pages/dev/kitchen-sink.astro`. Preview every state at `/dev/kitchen-sink` (`npm run dev` only).
- **API routes**: use uppercase `GET`/`POST` exports; validate input with zod.
- **Logging & errors**: log only through `@/lib/log`; wrap Supabase/Storage errors with `dbError(message, source)` from `@/lib/data-access-error` so the cause survives; log identifiers and counts only, never values (emails, names, free text); raw `console.*` is a lint error (only `src/lib/log.ts` may use it).
- **Supabase migrations**: `supabase/migrations/`, naming format `YYYYMMDDHHmmss_short_description.sql`. Always enable RLS on new tables with granular per-operation, per-role policies.
- **React**: no Next.js directives (`"use client"` etc.). Extract hooks to `src/components/hooks/`.
- **Services/helpers** go in `src/lib/` (or `src/lib/services/` for extracted business logic).
- **Shared types** (entities, DTOs) go in `src/types.ts`.

### Environment

- Node.js version pinned in `.nvmrc`.
- Env vars: `SUPABASE_URL`, `SUPABASE_KEY` — copy `.env.example` to `.env` for Node, or to `.dev.vars` for Cloudflare local dev (both gitignored).
- Local Supabase: `npx supabase start` (requires Docker); config lives in `supabase/config.toml`.
- Deploy: `npx wrangler deploy` (requires Cloudflare account + `wrangler` auth); config in `wrangler.jsonc`.

### CI

GitHub Actions (`.github/workflows/`) runs lint + tests + `astro check` + build, and a smoke job that starts local Supabase, builds, serves the production preview on the Cloudflare runtime, and runs `npm run smoke` against it. `SUPABASE_URL`/`SUPABASE_KEY` must be configured as repository secrets for the build step.

### 10xDevs context chain

This repo was bootstrapped via the 10xDevs `/10x-*` skill chain. `context/foundation/` holds the PRD and tech-stack hand-off that produced this scaffold; `context/changes/` holds dated change logs for subsequent work (see course-managed instructions below for the chain details). `CLAUDE.md.scaffold` / `README.md.scaffold` are the starter's original versions of these files, kept as siblings because this project's own versions won the bootstrap conflict policy.

<!-- BEGIN @przeprogramowani/10x-cli -->

## Zestaw narzędzi AI 10xDevs — Moduł 3, Lekcja 4 (testy E2E)

**W przypadku testów E2E używaj dwóch umiejętności M3L4 w tej kolejności:**

1. **`/10x-e2e-setup`** — jednorazowa konfiguracja: konfiguracja Playwright (`webServer`,
   projekt uwierzytelniania `setup`, `storageState`), zielony test seed oraz `context/foundation/test-stack.md`.
2. **`/10x-e2e`** — pętla dla każdego ryzyka: ryzyko → eksploracja uruchomionej aplikacji za pomocą
   `playwright-cli` → generowanie → przegląd względem pięciu antywzorców → ponowne zapytanie po nazwie → weryfikacja poprzez celowe wprowadzenie błędu.

Katalogi `references/` umiejętności zawierają pełne reguły, antywzorce, wzorzec seed oraz
szablon promptu.

Kilka twardych zasad obowiązujących jeszcze przed wywołaniem umiejętności:

- **Lokatory:** najpierw `getByRole` / `getByLabel` / `getByText`; `getByTestId`
  tylko wtedy, gdy atrybuty dostępności są niejednoznaczne. Nigdy selektory CSS, XPath
  ani struktura DOM.
- **Nigdy `page.waitForTimeout()`.** Czekaj na stan: `toBeVisible()`,
  `waitForURL()`, `waitForResponse()`.
- **Niezależność testów + czyszczenie.** Każdy test uruchamia się samodzielnie — własna konfiguracja,
  akcja, asercja i czyszczenie; unikalne identyfikatory (sufiks timestamp), aby równoległe uruchomienia
  i ponowne uruchomienia nie kolidowały.

Dwie granice, które należy jasno rozróżniać:

- **DOM (snapshot) jest domyślny.** Vision (`--caps=vision`) stanowi uzupełnienie dla
  ryzyk wyłącznie wizualnych (układ, z-index, animacja); do regresji pikselowych preferuj
  deterministyczne narzędzia (`toHaveScreenshot`, Argos, Lost Pixel). Wybór/koszt modelu VLM
  to temat debugowania (Lekcja 5), a nie testowania.
- **Czerwony test jest sygnałem, a nie obowiązkiem.** Zmieniony selektor → zaktualizuj
  lokator w sprawdzonym diffie. Zmienione zachowanie biznesowe → test wykrył
  błąd; nigdy nie edytuj asercji, aby je dopasować. Naprawianie nieudanych testów to Lekcja 5.

<!-- END @przeprogramowani/10x-cli -->
