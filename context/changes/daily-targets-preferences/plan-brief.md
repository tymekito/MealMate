# Dzienny cel kcal i liczba posiłków — Plan Brief

> Full plan: `context/changes/daily-targets-preferences/plan.md`

## What & Why

Budujemy wycinek S-01 (FR-006): członek ustawia dzienny cel kcal i liczbę posiłków dziennie. Sam w sobie to mały krok, ale bez niego S-03 nie pokaże sumy dnia na tle celu (FR-013) ani nie oceni minionych dni (FR-014) — a to sedno planowania diety w MealMate.

## Starting Point

W bazie nie ma żadnych preferencji członka. Są gotowe wzorce: migracje z RLS „tylko własne wiersze” (F-02), formularz `POST` → trasa → przekierowanie (logowanie), chronione strony przez `PROTECTED_ROUTES`, czysta logika z testami Vitest w `src/lib/services/` (F-01).

## Desired End State

Członek wchodzi z dashboardu na `/settings`, wpisuje np. 2000 kcal i 3 posiłki, widzi „Zapisano”, a dashboard pokazuje „Cel: 2000 kcal · 3 posiłki” (albo „Nie ustawiono dziennego celu — Ustaw cel”). Zmiana celu w środę nie zmienia celu poniedziałku — S-03 dostaje gotową funkcję „cel na dzień X”.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Historia celu | Wiersz na każdy dzień zmiany (`effective_from`); dzień porównywany z celem obowiązującym tego dnia | Zmiana celu nie przepisuje oceny minionych dni w S-03. |
| Zmiana w tym samym dniu | Nadpisuje dzisiejszy wiersz (unikalne `user_id + effective_from`) | Poprawka literówki nie tworzy sztucznej historii. |
| Brak celu | „Nie ustawiono” + link „Ustaw cel”; bez wartości domyślnych i bez wymuszania | Nie podsuwamy liczby, która wygląda na ustawioną, a nie jest. |
| Zakresy | Liczby całkowite: 800–6000 kcal, 1–8 posiłków (zod + `check` w bazie) | Obejmuje redukcję i sport, odrzuca literówki typu 200 lub 20000. |
| „Dziś” | Data w strefie `Europe/Warsaw` liczona na serwerze | UTC przesunęłoby zmianę po północy na poprzedni dzień. |
| Formularz | Strona Astro, `POST /api/preferences`, przekierowanie z `?saved` / `?error` | Ten sam wzorzec co logowanie, działa bez JS, minimum kodu. |
| UI | Chroniona `/settings` + karta celu na dashboardzie | Cel widoczny od razu; `/settings` gotowe na kolejne preferencje. |

## Scope

**In scope:**
- Migracja `daily_targets` z RLS (select/insert/update własnych, bez delete)
- Logika: walidacja, „dziś” w strefie aplikacji, wybór celu na dzień — z testami
- Trasa `/api/preferences`, strona `/settings`, karta na dashboardzie
- Wdrożenie migracji i aplikacji na produkcję

**Out of scope:**
- Cele makro, wartości domyślne, wymuszanie celu, usuwanie celu i wsteczna edycja historii
- Widok historii zmian celu, użycie liczby posiłków w logice (należy do S-03)
- Polecenie czatu do ustawiania celu, wyspa React

## Architecture / Approach

`/settings` (Astro SSR, czyta cel na dziś) → formularz `POST /api/preferences` (auth, zod, upsert od dziś w `Europe/Warsaw`) → przekierowanie z wynikiem. Dashboard czyta ten sam „cel na dziś”. Reguły (zakresy, strefa, wybór celu na dzień) żyją w `src/lib/services/daily-targets.ts`; zapis/odczyt Supabase w osobnym cienkim serwisie — S-03 użyje obu.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Model celu z historią | Tabela z RLS, typy, logika „cel na dzień X” i walidacja z testami | Liczenie „dziś” w złej strefie czasowej |
| 2. Strona ustawień i dashboard | `/api/preferences`, `/settings`, karta celu, wdrożenie | Dashboard czyta tabelę — migracja musi trafić na produkcję przed aplikacją |

**Prerequisites:** lokalny Supabase (Docker); dostęp do `supabase db push` i `npm run deploy` na końcu.
**Estimated effort:** ~1 sesja w 2 fazach.

## Open Risks & Assumptions

- Zakładamy, że wszyscy członkowie żyją w strefie `Europe/Warsaw` (rodzina w Polsce); inna strefa to zmiana jednej stałej.
- Liczba posiłków jest tylko zapisywana i pokazywana — jeśli S-03 zechce z niej korzystać (np. sloty), to jego decyzja.
- Kolejność wdrożenia: `supabase db push` przed `npm run deploy`, inaczej dashboard na produkcji zwróci błąd odczytu.

## Success Criteria (Summary)

- Członek ustawia i zmienia cel na telefonie i widzi go na dashboardzie; błędne wartości są odrzucane z czytelnym komunikatem.
- Zmiana celu obowiązuje od dziś i nie zmienia celu wcześniejszych dni.
- S-03 może pobrać cel dla dowolnego dnia jedną funkcją.
