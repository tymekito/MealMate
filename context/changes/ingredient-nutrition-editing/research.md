---
date: 2026-12-10T17:39:09+01:00
researcher: Tymoteusz Słobodzian
git_commit: 348b1e2110e9892a1c85f19932733d126e84c170
branch: main
repository: MealMate
topic: "Uzupełnianie i edycja wartości odżywczych składnika z formularza i strony przepisu (B1)"
tags: [research, codebase, ingredients, rls, save_recipe, RecipeForm, nutrition, design-tokens]
status: complete
last_updated: 2026-12-10
last_updated_by: Tymoteusz Słobodzian
---

# Research: Uzupełnianie i edycja wartości odżywczych składnika (B1)

**Date**: 2026-12-10T17:39:09+01:00
**Researcher**: Tymoteusz Słobodzian
**Git Commit**: 348b1e2110e9892a1c85f19932733d126e84c170
**Branch**: main
**Repository**: MealMate

## Research Question

Co w obecnej bazie kodu trzeba zmienić i na co uważać, żeby dowolny zalogowany członek mógł uzupełniać i edytować wartości odżywcze składnika we wspólnym katalogu `ingredients`: (a) z formularza przepisu, zapisując je atomowo razem z przepisem przez `save_recipe`, oraz (b) ze strony przepisu przy składniku bez wartości, tym samym komponentem. Ustalone decyzje (kolumny „na 100 g” i „na 1 kg”, kcal całkowite, edycja dla każdego) są w `change.md`.

## Summary

- **Dziś żaden członek nie może zapisać wartości odżywczych.** Polityka insert na `ingredients` dopuszcza tylko wiersz, w którym wszystkie cztery wartości są `null`, a `created_by = auth.uid()` (`supabase/migrations/20261115120000_recipe_library.sql:134-144`). Polityk `update` i `delete` na `ingredients` w żadnej z 8 migracji nie ma. Wniosek: potrzebna jest nowa migracja z polityką `update`, a insert trzeba poluzować albo ominąć.
- **`save_recipe` działa jako `security invoker`** (`recipe_library.sql:215`), więc podlega RLS wywołującego. Samo dopisanie wartości do jego `insert` zostanie odrzucone przez obecną politykę insert, a `on conflict do update` wymagałby polityki `update`. Funkcję i politykę trzeba zmienić razem.
- **RLS nie ogranicza kolumn.** Polityka `update ... using (true)` pozwoliłaby członkowi zmienić też `name` cudzego składnika. Jedyny precedens w repo to `revoke update` + `grant update (kolumny)` w `20261115140000_shopping_list.sql:100-105`; tak samo trzeba ograniczyć edycję do kolumn wartości (i ewentualnie `updated_by`/`updated_at`).
- **Wartości nie są nigdzie zapisane na stałe w przepisach, planie ani liście zakupów**, tylko liczone przy odczycie z katalogu (`src/lib/services/ingredient-catalog.ts:58-91`). Jedyny wyjątek to zamrożone teksty w szkicach asystenta (`assistant_drafts.summary`, `result_message`). Edycja składnika poprawia więc od razu wszystkie przepisy, plan dnia i dashboard.
- **Formularz nie przekazuje wartości odżywczych w żadnym miejscu ścieżki**: ani w `RecipePayload`, ani w schemacie zod, ani w `toRpcLines`, ani w `p_lines`. Lista podpowiedzi niesie tylko `{id, name}`, więc formularz nie wie, które składniki z katalogu są puste; żółte oznaczenie objęłoby dziś tylko nazwy spoza katalogu (`isNew`).
- **W `global.css` nie ma tokenu ostrzeżenia**, a `lint:ui` blokuje klasy palety w katalogu `src/components/recipes/`. Żółć wymaga nowej roli (`--warning`).
- **Zmiana odwraca udokumentowaną decyzję F-01/S-02** („zapis przez Studio/SQL”, powód: otwarta rejestracja) i unieważnia istniejące testy oraz zapis w `test-plan.md` §6.4.

## Detailed Findings

### Schemat i RLS katalogu

- `ingredients`: kolumny wartości `kcal_per_100g`, `protein_per_100g`, `fat_per_100g`, `carbs_per_100g` są `numeric`, nullable, z `check (>= 0)`; ograniczenie `ingredients_nutrition_all_or_none` (`num_nulls(...) in (0,4)`) wymusza komplet albo brak (`supabase/migrations/20261111120000_ingredient_catalog.sql:8-22`). Unikalny indeks `ingredients_name_lower_key` na `lower(name)` (`:22`).
- Z `20261115120000_recipe_library.sql`: `created_by uuid default auth.uid()` (`:127-128`) i `ingredients_name_length` 1–80 znaków (`:130-131`). Kolumn `updated_at`/`updated_by` brak.
- Polityki (dla 8 migracji w `supabase/migrations/`): `ingredients_select_authenticated` (`using (true)`, `catalog.sql:48-52`) i `ingredients_insert_authenticated` (`recipe_library.sql:134-144`). Brak `update`/`delete` i brak polityk dla `anon`. Komentarz `recipe_library.sql:133`: „Update and delete stay forbidden”.
- Żadna migracja nie robi `grant`/`revoke` na `ingredients`; obowiązują domyślne uprawnienia Supabase (raport agenta o bazie; weryfikacja: brak takich instrukcji w przeczytanych migracjach).
- `recipe_ingredients.ingredient_id` ma `on delete restrict` (`recipe_library.sql:32`); `shopping_list_items.ingredient_id` ma `on delete set null` (`20261115140000_shopping_list.sql:26`).
- Kcal całkowite: w zrzucie produkcyjnego katalogu z 2026-12-10 (po migracji katalogu, 67 wierszy) żadna wartość `kcal_per_100g` nie ma części dziesiętnej (sprawdzone lokalnie na zrzucie). `seed.sql` i migracja `20261210170000_ingredient_catalog_data.sql` też mają kcal całkowite. Check `kcal_per_100g = round(kcal_per_100g)` przejdzie więc bez poprawiania danych, o ile nikt nie zmienił wartości w Studio po tym zrzucie.

### `save_recipe` i ścieżka zapisu

- Jedyna definicja: `recipe_library.sql:206-296`; sygnatura `save_recipe(p_recipe_id uuid, p_name text, p_servings integer, p_steps text, p_lines jsonb) returns uuid`, `security invoker`, `search_path = ''`, `execute` tylko dla `authenticated`. Żadna późniejsza migracja jej nie zastępuje (`20261127220000_assistant_draft_guard.sql` dotyczy tylko `assistant_drafts`).
- Kontrakt `p_lines` (`:201-204`): `[{ingredient_id?, new_name?, quantity, unit}]`, dokładnie jedno z `ingredient_id`/`new_name`. Nowy składnik: `insert ... (name) values (btrim(new_name)) on conflict ((lower(name))) do nothing`, potem `select` po `lower(name)` (`:269-278`).
- Błędy: `22023` (zły kształt linii), `P0002` (przepis nie istnieje lub nie jest wywołującego), `23503` (nieznane `ingredient_id`). W TS mapuje je `saveRecipe` w `src/lib/services/recipes-repository.ts:225-253` (`P0002` → `RecipeNotFoundError`, `23503` → `UnknownIngredientError`, reszta → `dbError`).
- Wywołujący: `POST /api/recipes` (`src/pages/api/recipes/index.ts:19-55`), `PUT /api/recipes/[id]` (`[id].ts:32-94`) i zatwierdzanie szkicu asystenta `executeAddRecipe` (`src/lib/assistant/add-recipe.ts:265-284`, ten sam `add_recipe` obsługuje przepis z linku).
- Zod: `recipeLineSchema` w `src/lib/services/recipes.ts:56-107`: `ingredientId` lub `newName` (dokładnie jedno, `:73-78`), `quantity > 0`, `unit` z enuma. Ciało żądania to multipart z polem `payload` (JSON) (`src/lib/services/recipe-request.ts:50-111`); błędy walidacji to `400 {error:"validation", issues:[{path,message}]}` (`:114-116`).
- Asystent zawsze wysyła linie `newName` (`add-recipe.ts:85-92`), więc nie przekazuje wartości odżywczych; w tym kształcie atomowy zapis wartości z formularza dotyczy tylko formularza.

### Odczyt: wartości są liczone, nie zapisane

- `computeNutrition` (`src/lib/services/nutrition.ts:9-40`) i `loadIngredientCatalog` (`ingredient-catalog.ts:58-91`) liczą przy każdym renderze: szczegół przepisu (`recipes-repository.ts:122-163`, `src/pages/recipes/[id].astro:25`), lista przepisów (`recipes-repository.ts:71-119`), plan dnia (`meal-plan-repository.ts:127-142`) i dashboard (`src/pages/dashboard.astro:28`).
- Lista zakupów zapisuje nazwy i ilości, nie wartości odżywcze (`20261115140000_shopping_list.sql:2-3,28`).
- Szkice asystenta przechowują gotowe teksty z makro (`assistant_drafts.summary`, `result_message`; `add-recipe.ts:216-263`, `add-meal-to-plan.ts:255,274`). Edycja składnika po utworzeniu szkicu nie zmieni już zapisanego tekstu; wcześniejsza zmiana `draft-payload-integrity` zakłada, że podsumowanie czyta żywy katalog (`context/archive/2026-11-27-draft-payload-integrity/plan-brief.md:26`).

### Interfejs: formularz i strona przepisu

- `RecipeForm.tsx`: jeden `<form>` z kartami; wiersze składników w `<ul>` (`:120-236`); `isNew = ref !== null && "newName" in ref` (`:135`); szary napis „nowy składnik — wartości odżywcze uzupełnisz później” przy `newHintId` (`:159-163`). To miejsce na żółte oznaczenie i przycisk.
- Stan i wysyłka: `useRecipeForm` (`src/components/hooks/useRecipeForm.ts:78`); wiersz to `{key, ingredientText, quantity, unit}` (`src/lib/services/recipe-form.ts:17-22`). `updateRow` czyści błędy pól według mapy `ROW_FIELD_FOR` (`useRecipeForm.ts:51-55,129-143`), więc nowe pola potrzebują wpisu. Wysyłka: `FormData` z `payload` (`:192-198`), po sukcesie `window.location.assign` (`:216`).
- Mapowanie błędów: `rowField` obsługuje ścieżki `ingredients.<i>.<pole>` jednosegmentowe (`recipe-form.ts:132-148`); ścieżka w rodzaju `ingredients.0.nutrition.kcal` nie pasuje do wzorca i trafiłaby do błędu ogólnego, więc regex trzeba rozszerzyć.
- Podpowiedzi: `listIngredientNames` wybiera tylko `id, name` (`recipes-repository.ts:355-368`); `IngredientOption = {id, name}` (`recipe-form.ts:11-14`). Dane trafiają z `new.astro:20` i `[id]/edit.astro:29`.
- Strona szczegółu `src/pages/recipes/[id].astro` jest statyczna poza jedną wyspą `DeleteRecipeButton client:load` (`:108`). `RecipeMacros.astro:61-75` wypisuje niepoliczone linie z `MissingLine {line.ingredientId, ingredientName, reason}` (`src/types.ts:28-44`), więc `ingredientId` jest dostępne. Powody: `invalid_quantity | unknown_ingredient | missing_conversion | missing_nutrition`; edycja wartości odżywczych naprawia tylko `missing_nutrition`. Ten sam składnik na dwóch liniach daje dwa wpisy `missing`.
- Tokeny: w `src/styles/global.css` (`:root` `:6-40`, `.dark` `:43-77`, `@theme inline` `:79-115`) nie ma tokenu warning/amber/yellow. Stany ostrzeżeń używają dziś `bg-muted/50 rounded-lg border p-3` z ikoną `text-destructive` (`RecipeMacros.astro:62-64`, `DayTotals.astro:82-85`, `ShoppingGapsBanner.astro:22-24`). `scripts/check-ui-literals.mjs` (`:10-37`) odrzuca hexy, `oklch(`, wartości arbitralne i klasy palety w `src/components/{dashboard,recipes,plan,shopping}/`, `src/pages/{recipes,plan,shopping}/` oraz w `kitchen-sink.astro`; `src/components/ui/` i `hooks/` nie są strzeżone.
- `src/components/ui/` ma `badge, button, card, input, label, progress, textarea` i `LibBadge.astro`; brak `Collapsible`, `Dialog`, `Sheet`, `Popover`, a w `package.json` są tylko Radix `label`, `progress`, `slot`. Rozwijanie pól to albo `Button` z `aria-expanded`/`aria-controls` (w `src` nie ma jeszcze takiego precedensu), albo nowa zależność.
- Kitchen sink (`src/pages/dev/kitchen-sink.astro`): stany to tablice fiksturów mapowane na sekcje, komponenty React renderują się bez dyrektywy klienta, a stany wstrzykuje się propsem (`preview` dla `RecipeForm`). Gotowe punkty zaczepienia: stan `form-new-ingredient` z „Awokado” (`:446-451`) i `macros-partial` z linią `missing_nutrition` (`:59-73`).
- Wzorce do skopiowania: `useRecipeForm.submit` (status, `fieldErrors`, mapowanie `400`), `DeleteRecipeButton.tsx:24-41` (`pending`/`error`, `role="alert"`), JSON `PATCH` w `useShoppingChecklist.ts:27-48`; nawigacja zawsze przez `location.assign`, nigdzie `location.reload()`. Dostępność: `useId` + `ids`, `describedBy(...)`, lokalny `FieldError` (`RecipeForm.tsx:31-69`).
- Liczby z przecinkiem: `normalizeQuantity` zamienia `,` na `.` tylko po stronie klienta (`recipe-form.ts:75-78`); serwerowy `numberField` robi `Number(trimmed)` i przecinka nie akceptuje (`recipes.ts:38-46`). Wzorzec dla całkowitego kcal: `integerField` z `.int()` w `daily-targets.ts:35-53`. Wspólnego helpera dla dziesiętnych z przecinkiem nie ma.

### Wcześniejsze decyzje i napięcia

- F-01: „Wspólny katalog; członkowie tylko czytają, zapis przez Studio/SQL; otwarta rejestracja nie pozwala obcym psuć danych” (`context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan-brief.md:22`); poza zakresem „UI do edycji katalogu” (`plan.md:36`).
- S-02: członek dodaje tylko nazwę, wartości uzupełnia właściciel w Studio (`context/archive/2026-11-15-recipe-library-with-macros/plan-brief.md:21`, `plan.md:60`); polityki `update`/`delete` „nadal nie istnieją” (`plan.md:130-133`). Napis „uzupełnisz później” (`plan.md:476`) obiecywał coś, czego członek nie mógł zrobić.
- `agent-unknown-ingredients`: źródło 2 (makro dla składników spoza katalogu) odłożono, bo „zmienia decyzję F-01 (RLS, migracja, koszt, bezpieczeństwo)” i wymaga osobnej decyzji o zaufaniu do danych (`context/archive/2026-12-09-agent-unknown-ingredients/plan.md:9,52-53`, `plan-brief.md:56`); `frame.md:38` zapisuje preferencję użytkownika: wartości przybliżone, ale oznaczone, wolą od pustych.
- Roadmapa: źródło wartości „wpisywane ręcznie przez użytkownika podczas testów” (`context/foundation/roadmap.md:90`) bez wskazania, który użytkownik; PRD OQ3 nadal „nieustalone” (`context/foundation/prd.md:182`); PRD opisuje tylko dane per członek (`:161,164`) i nie wspomina o wspólnym katalogu.
- Testy zakładają zakaz zmiany: `context/foundation/test-plan.md:170` („może dodać składnik, nie zmienić ani usunąć”), `src/test/isolation/rest-isolation.integration.test.ts:647-671` („B cannot rename or delete a catalog row”) oraz `src/lib/services/recipes.integration.test.ts:160-175` (insert z wartościami odrzucony). Test izolacji świadomie zrobi się czerwony przy każdej szerokiej polityce `update` (`context/archive/2026-11-27-testing-data-isolation-and-draft-approval/reviews/impl-review.md:52-64`).
- Ryzyka z `test-plan.md`: #2 (niepełne makro bez sygnału, `:39,50`), #3 (zapis formularza: 4xx zamiast 500, atomowość, „zapisane = wpisane”, `:40,51,156`), #4 (nadużycie po otwartej rejestracji, `:41,52`).
- Obserwowalność: raport z 2026-12-09 wskazuje utratę kodu Postgresa w repozytoriach (P4, `context/audits/observability/2026-12-09_login-shopping-list-chat-draft-recipe-from-link.md:170`), co utrudniłoby odróżnienie `42501` (odmowa RLS) od `23505`; plan `structured-logger-and-error-cause` zawiera P4 wśród naprawionych.

## Code References

- `supabase/migrations/20261111120000_ingredient_catalog.sql:8-22,45-58` - schemat, ograniczenia i polityki select
- `supabase/migrations/20261115120000_recipe_library.sql:127-144` - `created_by`, długość nazwy, polityka insert z `null`ami
- `supabase/migrations/20261115120000_recipe_library.sql:206-296` - `save_recipe` (invoker, `p_lines`, błędy)
- `supabase/migrations/20261115140000_shopping_list.sql:100-105` - precedens `revoke update` + `grant update (kolumny)`
- `src/lib/services/recipes-repository.ts:225-253,355-368` - `saveRecipe` i `listIngredientNames`
- `src/lib/services/recipes.ts:38-46,56-107` - `numberField`, `recipeLineSchema`
- `src/lib/services/recipe-form.ts:11-22,60-107,132-148` - opcje, matcher, payload, mapowanie błędów
- `src/components/hooks/useRecipeForm.ts:51-55,129-143,175-230` - stan wierszy i wysyłka
- `src/components/recipes/RecipeForm.tsx:135,159-163` - wykrywanie nowego składnika i napis „uzupełnisz później”
- `src/components/recipes/RecipeMacros.astro:61-75` - lista niepoliczonych składników
- `src/pages/recipes/[id].astro:108,121-129` - jedyna wyspa i lista składników
- `src/styles/global.css:6-115` - tokeny; brak roli warning
- `scripts/check-ui-literals.mjs:10-37` - strzeżone ścieżki i zakazane wzorce
- `src/lib/services/daily-targets.ts:35-53` - wzorzec pola całkowitego
- `src/test/isolation/rest-isolation.integration.test.ts:638-691` - test katalogu, który trzeba przepisać

## Architecture Insights

- Katalog jest wspólny, a wartości są liczone przy odczycie; zapis wartości składnika zmienia więc wyniki wszystkich członków. To konsekwencja architektury, nie błąd: potwierdza ją brak migawek makro w tabelach przepisów, planu i zakupów.
- Atomowość zapisu opiera się na RPC `save_recipe`, bo supabase-js nie ma transakcji. Wartości zapisywane razem z przepisem muszą przejść przez tę funkcję (lub inną jedną funkcję), nie przez osobne wywołanie `update` z klienta.
- W repo jest wyraźny wzorzec dla ograniczenia kolumn: `revoke update` na tabeli i `grant update (kolumny)`, a RLS sprawdza tylko wiersze.
- Granica trybu: `RecipeForm` jest wyspą React z hookiem w `src/components/hooks/`; strona szczegółu przepisu jest statyczna. Wspólny komponent „uzupełnij wartości” dla obu miejsc musi więc być wyspą React używaną w obu, a nie komponentem Astro.
- Reguły projektu, które dotyczą implementacji: widoki przepisów są pod `lint:ui` (tokeny zamiast palety), błędy Supabase owijane przez `dbError`, logowanie tylko przez `@/lib/log` (identyfikatory i liczby, nie wartości).

## Historical Context (from prior changes)

- `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan-brief.md:22` - katalog wspólny, zapis tylko przez Studio (decyzja odwracana tą zmianą)
- `context/archive/2026-11-15-recipe-library-with-macros/plan-brief.md:21`, `plan.md:60,77,130-133` - członek dodaje tylko nazwę; zakaz `update`/`delete`
- `context/archive/2026-12-09-agent-unknown-ingredients/frame.md:30-39`, `plan.md:9,52-53` - makro dla nowych składników odłożone jako osobna decyzja o zaufaniu do danych
- `context/archive/2026-11-27-testing-data-isolation-and-draft-approval/research.md:70-80`, `reviews/impl-review.md:52-64` - test kontrolujący brak `update` na katalogu
- `context/archive/2026-11-27-draft-payload-integrity/plan-brief.md:26` - szkice nie przeliczają podsumowania po zatwierdzeniu

## Related Research

- `context/archive/2026-11-27-testing-data-isolation-and-draft-approval/research.md` - tabela RLS i warianty izolacji (`:70-80`); ten dokument jej nie powtarza.
- `context/archive/2026-11-15-recipe-library-with-macros/` nie ma `research.md`; decyzje o ścieżce zapisu do katalogu są w jego `plan-brief.md` i `plan.md`.

## Open Questions

1. **Kształt polityki i uprawnień (wybór do planu).** Edycja „dla każdego” wymaga polityki `update ... using (true)` oraz `revoke update` + `grant update (4 kolumny wartości [+ updated_by, updated_at])`, żeby nie dało się zmienić `name`. Czy `insert` w `save_recipe` ma zapisywać wartości dla nowego składnika (poluzowanie polityki insert), czy lepiej zrobić nową funkcję `security definer` z walidacją? Dowody: `save_recipe` jest `invoker` (`recipe_library.sql:215`), polityka insert wymaga `null`i (`:139-142`).
2. **Konflikt, gdy dwóch członków zapisuje ten sam nowy składnik.** `on conflict ((lower(name))) do nothing` ignoruje wartości drugiego. Nie sprawdzano, jak to ma się zachować przy wartościach (ostatni zapis wygrywa, czy pierwszy). Wymaga decyzji.
3. **Asystent AI.** Linie asystenta zawsze mają `newName` bez wartości (`add-recipe.ts:85-92`); decyzja użytkownika zakłada uzupełnianie takich składników ze strony przepisu. Nie sprawdzano, czy asystent ma w ogóle proponować wartości (to osobna decyzja zaufania, odłożona w `agent-unknown-ingredients`).
4. **Lista podpowiedzi z informacją o brakujących wartościach.** Żeby oznaczyć żółto także składnik z katalogu bez wartości, `listIngredientNames` i `IngredientOption` trzeba rozszerzyć; nie sprawdzano kosztu przy 1000+ wierszach (`fetchAllPages` już stronicuje).
5. **Rozwijanie pól.** Dodać `@radix-ui/react-collapsible` czy użyć `aria-expanded` na zwykłym przycisku (brak precedensu w repo).
6. **Informacja „ostatnio zmienione przez…”.** `created_by` jest dziś widoczne dla wszystkich członków i `test-plan.md:226` traktuje to jako decyzję o współdzieleniu poza ryzykiem; `updated_by` tworzy to samo pytanie o prywatność identyfikatorów. Do potwierdzenia w planie.
7. **Przepisanie testów i dokumentów.** Do zmiany co najmniej: `rest-isolation.integration.test.ts:647-671`, `recipes.integration.test.ts:160-175`, `test-plan.md` §6.4 oraz wpis w PRD/roadmapie o tym, kto zapisuje katalog. Nie sprawdzano, czy `kitchen-sink` i fixture `seedCatalog()` (`test-plan.md:116`) wymagają zmian poza dodaniem stanów.
8. **Dane produkcyjne.** Brak potwierdzenia, że po zrzucie z 2026-12-10 nikt nie wpisał w Studio kcal z częścią dziesiętną; migracja z `check` powinna to wykryć przed zastosowaniem (np. `round` w migracji albo wcześniejsze zapytanie kontrolne).
