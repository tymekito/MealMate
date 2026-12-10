# Uzupełnianie i edycja wartości odżywczych składnika (B1) — Implementation Plan

## Overview

Dowolny zalogowany członek może uzupełnić i poprawić wartości odżywcze (kcal, B, T, W na 100 g) składnika we wspólnym katalogu: w formularzu przepisu (nowy składnik albo składnik z katalogu bez wartości; zapis atomowy razem z przepisem) oraz na stronie przepisu (przy każdym składniku: „Uzupełnij” lub „Edytuj”). Pola są w dwóch sprzężonych kolumnach, „na 100 g” i „na 1 kg”; kalorie to zawsze liczba całkowita. Katalog na produkcji ma już 67 składników z wartościami (migracja `20261210170000`); ta zmiana daje sposób na uzupełnianie nowych i poprawianie istniejących, bez Supabase Studio.

## Current State Analysis

- **Brak ścieżki zapisu.** Polityka insert na `ingredients` przepuszcza tylko wiersz z czterema pustymi wartościami i `created_by = auth.uid()` (`supabase/migrations/20261115120000_recipe_library.sql:134-144`); polityk `update` i `delete` nie ma. Żadna migracja nie robi `grant`/`revoke` na `ingredients`.
- **`save_recipe`** jest `security invoker` (`recipe_library.sql:206-296`), więc podlega RLS wywołującego. Przyjmuje linie `{ingredient_id | new_name, quantity, unit}`; nowy składnik wstawia samą nazwą (`on conflict ((lower(name))) do nothing`, `:269-278`). Nie ma w nim żadnych wartości odżywczych.
- **Ścieżka formularza nie niesie wartości.** `RecipePayload` (`src/lib/services/recipe-form.ts:45-50`), `recipeLineSchema` (`src/lib/services/recipes.ts:56-107`), `toRpcLines` (`:212-228`) i `p_lines` nie mają pola wartości. `IngredientOption` to `{id, name}` (`recipe-form.ts:11-14`), więc formularz nie wie, który składnik z katalogu jest pusty.
- **Wartości są liczone przy odczycie** z katalogu (`loadIngredientCatalog`, `src/lib/services/ingredient-catalog.ts:58-91`) w przepisie, liście przepisów, planie dnia i dashboardzie; żadna tabela nie przechowuje kcal ani makro. Edycja składnika poprawia więc wszystkie przepisy od razu. Wyjątek: teksty podsumowań w już utworzonych szkicach asystenta (`assistant_drafts.summary`).
- **Wzorzec ograniczenia kolumn** istnieje: `revoke update` + `grant update (kolumny)` w `20261115140000_shopping_list.sql:100-105`. RLS nie ogranicza kolumn, a Supabase nadaje `authenticated` pełne uprawnienia do nowych tabel.
- **UI.** `RecipeForm.tsx:135,159-163` wykrywa nowy składnik (`isNew`) i pokazuje szary napis „uzupełnisz później”. Strona `src/pages/recipes/[id].astro` jest statyczna poza `DeleteRecipeButton` (`:108`); `RecipeMacros.astro:61-75` wylicza niepoliczone linie z `ingredientId`. W `src/styles/global.css` nie ma tokenu ostrzeżenia, a `lint:ui` blokuje klasy palety w `src/components/recipes/`. Brak `Collapsible`/`Dialog` w `src/components/ui/`.
- **Testy zakładają zakaz zmiany katalogu:** `src/test/isolation/rest-isolation.integration.test.ts:647-671`, `src/lib/services/recipes.integration.test.ts:160-175`, `context/foundation/test-plan.md:170`.

## Desired End State

Członek wpisuje w formularzu nowy składnik (np. „groszek”), widzi go zaznaczonego na żółto, klika „Uzupełnij wartości”, wpisuje kcal/B/T/W na 100 g (albo na 1 kg: drugie pole liczy się samo), zapisuje przepis i od razu widzi kompletne makro. Na stronie przepisu przy każdym składniku jest przycisk „Uzupełnij” (brak wartości) lub „Edytuj”, a zapis przelicza makro w całej aplikacji. Weryfikacja: testy z Progress, ręczne przejście obu ścieżek lokalnie i na produkcji.

### Key Discoveries:

- Wartości odżywcze nie są nigdzie zapisane na stałe w przepisach (`ingredient-catalog.ts:58-91`), więc przeliczanie po edycji nie wymaga migracji danych.
- `create or replace function` zachowuje uprawnienia i sygnaturę `save_recipe`; stary kod działa z nową migracją, a nowy kod wymaga nowej migracji (stąd kolejność wdrożenia).
- Test, który odrzuca insert z wartościami (`recipes.integration.test.ts:160-175`), pozostaje poprawny, bo polityka insert się nie zmienia.
- Wzorzec trasy JSON `PATCH` z kodami 401/404/400/500: `src/pages/api/shopping-list/items/[id].ts`.
- Wzorzec pola całkowitego: `integerField` w `src/lib/services/daily-targets.ts:35-53`; serwerowy `numberField` w `recipes.ts:38-46` nie akceptuje przecinka, więc przecinek zamienia klient (`normalizeQuantity`, `recipe-form.ts:75-78`).

## What We're NOT Doing

- Wartości proponowanych przez asystenta AI ani ich pobierania z internetu (osobna decyzja o zaufaniu do danych, odłożona w `agent-unknown-ingredients`).
- Jednostek przypisanych do składnika, stałych wag ml/łyżka/łyżeczka/szklanka i usuwania przeliczników objętości (to B2).
- Scalania duplikatów typu `Jajko`/`Jajka` (to B3).
- Zmiany nazwy i usuwania składników w aplikacji (uprawnienie kolumn obejmuje tylko cztery wartości).
- Śladu audytowego (`updated_by`, `updated_at`) i informacji „ostatnio zmienione przez…”: decyzja użytkownika z planowania. Konsekwencja: po pomyłce nie da się ustalić, kto zmienił wartość.
- Ochrony przed nadpisaniem wartości wpisanych chwilę wcześniej przez innego członka: ostatni zapis wygrywa.
- Edycji wypełnionych wartości z formularza przepisu; wypełnione zmienia się ze strony przepisu.
- Zmiany polityki insert i jej testu (nowy składnik nadal powstaje z samą nazwą).
- Nowej zależności do rozwijania pól; używamy przycisku z `aria-expanded`.

## Implementation Approach

Zapis wartości idzie jedną ścieżką: UPDATE kolumn wartości pod RLS wywołującego. Formularz wysyła wartości w linii przepisu, a `save_recipe` (nadal `security invoker`) po wstawieniu lub odnalezieniu składnika robi UPDATE w tej samej transakcji, więc błąd ograniczenia cofa cały zapis. Strona przepisu używa tego samego UPDATE przez trasę `PATCH /api/ingredients/[id]/nutrition`. Reguły wartości (zakresy, suma, kcal całkowite) obowiązują w formularzu (zod), na serwerze (ten sam zod) i w bazie (ograniczenie), więc pomyłka nie wejdzie żadną drogą. Pola „na 100 g” i „na 1 kg” to wyłącznie warstwa wprowadzania w jednym wspólnym komponencie React; w bazie jest tylko wartość na 100 g. Fazy: baza → logika i API → komponent z formularzem → strona przepisu → E2E, dokumenty, wdrożenie.

## Critical Implementation Details

- **Timing & lifecycle:** migracja musi pójść na produkcję przed wdrożeniem kodu. Stary kod z nową migracją działa (polityka insert i sygnatura `save_recipe` bez zmian), a nowy kod bez migracji wysłałby pole `nutrition` do funkcji, która je ignoruje, i nie zapisałby wartości. Przed `db push` sprawdź zapytaniem na produkcyjnym katalogu, że żaden wiersz nie łamie nowych ograniczeń.
- **State sequencing:** w komponencie pól pole, które użytkownik właśnie edytuje, nie jest przepisywane z drugiej kolumny; drugie jest wyliczane. Wartość na 100 g jest jedynym źródłem prawdy; kolumna „na 1 kg” po zapisie jest wyliczana z niej. Zaokrąglanie dziesiętne ma być zrobione arytmetyką całkowitą (liczba dziesiątych), nie `toFixed` na liczbie zmiennoprzecinkowej.

## Faza 1: Baza danych

### Overview

Migracja daje członkom zapis czterech kolumn wartości (bez możliwości zmiany nazwy), wymusza poprawność wartości w bazie i uczy `save_recipe` zapisywać wartości linii atomowo z przepisem.

### Changes Required:

#### 1. Migracja katalogu składników

**File**: `supabase/migrations/20261210190000_ingredient_nutrition_editing.sql`

**Intent**: Dopuścić UPDATE wartości przez dowolnego zalogowanego członka i zamknąć resztę tabeli; dodać ograniczenia poprawności wartości; rozszerzyć `save_recipe` o opcjonalne wartości per linia. Wszystko w jednej transakcji migracji.

**Contract**:
- Polityka `ingredients_update_authenticated`: `for update to authenticated using (true) with check (true)`. Polityk dla `anon` i `delete` nadal brak.
- Uprawnienia: `revoke update on public.ingredients from authenticated`, potem `grant update (kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g) on public.ingredients to authenticated`. Anon zostaje bez zmian (bez polityki UPDATE daje 0 wierszy). Komentarz w migracji wyjaśnia, że RLS nie ogranicza kolumn (jak w `20261115140000_shopping_list.sql:100-105`).
- Ograniczenie `ingredients_nutrition_ranges`: gdy `kcal_per_100g is not null`: kcal całkowite (`= round(kcal)`), `0 ≤ kcal ≤ 900`, każde z B/T/W w `0..100`, `protein + fat + carbs ≤ 101`. Obok istniejącego `all_or_none`.
- `create or replace function public.save_recipe(...)` o tej samej sygnaturze, nadal `security invoker`, `set search_path = ''`. Linia `p_lines` może mieć opcjonalny obiekt `nutrition: {kcal, protein, fat, carbs}` (liczby, na 100 g). Po ustaleniu `v_ingredient_id` (dla `ingredient_id` i `new_name`) funkcja robi `update public.ingredients set <4 kolumny> where id = v_ingredient_id`. Brak jednej z czterech wartości lub zły typ → `22023` (jak pozostałe błędy kształtu linii). Naruszenie ograniczenia (`23514`) przerywa całą funkcję, więc nie zapisuje się ani przepis, ani nowe składniki. Ponownie nadać `revoke ... from public, anon` i `grant execute ... to authenticated`.
- Kontrakt `p_lines` w komentarzu nad funkcją uzupełnić o `nutrition?`.

#### 2. Testy integracyjne bazy

**File**: `src/test/isolation/rest-isolation.integration.test.ts` (blok „shared ingredient catalog”, `:638-691`) oraz `src/lib/services/recipes.integration.test.ts`

**Intent**: Zamienić test „B nie może zmienić składnika” na nową regułę (członek zmienia wartości, nie zmienia nazwy ani nie usuwa) i przypiąć atomowość i ograniczenia nowej ścieżki zapisu. Test dotyczy wiersza wstawionego przez sam test (unikalna nazwa), jak dziś.

**Contract**: Przypadki: (a) B aktualizuje cztery wartości wiersza A i widzi zmianę przez drugiego członka; (b) B próbuje zmienić `name` → błąd `42501`; (c) B usuwa wiersz → 0 wierszy; (d) `anon` update → 0 wierszy; (e) wartości łamiące ograniczenie (kcal z ułamkiem, kcal 901, B 101, suma 102, tylko część pól) są odrzucone przez bazę; (f) `save_recipe` z `nutrition` dla nowej nazwy zapisuje przepis i wartości; z `nutrition` dla istniejącego `ingredient_id` nadpisuje; ze złą wartością nie zapisuje przepisu ani nowego składnika (sprawdzone odczytem bazy, nie odpowiedzią). Test insertu z wartościami (`recipes.integration.test.ts:160-175`) zostaje bez zmian. Limit rejestracji (30 na 5 min) dotyczy każdego nowego pliku testowego.

### Success Criteria:

#### Automated Verification:

- Migracje i seed stosują się od zera: `npx supabase db reset`
- Testy integracyjne RLS, ograniczeń i atomowości `save_recipe` przechodzą: `npm run test:integration`
- Testy jednostkowe i lint przechodzą: `npm test` oraz `npm run lint`

#### Manual Verification:

- SQL migracji przejrzany przez człowieka (polityka, uprawnienia kolumn, ograniczenia, funkcja)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Faza 2: Logika i API

### Overview

Czysta logika wartości (przeliczanie, walidacja, zaokrąglanie), rozszerzony payload przepisu, funkcja repozytorium i trasa `PATCH` dla strony przepisu oraz flaga „ma wartości” na liście podpowiedzi.

### Changes Required:

#### 1. Moduł wartości odżywczych (czysta logika)

**File**: `src/lib/services/ingredient-nutrition.ts` (nowy) i `src/lib/services/ingredient-nutrition.test.ts`

**Intent**: Jedno miejsce reguł wartości, współdzielone przez formularz, trasę i testy.

**Contract**: Typ wartości na 100 g `{kcal, protein, fat, carbs}`. Funkcje przeliczania `per100gToPerKg` / `perKgToPer100g` (×10 i ÷10; B/T/W do jednego miejsca po przecinku, kcal do całości, zaokrąglenie połówki w górę, arytmetyka całkowita). Parser tekstu z polskim przecinkiem. Schemat zod `ingredientNutritionSchema` (liczby; kcal `.int()` 0..900; B/T/W 0..100; suma B+T+W ≤ 101; komunikaty po polsku w stylu `daily-targets.ts`). Przypadki graniczne w testach: 1,55 → 1,6 i 1,54 → 1,5; kcal 155,5 → 156; 15,5 g/kg → 1,6 g/100 g i z powrotem 16 g/kg; suma 101 przechodzi, 101,1 nie; puste i same spacje; ułamek w kcal odrzucony.

#### 2. Payload przepisu i walidacja linii

**File**: `src/lib/services/recipes.ts`, `src/lib/services/recipe-form.ts`, `src/lib/services/recipe-request.ts`

**Intent**: Linia przepisu może nieść `nutrition`, które trafia do `save_recipe`; błędy wartości wracają jako błędy konkretnej linii.

**Contract**: `recipeLineSchema` dostaje opcjonalne `nutrition` (zod z punktu 1; przecinek normalizuje klient, serwer przyjmuje kropkę). Reguła spójności: gdy kilka linii wskazuje ten sam składnik (to samo `ingredientId` albo ta sama nazwa bez względu na wielkość liter) i więcej niż jedna niesie wartości, muszą być identyczne, inaczej błąd na późniejszej linii (ścieżka `ingredients.<i>.nutrition`). `toRpcLines` przekazuje `nutrition` do `p_lines`. `rowField`/`issuesToFieldErrors` rozpoznają ścieżkę `ingredients.<i>.nutrition[.<pole>]` (dziś wzorzec jednosegmentowy skierowałby ją do błędu ogólnego, `recipe-form.ts:132-148`). Testy jednostkowe schematu, mapowania i `toRpcLines`.

#### 3. Repozytorium i trasa PATCH

**File**: `src/lib/services/recipes-repository.ts` (nowe `updateIngredientNutrition`, `listIngredientOptions`), `src/pages/api/ingredients/[id]/nutrition.ts` (nowy)

**Intent**: Strona przepisu zapisuje wartości jednego składnika; formularz dostaje listę składników z informacją, czy mają wartości.

**Contract**: `updateIngredientNutrition(supabase, id, values): Promise<boolean>`: UPDATE czterech kolumn, `true` gdy zmieniono wiersz, `false` przy 0 wierszy; błędy Supabase owinięte w `dbError`. Trasa `PATCH /api/ingredients/[id]/nutrition` (`prerender = false`, body JSON z czterema liczbami na 100 g, zod): 401 bez sesji, 404 gdy id nie jest uuid albo nie istnieje, 400 `{error:"invalid", issues}` dla złych danych, 503 bez konfiguracji, 500 `{error:"save_failed"}` z `log.error` (tylko id składnika, bez wartości). `listIngredientOptions(supabase)` zwraca `{id, name, hasNutrition}` (stronicowane `fetchAllPages` jak `listIngredientNames`); `IngredientOption` dostaje `hasNutrition`. `listIngredientNames` zostaje bez zmian (używają go `find_ingredients` i asystent).

#### 4. Testy API

**File**: `src/test/api/ingredient-nutrition.integration.test.ts` (nowy)

**Intent**: Dwóch użytkowników na lokalnym Supabase potwierdza zachowanie trasy po stronie zapisu (wzór: `src/test/api/isolation.integration.test.ts`, `routeContext`).

**Contract**: Członek B zmienia wartości składnika dodanego przez A (dozwolone), nie zmieni nazwy (trasa przyjmuje tylko cztery pola); złe dane → 400 bez zmiany w bazie (stan sprawdzony odczytem); nieistniejący id → 404; brak sesji → 401. Zapis z formularza: `POST /api/recipes` z `nutrition` w linii zapisuje przepis i wartości; `PUT` z błędnymi wartościami nie zmienia przepisu.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe helperów, schematów i mapowania błędów przechodzą: `npm test`
- Testy integracyjne trasy PATCH i zapisu przepisu z wartościami przechodzą: `npm run test:integration`
- Typy i lint przechodzą: `npx astro check` oraz `npm run lint`

#### Manual Verification:

- Trasa PATCH sprawdzona ręcznie na lokalnym serwerze: 401 bez sesji, 400 dla złych danych, 404 dla nieistniejącego składnika, 200 dla poprawnych

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Faza 3: Wspólny komponent i formularz przepisu

### Overview

Token ostrzeżenia, wspólny komponent pól wartości (100 g ↔ 1 kg) i jego użycie w wierszu składnika formularza.

### Changes Required:

#### 1. Token ostrzeżenia

**File**: `src/styles/global.css`

**Intent**: Dać widokom rolę koloru „ostrzeżenie” zamiast klas palety, żeby `lint:ui` przepuszczał żółte oznaczenie.

**Contract**: `--warning` i `--warning-foreground` w `.dark` (i `:root` dla spójności), `--color-warning` i `--color-warning-foreground` w `@theme inline`. Wartości w żółci/bursztynie z kontrastem tekstu ≥ 4,5:1 na tle karty w trybie ciemnym (źródła wartości w `context/changes/dashboard-design-tokens/theme-values.md`; blisko `--chart-3`). Użycie jako `border-warning/40`, `bg-warning/10`, `text-warning`.

#### 2. Wspólny komponent pól wartości

**File**: `src/components/recipes/IngredientNutritionFields.tsx` (nowy; hook pomocniczy w `src/components/hooks/useNutritionFields.ts`, jeśli logika stanu go wymaga)

**Intent**: Jeden komponent, używany w formularzu przepisu i na stronie przepisu: przycisk rozwijający oraz cztery wiersze (kcal, białko, tłuszcz, węglowodany), każdy z polem „na 100 g” i „na 1 kg”.

**Contract**: Props: wartości tekstowe na 100 g, `onChange`, błędy per pole, id/etykiety dostępności. Przycisk z `aria-expanded` i `aria-controls`; pola `inputMode="decimal"` (kcal `inputMode="numeric"`, bez przecinka); każde pole ma `Label`, `aria-invalid`, `aria-describedby` jak w `RecipeForm.tsx:31-69`; cele dotykowe `h-11`. Edycja jednej kolumny wylicza drugą przez `ingredient-nutrition.ts`; edytowana kolumna nie jest przepisywana w trakcie pisania. Tylko tokeny, bez palety i wartości arbitralnych (`lint:ui`). Czysta logika (które pola wyliczyć, kiedy przycisk jest aktywny) trafia do testowalnych funkcji.

#### 3. Integracja z formularzem przepisu

**File**: `src/components/recipes/RecipeForm.tsx`, `src/components/hooks/useRecipeForm.ts`, `src/lib/services/recipe-form.ts`, `src/pages/recipes/new.astro`, `src/pages/recipes/[id]/edit.astro`

**Intent**: Wiersz ze składnikiem nowym albo z katalogu bez wartości jest zaznaczony na żółto i ma przycisk „Uzupełnij wartości”; wpisane wartości jadą w payloadzie przepisu.

**Contract**: `RecipeFormRow` dostaje opcjonalne `nutrition` (cztery teksty na 100 g); `RowPatch`/`ROW_FIELD_FOR` obejmują nowe pole (zmiana czyści błędy). Strony `new` i `edit` ładują `listIngredientOptions` i przekazują `hasNutrition`. Wiersz kwalifikuje się, gdy `form.match` zwraca `newName` albo `ingredientId` z `hasNutrition = false`; wtedy zamiast szarego napisu „uzupełnisz później” stoi żółty komunikat „brak wartości odżywczych” z przyciskiem (`border-warning/40 bg-warning/10`). `buildRecipePayload` dodaje `nutrition` tylko dla kwalifikującego się wiersza, w którym wypełniono wszystkie cztery pola; częściowo wypełnione to błąd klienta „uzupełnij wszystkie cztery wartości albo żadnej”. Błędy z serwera (`ingredients.<i>.nutrition`) pokazują się pod polami tego wiersza. Wartości dla składnika z katalogu, który już je ma, formularz nie wysyła.

#### 4. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd stanów nowego komponentu i wiersza (istniejący `form-new-ingredient` z „Awokado”, `:446-451`, to punkt zaczepienia).

**Contract**: Stany: wiersz nowego składnika zwinięty, rozwinięty z pustymi polami, wypełniony, z błędem walidacji, składnik z katalogu bez wartości. Stany wstrzykiwane propsem `preview` jak dotąd.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe (payload z wartościami, mapowanie błędów, helpery komponentu) przechodzą: `npm test`
- Lint i strażnik tokenów przechodzą: `npm run lint` oraz `npm run lint:ui`
- Kontrola typów i build przechodzą: `npx astro check` oraz `npm run build`

#### Manual Verification:

- W formularzu nowy składnik jest żółty, przycisk „Uzupełnij wartości” rozwija pola, a pola 100 g i 1 kg są sprzężone (np. 15,5 g/kg daje 1,6 g/100 g); kcal nie przyjmuje przecinka
- Zapis przepisu z wartościami zapisuje je w katalogu, a przepis pokazuje pełne makro
- Stany w `/dev/kitchen-sink` wyglądają poprawnie (kontrast żółtego, fokus, obsługa jedną ręką na telefonie)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Faza 4: Strona przepisu

### Overview

Przy każdym składniku na stronie przepisu jest przycisk „Uzupełnij” (brak wartości) albo „Edytuj” (są wartości); zapis przez trasę `PATCH` i odświeżenie widoku.

### Changes Required:

#### 1. Wartości składników na stronie przepisu

**File**: `src/lib/services/recipes-repository.ts` (`getRecipe`), `src/types.ts` (`RecipeIngredientLine`)

**Intent**: Strona zna wartości każdego składnika, żeby wstępnie wypełnić edycję i wiedzieć, który jest pusty.

**Contract**: `RecipeIngredientLine` dostaje wartości składnika na 100 g (`NutritionValues | null`), wypełniane z katalogu, który `getRecipe` już ładuje (`recipes-repository.ts:122-163`). Testy `getRecipe` (jednostkowe i integracyjne) uzupełnione o to pole; pozostali odbiorcy typu nie zmieniają zachowania.

#### 2. Edytor składnika na stronie

**File**: `src/components/recipes/IngredientNutritionEditor.tsx` (nowy), `src/pages/recipes/[id].astro`

**Intent**: Wyspa React przy linii składnika: używa wspólnego komponentu pól, zapisuje przez `PATCH` i odświeża stronę.

**Contract**: Wyspa dla każdej linii (`client:load`, jak `DeleteRecipeButton`), z wartościami wstępnymi z punktu 1. Etykieta przycisku zależy od tego, czy są wartości. Zapis: JSON `PATCH /api/ingredients/<id>/nutrition`, stany `idle/saving/error` i mapowanie statusów na komunikaty po polsku (wzór: `DeleteRecipeButton.tsx:24-41`, błąd w `role="alert"`); po sukcesie `window.location.assign` na bieżący adres. Linia bez wartości jest zaznaczona na żółto tokenami. `RecipeMacros.astro` zostaje źródłem listy niepoliczonych; jego tekst odsyła do listy składników poniżej.

#### 3. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd strony przepisu ze składnikiem bez wartości i z wartościami (istniejący stan `macros-partial`, `:59-73`).

**Contract**: Stany: przycisk „Uzupełnij” przy składniku bez wartości, „Edytuj” przy wypełnionym, edytor rozwinięty, błąd zapisu.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe i integracyjne `getRecipe` z wartościami składników przechodzą: `npm test` oraz `npm run test:integration`
- Lint, strażnik tokenów, typy i build przechodzą: `npm run lint`, `npm run lint:ui`, `npx astro check`, `npm run build`

#### Manual Verification:

- Na stronie przepisu każdy składnik ma przycisk „Uzupełnij” (brak wartości) albo „Edytuj” (są wartości), zapis odświeża makro
- Błąd zapisu (np. sieć, wartość poza zakresem) jest widoczny przy składniku, a przycisk wraca do stanu wyjściowego
- Stany strony w `/dev/kitchen-sink` wyglądają poprawnie

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Faza 5: Testy E2E, dokumenty i wdrożenie

### Overview

Test przeglądarkowy obu ścieżek, aktualizacja dokumentów, które zakazywały zmiany katalogu, i wdrożenie na produkcję w bezpiecznej kolejności.

### Changes Required:

#### 1. Test E2E

**File**: `tests/e2e/ingredient-nutrition-fill.spec.ts` (nowy)

**Intent**: Pokryć z perspektywy użytkownika to, czego nie pokażą testy jednostkowe: żółte oznaczenie, rozwijanie, zapis i pełne makro (ryzyko #2 z `test-plan.md`).

**Contract**: Scenariusz A: przepis z nowym składnikiem o unikalnej nazwie (sufiks czasu), wartości wpisane „na 1 kg”, zapis, strona przepisu pokazuje kompletne makro zgodne z rachunkiem ręcznym. Scenariusz B: na stronie przepisu „Edytuj” zmienia wartość, makro się przelicza. Locatory przez `getByRole`/`getByLabel`, bez `waitForTimeout`, sprzątanie przepisu w `afterEach` (wzór: `tests/e2e/recipe-incomplete-macros-signal.spec.ts`).

#### 2. Dokumenty

**File**: `context/foundation/test-plan.md` (§6.4, `:170`), `context/foundation/prd.md` (Open Question 3, `:182`)

**Intent**: Usunąć sprzeczność z zapisem „członek nie może zmienić składnika” i zapisać decyzję o tym, kto uzupełnia katalog.

**Contract**: §6.4: członek może dodać składnik i zmienić jego cztery wartości (nie nazwę, nie usunąć); `anon` bez zmian. PRD OQ3: rozstrzygnięte (dane wpisuje każdy zalogowany członek z aplikacji; zakresy i sumy pilnowane w bazie; brak śladu audytowego świadomie). Ewentualne dopisanie wzmianki o tej zmianie w `CLAUDE.md` tylko jeśli zmienia konwencje (uprawnienia kolumn jako wzorzec).

#### 3. Wdrożenie

**File**: n/d (operacje na produkcji, każda za zgodą użytkownika)

**Intent**: Bezpieczna kolejność: kontrola danych, migracja, kod.

**Contract**: (1) Zrzut produkcyjnego katalogu i zapytanie kontrolne: 0 wierszy łamiących nowe ograniczenia (kcal całkowite, zakresy, suma ≤ 101). (2) `npx supabase db push --linked --dry-run`, potem push. (3) `npm run build && npm run deploy`. (4) Kontrola na produkcji zapytaniami bez zapisu oraz jednym zapisem wartości na koncie użytkownika. Push na `main` i CI zielone przed wdrożeniem.

### Success Criteria:

#### Automated Verification:

- Testy E2E (nowy spec i dotychczasowe) przechodzą: `npm run test:e2e`
- Pełny zestaw przechodzi: `npm test`, `npm run test:integration`, `npm run lint`, `npm run lint:ui`, `npx astro check`
- CI na `main` po wypchnięciu jest zielone: `gh run list --branch main`

#### Manual Verification:

- Zapytanie kontrolne na zrzucie produkcyjnego katalogu: 0 wierszy łamiących nowe ograniczenia (przed `db push`)
- Migracja wgrana (`npx supabase db push --linked`), potem wdrożenie (`npm run deploy`), oba za zgodą użytkownika
- Na produkcji: uzupełnienie wartości składnika z formularza i ze strony przepisu działa, makro się przelicza
- Zmiany w `test-plan.md` §6.4 i PRD przejrzane

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- Przeliczanie 100 g ↔ 1 kg i zaokrąglanie: 1,55 → 1,6, 1,54 → 1,5, kcal 155,5 → 156, 15,5 g/kg → 1,6 g/100 g.
- Schemat wartości: kcal z ułamkiem, kcal 901, B 101, suma 101 (ok) i 101,1 (błąd), puste, przecinek (klient) i kropka (serwer).
- Payload przepisu z `nutrition` tylko dla kwalifikujących się wierszy; częściowo wypełnione wartości; spójność wartości dla tego samego składnika; mapowanie ścieżki `ingredients.<i>.nutrition` na błąd wiersza.
- Logika komponentu pól (która kolumna jest wyliczana, kiedy pole jest poprawne), bez testów komponentowych (zgodnie z `test-plan.md:80,243`).

### Integration Tests:

- RLS i uprawnienia kolumn: członek zmienia wartości cudzego składnika, nie zmienia nazwy (`42501`), nie usuwa; `anon` 0 wierszy; ograniczenia odrzucają złe wartości.
- `save_recipe` z `nutrition`: zapis atomowy, nadpisanie istniejącego, cofnięcie całości przy błędzie (stan bazy, nie odpowiedź).
- Trasa `PATCH`: 401/404/400/200 z dwoma użytkownikami; `POST`/`PUT /api/recipes` z wartościami (zapisane = wpisane, odczyt przez `getRecipe`).
- Każdy nowy plik integracyjny zużywa 1–2 rejestracje z limitu 30 na 5 minut.

### Manual Testing Steps:

1. Lokalnie: nowy przepis ze składnikiem spoza katalogu, rozwiń pola, wpisz wartości na 1 kg, sprawdź wyliczenie na 100 g, zapisz i sprawdź makro.
2. Przepis ze składnikiem z katalogu bez wartości (np. dodanym wcześniej przez asystenta albo przez inny przepis bez wpisanych wartości; seed ma „przyprawę domową” bez wartości): żółte oznaczenie i przycisk także w formularzu edycji.
3. Strona przepisu: „Edytuj” przy wypełnionym składniku, zmień kcal, sprawdź przeliczenie makro; wpisz kcal z przecinkiem i wartość poza zakresem i sprawdź komunikaty.
4. Telefon (jedna ręka): formularz z rozwiniętymi polami i strona przepisu.

## Performance Considerations

`listIngredientOptions` dodaje jedną kolumnę (`kcal_per_100g is not null`) do tego samego stronicowanego zapytania co dziś; katalog liczy kilkaset wierszy. Na stronie przepisu jest jedna wyspa na linię składnika (przeciętnie kilkanaście), każda współdzieli ten sam pakiet React co `DeleteRecipeButton`.

## Migration Notes

- Migracja jest addytywna (polityka, uprawnienie, ograniczenie, `create or replace` funkcji) i nie zmienia danych. Rollback: `drop policy`, `grant update` przywrócony do stanu bazowego, `drop constraint ingredients_nutrition_ranges`, poprzednia wersja `save_recipe` z `20261115120000_recipe_library.sql`.
- Ograniczenie `ingredients_nutrition_ranges` dotyczy istniejących wierszy: migracja zakończy się błędem, jeśli któryś je łamie (transakcja cofa całość), dlatego kontrola na produkcji poprzedza `db push`. W zrzucie z 2026-12-10 (67 wierszy) kcal są całkowite; zakresy i sumy makroskładników nie były sprawdzane osobno, więc robi to kontrola z Fazy 5.
- Szkice asystenta utworzone wcześniej zachowują tekst podsumowania z dawnymi wartościami (stan przyjęty wcześniej).

## References

- Related research: `context/changes/ingredient-nutrition-editing/research.md`
- Wzorzec ograniczenia kolumn: `supabase/migrations/20261115140000_shopping_list.sql:100-105`
- Wzorzec trasy `PATCH`: `src/pages/api/shopping-list/items/[id].ts`
- Wzorzec pola całkowitego: `src/lib/services/daily-targets.ts:35-53`
- Wzorzec stanu zapisu w React: `src/components/recipes/DeleteRecipeButton.tsx:24-41`, `src/components/hooks/useRecipeForm.ts:175-230`
- Wzorzec testów izolacji: `src/test/isolation/rest-isolation.integration.test.ts:638-691`, `src/test/api/isolation.integration.test.ts`
- Decyzje, które ta zmiana odwraca: `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan-brief.md:22`, `context/archive/2026-11-15-recipe-library-with-macros/plan.md:60,77,130-133`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Baza danych

#### Automated

- [x] 1.1 Migracje i seed stosują się od zera: `npx supabase db reset` — adc5b4a
- [x] 1.2 Testy integracyjne RLS, ograniczeń i atomowości `save_recipe` przechodzą: `npm run test:integration` — adc5b4a
- [x] 1.3 Testy jednostkowe i lint przechodzą: `npm test` oraz `npm run lint` — adc5b4a

#### Manual

- [x] 1.4 SQL migracji przejrzany przez człowieka (polityka, uprawnienia kolumn, ograniczenia, funkcja) — adc5b4a

### Phase 2: Logika i API

#### Automated

- [x] 2.1 Testy jednostkowe helperów, schematów i mapowania błędów przechodzą: `npm test` — b1762ba
- [x] 2.2 Testy integracyjne trasy PATCH i zapisu przepisu z wartościami przechodzą: `npm run test:integration` — b1762ba
- [x] 2.3 Typy i lint przechodzą: `npx astro check` oraz `npm run lint` — b1762ba

#### Manual

- [x] 2.4 Trasa PATCH sprawdzona ręcznie na lokalnym serwerze: 401 bez sesji, 400 dla złych danych, 404 dla nieistniejącego składnika, 200 dla poprawnych — b1762ba

### Phase 3: Wspólny komponent i formularz przepisu

#### Automated

- [x] 3.1 Testy jednostkowe (payload z wartościami, mapowanie błędów, helpery komponentu) przechodzą: `npm test` — 9116ce3
- [x] 3.2 Lint i strażnik tokenów przechodzą: `npm run lint` oraz `npm run lint:ui` — 9116ce3
- [x] 3.3 Kontrola typów i build przechodzą: `npx astro check` oraz `npm run build` — 9116ce3

#### Manual

- [x] 3.4 W formularzu nowy składnik jest żółty, przycisk „Uzupełnij wartości” rozwija pola, a pola 100 g i 1 kg są sprzężone (np. 15,5 g/kg daje 1,6 g/100 g); kcal nie przyjmuje przecinka — 9116ce3
- [x] 3.5 Zapis przepisu z wartościami zapisuje je w katalogu, a przepis pokazuje pełne makro — 9116ce3
- [x] 3.6 Stany w `/dev/kitchen-sink` wyglądają poprawnie (kontrast żółtego, fokus, obsługa jedną ręką na telefonie) — 9116ce3

### Phase 4: Strona przepisu

#### Automated

- [x] 4.1 Testy jednostkowe i integracyjne `getRecipe` z wartościami składników przechodzą: `npm test` oraz `npm run test:integration` — 2c08ad7
- [x] 4.2 Lint, strażnik tokenów, typy i build przechodzą: `npm run lint`, `npm run lint:ui`, `npx astro check`, `npm run build` — 2c08ad7

#### Manual

- [x] 4.3 Na stronie przepisu każdy składnik ma przycisk „Uzupełnij” (brak wartości) albo „Edytuj” (są wartości), zapis odświeża makro — 2c08ad7
- [x] 4.4 Błąd zapisu (np. sieć, wartość poza zakresem) jest widoczny przy składniku, a przycisk wraca do stanu wyjściowego — 2c08ad7
- [x] 4.5 Stany strony w `/dev/kitchen-sink` wyglądają poprawnie — 2c08ad7

### Phase 5: Testy E2E, dokumenty i wdrożenie

#### Automated

- [x] 5.1 Testy E2E (nowy spec i dotychczasowe) przechodzą: `npm run test:e2e` — a11b5fd
- [x] 5.2 Pełny zestaw przechodzi: `npm test`, `npm run test:integration`, `npm run lint`, `npm run lint:ui`, `npx astro check` — a11b5fd
- [x] 5.3 CI na `main` po wypchnięciu jest zielone: `gh run list --branch main` — 92f5376

#### Manual

- [x] 5.4 Zapytanie kontrolne na zrzucie produkcyjnego katalogu: 0 wierszy łamiących nowe ograniczenia (przed `db push`) — 92f5376
- [x] 5.5 Migracja wgrana (`npx supabase db push --linked`), potem wdrożenie (`npm run deploy`), oba za zgodą użytkownika — 92f5376
- [x] 5.6 Na produkcji: uzupełnienie wartości składnika z formularza i ze strony przepisu działa, makro się przelicza — 92f5376
- [x] 5.7 Zmiany w `test-plan.md` §6.4 i PRD przejrzane — 92f5376
