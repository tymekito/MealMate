# Czat — tworzę listę zakupów dla wskazanych dni — Plan Brief

> Full plan: `context/changes/chat-shopping-list-command/plan.md`

## What & Why

Dodajemy drugie polecenie czatu (S-08, FR-018): członek pisze „lista zakupów na pon–śr”, widzi szkic (dni, liczba posiłków, liczba pozycji, ostrzeżenie o zastąpieniu bieżącej listy), a lista powstaje dopiero po „Zatwierdź” (FR-021 — czat nie zmienia niczego po cichu). To ten sam wynik co zaznaczanie dni w S-04, jednym poleceniem — „plan na pon–śr i lista” to sedno czatu.

## Starting Point

Szkielet F-02 i pierwsze polecenie `add_recipe` (S-05) działają: propozycja → szkic → zatwierdzenie → wykonanie dokładnie raz. Serwis `createShoppingList` i walidacja `shoppingInputSchema` z S-04 są gotowe i opisane jako wejście dla czatu. Brakuje akcji w rejestrze, a model nie zna dzisiejszej daty, więc nie przeliczy „jutro” ani „pon–śr”.

## Desired End State

Członek w `/chat` prosi o listę na wskazane dni, dostaje kartę z dniami (puste oznaczone jako pominięte), liczbą pozycji i ostrzeżeniem o zastąpieniu obecnej listy z postępem odhaczeń. Po „Zatwierdź” widzi „Utworzono listę zakupów: N pozycji na X dni”, a lista jest identyczna z formularzową. Dni poza oknem, dni bez posiłków i niejasne prośby kończą się wyjaśnieniem asystenta lub pytaniem, nie szkicem.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Zakres dat | Od dziś do dziś+13, najwyżej 14 dni; sprawdzane przy propozycji | Ten sam wynik co formularz S-04 i jasna odmowa przy pomyłce modelu w datach. | Plan (użytkownik) |
| Treść szkicu | Dni z liczbą posiłków, liczba pozycji, braki, ostrzeżenie o zastąpieniu; bez pełnej listy | Krótka karta do zatwierdzenia jedną ręką; pełna lista jest na `/shopping`. | Plan (użytkownik) |
| Dni bez posiłków | Pomijane i oznaczone w szkicu; gdy wszystkie puste — brak szkicu | Tak działa formularz S-04, a pominięcie jest widoczne przed zatwierdzeniem. | Plan (użytkownik) |
| Rozwiązywanie dat | Model rozstrzyga („jutro”, nazwa dnia = najbliższy od dziś, „przyszły tydzień” = pon–niedz); karta nazywa dni jawnie | Jedno polecenie bez dodatkowej tury; datowana karta jest sprawdzianem przy „Zatwierdź”. | Plan (użytkownik) |
| Powód odmowy | Nowy `DraftRejectedError` z `summarize`, komunikat trafia do modelu | Model przekaże członkowi dokładny powód zamiast ogólnego błędu. | Plan |
| Dzisiejsza data | W prompcie systemowym, liczona w strefie aplikacji | Bez niej „jutro” i „pon–śr” są zgadywaniem; UTC przesunęłoby dzień po północy w Polsce. | Plan |
| Wspólny kod z formularzem | `buildShoppingDraft` wydzielone z `createShoppingList` | Podgląd i zapis liczą z tego samego kodu, więc lista z czatu = lista z formularza. | Plan |

## Scope

**In scope:**
- Akcja `create_shopping_list` (schemat dat, okno, podgląd, wykonanie, komunikat), rejestr i reguły dat w prompcie
- `DraftRejectedError` i dzisiejsza data w prompcie, wydzielenie `buildShoppingDraft`
- Testy jednostkowe i integracyjne, żywa weryfikacja i wdrożenie

**Out of scope:**
- Dni poza oknem, pełna lista w szkicu, edycja szkicu, ręczne pozycje i wiele list
- Link „Otwórz listę”, zmiany `DraftCard`, migracje, naprawa edytowalnego `payload` szkicu (luka F-02)
- Dodatkowa tura modelu na potwierdzanie dat, prompt caching

## Architecture / Approach

`/chat` → `POST /api/assistant/chat` (prompt z dzisiejszą datą) → model wywołuje `create_shopping_list` z datami → `inputSchema` waliduje przez `shoppingInputSchema` → `summarize` sprawdza okno, buduje szkic listy z planu (`buildShoppingDraft`), czyta bieżącą listę i składa podgląd → szkic `pending` → „Zatwierdź” → `execute` → `createShoppingList` (atomowe `replace_shopping_list` z S-04) → komunikat.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Kontrakt błędów i data w prompcie | `DraftRejectedError`, dzisiejsza data w prompcie, testy | Refaktor nie może zmienić zachowania `add_recipe` ani F-02 |
| 2. Akcja `create_shopping_list` | Schemat, okno dat, podgląd, wykonanie, rejestr, testy unit + integration | Podgląd musi zgadzać się z zapisaną listą |
| 3. Weryfikacja na żywo i wdrożenie | Prawdziwy model przez bramkę, przeglądarka, produkcja | Bramka może odrzucić schemat `strict`; model może źle rozwiązać daty |

**Prerequisites:** F-02, S-04 i S-05 zrobione; klucz bramki w `.dev.vars` i na produkcji; lokalny Supabase do testów integracyjnych.
**Estimated effort:** ~2 sesje w 3 fazach.

## Open Risks & Assumptions

- Dopiero faza 3 potwierdzi, że schemat narzędzia jest przyjęty przez bramkę i że Haiku 5.5 poprawnie rozwiązuje „pon–śr”, „weekend” i „przyszły tydzień”; w razie pomyłek doprecyzowujemy opis narzędzia i prompt.
- Podgląd jest migawką z chwili propozycji, a zatwierdzenie buduje listę z aktualnego planu; zmiana planu pomiędzy nimi może rozjechać liczbę pozycji (akceptowane, jak w S-05).
- Okno dat sprawdza tylko propozycja; szkic zatwierdzony po północy nie kończy się błędem.
- Właściciel może zmienić `payload` szkicu przez REST (luka F-02) — poza zakresem.

## Success Criteria (Summary)

- Lista z czatu powstaje wyłącznie po „Zatwierdź” i jest identyczna z listą z formularza dla tych samych dni.
- Szkic jawnie pokazuje dni, pominięte dni i zastąpienie bieżącej listy; dni poza oknem, puste dni i niejasne prośby nie tworzą szkicu.
- Cały przepływ działa na produkcji z telefonu jedną ręką, a koszt tury mieści się w limicie z F-02.
