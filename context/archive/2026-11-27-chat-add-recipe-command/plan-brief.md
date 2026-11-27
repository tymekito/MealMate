# Czat — dodaję przepis do bazy — Plan Brief

> Full plan: `context/changes/chat-add-recipe-command/plan.md`

## What & Why

Dodajemy pierwsze polecenie czatu (S-05, FR-016): członek prosi asystenta o dodanie przepisu, widzi szkic (nazwa, porcje, składniki z ilościami, kroki, kcal/B/T/W), a przepis trafia do bazy dopiero po „Zatwierdź” (FR-021 — czat nie zapisuje niczego po cichu). To pierwsza akcja na szkielecie F-02; ten sam szkic wykorzysta S-06 (przepis z linku).

## Starting Point

Szkielet F-02 działa (propozycja → szkic → zatwierdzenie → wykonanie dokładnie raz), ale rejestr akcji jest pusty, więc model nie ma żadnego narzędzia. Zapis przepisu z walidacją i makro już istnieje (S-02). Karta szkicu pokazuje dziś jedną linię tekstu, a `summarize` nie ma dostępu do bazy.

## Desired End State

Członek w `/chat` pisze „dodaj przepis: …”, dostaje kartę szkicu z pełnym podglądem i makro, zatwierdza jednym dotknięciem i widzi „Dodano przepis „…” (… kcal na porcję)”. Gdy brakuje porcji lub ilości, asystent dopytuje zamiast zgadywać.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Nieznany składnik | Szkic powstaje, składnik oznaczony „brak wartości odżywczych”, po zatwierdzeniu trafia do katalogu | Tak samo działa formularz z S-02 i decyzja F-01 (braki widoczne, nie ukrywane). | Plan (użytkownik) |
| Zawartość szkicu | Wieloliniowy tekst: składniki, kroki, makro, ostrzeżenia | Bez zmian w UI i schemacie szkiców; spełnia FR-016/US-02 i działa dla S-06. | Plan (użytkownik) |
| Po zatwierdzeniu | Sam komunikat z kcal na porcję, bez linku | Nie wymaga kolumny ani zmian `DraftCard`. | Plan (użytkownik) |
| Duplikat nazwy | Ostrzeżenie w szkicu, zapis dozwolony | Chroni przed przypadkiem, nie blokuje celowych wariantów. | Plan (użytkownik) |
| Kontrakt `summarize` | `summarize(input, ctx)` może być asynchroniczne | Podgląd musi czytać katalog i biblioteki, a `execute` już ma kontekst. | Plan |
| Schemat dla modelu | Prosty: składnik po nazwie, ilość, jednostka; limity w refinemencie | Narzędzia `strict` mogą odrzucić `minLength`/`minimum`/`format`; nigdy dotąd nie przeszły przez bramkę. | Plan |
| Braki danych | Prompt i opis narzędzia: dopytaj o porcje i ilości, nie zgaduj | Wymóg US-02: „nic nie jest zapisywane automatycznie”. | PRD |
| Dopasowanie składników | Po nazwie (bez wielkości liter), nowe tworzone przez `save_recipe` | Model nie zna identyfikatorów; `save_recipe` już to robi. | Plan |

## Scope

**In scope:**
- Akcja `add_recipe` (schemat, podgląd z makro/ostrzeżeniami, zapis, komunikat), rejestracja i reguły w prompcie
- Zmiana kontraktu `summarize` (kontekst, async) i przekazanie kontekstu w turze czatu
- Zapytanie o duplikat nazwy, testy jednostkowe i integracyjne, żywa weryfikacja i wdrożenie

**Out of scope:**
- Zdjęcie, edycja i usuwanie przepisów przez czat, edycja szkicu przed zatwierdzeniem
- Import z linku (S-06), plan dnia (S-07), lista zakupów (S-08)
- Link „Otwórz przepis”, zmiany `DraftCard`, migracje, naprawa edytowalnego `payload` szkicu (luka F-02)

## Architecture / Approach

`/chat` → `POST /api/assistant/chat` → `runAssistantTurn` (teraz z kontekstem bazy) → model wywołuje `add_recipe` → `inputSchema` waliduje (pełne limity z `recipeInputSchema`) → `summarize` czyta katalog i biblioteki i składa podgląd → szkic `pending` → „Zatwierdź” → `execute` → `saveRecipe` (atomowa funkcja SQL z S-02) → komunikat z makro.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Kontrakt akcji z dostępem do bazy | `summarize` z kontekstem i async, kontekst w turze czatu, testy | Refaktor kontraktu nie może zmienić zachowania F-02 |
| 2. Akcja `add_recipe` | Schemat, podgląd, zapis, rejestr, prompt, testy jednostkowe i integracyjne | Poprawny podgląd makro i oznaczenie nowych składników |
| 3. Weryfikacja na żywo i wdrożenie | Prawdziwy model przez bramkę, przejście w przeglądarce i z telefonu, deploy | Bramka może odrzucić schemat `strict` (mock tego nie wykryje) |

**Prerequisites:** F-02 i S-02 zrobione; klucz bramki w `.dev.vars` (jest) i na produkcji; lokalny Supabase do testów integracyjnych.
**Estimated effort:** ~2 sesje w 3 fazach.

## Open Risks & Assumptions

- Dopiero faza 3 potwierdzi, że schemat narzędzia jest przyjęty przez bramkę; jeśli nie, upraszczamy go, a walidacja zostaje w refinemencie.
- Właściciel może zmienić `payload` szkicu przez REST (luka F-02): zapisze się inny przepis niż w podglądzie. Poza zakresem, opisane w testach izolacji.
- Podgląd jest migawką z chwili propozycji; zmiana katalogu między propozycją a zatwierdzeniem może rozjechać makro (akceptowane).
- Haiku 5.5 może gorzej dopytywać o braki niż większy model; reguła jest w prompcie i opisie narzędzia, a faza 3 ją sprawdza.

## Success Criteria (Summary)

- Przepis z czatu trafia do biblioteki wyłącznie po „Zatwierdź”, a zapisany przepis ma to samo makro co szkic.
- Brak porcji lub ilości kończy się pytaniem asystenta, nie szkicem; nowe składniki i duplikat nazwy są w szkicu widoczne.
- Cały przepływ działa na produkcji z telefonu jedną ręką, a koszt tury mieści się w limicie z F-02.
