<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Data Isolation and Draft Approval Tests

- **Plan**: context/changes/testing-data-isolation-and-draft-approval/plan.md
- **Scope**: Full plan (Phases 1–6 of 6)
- **Reviewed phases**: 1, 2, 3, 4, 5, 6
- **Date**: 2026-11-27
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 5 warnings, 4 observations

## Verification evidence

- Git range `b6a83c8..5d8bf0e` (7 commits): 12 files; the diff matches the plan's file list exactly. `git diff --name-only -- src` lists only `src/test/**` and `*.integration.test.ts` files — no production code, migration or policy changed.
- Automated criteria re-run on a freshly reset database: `npm run test:integration` 160/160 across 11 files (new files: rest-isolation 77, api isolation 8, storage 10, drafts lib 17, drafts routes 8); `npm test` 267/267; `npm run lint` clean; `npx astro check` 0 errors (144 files); prettier clean on all changed files.
- Progress: 31 rows `[x]`, 0 pending, 0 without SHA. Manual rows have observable evidence (mutation-check output recorded per phase; user confirmations).
- Plan Adherence: every planned contract bullet is MATCH; no MISSING items. EXTRA (harmless): anon catalog + `ai_cost_this_month` checks, 401 across 5 routes, exact DTO-key checks, anon `download`.

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | WARNING |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | PASS    |

## Findings

### F1 — test-plan §6.4 misstates the catalog and anon behaviour

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: context/foundation/test-plan.md:170
- **Detail**: The `anon` bullet says the catalog (`ingredients`, `unit_conversions`) is "czytelny dla każdego i niezapisywalny". Both halves are wrong. The select policies are `to authenticated` only (supabase/migrations/20261111120000_ingredient_catalog.sql:48-57) and the test asserts anon reads empty catalogs (rest-isolation.integration.test.ts:695-703); members _can_ insert ingredients (`ingredients_insert_authenticated`, 20261115120000_recipe_library.sql:134), only update/delete are denied. The same bullet says anon "update/delete → 0 wierszy" but omits that anon UPDATE on `shopping_list_items` is refused with `42501` (column privilege revoked).
- **Fix**: Reword to "katalog czytelny dla zalogowanych członków, pusty dla anon; członek może dodać składnik, nie zmienić ani usunąć", and add the `shopping_list_items` anon-update `42501` exception.
- **Decision**: FIXED — Fix now: §6.4 anon/catalog bullet reworded (catalog readable by signed-in members, empty for anon, members may insert but not update/delete; shopping_list_items anon UPDATE is 42501).

### F2 — test-plan sign-up budget text is wrong and stale

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: context/foundation/test-plan.md:219 (and stale line 202)
- **Detail**: §6.6 says a full run uses 17 sign-ups (correct: 5 pair files × 2 + 6 single-user files + 1 global setup) but concludes "kilka kolejnych przebiegów w ciągu pięciu minut trafi w limit". With a limit of 30 per 5 min (supabase/config.toml:191), 2 × 17 = 34 > 30, so the _second_ full run inside five minutes already fails. The Phase 2 note at line 202 ("N+1 rejestracji") now understates the count. A rate-limit failure surfaces as the generic "Test user sign-up failed: …".
- **Fix**: Say "drugi pełny przebieg w ciągu 5 minut przekracza limit (2 × 17 > 30)" and update line 202 to point to the current count.
- **Decision**: FIXED — Fix now: §6.6 now says the second full run within 5 minutes exceeds the limit (2 x 17 > 30) with the breakdown; the Phase 2 note points to the current count.

### F3 — catalog tests mutate shared seed rows (destructive if a policy regresses)

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/test/isolation/rest-isolation.integration.test.ts:619-647
- **Detail**: "ingredients: B cannot rename or delete a catalog row" sends `update({name:"hijacked"})` and `delete()` against the seed ingredient `jajko` (`EGG`), and "unit_conversions" does the same to a seed conversion. The expectation is 0 rows, but if the policy ever regresses the test itself renames/deletes rows every parallel integration file depends on (EGG is used by all new files and older ones), producing a cascade of unrelated red tests until `db reset`. The failure would also hide its own cause.
- **Fix**: For `ingredients`, insert a catalog row through the allowed insert policy with `uniqueName("Isolation catalog")` and attempt the rename/delete on that row; for `unit_conversions` (no insert policy) keep the shared row but add a header comment naming the destructive-if-regressed failure mode.
  - Strength: A regression damages only a row the test created, so the failure stays local and readable.
  - Tradeoff: `unit_conversions` stays on a shared row; a few extra lines of fixture code.
  - Confidence: HIGH — the insert policy exists and is already used by `save_recipe`.
  - Blind spot: Whether a member-created ingredient can be cleaned up afterwards (not needed; leftovers go away with `db reset`).
- **Decision**: FIXED — Fix now: the ingredients case attacks a row the test inserted itself (uniqueName("Isolation catalog")); unit_conversions keeps the shared seed row with a destructive-if-regressed comment in the test and header. Mutation re-check: permissive ingredient update/delete policies turn exactly that test red.

### F4 — order-dependent "B has nothing yet" assertions

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/test/api/isolation.integration.test.ts:327-331 (also rest-isolation.integration.test.ts:604)
- **Detail**: "B's own reads … contain none of A's rows" asserts `getCurrentShoppingList(b) === null` and empty plan/target for B. That holds only because no earlier `it` builds a list for B; the file header claims order independence, and adding or reordering a B-list test would break it. The rest-isolation check `visibleRows(b,"shopping_lists")).toHaveLength(1)` is safe only because of `unique(user_id)`.
- **Fix**: Snapshot B's state first and assert "unchanged and contains none of A's ids" instead of "empty".
- **Decision**: FIXED — Fix now: api isolation "B's own reads" is snapshot-based (unchanged after A's rows exist, none of A's ids, then exactly B's own rows); rest-isolation no longer asserts an exact length of 1 for B's lists.

### F5 — helpers copy-pasted across five test files

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Pattern Consistency
- **Location**: rest-isolation:55, storage-isolation:49, api isolation:72, drafts.integration:61, assistant-drafts:93 (`TestUser`); seedRecipe/newRecipe in three files; `recipesNamed`/`draftRow` in two; two different `asUser`; scripted-Anthropic helpers at drafts.integration:78-115 duplicate chat.test.ts:15-52
- **Detail**: The interface `TestUser` is declared five times and `createUserPair`'s return type is written inline (supabase.ts:46-49). A change to an SDK `Usage`/`Message` field or to the recipe fixture needs edits in several files. Test-plan §6 already points new authors at `src/test/integration/` for shared helpers.
- **Fix**: Export `TestUser` from `src/test/integration/supabase.ts` (use it in `createUserPair`), and move `seedRecipe`, `draftRow` and the shared `asUser` variant into a helper under `src/test/integration/`; leave the model-message helpers as a follow-up.
  - Strength: One definition per helper; the cookbook can name it.
  - Tradeoff: Touches five committed, mutation-verified files — each needs a re-run of its gates.
  - Confidence: MED — behaviour is unchanged, but the `asUser` variants differ slightly.
  - Blind spot: Whether the two `asUser` versions can be unified without changing their typing.
- **Decision**: FIXED — Fix now (partly): TestUser exported from src/test/integration/supabase.ts and used by all five files; new src/test/integration/fixtures.ts exports saveEggRecipe, draftRow, recipesNamed. The two asUser variants stay local (they close over each file's hoisted holder and differ in typing); the scripted-model helpers stay a follow-up.

### F6 — test-plan edits beyond the Phase 6 contract

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: context/foundation/test-plan.md (§3 Phase 2 row; §6.2 line; §6.4/§6.5 mutation paragraphs; extra §6.6 bullets)
- **Detail**: The plan said "mark the §3 Phase 3 row complete; leave §1–§2 untouched". The commit also carries the pre-existing uncommitted Phase 2 row change (`complete` + archive path; the archive folder exists, so it is accurate), prettier's re-padding of the whole §3 table, a one-line §6.2 edit (the "one user per file" rule now has an exception), mutation-check paragraphs and extra §6.6 bullets. The Phase 2 row was accepted explicitly at commit time.
- **Fix**: Record these as an addendum in plan.md so the plan stays the source of truth.
- **Decision**: FIXED — Fix now: addendum recorded in plan.md (before References).

### F7 — assertions pinned to third-party strings and exact shapes

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: storage-isolation.integration.test.ts:191-198, :277; rest-isolation.integration.test.ts:545; drafts.integration.test.ts:520; assistant-drafts.integration.test.ts:263,374
- **Detail**: An exact `toEqual` on the batch `createSignedUrls` result includes Storage's error sentence and both `signedURL`/`signedUrl` keys; `403` is pinned for the `<B>/../<A>/` key although the mechanism is unknown; `"permission denied"` and the product string "Dane szkicu są nieprawidłowe." are matched literally. These break on a supabase-js/storage upgrade or copy edit without an isolation regression.
- **Fix**: Assert `error` non-null and `signedUrl` null for batch signing, a refusal (any 4xx) for the traversal key, and status plus a non-empty error for the draft failure message.
- **Decision**: FIXED — Fix now: batch signing asserts error/signedUrl null without pinning Storage's sentence; the traversal key asserts any 4xx plus byte-for-byte intact; "permission denied" replaced by 42501 + non-empty message; draft failure asserts failed + non-empty error; DTO checks use required keys + no payload (expectDraftDto).

### F8 — weak spots that could hide a failure

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: api isolation:357 and :363-408; drafts.integration:479; assistant-drafts:234-236; storage-isolation:202-230; rest-isolation:404-413
- **Detail**: `(await entryIdsOn(a, date))[0] ?? ""` would call the remove route with an empty id (a 401 would still be returned and stay green); the five 401 handler calls are built eagerly and run concurrently; `approveDraft`'s result is discarded at drafts.integration:479; the foreign-vs-random-UUID comparison exists only for `approve`, although §6.4 states it generally; B's storage upload/update refusal has no in-test control that the same call succeeds in B's own folder; the forged-`user_id` insert has no same-test control that the identical body with B's id succeeds (only `meal_plan_entries` has one). Note: a reviewer's concern that the `..` key test is vacuous is refuted by the Phase 3 mutation check — it went red when the insert policy was loosened.
- **Fix**: Throw on an empty entry id, await the 401 calls one by one, assert the discarded result, and add the missing in-test controls.
- **Decision**: FIXED — Fix now: empty entry id throws; the 401 calls run sequentially; the discarded approveDraft result is asserted; reject has the foreign-vs-random UUID comparison; storage has B-own upload/update controls; the forged-user_id insert has a same-test B-own control (shopping_lists uses a freeOwnSlot hook for unique(user_id)).

### F9 — header comments overstate or contradict themselves

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: rest-isolation.integration.test.ts:33-35; api isolation:42; headers of all five new files
- **Detail**: The rest-isolation header says that for append-only tables "A's own attempt matches 0 rows too, which the tests pin", but that is pinned only for delete (:392-399); the update control runs only when `ownPatch !== null` (:373). Tests of B's update/delete on tables with no such policy carry no ownership signal — they pin the append-only design. Every header also carries a "Confirmed on the first live run" history paragraph beside "never from a run", which conflicts and goes stale. api isolation:42 says "Phase 1", which in test-plan.md means a different phase.
- **Fix**: Reword the rest-isolation claim to the verbs actually pinned, mark append-only cases as "append-only pin", trim the history paragraphs to the observed contract, and cite the file path instead of "Phase 1".
- **Decision**: FIXED — Fix now: rest-isolation header names the verbs actually pinned and marks append-only pins; the "confirmed on the first live run" history paragraphs are trimmed in all five headers; "Phase 1" replaced by the file path; dead code in proposeViaModel removed.

## Triage summary

Fixed: F1, F2, F3, F4, F5 (partly — see above), F6, F7, F8, F9 (9 of 9). Skipped/accepted/dismissed: none.
Verified after the fixes (fresh `db reset`): integration 160/160 across 11 files (same per-file counts as before), lint clean, `astro check` 0 errors, prettier clean on all test code; mutation re-checks (ingredient update/delete permitted; storage policies loosened) turn the expected tests red.
Follow-ups left open: scripted-model helpers shared with chat.test.ts; unifying the two `asUser` variants.

## Post-review note (2026-11-27)

While the fixes were waiting to be committed, the `chat-add-recipe-command` change (S-05) landed in HEAD (`15cbd7b..11195a3`): `assistantActions` now holds the real `add_recipe` action, and `AssistantTurnDeps` requires a `context`. `drafts.ts`, `repository.ts`, the `assistant_drafts` policies and all migrations are unchanged, so the pinned changed-payload gap (test-plan §6.6) now applies to a real action and its follow-up is due. test-plan §6.5/§6.6 were corrected accordingly; the Phase 3 tests are unaffected because they use a test-only action and mock the registry.
