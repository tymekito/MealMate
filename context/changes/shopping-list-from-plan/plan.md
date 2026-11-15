# Lista zakupów z planu — Implementation Plan

## Overview

Slice S-04 z roadmapy (FR-015, FR-024, US-01), gwiazda przewodnia MVP. Członek na `/shopping/new` zaznacza dowolne dni spośród najbliższych 14 i tworzy listę zakupów ze wszystkich posiłków zaplanowanych w tych dniach. Każdy składnik występuje na liście raz, z sumą w miarach domowych i w gramach („jajko — 2 szt. + 50 g · ok. 170 g”). Lista jest zapisaną migawką pod `/shopping`, a członek odhacza na niej kupione pozycje. Członek ma jedną bieżącą listę, a nowa ją zastępuje. Braki danych (składnik bez przelicznika, posiłek z usuniętym przepisem) są jawnie oznaczone, a nie pomijane. Tworzenie listy jest wydzielonym serwisem, bo polecenie czatu z S-08 wywoła go po zatwierdzeniu szkicu.

## Current State Analysis

- Nie ma tabel list zakupów, tras `/shopping` ani komponentów listy.
- **S-02 i S-03 są zaplanowane, ale niezaimplementowane.** Ten plan opiera się na ich kontraktach:
  - `loadPlanEntries(supabase, dates)` z `src/lib/services/meal-plan-repository.ts` zwraca `PlanEntry[]` (`date`, `servings`, `name`, `recipe: { servings, lines: QuantityLine[] } | null`), posortowane po dniu i kolejności dodania (`context/changes/day-meal-plan-with-targets/plan.md:213-216`);
  - ilość do kupienia to ilość linii × `servings` posiłku / `servings` przepisu, a posiłki z `recipe: null` (usunięty przepis) lista musi pokazać, a nie pominąć (`day-meal-plan-with-targets/plan.md:514`);
  - `isPlanDate`, `shiftDate`, `relativeDayLabel` z `src/lib/services/meal-plan.ts` (S-03, faza 2);
  - tabela `meal_plan_entries` z indeksem `(user_id, plan_date, created_at)`, który obsługuje odczyt zakresu dni (`day-meal-plan-with-targets/plan.md:111`);
  - komponent shadcn `badge` z fazy 4 S-02.
- Silnik F-01 jest gotowy:
  - `toGrams` (`src/lib/services/unit-conversion.ts:18`) przelicza `g`/`kg` bezpośrednio, `l` przez `ml`, potem przelicznik składnika, potem ogólny (nigdy dla `piece`). Niczego nie zgaduje: zwraca `missing_conversion` albo `unknown_ingredient`.
  - `loadIngredientCatalog(supabase, ids)` (`src/lib/services/ingredient-catalog.ts:57`) ładuje nazwy i przeliczniki wielu składników jednym wywołaniem.
  - Plan F-01 jawnie zostawił S-04 sumowanie w listę, format „2 jajka — ok. 120 g” i zaokrąglanie do wyświetlania (`context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan.md:34-35`).
  - Seed: jajko 60 g/szt., mąka pszenna, mleko 2% bez własnych przeliczników (ogólne `ml` = 1 g), awokado bez przelicznika na sztuki (`supabase/seed.sql`).
- Wartości odżywcze nie mają znaczenia dla listy. Liczą się tylko gramy, więc `missing_nutrition` nie jest tu brakiem.
- supabase-js nie ma transakcji. S-02 rozwiązuje to funkcją `security invoker` wywoływaną przez `rpc` (`recipe-library-with-macros/plan.md:71-76`). Zastąpienie listy (usunięcie starej, wstawienie nowej i jej pozycji) wymaga tego samego.
- Wzorce:
  - API JSON dla wyspy React: `src/pages/api/assistant/drafts/[id]/approve.ts` (401, uuid → 404, 503 `not_configured`);
  - formularz `POST` z przekierowaniem i kluczem komunikatu w query: `src/pages/api/preferences.ts`, rozwinięty w S-03 (`day-meal-plan-with-targets/plan.md:84`);
  - ochrona tras w `PROTECTED_ROUTES` (`src/middleware.ts:4`), bramka tokenów w `GUARDED_DIRS` (`scripts/check-ui-literals.mjs:10`), smoke „redirects anonymous user” (`scripts/smoke.mjs:41`), przyciski akcji dashboardu (`src/components/dashboard/DashboardView.astro:69-77`);
  - dzień kalendarzowy w `Europe/Warsaw`: `todayInAppTimeZone()` (`src/lib/services/daily-targets.ts:21`).
- Akcje czatu dostają `{ supabase, userId }` (`src/lib/assistant/actions.ts:6-9`), więc serwis tworzenia listy musi przyjmować klienta i listę dat, bez `Request` czy `FormData`.

## Desired End State

Zalogowany członek:

- otwiera z dashboardu „Lista zakupów” i trafia na `/shopping`; bez listy widzi „Nie masz jeszcze listy zakupów” i przycisk „Utwórz listę”;
- na `/shopping/new` widzi 14 dni od dziś, każdy z polem wyboru i liczbą posiłków („pon. 16.11 · Dziś — 3 posiłki”, „czw. 19.11 — brak posiłków”); zaznacza dowolne dni, także nie po kolei, i klika „Utwórz listę”;
- gdy ma już listę, widzi przy przycisku informację „Masz już listę na: pon. 16.11, wt. 17.11 (kupione 3 / 12). Utworzenie nowej listy ją zastąpi.”;
- bez zaznaczonego dnia dostaje „Zaznacz co najmniej jeden dzień.”, a gdy w zaznaczonych dniach nie ma posiłków — „W zaznaczonych dniach nie ma posiłków.”, i lista nie powstaje;
- na `/shopping` widzi listę na wybrane dni:
  - nagłówek z dniami listy i licznikiem „Kupione 3 / 12”;
  - pozycje alfabetycznie, każdy składnik raz, np.:
    - „jajko — 2 szt. + 50 g · ok. 170 g”;
    - „jajko — 1,25 szt. · ok. 75 g” (ilości dokładne, do 2 miejsc po przecinku, gramy w całości);
    - „mąka pszenna — 300 g”;
    - „mleko 2% — 500 ml · ok. 500 g”;
    - „oliwa — 1,5 łyżki · ok. 21 g”;
    - „awokado — 1 szt. + 100 g · ok. 100 g + 1 szt. bez przelicznika” z oznaczeniem „brak przelicznika”;
  - przy brakach baner „Lista niepełna” z posiłkami, których przepis usunięto („Placki (śr. 18.11) — przepis usunięty, składniki nieznane”), i liczbą pozycji bez przelicznika;
- odhacza pozycję jednym dotknięciem w sklepie: pozycja szarzeje i zostaje przekreślona, nie zmienia miejsca, a licznik rośnie; stan przetrwa przeładowanie i jest ten sam na innym telefonie;
- po zmianie planu tworzy nową listę; poprzednia (razem z odhaczeniami) znika.

Weryfikacja: testy Vitest dla czystej logiki, `lint`, `lint:ui`, `astro check`, `build`, `smoke` (w tym przekierowania z `/shopping`) oraz ręczne sprawdzenie RLS, grantu kolumny i przepływów w widoku mobilnym, lokalnie i na produkcji.

### Key Discoveries:

- `toGrams` jest liniowy względem ilości, więc można najpierw zsumować ilości per (składnik, jednostka), a potem przeliczyć sumę jednym wywołaniem. Wynik jest ten sam, co przy przeliczaniu linii po linii, a każda grupa jednostki jest w całości przeliczalna albo w całości nie.
- Przelicznik zależy od pary (składnik, jednostka), więc „bez przelicznika” dotyczy całej grupy jednostki (np. wszystkich sztuk awokado), nigdy części grupy.
- RLS nie ogranicza kolumn. Polityka update dla pozycji listy pozwoliłaby członkowi zmienić ilości przez PostgREST. Odhaczanie musi więc opierać się na grancie kolumnowym `update (checked)`.
- Akcje referencyjne kluczy obcych (`on delete cascade`) nie podlegają RLS, więc usunięcie listy usuwa jej pozycje bez polityki delete na pozycjach.

## What We're NOT Doing

- Ręcznych pozycji spoza planu („papier toaletowy”), edycji ilości i usuwania pojedynczych pozycji. Lista zawiera dokładnie składniki z planu, a członek tylko je odhacza.
- Wielu list naraz i historii list. Nowa lista zastępuje bieżącą.
- Aktualizacji listy po zmianie planu i przenoszenia odhaczeń na nową listę. Po zmianie planu członek tworzy listę od nowa.
- Wyboru dni minionych i dalszych niż 14 dni w formularzu. Serwis przyjmuje dowolne poprawne daty (do 14), co zostawia S-08 swobodę.
- Zaokrąglania sztuk w górę („kup 2”) i przeliczania sumy na jedną miarę domową. Ilości są dokładne.
- Kategorii i działów sklepu. Kolejność jest alfabetyczna.
- Przesuwania odhaczonych pozycji na koniec listy. Kolejność jest stała.
- Trybu offline i kolejkowania odhaczeń bez sieci. Nieudany zapis cofa odhaczenie z komunikatem.
- Odhaczania bez JS. Strony działają bez JS, ale odhaczanie wymaga wyspy React.
- Polecenia czatu „utwórz listę” (S-08). Ten plan daje mu tylko serwis `createShoppingList`.

## Implementation Approach

1. **Migawka liczona w TS, zapisywana atomowo w SQL.** Czysty moduł `shopping-list.ts` zamienia wpisy planu i katalog w szkic listy: pozycje z sumami per jednostka, gramami albo powodem braku, oraz luki (posiłki z usuniętym przepisem). Funkcja `public.replace_shopping_list(...)` z `security invoker` w jednej transakcji usuwa bieżącą listę członka i wstawia nową z pozycjami.
2. **Jedna lista na członka.** `shopping_lists.user_id` jest unikalne. Pozycje przechowują nazwę składnika i ilości jako migawkę, więc lista się nie zmienia, gdy zmieni się plan albo przepis.
3. **Ilości w pozycji jako `jsonb`.** Pozycja przechowuje tablicę `amounts`: jednostka po normalizacji (`kg` → `g`, `l` → `ml`), suma ilości, gramy albo `null` i powód braku. Tekst wiersza powstaje przy wyświetlaniu z czystych funkcji formatujących. Odczyt waliduje `jsonb` schematem zod.
4. **Odhaczanie jako jedyna zmiana w miejscu.** Grant kolumnowy `update (checked)` plus polityka update przez własność listy. Wyspa React z hookiem odhacza optymistycznie i wysyła `PATCH`.
5. **Strony Astro SSR i formularze `POST`**, jak w S-03: tworzenie listy przekierowuje z kluczem komunikatu, a potwierdzenie zastąpienia to informacja przy przycisku, bez JS.

## Critical Implementation Details

- **Grant kolumnowy:** Supabase domyślnie nadaje `authenticated` wszystkie uprawnienia do nowych tabel w `public`. Migracja musi wykonać `revoke update on public.shopping_list_items from authenticated, anon`, a potem `grant update (checked) on public.shopping_list_items to authenticated`. Samo dodanie grantu kolumnowego nic nie ograniczy. Polityka update (własność listy) jest nadal potrzebna, bo grant nie sprawdza właściciela wiersza.
- **Stabilny wiersz pod kciukiem:** odhaczenie nie zmienia kolejności ani wysokości wiersza. Cały wiersz (`<label>` z natywnym checkboxem, min. `h-11`) jest celem dotyku. Wiersz z zapisem w toku nie przyjmuje kolejnego dotknięcia. Bez tego szybkie podwójne dotknięcie wysyła dwa sprzeczne `PATCH`, które mogą dojść w złej kolejności.

## Phase 1: Model danych listy

### Overview

Tabele bieżącej listy i jej pozycji z RLS, grant kolumnowy na odhaczanie, atomowa funkcja zastępowania listy i regeneracja typów.

### Changes Required:

#### 1. Migracja listy zakupów

**File**: `supabase/migrations/20261115140000_shopping_list.sql`

**Intent**: Wprowadzić jedną bieżącą listę zakupów na członka jako migawkę pozycji, widoczną wyłącznie dla właściciela, w której członek może zmienić tylko stan odhaczenia. Zastąpienie listy ma być atomowe.

**Contract**:

- **Tabela `public.shopping_lists`:**
  - `id uuid pk default gen_random_uuid()`;
  - `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`, z `unique` (jedna bieżąca lista);
  - `plan_dates date[] not null` z check `cardinality(plan_dates) between 1 and 14`;
  - `gaps jsonb not null default '[]'` z check `jsonb_typeof(gaps) = 'array'`: posiłki z usuniętym przepisem `[{date, name}]`;
  - `created_at timestamptz not null default now()`.
- **Tabela `public.shopping_list_items`:**
  - `id uuid pk default gen_random_uuid()`;
  - `list_id uuid not null references public.shopping_lists(id) on delete cascade`;
  - `ingredient_id uuid null references public.ingredients(id) on delete set null`;
  - `ingredient_name text not null` (migawka nazwy);
  - `amounts jsonb not null` z check `jsonb_typeof(amounts) = 'array' and jsonb_array_length(amounts) >= 1`: `[{unit, quantity, grams, reason}]`;
  - `position integer not null`, unique `(list_id, position)`;
  - `checked boolean not null default false`.
- **RLS** (`enable row level security`, brak polityk dla `anon`):
  - `shopping_lists_{select,insert,delete}_authenticated` z `user_id = (select auth.uid())`; bez polityki update;
  - `shopping_list_items_{select,insert}_authenticated` przez `exists (select 1 from public.shopping_lists l where l.id = list_id and l.user_id = (select auth.uid()))`;
  - `shopping_list_items_update_authenticated` z tym samym `exists` w `using` i `with check`;
  - bez polityki delete na pozycjach (usuwa je kaskada listy).
- **Grant kolumnowy** według sekcji Critical Implementation Details.
- **Funkcja zastępowania:**
  - sygnatura `public.replace_shopping_list(p_dates date[], p_gaps jsonb, p_items jsonb) returns uuid`;
  - `language plpgsql security invoker set search_path = ''`;
  - `p_items` to tablica `{ingredient_id: uuid | null, ingredient_name: text, amounts: jsonb}`, w kolejności wyświetlania;
  - działanie: `delete from public.shopping_lists where user_id = auth.uid()`, insert listy z `p_dates` i `p_gaps`, insert pozycji z `position` według kolejności w tablicy (`with ordinality`), zwraca `id` listy;
  - `revoke execute … from public, anon`, `grant execute … to authenticated`.
- Komentarz nagłówkowy w stylu poprzednich migracji: lista jest migawką, jedna na członka, członek zmienia tylko `checked`.

#### 2. Typy bazy

**File**: `src/db/database.types.ts`

**Intent**: Typy dla nowych tabel i funkcji `replace_shopping_list`, żeby repository było w pełni typowane.

**Contract**: Regeneracja `npm run db:types` po `npx supabase db reset`. Bez ręcznych edycji.

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset`
- Typy bazy zawierają `shopping_lists`, `shopping_list_items` i `replace_shopping_list`: `npm run db:types`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi tylko swoją listę i jej pozycje, nie może wstawić pozycji do listy członka B ani jej odhaczyć; rola `anon` nie widzi nic
- Jako członek A `update shopping_list_items set checked = true` zmienia wiersz, a `update … set ingredient_name = 'x'` albo `set amounts = '[]'` kończy się błędem uprawnień
- `replace_shopping_list` wywołane dwa razy przez członka A zostawia dokładnie jedną listę z pozycjami z drugiego wywołania i pozycjami w kolejności z `p_items`; lista członka B jest nietknięta
- `replace_shopping_list` z pozycją o pustym `amounts` albo z 15 datami kończy się błędem i zostawia poprzednią listę bez zmian

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 2: Domena i serwisy

### Overview

Typy domenowe, czysty moduł listy (sumowanie z planu, formatowanie ilości z odmianą, walidacja dni, etykiety) z testami oraz repository: liczba posiłków per dzień, utworzenie listy (serwis dla S-08), odczyt bieżącej listy i odhaczanie.

### Changes Required:

#### 1. Typy domenowe

**File**: `src/types.ts`

**Intent**: Wspólne kształty listy dla repository, stron, wyspy i przyszłego S-08.

**Contract**: Nowa sekcja `// --- Shopping list ---`:

- `ShoppingUnit = Exclude<MeasureUnit, "kg" | "l">` (po normalizacji);
- `ShoppingAmount`: `unit: ShoppingUnit`, `quantity: number`, `grams: number | null`, `reason: GramsFailure | null`;
- `ShoppingGap`: `date`, `name` (posiłek z usuniętym przepisem);
- `ShoppingItemDraft`: `ingredientId: string | null`, `name`, `amounts: ShoppingAmount[]`;
- `ShoppingListDraft`: `dates: string[]`, `items: ShoppingItemDraft[]`, `gaps: ShoppingGap[]`;
- `ShoppingItem = ShoppingItemDraft & { id: string; checked: boolean }`;
- `ShoppingList`: `id`, `dates`, `gaps`, `items: ShoppingItem[]`, `createdAt`;
- `ShoppingItemView`: `name`, `measure: string`, `weight: string | null`, `hasGap: boolean` (gotowe teksty wiersza);
- `ShoppingDayOption`: `date`, `label`, `relative: string | null`, `meals: number`.

#### 2. Czysty moduł listy

**File**: `src/lib/services/shopping-list.ts`

**Intent**: Cała matematyka i prezentacja listy bez IO w jednym miejscu, testowalna bez bazy, wspólna dla stron, wyspy i S-08. To tu jest egzekwowany guardrail PRD „nic nie brakuje, nic nie jest zdublowane”.

**Contract**:

- **Stałe:** `LIST_WINDOW_DAYS = 14`, `MAX_LIST_DAYS = 14`, kolejność jednostek w wierszu `piece, cup, tbsp, tsp, ml, g`.
- **`buildShoppingList(dates, entries: PlanEntry[], catalog): ShoppingListDraft`:**
  - posiłek z `recipe === null` → luka `{ date, name }`, w kolejności wpisów;
  - pozostałe: `factor = entry.servings / recipe.servings`, a każda linia daje ilość `quantity × factor`;
  - normalizacja: `kg` → `g` × 1000, `l` → `ml` × 1000;
  - grupowanie per `ingredientId`, a w nim suma per jednostka (ten sam składnik z kilku linii, posiłków i dni to jedna pozycja);
  - dla każdej grupy jednostki jedno `toGrams` na sumie: sukces → `grams`, porażka → `grams: null` i `reason`;
  - nazwa pozycji z katalogu, a dla składnika spoza katalogu „Nieznany składnik”;
  - pozycje posortowane po nazwie (`localeCompare(…, "pl")`), ilości w pozycji w stałej kolejności jednostek;
  - `dates` posortowane rosnąco.
- **`formatQuantity(n): string`**: zaokrąglenie do 2 miejsc, przecinek dziesiętny, bez zbędnych zer i bez grupowania („1,25”, „1,5”, „2”, „1300”); wartość dodatnia, która po zaokrągleniu daje 0, → „< 0,01”.
- **`unitAmountLabel(quantity, unit): string`**: `g`, `ml`, `szt.` bez odmiany; `tbsp`, `tsp` i `cup` z odmianą: 1 → „łyżka”, 2–4 (poza 12–14) → „łyżki”, pozostałe całkowite → „łyżek”, ułamki → „łyżki” (analogicznie „łyżeczka” i „szklanka”).
- **`formatShoppingItem(item: ShoppingItemDraft): ShoppingItemView`:**
  - `measure`: ilości połączone „ + ” („2 szt. + 50 g”);
  - `weight`: `null`, gdy wszystkie ilości są w `g` (miara jest już wagą) albo gdy żadna nie ma gramów; w przeciwnym razie „ok. N g” z sumy przeliczonych gramów (`Math.round`), a gdy część ilości nie ma gramów, z dopiskiem „ + 1 szt. bez przelicznika” dla każdej z nich;
  - `hasGap`: czy którakolwiek ilość nie ma gramów.
- **`shoppingInputSchema`** (zod, polskie komunikaty): `dates` jako tablica stringów (z formularza `getAll("dates")`), każdy przez `isPlanDate` z S-03 („Nieprawidłowa data.”), po usunięciu duplikatów 1–14 dat („Zaznacz co najmniej jeden dzień.”, „Można zaznaczyć najwyżej 14 dni.”); wynik posortowany rosnąco.
- **`storedAmountsSchema`** i **`storedGapsSchema`** (zod): walidacja `jsonb` odczytanego z bazy.
- **`dayOptions(today, counts: Map<string, number>): ShoppingDayOption[]`**: 14 dni od `today` przez `shiftDate`, etykieta z `formatShortDate`, `relativeDayLabel` z S-03, liczba posiłków (brak w mapie → 0).
- **`formatShortDate(date)`**: „pon. 16.11” (`Intl.DateTimeFormat("pl-PL", …, timeZone: "UTC")` dla dnia tygodnia, data jako `DD.MM`).
- **`mealsCountLabel(n)`**: „brak posiłków”, „1 posiłek”, „2 posiłki”, „5 posiłków”, „22 posiłki”.
- **`checkedProgress(items)`**: `{ checked, total }`.
- **`gapReasonLabel(reason)`**: `missing_conversion` → „bez przelicznika”, `unknown_ingredient` → „nieznany składnik”, `invalid_quantity` → „nieprawidłowa ilość”.
- **`shoppingErrorMessage(key)`**: polski tekst dla znanych kluczy `invalid`, `no_days`, `too_many_days`, `no_meals`, `save_failed`; `null` dla nieznanego.

#### 3. Repository listy

**File**: `src/lib/services/shopping-list-repository.ts`

**Intent**: Całe IO listy w jednym miejscu, według wzorca `daily-targets-repository.ts`: klient Supabase jako pierwszy argument, błędy Supabase jako `Error` z kontekstem, prezentacja błędu należy do wywołującego.

**Contract**:

- `countPlanMealsByDate(supabase, from, to): Promise<Map<string, number>>`: `plan_date` z `meal_plan_entries` w zakresie `[from, to]`, zliczone w TS.
- `createShoppingList(supabase, dates: string[]): Promise<{ id: string; draft: ShoppingListDraft }>`:
  - `loadPlanEntries(supabase, dates)` z S-03; brak wpisów → typowany `NoPlannedMealsError`;
  - `loadIngredientCatalog` dla składników wszystkich linii, `buildShoppingList`, `rpc("replace_shopping_list", …)`;
  - zwraca też szkic, żeby S-08 mógł streścić wynik bez ponownego odczytu;
  - wejście dla akcji czatu S-08; `dates` muszą być wcześniej zwalidowane `shoppingInputSchema`.
- `getCurrentShoppingList(supabase): Promise<ShoppingList | null>`: jedno zapytanie z osadzeniem `shopping_list_items(…)` posortowanych po `position`; `jsonb` przez `storedAmountsSchema` i `storedGapsSchema` (niepoprawne dane → `Error`); `null`, gdy listy nie ma.
- `setShoppingItemChecked(supabase, id, checked): Promise<boolean>`: `update({ checked }).eq("id", id).select("id")`; `true`, gdy zmieniono wiersz.

#### 4. Testy

**File**: `src/lib/services/shopping-list.test.ts`

**Intent**: Pokryć czysty moduł przypadkami, które decydują o poprawności listy: sumowanie, skalowanie porcji, jednostki, braki i formatowanie.

**Contract**: Vitest w stylu `nutrition.test.ts` i `daily-targets.test.ts`, z typowanymi fixture'ami katalogu (wartości jak w `supabase/seed.sql`). Przypadki są wyliczone w sekcji Testing Strategy.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 3: Tworzenie i widok listy

### Overview

Formularz wyboru dni, API tworzenia listy, strona listy z banerem braków (na razie bez odhaczania), wejście z dashboardu, ochrona trasy, bramka tokenów, smoke i stany w kitchen-sink.

### Changes Required:

#### 1. API tworzenia listy

**File**: `src/pages/api/shopping-list/index.ts`

**Intent**: Utworzyć listę z formularza bez JS przez wspólny serwis `createShoppingList` i wrócić na listę albo na formularz z komunikatem.

**Contract**:

- `export const prerender = false`; `POST`; pole formularza `dates` (wiele wartości).
- `401 { error: "unauthorized" }` i `503 { error: "not_configured" }` jak w `preferences.ts`.
- Walidacja `shoppingInputSchema`: brak dni → `/shopping/new?error=no_days`, więcej niż 14 → `?error=too_many_days`, inny błąd → `?error=invalid`.
- `NoPlannedMealsError` → `/shopping/new?error=no_meals`; inny wyjątek → `console.error` i `?error=save_failed`.
- Sukces → `/shopping?created=1`. Przekierowania kodem 303 na stałe adresy (bez danych z formularza w `Location`).

#### 2. Strony listy

**File**: `src/pages/shopping/index.astro`, `src/pages/shopping/new.astro`

**Intent**: Stały adres bieżącej listy, który członek otwiera w sklepie, i osobny formularz tworzenia.

**Contract**:

- `index.astro`:
  - `getCurrentShoppingList` w `try/catch`; przy błędzie stan błędu (`console.error` z komentarzem eslint-disable, jak `dashboard.astro`);
  - komunikat „Utworzono listę zakupów” dla `?created=1`;
  - renderuje `ShoppingListView`.
- `new.astro`:
  - `today = todayInAppTimeZone()`; równolegle `countPlanMealsByDate(today, shiftDate(today, 13))` i `getCurrentShoppingList` w `try/catch`;
  - komunikat z `shoppingErrorMessage(?error)`;
  - renderuje `NewShoppingListView`.

#### 3. Komponenty widoku listy

**File**: `src/components/shopping/ShoppingListView.astro`, `src/components/shopping/NewShoppingListView.astro`, `src/components/shopping/ShoppingGapsBanner.astro`, `src/components/shopping/ShoppingItemRow.tsx`

**Intent**: Prezentacyjne komponenty bez dostępu do danych, sterowane propsami, żeby strony i kitchen-sink renderowały ten sam markup (wzorzec `DashboardView`).

**Contract**:

- `ShoppingListView` — props: `state: { kind: "loaded"; list: ShoppingList } | { kind: "empty" } | { kind: "error" }`, `notice: string | null`.
  - `loaded`: nagłówek „Lista zakupów”, dni listy (`formatShortDate`, połączone przecinkami), licznik „Kupione X / Y” (`checkedProgress`), `ShoppingGapsBanner`, pozycje (`ShoppingItemRow` renderowany jako statyczny HTML, z wyłączonym checkboxem do fazy 4), przycisk „Nowa lista” (→ `/shopping/new`), link do dashboardu;
  - lista bez pozycji (same luki): baner i „Brak składników do kupienia”;
  - `empty`: „Nie masz jeszcze listy zakupów” i przycisk „Utwórz listę”;
  - `error`: komunikat i „Spróbuj ponownie” (link do `/shopping`).
- `ShoppingGapsBanner` — props: `gaps`, `missingCount` (pozycje z `hasGap`); nic nie renderuje, gdy oba są puste. W przeciwnym razie `Badge` „Lista niepełna”, wiersz na lukę „<nazwa> (<formatShortDate>) — przepis usunięty, składniki nieznane” i „<N> pozycji bez przelicznika — uzupełnij przeliczniki składnika”.
- `ShoppingItemRow` (React, prezentacyjny) — props: `item: ShoppingItemView`, `checked`, `status: "idle" | "saving" | "error"`, `disabled`, `onToggle?`.
  - `<label>` na całą szerokość (min. `h-11`) z natywnym checkboxem, nazwą, `measure`, `weight` i `Badge` „brak przelicznika” przy `hasGap`;
  - odhaczony wiersz: `text-muted-foreground` i `line-through`;
  - `status: "error"`: komunikat „Nie udało się zapisać — spróbuj ponownie” w wierszu (`text-destructive`).
- `NewShoppingListView` — props: `state: { kind: "loaded"; days: ShoppingDayOption[]; current: { dates: string[]; checked: number; total: number } | null } | { kind: "error" }`, `error: string | null`.
  - formularz `POST /api/shopping-list` z `fieldset` i legendą „Wybierz dni”;
  - wiersz dnia jako `<label>` (min. `h-11`) z checkboxem `name="dates" value="<data>"`, „<label> · <relative>” i `mealsCountLabel` (zero posiłków w `text-muted-foreground`, nadal do zaznaczenia);
  - przy `current` informacja „Masz już listę na: … (kupione X / Y). Utworzenie nowej listy ją zastąpi.” tuż nad przyciskiem;
  - przycisk „Utwórz listę” (`h-11`), link „← Wróć do listy”;
  - `error` (ładowania): komunikat i „Spróbuj ponownie”.
- Tylko tokeny ról, cel dotyku `h-11`.

#### 4. Wejście, ochrona i bramki

**File**: `src/middleware.ts`, `src/components/dashboard/DashboardView.astro`, `scripts/check-ui-literals.mjs`, `scripts/smoke.mjs`, `CLAUDE.md`

**Intent**: Lista dostępna tylko po zalogowaniu, osiągalna z dashboardu i chroniona tą samą bramką tokenów co pozostałe widoki.

**Contract**:

- `"/shopping"` w `PROTECTED_ROUTES`.
- Przycisk „Lista zakupów” (`buttonVariants`, `h-11 w-full`, → `/shopping`) w akcjach dashboardu obok „Asystent”.
- `src/components/shopping/` i `src/pages/shopping/` w `GUARDED_DIRS`.
- Nowe kontrole smoke: `/shopping` i `/shopping/new` przekierowują anonimowego użytkownika do `/auth/signin`.
- Zdanie o `lint:ui` w CLAUDE.md wymienia nowe ścieżki.

#### 5. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd każdego stanu widoków listy bez przygotowywania danych (zasada z CLAUDE.md).

**Contract**: Sekcja „Lista zakupów” z danymi fikcyjnymi:

- `ShoppingListView`: lista pełna (wiersz z mieszanymi jednostkami, wiersz tylko w gramach, wiersz w `ml`, ułamek sztuk, odmiana łyżek, część pozycji odhaczona), lista niepełna (pozycja bez przelicznika i luka po usuniętym przepisie), lista z samymi lukami, brak listy, błąd ładowania, komunikat „Utworzono listę zakupów”;
- `NewShoppingListView`: dni z liczbą posiłków (w tym „Dziś”, „Jutro” i dni bez posiłków), z informacją o zastąpieniu bieżącej listy, z błędem `no_days` i `no_meals`, błąd ładowania.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Kontrola tokenów obejmuje widoki listy i przechodzi: `npm run lint:ui`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test (w tym przekierowania z `/shopping`) przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- W widoku mobilnym dashboard ma przycisk „Lista zakupów”; `/shopping` bez logowania przekierowuje do logowania; bez listy widać „Nie masz jeszcze listy zakupów” i „Utwórz listę”
- `/shopping/new` pokazuje 14 dni od dziś z etykietami „Dziś” i „Jutro” oraz liczbą posiłków zgodną z planem
- Plan (dane z seeda; przepis A: 2 szt. jajko + 100 g mąka pszenna, 2 porcje; przepis B: 1 szt. awokado + 200 ml mleko 2%, 1 porcja): poniedziałek A × 1 porcja, wtorek A × 1,5 porcji i B × 1 porcja, środa posiłek z przepisu usuniętego po dodaniu. Lista na pon.–śr. pokazuje kolejno: „awokado — 1 szt.” z oznaczeniem „brak przelicznika”, „jajko — 2,5 szt. · ok. 150 g”, „mąka pszenna — 125 g”, „mleko 2% — 200 ml · ok. 200 g” oraz baner „Lista niepełna” z usuniętym posiłkiem ze środy
- Zaznaczenie samych dni bez posiłków daje „W zaznaczonych dniach nie ma posiłków.” i lista nie powstaje; wysłanie formularza bez zaznaczenia daje „Zaznacz co najmniej jeden dzień.”
- Przy istniejącej liście formularz pokazuje informację o zastąpieniu; utworzenie nowej listy z innymi dniami zastępuje poprzednią
- Drugi członek nie widzi listy pierwszego
- `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Lista zakupów” czytelnie w ciemnym motywie

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 4: Odhaczanie i wdrożenie

### Overview

API odhaczania pozycji, wyspa React z hookiem, która odhacza optymistycznie i liczy kupione pozycje, stany wiersza w kitchen-sink oraz wdrożenie całego slice'a na produkcję.

### Changes Required:

#### 1. API odhaczania

**File**: `src/pages/api/shopping-list/items/[id].ts`

**Intent**: Zapisać stan odhaczenia jednej pozycji z wyspy, według wzorca `approve.ts`.

**Contract**:

- `export const prerender = false`; `PATCH`; ciało JSON `{ checked: boolean }` walidowane zod.
- `401 { error: "unauthorized" }`; `id` niebędące uuid albo `setShoppingItemChecked` = `false` → `404 { error: "not_found" }`; niepoprawne ciało → `400 { error: "invalid" }`; `503 { error: "not_configured" }`; wyjątek → `console.error` i `500 { error: "save_failed" }`.
- Sukces → `200 { id, checked }`.

#### 2. Hook odhaczania

**File**: `src/components/hooks/useShoppingChecklist.ts`

**Intent**: Logika odhaczania poza komponentem (konwencja repo): stan pozycji, optymistyczna zmiana, wycofanie przy błędzie, licznik.

**Contract**:

- Wejście: `items: { id: string; checked: boolean }[]`.
- Stan: `checked` i `status` (`"idle" | "saving" | "error"`) per pozycja.
- `toggle(id)`: ignorowane przy `status: "saving"`; w przeciwnym razie natychmiastowa zmiana `checked`, `status: "saving"`, `fetch PATCH /api/shopping-list/items/<id>`; sukces → `"idle"`; błąd sieci albo odpowiedź inna niż 200 → wycofanie `checked` i `"error"`.
- `progress`: `{ checked, total }` z bieżącego stanu.

#### 3. Wyspa listy

**File**: `src/components/shopping/ShoppingChecklist.tsx`, `src/components/shopping/ShoppingListView.astro`

**Intent**: Odhaczanie jednym dotknięciem w sklepie, z licznikiem, który od razu reaguje.

**Contract**:

- Props: `items: (ShoppingItemView & { id: string; checked: boolean })[]`.
- Renderuje licznik „Kupione X / Y” (`aria-live="polite"`) i `ShoppingItemRow` per pozycja z `status`, `disabled` przy zapisie i `onToggle`.
- `ShoppingListView` zamiast statycznych wierszy i licznika montuje `ShoppingChecklist` (`client:load`) z pozycjami sformatowanymi po stronie serwera przez `formatShoppingItem`.

#### 4. Stany wiersza w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd stanów odhaczania.

**Contract**: `ShoppingItemRow` w stanach: nieodhaczony, odhaczony, zapis w toku, błąd zapisu, z oznaczeniem „brak przelicznika”.

#### 5. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić schemat listy w hostowanej bazie przed wdrożeniem aplikacji, która z niego korzysta. Wymaga, by migracje S-02 i S-03 były już na produkcji.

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

- W widoku mobilnym dotknięcie wiersza odhacza pozycję od razu (szarzeje, przekreślenie, licznik rośnie), a wiersz nie zmienia miejsca; ponowne dotknięcie cofa odhaczenie
- Po przeładowaniu strony i na drugim urządzeniu tego samego członka odhaczenia są zachowane
- Przy wyłączonej sieci (devtools offline) odhaczenie wraca do poprzedniego stanu z komunikatem w wierszu, a po włączeniu sieci kolejne dotknięcie zapisuje się poprawnie
- `PATCH` dla pozycji listy drugiego członka zwraca 404, a jej stan się nie zmienia
- Utworzenie nowej listy usuwa odhaczenia poprzedniej
- `/dev/kitchen-sink` pokazuje wszystkie stany wiersza czytelnie w ciemnym motywie
- Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona; utworzenie listy na 3 dni i odhaczanie pozycji działa na wdrożonym adresie z telefonu, jedną ręką

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`src/lib/services/shopping-list.test.ts` (katalog: jajko 60 g/szt., mąka pszenna, mleko 2% z ogólnym `ml` = 1 g, oliwa 14 g/łyżkę, awokado bez przelicznika na sztuki):

- **`buildShoppingList`:**
  - ten sam składnik z dwóch posiłków w dwóch dniach → jedna pozycja z sumą;
  - ten sam składnik dwa razy w jednym przepisie → jedna pozycja z sumą;
  - skalowanie porcji: przepis 2 szt. jajko na 4 porcje, posiłki 1 i 1,5 porcji → 1,25 szt., 75 g;
  - mieszane jednostki: 2 szt. + 50 g jajko → ilości `piece` 2 i `g` 50, gramy 120 i 50;
  - normalizacja: 1 kg + 300 g mąki → jedna ilość `g` 1300; 1 l + 200 ml mleka → `ml` 1200;
  - brak przelicznika: 1 szt. awokado + 100 g awokado → `piece` z `grams: null` i `reason: "missing_conversion"`, `g` z gramami 100;
  - składnik spoza katalogu → nazwa „Nieznany składnik” i `reason: "unknown_ingredient"`;
  - posiłek z usuniętym przepisem → luka z datą i nazwą, bez pozycji;
  - sortowanie po polsku („awokado”, „jajko”, „mąka pszenna”, „mleko 2%”, „ziemniaki”) i stała kolejność jednostek w pozycji;
  - brak wpisów → brak pozycji i luk.
- **`formatQuantity`**: 1,25; 1,5; 2; 1300 (bez spacji); 0,333… → „0,33”; 0,004 → „< 0,01”.
- **`unitAmountLabel`**: łyżka dla 1, 2, 5, 12, 22, 1,5; łyżeczka i szklanka dla 1, 3, 5, 0,5; `g`, `ml`, `szt.` bez odmiany.
- **`formatShoppingItem`**:
  - „2 szt. + 50 g” i „ok. 170 g”;
  - same gramy „300 g” bez wagi;
  - „500 ml” i „ok. 500 g”;
  - „1,5 łyżki” i „ok. 21 g”;
  - „1 szt. + 100 g”, „ok. 100 g + 1 szt. bez przelicznika” i `hasGap: true`;
  - sama ilość bez przelicznika → `weight: null` i `hasGap: true`.
- **`shoppingInputSchema`**: jedna data; duplikaty usunięte i daty posortowane; brak dat, 15 dat i niepoprawna data odrzucone z polskim komunikatem.
- **`dayOptions`**: 14 dni od dziś przez granicę miesiąca i roku, „Dziś” i „Jutro”, liczba posiłków z mapy i 0 dla brakujących dni.
- **`formatShortDate`**, **`mealsCountLabel`** (0, 1, 2, 5, 22), **`checkedProgress`**, **`gapReasonLabel`** (każdy powód), **`shoppingErrorMessage`** (każdy znany klucz, nieznany → `null`), **`storedAmountsSchema`** (poprawne dane i odrzucenie nieznanej jednostki).

### Integration Tests:

- Brak automatycznych testów z bazą (konwencja repo). RLS, grant kolumnowy i funkcję `replace_shopping_list` weryfikujemy ręcznie w fazie 1.
- Przekierowania z `/shopping` obejmuje `npm run smoke`.

### Manual Testing Steps:

1. Zresetuj lokalną bazę, zaplanuj posiłki na trzy dni według scenariusza z fazy 3 i porównaj listę z ręcznym wyliczeniem z `supabase/seed.sql`.
2. Usuń przepis zaplanowany w jednym z dni, utwórz listę ponownie i sprawdź baner „Lista niepełna”.
3. Odhacz kilka pozycji na telefonie, przeładuj stronę, otwórz listę na drugim urządzeniu i sprawdź licznik.
4. Zaloguj się drugim kontem i sprawdź izolację listy (strona, `PATCH` z cudzym `id`).

## Performance Considerations

- Tworzenie listy wykonuje stałą liczbę zapytań: wpisy planu z osadzonymi przepisami i liniami (jedno zapytanie z S-03), katalog składników (`loadIngredientCatalog`) i jedno `rpc`. Przy skali rodzinnej (kilkanaście posiłków na kilka dni) nie potrzebuje cache.
- Strona listy to jedno zapytanie z osadzonymi pozycjami. Formularz to dwa równoległe zapytania (liczby posiłków i bieżąca lista).
- Odhaczenie to jeden mały `PATCH` bez przeładowania strony, co ma znaczenie przy słabym zasięgu w sklepie.

## Migration Notes

- Migracja jest addytywna: dwie nowe tabele i funkcja. Ma klucz obcy tylko do `public.ingredients` (F-01), ale aplikacja czyta `meal_plan_entries`, więc na produkcji migracje S-02 i S-03 muszą być wdrożone wcześniej.
- Produkcja: `npx supabase db push --linked` przed `npm run deploy` (faza 4).
- Wycofanie: usunięcie funkcji `replace_shopping_list` i tabel `shopping_list_items` oraz `shopping_lists`. Listy są migawkami, więc nic poza nimi nie traci danych.
- Kontrakt dla S-08: akcja czatu waliduje dni `shoppingInputSchema` i wywołuje `createShoppingList(supabase, dates)`. Wynik (`draft`) wystarcza do streszczenia, a `NoPlannedMealsError` oznacza „brak posiłków w tych dniach”.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-04, PRD refs FR-015, FR-024, US-01)
- PRD: `context/foundation/prd.md` (FR-015, FR-024, US-01, Guardrails, Business Logic)
- Kontrakt S-03: `context/changes/day-meal-plan-with-targets/plan.md` (`loadPlanEntries`, `PlanEntry`, `isPlanDate`, `shiftDate`, `relativeDayLabel`, Migration Notes „Kontrakt dla S-04”)
- Kontrakt S-02: `context/changes/recipe-library-with-macros/plan.md` (atomowy zapis przez `rpc`, `badge`)
- Silnik F-01: `src/lib/services/unit-conversion.ts:18`, `src/lib/services/ingredient-catalog.ts:57`, `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan.md:34-35`
- Wzorzec API JSON: `src/pages/api/assistant/drafts/[id]/approve.ts`
- Wzorzec API z formularzem: `src/pages/api/preferences.ts`
- Wzorzec widoku prezentacyjnego: `src/components/dashboard/DashboardView.astro`, `src/pages/dashboard.astro`
- Bramki: `src/middleware.ts:4`, `scripts/check-ui-literals.mjs:10`, `scripts/smoke.mjs:41`
- Interfejs akcji czatu (przyszły konsument S-08): `src/lib/assistant/actions.ts:6-9`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Model danych listy

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset` — 90760d1
- [x] 1.2 Typy bazy zawierają `shopping_lists`, `shopping_list_items` i `replace_shopping_list`: `npm run db:types` — 90760d1
- [x] 1.3 Lint przechodzi: `npm run lint` — 90760d1
- [x] 1.4 Sprawdzenie typów przechodzi: `npx astro check` — 90760d1
- [x] 1.5 Build przechodzi: `npm run build` — 90760d1

#### Manual

- [x] 1.6 RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi tylko swoją listę i jej pozycje, nie może wstawić pozycji do listy członka B ani jej odhaczyć; rola `anon` nie widzi nic — 90760d1
- [x] 1.7 Jako członek A `update shopping_list_items set checked = true` zmienia wiersz, a `update … set ingredient_name = 'x'` albo `set amounts = '[]'` kończy się błędem uprawnień — 90760d1
- [x] 1.8 `replace_shopping_list` wywołane dwa razy przez członka A zostawia dokładnie jedną listę z pozycjami z drugiego wywołania i pozycjami w kolejności z `p_items`; lista członka B jest nietknięta — 90760d1
- [x] 1.9 `replace_shopping_list` z pozycją o pustym `amounts` albo z 15 datami kończy się błędem i zostawia poprzednią listę bez zmian — 90760d1

### Phase 2: Domena i serwisy

#### Automated

- [x] 2.1 Testy przechodzą: `npm test` — 0aa13d9
- [x] 2.2 Lint przechodzi: `npm run lint` — 0aa13d9
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — 0aa13d9

### Phase 3: Tworzenie i widok listy

#### Automated

- [x] 3.1 Testy przechodzą: `npm test` — f9a9a8d
- [x] 3.2 Lint przechodzi: `npm run lint` — f9a9a8d
- [x] 3.3 Kontrola tokenów obejmuje widoki listy i przechodzi: `npm run lint:ui` — f9a9a8d
- [x] 3.4 Sprawdzenie typów przechodzi: `npx astro check` — f9a9a8d
- [x] 3.5 Build przechodzi: `npm run build` — f9a9a8d
- [x] 3.6 Smoke test (w tym przekierowania z `/shopping`) przechodzi na lokalnym preview: `npm run smoke` — f9a9a8d

#### Manual

- [x] 3.7 W widoku mobilnym dashboard ma przycisk „Lista zakupów”; `/shopping` bez logowania przekierowuje do logowania; bez listy widać „Nie masz jeszcze listy zakupów” i „Utwórz listę” — f9a9a8d
- [x] 3.8 `/shopping/new` pokazuje 14 dni od dziś z etykietami „Dziś” i „Jutro” oraz liczbą posiłków zgodną z planem — f9a9a8d
- [x] 3.9 Plan (dane z seeda; przepis A: 2 szt. jajko + 100 g mąka pszenna, 2 porcje; przepis B: 1 szt. awokado + 200 ml mleko 2%, 1 porcja): poniedziałek A × 1 porcja, wtorek A × 1,5 porcji i B × 1 porcja, środa posiłek z przepisu usuniętego po dodaniu. Lista na pon.–śr. pokazuje kolejno: „awokado — 1 szt.” z oznaczeniem „brak przelicznika”, „jajko — 2,5 szt. · ok. 150 g”, „mąka pszenna — 125 g”, „mleko 2% — 200 ml · ok. 200 g” oraz baner „Lista niepełna” z usuniętym posiłkiem ze środy — f9a9a8d
- [x] 3.10 Zaznaczenie samych dni bez posiłków daje „W zaznaczonych dniach nie ma posiłków.” i lista nie powstaje; wysłanie formularza bez zaznaczenia daje „Zaznacz co najmniej jeden dzień.” — f9a9a8d
- [x] 3.11 Przy istniejącej liście formularz pokazuje informację o zastąpieniu; utworzenie nowej listy z innymi dniami zastępuje poprzednią — f9a9a8d
- [x] 3.12 Drugi członek nie widzi listy pierwszego — f9a9a8d
- [x] 3.13 `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Lista zakupów” czytelnie w ciemnym motywie — f9a9a8d

### Phase 4: Odhaczanie i wdrożenie

#### Automated

- [x] 4.1 Testy przechodzą: `npm test` — 705a771
- [x] 4.2 Lint przechodzi: `npm run lint` — 705a771
- [x] 4.3 Kontrola tokenów przechodzi: `npm run lint:ui` — 705a771
- [x] 4.4 Sprawdzenie typów przechodzi: `npx astro check` — 705a771
- [x] 4.5 Build przechodzi: `npm run build` — 705a771
- [x] 4.6 Smoke test przechodzi na lokalnym preview: `npm run smoke` — 705a771

#### Manual

- [x] 4.7 W widoku mobilnym dotknięcie wiersza odhacza pozycję od razu (szarzeje, przekreślenie, licznik rośnie), a wiersz nie zmienia miejsca; ponowne dotknięcie cofa odhaczenie — 705a771
- [x] 4.8 Po przeładowaniu strony i na drugim urządzeniu tego samego członka odhaczenia są zachowane — 705a771
- [x] 4.9 Przy wyłączonej sieci (devtools offline) odhaczenie wraca do poprzedniego stanu z komunikatem w wierszu, a po włączeniu sieci kolejne dotknięcie zapisuje się poprawnie — 705a771
- [x] 4.10 `PATCH` dla pozycji listy drugiego członka zwraca 404, a jej stan się nie zmienia — 705a771
- [x] 4.11 Utworzenie nowej listy usuwa odhaczenia poprzedniej — 705a771
- [x] 4.12 `/dev/kitchen-sink` pokazuje wszystkie stany wiersza czytelnie w ciemnym motywie — 705a771
- [x] 4.13 Na produkcji: migracja wdrożona (`supabase db push --linked`), aplikacja wdrożona; utworzenie listy na 3 dni i odhaczanie pozycji działa na wdrożonym adresie z telefonu, jedną ręką — 705a771
