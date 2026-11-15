# Biblioteka przepisów z wyliczonymi makro — Implementation Plan

## Overview

Slice S-02 z roadmapy (FR-007, FR-008, FR-009, FR-022). Członek prowadzi własną bibliotekę przepisów pod `/recipes`: dodaje, edytuje i usuwa przepis (nazwa, liczba porcji, składniki z ilościami i jednostkami, kroki, opcjonalne zdjęcie), wyszukuje przepisy po nazwie i widzi kcal/B/T/W całego przepisu oraz jednej porcji. Wartości liczy silnik z F-01. Gdy brakuje danych, pokazujemy częściowe sumy z wyraźnym ostrzeżeniem. Zapis przepisu jest wydzielonym serwisem, bo polecenia czatu z S-05 i S-06 będą go wywoływać po zatwierdzeniu szkicu.

## Current State Analysis

- Silnik F-01 jest gotowy, ale nikt go jeszcze nie używa.
  - `loadIngredientCatalog` (`src/lib/services/ingredient-catalog.ts:57`) i `computeNutrition` (`src/lib/services/nutrition.ts:9`) nie mają importów poza `src/lib/services`.
  - `computeNutrition` zwraca `totals`, `complete` i `missing[]` z powodem braku, nie zaokrągla wartości i niczego nie pomija po cichu.
- Katalog `ingredients` / `unit_conversions` jest tylko do odczytu.
  - Migracja `supabase/migrations/20261111120000_ingredient_catalog.sql:46-56` daje rolom wyłącznie `select to authenticated`.
  - `supabase/seed.sql` zawiera 7 składników z celowymi lukami: „awokado” nie ma przelicznika na sztuki, a „przyprawa domowa” nie ma wartości odżywczych.
  - Nazwa składnika jest unikalna bez względu na wielkość liter, przez indeks `ingredients_name_lower_key` na `lower(name)` (`:22`).
- Nie ma tabel przepisów, bucketu Storage ani kodu do uploadu.
  - W `supabase/config.toml:109-119` Storage jest włączony, ale przykład bucketu jest zakomentowany.
  - `wrangler.jsonc` wiąże tylko `ASSETS`.
- Wzorzec z S-01 (`context/archive/2026-11-11-daily-targets-preferences/`):
  - Migracja z `user_id uuid not null default auth.uid() references auth.users on delete cascade` i politykami `<tabela>_<op>_authenticated`.
  - Repository dla IO (`throw new Error("Failed to …: " + error.message)`) i czysty moduł z zod i polskimi komunikatami.
  - Testy Vitest obejmują tylko czysty moduł.
  - API sprawdza `locals.user` i zwraca 401 lub 503 `not_configured`.
- UI:
  - W `src/components/ui/` są tylko `button.tsx`, `card.tsx` i `LibBadge.astro`.
  - Nawigacja w aplikacji to przyciski `buttonVariants` w `src/components/dashboard/DashboardView.astro:44-72`.
  - Ochrona tras działa przez `PROTECTED_ROUTES` w `src/middleware.ts:4`, z dopasowaniem `startsWith`.
  - `lint:ui` pilnuje `GUARDED_DIRS` i `GUARDED_FILES` (`scripts/check-ui-literals.mjs:10-11`).
- supabase-js nie ma transakcji. Zapis przepisu, jego linii i nowego składnika jako osobne wywołania z TS mógłby się udać tylko częściowo.

## Desired End State

Zalogowany członek:

- otwiera z dashboardu link „Przepisy” i widzi pod `/recipes` listę wyłącznie swoich przepisów, posortowaną po nazwie, z miniaturą zdjęcia, kcal na porcję i oznaczeniem „niepełne dane”, gdy coś nie zostało policzone;
- wpisuje frazę w wyszukiwarkę (`/recipes?q=…`) i dostaje przepisy, których nazwa zawiera frazę (bez rozróżniania wielkości liter);
- dodaje przepis w formularzu `/recipes/new`:
  - wybiera składnik z podpowiedzi albo wpisuje nową nazwę, która trafia do katalogu jako sama nazwa;
  - podaje ilość i jednostkę (g, kg, ml, l, szt., łyżka, łyżeczka, szklanka);
  - ustawia liczbę porcji i wpisuje kroki;
  - opcjonalnie dołącza zdjęcie (jpeg, png lub webp, do 5 MB);
- widzi na `/recipes/[id]`:
  - kcal/B/T/W całego przepisu i jednej porcji;
  - gdy brakuje danych, częściowe sumy z etykietą „niepełne” i listę składników, których nie policzono, z powodem po polsku;
- edytuje przepis na `/recipes/[id]/edit`; zdjęcie może dodać, podmienić albo usunąć;
- usuwa przepis po potwierdzeniu, razem z liniami składników i plikiem zdjęcia.

Weryfikacja: testy Vitest dla czystej logiki, `lint`, `lint:ui`, `astro check`, `build`, `smoke` (w tym przekierowanie z `/recipes`) oraz ręczne sprawdzenie RLS i przepływów w widoku mobilnym, lokalnie i na produkcji.

### Key Discoveries:

- `computeNutrition(lines, catalog)` przyjmuje `QuantityLine{ingredientId, quantity, unit}` (`src/types.ts:28-32`). Linie przepisu mapują się na ten kształt 1:1.
- `loadIngredientCatalog(supabase, ids)` ładuje tylko wskazane składniki i ogólne przeliczniki. Lista przepisów może więc zebrać identyfikatory składników ze wszystkich przepisów i załadować katalog jednym wywołaniem.
- Indeks na `lower(name)` pozwala w SQL użyć `insert … on conflict ((lower(name))) do nothing`, a to jest bezpieczne przy wyścigu dwóch członków dodających ten sam składnik.
- `AssistantAction.execute` dostaje `{ supabase, userId }` (`src/lib/assistant/actions.ts:6-9`). Serwis zapisu musi więc przyjmować klienta Supabase i walidowane wejście, bez zależności od `Request` czy `FormData`.
- Aplikacja jest wyłącznie w trybie ciemnym. Widoki używają tokenów ról, a nowe widoki przepisów trafią pod `lint:ui` (zasada z CLAUDE.md).

## What We're NOT Doing

- Edycji wartości odżywczych i przeliczników składnika w aplikacji. Członek dodaje tylko nazwę, a dane uzupełnia właściciel w Supabase Studio (decyzja F-01 pozostaje w mocy).
- Podglądu makro na żywo w formularzu. Wartości są widoczne po zapisie, na stronie przepisu.
- Wyszukiwania po składnikach, filtrów i paginacji listy.
- Wykrywania podobnych nazw składników (np. „jajko” i „jajka”); unikalność obejmuje tylko wielkość liter.
- Miękkiego usuwania. Usunięcie jest trwałe, a reakcję planu dnia na usunięty przepis ustali S-03.
- Skalowania porcji, kroków jako osobnych rekordów, kompresji i zmiany rozmiaru zdjęć.
- Poleceń czatu (S-05, S-06), planu dnia (S-03) i listy zakupów (S-04).
- Współdzielenia przepisów między członkami (v2).

## Implementation Approach

1. **Atomowy zapis w bazie.** Funkcja `public.save_recipe(...)` z `security invoker`, więc działa RLS członka, w jednej transakcji:
   - tworzy brakujące składniki z samej nazwy;
   - wstawia albo aktualizuje przepis;
   - podmienia wszystkie jego linie.

   TS wywołuje ją przez `supabase.rpc`. Ten sam serwis wywołają S-05 i S-06.
2. **Wąska ścieżka zapisu do katalogu.** Polityka insert dla `ingredients` dopuszcza tylko wiersz bez wartości odżywczych i z `created_by = auth.uid()`. Update i delete pozostają zabronione.
3. **Zdjęcie obok przepisu, nie w transakcji.** Najpierw zapis przepisu, potem upload do prywatnego bucketu, potem ustawienie `photo_path`. Jeśli upload się nie uda, przepis zostaje zapisany bez zdjęcia, a API zwraca ostrzeżenie. Stare pliki są kasowane w trybie najlepszego wysiłku.
4. **Makro liczy serwer.** Czysty helper `summarizeRecipe` opakowuje `computeNutrition` i dodaje wartości na porcję. Strony SSR liczą je przy każdym wyświetleniu, więc dane uzupełnione w Studio działają od razu we wszystkich przepisach.
5. **UI:**
   - lista i strona przepisu jako Astro SSR, z obsługą błędu ładowania jak w `settings.astro`;
   - formularz jako wyspa React (`RecipeForm`) z logiką w hooku, wysyłana przez `fetch` jako multipart do API;
   - usuwanie jako mała wyspa z potwierdzeniem.

## Critical Implementation Details

- **Kolejność przy podmianie zdjęcia:** zapis przepisu → upload nowego pliku pod nową, unikalną ścieżką → `photo_path` = nowa ścieżka → usunięcie starego pliku. Odwrotna kolejność przy błędzie uploadu zostawia przepis ze ścieżką do nieistniejącego pliku. Unikalna nazwa pliku (`<uid>/<recipe_id>/<uuid>.<ext>`) omija też cache podpisanych URL-i.
- **`on conflict ((lower(name)))`** musi dokładnie odpowiadać wyrażeniu indeksu `ingredients_name_lower_key`. Wcześniej nazwę trzeba przyciąć (`btrim`), a potem pobrać `id` po `lower(name) = lower(btrim(new_name))`. Bez tego spacja na końcu nazwy tworzy duplikat.
- **Fraza wyszukiwania w `ilike`** wymaga escapowania `\`, `%` i `_`. Inaczej wpisanie „%” zwraca wszystko, a „_” dopasowuje dowolny znak.
- **Nieznaleziony przepis przy aktualizacji:** w RPC `update … where id = p_recipe_id` pod RLS cudzego przepisu nie widzi. Funkcja rzuca wtedy wyjątek z `errcode = 'P0002'`, a API mapuje go na 404, bez rozróżniania „cudzy” i „nie istnieje”.

## Phase 1: Model danych i Storage

### Overview

Tabele przepisów i linii składników z RLS, wąska ścieżka dodawania składnika przez członka, prywatny bucket na zdjęcia z politykami oraz atomowa funkcja zapisu. Na koniec regeneracja typów.

### Changes Required:

#### 1. Migracja biblioteki przepisów

**File**: `supabase/migrations/20261115120000_recipe_library.sql`

**Intent**: Wprowadzić model przepisu (z porcjami, krokami i ścieżką zdjęcia) i jego linie składników, widoczne i zmienialne wyłącznie przez właściciela. Ograniczenia bazy mają odpowiadać walidacji zod z fazy 2.

**Contract**:

- **Tabela `public.recipes`:**
  - `id uuid pk default gen_random_uuid()`;
  - `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`;
  - `name text not null` z check `char_length(btrim(name)) between 1 and 120`;
  - `servings integer not null default 1` z check `between 1 and 50`;
  - `steps text not null default ''` z check `char_length(steps) <= 5000`;
  - `photo_path text null`;
  - `created_at` i `updated_at timestamptz not null default now()`;
  - indeks `(user_id, lower(name))`.
- **Tabela `public.recipe_ingredients`:**
  - `id uuid pk`;
  - `recipe_id uuid not null references public.recipes(id) on delete cascade`;
  - `ingredient_id uuid not null references public.ingredients(id) on delete restrict`;
  - `quantity numeric not null` z check `> 0 and <= 100000`;
  - `unit public.measure_unit not null`;
  - `position integer not null`;
  - unique `(recipe_id, position)`; indeks na `ingredient_id` pod przyszłe S-04.
- **RLS:**
  - `recipes`: polityki `recipes_{select,insert,update,delete}_authenticated` z `user_id = (select auth.uid())` (`using`, `with check` albo oba, zależnie od operacji);
  - `recipe_ingredients`: te same cztery operacje przez `exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid()))`;
  - brak polityk dla `anon`.
- **`public.ingredients`:**
  - nowa kolumna `created_by uuid null default auth.uid() references auth.users(id) on delete set null`;
  - check `ingredients_name_length` na `char_length(btrim(name)) between 1 and 80`;
  - polityka `ingredients_insert_authenticated` z `with check` wymagającym, żeby wszystkie cztery kolumny `*_per_100g` były `null` i `created_by = (select auth.uid())`;
  - polityki update i delete nadal nie istnieją.
- **Storage:**
  - `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)` z wartościami `'recipe-photos'`, `false`, `5242880`, `{image/jpeg,image/png,image/webp}`;
  - polityki `recipe_photos_{select,insert,update,delete}_authenticated` na `storage.objects` z warunkiem `bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = (select auth.uid())::text`.
- **Funkcja zapisu:**
  - sygnatura `public.save_recipe(p_recipe_id uuid, p_name text, p_servings integer, p_steps text, p_lines jsonb) returns uuid`;
  - `language plpgsql security invoker set search_path = ''`;
  - `p_lines` to tablica `{ingredient_id?: uuid, new_name?: text, quantity: numeric, unit: text}`, dokładnie jedno z `ingredient_id` / `new_name` na linię.
  - Działanie:
    - dla `new_name`: insert nazwy po `btrim` z `on conflict ((lower(name))) do nothing`, potem odczyt `id`;
    - `p_recipe_id is null` → insert przepisu, w przeciwnym razie update nazwy, porcji, kroków i `updated_at = now()`, a przy braku wiersza `raise exception … using errcode = 'P0002'`;
    - `delete` linii przepisu, potem insert nowych z `position` według kolejności w tablicy;
    - zwraca `id` przepisu.
  - Uprawnienia: `revoke execute … from public, anon`, `grant execute … to authenticated`.

#### 2. Typy bazy

**File**: `src/db/database.types.ts`

**Intent**: Typy dla nowych tabel, kolumny `created_by` i funkcji `save_recipe`, żeby repository było w pełni typowane.

**Contract**: Regeneracja `npm run db:types` po `npx supabase db reset`. Bez ręcznych edycji.

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset`
- Typy bazy zawierają `recipes`, `recipe_ingredients` i `save_recipe`: `npm run db:types`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi, zmienia i usuwa tylko swoje przepisy i ich linie, nie może wstawić linii do przepisu członka B; rola `anon` nie widzi nic
- `save_recipe` jako członek A z linią `new_name: ' Kasza jaglana '` tworzy przepis z liniami, a w `ingredients` pojawia się „Kasza jaglana” bez wartości odżywczych i z `created_by` = A; ponowne wywołanie z `'kasza JAGLANA'` używa tego samego składnika
- Bezpośredni insert do `ingredients` z wartością `kcal_per_100g` jako członek jest odrzucany; update i delete składnika jako członek nie zmieniają żadnego wiersza
- `save_recipe` z `p_recipe_id` przepisu członka B kończy się błędem `P0002`; nieprawidłowa linia (np. ilość 0) wycofuje cały zapis
- Bucket `recipe-photos` istnieje w Studio jako prywatny, z limitem 5 MB i trzema typami MIME

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 2: Domena i serwisy

### Overview

Typy domenowe, czysty moduł logiki przepisu (walidacja, podsumowanie makro, etykiety, pomocnicze funkcje ścieżek i wyszukiwania) z testami oraz repository obsługujące odczyt, zapis przez RPC, usuwanie i zdjęcia.

### Changes Required:

#### 1. Typy domenowe

**File**: `src/types.ts`

**Intent**: Wspólne kształty przepisu dla repository, API, stron i przyszłych poleceń czatu.

**Contract**: Nowa sekcja `// --- Recipes ---` z typami:

- `RecipeIngredientLine` (`ingredientId`, `ingredientName`, `quantity`, `unit`, `position`);
- `RecipeNutritionSummary` (`totals`, `perServing: NutritionValues`, `complete`, `missing: MissingLine[]`);
- `RecipeListItem` (`id`, `name`, `servings`, `photoPath`, `summary`);
- `RecipeDetail` (`id`, `name`, `servings`, `steps`, `photoPath`, `ingredients: RecipeIngredientLine[]`, `summary`, `updatedAt`).

#### 2. Czysty moduł przepisu

**File**: `src/lib/services/recipes.ts`

**Intent**: Cała logika bez IO w jednym miejscu, testowalna bez bazy, wspólna dla formularza, API i S-05/S-06.

**Contract**:

- **Stałe granic** zgodne z checkami migracji: nazwa 1–120, porcje 1–50, kroki ≤ 5000, ilość > 0 i ≤ 100000, nazwa nowego składnika 1–80, linii 1–50, zdjęcie ≤ 5 MB, typy MIME jpeg/png/webp.
- **`recipeInputSchema`** (zod, polskie komunikaty):
  - pola `name`, `servings` (liczba całkowita, z formularza może przyjść jako string), `steps`, `ingredients[]`;
  - każda linia ma albo `ingredientId` (uuid), albo `newName` (dokładnie jedno), plus `quantity` i `unit` z enumu `measure_unit`;
  - co najmniej jeden składnik;
  - eksport typu `RecipeInput`.
- **`validatePhoto(file: {type, size})`** zwraca `{ ok: true, ext } | { ok: false, message }` z polskim komunikatem.
- **`summarizeRecipe(lines: QuantityLine[], servings, catalog)`** wywołuje `computeNutrition` i dodaje `perServing = totals / servings`.
- **`missingReasonLabel(reason)`** zwraca polską etykietę dla każdego `GramsFailure` i `"missing_nutrition"`, np. „brak przelicznika dla tej jednostki”, „brak wartości odżywczych”.
- **`unitLabel(unit)`** zwraca polskie skróty: g, kg, ml, l, szt., łyżka, łyżeczka, szklanka.
- **`formatMacros(values)`**: kcal bez miejsc po przecinku, B/T/W z jednym miejscem po przecinku.
- **`stepsToList(steps)`**: niepuste linie po przycięciu.
- **`escapeLikePattern(q)`** escapuje `\`, `%` i `_`.
- **`photoPathFor(userId, recipeId, fileId, ext)`** buduje `<userId>/<recipeId>/<fileId>.<ext>`.
- **`toRpcLines(input)`** mapuje linie `RecipeInput` na tablicę `p_lines` z fazy 1 (`ingredient_id` / `new_name`, `quantity`, `unit`).

#### 3. Repository przepisów

**File**: `src/lib/services/recipes-repository.ts`

**Intent**: Całe IO przepisów w jednym miejscu, według wzorca `daily-targets-repository.ts`: klient Supabase jako pierwszy argument, błędy Supabase jako `Error` z kontekstem, a prezentacja błędu należy do wywołującego.

**Contract**:

- `listRecipes(supabase, { query? }): Promise<RecipeListItem[]>`:
  - przepisy członka posortowane po nazwie;
  - z `query` filtr `ilike '%<escaped>%'`;
  - linie wszystkich zwróconych przepisów jednym zapytaniem, katalog jednym `loadIngredientCatalog`, `summarizeRecipe` per przepis.
- `getRecipe(supabase, id): Promise<RecipeDetail | null>`: przepis z liniami posortowanymi po `position` (z nazwą składnika) i podsumowaniem; `null`, gdy RLS nie zwraca wiersza.
- `saveRecipe(supabase, recipeId | null, input: RecipeInput): Promise<string>`: `rpc("save_recipe", …)`; `P0002` jako typowany błąd `RecipeNotFoundError`.
- `setRecipePhotoPath(supabase, id, path | null)`.
- `deleteRecipe(supabase, id): Promise<{ deleted: boolean; photoPath: string | null }>`.
- `uploadRecipePhoto(supabase, path, file)`.
- `removeRecipePhotos(supabase, paths)` loguje błąd i go nie rzuca (najlepszy wysiłek).
- `signRecipePhotoUrls(supabase, paths): Promise<Map<string, string>>`: jedno `createSignedUrls`, ważność 1 h.
- `listIngredientNames(supabase): Promise<{ id: string; name: string }[]>` dla podpowiedzi w formularzu.

#### 4. Testy

**File**: `src/lib/services/recipes.test.ts`

**Intent**: Pokryć czysty moduł przypadkami brzegowymi, które determinują poprawność makro i walidacji.

**Contract**: Vitest w stylu `daily-targets.test.ts`, z helperem `errorFor` i typowanymi fixture'ami. Przypadki są wyliczone w sekcji Testing Strategy.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 3: API przepisów

### Overview

Trasy zapisu i usuwania przepisu z obsługą opcjonalnego zdjęcia, z których korzysta wyspa formularza i przycisk usuwania.

### Changes Required:

#### 1. Tworzenie przepisu

**File**: `src/pages/api/recipes/index.ts`

**Intent**: Przyjąć multipart z danymi przepisu i opcjonalnym zdjęciem, zapisać przepis atomowo, a następnie dołączyć zdjęcie.

**Contract**:

- `export const prerender = false`; `POST`.
- Ciało `multipart/form-data`:
  - `payload` jako string JSON walidowany przez `recipeInputSchema`;
  - opcjonalne `photo` (File) walidowane przez `validatePhoto`.
- Odpowiedzi JSON:
  - `401 { error: "unauthorized" }`;
  - `503 { error: "not_configured" }`;
  - `400 { error: "validation", issues: { path: string, message: string }[] }`;
  - `500 { error: "save_failed" }`;
  - `201 { id, warning?: "photo_upload_failed" }`, gdzie `warning` pojawia się, gdy przepis zapisano, a zdjęcia nie.
- Kolejność według sekcji Critical Implementation Details.

#### 2. Edycja i usuwanie przepisu

**File**: `src/pages/api/recipes/[id].ts`

**Intent**: Aktualizacja przepisu (z dodaniem, podmianą albo usunięciem zdjęcia) i trwałe usunięcie przepisu razem z plikiem zdjęcia.

**Contract**:

- `export const prerender = false`. Param `id` walidowany jako uuid, niepoprawny daje 404.
- `PUT`:
  - ciało jak w `POST` plus opcjonalne pole `removePhoto=1`;
  - `RecipeNotFoundError` → `404 { error: "not_found" }`;
  - sukces → `200 { id, warning? }`;
  - stary plik usuwany po udanym ustawieniu nowej ścieżki albo po `removePhoto`.
- `DELETE`:
  - `204` po usunięciu, potem `removeRecipePhotos` dla ścieżki zdjęcia;
  - `404`, gdy nic nie usunięto.
- Odpowiedzi 401/503/500 jak w `index.ts`.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Z zalogowanej sesji (`fetch` z konsoli przeglądarki na `npm run dev`): `POST /api/recipes` z poprawnym `payload` zwraca 201 i przepis jest w bazie; pusta nazwa albo zero składników zwraca 400 z polskimi komunikatami; bez sesji zwraca 401
- `POST` ze zdjęciem 1 MB zapisuje plik pod `recipe-photos/<uid>/<recipe_id>/…` i ustawia `photo_path`; plik PDF albo zdjęcie > 5 MB zwraca 400, a przepis nie powstaje
- `PUT` z nowym zdjęciem podmienia `photo_path` i usuwa stary plik z bucketu; `PUT` z `removePhoto=1` czyści ścieżkę i usuwa plik; `PUT` i `DELETE` dla id przepisu innego członka zwracają 404
- `DELETE` usuwa przepis, jego linie i plik zdjęcia

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 4: Biblioteka i widok przepisu

### Overview

Strony odczytu: lista z wyszukiwaniem i stan pusty, strona przepisu z makro, zdjęciem i krokami, usuwanie z potwierdzeniem. Do tego wejście z dashboardu, ochrona trasy i objęcie widoków kontrolą `lint:ui`.

### Changes Required:

#### 1. Komponenty UI z shadcn

**File**: `src/components/ui/` (`input.tsx`, `label.tsx`, `textarea.tsx`, `badge.tsx`)

**Intent**: Brakujące klocki dla wyszukiwarki, oznaczeń i formularza z fazy 5, zgodnie z zasadą „najpierw `src/components/ui/`”.

**Contract**: `npx shadcn@latest add input label textarea badge`; styl new-york, tokeny ról, bez ręcznych zmian kolorów.

#### 2. Lista przepisów

**File**: `src/pages/recipes/index.astro`, `src/components/recipes/RecipeList.astro`, `src/components/recipes/RecipeListItem.astro`

**Intent**: Członek widzi swoją bibliotekę i szuka w niej po nazwie, także bez JS.

**Contract**:

- Frontmatter:
  - `listRecipes(supabase, { query: Astro.url.searchParams.get("q") })` i `signRecipePhotoUrls` w `try/catch`;
  - przy błędzie stan „Nie udało się wczytać przepisów” (`console.error` z komentarzem eslint-disable, jak `settings.astro`).
- Formularz `GET` z polem `q` (shadcn `Input`) i przyciskiem „Szukaj”.
- Przycisk „Dodaj przepis” prowadzi do `/recipes/new`.
- Element listy: miniatura (lub zastępczy blok tokenowy), nazwa, „<kcal> kcal / porcja”, `Badge` „niepełne dane”, gdy `!summary.complete`; całość jest linkiem do `/recipes/[id]`.
- Stany:
  - brak przepisów: zachęta i przycisk dodania;
  - brak wyników dla frazy: „Brak przepisów pasujących do «…»” i link „Wyczyść”.

#### 3. Strona przepisu

**File**: `src/pages/recipes/[id].astro`, `src/components/recipes/RecipeMacros.astro`, `src/components/recipes/DeleteRecipeButton.tsx`

**Intent**: Pełny widok przepisu z wyliczonymi wartościami i jasną informacją o brakach (FR-008) oraz trwałe usunięcie (FR-022).

**Contract**:

- `getRecipe`; dla `null` odpowiedź 404 z komunikatem i linkiem do listy.
- Treść strony: zdjęcie (podpisany URL), nazwa, liczba porcji, lista składników („200 g mąka pszenna”, z `unitLabel`), kroki jako lista numerowana (`stepsToList`).
- `RecipeMacros` pokazuje kcal/B/T/W „Cały przepis” i „1 porcja” (`formatMacros`). Przy `!complete` wyświetla etykietę „Niepełne — nie policzono:” i listę `ingredientName — missingReasonLabel(reason)`.
- Przyciski „Edytuj” (→ `/recipes/[id]/edit`) i „Usuń”.
- `DeleteRecipeButton`:
  - wyspa `client:load`;
  - `window.confirm("Usunąć przepis «…»?")`, potem `fetch DELETE`, a przy 204 `location.assign("/recipes")`;
  - przy błędzie komunikat obok przycisku i odblokowanie przycisku.

#### 4. Wejście, ochrona i bramki

**File**: `src/middleware.ts`, `src/components/dashboard/DashboardView.astro`, `scripts/check-ui-literals.mjs`, `scripts/smoke.mjs`, `CLAUDE.md`

**Intent**: Strony przepisów dostępne tylko po zalogowaniu, osiągalne z dashboardu i chronione tą samą bramką tokenów co dashboard.

**Contract**:

- `"/recipes"` w `PROTECTED_ROUTES`.
- Przycisk „Przepisy” (`buttonVariants`, `h-11`) obok istniejących akcji dashboardu.
- `src/components/recipes/` i `src/pages/recipes/` w `GUARDED_DIRS`.
- Nowa kontrola smoke: `/recipes` przekierowuje anonimowego użytkownika do `/auth/signin`.
- Zdanie o `lint:ui` w CLAUDE.md wymienia nowe ścieżki.

#### 5. Stany w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd każdego stanu widoków przepisów bez przygotowywania danych (zasada z CLAUDE.md).

**Contract**: Sekcja „Przepisy” z danymi fikcyjnymi:

- element listy kompletny, element bez zdjęcia, element „niepełne dane”;
- lista pusta, brak wyników, błąd ładowania;
- `RecipeMacros` kompletne i niepełne.

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Kontrola tokenów obejmuje widoki przepisów i przechodzi: `npm run lint:ui`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test (w tym przekierowanie z `/recipes`) przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- W widoku mobilnym: dashboard ma przycisk „Przepisy”; `/recipes` bez logowania przekierowuje do logowania; bez przepisów widać stan pusty z przyciskiem „Dodaj przepis”
- Przepis wstawiony przez API z fazy 3 (2 szt. jajko + 100 g mąka pszenna, 2 porcje) pokazuje kcal/B/T/W całości i porcji zgodne z ręcznym wyliczeniem z wartości w `supabase/seed.sql`, bez etykiety „niepełne”
- Przepis z „1 szt. awokado” i „1 łyżeczka przyprawa domowa” pokazuje częściowe sumy, etykietę „Niepełne” i oba składniki z polskim powodem; na liście ma oznaczenie „niepełne dane”
- Wyszukiwanie „JAJ” znajduje przepis z „jajko” w nazwie; „%” nie zwraca wszystkich przepisów; drugi członek nie widzi przepisów pierwszego ani na liście, ani pod bezpośrednim adresem (404)
- Usunięcie z potwierdzeniem wraca do listy, a przepis i plik zdjęcia znikają; anulowanie potwierdzenia niczego nie zmienia
- `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Przepisy” czytelnie w ciemnym motywie

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 5: Formularz dodawania i edycji

### Overview

Wyspa React do tworzenia i edycji przepisu (dynamiczne wiersze składników z podpowiedziami i nowymi nazwami, porcje, kroki, zdjęcie), strony `new` i `edit`, stany w kitchen-sink oraz wdrożenie całego slice'a na produkcję.

### Changes Required:

#### 1. Hook stanu formularza

**File**: `src/components/hooks/useRecipeForm.ts`

**Intent**: Logika formularza poza komponentem (konwencja repo): stan pól, operacje na wierszach, dopasowanie nazwy do katalogu, walidacja, wysyłka.

**Contract**:

- Stan:
  - `name`, `servings`, `steps`;
  - `rows: { key, ingredientText, quantity, unit }[]`;
  - `photo: File | null`, `removePhoto`, `status: "idle" | "saving" | "error"`, `fieldErrors`.
- Operacje: `addRow`, `removeRow`, `updateRow`.
- Dopasowanie składnika: `ingredientText` po przycięciu porównany bez wielkości liter z listą `{id, name}`; trafienie daje `ingredientId`, brak trafienia daje `newName`.
- `submit()`:
  - walidacja `recipeInputSchema` i `validatePhoto` po stronie klienta;
  - `FormData` (`payload`, `photo`, `removePhoto`) wysyłany przez `POST /api/recipes` albo `PUT /api/recipes/<id>`;
  - 201 lub 200 → `location.assign("/recipes/<id>")`, a ewentualny `warning` przekazany query parametrem i pokazany na stronie przepisu;
  - 400 → `fieldErrors` z `issues`;
  - inne błędy → komunikat ogólny.
  - Wpisane dane nigdy nie są tracone.

#### 2. Wyspa formularza

**File**: `src/components/recipes/RecipeForm.tsx`

**Intent**: Wygodny na telefonie formularz dodawania i edycji z tymi samymi polami w obu trybach.

**Contract**:

- Props: `mode: "create" | "edit"`, `ingredients: {id, name}[]`, `initial?: RecipeDetail` (bez `summary`), `photoUrl?: string`.
- Pola:
  - nazwa i porcje (`Input`), kroki (`Textarea` z podpowiedzią „jeden krok w linii”);
  - wiersze składników: `Input` z `list` → wspólny `<datalist>`, ilość (`inputMode="decimal"`, przecinek zamieniany na kropkę), natywny `<select>` jednostki z `unitLabel`, przycisk usuwania wiersza;
  - przycisk „Dodaj składnik”;
  - pole pliku (`accept="image/jpeg,image/png,image/webp"`); w edycji podgląd obecnego zdjęcia i „Usuń zdjęcie”.
- Przy nowej nazwie składnika wiersz pokazuje informację „nowy składnik — wartości odżywcze uzupełnisz później”.
- Błędy wyświetlane przy polach (`aria-invalid`, `aria-describedby`).
- Przycisk zapisu jest zablokowany podczas `saving`.
- Tylko tokeny ról, minimalny cel dotyku `h-11`.

#### 3. Strony formularza

**File**: `src/pages/recipes/new.astro`, `src/pages/recipes/[id]/edit.astro`, `src/pages/recipes/[id].astro`

**Intent**: Osadzić formularz z danymi startowymi i pokazać ostrzeżenie o zdjęciu po zapisie.

**Contract**:

- `new` ładuje `listIngredientNames` i montuje `RecipeForm` (`client:load`, `mode="create"`).
- `edit` ładuje `getRecipe` (`null` → 404), `listIngredientNames` i podpisany URL zdjęcia, po czym montuje `mode="edit"`.
- Błąd ładowania obu stron → stan błędu jak w `settings.astro`.
- `[id].astro` pokazuje baner z `?warning=`; jako tekst bierze tylko znany klucz `photo_upload_failed` → „Przepis zapisano, ale nie udało się dodać zdjęcia”.

#### 4. Stany formularza w kitchen-sink

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Podgląd stanów formularza.

**Contract**: Formularz pusty, formularz w edycji z danymi i zdjęciem, wiersz z nowym składnikiem, błędy walidacji, stan zapisu, komunikat błędu ogólnego.

#### 5. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić schemat, bucket i funkcję w hostowanej bazie przed wdrożeniem aplikacji, która z nich korzysta. Aplikacji nie wdrażamy między fazami 1–4 bez migracji.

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

- W widoku mobilnym: dodanie przepisu z trzema składnikami (dwa z podpowiedzi, jeden nowy, np. „Kasza jaglana”), 4 porcjami, krokami i zdjęciem prowadzi na stronę przepisu z makro, zdjęciem i krokami; „Kasza jaglana” jest w katalogu bez wartości odżywczych, a przepis ma oznaczenie „niepełne”
- Po uzupełnieniu wartości „Kasza jaglana” w Studio przepis bez edycji pokazuje pełne sumy
- Edycja: zmiana ilości, usunięcie wiersza i dodanie nowego zapisuje dokładnie nowy zestaw linii w tej kolejności; podmiana zdjęcia pokazuje nowe, a stary plik znika z bucketu; „Usuń zdjęcie” usuwa zdjęcie
- Pusta nazwa, brak składników, ilość „0” albo zdjęcie > 5 MB dają polskie komunikaty przy polach, a wpisane dane zostają w formularzu
- Ilość wpisana z przecinkiem („1,5”) zapisuje się jako 1.5
- `/dev/kitchen-sink` pokazuje wszystkie stany formularza czytelnie w ciemnym motywie
- Na produkcji: migracja wdrożona (`supabase db push --linked`), bucket istnieje, aplikacja wdrożona; dodanie przepisu ze zdjęciem z telefonu na wdrożonym adresie działa

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`src/lib/services/recipes.test.ts`:

- **`recipeInputSchema`:**
  - poprawne wejście (linia z `ingredientId` i linia z `newName`);
  - pusta lub zbyt długa nazwa;
  - porcje 0, 51 i „2” (string → 2);
  - zero składników i 51 linii;
  - ilość 0, ujemna i powyżej limitu;
  - linia z `ingredientId` i `newName` naraz oraz bez żadnego z nich;
  - nieznana jednostka;
  - kroki powyżej 5000 znaków;
  - każdy błąd ma komunikat po polsku.
- **`summarizeRecipe`:**
  - przepis kompletny: sumy i wartości na porcję przy `servings` 1 i 4;
  - przepis z brakiem wartości odżywczych i brakiem przelicznika: częściowe sumy, `complete: false`, dwie pozycje `missing` z właściwym powodem;
  - ten sam składnik w dwóch liniach liczony dwa razy.
- **`missingReasonLabel`**: etykieta dla każdego powodu (test wyczerpujący po unii typów).
- **`validatePhoto`**: jpeg, png i webp przyjęte; pdf odrzucony; dokładnie 5 MB przyjęte, 5 MB + 1 B odrzucone.
- **`escapeLikePattern`**: `%`, `_` i `\` escapowane, zwykły tekst bez zmian.
- **`formatMacros`** (zaokrąglenia), **`stepsToList`** (puste linie i spacje), **`photoPathFor`** i **`toRpcLines`** (mapowanie obu wariantów linii).

### Integration Tests:

- Brak automatycznych testów z bazą (konwencja repo). RLS, funkcję `save_recipe` i polityki Storage weryfikujemy ręcznie w fazie 1.
- Przekierowanie z `/recipes` obejmuje `npm run smoke`.

### Manual Testing Steps:

1. Zresetuj lokalną bazę, zaloguj się dwoma kontami i sprawdź izolację przepisów (lista, bezpośredni URL, API).
2. Dodaj przepis z nowym składnikiem i zdjęciem z telefonu (lub z emulacji mobilnej), sprawdź makro i etykietę „niepełne”.
3. Uzupełnij dane składnika w Studio i sprawdź, że przepis pokazuje pełne sumy bez edycji.
4. Edytuj przepis (linie, porcje, zdjęcie), potem usuń go i sprawdź, że bucket nie zawiera osieroconych plików.

## Performance Considerations

- Lista przepisów wykonuje stałą liczbę zapytań: przepisy, linie i katalog, plus jedno `createSignedUrls`. Przy skali rodzinnej (dziesiątki przepisów) wystarcza to bez paginacji i cache. Paginacja wejdzie, gdy lista zacznie zwalniać.
- Zdjęcia do 5 MB są wysyłane bez kompresji. Worker przekazuje plik do Storage w jednym żądaniu, a limit ciała żądania w Cloudflare jest wielokrotnie wyższy.

## Migration Notes

- Migracja jest addytywna. Nie zmienia istniejących wierszy poza dodaniem kolumny `created_by` (dla istniejących składników `null`) i checkiem długości nazwy, który spełniają obecne nazwy z seedu.
- Produkcja: `npx supabase db push --linked` przed `npm run deploy` (faza 5). Jeśli `db push` odrzuci polityki na `storage.objects` z powodu uprawnień, bucket i polityki trzeba utworzyć tym samym SQL-em w SQL editor projektu, a w migracji zostawić jedynie bucket.
- Wycofanie: usunięcie bucketu (po opróżnieniu), funkcji `save_recipe`, tabel `recipe_ingredients` i `recipes`, polityki insert dla `ingredients` oraz kolumny `created_by`.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-02, PRD refs FR-007, FR-008, FR-009, FR-022)
- PRD: `context/foundation/prd.md:95-106`
- Silnik F-01: `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/`, `src/lib/services/nutrition.ts:9`, `src/lib/services/ingredient-catalog.ts:57`, `src/lib/services/unit-conversion.ts:18`
- Wzorzec S-01: `context/archive/2026-11-11-daily-targets-preferences/plan.md`, `supabase/migrations/20261112100000_daily_targets.sql`, `src/lib/services/daily-targets-repository.ts`, `src/pages/api/preferences.ts`, `src/pages/settings.astro`
- Interfejs akcji czatu (przyszły konsument zapisu): `src/lib/assistant/actions.ts:6-17`
- Bramka tokenów: `scripts/check-ui-literals.mjs:10-11`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Model danych i Storage

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset` — 03cef03
- [x] 1.2 Typy bazy zawierają `recipes`, `recipe_ingredients` i `save_recipe`: `npm run db:types` — 03cef03
- [x] 1.3 Lint przechodzi: `npm run lint` — 03cef03
- [x] 1.4 Sprawdzenie typów przechodzi: `npx astro check` — 03cef03
- [x] 1.5 Build przechodzi: `npm run build` — 03cef03

#### Manual

- [x] 1.6 RLS w SQL editor (rola `authenticated` z ustawionym `request.jwt.claims`): członek A widzi, zmienia i usuwa tylko swoje przepisy i ich linie, nie może wstawić linii do przepisu członka B; rola `anon` nie widzi nic — 03cef03
- [x] 1.7 `save_recipe` jako członek A z linią `new_name: ' Kasza jaglana '` tworzy przepis z liniami, a w `ingredients` pojawia się „Kasza jaglana” bez wartości odżywczych i z `created_by` = A; ponowne wywołanie z `'kasza JAGLANA'` używa tego samego składnika — 03cef03
- [x] 1.8 Bezpośredni insert do `ingredients` z wartością `kcal_per_100g` jako członek jest odrzucany; update i delete składnika jako członek nie zmieniają żadnego wiersza — 03cef03
- [x] 1.9 `save_recipe` z `p_recipe_id` przepisu członka B kończy się błędem `P0002`; nieprawidłowa linia (np. ilość 0) wycofuje cały zapis — 03cef03
- [x] 1.10 Bucket `recipe-photos` istnieje w Studio jako prywatny, z limitem 5 MB i trzema typami MIME — 03cef03

### Phase 2: Domena i serwisy

#### Automated

- [x] 2.1 Testy przechodzą: `npm test` — aa6c1dd
- [x] 2.2 Lint przechodzi: `npm run lint` — aa6c1dd
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — aa6c1dd

### Phase 3: API przepisów

#### Automated

- [x] 3.1 Testy przechodzą: `npm test` — ef3e649
- [x] 3.2 Lint przechodzi: `npm run lint` — ef3e649
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — ef3e649
- [x] 3.4 Build przechodzi: `npm run build` — ef3e649

#### Manual

- [x] 3.5 Z zalogowanej sesji (`fetch` z konsoli przeglądarki na `npm run dev`): `POST /api/recipes` z poprawnym `payload` zwraca 201 i przepis jest w bazie; pusta nazwa albo zero składników zwraca 400 z polskimi komunikatami; bez sesji zwraca 401 — ef3e649
- [x] 3.6 `POST` ze zdjęciem 1 MB zapisuje plik pod `recipe-photos/<uid>/<recipe_id>/…` i ustawia `photo_path`; plik PDF albo zdjęcie > 5 MB zwraca 400, a przepis nie powstaje — ef3e649
- [x] 3.7 `PUT` z nowym zdjęciem podmienia `photo_path` i usuwa stary plik z bucketu; `PUT` z `removePhoto=1` czyści ścieżkę i usuwa plik; `PUT` i `DELETE` dla id przepisu innego członka zwracają 404 — ef3e649
- [x] 3.8 `DELETE` usuwa przepis, jego linie i plik zdjęcia — ef3e649

### Phase 4: Biblioteka i widok przepisu

#### Automated

- [x] 4.1 Testy przechodzą: `npm test` — 27ac7e2
- [x] 4.2 Lint przechodzi: `npm run lint` — 27ac7e2
- [x] 4.3 Kontrola tokenów obejmuje widoki przepisów i przechodzi: `npm run lint:ui` — 27ac7e2
- [x] 4.4 Sprawdzenie typów przechodzi: `npx astro check` — 27ac7e2
- [x] 4.5 Build przechodzi: `npm run build` — 27ac7e2
- [x] 4.6 Smoke test (w tym przekierowanie z `/recipes`) przechodzi na lokalnym preview: `npm run smoke` — 27ac7e2

#### Manual

- [x] 4.7 W widoku mobilnym: dashboard ma przycisk „Przepisy”; `/recipes` bez logowania przekierowuje do logowania; bez przepisów widać stan pusty z przyciskiem „Dodaj przepis” — 27ac7e2
- [x] 4.8 Przepis wstawiony przez API z fazy 3 (2 szt. jajko + 100 g mąka pszenna, 2 porcje) pokazuje kcal/B/T/W całości i porcji zgodne z ręcznym wyliczeniem z wartości w `supabase/seed.sql`, bez etykiety „niepełne” — 27ac7e2
- [x] 4.9 Przepis z „1 szt. awokado” i „1 łyżeczka przyprawa domowa” pokazuje częściowe sumy, etykietę „Niepełne” i oba składniki z polskim powodem; na liście ma oznaczenie „niepełne dane” — 27ac7e2
- [x] 4.10 Wyszukiwanie „JAJ” znajduje przepis z „jajko” w nazwie; „%” nie zwraca wszystkich przepisów; drugi członek nie widzi przepisów pierwszego ani na liście, ani pod bezpośrednim adresem (404) — 27ac7e2
- [x] 4.11 Usunięcie z potwierdzeniem wraca do listy, a przepis i plik zdjęcia znikają; anulowanie potwierdzenia niczego nie zmienia — 27ac7e2
- [x] 4.12 `/dev/kitchen-sink` pokazuje wszystkie stany sekcji „Przepisy” czytelnie w ciemnym motywie — 27ac7e2

### Phase 5: Formularz dodawania i edycji

#### Automated

- [x] 5.1 Testy przechodzą: `npm test` — a6ca17a
- [x] 5.2 Lint przechodzi: `npm run lint` — a6ca17a
- [x] 5.3 Kontrola tokenów przechodzi: `npm run lint:ui` — a6ca17a
- [x] 5.4 Sprawdzenie typów przechodzi: `npx astro check` — a6ca17a
- [x] 5.5 Build przechodzi: `npm run build` — a6ca17a
- [x] 5.6 Smoke test przechodzi na lokalnym preview: `npm run smoke` — a6ca17a

#### Manual

- [x] 5.7 W widoku mobilnym: dodanie przepisu z trzema składnikami (dwa z podpowiedzi, jeden nowy, np. „Kasza jaglana”), 4 porcjami, krokami i zdjęciem prowadzi na stronę przepisu z makro, zdjęciem i krokami; „Kasza jaglana” jest w katalogu bez wartości odżywczych, a przepis ma oznaczenie „niepełne” — a6ca17a
- [x] 5.8 Po uzupełnieniu wartości „Kasza jaglana” w Studio przepis bez edycji pokazuje pełne sumy — a6ca17a
- [x] 5.9 Edycja: zmiana ilości, usunięcie wiersza i dodanie nowego zapisuje dokładnie nowy zestaw linii w tej kolejności; podmiana zdjęcia pokazuje nowe, a stary plik znika z bucketu; „Usuń zdjęcie” usuwa zdjęcie — a6ca17a
- [x] 5.10 Pusta nazwa, brak składników, ilość „0” albo zdjęcie > 5 MB dają polskie komunikaty przy polach, a wpisane dane zostają w formularzu — a6ca17a
- [x] 5.11 Ilość wpisana z przecinkiem („1,5”) zapisuje się jako 1.5 — a6ca17a
- [x] 5.12 `/dev/kitchen-sink` pokazuje wszystkie stany formularza czytelnie w ciemnym motywie — a6ca17a
- [x] 5.13 Na produkcji: migracja wdrożona (`supabase db push --linked`), bucket istnieje, aplikacja wdrożona; dodanie przepisu ze zdjęciem z telefonu na wdrożonym adresie działa — a6ca17a
