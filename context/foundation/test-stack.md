# Test stack

## E2E

<!-- Written by /10x-e2e-setup. Re-run it to change this section; other skills only read it. -->

- runner: Playwright Test, @playwright/test 1.65.1
- config: playwright.config.ts
- single-spec command: npx playwright test tests/e2e/<name>.spec.ts
- full-suite command: npx playwright test
- base URL: http://localhost:4321
- port: 4321 (detected from the documented `astro preview` default — nothing in astro.config.mjs or the scripts sets one; detected default 4321, override with E2E_PORT)
- web server command: npm run build && npm run preview -- --port $E2E_PORT (with ASTRO_PREVIEW_BACKGROUND=1 so Astro 7 stays in the foreground; preview reads `SUPABASE_*` from .dev.vars); reuseExistingServer outside CI
- auth setup project: setup (tests/e2e/auth.setup.ts), credentials from E2E_USERNAME / E2E_PASSWORD in .env; the user lives in local Supabase auth (`npx supabase start` first; `npx supabase db reset` deletes it — sign it up again at /auth/signup)
- storageState: playwright/.auth/user.json (gitignored)
- seed: tests/e2e/seed.spec.ts — protects signed-in-reaches-protected (a signed-in member opens /recipes and /plan without being bounced to /auth/signin; chosen at setup, test-plan.md lists no browser-level risk)
- browser CLI: npx -y @playwright/cli (global playwright-cli 0.1.25 is installed, but its Git Bash shim resolves a stale global `node` shim on this machine), command skill at .claude/skills/playwright-cli/SKILL.md
- updated: 2026-11-24
