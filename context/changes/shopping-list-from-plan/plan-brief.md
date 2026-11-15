# Lista zakupów z planu — Plan Brief

> Full plan: `context/changes/shopping-list-from-plan/plan.md`

## What & Why

Slice S-04 (FR-015, FR-024, US-01), gwiazda przewodnia MVP: członek zaznacza dni, dostaje jedną listę zakupów ze wszystkich zaplanowanych posiłków i odhacza w sklepie kupione pozycje. To przepływ, który ma pozwolić rodzinie zrezygnować z płatnej aplikacji. Guardrail PRD: ilości odpowiadają posiłkom z zaznaczonych dni — nic nie brakuje, nic nie jest zdublowane.

## Starting Point

Silnik przeliczeń F-01 (`toGrams`, `loadIngredientCatalog`) działa i niczego nie zgaduje. Biblioteka przepisów (S-02) i plan dnia (S-03) są zaplanowane, ale niezaimplementowane. S-03 ustalił kontrakt dla tej zmiany: `loadPlanEntries(supabase, dates)`, ilość do kupienia = ilość linii × porcje posiłku / porcje przepisu, a posiłki z usuniętym przepisem trzeba pokazać.

## Desired End State

Na `/shopping/new` członek zaznacza dowolne dni z najbliższych 14 (przy każdym liczba posiłków) i tworzy listę. Pod `/shopping` widzi alfabetyczną listę, w której każdy składnik występuje raz: „jajko — 2 szt. + 50 g · ok. 170 g”, „jajko — 1,25 szt. · ok. 75 g”, „mąka pszenna — 300 g”. Braki są oznaczone („awokado — … + 1 szt. bez przelicznika”, baner „Lista niepełna” z usuniętymi przepisami). Dotknięcie wiersza odhacza pozycję, licznik „Kupione 3 / 12” rośnie, a stan przetrwa przeładowanie i jest ten sam na innym telefonie.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Czym jest lista | Zapisana migawka; zmiana planu nie zmienia listy, nowa lista resetuje odhaczenia | Lista nie zmienia się pod ręką w sklepie, a odhaczenie dotyczy konkretnego wiersza. |
| Ile list | Jedna bieżąca na członka; nowa zastępuje poprzednią po informacji przy przycisku | Jak kartka: jeden adres w sklepie, bez zarządzania listami. |
| Wybór dni | Pola wyboru dla najbliższych 14 dni z liczbą posiłków, dowolna kombinacja | Wygodne jedną ręką; dni nie muszą być po kolei; widać, gdzie są posiłki. |
| Zawartość listy | Tylko składniki z planu i odhaczanie, bez ręcznych pozycji i edycji ilości | Wprost egzekwuje guardrail i trzyma najmniejszy zakres gwiazdy przewodniej. |
| Mieszane jednostki | Jeden wiersz: sumy per jednostka + gramy („2 szt. + 50 g · ok. 170 g”); `kg` → `g`, `l` → `ml` | Zostaje miara, którą liczy się w sklepie, i dokładna waga (zapis PRD). |
| Ułamki | Dokładne ilości do 2 miejsc po przecinku, gramy w całości | Lista odpowiada planowi; zaokrąglenie w górę robi członek. |
| Braki danych | Ten sam wiersz z „+ 1 szt. bez przelicznika” i oznaczeniem; baner dla usuniętych przepisów | Nic nie znika i nic się nie dubluje, a lista zostaje użyteczna (decyzja F-01). |
| Odhaczanie | Wyspa React z optymistyczną zmianą; grant kolumnowy `update (checked)`; stała kolejność wierszy | Szybkie w sklepie; członek nie może zmienić ilości; nic nie przeskakuje pod kciukiem. |

## Scope

**In scope:**
- Tabele `shopping_lists` (jedna na członka) i `shopping_list_items` z RLS, grantem na `checked` i atomową funkcją `replace_shopping_list`
- Czysty moduł `shopping-list.ts` z testami (sumowanie, skalowanie porcji, formatowanie z odmianą „łyżka/łyżki/łyżek”, walidacja dni) i repository z serwisem `createShoppingList` dla S-08
- Strony `/shopping` i `/shopping/new`, API tworzenia i odhaczania, przycisk na dashboardzie
- Ochrona trasy, `lint:ui`, smoke, stany w kitchen-sink, wdrożenie na produkcję

**Out of scope:**
- Ręczne pozycje, edycja ilości, wiele list, historia list, aktualizacja listy po zmianie planu
- Dni minione i dalsze niż 14 w formularzu, zaokrąglanie sztuk w górę, kategorie sklepu
- Tryb offline i odhaczanie bez JS
- Polecenie czatu (S-08) — dostaje tylko gotowy serwis

## Architecture / Approach

`createShoppingList(supabase, dates)` czyta wpisy planu przez `loadPlanEntries` z S-03 i katalog przez `loadIngredientCatalog`. Czysty `buildShoppingList` skaluje linie przez porcje, normalizuje jednostki, sumuje per (składnik, jednostka) i przelicza każdą sumę jednym `toGrams`, zbierając luki po usuniętych przepisach. Funkcja SQL `replace_shopping_list` (`security invoker`) w jednej transakcji usuwa starą listę i zapisuje nową z ilościami w `jsonb`. Strony Astro SSR renderują komponenty z `src/components/shopping/`. Odhaczanie to wyspa `ShoppingChecklist` z hookiem, która wysyła `PATCH` dla jednej pozycji.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Model danych listy | Migracja z RLS, grantem kolumnowym i `replace_shopping_list`; typy | Bez `revoke update` grant kolumnowy niczego nie ogranicza |
| 2. Domena i serwisy | Typy, `shopping-list.ts` z testami, repository | Poprawność sumowania (porcje, jednostki, braki) — sedno gwiazdy przewodniej |
| 3. Tworzenie i widok listy | `/shopping/new`, API tworzenia, `/shopping` z banerem braków, dashboard, bramki, kitchen-sink | Czytelność długich wierszy i stanów niepełnych na telefonie |
| 4. Odhaczanie i wdrożenie | Wyspa z optymistycznym odhaczaniem, API `PATCH`, kitchen-sink, produkcja | Słaby zasięg w sklepie; zależność od wdrożonych migracji S-02 i S-03 |

**Prerequisites:** S-02 (`recipe-library-with-macros`) i S-03 (`day-meal-plan-with-targets`) zaimplementowane, z migracjami lokalnie i na produkcji, przed fazą 2 (`loadPlanEntries`, `isPlanDate`, `shiftDate`, `relativeDayLabel`, tabela `meal_plan_entries`, komponent `badge`). Faza 1 wymaga tylko F-01.
**Estimated effort:** ~3–4 sesje w 4 fazach.

## Open Risks & Assumptions

- Plan zakłada kontrakty S-02 i S-03 dokładnie w kształcie z ich `plan.md`. Jeśli implementacja zmieni nazwy (`loadPlanEntries`, `PlanEntry`, funkcje dat), fazy 2–3 trzeba dopasować.
- Lista jest migawką: po zmianie planu członek musi pamiętać o utworzeniu nowej listy, a to resetuje odhaczenia. To świadomy wybór.
- Jakość listy zależy od kompletności przeliczników w katalogu. Braki są widoczne, ale gramy w takim wierszu są częściowe.

## Success Criteria (Summary)

- Członek planuje posiłki na kilka dni, zaznacza te dni i dostaje listę, na której każdy składnik występuje raz, z sumą w miarach domowych i gramach zgodną z ręcznym wyliczeniem.
- Braki danych są jawnie oznaczone, a nie pomijane.
- Odhaczanie w sklepie działa jedną ręką na telefonie, a stan jest zachowany między przeładowaniami i urządzeniami.
