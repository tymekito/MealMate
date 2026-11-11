# Dzienny cel kcal i liczba posiłków — Implementation Plan

## Overview

Wycinek S-01 z roadmapy (FR-006): zalogowany członek ustawia na stronie `/settings` dzienny cel kcal i liczbę posiłków dziennie, a dashboard pokazuje bieżący cel albo „Nie ustawiono” z linkiem do ustawień. Cel ma historię: każda zmiana obowiązuje od dnia, w którym ją wprowadzono, a wcześniejsze dni zachowują swój ówczesny cel. Dzięki temu S-03 (suma dnia na tle celu, przeglądanie minionych dni — FR-013, FR-014) porówna każdy dzień z celem, który wtedy obowiązywał.

## Current State Analysis

- W bazie nie ma żadnych preferencji członka — są tylko `ingredients`/`unit_conversions` (F-01) i `assistant_drafts`/`ai_usage` (F-02) w `supabase/migrations/`.
- Wzorzec RLS „tylko własne wiersze” z `default auth.uid()` jest już w `supabase/migrations/20261111200000_assistant_drafts_and_usage.sql`.
- Formularze logowania wysyłają zwykły `POST` do `/api/auth/*`, a trasa wraca przekierowaniem z `?error=` (`src/pages/api/auth/signin.ts`); strona czyta błąd z `Astro.url.searchParams` (`src/pages/auth/signin.astro:5`).
- Trasy API same sprawdzają `context.locals.user` (401) i brak konfiguracji Supabase (`createClient` zwraca `null`, `src/lib/supabase.ts:6-8`; wzorzec 503 w `src/pages/api/assistant/drafts/index.ts:9-15`).
- Chronione strony są w `PROTECTED_ROUTES` (`src/middleware.ts:4`); dashboard ma już link-przycisk „Asystent” (`src/pages/dashboard.astro`).
- Czysta logika z testami Vitest leży w `src/lib/services/` (F-01), typy współdzielone w `src/types.ts`, typy bazy generuje `npm run db:types`.
- PRD (FR-006, Socratic): liczba posiłków w v1 niczego nie zmienia — jest tylko zapisywana i pokazywana.

## Desired End State

- Zalogowany członek wchodzi z dashboardu na `/settings`, wpisuje cel kcal (800–6000) i liczbę posiłków (1–8), zapisuje i widzi „Zapisano” z nowymi wartościami; błędna wartość wraca z komunikatem po polsku i nic nie zapisuje.
- Dashboard pokazuje „Cel: 2000 kcal · 3 posiłki” albo „Nie ustawiono — Ustaw cel”.
- Zmiana celu w środę nie zmienia celu przypisanego poniedziałkowi: funkcja „cel na dzień X” zwraca dla poniedziałku poprzednią wartość. Druga zmiana tego samego dnia nadpisuje pierwszą.
- „Dzień” liczony jest w strefie `Europe/Warsaw`, nie w UTC serwera.
- Bez logowania `/settings` przekierowuje do logowania, a `POST /api/preferences` zwraca 401.

Weryfikacja: testy Vitest logiki wyboru celu i walidacji, `db reset` + lint/check/build/smoke, ręczny test na telefonie i SQL-owy test RLS; migracja wdrożona na produkcję.

### Key Discoveries:

- `supabase/migrations/20261111200000_assistant_drafts_and_usage.sql` — wzorzec tabeli z `user_id default auth.uid()` i politykami per operacja dla `authenticated`.
- `src/pages/api/auth/signin.ts` + `src/pages/auth/signin.astro:5` — wzorzec formularz `POST` → przekierowanie z parametrem w URL.
- `src/pages/api/assistant/drafts/index.ts:9-15` — kolejność kontroli w trasie API: 401 bez użytkownika, 503 bez Supabase.
- `src/middleware.ts:4` — `PROTECTED_ROUTES` (dopisujemy `/settings`).

## What We're NOT Doing

- Celów makro (B/T/W) — PRD ich nie wymaga.
- Wartości domyślnych celu ani wymuszania ustawienia celu przy pierwszym wejściu — brak wiersza oznacza „Nie ustawiono”.
- Usuwania celu ani edycji historii (np. wstecznej zmiany celu dla minionego dnia) — cel obowiązuje od dnia zapisu.
- Widoku historii zmian celu — historia służy S-03 do porównań, nie jest osobnym ekranem.
- Użycia liczby posiłków w logice (sloty posiłków, podział kcal) — decyzja należy do S-03.
- Polecenia czatu do ustawiania celu — rejestr akcji F-02 pozostaje bez zmian.
- Wyspy React — strona ustawień to zwykły formularz Astro.

## Implementation Approach

Dwie warstwy w dwóch fazach:

1. **Model i logika** — tabela `daily_targets` z wierszem na każdy dzień zmiany (`effective_from`), unikalna para `(user_id, effective_from)` umożliwia nadpisanie w tym samym dniu przez upsert. Czyste funkcje: dzisiejsza data w `Europe/Warsaw`, walidacja zod, wybór celu dla daty z listy wierszy; cienki serwis Supabase do odczytu „cel na dzień X” i zapisu „od dziś”.
2. **Prezentacja** — trasa `POST /api/preferences` (auth, walidacja, upsert, przekierowanie), chroniona strona `/settings` z formularzem i komunikatami z URL, karta celu na dashboardzie, wdrożenie migracji na produkcję.

## Critical Implementation Details

**Data „dziś”** — `effective_from` wyznacza serwer jako dzisiejszą datę w strefie `Europe/Warsaw` (np. `Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" })` → `YYYY-MM-DD`), nie `current_date` w Postgresie ani `new Date().toISOString()` — oba liczą w UTC, więc zmiana o 00:30 czasu polskiego trafiłaby na poprzedni dzień. Ta sama stała strefy posłuży S-03.

## Phase 1: Model celu z historią

### Overview

Tabela celów z historią i RLS, wygenerowane typy, czysta logika (data w strefie aplikacji, walidacja, wybór celu na dzień) z testami oraz serwis odczytu/zapisu na Supabase.

### Changes Required:

#### 1. Migracja celów

**File**: `supabase/migrations/20261112100000_daily_targets.sql`

**Intent**: Przechować cel kcal i liczbę posiłków członka wraz z datą, od której obowiązują, tak aby każda zmiana tworzyła nowy punkt historii, a zmiana w tym samym dniu nadpisywała poprzednią.

**Contract**:
- `daily_targets`: `id uuid` PK (`gen_random_uuid()`), `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`, `effective_from date not null`, `kcal_target integer not null check (kcal_target between 800 and 6000)`, `meals_per_day integer not null check (meals_per_day between 1 and 8)`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`; `unique (user_id, effective_from)` (służy też jako indeks dla zapytania „cel na dzień X”).
- RLS dla `authenticated`: `select`, `insert` (with check `user_id = auth.uid()`), `update` (using/with check `user_id = auth.uid()`); bez `delete`; brak polityk dla `anon`.

#### 2. Typy bazy

**File**: `src/db/database.types.ts` (wygenerowany)

**Intent**: Typować serwis celów schematem bazy.

**Contract**: `npm run db:types` po `npx supabase db reset`.

#### 3. Logika celu

**File**: `src/lib/services/daily-targets.ts`, `src/types.ts`

**Intent**: Jedno miejsce z regułami celu — zakresy, „dziś” w strefie aplikacji i wybór celu obowiązującego w danym dniu — używane przez trasę, stronę, dashboard i później S-03.

**Contract**:
- `src/types.ts`: `DailyTarget = { kcalTarget: number; mealsPerDay: number; effectiveFrom: string }` (`effectiveFrom` jako `YYYY-MM-DD`).
- `APP_TIME_ZONE = "Europe/Warsaw"`; `KCAL_TARGET_MIN = 800`, `KCAL_TARGET_MAX = 6000`, `MEALS_PER_DAY_MIN = 1`, `MEALS_PER_DAY_MAX = 8`.
- `todayInAppTimeZone(now?: Date): string` → `YYYY-MM-DD` w `APP_TIME_ZONE`.
- `dailyTargetInputSchema` (zod): `kcalTarget` i `mealsPerDay` jako liczby całkowite w zakresach, przyjmujące wartości z formularza (stringi → liczby); komunikaty błędów po polsku.
- `pickTargetForDate(targets: DailyTarget[], date: string): DailyTarget | null` — wiersz z największym `effectiveFrom <= date`; `null`, gdy brak.

#### 4. Serwis Supabase

**File**: `src/lib/services/daily-targets-repository.ts`

**Intent**: Odczyt i zapis celu na sesji członka, bez logiki biznesowej poza mapowaniem wierszy.

**Contract**:
- `getTargetForDate(supabase, date): Promise<DailyTarget | null>` — `select … where effective_from <= date order by effective_from desc limit 1` (RLS zawęża do członka).
- `saveTargetFromToday(supabase, input: { kcalTarget; mealsPerDay }, today: string): Promise<DailyTarget>` — upsert `onConflict: "user_id,effective_from"` z `updated_at = now()`; błąd bazy jest rzucany.

#### 5. Testy

**File**: `src/lib/services/daily-targets.test.ts`

**Intent**: Zablokować testami regułę historii, granice zakresów i liczenie dnia w polskiej strefie.

**Contract**: Przypadki z sekcji Testing Strategy (Unit Tests).

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset`
- Typy bazy zawierają `daily_targets`: `npm run db:types`
- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- RLS: w SQL editor rola `authenticated` z ustawionym `request.jwt.claims` widzi i zmienia tylko własne cele, nie może wstawić celu dla innego użytkownika ani usunąć wiersza; rola `anon` nie widzi nic
- Wstawienie celu spoza zakresu (np. 500 kcal lub 0 posiłków) jest odrzucane przez bazę, a drugi wstawiony cel z tą samą datą dla tego samego członka narusza unikalność

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 2: Strona ustawień i dashboard

### Overview

Trasa zapisu celu, chroniona strona `/settings` z formularzem i komunikatami, karta celu na dashboardzie oraz wdrożenie migracji na produkcję.

### Changes Required:

#### 1. Trasa zapisu

**File**: `src/pages/api/preferences.ts`

**Intent**: Przyjąć formularz celu, zwalidować go na serwerze i zapisać jako cel obowiązujący od dziś, wracając na stronę ustawień z wynikiem.

**Contract**: `export const prerender = false`; `POST` z `formData` (`kcalTarget`, `mealsPerDay`). Brak `locals.user` → 401 `{ error: "unauthorized" }`; brak Supabase → 503 `{ error: "not_configured" }`; błąd walidacji → przekierowanie `/settings?error=<komunikat>` (pierwszy komunikat zod, po polsku); sukces → `saveTargetFromToday(..., todayInAppTimeZone())` i przekierowanie `/settings?saved=1`. Błąd bazy → przekierowanie `/settings?error=Nie udało się zapisać celu`.

#### 2. Strona ustawień i ochrona trasy

**File**: `src/pages/settings.astro`, `src/middleware.ts`

**Intent**: Dać członkowi formularz celu obsługiwany jedną ręką na telefonie, z bieżącymi wartościami i jasnym wynikiem zapisu.

**Contract**: `/settings` dodane do `PROTECTED_ROUTES`. Strona (SSR) czyta `getTargetForDate(supabase, todayInAppTimeZone())` i wypełnia pola bieżącymi wartościami (puste, gdy brak celu); formularz `method="POST" action="/api/preferences"` z polami liczbowymi (`inputmode="numeric"`, `min`/`max` z ustalonych stałych, duże pola dotykowe); `?saved=1` → komunikat „Zapisano. Cel obowiązuje od dziś.”; `?error=` → komunikat błędu; link powrotu do dashboardu. Styl zgodny z dashboardem (`Layout`, istniejące klasy).

#### 3. Karta celu na dashboardzie

**File**: `src/pages/dashboard.astro`

**Intent**: Pokazać bieżący cel od razu po zalogowaniu i zachęcić do ustawienia, gdy go brak.

**Contract**: Dashboard czyta `getTargetForDate(supabase, todayInAppTimeZone())`; z celem → „Cel: <kcal> kcal · <n> posiłki/posiłków” (poprawna odmiana) z linkiem „Zmień”; bez celu → „Nie ustawiono dziennego celu” z linkiem-przyciskiem „Ustaw cel” do `/settings`. Link „Asystent” zostaje.

#### 4. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić tabelę celów w hostowanej bazie przed wdrożeniem aplikacji, która z niej korzysta.

**Contract**: `npx supabase db push --linked` (migracja z fazy 1), potem `npm run deploy`.

### Success Criteria:

#### Automated Verification:

- Wszystkie testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test auth przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- Lokalnie w widoku mobilnym: `/settings` bez logowania przekierowuje do logowania; po zalogowaniu dashboard pokazuje „Nie ustawiono dziennego celu”, zapis 2000 kcal / 3 posiłki pokazuje „Zapisano”, a dashboard pokazuje „Cel: 2000 kcal · 3 posiłki”
- Wpisanie 500 kcal albo 9 posiłków wraca z komunikatem błędu po polsku i nie zmienia zapisanego celu
- Druga zmiana tego samego dnia nadpisuje cel (w `daily_targets` nadal jeden wiersz z dzisiejszą datą); wiersz z wcześniejszą datą wstawiony ręcznie przez SQL pozostaje bez zmian
- Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona, ustawienie celu na wdrożonym adresie działa z telefonu

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`pickTargetForDate`:
- brak celów → `null`
- jeden cel od 2026-11-10 → dla 2026-11-10 i 2026-11-15 zwraca go; dla 2026-11-09 → `null`
- cele od 2026-11-10 (2000) i 2026-11-12 (1800) → 2026-11-11 dostaje 2000, 2026-11-12 i później 1800 (zmiana nie przepisuje wcześniejszych dni)
- kolejność wejściowa nie ma znaczenia (lista nieposortowana daje ten sam wynik)

`todayInAppTimeZone`:
- `2026-11-11T23:30:00Z` → `2026-11-12` (w Polsce jest już po północy, CET)
- `2026-07-01T22:30:00Z` → `2026-07-02` (CEST, UTC+2)
- `2026-11-11T12:00:00Z` → `2026-11-11`

`dailyTargetInputSchema`:
- granice przyjmowane: 800 i 6000 kcal, 1 i 8 posiłków; stringi z formularza (`"2000"`) są zamieniane na liczby
- odrzucane: 799, 6001, 0 i 9 posiłków, liczby niecałkowite (`"2000.5"`), puste pole, tekst — z komunikatem po polsku

### Integration Tests:

- Job `smoke` w CI stosuje nową migrację przez `supabase start` i sprawdza, że auth i dashboard (który teraz czyta cel) nadal działają.

### Manual Testing Steps:

1. `npx supabase db reset`, `npm run dev`; zaloguj się — dashboard pokazuje „Nie ustawiono dziennego celu”.
2. Na `/settings` zapisz 2000 / 3 → „Zapisano”, dashboard „Cel: 2000 kcal · 3 posiłki”; zapisz 1800 / 4 → nadal jeden dzisiejszy wiersz w `daily_targets`.
3. Wpisz 500 kcal → komunikat błędu, cel bez zmian.
4. W SQL editor wstaw cel z datą sprzed tygodnia; zapisz nowy cel w UI → stary wiersz bez zmian.
5. Po wdrożeniu powtórz krok 2 na produkcyjnym adresie z telefonu.

## Performance Considerations

Jedno zapytanie po indeksie `(user_id, effective_from)` na wejście na dashboard i `/settings`; pomijalne przy skali rodzinnej.

## Migration Notes

Migracja addytywna (nowa tabela). Wycofanie: `drop table public.daily_targets` — bezpieczne, dopóki S-03 z niej nie korzysta. Na produkcji migrację trzeba wdrożyć przed aplikacją, bo dashboard czyta cel przy każdym wejściu.

## References

- Roadmap: `context/foundation/roadmap.md` — S-01, GitHub issue #3; konsument: S-03 (FR-013, FR-014)
- PRD: `context/foundation/prd.md` — FR-006
- Wzorzec migracji z RLS: `supabase/migrations/20261111200000_assistant_drafts_and_usage.sql`
- Wzorzec formularz → trasa → przekierowanie: `src/pages/api/auth/signin.ts`, `src/pages/auth/signin.astro:5`
- Wzorzec trasy API (401/503): `src/pages/api/assistant/drafts/index.ts:9-15`
- Ochrona tras: `src/middleware.ts:4`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Model celu z historią

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset` — 52498a5
- [x] 1.2 Typy bazy zawierają `daily_targets`: `npm run db:types` — 52498a5
- [x] 1.3 Testy przechodzą: `npm test` — 52498a5
- [x] 1.4 Lint przechodzi: `npm run lint` — 52498a5
- [x] 1.5 Sprawdzenie typów przechodzi: `npx astro check` — 52498a5
- [x] 1.6 Build przechodzi: `npm run build` — 52498a5

#### Manual

- [x] 1.7 RLS: w SQL editor rola `authenticated` z ustawionym `request.jwt.claims` widzi i zmienia tylko własne cele, nie może wstawić celu dla innego użytkownika ani usunąć wiersza; rola `anon` nie widzi nic — 52498a5
- [x] 1.8 Wstawienie celu spoza zakresu (np. 500 kcal lub 0 posiłków) jest odrzucane przez bazę, a drugi wstawiony cel z tą samą datą dla tego samego członka narusza unikalność — 52498a5

### Phase 2: Strona ustawień i dashboard

#### Automated

- [x] 2.1 Wszystkie testy przechodzą: `npm test` — 06af0f8
- [x] 2.2 Lint przechodzi: `npm run lint` — 06af0f8
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — 06af0f8
- [x] 2.4 Build przechodzi: `npm run build` — 06af0f8
- [x] 2.5 Smoke test auth przechodzi na lokalnym preview: `npm run smoke` — 06af0f8

#### Manual

- [x] 2.6 Lokalnie w widoku mobilnym: `/settings` bez logowania przekierowuje do logowania; po zalogowaniu dashboard pokazuje „Nie ustawiono dziennego celu”, zapis 2000 kcal / 3 posiłki pokazuje „Zapisano”, a dashboard pokazuje „Cel: 2000 kcal · 3 posiłki” — 06af0f8
- [x] 2.7 Wpisanie 500 kcal albo 9 posiłków wraca z komunikatem błędu po polsku i nie zmienia zapisanego celu — 06af0f8
- [x] 2.8 Druga zmiana tego samego dnia nadpisuje cel (w `daily_targets` nadal jeden wiersz z dzisiejszą datą); wiersz z wcześniejszą datą wstawiony ręcznie przez SQL pozostaje bez zmian — 06af0f8
- [x] 2.9 Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona, ustawienie celu na wdrożonym adresie działa z telefonu — 06af0f8
