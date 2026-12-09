<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Wspólny logger i helper błędów zachowujący cause

- **Plan**: context/changes/structured-logger-and-error-cause/plan.md
- **Scope**: Full plan (4 of 4 phases)
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-09
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 4 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS (jeden drobny dryf, F7) |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS (4.7 świadomie otwarte) |

Dowody: wszystkie kryteria Automated przeszły na końcowym stanie (lint, `astro check` 0/0/0, 582 testy jednostkowe, 221 integracyjnych, oba grepy = 0; `npm run smoke` przeszedł przy commicie fazy 4 i po nim zmieniła się tylko dokumentacja planu). Wszystkie zaplanowane zmiany mają werdykt MATCH; `git diff` potwierdza, że teksty komunikatów w 39 podmianach są identyczne bajt w bajt, a odpowiedzi, statusy i przekierowania we wszystkich 22 plikach z fazy 3 niezmienione.

## Findings

### F1 — Wartości z wierszy i danych wejściowych trafiają do logów przez `details` i `message`

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/lib/log.ts:95-99, src/lib/data-access-error.ts:56,64
- **Detail**: `serializeError` kopiuje `details` i `hint` jako tekst (do 2000 znaków). Postgres wkłada tam wartości: `Key (name)=(Pierogi) already exists.` (unique/FK) oraz `invalid input syntax for type date: "not-a-date"` w `message` (dokładnie ten błąd, kod 22007, ćwiczy nowy test integracyjny). Wartości pojawiają się trzy razy: w `DataAccessError.message`, w `details` i w łańcuchu `cause`; `stack` też zawiera `message`. Reguła planu i `CLAUDE.md` mówi „tylko identyfikatory, liczby, kody”. To nie jest regresja (stare `console.error(error)` ujawniało to samo), ale nowy logger tego nie naprawia, a właśnie pod to zaprojektowano maskowanie.
- **Fix A ⭐ Recommended**: Wyciąć wartości z `details` wzorcem `(kolumna)=(wartość)` → `(kolumna)=(…)` i usunąć wartości w cudzysłowach z `message`/`stack` przy serializacji w loggerze.
  - Strength: Zostaje nazwa kolumny i kod (najcenniejsze przy diagnozie), znika wartość; zmiana jest w jednym miejscu (`serializeInner`), a komunikaty dla użytkownika i `DataAccessError.message` zostają bez zmian.
  - Tradeoff: Wyrażenia regularne nie złapią każdego formatu komunikatu Postgresa; trzeba dopisać testy na typowe przypadki (23505, 23503, 22007).
  - Confidence: MED — wzorzec `Key (…)=(…)` jest stabilny, ale cytowane wartości w `message` różnią się między błędami.
  - Blind spot: Nie sprawdzono, jakie komunikaty zwraca Storage ani biblioteki zewnętrzne (Anthropic/OpenRouter).
- **Fix B**: Nie logować `details` w ogóle (zostaje `code`, `hint`, `status`) i skracać `message` do statycznego prefiksu.
  - Strength: Najprostsze i najbezpieczniejsze; zero ryzyka przecieku przez `details`.
  - Tradeoff: Tracimy nazwę kolumny/ograniczenia, więc diagnoza błędu 23505 wymaga zajrzenia do bazy.
  - Confidence: HIGH — prosta zmiana w jednej pętli.
  - Blind spot: `message` nadal może nieść wartości, jeśli nie zostanie skrócony.
- **Decision**: FIXED via Fix A: `scrubValues` w `serializeInner` wycina wartości z `message`, `stack`, `details`, `hint` (wzorce `Key (col)=(val)`, `Failing row contains (…)`, `invalid input syntax/value for …: "…"`); `DataAccessError.message` bez zmian; testy 23505/23503/23502/22007.

### F2 — Linia zastępcza loggera gubi pole `error`

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/log.ts:174-178
- **Detail**: Gdy `buildRecord` rzuci (getter rzucający w polu, `toJSON` rzucające, cykliczna instancja klasy przepuszczona przez `sanitize`), `emit` zapisuje tylko `{level, message, logError}`. Zgubiony zostaje zserializowany `error` z łańcuchem `cause`, czyli to, dla czego ta zmiana powstała: `log.error("x", { error, badField })` traci błąd bez śladu. Test „falls back to a minimal line” sprawdza tylko `level` i `message`, więc zostałby zielony.
- **Fix**: W `catch` najpierw spróbować `{level, message, requestId…, error: serializeError(fields?.error)}` (`serializeError` nie rzuca), dopiero potem linia minimalna; wzmocnić test o asercję na `error`.
- **Decision**: FIXED: `fallbackLine` zachowuje kontekst żądania i `serializeError(fields.error)`; test sprawdza `error` w linii zastępczej.

### F3 — Maskowanie kluczy ma luki, a obiekty nie-plain nie są sprawdzane

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/log.ts:19, 134
- **Detail**: Regex `(password|passwd|secret|authorization|cookies?|apikey|emails?|token)$` nie łapie `secretKey`, `serviceRoleKey`, `SUPABASE_KEY`, liczby mnogiej (`tokens`, `passwords`), `emailAddress`, `jwt`, `session`, `bearer`, `credentials`. Dodatkowo `sanitize` zwraca każdy obiekt nie-plain (instancja klasy, `Map`, `Headers`) bez zmian, więc jego klucze nie są maskowane, a `JSON.stringify` serializuje własne pola. Dziś wszystkie 30 wywołań podają skalarne identyfikatory, więc nic nie wycieka; to siatka bezpieczeństwa, która ma dziury dla przyszłych wywołań.
- **Fix**: Rozszerzyć regex o `tokens?|key|jwt|bearer|credential|session` z końcówką `s?` (dopasować, by nie łapać `monkey`) oraz obiekty nie-plain zamieniać na `"[object ClassName]"`; dopisać testy negatywne i pozytywne.
- **Decision**: FIXED: regex kluczy rozszerzony (key, jwt, bearer, credentials, session(id), emailAddress, liczba mnoga dla password/secret); obiekty nie-plain jako `[object Nazwa]`, `Date` jako ISO; testy.

### F4 — Brak limitu rozmiaru pól i skracania tekstów z wywołania

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/log.ts:121-144
- **Detail**: `sanitize` ogranicza tylko głębokość (5). Tablica z milionem elementów albo długi tekst w polu przechodzi w całości do jednej linii. Recenzent zgłosił to jako WARNING, ale obniżyłem: wszystkie 30 obecnych wywołań podaje skalarne identyfikatory plus `error`, więc dziś nic tego nie wywołuje.
- **Fix**: W `sanitize` ograniczyć tablice i obiekty (np. 50 elementów, potem `"[+N more]"`) i zastosować `truncate` do tekstów liści.
- **Decision**: FIXED: limit 50 wpisów na tablicę/obiekt, budżet 500 wartości na wywołanie (liczy też liście), teksty i `message` obcinane do 2000 znaków; test deterministyczny (rozmiar wyjścia, nie czas).

### F5 — Nieprzefiltrowane parametry ścieżki trafiają do logu

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/pages/api/plan/meals/[id]/remove.ts:44, src/pages/recipes/[id].astro, src/pages/recipes/[id]/edit.astro
- **Detail**: `mealId: context.params.id` i `recipeId: id` to surowe parametry URL. Faktycznie nie wyciekają: `removeMealFromPlan` i `getRecipe` wracają wcześniej dla nie-UUID (`UUID_PATTERN`), więc `catch` jest osiągalny dopiero po przejściu walidacji. Zależność jest jednak niejawna i może pęknąć przy refaktorze.
- **Fix**: Logować wartość po `z.uuid()` albo dodać komentarz przy `catch`, że id jest już zwalidowane przez repozytorium.
- **Decision**: SKIPPED: guard UUID w repozytorium istnieje; niski zysk z ruszania trzech plików.

### F6 — `requestId` z nagłówka `cf-ray` bez walidacji; trasa zastępcza to `pathname`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/request-context.ts:36
- **Detail**: Za Cloudflare nagłówek jest nadpisywany; lokalnie klient może wstawić dowolnie długą wartość (JSON escapuje, więc nie ma wstrzyknięcia linii). `requestId` nie służy do żadnych decyzji bezpieczeństwa. Zapasowa trasa `pathname` zastępuje wzorzec tylko przy pustym `routePattern` (zapasowy kontekst Astro). Nie sprawdziłem, co dostają nieznane URL-e na produkcji; jeśli `pathname`, to ma wysoką kardynalność.
- **Fix**: Przyjmować `cf-ray` tylko w formacie `/^[0-9a-f]{16}-[A-Z]{3}$/i` (inaczej UUID) i użyć `"unmatched"` zamiast `pathname`.
- **Decision**: FIXED: `cf-ray` tylko w formacie `^[0-9a-f]{16}-[A-Za-z]{3}$` (inaczej UUID), trasa zapasowa `"unmatched"`; `createRequestContext(request, routePattern)` bez `pathname`; testy zaktualizowane (zmiana wymagania).

### F7 — `ZodError` przechodzi przez `dbError`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: src/lib/services/shopping-list-repository.ts:119,125
- **Detail**: Plan zawężał `dbError` do błędów Supabase/Storage, a dwa z 39 miejsc owijają `ZodError` (`gaps.error`, `amounts.error`). Komunikat jest identyczny, `cause` to `ZodError` bez `code`. W zod 4 komunikat to JSON z ścieżkami i typami, bez wartości wejściowych. To świadoma decyzja z liczenia planu (39, kryterium grep) i jest nieszkodliwa.
- **Fix**: Zostawić; opcjonalnie dopisać jedną linię do planu, że 2 z 39 podmian dotyczą `ZodError`.
- **Decision**: SKIPPED: nieszkodliwy, spójny z liczbą 39 w planie.
