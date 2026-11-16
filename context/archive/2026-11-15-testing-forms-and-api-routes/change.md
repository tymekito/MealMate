---
change_id: testing-forms-and-api-routes
title: Test rollout Phase 2 — forms and API routes (risk #3)
status: archived
created: 2026-11-15
updated: 2026-11-16
archived_at: 2026-11-16T09:06:25Z
---

## Notes

Open a change folder for rollout Phase 2 of context/foundation/test-plan.md: "Forms and API routes".
Risks covered: #3 (a member fills a form — recipe, meal in the plan, daily target — and the save ends in a 500, saves only partially, or saves values different from those entered, with no readable message; the entered data is lost). Test types planned: integration (API routes) + component where needed.
Risk response intent:
- #3: invalid form data yields a 4xx with a message, never a 500; the save is atomic (a bad line rolls back the whole recipe); what is saved equals what was entered. Challenge "the validation schema passes = the route handles the form"; avoid e2e where route integration suffices and avoid mocking the database in save tests. Reuse the local-Supabase integration harness and cookbook from Phase 1 (test-plan §6.2).
After creating the folder, follow the downstream continuation rule.
