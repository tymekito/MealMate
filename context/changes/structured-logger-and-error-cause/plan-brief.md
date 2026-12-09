# Wspólny logger i helper błędów zachowujący cause — Plan Brief

> Full plan: `context/changes/structured-logger-and-error-cause/plan.md`

## What & Why

Dodajemy wspólny logger z kontekstem żądania (trasa, id żądania, użytkownik) oraz helper `dbError`, który nie gubi przyczyny błędów Supabase, i przepinamy na nie istniejący kod. Audyt obserwowalności pokazał, że dziś 30 surowych `console.error` nie niesie żadnego kontekstu, a 39 miejsc w repozytoriach spłaszcza błąd bazy do samego `error.message`. Bez tego żadna kolejna poprawka (logowanie awarii modelu, auth, narzędzia czytania stron) nie da użytecznych logów.

## Starting Point

Logowanie to surowe `console.error(msg, error)` z dyrektywą `eslint-disable`, `no-console` jest tylko ostrzeżeniem, a middleware nie zna kontekstu żądania. Repozytoria rzucają `new Error(\`Failed to X: ${error.message}\`)` bez `cause`, `code`, `details`, `hint` i `status`. Worker ma `nodejs_compat`, więc `AsyncLocalStorage` jest dostępne.

## Desired End State

Każda linia logu z kodu aplikacji to jedna linia JSON z trasą, id żądania, użytkownikiem i jawnie zserializowanym błędem z łańcuchem `cause` i kodem Postgresa. Repozytoria rzucają `DataAccessError` z tą samą treścią komunikatu co dziś. Surowy `console` w `src/` jest błędem lintu, a konwencja jest w `CLAUDE.md`. Użytkownik nie widzi żadnej różnicy.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Propagacja kontekstu | `AsyncLocalStorage` ustawiane w middleware | Repozytoria i serwisy nie mają dostępu do `locals`, a to nie wymaga zmian sygnatur. | Plan |
| Kształt helpera błędów | Klasa `DataAccessError` + fabryka `dbError` | Jedno miejsce, `instanceof`, kod błędu dostępny dla wywołujących i loggera. | Plan |
| Zakres migracji | Wszystkie 39 `throw` i 30 `console.error` | Zamyka przyczynę źródłową w jednym przejściu i daje jeden kształt logów. | Plan |
| Egzekwowanie | `no-console: error` w `src/**` (wyjątek: logger) | Zatrzymuje regresję na istniejącym kroku lint (pre-commit i CI). | Plan |
| Format linii logu | Jedna linia JSON przez metodę `console` zgodną z poziomem | Deterministyczny kształt, poziom rozpoznawany przez Workers Logs. | Plan |
| Trasa w kontekście | `routePattern` (zapasowo `pathname`) | Niska kardynalność (`/recipes/[id]`), nie jeden wpis na każde uuid. | Plan |

## Scope

**In scope:** moduły `request-context`, `log`, `data-access-error` z testami; owinięcie żądania w middleware; konwersja 39 `throw` i 30 `console.error`; reguła lint; wpis w `CLAUDE.md`.

**Out of scope:** nowe logowanie w miejscach, które dziś milczą (`getUser()`, `AnthropicError`, `recordUsage`, `runAction`, auth, narzędzie czytania stron); zmiany statusów HTTP i komunikatów; tracker błędów, logowanie po stronie przeglądarki; identyfikacja wydania (`version_metadata`).

## Architecture / Approach

Trzy niezależne warstwy od dołu: kontekst żądania (ALS), logger (czyta kontekst, serializuje błędy) i `DataAccessError`. Middleware tylko otwiera kontekst wokół istniejącej logiki. Potem mechaniczna migracja: najpierw rzucanie błędów w repozytoriach, potem wywołania logowania, na końcu lint. Każda faza zachowuje zachowanie użytkownika i może być zacommitowana osobno.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Fundament | Trzy nowe moduły z testami, middleware otwiera kontekst | Czy `AsyncLocalStorage` i `routePattern` działają w workerd (sprawdzamy ręcznie) |
| 2. Repozytoria zachowują przyczynę | 39 `throw` przechodzi na `dbError`, nowy test integracyjny | Pominięcie miejsca z rozgałęzieniem po `error.code` |
| 3. Miejsca wywołań na loggerze | 30 `console.error` przechodzi na `log.error`, bez zmian w odpowiedziach | Przypadkowa zmiana komunikatu lub stanu błędu dla użytkownika |
| 4. Egzekwowanie i dokumentacja | `no-console: error`, wpis w `CLAUDE.md`, pełna weryfikacja | Zablokowanie pracy innych zmian przez nową regułę |

**Prerequisites:** lokalny Supabase uruchomiony (`npx supabase start`) dla testów integracyjnych i podglądu w workerd.
**Estimated effort:** ~3-4 sesje w 4 fazach; faza 1 najmniejsza pod względem plików, ale najważniejsza.

## Open Risks & Assumptions

- Założenie: `AsyncLocalStorage` przeżywa renderowanie stron i handlery tras Astro w workerd — potwierdzamy w fazie 1 (krok 1.5), nie zakładamy.
- Założenie: `context.routePattern` jest dostępne w middleware; jeśli nie, używamy `pathname`.
- Nieznane: jak Workers Logs wyświetla i indeksuje linie JSON — potwierdzamy po wdrożeniu (krok 4.7), nie blokuje merge.
- `details` z Postgresa może zawierać wartości wiersza (np. nazwa przepisu w naruszeniu unique); logger je skraca i nie loguje wartości z formularzy.

## Success Criteria (Summary)

- Błąd w repozytorium trafia do logu z trasą, id żądania, użytkownikiem i kodem Postgresa w łańcuchu `cause`.
- Użytkownik widzi dokładnie te same komunikaty i ekrany co przed zmianą.
- Nowy `console.log` w `src/` nie przechodzi lintu.
