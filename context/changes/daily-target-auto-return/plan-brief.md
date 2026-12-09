# Powrót po ustawieniu celu dziennego bez klikania „Wróć” — Plan Brief

> Full plan: `context/changes/daily-target-auto-return/plan.md`

## What & Why

Po zapisaniu dziennego celu użytkownik zostaje na `/settings` i musi kliknąć „← Wróć do dashboardu”. Chcemy, żeby po „Zapisz” wracał sam, tam gdzie zaczął. To uwaga z ręcznych testów aplikacji.

## Starting Point

`POST /api/preferences` przekierowuje po zapisie na `/settings?saved=1`, gdzie widać baner „Zapisano”. Do `/settings` prowadzą trzy linki: dwa z dashboardu i jeden z sumy dnia w planie. Formularz nie wie, skąd przyszedł, a „Wróć” zawsze prowadzi na dashboard.

## Desired End State

Po poprawnym zapisie użytkownik ląduje na stronie, z której otworzył formularz (dashboard albo ten sam dzień planu) i widzi tam nową wartość celu. Po błędzie walidacji zostaje na formularzu, a kolejny poprawny zapis nadal wraca do źródła. Wejście bez parametru lub z niedozwolonym kończy się na `/dashboard`.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Dokąd wracać | Na stronę wejścia przez parametr `next` | Literalnie „wróć” dla wszystkich trzech wejść, w tym z planu. | Plan |
| Skąd wiadomo dokąd | `?next=` w linkach i ukryte pole formularza, nie `Referer` | `Referer` bywa pusty i nie da się go sprawdzić w testach integracyjnych. | Plan |
| Które ścieżki dozwolone | Tylko `/dashboard` i `/plan/<poprawna data>`, reszta → `/dashboard` | Jeden mały, testowany helper zamyka ryzyko open redirect. | Plan |
| Potwierdzenie zapisu | Brak osobnego baneru; nowa wartość celu na stronie docelowej | Zero nowych widoków i stanów do zaprojektowania i przetestowania. | Plan |
| Błąd walidacji | Zostaje na `/settings?error=…&next=…` | Poprawka na miejscu, a automatyczny powrót działa także za drugim razem. | Plan |
| Testy | Unit helpera + integracja trasy, bez E2E | Pokrywa krawędź bezpieczeństwa i realne przekierowanie istniejącą uprzężą. | Plan |
| Połknięty `catch` zapisu | Dodajemy `log.error` | Zgodnie z regułą logowania z CLAUDE.md, jedna linia w pliku, który i tak zmieniamy. | Plan |

## Scope

**In scope:**
- Helper `settingsReturnPath` z testami
- Redirect w `POST /api/preferences` (sukces i błędy) oraz `log.error` w `catch`
- Linki wejściowe, ukryte pole i link anulowania na `/settings`, usunięcie banera „Zapisano”
- Aktualizacja testów integracyjnych trasy

**Out of scope:**
- Baner „Zapisano” na stronach docelowych
- `Referer`/`history.back()`, powrót na inne strony niż dashboard i dzień planu
- Zmiana zasady „cel obowiązuje od dziś” (dzień z przeszłości nadal bez celu)
- Test E2E w przeglądarce, zmiany schematu i walidacji zakresów

## Architecture / Approach

Czysta funkcja `settingsReturnPath` zamienia dowolną wartość na jedną z dwóch dozwolonych ścieżek lub `/dashboard`. Strona `/settings` czyta `next` z adresu przez tę funkcję i wstawia do ukrytego pola formularza. Trasa zapisu czyta pole, normalizuje je tą samą funkcją i przekierowuje. Dzięki temu nawet ręcznie podmieniony formularz nie wyprowadzi użytkownika poza dwie dozwolone ścieżki.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Bezpieczna ścieżka powrotu i trasa zapisu | Helper + redirect trasy + testy unit i integracyjne; do końca fazy każdy zapis kończy na `/dashboard` | Pominięty wariant ataku w walidacji ścieżki |
| 2. Formularz i linki niosą next | Linki z `?next`, ukryte pole, usunięty baner, ręczne przejście trzech wejść | Zmiany w widokach objętych `lint:ui` |

**Prerequisites:** Brak. Lokalny Supabase dla testów integracyjnych.
**Estimated effort:** ~1–2 sesje, 2 fazy.

## Open Risks & Assumptions

- Zapis z dnia sprzed dzisiaj wraca na ten dzień, ale cel nadal go nie obejmuje (obowiązuje od dziś); to istniejące zachowanie, nie regresja.
- Ponowny zapis tej samej wartości nie daje widocznej odpowiedzi (świadoma decyzja o braku banera).
- Zakładam, że `/settings` jest linkowane tylko z trzech znalezionych miejsc; `grep` po `src/` nie pokazał innych.

## Success Criteria (Summary)

- Zapis celu z dashboardu i z dnia planu wraca na tę samą stronę bez klikania „Wróć”, a strona pokazuje nowy cel.
- Parametr `next` spoza dwóch dozwolonych ścieżek nigdy nie wyprowadza użytkownika poza `/dashboard`.
- Testy jednostkowe i integracyjne zielone, build przechodzi.
