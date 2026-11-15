---
change_id: shopping-list-from-plan
title: Shopping list from plan
status: archived
created: 2026-11-15
updated: 2026-11-15
archived_at: 2026-11-15T18:11:19Z
---

## Notes

- 2026-11-15: planning paused. S-04 reads from the S-03 day meal plan (`day-meal-plan-with-targets`), which is not planned yet; S-02 (`recipe-library-with-macros`) is planned but not implemented. Decision: plan S-03 first, then resume with `/10x-plan shopping-list-from-plan` against the settled meal-plan contract (servings per meal, recipe link, behaviour on recipe deletion).
- 2026-11-15: resumed and planned against the S-03 plan (`context/changes/day-meal-plan-with-targets/plan.md`, `loadPlanEntries`). Implementation still requires S-02 and S-03 to be implemented first.
- F-01 is ready to use: `toGrams` (`src/lib/services/unit-conversion.ts:18`) reports `missing_conversion` / `unknown_ingredient` instead of guessing — the list must surface such lines, not drop them (roadmap F-01 risk).
