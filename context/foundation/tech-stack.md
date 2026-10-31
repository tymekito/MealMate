---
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
---

## Why this stack

MealMate is a solo, after-hours MVP with a 3-week timeline that needs account login, a recipe/meal-plan database, and a chat assistant that parses recipe links and commands — a shape that maps directly onto the recommended default for `(web-app, js)`. 10x Astro Starter bundles Supabase (Postgres + auth + storage) with Astro + React + TypeScript on Cloudflare's edge runtime, covering auth and data persistence out of the box so the remaining effort goes into the shopping-list math and the AI chat flow. The AI assistant itself isn't built into any JS starter in the registry — it will be added via an LLM SDK (e.g., Vercel AI SDK or the Anthropic SDK) called from Astro API routes, which Cloudflare's edge runtime handles well for streamed responses; only genuinely long-running background work would need a separate worker, and MealMate's MVP scope doesn't require that. Bootstrapper confidence is first-class, so scaffolding should be mostly smooth with occasional manual steps. CI runs on GitHub Actions with auto-deploy on merge to main, matching the starter's own deployment default (Cloudflare Pages).
