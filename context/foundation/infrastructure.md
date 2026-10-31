---
project: meal-mate
researched_at: 2026-10-31
recommended_platform: Cloudflare Workers + Pages
runner_up: Vercel
context_type: mvp
tech_stack:
  language: javascript/typescript
  framework: astro
  runtime: cloudflare-workers
---

## Recommendation

**Deploy on Cloudflare Workers + Pages.**

Cloudflare scores 4 Pass / 1 Partial on the agent-friendly criteria — tied with Vercel — but it is also the platform the project is already bootstrapped for (`tech-stack.md` hint: `deployment_target: cloudflare-pages`, `@astrojs/cloudflare` adapter already in place). For a solo, after-hours, 3-week MVP, avoiding an adapter switch and a full re-test of SSR cookie/streaming behavior is worth more than the marginal DX differences between Cloudflare and Vercel. The developer has no strong existing platform familiarity (interview Q3) and prioritizes DX over minimizing cost (Q2), but at this request volume (3 family users) every shortlisted platform is effectively free, so DX and zero migration cost were the deciding factors.

## Platform Comparison

| Platform | CLI-first | Managed/Serverless | Agent-readable docs | Stable deploy API | MCP/integration | Score |
|---|---|---|---|---|---|---|
| Cloudflare Workers+Pages | Pass | Pass | Pass | Pass | Partial | 4P+1Pt |
| Vercel | Pass | Pass | Pass | Pass | Partial | 4P+1Pt |
| Render | Pass | Pass | Pass | Partial | Partial | 3P+2Pt |
| Railway | Partial | Pass | Pass | Partial | Partial | 2P+3Pt |
| Fly.io | Pass | Partial | Partial | Pass | Partial | 2P+3Pt |
| Netlify | Partial | Pass | Pass | Partial | Partial | 1P+4Pt |

**Cloudflare Workers+Pages** — `wrangler deploy`/`wrangler tail`/`wrangler rollback` are deterministic and scriptable; docs are published as `llms.txt`/per-page markdown; 100k requests/day free tier covers this app's traffic at $0. MCP servers exist (API, docs, observability, builds) but carry no official GA/beta label.

**Vercel** — `vercel`/`vercel rollback`/`vercel logs` are equally mature; `llms-full.txt` docs; Hobby plan (free, non-commercial-use-only, which fits a closed family app) covers the traffic easily. `mcp.vercel.com` is explicitly labeled Beta. Requires swapping `@astrojs/cloudflare` for `@astrojs/vercel` and re-validating the Supabase SSR cookie flow.

**Render** — Official `render` CLI and `render.yaml` blueprints are scriptable and non-interactive; docs are markdown via `.md` suffix; official MCP server exists but is unlabeled. Free-tier web services spin down after 15 minutes idle with a ~30-60s cold start on wake — a real UX cost for a family app used sporadically, directly in tension with the "usable one-handed in the store" guardrail. Would also require switching to `@astrojs/node`.

### Shortlisted Platforms

#### 1. Cloudflare Workers + Pages (Recommended)

Already the bootstrapped target (`@astrojs/cloudflare` adapter, `deployment_target: cloudflare-pages` in `tech-stack.md`) — zero migration cost for a 3-week timeline. Strongest or tied-strongest on every criterion. Effectively free at this traffic volume ($0 within the 100k req/day free tier).

#### 2. Vercel

Matches Cloudflare on every formal criterion and has an arguably more polished CLI (`vercel rollback`, `vercel promote`) and a Hobby plan explicitly scoped for non-commercial personal projects, which fits MealMate's "closed family group" framing well. The gap versus the recommendation is purely the adapter-switch cost: `@astrojs/vercel` instead of `@astrojs/cloudflare`, plus re-testing cookie-based Supabase SSR sessions and the AI chat streaming path on a different runtime.

#### 3. Render

An official CLI and blueprint-based deploys make it a legitimate agent-operable PaaS, and its managed Postgres/Redis/cron primitives are a genuine strength the project doesn't need (Supabase is already the data layer). It drops below Vercel and Cloudflare on two points that matter here: no CLI-native rollback beyond the last 2 deploys, and free-tier cold starts that would be felt directly by a family that opens the app sporadically, mid-grocery-run.

## Anti-Bias Cross-Check: Cloudflare Workers + Pages

### Devil's Advocate — Weaknesses

1. HTTP streaming support for SSR responses on Workers is not officially confirmed for the exact `@astrojs/cloudflare` + Astro 7 combination research turned up — an old adapter changelog entry once disabled streaming on Pages specifically. If streaming is broken or silently falls back to buffering, the AI chat feature (the product's core differentiator) degrades to "wait, then see the whole reply at once."
2. Workers' Node.js compatibility is partial: `dns`, `tls`, `module`, `os`, `perf_hooks` are incomplete, and several builtins (`child_process`, `worker_threads`, `vm`, `inspector`) are non-functional stubs gated by compatibility-date ranges. A future dependency (e.g., a recipe-scraping library, or an LLM SDK with Node-specific transport internals) could fail in ways that only surface in production, not local dev.
3. `astro:env/server` — the exact mechanism `CLAUDE.md` and `tech-stack.md` specify for reading `SUPABASE_URL`/`SUPABASE_KEY` — has a documented incompatibility with the Cloudflare adapter (Astro GitHub issue #16790) as of the versions checked; the workaround (importing `env` from `cloudflare:workers` directly) is a day-one code deviation from the stack's own documented convention.
4. Supabase's own official Astro quickstart is written against `@astrojs/node`, not Cloudflare — the cookie-based SSR session flow this project depends on for its "stay logged in a very long time" requirement (FR-002) is comparatively less battle-tested on this adapter.
5. Cloudflare's own MCP servers (API, docs, observability, builds) carry no explicit GA/beta label — if later work leans on them for live operations, their stability contract is unclear.

### Pre-Mortem — How This Could Fail

Six months after launch, MealMate's chat assistant feels broken. The team discovers AI chat streaming was silently falling back to buffered responses in production — a corner case in how the pinned adapter version handles `ReadableStream` on Workers, invisible in local `wrangler dev` because workerd behaves slightly differently there than on production edge nodes. Users see the whole reply appear at once after a long pause instead of word-by-word, undermining the guardrail that the assistant never changes things "quietly," since partial progress itself becomes invisible. Separately, the `astro:env/server` incompatibility was patched around at bootstrap with a direct `cloudflare:workers` import, but a later Astro minor upgrade silently invalidated that workaround's assumptions, breaking `SUPABASE_KEY` loading in production while local dev kept working off a cached `.dev.vars` file. No smoke test was pinned to streaming behavior or env loading, so both regressions shipped unnoticed for weeks. The team now wonders whether Cloudflare's compatibility-date flag churn was ever fully understood, and whether the Node-compat gaps will bite again the next time a dependency is added.

### Unknown Unknowns

- Cloudflare's Node.js compatibility surface is gated by "compatibility date" flags that change over time (ranges cited span 2025-09 through 2026-03) — a `wrangler.jsonc` that isn't pinned to an explicit compatibility date can behave differently after a routine, unrelated redeploy months later.
- `wrangler tail` silently enters a sampling mode (drops messages) under load — debugging a live issue during an actual grocery-store session could look like "no logs are coming through" rather than "the tool is sampling," costing time exactly when it matters.
- Cloudflare's dashboard-level Auto Minify setting (not a `wrangler.jsonc` setting, so invisible in code review) has caused React hydration mismatches in the wild.
- Supabase + Cloudflare Workers is "officially supported" but far less documented/battle-tested in combination with Astro SSR than Supabase + `@astrojs/node` — cookie expiry/refresh race conditions are more likely to be discovered by this project than found pre-documented.
- The free tier's 10ms-CPU-time-per-invocation limit excludes time spent waiting on the LLM API, but any local post-processing of streamed AI tokens (e.g., parsing a structured draft before showing it for approval, per FR-021) adds real CPU time that is harder to estimate in advance than it looks.

**Decision**: continue with Cloudflare Workers + Pages; risks captured in the register below rather than triggering a platform swap.

## Operational Story

- **Preview deploys**: `wrangler deploy` can target a named environment (`--env preview`) for a preview URL; Cloudflare Pages-style automatic per-PR preview URLs are the Pages product's native behavior — since Cloudflare now recommends Workers for new projects, set up preview deploys via a GitHub Actions workflow step calling `wrangler deploy --env preview` on pull requests rather than relying on legacy Pages auto-previews.
- **Secrets**: `SUPABASE_URL`/`SUPABASE_KEY` live as Workers Secrets (`wrangler secret put <NAME>`) in production and in `.dev.vars` (gitignored) for local dev, per `CLAUDE.md`. GitHub Actions needs them as repository secrets for the CI build step. Only the Cloudflare account owner can read/rotate Workers Secrets via the dashboard or an API-token-scoped `wrangler secret` command — never commit them to `wrangler.jsonc`.
- **Rollback**: `npx wrangler rollback [<VERSION_ID>]` reverts to the prior (or a named) deployed version immediately, across all routes; only the last 100 versions are retained. No database migrations are involved in a rollback — Supabase migrations are applied separately and do not auto-revert, so a rollback that crosses a schema-changing migration needs a manual check.
- **Approval**: routine deploys (`wrangler deploy`) and log tailing (`wrangler tail`) may run unattended by an agent with a scoped API token. Rotating the Supabase service role key, deleting the Cloudflare project, or changing DNS/domain routing are human-only actions performed in the dashboard.
- **Logs**: `npx wrangler tail [worker] --format json` streams live logs; filter with `--status error` to cut noise. Under sustained load, `wrangler tail` can enter a sampling mode that drops messages — treat a suspiciously quiet tail during an incident as a possible sampling artifact, not confirmation of "no errors."

## Risk Register

| Risk | Source | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| AI chat streaming silently falls back to buffered responses on Workers | Devil's advocate / Pre-mortem | M | H | Write an explicit smoke test that asserts token-by-token delivery (not just a 200 response) for the chat endpoint before first production use. |
| `astro:env/server` incompatibility with `@astrojs/cloudflare` breaks `SUPABASE_URL`/`SUPABASE_KEY` loading | Devil's advocate / Pre-mortem | M | H | Verify env loading against the exact pinned Astro/adapter versions during bootstrap; if the GitHub #16790 gap applies, standardize on importing `env` from `cloudflare:workers` and document the deviation from `CLAUDE.md`'s stated convention. |
| Partial Node.js API compatibility breaks a future dependency (e.g. recipe-link scraping, LLM SDK transport internals) | Devil's advocate | M | M | Before adding a new npm dependency, check Cloudflare's Node compatibility matrix; prefer Web-standard APIs (fetch, Streams) over Node-specific ones where a choice exists. |
| Supabase SSR cookie session handling is less battle-tested on Cloudflare than on `@astrojs/node` | Devil's advocate / Unknown unknowns | L | M | Add a manual test for session persistence/refresh across the "stay logged in a very long time" requirement (FR-002) before relying on it in production. |
| Unpinned Workers compatibility-date flag causes behavior drift on a future routine redeploy | Unknown unknowns | L | M | Pin an explicit `compatibility_date` in `wrangler.jsonc` and bump it deliberately, with a changelog note, rather than letting it float. |
| `wrangler tail` sampling mode hides errors during an incident | Unknown unknowns | L | L | When debugging in production, treat an unusually quiet tail as inconclusive; cross-check with Cloudflare's dashboard analytics/logs rather than `wrangler tail` alone. |
| Cloudflare dashboard Auto Minify setting breaks React hydration | Unknown unknowns | L | M | Disable Auto Minify in the Cloudflare dashboard during initial setup; note this as a one-time manual configuration step outside of code. |
| Official Cloudflare MCP servers have no stated GA/beta status | Devil's advocate / Research finding | L | L | Treat any MCP-server-driven production operation as unverified-stability tooling; prefer `wrangler` CLI for anything consequential until Cloudflare publishes a stability label. |

## Getting Started

1. Confirm the installed `@astrojs/cloudflare` adapter version and Astro 7 version against GitHub issue #16790 before relying on `astro:env/server` for `SUPABASE_URL`/`SUPABASE_KEY`; if the incompatibility applies, switch to importing `env` from `cloudflare:workers` in `src/lib/supabase.ts`.
2. Pin an explicit `compatibility_date` in `wrangler.jsonc` (do not leave it to drift) alongside the `nodejs_compat` and `global_fetch_strictly_public` flags.
3. Set `SUPABASE_URL` / `SUPABASE_KEY` as Workers Secrets for production (`wrangler secret put SUPABASE_URL`, `wrangler secret put SUPABASE_KEY`) and in `.dev.vars` for local dev, matching the existing `CLAUDE.md` convention.
4. Disable Auto Minify in the Cloudflare dashboard for this project (one-time manual step) to avoid React hydration mismatches.
5. Before the first real use of the AI chat feature, write a smoke test (or extend `scripts/smoke.mjs`) that asserts the chat API route streams incrementally rather than buffering the full response.

## Out of Scope

The following were not evaluated in this research:
- Docker image configuration
- CI/CD pipeline setup
- Production-scale architecture (multi-region, HA, DR)
