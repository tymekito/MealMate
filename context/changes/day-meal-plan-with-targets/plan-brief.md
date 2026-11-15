# Plan dnia z celem — Plan Brief

> Full plan: `context/changes/day-meal-plan-with-targets/plan.md`

## What & Why

Slice S-03 (FR-012, FR-013, FR-014, FR-023): członek układa plan wybranego dnia z przepisów własnej biblioteki, widzi sumę kcal/B/T/W na tle celu kcal z tego dnia, przegląda minione dni i usuwa posiłki. To ogniwo między biblioteką przepisów (S-02) a listą zakupów (S-04, gwiazda przewodnia): bez planu dnia nie ma z czego liczyć zakupów.

## Starting Point

Cele kcal z historią (S-01, `getTargetForDate`) i silnik makro (F-01) działają. Biblioteka przepisów (S-02) jest zaplanowana, ale niezaimplementowana, a jej plan zostawił tej zmianie decyzję, co plan robi z usuniętym przepisem. Nie ma tabeli planu ani tras `/plan`.

## Desired End State

Pod `/plan/<data>` członek widzi dzień z paskiem „1450 / 2000 kcal”, „Zostało 550 kcal” (albo „Przekroczono o …”), „Posiłki: 2 / 4” i sumami B/T/W. Strzałkami i polem daty przechodzi do innych dni, także minionych. Na `/plan/<data>/add` wybiera przepis i porcje (co 0,5). Usuwa posiłek jednym przyciskiem. Dashboard ma kartę „Dziś” z przyciskiem „Plan dnia”. Edycja przepisu zmienia sumy wszędzie, a usunięty przepis zostaje w planie jako „przepis usunięty” z nazwą.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Ile przepisu w posiłku | Liczba porcji na posiłek, domyślnie 1, co 0,5 (0,5–20) | Obsługuje „zjem 2 porcje” i daje S-04 dokładną ilość do kupienia (odejście od zapisu PRD przy FR-012, świadome). |
| Edycja przepisu a plan | Wartości liczone na żywo z przepisu | Poprawki i dane uzupełnione w Studio działają od razu, jak w S-02; kosztem jest to, że zmieniają się też sumy minionych dni. |
| Usunięcie przepisu a plan | `on delete set null` + trigger zapamiętuje ostatnią nazwę; posiłek „przepis usunięty”, bez makro | Historia nadal mówi, co było zaplanowane, a dzień uczciwie pokazuje się jako niepełny. |
| Liczba posiłków z celu | Uporządkowana lista + licznik „Posiłki: 2 / 4” | Najprostszy model; liczba posiłków z S-01 wreszcie coś pokazuje, bez nazw pór. |
| Miniony dzień | Każdy dzień edytowalny | Jedna ścieżka kodu, można poprawić pomyłkę z wczoraj. |
| Suma vs cel | Pasek kcal + „Zostało / Przekroczono”, sumy B/T/W bez celów; bez celu link „Ustaw cel” | Czytelne jedną ręką, bez wymyślania celów makro ani tolerancji. |
| Dodawanie posiłku | Osobna strona `/plan/<data>/add` z wyszukiwarką i polem porcji, formularze `POST` | SSR bez JS, ponownie używa `listRecipes` z S-02. |
| Nawigacja | `/plan` → dziś, `/plan/<YYYY-MM-DD>`, strzałki ‹ ›, pole daty, „Dziś”; karta „Dziś” na dashboardzie | Prosty URL na dzień (przyda się S-04 i S-07); dashboard „Twój dzień” dostaje treść. |

## Scope

**In scope:**
- Tabela `meal_plan_entries` z RLS (z kontrolą własności przepisu) i trigger nazwy przy usunięciu przepisu
- Czysty moduł `meal-plan.ts` z testami i repository (`getDayPlan`, `loadPlanEntries`, `addMealToPlan`, `removeMealFromPlan`)
- Strony `/plan`, `/plan/[date]`, `/plan/[date]/add`, API dodawania i usuwania, karta „Dziś” na dashboardzie
- Ochrona trasy, `lint:ui`, smoke, stany w kitchen-sink, wdrożenie na produkcję

**Out of scope:**
- Przenoszenie posiłku między dniami (FR-025), zmiana porcji lub kolejności już dodanego posiłku
- Nazwane pory posiłków, cele B/T/W, ocena z tolerancją, widok tygodnia
- Migawka wartości przy dodaniu, blokada minionych dni, dodawanie ze strony przepisu
- Lista zakupów (S-04) i polecenie czatu (S-07); dostają tylko gotowe repository i serwis

## Architecture / Approach

Wpis planu wskazuje przepis i liczbę porcji. `getDayPlan` jednym zapytaniem PostgREST pobiera wpisy dnia z osadzonymi przepisami i liniami, równolegle cel dnia, potem katalog składników. Wartości posiłku to `summarizeRecipe(...).perServing × servings`, a suma dnia agreguje posiłki razem z brakami. Strony Astro SSR renderują prezentacyjne komponenty z `src/components/plan/` (te same w kitchen-sink). Dodawanie i usuwanie to formularze `POST`, które przekierowują z powrotem z kluczem komunikatu, a adres powrotu jest budowany tylko ze zwalidowanej daty.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Model danych planu | Migracja z RLS, checkiem porcji i triggerem nazwy; typy | Kolejność triggera `BEFORE DELETE` względem `SET NULL`; polityka insert musi sprawdzać własność przepisu |
| 2. Domena i serwisy | Typy, `meal-plan.ts` z testami, repository | Arytmetyka dat bez strefy czasowej (zmiana czasu) i zaokrąglenie kcal względem celu |
| 3. Widok dnia i usuwanie | `/plan`, `/plan/[date]`, nawigacja, pasek, usuwanie, bramki, kitchen-sink | Otwarte przekierowanie z pola `date`; czytelność stanów niepełnych na telefonie |
| 4. Dodawanie posiłku i dashboard | `/plan/[date]/add`, API dodawania, karta „Dziś”, wdrożenie | Zależność od wdrożonej migracji S-02 na produkcji |

**Prerequisites:** S-02 (`recipe-library-with-macros`) zaimplementowane, z migracją lokalnie i na produkcji, przed fazą 1 (klucz obcy i trigger na `recipes`, `summarizeRecipe`, `listRecipes`, komponenty `input`/`badge`).
**Estimated effort:** ~3–4 sesje w 4 fazach.

## Open Risks & Assumptions

- Plan zakłada kontrakt S-02 dokładnie w kształcie z jego `plan.md`. Jeśli implementacja S-02 zmieni nazwy (`summarizeRecipe`, `listRecipes`, kolumny), fazy 2–4 trzeba dopasować.
- Wartości na żywo oznaczają, że historia minionych dni zmienia się po edycji przepisu. To świadomy wybór, nie błąd.
- Dla S-04: ilość do kupienia = ilość linii × porcje posiłku / porcje przepisu; posiłki z usuniętym przepisem muszą być na liście widoczne, nie pominięte.

## Success Criteria (Summary)

- Członek układa posiłki na kilka dni do przodu i dla każdego dnia widzi sumę kcal na tle celu oraz sumy B/T/W, a braki danych są jawnie oznaczone.
- Minione dni są dostępne z ich ówczesnym celem; usunięcie przepisu nie znika posiłku z historii.
- Cały przepływ (wejście z dashboardu, dodanie, usunięcie, zmiana dnia) działa jedną ręką na telefonie i bez JS.
