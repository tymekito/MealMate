# Plan dnia z celem — Implementation Plan

## Overview

Slice S-03 z roadmapy (FR-012, FR-013, FR-014, FR-023). Członek otwiera plan wybranego dnia pod `/plan/<YYYY-MM-DD>`, dodaje do niego przepisy z własnej biblioteki z liczbą porcji, widzi sumę kcal/B/T/W dnia na tle celu kcal obowiązującego w tym dniu, przechodzi do dni minionych i przyszłych oraz usuwa posiłek z planu. Dashboard pokazuje kartę „Dziś” z sumą kcal i liczbą posiłków. Zapis posiłku jest wydzielonym serwisem, bo polecenie czatu z S-07 wywoła go po zatwierdzeniu szkicu, a lista zakupów z S-04 przeczyta wpisy planu tym samym repository.

## Current State Analysis

- Nie ma tabeli planu, tras `/plan` ani komponentów planu.
- **S-02 (`recipe-library-with-macros`) jest zaplanowane, ale niezaimplementowane.** Ten plan opiera się na kontrakcie z `context/changes/recipe-library-with-macros/plan.md`:
  - tabele `public.recipes` (z `servings`) i `public.recipe_ingredients` (`ingredient_id`, `quantity`, `unit`, `position`), migracja `20261115120000_recipe_library.sql`;
  - `summarizeRecipe(lines, servings, catalog)` zwraca `totals`, `perServing`, `complete`, `missing`; `missingReasonLabel`, `formatMacros`, `unitLabel` w `src/lib/services/recipes.ts`;
  - `listRecipes(supabase, { query? })` zwraca `RecipeListItem[]` z `summary`, w `src/lib/services/recipes-repository.ts`;
  - komponenty shadcn `input`, `label`, `textarea`, `badge` dodane w fazie 4 S-02;
  - S-02 celowo zostawiło tej zmianie decyzję, co plan robi z usuniętym przepisem (`plan.md:64` S-02).
- Cele z S-01 mają historię:
  - `getTargetForDate(supabase, date)` (`src/lib/services/daily-targets-repository.ts:22`) zwraca cel obowiązujący w danym dniu, czyli ostatni z `effective_from <= date`;
  - cel obejmuje tylko `kcalTarget` i `mealsPerDay`, bez celów B/T/W;
  - dni sprzed pierwszego ustawienia celu nie mają celu.
- Dzień kalendarzowy liczymy w `Europe/Warsaw`: `todayInAppTimeZone()` (`src/lib/services/daily-targets.ts:21`); Postgres `current_date` liczy w UTC.
- `computeNutrition` (`src/lib/services/nutrition.ts:9`) jest addytywny, nie zaokrągla i raportuje każdą niepoliczoną linię w `missing`. Suma dnia może więc być sumą wartości posiłków razem z ich brakami.
- `loadIngredientCatalog(supabase, ids)` (`src/lib/services/ingredient-catalog.ts:57`) ładuje katalog dla wielu składników jednym wywołaniem.
- Wzorzec S-01:
  - migracja z `user_id ... default auth.uid() references auth.users on delete cascade` i politykami `<tabela>_<op>_authenticated`;
  - repository rzuca `Error("Failed to …: " + message)`, czysty moduł zawiera zod z polskimi komunikatami;
  - API sprawdza `locals.user` (401) i klienta (503 `not_configured`), formularz `POST` kończy się przekierowaniem (`src/pages/api/preferences.ts`).
- UI:
  - dashboard jest prezentacyjny i sterowany propsami (`src/components/dashboard/DashboardView.astro`), a `src/pages/dev/kitchen-sink.astro` renderuje jego stany;
  - w `src/components/ui/` nie ma komponentu `progress`;
  - ochrona tras działa przez `PROTECTED_ROUTES` (`src/middleware.ts:4`), kontrola tokenów przez `GUARDED_DIRS` (`scripts/check-ui-literals.mjs:10`), a smoke ma wzorzec „redirects anonymous user” (`scripts/smoke.mjs:41`).
- Akcje czatu dostają `{ supabase, userId }` (`src/lib/assistant/actions.ts:6-9`), więc serwis dodawania posiłku musi przyjmować klienta i walidowane wejście, bez `Request` czy `FormData`.

## Desired End State

Zalogowany członek:

- widzi na dashboardzie kartę „Dziś”: „1450 / 2000 kcal”, „Posiłki: 2 / 4” i przycisk „Plan dnia”;
- pod `/plan` trafia na dzisiejszy dzień (`/plan/<dziś>`), a strzałkami ‹ › przechodzi o dzień wstecz i naprzód; przyciskiem „Dziś” wraca do dziś, a polem daty skacze do dowolnego dnia, także minionego;
- widzi na stronie dnia:
  - nagłówek z datą po polsku i etykietą „Dziś” / „Wczoraj” / „Jutro”, gdy pasuje;
  - sumę dnia na tle celu tego dnia: „1450 / 2000 kcal”, pasek postępu i „Zostało 550 kcal” albo „Przekroczono o 120 kcal”;
  - liczbę posiłków względem celu („Posiłki: 2 / 4”) i sumy B/T/W;
  - bez celu w tym dniu: same sumy i link „Ustaw cel”;
  - przy brakujących danych: etykietę „niepełne” i listę posiłków z powodem (np. „Owsianka — awokado: brak przelicznika dla tej jednostki”, „Placki — przepis usunięty”);
  - listę posiłków w kolejności dodania, a przy każdym nazwę (link do przepisu), liczbę porcji („1,5 porcji”), kcal dla tych porcji i przycisk „Usuń”;
- dodaje posiłek przez „Dodaj posiłek” → `/plan/<data>/add`: wyszukuje we własnych przepisach, przy wybranym ustawia porcje (domyślnie 1, co 0,5, od 0,5 do 20), klika „Dodaj” i wraca na dzień;
- usuwa posiłek z dowolnego dnia, także minionego, jednym przyciskiem;
- po edycji przepisu widzi zmienione wartości we wszystkich dniach, w których jest zaplanowany; po usunięciu przepisu posiłek zostaje w planach z ostatnią nazwą przepisu i etykietą „przepis usunięty”, bez wartości odżywczych.

Weryfikacja: testy Vitest dla czystej logiki, `lint`, `lint:ui`, `astro check`, `build`, `smoke` (w tym przekierowanie z `/plan`) oraz ręczne sprawdzenie RLS, triggera i przepływów w widoku mobilnym, lokalnie i na produkcji.

### Key Discoveries:

- `summarizeRecipe(...).perServing` × porcje posiłku daje wartości posiłku bez nowej matematyki. Suma dnia to suma posiłków, a `complete` dnia to koniunkcja `complete` posiłków.
- Jedno zapytanie PostgREST z osadzeniem `recipes(name, servings, recipe_ingredients(ingredient_id, quantity, unit))` zwraca wszystko, czego potrzeba dla dnia (albo kilku dni dla S-04); katalog ładuje potem jedno `loadIngredientCatalog`.
- Trigger `BEFORE DELETE` na `recipes` uruchamia się przed akcją `ON DELETE SET NULL` klucza obcego. Może więc zapisać nazwę przepisu w wpisach planu, zanim `recipe_id` stanie się `null`.
- Wiersz z `recipe_id` innego członka przeszedłby przez sam klucz obcy, bo FK nie podlega RLS. Polityka insert musi więc sprawdzić własność przepisu przez `exists`.

## What We're NOT Doing

- Przenoszenia posiłku na inny dzień (FR-025, nice-to-have; usunięcie i dodanie daje ten sam efekt).
- Zmiany liczby porcji ani kolejności posiłku już dodanego (usunięcie i ponowne dodanie).
- Nazwanych pór posiłków i slotów; plan to uporządkowana lista z licznikiem względem celu.
- Celów B/T/W i oceny „w celu / poza celem” z tolerancją; pokazujemy tylko kcal względem celu i sumy B/T/W.
- Migawki wartości odżywczych przy dodaniu; wartości liczymy na żywo z przepisu.
- Blokady edycji minionych dni; każdy dzień jest edytowalny.
- Widoku tygodnia i sum kilku dni naraz.
- Dodawania do planu ze strony przepisu.
- Listy zakupów (S-04) i polecenia czatu „dodaj do planu” (S-07); ten plan daje im tylko serwis i repository.

## Implementation Approach

1. **Wpis planu wskazuje przepis, wartości liczymy na żywo.** Tabela `meal_plan_entries` przechowuje dzień, przepis i porcje. Edycja przepisu i dane składników uzupełnione w Studio działają od razu we wszystkich dniach, tak jak w S-02.
2. **Usunięcie przepisu nie przepisuje historii.** `recipe_id` ma `on delete set null`, a trigger przed usunięciem przepisu zapisuje jego aktualną nazwę w `recipe_name` wpisów. Posiłek zostaje w planie jako „przepis usunięty” i liczy się jako brak w sumie dnia.
3. **Porcje na posiłek.** `servings` co 0,5 (domyślnie 1). Posiłek = `perServing × servings`. S-04 policzy zakupy jako ilość składnika × `servings` / porcje przepisu.
4. **Czysty moduł + repository**, jak w S-01 i S-02. Cała logika dat, walidacji, skalowania i sumy dnia jest w `meal-plan.ts` i ma testy. IO jest w `meal-plan-repository.ts`, które S-04 i S-07 wywołają bez zmian.
5. **UI bez JS.** Strony Astro SSR. Dodawanie i usuwanie to formularze `POST` do API, które przekierowuje z powrotem z komunikatem w query (`?added=1`, `?removed=1`, `?error=<klucz>`). Nawigacja dni to linki i formularz `GET` z polem daty. Pasek postępu to shadcn `Progress`, renderowany statycznie.
6. **Dashboard** dostaje kartę „Dziś” z niezależnym ładowaniem. Błąd planu nie psuje karty celu.

## Critical Implementation Details

- **Kolejność triggera i klucza obcego:** nazwa musi zostać zapisana w triggerze `BEFORE DELETE ... FOR EACH ROW` na `public.recipes`, nie w `AFTER`. Akcja `SET NULL` przebiega po triggerach `BEFORE`, więc w triggerze `recipe_id` jeszcze wskazuje przepis. Check `recipe_id is not null or recipe_name is not null` jest spełniony dopiero dlatego, że trigger zadziałał pierwszy. Wpisy planu nie mają polityki update, więc funkcja triggera musi być `security definer` z `set search_path = ''` i aktualizować wyłącznie `where recipe_id = old.id`.
- **Daty jako `YYYY-MM-DD` bez stref:** `shiftDate` i formatowanie daty liczą w UTC na `Date.UTC(...)`, nigdy w lokalnej strefie serwera ani przeglądarki. Inaczej przejście na czas letni (29.03, 25.10) przesuwa dzień. „Dziś” zawsze pochodzi z `todayInAppTimeZone()`.
- **Przekierowanie po formularzu:** API buduje adres powrotu wyłącznie z daty, która przeszła `isPlanDate` (`/plan/<date>`), a w innym wypadku wraca do `/plan`. Pole `date` z formularza nie może trafić do `Location` bez walidacji, bo to otwarte przekierowanie. Kody błędów w query to wyłącznie znane klucze, a strona zamienia je na tekst przez `planErrorMessage`.

## Phase 1: Model danych planu

### Overview

Tabela wpisów planu z RLS i sprawdzeniem własności przepisu, trigger zapamiętujący nazwę przepisu przy jego usunięciu, regeneracja typów.

### Changes Required:

#### 1. Migracja planu dnia

**File**: `supabase/migrations/20261115130000_meal_plan.sql`

**Intent**: Wprowadzić posiłek w planie dnia (dzień, przepis, porcje), widoczny i zmienialny wyłącznie przez właściciela, który przetrwa usunięcie przepisu z zachowaniem nazwy. Ograniczenia bazy odpowiadają walidacji zod z fazy 2.

**Contract**:

- **Tabela `public.meal_plan_entries`:**
  - `id uuid pk default gen_random_uuid()`;
  - `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`;
  - `plan_date date not null`;
  - `recipe_id uuid null references public.recipes(id) on delete set null`;
  - `recipe_name text null`, wypełniane wyłącznie przez trigger przy usunięciu przepisu;
  - `servings numeric(3,1) not null default 1` z check `servings >= 0.5 and servings <= 20 and servings * 2 = trunc(servings * 2)`;
  - `created_at timestamptz not null default now()`;
  - check `meal_plan_entries_recipe_or_name`: `recipe_id is not null or recipe_name is not null`;
  - indeks `(user_id, plan_date, created_at)` dla odczytu dnia i zakresu dni (S-04); indeks na `recipe_id` dla triggera i `set null`.
- **RLS** (`enable row level security`, brak polityk dla `anon`):
  - `meal_plan_entries_select_authenticated`: `using (user_id = (select auth.uid()))`;
  - `meal_plan_entries_insert_authenticated`: `with check` wymaga `user_id = (select auth.uid())`, `recipe_id is not null`, `recipe_name is null` oraz `exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid()))`;
  - `meal_plan_entries_delete_authenticated`: `using (user_id = (select auth.uid()))`;
  - brak polityki update (zmiana porcji jest poza zakresem).
- **Trigger nazwy:**
  - funkcja `public.remember_deleted_recipe_name() returns trigger`, `language plpgsql security definer set search_path = ''`: `update public.meal_plan_entries set recipe_name = old.name where recipe_id = old.id; return old;`;
  - `revoke execute ... from public, anon, authenticated`;
  - trigger `recipes_remember_name_before_delete` `before delete on public.recipes for each row`.
- Komentarz nagłówkowy w stylu migracji S-01: co tabela przechowuje, że wartości liczy się na żywo, jak działa usunięcie przepisu.

#### 2. Typy bazy

**File**: `src/db/database.types.ts`

**Intent**: Typy dla `meal_plan_entries`, żeby repository było w pełni typowane.

**Contract**: Regeneracja `npm run db:types` po `npx supabase db reset`. Bez ręcznych edycji.

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset`
- Typy bazy zawierają `meal_plan_entries`: `npm run db:types`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi i usuwa tylko swoje wpisy; insert wpisu z `recipe_id` przepisu członka B jest odrzucany; insert z ustawionym `recipe_name` jest odrzucany; update wpisu nie zmienia żadnego wiersza; rola `anon` nie widzi nic
- Insert z `servings` 0, 0.25 i 20.5 jest odrzucany; 0.5, 1.5 i 20 są przyjmowane
- Zmiana nazwy przepisu, a potem jego usunięcie zostawia wpisy członka (także z minionych dni) z `recipe_id = null` i `recipe_name` równym nowej nazwie; wpisy innych przepisów są nietknięte

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 2: Domena i serwisy

### Overview

Typy domenowe, czysty moduł planu (daty, walidacja, skalowanie porcji, suma dnia względem celu, etykiety) z testami oraz repository: odczyt dnia, odczyt wpisów dla wielu dni, dodanie i usunięcie posiłku.

### Changes Required:

#### 1. Typy domenowe

**File**: `src/types.ts`

**Intent**: Wspólne kształty planu dla repository, stron, dashboardu i przyszłych S-04 i S-07.

**Contract**: Nowa sekcja `// --- Meal plan ---`:

- `PlanEntry`: `id`, `date`, `servings`, `recipeId: string | null`, `name` (nazwa przepisu albo zapamiętana nazwa), `recipe: { servings: number; lines: QuantityLine[] } | null` (`null` dla usuniętego przepisu). To surowy wpis, który czyta też S-04.
- `PlanMealStatus = "ok" | "incomplete" | "recipe_deleted"`.
- `PlanMeal`: `id`, `recipeId`, `name`, `servings`, `nutrition: NutritionValues | null` (dla porcji posiłku, `null` przy usuniętym przepisie), `status`, `missing: MissingLine[]`.
- `KcalProgress`: `targetKcal`, `totalKcal` (zaokrąglone), `remainingKcal`, `overKcal`, `percent` (0–100).
- `DayPlan`: `date`, `meals: PlanMeal[]`, `totals: NutritionValues`, `complete`, `target: DailyTarget | null`, `kcal: KcalProgress | null`.
- `DashboardToday`: `{ kind: "loaded"; totalKcal: number; targetKcal: number | null; mealsCount: number; mealsTarget: number | null; complete: boolean } | { kind: "error" }`.

#### 2. Czysty moduł planu

**File**: `src/lib/services/meal-plan.ts`

**Intent**: Cała logika planu bez IO w jednym miejscu, testowalna bez bazy, wspólna dla stron, API i S-07.

**Contract**:

- **Stałe** zgodne z checkami migracji: `SERVINGS_MIN = 0.5`, `SERVINGS_MAX = 20`, `SERVINGS_STEP = 0.5`.
- **`isPlanDate(value: string): boolean`**: format `YYYY-MM-DD`, istniejąca data kalendarzowa (round-trip przez `Date.UTC`), rok 2000–2099.
- **`shiftDate(date, days): string`**: arytmetyka w UTC.
- **`mealPlanInputSchema`** (zod, polskie komunikaty):
  - `date` przez `isPlanDate` („Nieprawidłowa data.”);
  - `recipeId` jako uuid („Wybierz przepis.”);
  - `servings` z formularza jako string, przycinany, przecinek zamieniany na kropkę, pusty = brak („Podaj liczbę porcji.”); liczba od 0,5 do 20, wielokrotność 0,5 („Liczba porcji musi wynosić od 0,5 do 20, co 0,5.”);
  - eksport typu `MealPlanInput`.
- **`scaleNutrition(values, factor): NutritionValues`**.
- **`summarizePlanMeal(entry: PlanEntry, catalog): PlanMeal`**:
  - `recipe === null` → `status: "recipe_deleted"`, `nutrition: null`, `missing: []`;
  - w przeciwnym razie `summarizeRecipe(lines, recipe.servings, catalog)` z S-02, `nutrition = scaleNutrition(perServing, servings)`, `status` `"ok"` albo `"incomplete"` według `complete`, `missing` z podsumowania.
- **`kcalProgress(totalKcal, targetKcal): KcalProgress`**: porównuje `Math.round(totalKcal)` z celem (tak jak wyświetla `formatMacros`); `remainingKcal = max(0, cel − suma)`, `overKcal = max(0, suma − cel)`, `percent = min(100, round(suma / cel × 100))`.
- **`summarizeDay(date, meals, target): DayPlan`**:
  - `totals` to suma `nutrition` posiłków (pomija `null`);
  - `complete` tylko gdy każdy posiłek ma `status: "ok"` (pusty dzień jest kompletny);
  - `kcal = target ? kcalProgress(totals.kcal, target.kcalTarget) : null`.
- **`servingsLabel(n)`**: „1 porcja”, „2 porcje”, „5 porcji”, „12 porcji”, „22 porcje”, „0,5 porcji”, „1,5 porcji” (ułamki zawsze „porcji”, przecinek dziesiętny).
- **`formatPlanDate(date)`**: `Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })`, np. „poniedziałek, 16 listopada 2026”.
- **`relativeDayLabel(date, today)`**: „Dziś”, „Wczoraj”, „Jutro” albo `null`.
- **`planErrorMessage(key)`**: polski tekst dla znanych kluczy `invalid`, `invalid_servings`, `recipe_not_found`, `save_failed`, `not_found`, `remove_failed`; `null` dla nieznanego.
- **`toDashboardToday(day: DayPlan): DashboardToday`**: mapowanie dla karty „Dziś”.

#### 3. Repository planu

**File**: `src/lib/services/meal-plan-repository.ts`

**Intent**: Całe IO planu w jednym miejscu, według wzorca `daily-targets-repository.ts`: klient Supabase jako pierwszy argument, błędy Supabase jako `Error` z kontekstem, prezentacja błędu należy do wywołującego.

**Contract**:

- `loadPlanEntries(supabase, dates: string[]): Promise<PlanEntry[]>`:
  - jedno zapytanie: `id, plan_date, servings, recipe_id, recipe_name, recipes(name, servings, recipe_ingredients(ingredient_id, quantity, unit))` z `in("plan_date", dates)`, posortowane po `plan_date`, `created_at`, `id`;
  - `name` = `recipes.name` albo `recipe_name`; brak osadzonego przepisu → `recipe: null`;
  - eksportowane dla S-04 (zakres dni).
- `getDayPlan(supabase, date): Promise<DayPlan>`: równolegle `loadPlanEntries([date])` i `getTargetForDate(supabase, date)`, potem `loadIngredientCatalog` dla składników wszystkich posiłków, `summarizePlanMeal` per wpis i `summarizeDay`.
- `addMealToPlan(supabase, input: MealPlanInput): Promise<{ id: string }>`:
  - najpierw odczyt przepisu po `id` (`maybeSingle`); `null` → typowany `PlanRecipeNotFoundError` (cudzy i nieistniejący są nierozróżnialne);
  - potem insert `{ plan_date, recipe_id, servings }` i zwrot `id`;
  - to wejście dla akcji czatu S-07.
- `removeMealFromPlan(supabase, id): Promise<boolean>`: `delete ... eq("id", id).select("id")`; `true`, gdy usunięto wiersz.

#### 4. Testy

**File**: `src/lib/services/meal-plan.test.ts`

**Intent**: Pokryć czysty moduł przypadkami brzegowymi, które decydują o poprawności sumy dnia, dat i walidacji.

**Contract**: Vitest w stylu `daily-targets.test.ts` i `recipes.test.ts`, z typowanymi fixture'ami katalogu. Przypadki są wyliczone w sekcji Testing Strategy.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 3: Widok dnia i usuwanie

### Overview

Strony `/plan` i `/plan/[date]` z nawigacją po dniach, sumą względem celu, listą posiłków i usuwaniem posiłku formularzem. Do tego ochrona trasy, bramka tokenów, smoke i stany w kitchen-sink. Dane do ręcznej weryfikacji tej fazy wstawia się SQL-em, bo dodawanie przychodzi w fazie 4.

### Changes Required:

#### 1. Komponent paska postępu

**File**: `src/components/ui/progress.tsx`

**Intent**: Pasek kcal względem celu z zestawu shadcn, zgodnie z zasadą „najpierw `src/components/ui/`”.

**Contract**: `npx shadcn@latest add progress`; styl new-york, tokeny ról, bez ręcznych zmian kolorów. W Astro renderowany bez dyrektywy `client:*` (statyczny HTML) i z `aria-label`.

#### 2. API usuwania posiłku

**File**: `src/pages/api/plan/meals/[id]/remove.ts`

**Intent**: Usunąć posiłek z planu dowolnego dnia z formularza bez JS i wrócić na ten dzień.

**Contract**:

- `export const prerender = false`; `POST`; pola formularza: `date` (adres powrotu).
- `401 { error: "unauthorized" }` i `503 { error: "not_configured" }` jak w `preferences.ts`.
- Adres powrotu: `/plan/<date>`, gdy `isPlanDate(date)`, w przeciwnym razie `/plan`.
- `id` niebędące uuid albo `removeMealFromPlan` = `false` → przekierowanie `?error=not_found`; wyjątek → `console.error` i `?error=remove_failed`; sukces → `?removed=1`. Przekierowania kodem 303.

#### 3. Strony planu

**File**: `src/pages/plan/index.astro`, `src/pages/plan/[date].astro`

**Intent**: Jeden adres na dzień i wejście „na dziś” bez parametrów.

**Contract**:

- `index.astro`: `?date=` spełniające `isPlanDate` → przekierowanie na `/plan/<date>`, w przeciwnym razie na `/plan/<todayInAppTimeZone()>`; znany klucz `?error=` jest przekazywany dalej.
- `[date].astro`:
  - `!isPlanDate` → status 404 z komunikatem i linkiem „Wróć do dziś”;
  - `getDayPlan` w `try/catch`, przy błędzie stan błędu (`console.error` z komentarzem eslint-disable, jak `dashboard.astro`);
  - komunikat z `?added=1` („Dodano posiłek”), `?removed=1` („Usunięto posiłek”) albo `planErrorMessage(?error)`;
  - renderuje `DayPlanView`.

#### 4. Komponenty widoku dnia

**File**: `src/components/plan/DayPlanView.astro`, `src/components/plan/DayNav.astro`, `src/components/plan/DayTotals.astro`, `src/components/plan/PlanMealItem.astro`

**Intent**: Prezentacyjne komponenty bez dostępu do danych, sterowane propsami, żeby strona i kitchen-sink renderowały ten sam markup (wzorzec `DashboardView`).

**Contract**:

- `DayPlanView` — props: `date`, `today`, `state: { kind: "loaded"; day: DayPlan } | { kind: "error" }`, `notice: { tone: "success" | "error"; text: string } | null`. Układ: `DayNav`, komunikat, `DayTotals`, lista `PlanMealItem`, przycisk „Dodaj posiłek” (→ `/plan/<date>/add`), link do dashboardu.
- Stan pusty dnia: „Brak posiłków w planie” i przycisk „Dodaj posiłek”. Stan błędu: komunikat i „Spróbuj ponownie” (link do tej samej daty).
- `DayNav`:
  - linki ‹ (`/plan/<date − 1>`) i › (`/plan/<date + 1>`) z `aria-label` „Poprzedni dzień” / „Następny dzień”;
  - nagłówek: `relativeDayLabel` (gdy jest) i `formatPlanDate`;
  - link „Dziś”, gdy `date !== today`;
  - formularz `GET /plan` z `<input type="date" name="date">` i przyciskiem „Przejdź”.
- `DayTotals`:
  - z celem: „<suma> / <cel> kcal”, `Progress` z `percent`, „Zostało N kcal” albo „Przekroczono o N kcal” (`text-destructive`), „Posiłki: <liczba> / <mealsPerDay>”;
  - bez celu: „<suma> kcal”, „Posiłki: <liczba>” i link „Ustaw cel” (→ `/settings`);
  - wiersz B/T/W przez `formatMacros`;
  - przy `!complete`: `Badge` „niepełne” i lista: dla `recipe_deleted` „<nazwa> — przepis usunięty”, dla brakujących linii „<nazwa> — <składnik>: <missingReasonLabel>”.
- `PlanMealItem`:
  - nazwa jako link do `/recipes/<recipeId>` (tekst bez linku przy usuniętym przepisie);
  - `servingsLabel`, kcal posiłku (`formatMacros`), `Badge` „niepełne dane” albo „przepis usunięty”;
  - formularz `POST /api/plan/meals/<id>/remove` z ukrytym `date` i przyciskiem „Usuń” (`buttonVariants` ghost, `h-11`, `aria-label` „Usuń <nazwa> z planu”).
- Tylko tokeny ról, cel dotyku `h-11`.

#### 5. Wejście, ochrona i bramki

**File**: `src/middleware.ts`, `scripts/check-ui-literals.mjs`, `scripts/smoke.mjs`, `CLAUDE.md`

**Intent**: Plan dostępny tylko po zalogowaniu i chroniony tą samą bramką tokenów co dashboard i przepisy.

**Contract**:

- `"/plan"` w `PROTECTED_ROUTES`.
- `src/components/plan/` i `src/pages/plan/` w `GUARDED_DIRS`.
- Nowe kontrole smoke: `/plan` i `/plan/2026-01-01` przekierowują anonimowego użytkownika do `/auth/signin`.
- Zdanie o `lint:ui` w CLAUDE.md wymienia nowe ścieżki.

#### 6. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd każdego stanu widoku dnia bez przygotowywania danych (zasada z CLAUDE.md).

**Contract**: Sekcja „Plan dnia” z danymi fikcyjnymi `DayPlanView`:

- dziś poniżej celu, dzień powyżej celu, dzień bez celu;
- dzień niepełny (posiłek z brakującym przelicznikiem) i dzień z usuniętym przepisem;
- dzień pusty, dzień miniony (etykieta „Wczoraj” i link „Dziś”), błąd ładowania;
- komunikat sukcesu i komunikat błędu.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Kontrola tokenów obejmuje widoki planu i przechodzi: `npm run lint:ui`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test (w tym przekierowania z `/plan`) przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- W widoku mobilnym `/plan` przekierowuje na dzisiejszą datę; ‹ › zmieniają dzień o jeden, także przez granicę miesiąca i roku; pole daty przenosi na wybrany dzień; „Dziś” wraca do dziś; `/plan/2026-02-30` daje 404
- Posiłki wstawione SQL-em (przepis 2 szt. jajko + 100 g mąka pszenna, 2 porcje; posiłek 1,5 porcji) pokazują kcal posiłku i sumę dnia zgodne z ręcznym wyliczeniem z `supabase/seed.sql` (1,5 × połowa przepisu), bez etykiety „niepełne”
- Z celem 2000 kcal dzień pokazuje pasek i „Zostało …”; po dodaniu SQL-em posiłków ponad cel — „Przekroczono o …”; dzień sprzed pierwszego ustawienia celu pokazuje same sumy i link „Ustaw cel”
- Posiłek z przepisu z „1 szt. awokado” daje etykietę „niepełne” z powodem; po usunięciu przepisu z biblioteki posiłek zostaje z nazwą i etykietą „przepis usunięty”, a dzień jest „niepełny”
- „Usuń” przy posiłku z minionego dnia usuwa go i wraca na ten dzień z komunikatem; drugi członek nie widzi posiłków pierwszego; ponowne wysłanie formularza usuwania daje komunikat „Ten posiłek został już usunięty”
- `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Plan dnia” czytelnie w ciemnym motywie

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 4: Dodawanie posiłku i dashboard

### Overview

API dodawania i strona wyboru przepisu z wyszukiwarką i porcjami, karta „Dziś” na dashboardzie, stany w kitchen-sink i wdrożenie całego slice'a na produkcję.

### Changes Required:

#### 1. API dodawania posiłku

**File**: `src/pages/api/plan/meals/index.ts`

**Intent**: Dodać przepis do planu dnia z formularza bez JS przez wspólny serwis `addMealToPlan`.

**Contract**:

- `export const prerender = false`; `POST`; pola formularza: `date`, `recipeId`, `servings`.
- `401` / `503` jak w `remove.ts`.
- Walidacja `mealPlanInputSchema`:
  - przy niepoprawnej dacie → `/plan?error=invalid`;
  - przy błędzie porcji → `/plan/<date>/add?error=invalid_servings`;
  - przy innym błędzie → `/plan/<date>/add?error=invalid`.
- `PlanRecipeNotFoundError` → `/plan/<date>/add?error=recipe_not_found`; inny wyjątek → `console.error` i `?error=save_failed`.
- Sukces → 303 na `/plan/<date>?added=1`.

#### 2. Strona wyboru przepisu

**File**: `src/pages/plan/[date]/add.astro`, `src/components/plan/AddMealView.astro`

**Intent**: Członek wybiera przepis z własnej biblioteki i liczbę porcji dla wskazanego dnia, na telefonie, bez JS.

**Contract**:

- Strona: `!isPlanDate` → 404 jak w `[date].astro`; `listRecipes(supabase, { query: q })` z S-02 w `try/catch` (błąd → stan błędu); komunikat z `planErrorMessage(?error)`; renderuje `AddMealView`.
- `AddMealView` (prezentacyjny) — props: `date`, `query`, `state: { kind: "loaded"; recipes: RecipeListItem[] } | { kind: "error" }`, `error: string | null`.
  - Nagłówek „Dodaj posiłek” z `formatPlanDate(date)` i link „← Wróć do dnia”.
  - Formularz `GET` z `q` (shadcn `Input`) i przyciskiem „Szukaj”.
  - Element listy: nazwa, „<kcal> kcal / porcja”, `Badge` „niepełne dane”, gdy `!summary.complete`, oraz formularz `POST /api/plan/meals` z ukrytymi `date` i `recipeId`, polem porcji (`type="number"`, `inputmode="decimal"`, `min=0.5`, `max=20`, `step=0.5`, wartość 1, z `Label`) i przyciskiem „Dodaj” (`h-11`).
  - Stany: brak przepisów → „Nie masz jeszcze przepisów” i link „Dodaj przepis” (→ `/recipes/new`); brak wyników → „Brak przepisów pasujących do «…»” i link „Wyczyść”; błąd ładowania; komunikat błędu z API.

#### 3. Karta „Dziś” na dashboardzie

**File**: `src/pages/dashboard.astro`, `src/components/dashboard/DashboardView.astro`

**Intent**: Dashboard „Twój dzień” pokazuje, jak wygląda dzisiejszy plan, i prowadzi do niego jednym przyciskiem.

**Contract**:

- `dashboard.astro` ładuje cel (jak dziś) i `getDayPlan(supabase, today)` niezależnie (`Promise.allSettled`); błąd planu → `today: { kind: "error" }` bez wpływu na kartę celu.
- `DashboardView` dostaje prop `today: DashboardToday` i kartę „Dziś” nad kartą celu:
  - `loaded`: „<suma> / <cel> kcal” (bez celu „<suma> kcal”), „Posiłki: <liczba> / <cel>” (bez celu „Posiłki: <liczba>”), dopisek „niepełne dane”, gdy `!complete`; przy zerze posiłków „Brak posiłków w planie na dziś”;
  - przycisk „Plan dnia” (→ `/plan`, `buttonVariants`, `h-11`);
  - `error`: komunikat i „Spróbuj ponownie”, jak w karcie celu.

#### 4. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd stanów strony dodawania i karty „Dziś”.

**Contract**:

- `AddMealView`: lista przepisów (w tym „niepełne dane”), pusta biblioteka, brak wyników, komunikat błędu z API, błąd ładowania.
- Macierz stanów dashboardu rozszerzona o `today`: dzień z celem, bez celu, pusty, niepełny i błąd.

#### 5. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić schemat planu w hostowanej bazie przed wdrożeniem aplikacji, która z niego korzysta. Wymaga, by migracja S-02 była już na produkcji.

**Contract**: `npx supabase db push --linked` (migracja z fazy 1), potem `npm run deploy`.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Kontrola tokenów przechodzi: `npm run lint:ui`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- W widoku mobilnym: „Dodaj posiłek” → wyszukanie „JAJ” → ustawienie „1,5” porcji → „Dodaj” wraca na dzień z komunikatem, a posiłek ma „1,5 porcji” i kcal = 1,5 × wartość na porcję
- Dodanie trzech posiłków do jutra i dwóch do pojutrza: każdy dzień pokazuje tylko swoje posiłki w kolejności dodania i własną sumę względem celu
- Porcje „0”, „0,25” i „21” (wysłane z ominięciem walidacji przeglądarki, np. przez zmianę `min` w devtools) dają komunikat o porcjach na stronie dodawania; `recipeId` przepisu drugiego członka daje „Nie znaleziono przepisu”
- Pusta biblioteka pokazuje link „Dodaj przepis”; fraza bez wyników pokazuje „Wyczyść”
- Dashboard pokazuje kartę „Dziś” zgodną z planem na dziś i przycisk „Plan dnia”; z pustym planem — „Brak posiłków w planie na dziś”
- Edycja przepisu (zmiana ilości składnika) zmienia sumę w każdym dniu, w którym jest zaplanowany, także minionym
- `/dev/kitchen-sink` pokazuje wszystkie nowe stany czytelnie w ciemnym motywie
- Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona; dodanie posiłku do dziś i usunięcie go działa na wdrożonym adresie z telefonu

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`src/lib/services/meal-plan.test.ts`:

- **`isPlanDate`**: `2026-11-16` przyjęte; `2026-02-30`, `2026-02-29`, `2026-2-3`, `1999-12-31`, `2100-01-01`, pusty string i tekst odrzucone; `2028-02-29` przyjęte.
- **`shiftDate`**: przez koniec miesiąca, koniec roku, 29 lutego w roku przestępnym; dni zmiany czasu (`2026-03-29` +1 → `2026-03-30`, `2026-10-25` −1 → `2026-10-24`).
- **`mealPlanInputSchema`**:
  - poprawne wejście;
  - porcje „1,5” → 1.5, „ 2 ” → 2, „0,5” i „20” przyjęte;
  - „0”, „0,25”, „20,5”, „abc” i pusty string odrzucone;
  - `recipeId` nie-uuid i niepoprawna data odrzucone;
  - każdy błąd ma komunikat po polsku.
- **`summarizePlanMeal`**:
  - przepis kompletny na 4 porcje, posiłek 1,5 porcji → wartości = całość / 4 × 1,5, `status: "ok"`;
  - przepis z brakującym przelicznikiem → częściowe wartości, `status: "incomplete"`, `missing` z powodem;
  - usunięty przepis → `status: "recipe_deleted"`, `nutrition: null`, nazwa z wpisu.
- **`summarizeDay`**:
  - suma kilku posiłków;
  - jeden posiłek niepełny albo usunięty → `complete: false`, a suma obejmuje pozostałe;
  - pusty dzień → zera i `complete: true`;
  - bez celu → `kcal: null`.
- **`kcalProgress`**: poniżej celu (1450/2000 → zostało 550, 73%), powyżej (2120/2000 → przekroczono o 120, 100%), dokładnie w celu, zaokrąglenie (1999,6 → 2000: zostało 0, przekroczono 0, 100%).
- **`servingsLabel`**: 0,5; 1; 1,5; 2; 4; 5; 12; 22.
- **`relativeDayLabel`**, **`formatPlanDate`** (polska nazwa dnia i miesiąca), **`planErrorMessage`** (każdy znany klucz, nieznany → `null`), **`toDashboardToday`**.

### Integration Tests:

- Brak automatycznych testów z bazą (konwencja repo). RLS, check porcji i trigger nazwy weryfikujemy ręcznie w fazie 1.
- Przekierowania z `/plan` obejmuje `npm run smoke`.

### Manual Testing Steps:

1. Zresetuj lokalną bazę, zaloguj się dwoma kontami i sprawdź izolację planów (strona dnia, formularz usuwania z cudzym `id`, dodanie cudzego przepisu).
2. Ustaw cel, dodaj posiłki na dziś, jutro i wczoraj, sprawdź sumy, pasek i „Zostało / Przekroczono”.
3. Edytuj przepis i sprawdź, że sumy zmieniły się we wszystkich dniach; usuń przepis i sprawdź etykietę „przepis usunięty” z aktualną nazwą.
4. Przejdź przez dni strzałkami i polem daty, także przez granicę miesiąca; sprawdź dzień sprzed pierwszego celu.

## Performance Considerations

- Strona dnia wykonuje stałą liczbę zapytań: wpisy z osadzonymi przepisami i liniami, cel (równolegle) oraz katalog dla ich składników. Przy skali rodzinnej (kilka posiłków dziennie) nie potrzebuje cache.
- Dashboard dodaje odczyt planu dnia równolegle do odczytu celu.
- Indeks `(user_id, plan_date, created_at)` obsługuje odczyt dnia i przyszły odczyt zakresu dni w S-04.

## Migration Notes

- Migracja jest addytywna: nowa tabela, funkcja i trigger na `recipes`. Nie zmienia istniejących wierszy.
- Wymaga wcześniejszej migracji S-02 (`20261115120000_recipe_library.sql`) lokalnie i na produkcji, bo ma klucz obcy i trigger na `public.recipes`.
- Produkcja: `npx supabase db push --linked` przed `npm run deploy` (faza 4).
- Wycofanie: usunięcie triggera `recipes_remember_name_before_delete`, funkcji `remember_deleted_recipe_name` i tabeli `meal_plan_entries`.
- Kontrakt dla S-04: wpisy czyta `loadPlanEntries(supabase, dates)`. Ilość składnika do kupienia to ilość linii przepisu × `servings` posiłku / `servings` przepisu. Posiłki z `recipe: null` (usunięty przepis) nie mają linii i lista musi je pokazać, a nie pominąć.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-03, PRD refs FR-012, FR-013, FR-014, FR-023)
- PRD: `context/foundation/prd.md` (sekcja „Plan posiłków”, FR-012–FR-014, FR-023, FR-025)
- Kontrakt S-02: `context/changes/recipe-library-with-macros/plan.md` (tabele, `summarizeRecipe`, `listRecipes`, decyzja odłożona do S-03 w „What We're NOT Doing”)
- Cele S-01: `src/lib/services/daily-targets.ts:21`, `src/lib/services/daily-targets-repository.ts:22`, `supabase/migrations/20261112100000_daily_targets.sql`
- Silnik F-01: `src/lib/services/nutrition.ts:9`, `src/lib/services/ingredient-catalog.ts:57`
- Wzorzec API z formularzem: `src/pages/api/preferences.ts`
- Wzorzec widoku prezentacyjnego: `src/components/dashboard/DashboardView.astro`, `src/pages/dashboard.astro`
- Interfejs akcji czatu (przyszły konsument S-07): `src/lib/assistant/actions.ts:6-30`
- Notatka S-04 czekająca na ten kontrakt: `context/changes/shopping-list-from-plan/change.md`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Model danych planu

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset` — d04a117
- [x] 1.2 Typy bazy zawierają `meal_plan_entries`: `npm run db:types` — d04a117
- [x] 1.3 Lint przechodzi: `npm run lint` — d04a117
- [x] 1.4 Sprawdzenie typów przechodzi: `npx astro check` — d04a117
- [x] 1.5 Build przechodzi: `npm run build` — d04a117

#### Manual

- [x] 1.6 RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi i usuwa tylko swoje wpisy; insert wpisu z `recipe_id` przepisu członka B jest odrzucany; insert z ustawionym `recipe_name` jest odrzucany; update wpisu nie zmienia żadnego wiersza; rola `anon` nie widzi nic — d04a117
- [x] 1.7 Insert z `servings` 0, 0.25 i 20.5 jest odrzucany; 0.5, 1.5 i 20 są przyjmowane — d04a117
- [x] 1.8 Zmiana nazwy przepisu, a potem jego usunięcie zostawia wpisy członka (także z minionych dni) z `recipe_id = null` i `recipe_name` równym nowej nazwie; wpisy innych przepisów są nietknięte — d04a117

### Phase 2: Domena i serwisy

#### Automated

- [x] 2.1 Testy przechodzą: `npm test` — ced5743
- [x] 2.2 Lint przechodzi: `npm run lint` — ced5743
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — ced5743

### Phase 3: Widok dnia i usuwanie

#### Automated

- [x] 3.1 Testy przechodzą: `npm test` — bc73644
- [x] 3.2 Lint przechodzi: `npm run lint` — bc73644
- [x] 3.3 Kontrola tokenów obejmuje widoki planu i przechodzi: `npm run lint:ui` — bc73644
- [x] 3.4 Sprawdzenie typów przechodzi: `npx astro check` — bc73644
- [x] 3.5 Build przechodzi: `npm run build` — bc73644
- [x] 3.6 Smoke test (w tym przekierowania z `/plan`) przechodzi na lokalnym preview: `npm run smoke` — bc73644

#### Manual

- [x] 3.7 W widoku mobilnym `/plan` przekierowuje na dzisiejszą datę; ‹ › zmieniają dzień o jeden, także przez granicę miesiąca i roku; pole daty przenosi na wybrany dzień; „Dziś” wraca do dziś; `/plan/2026-02-30` daje 404 — bc73644
- [x] 3.8 Posiłki wstawione SQL-em (przepis 2 szt. jajko + 100 g mąka pszenna, 2 porcje; posiłek 1,5 porcji) pokazują kcal posiłku i sumę dnia zgodne z ręcznym wyliczeniem z `supabase/seed.sql` (1,5 × połowa przepisu), bez etykiety „niepełne” — bc73644
- [x] 3.9 Z celem 2000 kcal dzień pokazuje pasek i „Zostało …”; po dodaniu SQL-em posiłków ponad cel — „Przekroczono o …”; dzień sprzed pierwszego ustawienia celu pokazuje same sumy i link „Ustaw cel” — bc73644
- [x] 3.10 Posiłek z przepisu z „1 szt. awokado” daje etykietę „niepełne” z powodem; po usunięciu przepisu z biblioteki posiłek zostaje z nazwą i etykietą „przepis usunięty”, a dzień jest „niepełny” — bc73644
- [x] 3.11 „Usuń” przy posiłku z minionego dnia usuwa go i wraca na ten dzień z komunikatem; drugi członek nie widzi posiłków pierwszego; ponowne wysłanie formularza usuwania daje komunikat „Ten posiłek został już usunięty” — bc73644
- [x] 3.12 `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Plan dnia” czytelnie w ciemnym motywie — bc73644

### Phase 4: Dodawanie posiłku i dashboard

#### Automated

- [x] 4.1 Testy przechodzą: `npm test` — 0cc2af2
- [x] 4.2 Lint przechodzi: `npm run lint` — 0cc2af2
- [x] 4.3 Kontrola tokenów przechodzi: `npm run lint:ui` — 0cc2af2
- [x] 4.4 Sprawdzenie typów przechodzi: `npx astro check` — 0cc2af2
- [x] 4.5 Build przechodzi: `npm run build` — 0cc2af2
- [x] 4.6 Smoke test przechodzi na lokalnym preview: `npm run smoke` — 0cc2af2

#### Manual

- [x] 4.7 W widoku mobilnym: „Dodaj posiłek” → wyszukanie „JAJ” → ustawienie „1,5” porcji → „Dodaj” wraca na dzień z komunikatem, a posiłek ma „1,5 porcji” i kcal = 1,5 × wartość na porcję — 0cc2af2
- [x] 4.8 Dodanie trzech posiłków do jutra i dwóch do pojutrza: każdy dzień pokazuje tylko swoje posiłki w kolejności dodania i własną sumę względem celu — 0cc2af2
- [x] 4.9 Porcje „0”, „0,25” i „21” (wysłane z ominięciem walidacji przeglądarki, np. przez zmianę `min` w devtools) dają komunikat o porcjach na stronie dodawania; `recipeId` przepisu drugiego członka daje „Nie znaleziono przepisu” — 0cc2af2
- [x] 4.10 Pusta biblioteka pokazuje link „Dodaj przepis”; fraza bez wyników pokazuje „Wyczyść” — 0cc2af2
- [x] 4.11 Dashboard pokazuje kartę „Dziś” zgodną z planem na dziś i przycisk „Plan dnia”; z pustym planem — „Brak posiłków w planie na dziś” — 0cc2af2
- [x] 4.12 Edycja przepisu (zmiana ilości składnika) zmienia sumę w każdym dniu, w którym jest zaplanowany, także minionym — 0cc2af2
- [x] 4.13 `/dev/kitchen-sink` pokazuje wszystkie nowe stany czytelnie w ciemnym motywie — 0cc2af2
- [x] 4.14 Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona; dodanie posiłku do dziś i usunięcie go działa na wdrożonym adresie z telefonu — 0cc2af2
