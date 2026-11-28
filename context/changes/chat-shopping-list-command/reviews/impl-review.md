<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Czat — tworzę listę zakupów dla wskazanych dni

- **Plan**: context/changes/chat-shopping-list-command/plan.md
- **Scope**: Full plan (3 of 3 phases)
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-11-28
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical 3 warnings 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Success Criteria: automated gates re-run during the review (npm test 322, npm run test:integration 192, lint, astro check, build) all green. Manual rows 3.7–3.13 were confirmed by the user; the diff cannot show live-model evidence by nature.

## Findings

### F1 — Lista z samych usuniętych przepisów da się zatwierdzić i zastępuje obecną listę pustą

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/create-shopping-list.ts:175-180
- **Detail**: Warunek "brak posiłków" liczy też posiłki z usuniętym przepisem. Gdy wszystkie posiłki w wybranych dniach mają usunięty przepis, szkic pokazuje "Na liście: 0 pozycji" i "Pominięte posiłki z usuniętych przepisów", a po zatwierdzeniu `createShoppingList` zastępuje bieżącą listę członka pustą.
- **Fix**: Po zbudowaniu szkicu rzucić `DraftRejectedError`, gdy `draft.items.length === 0` ("Posiłki w wybranych dniach pochodzą z usuniętych przepisów — nie ma z czego zrobić listy."), z testem jednostkowym lub integracyjnym.
- **Decision**: FIXED (Fix now) - DraftRejectedError when the built list has no items, plus integration test

### F2 — Uszkodzony wiersz bieżącej listy blokuje każdy nowy szkic z czatu

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/create-shopping-list.ts:171-174, src/lib/services/shopping-list-repository.ts:103-131
- **Detail**: `getCurrentShoppingList` rzuca przy niepoprawnych zapisanych `gaps`/`amounts`. Służy tu tylko do ostrzeżenia o zastąpieniu listy, a woła go `summarize` przez `Promise.all`. Jeden uszkodzony wiersz kończy każdą propozycję ogólnym "Nie udało się przygotować szkicu", chociaż `execute` nie czyta bieżącej listy i by się powiódł.
- **Fix**: Złapać błąd wokół odczytu bieżącej listy, zalogować i potraktować jako listę o nieznanym postępie (ostrzeżenie "Uwaga: zastąpi Twoją obecną listę." bez liczb).
- **Decision**: FIXED (Fix now) - readCurrentList catches and logs, warning shown without numbers (current = unknown), plus unit tests

### F3 — Test integracyjny zależy od zegara i przełomu doby

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/create-shopping-list.integration.test.ts:85,124-127
- **Detail**: `today` jest liczone raz przy deklaracji describe, a `summarize` liczy własne `todayInAppTimeZone()`. Uruchomienie przez północ czasu aplikacji przesuwa "dziś": `day(0)` wypada poza okno i asercje "Dziś"/"Jutro" przestają pasować.
- **Fix**: Zamrozić `Date` w teście (`vi.useFakeTimers({ toFake: ["Date"] })` z ustawioną godziną w środku dnia) tak, by wszystkie wywołania widziały ten sam "dziś".
- **Decision**: FIXED (Fix now) - Date frozen in the integration file (vi.useFakeTimers toFake Date, real timers restored in afterAll)

### F4 — Luki w pokryciu testami: izolacja użytkowników i błędy wykonania

- **Severity**: 👁 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/create-shopping-list.integration.test.ts, src/lib/assistant/create-shopping-list.test.ts
- **Detail**: Plik używa jednego użytkownika (jedna lista na członka), więc nie sprawdza, że podgląd nie liczy cudzych posiłków ani cudzej listy, a zatwierdzenie nie rusza cudzej listy (RLS jest ogólnie pokryte w testach izolacji, ale nie dla tej akcji). Nieprzetestowane jest też mapowanie błędów `execute` (`NoPlannedMealsError` po opróżnieniu planu między propozycją a zatwierdzeniem, ogólna awaria).
- **Fix A ⭐ Recommended**: Dopisać test z drugim użytkownikiem (podgląd, ostrzeżenie, zatwierdzenie) oraz test `execute` z oskryptowanym klientem lub opróżnionym planem.
  - Strength: Domyka to, co plan zaznacza jako ryzyko #4 (dostęp do cudzych danych) dla nowej akcji.
  - Tradeoff: Dwa sign-upy w pliku (limit 30 na 5 min wciąż daleko) i ok. 40 linii testu.
  - Confidence: HIGH — wzorzec `createUserPair` jest w add-recipe.integration.test.ts.
  - Blind spot: Czy `execute` z błędem DB da się deterministycznie wywołać na prawdziwej bazie.
- **Fix B**: Zostawić; izolację zapewniają RLS i istniejące testy `isolation.integration.test.ts`.
  - Strength: Zero dodatkowej pracy.
  - Tradeoff: Nowa akcja nie ma własnej asercji izolacji.
  - Confidence: MEDIUM — RLS nie jest tu zmieniane.
  - Blind spot: Nie sprawdzono, czy istniejące testy izolacji obejmują `shopping_lists`.
- **Decision**: FIXED via Fix A - second member (b) with meals on days 0-11 and own list: no leak into a's previews/lists, b's list untouched after approvals; execute-after-plan-emptied test (red when the NoPlannedMealsError mapping is disabled)

### F5 — Drobny dryf względem planu (kosmetyczny)

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: src/lib/assistant/create-shopping-list.ts:70, create-shopping-list.test.ts, create-shopping-list.integration.test.ts:150,197
- **Detail**: Komunikat okna jest dłuższy niż przykład w planie (nazywa też dzień spoza zakresu) — zaleta. Test odmian nie sprawdza "5 dni". Przypadek (1) integracyjny ma ręcznie policzone "3 pozycje" zamiast porównania z `buildShoppingList`, a (2) porównuje z `buildShoppingDraft` zamiast `createShoppingList`; ręcznie policzone ilości i tak asercją pilnują wyniku.
- **Fix**: Brak działań wymaganych; opcjonalnie dopisać "5 dni" w teście odmian.
- **Decision**: SKIPPED

### F6 — Podgląd to migawka, dwa zegary, niekanoniczny payload, dodatkowe zapytanie

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/assistant/create-shopping-list.ts:48-52,164,196; src/lib/services/shopping-list-repository.ts:60-77
- **Detail**: Zaakceptowane w planie: podgląd jest migawką, a `execute` czyta plan na nowo; okno sprawdza tylko propozycja. Poza tym `chat.ts` dostaje `today` z trasy, a `summarize` liczy własne (na przełomie doby model może dostać odmowę i ponowić); payload w szkicu to surowe daty modelu (normalizacja działa na obu ścieżkach); `buildShoppingDraft` ładuje katalog przed sprawdzeniem pustych wpisów (jedno zapytanie więcej niż dawniej).
- **Fix**: Brak działań wymaganych; opcjonalnie przekazać `today` przez `AssistantActionContext` i wrócić wcześniej z `buildShoppingDraft` przy braku wpisów.
- **Decision**: SKIPPED (accepted in the plan)
