# Uzupełnianie i edycja wartości odżywczych składnika (B1) — Plan Brief

> Full plan: `context/changes/ingredient-nutrition-editing/plan.md`
> Research: `context/changes/ingredient-nutrition-editing/research.md`

## What & Why

Dowolny zalogowany członek ma móc uzupełnić i poprawić wartości odżywcze składnika we wspólnym katalogu, z formularza przepisu (nowy składnik zaznaczony na żółto + przycisk „Uzupełnij wartości”) i ze strony przepisu (przycisk przy każdym składniku). Katalog na produkcji dostał dane migracją, ale każdy nowy składnik, także dodany przez asystenta AI, nadal powstaje bez wartości i przepis pokazuje niepełne makro, a w aplikacji nie ma ścieżki, żeby to naprawić.

## Starting Point

Członek może dziś tylko dodać składnik samą nazwą (polityka insert wymaga pustych wartości), polityki `update` brak, a `save_recipe` działa z uprawnieniami wywołującego i nie zna wartości odżywczych. Formularz nie niesie wartości w żadnym miejscu ścieżki i nie wie, które składniki z katalogu są puste; strona przepisu jest statyczna. Wartości są liczone przy odczycie z katalogu, więc poprawka składnika poprawia wszystkie przepisy od razu.

## Desired End State

Wpisujesz „groszek”, widzisz żółte oznaczenie, klikasz „Uzupełnij wartości”, wpisujesz kcal/B/T/W na 100 g albo na 1 kg (drugie pole liczy się samo), zapisujesz przepis i masz pełne makro. Na stronie przepisu przy każdym składniku jest „Uzupełnij” lub „Edytuj”, a zapis przelicza makro w całej aplikacji.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Kto edytuje | Każdy zalogowany, zawsze | Zamknięta grupa rodzinna, decyzja użytkownika; odwraca zapis „tylko Studio” z F-01/S-02 | Plan |
| Ścieżka zapisu | Jedna: UPDATE pod RLS; insert bez zmian, `save_recipe` (invoker) dopisuje wartości w tej samej transakcji | Jedno miejsce zapisu, atomowość z przepisem i nadal poprawny test odrzucający insert z wartościami | Plan |
| Zakres uprawnień | `grant update` tylko na 4 kolumny wartości | RLS nie ogranicza kolumn, a bez tego każdy mógłby zmienić nazwę cudzego składnika | Research |
| Pola | „Na 100 g” i „na 1 kg” sprzężone (×10, ÷10); w bazie tylko na 100 g | Wygoda wpisywania z etykiety bez drugiego źródła prawdy | Plan |
| Zaokrąglanie | B/T/W do 0,1, kcal do całości, połówka w górę, arytmetyka całkowita | Decyzja użytkownika; unika błędów zmiennoprzecinkowych | Plan |
| Limity | kcal całkowite 0–900, B/T/W 0–100, suma B+T+W ≤ 101; w formularzu, na serwerze i w bazie | Każdy edytuje wspólne dane, więc literówka (1400 zamiast 140 kcal) nie może wejść żadną drogą | Plan |
| Gdzie przycisk | Formularz: nowy lub pusty składnik; strona przepisu: każdy składnik | Wypełnionych wartości nie zmienisz przypadkiem w trakcie pisania przepisu | Plan |
| Kolizje | Ostatni zapis wygrywa | Spójne z „każdy edytuje zawsze”, bez dodatkowej obsługi | Plan |
| Ślad audytowy | Brak (`updated_by`/`updated_at` nie powstają) | Decyzja użytkownika; po pomyłce nie ustalimy, kto zmienił wartość | Plan |
| Kolor ostrzeżenia | Nowy token `--warning` | `lint:ui` blokuje klasy palety, a w `global.css` nie ma roli ostrzeżenia | Research |
| Rozwijanie pól | Przycisk z `aria-expanded`, bez nowej zależności | W repo nie ma `Collapsible`, a wzorzec dostępności jest już w formularzu | Research |
| Wdrożenie | Najpierw migracja na produkcję, potem kod | Stary kod działa z nową migracją, nowy bez niej nie zapisałby wartości | Research |

## Scope

**In scope:** migracja (polityka, uprawnienia kolumn, ograniczenia, `save_recipe`); logika i walidacja wartości; trasa `PATCH`; wspólny komponent pól; formularz przepisu i strona przepisu; token `--warning`; stany w kitchen-sink; testy jednostkowe, integracyjne i E2E; aktualizacja `test-plan.md` §6.4 i PRD; wdrożenie.

**Out of scope:** wartości od asystenta AI; jednostki per składnik (B2); scalanie duplikatów (B3); zmiana nazwy i usuwanie składników; ślad audytowy; ochrona przed nadpisaniem; edycja wypełnionych wartości z formularza.

## Architecture / Approach

Zapis idzie jedną ścieżką: UPDATE czterech kolumn pod RLS wywołującego. Formularz wysyła wartości w linii przepisu, a `save_recipe` robi UPDATE w tej samej transakcji (błąd ograniczenia cofa cały zapis); strona przepisu używa tego samego UPDATE przez `PATCH /api/ingredients/[id]/nutrition`. Reguły wartości są wspólne dla formularza, serwera (ten sam zod) i bazy (ograniczenie). Wspólny komponent React obsługuje oba widoki.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Baza danych | Polityka `update`, uprawnienia kolumn, ograniczenia, `save_recipe` z wartościami + testy RLS | Istniejące wiersze łamią nowe ograniczenia; przepisanie testu izolacji katalogu |
| 2. Logika i API | Przeliczanie 100 g ↔ 1 kg, walidacja, payload, trasa `PATCH`, `hasNutrition` | Zaokrąglanie dziesiętne i mapowanie błędów na pola wiersza |
| 3. Komponent i formularz | Token `--warning`, pola z przyciskiem, żółte oznaczenie, wartości w payloadzie | Dostępność, kontrast żółtego i `lint:ui` w strzeżonym katalogu |
| 4. Strona przepisu | „Uzupełnij”/„Edytuj” przy każdym składniku, prefill, odświeżenie | Zmiana typu `RecipeIngredientLine` i jego odbiorców |
| 5. E2E, dokumenty, wdrożenie | Test przeglądarkowy, `test-plan` §6.4, PRD, migracja i deploy | Kolejność wdrożenia i kontrola danych produkcyjnych przed `db push` |

**Prerequisites:** lokalny Supabase i Docker, użytkownik testowy E2E, dostęp do produkcyjnej bazy i Cloudflare (operacje produkcyjne za zgodą użytkownika).
**Estimated effort:** ok. 4–5 sesji w 5 fazach; największe są fazy 1 i 3.

## Open Risks & Assumptions

- Każdy członek może zmienić wartości, które widzą wszyscy, a nie ma śladu audytowego: ograniczeniem szkód są wyłącznie limity wartości i sumy.
- Ostatni zapis wygrywa: wartość wpisana chwilę wcześniej przez kogoś innego zniknie bez ostrzeżenia.
- Ograniczenie `ingredients_nutrition_ranges` jest sprawdzone dla kcal całkowitych na zrzucie z 2026-12-10; zakresy i suma wymagają kontroli na produkcji przed `db push`.
- Zrobi się czerwony dotychczasowy test izolacji katalogu i zapis w `test-plan.md` §6.4: to zamierzona zmiana, są w planie.
- Szkice asystenta utworzone wcześniej zachowują stary tekst podsumowania.

## Success Criteria (Summary)

- W formularzu nowy składnik jest żółty, a po wpisaniu wartości i zapisie przepis ma pełne makro zgodne z rachunkiem ręcznym.
- Ze strony przepisu można uzupełnić i poprawić wartości dowolnego składnika, a makro przelicza się w przepisie, planie dnia i na dashboardzie.
- Źle wpisane wartości (kcal z ułamkiem, poza zakresem, zbyt duża suma) są odrzucane w formularzu, na serwerze i w bazie, a pełny zestaw testów i CI są zielone.
