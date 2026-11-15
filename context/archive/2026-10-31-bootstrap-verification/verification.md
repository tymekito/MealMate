---
bootstrapped_at: 2026-10-31T16:34:28Z
starter_id: 10x-astro-starter
starter_name: 10x Astro Starter (Astro + Supabase + Cloudflare)
project_name: meal-mate
language_family: js
package_manager: npm
cwd_strategy: git-clone
bootstrapper_confidence: first-class
phase_3_status: ok
audit_command: npm audit --json
---

## Hand-off

```yaml
starter_id: 10x-astro-starter
package_manager: npm
project_name: meal-mate
hints:
  language_family: js
  team_size: solo
  deployment_target: cloudflare-pages
  ci_provider: github-actions
  ci_default_flow: auto-deploy-on-merge
  bootstrapper_confidence: first-class
  path_taken: standard
  quality_override: false
  self_check_answers: null
  has_auth: true
  has_payments: false
  has_realtime: false
  has_ai: true
  has_background_jobs: false
```

### Why this stack

MealMate is a solo, after-hours MVP with a 3-week timeline that needs account login, a recipe/meal-plan database, and a chat assistant that parses recipe links and commands — a shape that maps directly onto the recommended default for `(web-app, js)`. 10x Astro Starter bundles Supabase (Postgres + auth + storage) with Astro + React + TypeScript on Cloudflare's edge runtime, covering auth and data persistence out of the box so the remaining effort goes into the shopping-list math and the AI chat flow. The AI assistant itself isn't built into any JS starter in the registry — it will be added via an LLM SDK (e.g., Vercel AI SDK or the Anthropic SDK) called from Astro API routes, which Cloudflare's edge runtime handles well for streamed responses; only genuinely long-running background work would need a separate worker, and MealMate's MVP scope doesn't require that. Bootstrapper confidence is first-class, so scaffolding should be mostly smooth with occasional manual steps. CI runs on GitHub Actions with auto-deploy on merge to main, matching the starter's own deployment default (Cloudflare Pages).

## Pre-scaffold verification

| Signal             | Value                                                    | Severity | Notes                                              |
| ------------------- | --------------------------------------------------------- | -------- | --------------------------------------------------- |
| npm package        | not run                                                  | n/a      | `cmd_template` starts with `git clone`; no npm CLI package to resolve |
| GitHub repo        | przeprogramowani/10x-astro-starter last pushed 2026-10-29 | fresh    | from card `docs_url`                               |

## Scaffold log

**Resolved invocation**: `git clone https://github.com/przeprogramowani/10x-astro-starter .bootstrap-scaffold && cd .bootstrap-scaffold && npm install`
**Strategy**: git-clone
**Exit code**: 0
**Files moved**: 22 top-level entries (`.env.example`, `.github/`, `.gitignore`, `.husky/`, `.nvmrc`, `.prettierrc.json`, `.vscode/`, `AGENTS.md`, `astro.config.mjs`, `components.json`, `eslint.config.js`, `node_modules/`, `package-lock.json`, `package.json`, `public/`, `scripts/`, `src/`, `supabase/`, `tsconfig.json`, `wrangler.jsonc`, plus `README.md` and `CLAUDE.md` landed as `.scaffold` siblings)
**Conflicts (.scaffold siblings)**: README.md.scaffold, CLAUDE.md.scaffold
**.gitignore handling**: moved silently (no pre-existing root `.gitignore`)
**.bootstrap-scaffold cleanup**: deleted (cloned `.git/` removed first, then the temp dir after move-up; no leftovers)

## Post-scaffold audit

**Tool**: npm audit --json
**Summary**: 0 CRITICAL, 0 HIGH, 17 MODERATE, 0 LOW
**Direct vs transitive**: 9/17 direct, 8/17 transitive (severity breakdown not separated by direct/transitive for this tier; all 17 findings are MODERATE)

#### CRITICAL findings

None.

#### HIGH findings

None.

#### MODERATE findings

All 17 MODERATE findings sit in the ESLint/TypeScript-ESLint dev-tooling chain (devDependencies only — no production/runtime packages affected):

- `minimatch` (<11.0.1, transitive via eslint tooling) — GHSA-g3hv-75wg-m249, "potential denial of service via globparts amplification", CWE-405, CVSS 0. Fix: upgrade via `eslint-plugin-jsx-a11y@6.4.1` (semver-major).
- `eslint` (direct, 0.7.1–2.0.0-rc.1 || >=4.1.0) — pulled in via `@eslint-community/eslint-utils`, `@eslint/config-array`, `minimatch`. Fix available at `eslint@4.0.0` (semver-major).
- `@eslint/compat` (direct, >=1.2.0) — via `eslint`. Fix at `@eslint/compat@1.1.1` (semver-major).
- `@eslint/js` (direct, >=10.0.1) — via `eslint`. Fix at `@eslint/js@9.39.5` (semver-major).
- `eslint-config-prettier` (direct, >=7.0.0) — via `eslint`. Fix at `eslint-config-prettier@6.15.0` (semver-major).
- `eslint-plugin-astro` (direct) — via the eslint chain. Fix at `eslint-plugin-astro@1.7.0` (semver-major).
- `eslint-plugin-jsx-a11y` (direct, >=6.5.0) — via `eslint`, `minimatch`. Fix at `eslint-plugin-jsx-a11y@6.4.1` (semver-major).
- `eslint-plugin-prettier` (direct, >=3.0.0) — via `eslint`, `eslint-config-prettier`. Fix at `eslint-plugin-prettier@2.7.0` (semver-major).
- `eslint-plugin-react` (direct, >=7.23.0) — via `eslint`, `minimatch`. Fix at `eslint-plugin-react@7.22.0` (semver-major).
- `typescript-eslint` (direct) — via the `@typescript-eslint/*` chain and `eslint`. Fix at `typescript-eslint@8.14.0` (semver-major).
- `@eslint-community/eslint-utils`, `@eslint/config-array`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/parser`, `@typescript-eslint/type-utils`, `@typescript-eslint/typescript-estree`, `@typescript-eslint/utils` — all transitive, same root cause (`eslint`/`minimatch` chain).

Every `fixAvailable` on this tree is `isSemVerMajor: true` — none of these resolve with `npm audit fix` alone; they'd require a semver-major bump of the eslint toolchain. Deferred to the user per bootstrapper policy (no auto-patching).

#### LOW / INFO findings

None.

## Hints recorded but not acted on

| Hint                     | Value               |
| ------------------------ | -------------------- |
| bootstrapper_confidence  | first-class          |
| quality_override         | false                |
| path_taken               | standard             |
| self_check_answers       | null                 |
| team_size                | solo                 |
| deployment_target        | cloudflare-pages     |
| ci_provider              | github-actions       |
| ci_default_flow          | auto-deploy-on-merge |
| has_auth                 | true                 |
| has_payments             | false                |
| has_realtime             | false                |
| has_ai                   | true                 |
| has_background_jobs      | false                |

## Next steps

Next: a future skill will set up agent context (CLAUDE.md, AGENTS.md). For now, your project is scaffolded and verified — happy hacking.

Useful manual steps in the meantime:
- `git init` (if you have not already) to start your own repo history — this repo already has one; the scaffold's own `.git/` was deleted before move-up so the starter's history did not leak in.
- Review `README.md.scaffold` and `CLAUDE.md.scaffold` against your existing `README.md`/`CLAUDE.md` and decide which content to keep or merge.
- Address the 17 MODERATE ESLint-toolchain advisories per your risk tolerance (all require a semver-major bump; none are reachable from production code).
- The unrelated `pink-phase/` directory in this repo (a separate minimal Astro project) was left untouched — it did not conflict with anything the scaffold wrote at the root.
