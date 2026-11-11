<!-- PLAN-REVIEW-REPORT -->
# Plan Review: Silnik przeliczeń jednostek i wartości odżywczych

- **Plan**: context/changes/unit-and-nutrition-conversion-engine/plan.md
- **Mode**: Deep
- **Date**: 2026-11-11
- **Verdict**: REVISE
- **Findings**: 1 critical, 2 warnings, 2 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | PASS |
| Blind Spots | WARNING |
| Plan Completeness | FAIL |

## Grounding
6/6 paths ✓, 5/5 symbols ✓, brief↔plan ✓

## Findings

### F1 — Alias Vitest `@` → `./src` nie zadziała

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 2 — #1 Runner testów
- **Detail**: Vite używa względnych wartości aliasu dosłownie, bez zamiany na ścieżki w systemie plików; importy `@/…` w testach się nie rozwiążą i `npm test` padnie od razu.
- **Fix**: Zamienić `./src` na ścieżkę absolutną (`fileURLToPath(new URL("./src", import.meta.url))`) albo `resolve.tsconfigPaths: true`.
- **Decision**: FIXED (Fix in plan)

### F2 — CI stosuje migrację innym CLI Supabase (v3) niż lokalnie (v2)

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 1 / Testing Strategy
- **Detail**: `supabase/setup-cli@v1` z `version: latest` (ci.yml:37) instaluje v3.1.0, a lokalnie działa devDependency v2.122.0; weryfikacja migracji i seeda w CI odbywa się innym głównym wydaniem CLI.
- **Fix**: W fazie 1 przypiąć `version: 2.122.0` w kroku setup-cli w `.github/workflows/ci.yml`.
- **Decision**: FIXED (Fix in plan)

### F3 — Wygenerowany plik typów na pewno nie przejdzie lintu

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 1 — #3 Typy bazy
- **Detail**: `stylisticTypeChecked` (eslint.config.js:17) wymaga `interface` zamiast `type Database = {…}` i odrzuca sygnatury indeksu; dochodzi `prettier/prettier`. Warunkowy ignore w planie sprawi, że kryterium 1.3 padnie przy pierwszym uruchomieniu.
- **Fix**: Dodać `eslint.config.js` do zmian fazy 1 z bezwarunkowym ignorem `src/db/database.types.ts`.
- **Decision**: FIXED (Fix in plan)

### F4 — Opis CI w CLAUDE.md się zdezaktualizuje

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 2 — #3 Dokumentacja konwencji
- **Detail**: Plan aktualizuje tylko sekcję Commands; CLAUDE.md:57 nadal mówi, że CI „runs lint + astro check + build”.
- **Fix**: Rozszerzyć kontrakt o aktualizację zdania w sekcji CI.
- **Decision**: FIXED (Fix in plan)

### F5 — Wdrożenie na produkcję pomija `supabase login`

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 3 — #3 Wdrożenie migracji
- **Detail**: `supabase link` wymaga wcześniejszego `npx supabase login`, a `link`/`db push` pytają o hasło bazy; plan podaje tylko link i push.
- **Fix**: Dopisać `npx supabase login` przed `link` i informację o haśle bazy.
- **Decision**: FIXED (Fix in plan)
