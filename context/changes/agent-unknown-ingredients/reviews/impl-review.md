<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Agent a składniki spoza katalogu

- **Plan**: context/changes/agent-unknown-ingredients/plan.md
- **Scope**: Full plan (Phase 1 and 2 of 2)
- **Reviewed phases**: 1, 2
- **Date**: 2026-12-09
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 4 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Success Criteria: all 15 automated commands re-run on the committed code (`npm test` 659, `npm run test:integration` 234, `npm run lint`, `npx astro check` 0 errors, `npm run lint:ui`, `npm run build`); manual rows 2.8–2.12 confirmed by the user.

## Findings

### F1 — Containment matching has no word boundary and can swap an ingredient

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/ingredient-match.ts:24-26, 51; src/lib/assistant/find-ingredients.ts:67
- **Detail**: `containsEitherWay` uses raw `includes` in both directions. When the catalog holds a generic name, a more specific phrase that merely contains it is reported as `found` ("użyj tej nazwy"). Verified: "masło orzechowe" → „masło”, "mąka ryżowa" → „ryż”, "serek wiejski" → „ser”, "mleko kokosowe" → „mleko”. The model then uses the catalog name verbatim, the card shows no "(nowy składnik)", and the recipe gets the wrong ingredient's macros. The plan specified both-direction containment for "mąka pszenna typ 450" → „Mąka pszenna”, so the tests pin this behaviour and no negative case exists.
- **Fix**: Match on whole tokens (token-prefix) instead of raw `includes`. When the phrase is longer than the catalog name (the "phrase contains name" direction), return a distinct kind (for example `similar`) that the tool reports as "podobne: „X” — zapytaj użytkownika, czy to ten składnik", instead of "użyj tej nazwy". Keep "phrase shorter than name" ("mąka" → „Mąka pszenna”) as is. Add negative tests for the four examples above.
  - Strength: removes the silent swap, keeps the useful "mąka" → „Mąka pszenna” case, reuses the ambiguous/ask-the-member flow already in the tool.
  - Tradeoff: "mąka pszenna typ 450" now asks the member instead of resolving by itself; a small matcher and tool-output change plus tests.
  - Confidence: HIGH — false positives reproduced against the real matcher code.
  - Blind spot: how many real catalog entries are generic one-word names (the member's catalog was not inspected).
- **Decision**: FIXED via Fix A (word-level matching in three tiers, new `similar` result, tool line and prompt/description updated, negative tests; break-check red on both regressions)

### F2 — Catalog loaded in full, silently truncated at the 1000-row API cap

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/recipes-repository.ts:350-356 (called from find-ingredients.ts:87 and add-recipe.ts:219); supabase/config.toml:18 (`max_rows = 1000`)
- **Detail**: `listIngredientNames` has no `.range()` or limit. Members may insert catalog rows (RLS `ingredients_insert_authenticated`), so the shared catalog only grows. Past 1000 rows the alphabetical tail disappears without an error, `find_ingredients` answers "brak w katalogu" for ingredients that exist, and the model is told they will be saved as new — the duplicate problem this change exists to prevent. Already true for the recipe form and `summarizeAddRecipe`; this change makes correctness depend on it. Hosted `max_rows` was not verified.
- **Fix**: Page `listIngredientNames` with `.range()` until a short page (fixes all three callers), and log a warning with the row count when a page comes back full.
  - Strength: one change fixes the form, the draft summary and the tool; no new query shape.
  - Tradeoff: several round trips for a large catalog.
  - Confidence: MED — the cap is in the local config; the hosted setting is unverified.
  - Blind spot: current catalog size.
- **Decision**: FIXED via Fix (new `fetchAllPages` helper with range + exact count, used by `listIngredientNames`; warning logged on an empty page before the total; unit tests with a simulated API cap, break-check red on both regressions)

### F3 — The card text now reaches the model for every action

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/chat.ts:115-117
- **Detail**: `proposeDraft` appends `summary` to the tool result for all actions. For `create_shopping_list` and `add_meal_to_plan` the summary contains data read from the member's database (planned meals, recipe names), and names saved earlier from a web page flow into model context. No new exfiltration path (drafts still need approval; `read_recipe_page` is limited to member-typed addresses), and the text is data, but it widens what the model sees and the plan only needed it for `add_recipe`. Unverified: that the summary is never logged downstream (comment says so; none seen in the endpoint).
- **Fix**: Return the summary to the model only for actions that opt in (an optional field on `AssistantAction`, set for `add_recipe`), and add a test that the other actions' tool results do not carry it.
- **Decision**: FIXED via Fix (optional `summaryForModel` on `AssistantAction`, set only for `add_recipe`; tests for opted-in, default and add_recipe; break-check red on both regressions)

### F4 — Name normalisation is duplicated and inconsistent

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/lib/services/ingredient-match.ts:19-21 vs src/lib/assistant/add-recipe.ts:222, 228; src/lib/services/recipe-match.ts:15-17
- **Detail**: The matcher normalises with trim, collapsed whitespace and `toLocaleLowerCase("pl")`; `summarizeAddRecipe` uses `toLowerCase()` without trim or collapse; `normalize` is a copy of the one in `recipe-match.ts`. A catalog name with odd inner whitespace is "found" by the tool and flagged "(nowy składnik)" by the card.
- **Fix**: Export one normalisation helper and use it in the matcher and in `summarizeAddRecipe`.
- **Decision**: FIXED (partly, by choice): one `normalizeName` in `src/lib/services/normalize-name.ts`, used by `ingredient-match.ts` and `recipe-match.ts`; the copy is gone. `summarizeAddRecipe` was deliberately left alone: the `save_recipe` SQL matches names by `btrim` + `lower` without collapsing inner whitespace, so a collapsing normaliser in the card could call a name "known" that the database then inserts as a new row. The card must stay aligned with SQL. The leftover difference (card vs. matcher on odd inner whitespace) is accepted and documented in the helper's comment.

### F5 — Weak or missing test assertions

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/chat.test.ts (failure-message tests); src/lib/services/ingredient-match.test.ts
- **Detail**: The unexpected-failure test only asserts that the log was called once, not that it carries the tool name and the cause. No test covers the false positives from F1. The prompt sentinel test pins sentences, not behaviour (a limit of prompt tests, mitigated by the manual rows).
- **Fix**: Assert the log payload (`tool`, `error`) and add the F1 negative cases together with the F1 fix.
- **Decision**: SKIPPED (the F1 negative cases were added with the F1 fix; the log-payload assertion and the prompt-test limit are accepted)

### F6 — Tool input names have no length cap

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/find-ingredients.ts:24-48
- **Detail**: At most 30 names, but each name is unbounded and echoed back; duplicates yield duplicate lines; the catalog is re-normalised per row per name. Cost is bounded by the model's own output limit, so this is small.
- **Fix**: Cap each name (for example 100 characters) in the refinement and normalise the catalog once per call.
- **Decision**: SKIPPED (cost bounded by the model's own output limit; revisit if names ever come from outside the model)

### F7 — Exhausting the call limit can end a turn with no text

- **Severity**: 💡 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/chat.ts:24 (`MAX_MODEL_CALLS_PER_TURN = 5`), loop in `runAssistantTurn`
- **Detail**: The link flow needs read → find → add_recipe → reply (4 calls), leaving one retry. A failed `add_recipe` validation plus an ambiguous lookup can use all 5, and the turn then ends on a tool result with possibly empty text. Not introduced by this diff (the old limit had the same behaviour), but the new tool makes it likelier. Not verified in the endpoint or UI.
- **Fix**: When the loop ends without any text, return a short Polish fallback message from `runAssistantTurn`.
- **Decision**: FIXED. Verified the UI gap the report left open: the chat renders only text blocks of the history (`toVisibleMessages`) and ignores `result.text`, so a text-only fix would have been invisible. `runAssistantTurn` now appends a closing assistant message to `appendedMessages` (and `text`) when the turn produced no text and was not refused: "Szkic czeka na Twoje zatwierdzenie." when drafts exist, otherwise "Nie udało mi się dokończyć odpowiedzi. Napisz jeszcze raz, co chcesz zrobić." The history now ends on an assistant message instead of a lone `tool_result`. Tests: limit test updated (trailing assistant), two new closing tests, one test for no closing on reply/refusal; break-check red (3 tests).
