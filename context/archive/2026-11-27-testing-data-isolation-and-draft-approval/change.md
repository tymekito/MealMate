---
change_id: testing-data-isolation-and-draft-approval
title: Test data isolation between users and draft approval lifecycle
status: archived
created: 2026-11-27
updated: 2026-11-27
archived_at: 2026-11-27T20:44:13Z
---

## Notes

Open a change folder for rollout Phase 3 of context/foundation/test-plan.md: "Data isolation and draft approval". Risks covered: #4, #5. Test types planned: integration (two users, draft lifecycle).
Risk response intent: #4 — user B gets 404/no data when reading, editing and deleting user A's recipes, plans and shopping lists, both through the API and directly through the database REST layer (anonymous-only access is not enough). #5 — without approval the database does not change; double approval writes once; the saved result matches the shown draft and a changed payload is rejected (a model mock returning a perfect draft as the only case is not enough).
After creating the folder, follow the downstream continuation rule.
