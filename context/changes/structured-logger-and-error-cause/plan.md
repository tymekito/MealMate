# Wspólny logger i helper błędów zachowujący cause — Implementation Plan

## Overview

Budujemy dwa wspólne elementy, na których opierają się dalsze poprawki z audytu obserwowalności (`context/audits/observability/2026-12-09_login-shopping-list-chat-draft-recipe-from-link.md`, §6 punkty 1 i 2): **(1)** logger z kontekstem żądania (trasa, id żądania, użytkownik) i **(2)** helper `dbError` zwracający `DataAccessError`, który zachowuje `cause` oraz `code`/`details`/`hint`/`status` błędu Supabase. Następnie przepinamy na nie istniejący kod: 39 `throw` w repozytoriach i 30 `console.error`. Odpowiedzi dla użytkownika, statusy HTTP i teksty komunikatów się nie zmieniają — zmienia się to, co trafia do logów, i to, że nic nowego nie może już wrócić do surowego `console`.

## Current State Analysis

- **Logowanie:** 30 surowych `console.error` w `src/` (19 w trasach i serwisach, 11 gołych `console.error(error)` w stronach `.astro`), każdy z `eslint-disable no-console`. Żaden nie niesie trasy, użytkownika ani id żądania. Reguła `no-console` to dziś tylko `warn` (`eslint.config.js:25`); skrypty mają wyjątek (`eslint.config.js:77`).
- **Błędy repozytoriów:** 39 miejsc `throw new Error(\`Failed to X: ${error.message}\`)` w 6 plikach: `recipes-repository.ts` (12), `meal-plan-repository.ts` (7, bez strażnika argumentów), `assistant/repository.ts` (7), `shopping-list-repository.ts` (6), `ingredient-catalog.ts` (4), `daily-targets-repository.ts` (3), plus miejsca Storage w `recipes-repository.ts`. Gubią `code`, `details`, `hint`, `status` i nie ustawiają `cause`. `cause` ustawia tylko 5 miejsc w `src/lib/assistant/*`.
- **Middleware:** `src/middleware.ts` ma jedną funkcję `onRequest`: tworzy klienta Supabase, woła `getUser()`, ustawia `locals.user`, przekierowuje chronione trasy. Nie zna kontekstu żądania.
- **Runtime:** Worker ma `nodejs_compat` (`wrangler.jsonc:6`) i włączone `observability` (`wrangler.jsonc:12-14`), więc `AsyncLocalStorage` z `node:async_hooks` jest dostępne w workerd. `APIContext.routePattern` istnieje w typach Astro (`node_modules/astro/dist/types/public/context.d.ts:583`).
- **Testy:** żaden test nie sprawdza treści komunikatów `Failed to …`; testy tras wołają handlery bez middleware i mockują `@/lib/supabase`, bo `astro:env/server` nie jest rozwiązywalne w Vitest (`src/test/integration/route-context.ts`).

## Desired End State

- Każda linia logu z kodu aplikacji to **jedna linia JSON** z polami `level`, `message`, `route`, `requestId`, `method`, `userId` (gdy znany), dodatkowe pola oraz `error` zserializowany jawnie: `name`, `message`, `stack`, `code`, `details`, `hint`, `status` i łańcuch `cause`.
- Każdy błąd Supabase (Postgrest i Storage) rzucony przez repozytoria to `DataAccessError` z tą samą treścią komunikatu co dziś i z `cause`.
- W `src/**` surowy `console` jest błędem lintu (wyjątek: moduł loggera), a konwencja jest zapisana w `CLAUDE.md`.
- Weryfikacja: testy jednostkowe i integracyjne, lint, `astro check`, build, smoke, oraz ręczne potwierdzenie w runtime workerd, że kontekst żądania dociera do logu.

### Key Discoveries:

- `src/lib/services/recipes-repository.ts:241-247` — wzorzec do zachowania: najpierw rozgałęzienie po `error.code` (`RecipeNotFoundError`, `UnknownIngredientError`), dopiero potem ogólny `throw`. Zmieniamy tylko ten ostatni.
- `src/lib/services/meal-plan-repository.ts:43` — jedyny `throw new Error("Failed to …")` w repozytoriach, który nie zawija błędu Supabase (strażnik argumentów) — nie ruszamy.
- `node_modules/@supabase/storage-js` — `StorageError` ma `status` i `statusCode`, a PostgrestError `code`/`details`/`hint`; helper i serializacja muszą obsłużyć oba oraz zwykłe `Error`.
- `src/lib/assistant/drafts.ts:79` zapisuje w kolumnie draftu tylko `error.message` (zwracane klientowi) — `DataAccessError` zachowuje dotychczasowy tekst, więc to zachowanie się nie zmienia.
- Dyrektywy `eslint-disable no-console` staną się zbędne po konwersji; ESLint ostrzega o nieużywanych dyrektywach, więc usuwamy je razem z konwersją wywołań.

## What We're NOT Doing

- Nie dodajemy logowania w miejscach, które dziś milczą (audyt, punkty 3–7): błąd `getUser()` w middleware, `AnthropicError` w czacie, `recordUsage`, `runAction`, `preferences.ts:40`, narzędzie czytania stron, endpointy auth. Konwertujemy tylko istniejące wywołania.
- Nie zmieniamy statusów HTTP, przekierowań ani komunikatów dla użytkownika (np. 10 stron SSR nadal zwraca 200 przy błędzie — punkt 5 audytu).
- Nie zmieniamy logiki middleware (autoryzacja, przekierowania, obsługa `getUser()`) — tylko owijamy żądanie w kontekst.
- Brak trackera błędów, loggera po stronie przeglądarki i konfiguracji próbkowania/retencji.
- Brak `version_metadata` i identyfikacji wydania (punkt 10 audytu); format loggera pozwala dodać pole później bez zmiany wywołań.
- Nie zmieniamy sposobu zapisywania błędu w tabeli `assistant_drafts` ani tego, co widzi użytkownik.

## Implementation Approach

Trzy niezależne warstwy, budowane od dołu: `request-context` (AsyncLocalStorage, bez zależności), `log` (czyta kontekst, serializuje błędy) i `data-access-error` (czysta klasa + fabryka). Middleware tylko otwiera kontekst. Potem mechaniczna migracja: najpierw repozytoria (rzucanie), potem miejsca wywołań (logowanie), na końcu egzekwowanie lintem. Egzekwowanie wchodzi dopiero po konwersji wszystkich wywołań, żeby lint nie blokował pracy między fazami. Zachowanie użytkownika jest niezmienne w każdej fazie, więc każdą można zacommitować osobno.

## Critical Implementation Details

- **Kolejność w middleware:** kontekst (trasa, id żądania, metoda) tworzymy przed `getUser()`, a `userId` dopisujemy do tego samego obiektu po jego zakończeniu; cały dotychczasowy kod (łącznie z `next()` i przekierowaniami) wykonuje się wewnątrz `runWithRequestContext`, żeby renderowanie strony i handler trasy były w zasięgu kontekstu. Nieznany `routePattern` → zapasowo `pathname`; id żądania: nagłówek `cf-ray`, w przeciwnym razie `crypto.randomUUID()`.
- **Moduły loggera i kontekstu muszą być czyste:** bez importów `astro:*`, `@/lib/supabase` i bez zależności od `locals` — inaczej nie da się ich importować w testach Vitest (`node` environment). Poza kontekstem żądania (testy, skrypty) logger działa bez pól kontekstu.
- **Serializacja błędów jest jawna:** własne właściwości `Error` są nieenumerowalne, więc `JSON.stringify(error)` daje `{}`. Logger kopiuje pola ręcznie, idzie po `cause` z limitem głębokości i ochroną przed cyklami, skraca długie `stack`/`details`. Logger nie może nigdy rzucać (nieserializowalne pole, BigInt, cykl → minimalna linia zastępcza).
- **Prywatność:** do logów trafiają tylko identyfikatory, liczby i nazwy kodów — nigdy wartości z formularzy, treści przepisów, adresy e-mail ani payloady. Jako siatka bezpieczeństwa logger maskuje klucze pól o nazwach typu `password`, `token`, `authorization`, `cookie`, `apikey`, `email`. `details` z Postgresa może zawierać wartości wiersza (np. `Key (…)=(…)`), więc jest skracane.

## Phase 1: Fundament — kontekst żądania, logger, DataAccessError

### Overview

Dodaje trzy nowe moduły z testami jednostkowymi i owija żądanie w kontekst w middleware. Brak zmian w istniejących wywołaniach i w odpowiedziach aplikacji.

### Changes Required:

#### 1. Kontekst żądania

**File**: `src/lib/request-context.ts` (nowy) oraz `src/lib/request-context.test.ts`

**Intent**: Jedno miejsce przechowujące kontekst bieżącego żądania w `AsyncLocalStorage`, tak aby warstwy bez dostępu do `locals` (repozytoria, serwisy) mogły dołączać go do logów.

**Contract**: Typ `RequestContext { requestId: string; method: string; route: string; userId?: string }`; `runWithRequestContext(ctx, fn)`, `getRequestContext()` (zwraca `undefined` poza żądaniem), `setRequestUserId(id)` (mutuje bieżący kontekst), oraz czysta funkcja `createRequestContext(request, routePattern, pathname)` budująca kontekst z nagłówka `cf-ray` (zapasowo UUID) i trasy (zapasowo `pathname`). Testy: propagacja przez `await`, izolacja równoległych żądań, brak kontekstu poza `run`, budowanie id i trasy.

#### 2. Helper błędów danych

**File**: `src/lib/data-access-error.ts` (nowy) oraz `src/lib/data-access-error.test.ts`

**Intent**: Zastąpić powtarzane `new Error(\`…${error.message}\`)` jedną fabryką, która nie gubi przyczyny.

**Contract**: `class DataAccessError extends Error` z `cause`, `code?`, `details?`, `hint?`, `status?`; `dbError(message: string, source)` zwraca `DataAccessError` o treści `` `${message}: ${source.message}` `` (identycznej z dzisiejszą), z `cause = source` i skopiowanymi polami. `source` to dowolny obiekt z `message` — Postgrest, Storage (`statusCode` mapowane na `code`, gdy brak `code`) lub zwykły `Error`. Testy: kopiowanie pól dla każdego rodzaju, treść komunikatu, zachowanie `cause`, `instanceof Error`.

#### 3. Logger

**File**: `src/lib/log.ts` (nowy) oraz `src/lib/log.test.ts`

**Intent**: Strukturalny logger, który dokleja kontekst żądania i serializuje błędy bez utraty przyczyny.

**Contract**: `log.debug|info|warn|error(message: string, fields?: Record<string, unknown> & { error?: unknown })`. Każde wywołanie emituje jedną linię JSON przez metodę `console` odpowiadającą poziomowi (`console.error` dla `error`, itd.) — to jedyny plik, w którym surowy `console` jest dozwolony. Pola: `level`, `message`, kontekst żądania (jeśli jest), pola wywołania po masce kluczy wrażliwych, `error` jako wynik wyeksportowanej `serializeError(error)`. Testy (spy na `console`): kształt linii, mapowanie poziomu na metodę, scalanie kontekstu, serializacja `DataAccessError`, PostgrestError, `StorageError`, zwykłego `Error`, wartości nie-błędowej, łańcucha `cause`, cyklu i limitu głębokości, maskowanie kluczy, odporność na pole nieserializowalne.

#### 4. Middleware

**File**: `src/middleware.ts`

**Intent**: Otworzyć kontekst żądania na początku obsługi i dopisać do niego użytkownika po ustaleniu, kim jest.

**Contract**: Całe obecne ciało `onRequest` (klient Supabase, `getUser()`, `locals.user`, przekierowanie chronionych tras, `next()`) wykonuje się wewnątrz `runWithRequestContext(createRequestContext(...), …)`. Po ustawieniu `locals.user` wywołujemy `setRequestUserId` (gdy użytkownik jest). Logika autoryzacji i odpowiedzi pozostają bez zmian. Middleware nie jest testowane jednostkowo (importuje `astro:middleware`); weryfikujemy je ręcznie w runtime.

### Success Criteria:

#### Automated Verification:

- Nowe testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzanie typów Astro przechodzi: `npx astro check`
- Build produkcyjny przechodzi: `npm run build`

#### Manual Verification:

- W runtime workerd (`npm run preview` po buildzie, lokalny Supabase uruchomiony, zalogowany użytkownik) tymczasowe wywołanie `log.error("probe", { error: dbError("forced", { message: "x", code: "42501" }) })` we frontmatter wybranej strony daje w terminalu jedną linię JSON z `route` (np. `/recipes/[id]` dla strony przepisu), `requestId`, `userId` i `error.cause` z `code`; zmiana wycofana

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: Repozytoria zachowują przyczynę

### Overview

Wszystkie 39 miejsc zawijających błąd Supabase w repozytoriach przechodzi na `dbError`. Komunikaty zostają identyczne, więc nic poza zawartością `cause` się nie zmienia.

### Changes Required:

#### 1. Repozytoria serwisów

**File**: `src/lib/services/recipes-repository.ts`, `meal-plan-repository.ts`, `shopping-list-repository.ts`, `daily-targets-repository.ts`, `ingredient-catalog.ts`

**Intent**: Każde `throw new Error(\`Failed to X: ${error.message}\`)` zamienić na `throw dbError("Failed to X", error)`, w tym miejsca Storage (`upload`, `createSignedUrls`).

**Contract**: Wszystkie rozgałęzienia po `error.code` stoją przed ogólnym `throw` i zostają bez zmian (`recipes-repository.ts:241-247`). Strażnik `meal-plan-repository.ts:43` pozostaje zwykłym `Error`. Treść komunikatów bez zmian.

#### 2. Repozytorium asystenta

**File**: `src/lib/assistant/repository.ts`

**Intent**: Te same zamiany dla 7 miejsc (szkice, `ai_usage`, koszt miesięczny).

**Contract**: Jak wyżej; nie zmieniamy tego, kto je łapie ani co z nimi robi (`chat.ts`, `drafts.ts`).

#### 3. Test integracyjny

**File**: `src/lib/services/data-access-errors.integration.test.ts` (nowy)

**Intent**: Udowodnić na prawdziwym Supabase, że prawdziwy błąd bazy przechodzi przez repozytorium jako `DataAccessError` z kodem i przyczyną.

**Contract**: Wywołanie funkcji repozytorium z wejściem, które powoduje błąd Postgresa (np. `getTargetForDate` z niepoprawną datą → błąd składni daty), oczekiwane: `DataAccessError`, `code` równe kodowi Postgresa, `cause` ustawione, komunikat zaczyna się od dotychczasowego prefiksu. Harness: `src/test/integration/`.

### Success Criteria:

#### Automated Verification:

- Lint i typy przechodzą: `npm run lint` oraz `npx astro check`
- Testy jednostkowe przechodzą: `npm test`
- Testy integracyjne (w tym nowy) przechodzą przy działającym Supabase: `npm run test:integration`
- W repozytoriach nie zostało `throw new Error(` z interpolowanym `error.message`: `grep -rnE "throw new Error\(\`[^\`]*error\.message" src/lib/services src/lib/assistant/repository.ts` zwraca 0 wierszy

#### Manual Verification:

- W `npm run dev` zwykłe ścieżki działają jak przed zmianą: lista przepisów, dodanie posiłku do planu, utworzenie listy zakupów, zapis celu dziennego

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Miejsca wywołań na loggerze

### Overview

30 wywołań `console.error` przechodzi na `log.error`. Teksty komunikatów, które już istnieją, zostają jako `message`; jedenaście gołych `console.error(error)` w stronach dostaje komunikat. Odpowiedzi dla użytkownika się nie zmieniają.

### Changes Required:

#### 1. Trasy API i serwisy

**File**: `src/pages/api/plan/meals/index.ts`, `src/pages/api/plan/meals/[id]/remove.ts`, `src/pages/api/recipes/index.ts`, `src/pages/api/recipes/[id].ts`, `src/pages/api/shopping-list/index.ts`, `src/pages/api/shopping-list/items/[id].ts`, `src/lib/services/recipe-request.ts`, `src/lib/services/recipes-repository.ts`

**Intent**: Zamienić `console.error(msg, error)` na `log.error(msg, { error })`, dodając identyfikatory już dostępne w zasięgu (np. id przepisu, id pozycji), bez nowych zapytań.

**Contract**: `recipes-repository.ts` ma dwa wywołania w jednej funkcji (`removeRecipePhotos`), z których jedno loguje tylko `error.message` — oba przechodzą na `log.error("Failed to remove recipe photos", { error })`. Usuwamy odpowiadające im dyrektywy `eslint-disable no-console`.

#### 2. Moduły asystenta

**File**: `src/lib/assistant/chat.ts`, `add-recipe.ts`, `add-meal-to-plan.ts`, `create-shopping-list.ts`

**Intent**: Te same zamiany dla 7 wywołań; nazwy akcji i narzędzi (`action.name`, `tool.name`) jako pola zamiast interpolacji w komunikacie, gdzie to możliwe bez zmiany sensu.

**Contract**: Zachowują się dotychczasowe odpowiedzi dla modelu i użytkownika (`toolError`, `DraftRejectedError` itd.).

#### 3. Strony `.astro`

**File**: `src/pages/dashboard.astro`, `settings.astro`, `recipes/index.astro`, `recipes/new.astro`, `recipes/[id].astro`, `recipes/[id]/edit.astro`, `plan/[date].astro`, `plan/[date]/add.astro`, `shopping/index.astro`, `shopping/new.astro`

**Intent**: Każde gołe `console.error(error)` zamienić na `log.error("<co się nie załadowało>", { error })`, żeby linia mówiła, która operacja padła; trasa i użytkownik dochodzą z kontekstu żądania.

**Contract**: Stan błędu na stronie (karta błędu, status 200) pozostaje bez zmian — to osobna poprawka audytu.

### Success Criteria:

#### Automated Verification:

- Lint przechodzi bez ostrzeżeń o nieużywanych dyrektywach: `npm run lint`
- Testy jednostkowe i integracyjne przechodzą: `npm test` oraz `npm run test:integration`
- Build przechodzi: `npm run build`
- Poza modułem loggera nie ma wywołań `console.*` w `src/`: `grep -rnE "console\.(log|error|warn|info|debug)\(" src --include=*.ts --include=*.tsx --include=*.astro --exclude=log.ts --exclude=*.test.ts` zwraca 0 wierszy

#### Manual Verification:

- W `npm run dev` wymuszony błąd w trasie API i na stronie (tymczasowy `throw dbError(...)` w funkcji repozytorium, potem wycofany) daje w terminalu jedną linię JSON z `route`, `requestId`, `userId` i łańcuchem `cause` z `code`
- Ten sam wymuszony błąd pokazuje użytkownikowi dokładnie ten sam komunikat lub kartę błędu co przed zmianą

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 4: Egzekwowanie i dokumentacja

### Overview

Zamykamy drzwi przed powrotem starych wzorców (lint) i zapisujemy konwencję, żeby kolejny agent korzystał z loggera i `dbError`.

### Changes Required:

#### 1. Reguła lint

**File**: `eslint.config.js`

**Intent**: Podnieść `no-console` z `warn` do `error` w kodzie aplikacji, z wyjątkiem modułu loggera.

**Contract**: Bazowa reguła `no-console` ustawiona na `error`; osobny blok z `files: ["src/lib/log.ts"]` wyłącza ją; istniejący wyjątek dla `scripts/**/*.mjs` pozostaje.

#### 2. Konwencja w CLAUDE.md

**File**: `CLAUDE.md`

**Intent**: Dopisać w „Key conventions” krótką regułę: logowanie wyłącznie przez `@/lib/log`; błędy Supabase/Storage owijane przez `dbError` z `@/lib/data-access-error`; w logach tylko identyfikatory i liczby, nigdy wartości; surowy `console` jest błędem lintu.

**Contract**: Jedna pozycja listy zgodna ze stylem pozostałych punktów; bez zmian poza tą sekcją (plik ma już niezacommitowane zmiany użytkownika — dotykamy tylko tej pozycji).

### Success Criteria:

#### Automated Verification:

- Lint przechodzi z regułą na `error`: `npm run lint`
- Celowo dodane `console.log` w pliku `src/` powoduje błąd `npm run lint` (kontrola negatywna, następnie wycofane)
- Typy, testy jednostkowe i build przechodzą: `npx astro check`, `npm test`, `npm run build`
- Testy integracyjne przechodzą: `npm run test:integration`
- Test dymny przechodzi na uruchomionym serwerze: `npm run smoke`

#### Manual Verification:

- Nowa pozycja w `CLAUDE.md` jest czytelna i nie dubluje istniejących reguł
- Po wdrożeniu (opcjonalnie, osobny krok) wymuszony błąd na produkcji pokazuje w Workers Logs pola `route`, `requestId`, `userId` i `error.cause` jako przeszukiwalne

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- `request-context`: propagacja przez `await`, izolacja równoległych żądań, brak kontekstu poza zasięgiem, budowanie id i trasy z nagłówka i `routePattern`.
- `data-access-error`: kopiowanie `code`/`details`/`hint`/`status` z Postgresta, Storage i zwykłego `Error`; treść komunikatu identyczna z dotychczasową; `cause`.
- `log`: kształt linii JSON, mapowanie poziomów na metody `console`, scalanie kontekstu, serializacja błędów i łańcucha `cause` (cykl, limit głębokości, skracanie), maskowanie kluczy wrażliwych, odporność na pola nieserializowalne.

### Integration Tests:

- Nowy `data-access-errors.integration.test.ts`: prawdziwy błąd Postgresa przechodzi przez repozytorium jako `DataAccessError` z kodem i `cause`.
- Istniejące testy integracyjne repozytoriów i tras (`src/test/api/*`) potwierdzają, że zachowanie się nie zmieniło.

### Manual Testing Steps:

1. `npm run build` i `npm run preview`, zalogowany użytkownik, lokalny Supabase uruchomiony.
2. Tymczasowo wywołać `log.error` z `dbError` na stronie z trasą parametryczną; sprawdzić linię JSON w terminalu (trasa w formie wzorca, `requestId`, `userId`, `cause.code`).
3. Wymusić błąd w repozytorium i sprawdzić zarówno log, jak i niezmieniony komunikat dla użytkownika; wycofać zmiany.

## Performance Considerations

Logowanie dzieje się tylko przy błędach, a kontekst żądania to jedno `AsyncLocalStorage.run` na żądanie i jedna mutacja pola `userId`. Serializacja błędu jest ograniczona głębokością i długością pól, więc koszt jest pomijalny. Nie dodajemy zapytań ani wywołań sieciowych.

## Migration Notes

Brak migracji danych. Format wpisów w Workers Logs zmienia się z tekstu + obiektu na jedną linię JSON, ale teksty komunikatów zostają te same, więc istniejące wyszukiwania po treści komunikatów nadal działają. Konwersja idzie fazami i każda faza jest niezależnie bezpieczna do wdrożenia.

## References

- Audyt obserwowalności: `context/audits/observability/2026-12-09_login-shopping-list-chat-draft-recipe-from-link.md` (§4 przyczyny 2 i 3, §6 punkty 1 i 2; ustalenia P2, P4, P7, C10, C19, A17)
- Wzorzec rozgałęzienia po kodzie błędu: `src/lib/services/recipes-repository.ts:241-247`
- Harness testów tras: `src/test/integration/route-context.ts`
- Konfiguracja lintu: `eslint.config.js:25`, `eslint.config.js:77`
- Runtime: `wrangler.jsonc:6`, `wrangler.jsonc:12-14`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Fundament — kontekst żądania, logger, DataAccessError

#### Automated

- [x] 1.1 Nowe testy jednostkowe przechodzą: `npm test` — d959753
- [x] 1.2 Lint przechodzi: `npm run lint` — d959753
- [x] 1.3 Sprawdzanie typów Astro przechodzi: `npx astro check` — d959753
- [x] 1.4 Build produkcyjny przechodzi: `npm run build` — d959753

#### Manual

- [x] 1.5 W runtime workerd tymczasowe wywołanie `log.error` z `dbError` daje jedną linię JSON z `route`, `requestId`, `userId` i `error.cause` z `code`; zmiana wycofana — d959753

### Phase 2: Repozytoria zachowują przyczynę

#### Automated

- [x] 2.1 Lint i typy przechodzą: `npm run lint` oraz `npx astro check` — 1a2f6e4
- [x] 2.2 Testy jednostkowe przechodzą: `npm test` — 1a2f6e4
- [x] 2.3 Testy integracyjne (w tym nowy) przechodzą przy działającym Supabase: `npm run test:integration` — 1a2f6e4
- [x] 2.4 W repozytoriach nie zostało `throw new Error(` z interpolowanym `error.message` (grep zwraca 0 wierszy) — 1a2f6e4

#### Manual

- [x] 2.5 W `npm run dev` zwykłe ścieżki działają jak przed zmianą: lista przepisów, dodanie posiłku do planu, utworzenie listy zakupów, zapis celu dziennego — 1a2f6e4

### Phase 3: Miejsca wywołań na loggerze

#### Automated

- [x] 3.1 Lint przechodzi bez ostrzeżeń o nieużywanych dyrektywach: `npm run lint` — 312b998
- [x] 3.2 Testy jednostkowe i integracyjne przechodzą: `npm test` oraz `npm run test:integration` — 312b998
- [x] 3.3 Build przechodzi: `npm run build` — 312b998
- [x] 3.4 Poza modułem loggera nie ma wywołań `console.*` w `src/` (grep zwraca 0 wierszy) — 312b998

#### Manual

- [x] 3.5 Wymuszony błąd w trasie API i na stronie daje w terminalu jedną linię JSON z `route`, `requestId`, `userId` i łańcuchem `cause` z `code` — 312b998
- [x] 3.6 Ten sam wymuszony błąd pokazuje użytkownikowi dokładnie ten sam komunikat lub kartę błędu co przed zmianą — 312b998

### Phase 4: Egzekwowanie i dokumentacja

#### Automated

- [x] 4.1 Lint przechodzi z regułą `no-console` na `error`: `npm run lint` — 21b6fa5
- [x] 4.2 Celowo dodane `console.log` w pliku `src/` powoduje błąd `npm run lint` (kontrola negatywna, następnie wycofane) — 21b6fa5
- [x] 4.3 Typy, testy jednostkowe i build przechodzą: `npx astro check`, `npm test`, `npm run build` — 21b6fa5
- [x] 4.4 Testy integracyjne przechodzą: `npm run test:integration` — 21b6fa5
- [x] 4.5 Test dymny przechodzi na uruchomionym serwerze: `npm run smoke` — 21b6fa5

#### Manual

- [x] 4.6 Nowa pozycja w `CLAUDE.md` jest czytelna i nie dubluje istniejących reguł — 21b6fa5
- [ ] 4.7 Po wdrożeniu (opcjonalnie, osobny krok) wymuszony błąd na produkcji pokazuje w Workers Logs pola `route`, `requestId`, `userId` i `error.cause` jako przeszukiwalne
