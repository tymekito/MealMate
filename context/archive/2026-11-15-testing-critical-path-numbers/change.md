---
change_id: testing-critical-path-numbers
title: Test rollout phase 1 — critical-path numbers (shopping list totals, recipe macros)
status: archived
created: 2026-11-15
updated: 2026-11-15
archived_at: 2026-11-15T19:34:02Z
---

## Notes

Open a change folder for rollout Phase 1 of context/foundation/test-plan.md: "Critical-path numbers".
Risks covered: #1 (the shopping list drops or duplicates an ingredient, so the member comes home from the store without a product), #2 (a recipe shows missing or wrong kcal/protein/fat/carbs with no "incomplete" signal). Test types planned: unit + integration (local Supabase).
Risk response intent:
- #1: for a known multi-day plan, every ingredient appears exactly once with its total in grams; a missing unit conversion or a deleted recipe shows up as a visible gap on the list, not as a silently vanished item (oracle from hand-computed values per the PRD, not from the implementation).
- #2: a recipe with an ingredient lacking nutrition data or a unit conversion is marked "incomplete" and names the missing ingredient; a complete recipe yields values matching a hand calculation.
After creating the folder, follow the downstream continuation rule.
