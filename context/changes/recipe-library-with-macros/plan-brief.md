# Biblioteka przepisów z wyliczonymi makro — Plan Brief

> Full plan: `context/changes/recipe-library-with-macros/plan.md`

## What & Why

S-02 z roadmapy (FR-007, FR-008, FR-009, FR-022). Członek prowadzi własną bibliotekę przepisów: dodaje, edytuje i usuwa przepisy, szuka ich po nazwie i widzi kcal/B/T/W całego przepisu i jednej porcji. To pierwszy element strumienia „przepisy → plan dnia → lista zakupów”, bez którego S-03 i gwiazda przewodnia S-04 nie mają danych.

## Starting Point

Silnik przeliczeń z F-01 (`computeNutrition`, `loadIngredientCatalog`) jest gotowy, ale nikt go jeszcze nie używa. Katalog składników jest tylko do odczytu i ma 7 pozycji z seedu. Nie ma tabel przepisów, bucketu na zdjęcia ani gotowych komponentów formularza poza `button` i `card`. Wzorzec do naśladowania to S-01: migracja z RLS, repository i czysty moduł z zod, Astro SSR.

## Desired End State

Z dashboardu członek przechodzi do „Przepisy” i widzi tylko swoje przepisy, z kcal na porcję i oznaczeniem „niepełne dane”. Dodaje przepis w formularzu przyjaznym telefonowi: składniki z podpowiedzi albo nowe nazwy, ilość i jednostka, porcje, kroki, opcjonalne zdjęcie. Na stronie przepisu widzi makro całości i porcji, a przy brakach także listę niepoliczonych składników z powodem. Może przepis edytować i usunąć.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Składnik spoza katalogu | Członek dodaje do katalogu samą nazwę; wartości uzupełnia właściciel w Studio | Każda linia ma `ingredient_id`, więc S-04 zsumuje składniki po tożsamości, a uzupełnienie danych naprawia wszystkie przepisy naraz. |
| Porcje | Pole `servings` (1–50, domyślnie 1); makro całości i na porcję | Realna wartość dla jednej osoby z obiadu na 4 osoby, bez późniejszej migracji w S-03. |
| Zdjęcie | Prywatny bucket Supabase Storage `recipe-photos`, ścieżka `<uid>/…`, podpisane URL-e, ≤ 5 MB, jpeg/png/webp | Zdjęcie prosto z telefonu, dostęp tylko właściciela, bez nowego bindingu w Cloudflare. |
| Technologia formularza | Wyspa React + API (multipart); lista i widok jako Astro SSR | Dynamiczne wiersze składników są w SSR niewygodne, a API posłuży też S-05/S-06. |
| Brakujące dane odżywcze | Częściowe sumy z etykietą „niepełne” i listą braków po polsku; zapis dozwolony | Zgodne z kontraktem F-01, że nic nie jest pomijane po cichu. |
| Wyszukiwanie | Po nazwie przepisu (`ilike`, `?q=`), działa bez JS | PRD mówi, że na start wystarczy lista z filtrem. |
| Podgląd makro w formularzu | Brak; wartości widoczne po zapisie | Mniejsza wyspa i jedno miejsce wyliczeń (serwer). |
| Usuwanie | Trwałe, z potwierdzeniem; linie kaskadowo, zdjęcie usuwane z bucketu | Zgodne z rozstrzygnięciem PRD; zachowanie planów ustali S-03. |
| Atomowość zapisu | Funkcja Postgres `save_recipe` (`security invoker`) | supabase-js nie ma transakcji, a przepis, linie i nowy składnik muszą zapisać się razem. |

## Scope

**In scope:**

- tabele `recipes` i `recipe_ingredients` z RLS;
- polityka „insert tylko nazwy” dla `ingredients`;
- bucket `recipe-photos` z politykami;
- RPC `save_recipe`;
- czysty moduł z testami i repository;
- API `POST /api/recipes`, `PUT` i `DELETE /api/recipes/[id]`;
- strony `/recipes`, `/recipes/[id]`, `/recipes/new`, `/recipes/[id]/edit`;
- link z dashboardu, ochrona trasy, `lint:ui`, kitchen-sink, smoke, wdrożenie.

**Out of scope:**

- edycja wartości odżywczych w aplikacji;
- podgląd makro na żywo;
- wyszukiwanie po składnikach i paginacja;
- wykrywanie podobnych nazw składników;
- miękkie usuwanie;
- kompresja zdjęć;
- polecenia czatu (S-05/S-06), plan dnia (S-03), lista zakupów (S-04), współdzielenie (v2).

## Architecture / Approach

1. **Zapis (formularz):** wyspa `RecipeForm` z hookiem `useRecipeForm` wysyła `FormData` (payload JSON i zdjęcie) do API.
2. **API:** waliduje dane przez zod, wywołuje `saveRecipe`, czyli RPC `save_recipe`, które w jednej transakcji tworzy nowe składniki, przepis i linie. Potem uploaduje zdjęcie, ustawia `photo_path` i kasuje stary plik.
3. **Odczyt:** strony SSR wywołują `listRecipes` i `getRecipe` (repository), te ładują katalog z F-01, a `summarizeRecipe` liczy sumy, wartości na porcję i braki.
4. **Kolejne slice'y:** S-05 i S-06 wywołają ten sam `saveRecipe` z akcji czatu.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Model danych i Storage | Migracja: tabele, RLS, insert nazwy składnika, bucket i polityki, `save_recipe`; typy | Polityki na `storage.objects` i `on conflict ((lower(name)))` muszą działać pod RLS członka |
| 2. Domena i serwisy | Typy, `recipes.ts` (zod, makro, etykiety, helpery), repository, testy | Rozjazd granic zod z checkami bazy |
| 3. API przepisów | POST/PUT/DELETE z obsługą zdjęcia i sprzątaniem plików | Kolejność zapisu i uploadu, osierocone pliki |
| 4. Biblioteka i widok przepisu | Lista z wyszukiwaniem, strona przepisu z makro, usuwanie, nawigacja, bramki | Czytelność częściowych sum („niepełne”) na telefonie |
| 5. Formularz dodawania i edycji | Wyspa React, strony new/edit, stany, wdrożenie na produkcję | Dopasowanie wpisanej nazwy do katalogu, ergonomia mobilna |

**Prerequisites:** F-01 `done` (spełnione); lokalny Supabase (`npx supabase start`); dostęp do `supabase db push --linked` i `npm run deploy` w fazie 5.
**Estimated effort:** ~4–5 sesji, po jednej na fazę; fazy 4 i 5 są największe.

## Open Risks & Assumptions

- Hostowany Supabase może odrzucić tworzenie polityk na `storage.objects` w `db push`. Wtedy polityki trzeba założyć w SQL editor (opisane w Migration Notes planu).
- Członkowie mogą tworzyć bliskie duplikaty składników („jajko” i „jajka”). Akceptujemy to w v1, a sprzątanie odbywa się w Studio.
- Zakładamy, że S-03 policzy w planie dnia jedną porcję przepisu. Pole `servings` to umożliwia, ale decyzja należy do S-03.
- Trwałe usunięcie przepisu: S-03 musi wybrać zachowanie FK (kaskada albo blokada), żeby nie zepsuć historii z FR-014.

## Success Criteria (Summary)

- Członek dodaje przepis z telefonu, także z nowym składnikiem i zdjęciem, i od razu widzi kcal/B/T/W całości i porcji, z jasną informacją o brakach.
- Uzupełnienie danych składnika w Studio poprawia sumy we wszystkich przepisach bez ich edycji.
- Przepisy jednego członka są niewidoczne dla innych (lista, URL, API), a usunięcie nie zostawia osieroconych plików.
