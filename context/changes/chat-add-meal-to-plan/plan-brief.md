# Czat — dodaję danie do planu dnia — Plan Brief

> Full plan: `context/changes/chat-add-meal-to-plan/plan.md`

## What & Why

Dodajemy trzecie polecenie czatu (S-07, FR-017): członek pisze „dodaj owsiankę na jutro” albo „owsianka na jutro, kurczak na pojutrze”, widzi szkic (posiłki z kcal i suma dnia na tle celu), a posiłki trafiają do planu dopiero po „Zatwierdź” (FR-021 — czat nie zmienia niczego po cichu). Przy niejednoznacznej nazwie asystent dopytuje, o który przepis chodzi, zamiast zgadywać. To drugi, obok listy zakupów, element ścieżki z US-01 („planuję 3 dni i dostaję listę”) wykonywany czatem.

## Starting Point

Szkielet F-02 i dwa polecenia (`add_recipe`, `create_shopping_list`) działają: propozycja → szkic → zatwierdzenie → wykonanie dokładnie raz, a `DraftRejectedError` przekazuje modelowi powód odmowy. Zapis posiłku (`addMealToPlan`), walidacja dnia i porcji oraz obliczenia dnia (`summarizeDay`, `kcalProgress`) są gotowe, ale brakuje dopasowania nazwy do przepisu, listy nazw przepisów, atomowego zapisu wielu posiłków i akcji w rejestrze.

## Desired End State

Członek w `/chat` prosi o posiłek (jeden lub kilka), dostaje kartę z dniem, przepisem, porcjami, kcal i sumą dnia po dodaniu („1450 z 2000 kcal”), zatwierdza jednym dotknięciem i widzi „Dodano do planu …”. Gdy nazwa pasuje do kilku przepisów, asystent wypisuje je i pyta; gdy nie pasuje do żadnego, mówi to wprost; gdy brakuje dnia, pyta o dzień. Bez porcji karta pokazuje „1 porcja”.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Dopasowanie nazwy | Akcja szuka po frazie: dokładna nazwa wygrywa, jedno trafienie częściowe przechodzi, wiele → odmowa z listą nazw, zero → „nie ma takiego przepisu” | Bez dodatkowego odczytu na każdą wiadomość; dopytanie działa na istniejącym `DraftRejectedError`. | Plan (użytkownik) |
| Kilka posiłków | Jedna karta, lista `{przepis, dzień, porcje?}` (do 21), jedno zatwierdzenie, atomowy zapis | „Plan na pon–śr” ma być jednym poleceniem i jednym dotknięciem (US-01). | Plan (użytkownik) |
| Porcje | Brak = 1, widoczne na karcie | Jak domyślna wartość formularza; jedna wiadomość do szkicu. | Plan (użytkownik) |
| Dni | Każdy poprawny dzień (jak formularz); brak dnia = pytanie | Bez reguł zegara i bez zgadywania dnia (FR-017). | Plan (użytkownik) |
| Zawartość szkicu | Posiłki z kcal, suma dnia na tle celu po dodaniu, ostrzeżenie o duplikacie | Członek widzi wpływ na dzień przed zatwierdzeniem (FR-013, US-01). | Plan (użytkownik) |
| Liczba zapytań | Jedna lista nazw dopasowana w TS, jedno zapytanie o składniki, plan i cele dla wielu dni naraz | Koszt nie rośnie z liczbą posiłków (zamiast `getDayPlan` na każdy dzień). | Plan |
| Payload i zatwierdzenie | Szkic trzyma nazwy, `execute` ustala przepisy ponownie | Payload musi być idempotentny, a model nie zna identyfikatorów. | Plan |
| Pory posiłków | Poza zakresem; „na obiad” jest pomijane | Plan ich nie ma, bez zmian w schemacie. | Plan |

## Scope

**In scope:**
- Akcja `add_meal_to_plan` (schemat, dopasowanie, podgląd z sumą dnia, zapis, komunikat), rejestr i reguły w prompcie (wspólne reguły dat)
- `matchRecipeName` oraz funkcje repozytorium: nazwy przepisów, przepisy ze składnikami, cele, atomowe `addMealsToPlan`
- Testy jednostkowe i integracyjne, żywa weryfikacja i wdrożenie

**Out of scope:**
- Usuwanie i przenoszenie posiłków przez czat, zmiana porcji istniejącego posiłku, pory posiłków
- Dopasowanie rozmyte (literówki, odmiana), lista przepisów w prompcie
- Edycja szkicu, zmiany `DraftCard`, migracje, RLS, naprawa edytowalnego `payload` szkicu (luka F-02)

## Architecture / Approach

`/chat` → `POST /api/assistant/chat` → model wywołuje `add_meal_to_plan` → `inputSchema` waliduje (reguły formularza) → `summarize` ustala przepisy (`listRecipeNames` + `matchRecipeName`), czyta składniki, plan dni i cele jednym zestawem zapytań, liczy nowe posiłki i sumy dni tym samym kodem co `/plan` → szkic `pending` (albo `DraftRejectedError` z listą kandydatów, który model zamienia w pytanie) → „Zatwierdź” → `execute` ustala przepisy ponownie → `addMealsToPlan` (jeden `insert`, RLS pilnuje własności przepisów) → komunikat.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Dane i dopasowanie nazw | `matchRecipeName`, `listRecipeNames`, `loadRecipesForPlan`, `listTargets`, `addMealsToPlan`, testy unit + integration | Reguła dopasowania nazwy (równość wygrywa, duplikaty, polskie litery) |
| 2. Akcja `add_meal_to_plan` | Schemat, podgląd z sumą dnia, wykonanie, rejestr, prompt, testy unit + integration | Podgląd musi zgadzać się z tym, co zapisze plan i pokaże `/plan` |
| 3. Weryfikacja na żywo i wdrożenie | Prawdziwy model przez bramkę, przeglądarka, telefon, deploy | Model może podać nazwę w złej odmianie albo nie dopytać; bramka może odrzucić schemat `strict` |

**Prerequisites:** F-02, S-02, S-03 zrobione; klucz bramki w `.dev.vars` i na produkcji; lokalny Supabase do testów integracyjnych.
**Estimated effort:** ~2–3 sesje w 3 fazach.

## Open Risks & Assumptions

- Dopiero faza 3 potwierdzi, że Haiku 5.5 podaje nazwy przepisów w mianowniku i dopytuje po odmowie; w razie pomyłek doprecyzowujemy opis narzędzia i prompt (lista nazw w prompcie jest odłożonym wariantem).
- Podgląd jest migawką, a `execute` ustala przepisy ponownie: zmiana biblioteki między propozycją a zatwierdzeniem kończy się polskim błędem na karcie.
- Dopasowanie nie toleruje literówek ani braku polskich znaków; nietrafienie kończy się odmową i pytaniem.
- Każdy poprawny dzień jest dozwolony, więc błąd modelu w dacie (np. zły rok) widać dopiero na karcie z dniem tygodnia i datą.
- Właściciel może zmienić `payload` szkicu przez REST (luka F-02) — poza zakresem.

## Success Criteria (Summary)

- Posiłki z czatu trafiają do planu wyłącznie po „Zatwierdź”, a plan pokazuje to samo kcal i tę samą sumę dnia co szkic.
- Niejednoznaczna lub nieznana nazwa oraz brak dnia kończą się pytaniem asystenta, nie szkicem; kilka posiłków w jednym poleceniu to jedna karta i jedno zatwierdzenie.
- Cały przepływ działa na produkcji z telefonu jedną ręką, a koszt tury mieści się w limicie z F-02.
