# Powrót po ustawieniu celu dziennego bez klikania „Wróć” — Implementation Plan

## Overview

Po zapisie dziennego celu użytkownik ma sam wrócić na stronę, z której otworzył formularz (dashboard albo dzień w planie), zamiast zostawać na `/settings` i klikać „← Wróć do dashboardu”. Strona docelowa pokazuje nową wartość celu, więc osobny komunikat „Zapisano” znika. Zmiana jest drobna: jeden endpoint, jedna strona, trzy linki i jeden mały helper walidujący ścieżkę powrotu. Pochodzi z testów ręcznych użytkownika.

## Current State Analysis

- **Zapis celu:** `POST /api/preferences` (`src/pages/api/preferences.ts`) po sukcesie przekierowuje na `/settings?saved=1` (`:44`), a każdy błąd walidacji na `/settings?error=…` (`:9`, `:28`, `:35`, `:41`). `catch` zapisu (`:40`) połyka błąd bez logu.
- **Strona `/settings`:** `src/pages/settings.astro` pokazuje zielony baner „Zapisano. Cel obowiązuje od dziś.” przy `?saved=1` (`:29`, `:44-48`), formularz bez pola powrotu (`:53-96`) i stały link „← Wróć do dashboardu” (`:98-102`).
- **Wejścia do `/settings` (3):** dwa linki z dashboardu (`src/components/dashboard/DashboardView.astro:85` „Zmień” i `:93` „Ustaw cel”) oraz „Ustaw cel” w sumie dnia planu (`src/components/plan/DayTotals.astro:65`, widoczny tylko gdy dzień nie ma celu). `DayTotals` dostaje `DayPlan` z polem `date` (`src/types.ts:185`).
- **Brak mechanizmu powrotu:** w `src/` nie ma `next`/`returnTo`/`Referer`. Najbliższy wzorzec: `src/pages/plan/index.astro` przenosi do przekierowania tylko poprawną datę (`isPlanDate`) i znany klucz błędu.
- **Testy:** `src/test/api/preferences.integration.test.ts` przypina `/settings` + `saved=1` w ścieżce sukcesu (`:37`, `:49-50`) i `/settings` + `error` w ścieżkach błędu.
- **Cel obowiązuje „od dziś”:** `saveTargetFromToday` zapisuje wiersz z dzisiejszą datą (`todayInAppTimeZone`), więc dzień z przeszłości nie dostanie nowego celu.

## Desired End State

Użytkownik klika „Ustaw cel”/„Zmień” na dashboardzie albo „Ustaw cel” na dniu planu, wpisuje poprawne wartości, klika „Zapisz” i ląduje z powrotem tam, skąd przyszedł, widząc nową wartość celu. Po błędzie walidacji zostaje na formularzu z komunikatem, a następny poprawny zapis nadal wraca do źródła. Wejście na `/settings` bez parametru (lub z niepoprawnym) kończy się powrotem na `/dashboard`. Weryfikacja: testy unit i integracyjne oraz ręczne przejście trzech wejść.

### Key Discoveries:

- `src/pages/api/preferences.ts:44` — jedyne miejsce redirectu po sukcesie; błędy idą przez `settingsError` (`:8-10`).
- `src/lib/services/meal-plan.ts:51` — `isPlanDate` sprawdza prawdziwy dzień kalendarza (2000–2099); nadaje się do walidacji `/plan/<data>`.
- `src/pages/plan/index.astro` — istniejący wzorzec „przenoś do redirectu tylko to, co przeszło walidację”.
- `src/test/integration/route-context.ts` (`formRequest`, `redirectTarget`, `routeContext`) — gotowa uprząż do testów trasy.
- Widok planu (`src/components/plan/**`, `src/pages/plan/**`) i dashboard są pod `npm run lint:ui` — nowe linki muszą używać istniejących klas, bez literałów kolorów.

## What We're NOT Doing

- Nie dodajemy komunikatu „Zapisano” na dashboardzie ani w planie — nowa wartość celu na stronie jest potwierdzeniem (decyzja użytkownika). Skutek: ponowny zapis tej samej wartości nie daje widocznej odpowiedzi.
- Nie używamy `Referer` ani `history.back()` — niepewne i nietestowalne w projekcie integracyjnym.
- Nie przenosimy celu na dni z przeszłości. Gdy ktoś wejdzie z dnia sprzed dzisiaj, wróci tam, ale ten dzień nadal nie będzie miał celu (cel obowiązuje od dziś). To istniejące zachowanie, poza zakresem.
- Nie zmieniamy schematu danych, walidacji zakresów kcal/posiłków ani wyglądu formularza.
- Nie dodajemy testu E2E w przeglądarce (decyzja użytkownika).
- Nie obsługujemy powrotu na inne strony niż `/dashboard` i `/plan/<data>` (np. `/plan/<data>/add`, `/chat`); `/settings` nie jest linkowane skądinąd.

## Implementation Approach

Ścieżka powrotu jedzie jako parametr `next` w adresie `/settings?next=…` i jako ukryte pole formularza. Jedna czysta funkcja `settingsReturnPath` zamienia dowolną wartość na jedną z dwóch dozwolonych postaci (`/dashboard`, `/plan/<poprawna data>`) albo na `/dashboard`; używają jej i strona, i trasa, więc bezpieczeństwo (brak open redirect) leży w jednym, testowanym miejscu. Faza 1 dostarcza helper i zmianę trasy z testami, bez zmian w UI. Faza 2 podłącza linki i stronę. Trasa zawsze normalizuje `next`, więc niezależnie od tego, co przyjdzie w formularzu, redirect idzie tylko do dozwolonej ścieżki.

## Phase 1: Bezpieczna ścieżka powrotu i trasa zapisu

### Overview

Dodajemy helper walidujący `next` i uczymy `POST /api/preferences` wracać na ścieżkę powrotu po sukcesie oraz zachowywać `next` przy błędzie. UI jeszcze go nie przekazuje, więc na tym etapie każdy zapis kończy się na `/dashboard`.

### Changes Required:

#### 1. Helper ścieżki powrotu

**File**: `src/lib/return-path.ts` (nowy) i `src/lib/return-path.test.ts` (nowy)

**Intent**: Jedno miejsce decydujące, dokąd wolno wrócić po zapisie celu. Przyjmuje dowolną wartość (w tym `null`/`undefined`/nie-string) i zwraca zawsze bezpieczną ścieżkę wewnętrzną.

**Contract**: `settingsReturnPath(value: unknown): string`. Zwraca `value` tylko dla dokładnego `/dashboard` albo `/plan/<YYYY-MM-DD>`, gdzie data przechodzi `isPlanDate`; w każdym innym przypadku `/dashboard`. Dokładne dopasowanie całego ciągu (bez przycinania, bez dekodowania, bez query i hasha, bez końcowego `/`). Testy jednostkowe: przyjmuje `/dashboard` i `/plan/2026-12-09`; odrzuca (→ `/dashboard`) `undefined`, `null`, `""`, liczbę, `//evil.com`, `https://evil.com`, `/\evil.com`, `/dashboard?x=1`, `/dashboard/`, `/DASHBOARD`, ` /dashboard`, ciąg ze znakiem nowej linii, `/plan/2026-02-30`, `/plan/2026-12-09/add`, `/plan/`, `/settings`.

#### 2. Trasa zapisu

**File**: `src/pages/api/preferences.ts`

**Intent**: Po poprawnym zapisie przekierować na `settingsReturnPath(form.get("next"))`; przy błędzie wrócić na formularz z zachowanym `next`. Dodać log do dziś połkniętego `catch` zapisu.

**Contract**: sukces → `context.redirect(<znormalizowane next>)` (302). Błędy walidacji, nie-formularz i błąd zapisu → `/settings?error=<komunikat>&next=<znormalizowane next>`. Dla body, które nie jest formularzem, `next` jest nieczytelne, więc dostaje wartość domyślną `/dashboard`. `catch` zapisu wywołuje `log.error("Failed to save daily target", { error })` z `@/lib/log` (zgodnie z regułą z CLAUDE.md), komunikat dla użytkownika bez zmian. Komunikaty błędów, statusy 401/503 i walidacja zod bez zmian.

#### 3. Testy integracyjne trasy

**File**: `src/test/api/preferences.integration.test.ts`

**Intent**: Dostosować asercje ścieżki sukcesu do nowego przekierowania i pokryć `next`.

**Contract**: `saveBaseline` i test „saves a valid form” oczekują teraz `/dashboard` zamiast `/settings?saved=1`. Nowe przypadki: poprawne `next=/plan/<data>` → redirect na tę ścieżkę; `next=//evil.com` (i inne niedozwolone) → `/dashboard`; błąd walidacji z `next=/plan/<data>` → `/settings`, `error` ustawione i `next` zachowane; zapis, który rzuca (podmieniony klient z błędem zapisu) → `/settings?error=Nie udało się zapisać celu` i `next` zachowane. Pozostałe asercje (zapisane wartości w bazie, 401, 503) bez zmian.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe helpera przechodzą: `npm test -- return-path`
- Testy integracyjne trasy przechodzą: `npm run test:integration -- preferences`
- Lint przechodzi: `npm run lint`
- Sprawdzanie typów przechodzi: `npx astro check`

#### Manual Verification:

- Zapis poprawnego celu z formularza `/settings` otwartego bez parametru przenosi na `/dashboard`, a karta „Dzienny cel” pokazuje nową wartość

**Implementation Note**: Po zakończeniu fazy i przejściu weryfikacji automatycznej zatrzymaj się na potwierdzenie ręcznej weryfikacji przez człowieka przed Fazą 2. Bloki faz używają zwykłych punktorów — odpowiadające im `- [ ]` żyją w sekcji `## Progress` na dole planu.

---

## Phase 2: Formularz i linki niosą next

### Overview

Podłączamy to w UI: linki wejściowe dodają `next`, strona `/settings` przenosi go w ukrytym polu i wskazuje „Wróć” na źródło, a martwy już baner „Zapisano” znika.

### Changes Required:

#### 1. Linki wejściowe

**File**: `src/components/dashboard/DashboardView.astro`, `src/components/plan/DayTotals.astro`

**Intent**: Każde wejście do `/settings` mówi, dokąd wrócić.

**Contract**: oba linki z dashboardu → `/settings?next=/dashboard`; link z `DayTotals` → `/settings?next=/plan/${day.date}`. Klasy i wygląd bez zmian (strony objęte `lint:ui`).

#### 2. Strona `/settings`

**File**: `src/pages/settings.astro`

**Intent**: Zachować `next` przez formularz, pokazać poprawny link anulowania i usunąć nieużywany baner sukcesu.

**Contract**: `const returnPath = settingsReturnPath(Astro.url.searchParams.get("next"))`; ukryte `<input type="hidden" name="next" value={returnPath}>` w formularzu; usunięcie odczytu `saved` i banera „Zapisano…”; link anulowania prowadzi do `returnPath` z etykietą „← Wróć do dashboardu” dla `/dashboard` i „← Wróć do planu” dla `/plan/…`. Baner błędu (`?error=`) bez zmian.

### Success Criteria:

#### Automated Verification:

- Lint, w tym kontrola tokenów UI, przechodzi: `npm run lint && npm run lint:ui`
- Sprawdzanie typów przechodzi: `npx astro check`
- Wszystkie testy jednostkowe przechodzą: `npm test`
- Wszystkie testy integracyjne przechodzą: `npm run test:integration`
- Build produkcyjny przechodzi: `npm run build`

#### Manual Verification:

- Z dashboardu: „Ustaw cel”/„Zmień” → zapis → wracasz na dashboard i karta pokazuje nową wartość
- Z dnia planu bez celu: „Ustaw cel” → zapis → wracasz na ten sam dzień planu i suma dnia pokazuje cel
- Błędna wartość (np. 799 kcal) zostawia na formularzu z komunikatem, a po poprawieniu zapis wraca do miejsca wejścia
- Ręcznie wpisany `/settings?next=//evil.com` po zapisie ląduje na `/dashboard`, nie na obcej domenie
- Link „← Wróć” bez zapisu prowadzi do miejsca wejścia

**Implementation Note**: Po zakończeniu fazy i przejściu weryfikacji automatycznej zatrzymaj się na potwierdzenie ręcznej weryfikacji przez człowieka. Ręczne punkty zaznacza dopiero użytkownik.

---

## Testing Strategy

### Unit Tests:

- `settingsReturnPath`: dwie dozwolone postaci, pełna lista odrzuceń (obce hosty, schematy, backslash, query, wielkość liter, białe znaki, nieistniejąca data, głębsze ścieżki, nie-string).

### Integration Tests:

- `POST /api/preferences`: sukces z `next` i bez, niedozwolone `next`, błąd walidacji z zachowanym `next`, błąd zapisu z zachowanym `next` i logiem, istniejące przypadki (nadpisanie, 401, 503, nie-formularz).

### Manual Testing Steps:

1. `npm run dev`, wejdź na `/dashboard`, kliknij „Ustaw cel”, zapisz 2000 kcal / 3 posiłki — lądujesz na dashboardzie z nową wartością.
2. Wejdź na dzień planu bez celu, „Ustaw cel”, zapisz — wracasz na ten dzień.
3. Wpisz 799 kcal — błąd na formularzu; popraw na 2000 — wracasz do źródła.
4. Otwórz `/settings?next=//evil.com` i zapisz — ląduje na `/dashboard`.

## Performance Considerations

Brak. Jedna dodatkowa walidacja ciągu na żądanie.

## Migration Notes

Brak zmian w danych. Zakładka lub link `/settings?saved=1` z historii przeglądarki nadal się otworzy, tylko bez banera.

## References

- Źródło zgłoszenia: uwagi użytkownika z ręcznych testów, `change.md`
- Wzorzec walidacji parametru do redirectu: `src/pages/plan/index.astro`
- Zachowanie „cel od dziś”: `context/archive/2026-11-11-daily-targets-preferences/plan-brief.md`
- Konwencja logowania: `CLAUDE.md` („Logging & errors”)

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Bezpieczna ścieżka powrotu i trasa zapisu

#### Automated

- [x] 1.1 Testy jednostkowe helpera przechodzą: `npm test -- return-path` — a6e1237
- [x] 1.2 Testy integracyjne trasy przechodzą: `npm run test:integration -- preferences` — a6e1237
- [x] 1.3 Lint przechodzi: `npm run lint` — a6e1237
- [x] 1.4 Sprawdzanie typów przechodzi: `npx astro check` — a6e1237

#### Manual

- [x] 1.5 Zapis poprawnego celu z formularza `/settings` otwartego bez parametru przenosi na `/dashboard`, a karta „Dzienny cel” pokazuje nową wartość — a6e1237

### Phase 2: Formularz i linki niosą next

#### Automated

- [x] 2.1 Lint, w tym kontrola tokenów UI, przechodzi: `npm run lint && npm run lint:ui` — 850cd78
- [x] 2.2 Sprawdzanie typów przechodzi: `npx astro check` — 850cd78
- [x] 2.3 Wszystkie testy jednostkowe przechodzą: `npm test` — 850cd78
- [x] 2.4 Wszystkie testy integracyjne przechodzą: `npm run test:integration` — 850cd78
- [x] 2.5 Build produkcyjny przechodzi: `npm run build` — 850cd78

#### Manual

- [x] 2.6 Z dashboardu: „Ustaw cel”/„Zmień” → zapis → wracasz na dashboard i karta pokazuje nową wartość — 850cd78
- [x] 2.7 Z dnia planu bez celu: „Ustaw cel” → zapis → wracasz na ten sam dzień planu i suma dnia pokazuje cel — 850cd78
- [x] 2.8 Błędna wartość (np. 799 kcal) zostawia na formularzu z komunikatem, a po poprawieniu zapis wraca do miejsca wejścia — 850cd78
- [x] 2.9 Ręcznie wpisany `/settings?next=//evil.com` po zapisie ląduje na `/dashboard`, nie na obcej domenie — 850cd78
- [x] 2.10 Link „← Wróć” bez zapisu prowadzi do miejsca wejścia — 850cd78
