# Silnik przeliczeń jednostek i wartości odżywczych — Plan Brief

> Full plan: `context/changes/unit-and-nutrition-conversion-engine/plan.md`

## What & Why

Budujemy fundament F-01: katalog składników w bazie (wartości odżywcze na 100 g i przeliczniki miar domowych na gramy) oraz przetestowany silnik, który z „ilość + jednostka + składnik” liczy gramy i kcal/B/T/W. Bez niego makro przepisu (S-02) i lista zakupów (S-04 — przepływ, który dowodzi, że MealMate może zastąpić płatną aplikację) byłyby zgadywane, wbrew zasadzie z PRD „nic nie brakuje, nic nie jest zdublowane”.

## Starting Point

Baza jest pusta — to pierwsza migracja projektu; istnieje tylko logowanie. Projekt nie ma runnera testów, a hostowany Supabase nie jest jeszcze podpięty do CLI.

## Desired End State

Na produkcji istnieje katalog tylko do odczytu dla zalogowanych, z domyślnymi przelicznikami łyżki, łyżeczki, szklanki i ml; wartości składników wpisujesz sam przez Supabase Studio. Funkcje `toGrams`, `computeNutrition` i `loadIngredientCatalog` są gotowe do użycia w S-02 i S-04, a `npm test` pilnuje ich poprawności lokalnie i w CI.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Źródło danych | Wartości w bazie, wpisywane ręcznie (rozstrzyga PRD Open Questions 3 i 8) | Decyzja użytkownika z roadmapy; bez zewnętrznego API i kosztów. |
| Właściciel katalogu | Wspólny katalog; członkowie tylko czytają, zapis przez Studio/SQL | Każdy składnik wpisujesz raz, a otwarta rejestracja nie pozwala obcym psuć danych. |
| Model przeliczników | Najpierw przelicznik składnika, potem ogólny zapas; sztuka tylko per składnik | „2 łyżki mąki” = 20 g zamiast 30 g tam, gdzie wpiszesz przelicznik, bez wpisywania każdej miary. |
| Jednostki | g, kg, ml, l, szt., łyżka, łyżeczka, szklanka; l = 1000 ml, ml domyślnie 1 g | Przepisy ze stron (S-06) działają bez późniejszej migracji. |
| Brakujące dane | Wynik częściowy + jawna lista braków z powodem | Nic nie znika po cichu, a lista zakupów nadal jest użyteczna w sklepie. |
| Testy | Vitest + `npm test` w CI | Obsługuje alias `@/` i TypeScript; ten sam runner posłuży S-02/S-04. |
| Dane startowe | Przykładowe składniki tylko w lokalnym `seed.sql` | Produkcja zawiera wyłącznie Twoje wartości. |
| Miejsce logiki | Czyste funkcje TS + cienki loader, nie SQL | Pełna testowalność bez bazy i jeden kontrakt dla S-02/S-04. |

## Scope

**In scope:**
- Migracja: typ jednostek, `ingredients`, `unit_conversions`, RLS tylko SELECT, 4 przeliczniki ogólne
- Lokalny seed z przykładami i świadomymi lukami; wygenerowane typy bazy
- `toGrams`, `computeNutrition`, `buildCatalog` / `loadIngredientCatalog` z testami
- Vitest w projekcie i CI, aktualizacja CLAUDE.md, wdrożenie migracji na produkcję

**Out of scope:**
- Sumowanie składników w listę zakupów (S-04) i zaokrąglanie do wyświetlania (S-02/S-04)
- UI edycji katalogu i zapis z aplikacji
- Tabele przepisów, planu, list zakupów; dopasowywanie nazw składników z czatu
- Zewnętrzne źródło danych odżywczych; przykładowe dane na produkcji

## Architecture / Approach

Supabase (`ingredients` + `unit_conversions`, wiersz z pustym `ingredient_id` = przelicznik ogólny) → `loadIngredientCatalog` (jedyne miejsce znające kształt wierszy) → `IngredientCatalog` w pamięci → czyste `toGrams` / `computeNutrition`. Kolejność rozstrzygania gramów: zła ilość → nieznany składnik → g/kg → l jako ml → przelicznik składnika → przelicznik ogólny (nie dla sztuki) → brak.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Schemat katalogu w bazie | Migracja z RLS, domyślne przeliczniki, seed, typy bazy | Pierwsza migracja ustala konwencję; błędny SQL wywraca CI |
| 2. Silnik przeliczeń z testami | Vitest w CI, `toGrams`, `computeNutrition` z jawnymi brakami | Kolejność rozstrzygania musi zgadzać się z decyzjami |
| 3. Loader katalogu i wdrożenie | `loadIngredientCatalog`, migracja na produkcji | Pierwszy realny odczyt z bazy nastąpi dopiero w S-02 |

**Prerequisites:** Docker z lokalnym Supabase; dostęp do hostowanego projektu Supabase (project ref) do `link` + `db push`.
**Estimated effort:** ~2 sesje w 3 fazach.

## Open Risks & Assumptions

- Ogólny przelicznik ml = 1 g jest przybliżeniem dla olejów i syropów — dokładność zależy od przeliczników, które dopiszesz.
- Jakość wyliczeń zależy od kompletności katalogu; pusta produkcyjna baza oznacza, że S-02 na starcie pokaże głównie braki.
- Loader nie ma testu z prawdziwą bazą; zapytania są proste i typowane, a pierwszy round-trip sprawdzi S-02.

## Success Criteria (Summary)

- „2 łyżki mąki” daje 20 g przy przeliczniku mąki i 30 g bez niego, a testy to potwierdzają w CI.
- Składnik bez danych nigdy nie znika z wyniku — pojawia się na liście braków z powodem.
- Na produkcji zalogowany członek czyta katalog, niezalogowany nie widzi nic, a wpisywać może tylko właściciel przez Studio.
