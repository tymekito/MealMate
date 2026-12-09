# Czat — tworzę przepis z linku — Plan Brief

> Full plan: `context/changes/chat-recipe-from-link/plan.md`

## What & Why

Dodajemy czwarte polecenie czatu (S-06, FR-019, US-02): członek wkleja link do strony z przepisem, asystent pobiera stronę, odczytuje przepis i pokazuje szkic (nazwa, porcje, składniki z ilościami, kroki, kcal/B/T/W, źródło), a przepis trafia do bazy dopiero po „Zatwierdź” (FR-021). Strona bez przepisu albo brak porcji i ilości kończy się komunikatem i dopytaniem, bez zapisu. To jedyne polecenie, które dotyka cudzych stron, więc plan stawia bezpieczeństwo i koszt na równi z funkcją.

## Starting Point

Szkic przepisu działa od S-05 (`add_recipe`: walidacja, makro, zapis), a roadmapa przewidziała, że S-06 „dokłada tylko pobranie i odczyt strony”. Brakuje trzech rzeczy: pętla czatu zna tylko narzędzia ze szkicem (nie ma narzędzia, które zwraca modelowi dane), aplikacja nigdy nie pobierała cudzych stron, a limit 3 wywołań modelu na turę jest zużyty przez samą ścieżkę „odczyt → przepis → odpowiedź”.

## Desired End State

Członek wkleja link i dostaje kartę szkicu z wierszem „Źródło: <link>”, zatwierdza i widzi przepis w bibliotece z tym samym makro. Zestawienie kilku przepisów kończy się pytaniem, który dodać; strona bez przepisu, zablokowana albo adres lokalny dają jasny komunikat bez szkicu; brak porcji lub ilości kończy się pytaniem.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Architektura | Nowe narzędzie tylko do odczytu `read_recipe_page` zwraca stronę modelowi; model proponuje przepis istniejącym `add_recipe` | Reużywa walidację, makro i podgląd z S-05; zapis nadal tylko po zatwierdzeniu. | Plan |
| Treść strony dla modelu | Dane strukturalne schema.org, a bez nich przycięty tekst (okno od „Składniki”, do 8000 znaków) | Mały, czysty wejściowy przepis na większości stron i działanie na blogach bez znaczników. | Plan (użytkownik) |
| Źródło przepisu | Wiersz „Źródło: <link>” dopisany do kroków przez opcjonalne pole `source` | Bez migracji i zmian w UI, a pochodzenie widać na szkicu i w przepisie. | Plan (użytkownik) |
| Kilka przepisów na stronie | Narzędzie wypisuje je numerami, asystent pyta, po wyborze czyta wskazany (`choice`) | Nie dodaje przepisu, którego członek nie miał na myśli. | Plan (użytkownik) |
| Które strony | Każda publiczna `http(s)` wpisana przez członka; kontrola adresu przy każdym przekierowaniu, limity czasu i rozmiaru | PRD chce „linku do strony”; ochrona przed nadużyciem przy otwartej rejestracji bez listy domen. | Plan (użytkownik) |
| Adresy tylko od członka | Narzędzie pobiera wyłącznie adresy z wiadomości członka | Odcina wyciek danych przez instrukcje wstrzyknięte na stronie. | Plan |
| Limit wywołań modelu | Z 3 na 4 na turę | Odczyt, `add_recipe`, odpowiedź i zapas na jedno ponowienie. | Plan |
| Język | Nazwy składników i kroki po polsku | Katalog składników jest polski; angielskie nazwy zaśmiecałyby katalog. | Plan |

## Scope

**In scope:**
- `AssistantReadTool` w pętli czatu, narzędzie `read_recipe_page`, moduły adresu, pobierania i odczytu strony
- Pole `source` w `add_recipe`, reguły procedury w prompcie
- Testy jednostkowe (z atrapą `fetch`) i integracyjne, żywa weryfikacja z pomiarem CPU, wdrożenie

**Out of scope:**
- Instagram i Facebook (FR-020), przeglądarka bezgłowa, JavaScript strony, logowanie, płatne ściany
- Obrazy, wartości odżywcze ze strony, lista dozwolonych domen, kolumna źródła i migracja
- Edycja szkicu, zmiany `DraftCard`, RLS, naprawa edytowalnego `payload` szkicu (luka F-02)

## Architecture / Approach

`/chat` → model widzi link → `read_recipe_page` (adres musi być wpisany przez członka; `checkFetchableUrl` → `fetchPage` z limitem 8 s, 600 KB i 3 przekierowań → `extractPageRecipes` / `extractPageText` → `describePageForModel`) → wynik wraca modelowi jako dane strony → model wywołuje `add_recipe` z polskimi nazwami, ilościami i `source` → szkic `pending` → „Zatwierdź” → `saveRecipe`. Odczyt jest czystym kodem TS bez zależności, więc działa w testach Node i na Workers.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Bezpieczne pobieranie i odczyt strony | Kontrola adresu, pobieranie z limitami, odczyt `ld+json` i tekstu, format dla modelu, testy | Poprawność kontroli adresu (zapisy IP, przekierowania) i odczytu różnych układów stron |
| 2. Narzędzie odczytu w pętli i `add_recipe` ze źródłem | `AssistantReadTool`, `read_recipe_page`, pole `source`, prompt, limit 4, testy unit + integration | Pętla czatu zmienia się dla wszystkich poleceń; szczelność schematu `strict` |
| 3. Weryfikacja na żywo i wdrożenie | Prawdziwe strony i model, pomiar CPU, deploy | Strony różnią się od atrap; model może źle tłumaczyć, nie dopytać; CPU na Workers |

**Prerequisites:** F-02, S-02 zrobione; klucz bramki w `.dev.vars` i na produkcji; lokalny Supabase do testów integracyjnych; dostęp do internetu do ręcznych testów.
**Estimated effort:** ~3 sesje w 3 fazach.

## Open Risks & Assumptions

- Jakość odczytu stron jest nierówna (zaakceptowana w PRD): niektóre strony blokują boty, wymagają JavaScriptu albo mają przepis w nietypowym znaczniku; takie linki dostają komunikat, a faza 3 sprawdzi realne strony.
- Limit CPU na Workers (10 ms na wywołanie w darmowym planie, według `infrastructure.md`) może być wąski dla dużej strony; rozmiar jest ograniczony do 600 KB, a faza 3 mierzy czas na produkcji i w razie potrzeby obniża limit.
- Treść strony może zawierać wstrzyknięte instrukcje; obrona to adresy tylko od członka, oznaczenie treści jako danych i szkic z zatwierdzeniem, ale model nadal może źle odczytać przepis, więc karta musi być czytana przed „Zatwierdź”.
- Tekst strony trafia do historii odsyłanej przy kolejnych wiadomościach (kilka tysięcy tokenów); przy limicie 9 USD/mies. to pomijalne, ale faza 3 zapisuje koszt tury.
- Właściciel może zmienić `payload` szkicu przez REST (luka F-02) — poza zakresem.

## Success Criteria (Summary)

- Przepis z linku trafia do biblioteki wyłącznie po „Zatwierdź”, z wierszem źródła i tym samym makro co w szkicu.
- Strona bez przepisu, zestawienie kilku przepisów, brak porcji lub ilości i niebezpieczne adresy kończą się komunikatem albo pytaniem asystenta, nie szkicem ani pobraniem.
- Cały przepływ działa na produkcji z telefonu jedną ręką, czas CPU i koszt tury mieszczą się w limitach.
