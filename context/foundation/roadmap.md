---
project: "MealMate"
version: 1
status: draft
created: 2026-11-03
updated: 2026-12-18
prd_version: 1
main_goal: low-complexity
top_blocker: decisions
milestone_id: mvp-manual-and-chat-flows
milestone_seq: 1
milestone_status: done
---

# Roadmap: MealMate

> Derived from `context/foundation/prd.md` (v1) + auto-researched codebase baseline.
> Edit-in-place; the next milestone continues this file. Archive only when an independent roadmap replaces it.
> Slices below are listed in dependency order. The "At a glance" table is the index.

## Milestone

**M-1: MVP — ręczny rdzeń i skróty czatowe** — Status: done

- **Intent:** Dostarczyć kompletny, widoczny dla użytkownika przepływ MealMate — od biblioteki przepisów, przez plan dnia, po listę zakupów — zarówno ręcznie, jak i przez czat — tak aby rodzina mogła faktycznie zrezygnować z płatnych aplikacji.
- **Source materials:** `context/foundation/prd.md` (v1)
- **Done when:** every F-NN and S-NN below is `done`.
- **Scope anchors:** FR-006, FR-007, FR-008, FR-009, FR-012, FR-013, FR-014, FR-015, FR-016, FR-017, FR-018, FR-019, FR-021, FR-022, FR-023, FR-024 (wszystkie must-have z PRD poza FR-001/FR-002, już spełnionymi przez istniejący baseline auth — zob. `## Baseline`); US-01, US-02.

## Vision recap

Przy komponowaniu diety na kilka dni brakuje pomysłów na posiłki, a po ułożeniu planu trzeba ręcznie wyliczyć, co i ile kupić. MealMate ma zastąpić płatne aplikacje (Centrum Respo, Luncher) i rozproszone notatki jedną aplikacją: biblioteką przepisów, planem dnia z celem kcal oraz listą zakupów generowaną automatycznie z zaplanowanych posiłków — ręcznie albo przez czat.

## North star

**S-04: Członek zaznacza dni i dostaje listę zakupów z planu** — najmniejszy kompletny przepływ, którego udane dostarczenie dowodzi, że rodzina może faktycznie zrezygnować z płatnej aplikacji (Primary Success Criterion PRD).

> Gwiazda przewodnia (ang. *north star*) oznacza tu: najmniejszy kompletny przepływ widoczny dla użytkownika, którego dostarczenie dowodzi głównej hipotezy produktu — umieszczony tak wcześnie, jak pozwalają na to Prerequisites, bo cała reszta ma znaczenie tylko wtedy, gdy ten przepływ działa.

## At a glance

| ID   | Change ID                          | Outcome (user can …)                                           | Prerequisites | PRD refs                              | Status   |
| ---- | ----------------------------------- | ---------------------------------------------------------------- | -------------- | -------------------------------------- | -------- |
| F-01 | unit-and-nutrition-conversion-engine | (foundation) silnik przeliczeń jednostek i wartości odżywczych   | —              | FR-008, FR-015                         | done     |
| F-02 | chat-assistant-scaffold              | (foundation) szkielet asystenta czatu + szkic do zatwierdzenia  | —              | FR-021                                 | done |
| S-01 | daily-targets-preferences            | ustawić dzienny cel kcal i liczbę posiłków dziennie               | —              | FR-006                                 | done |
| S-02 | recipe-library-with-macros           | dodać/edytować/usunąć przepis i zobaczyć wyliczone kcal/B/T/W    | F-01           | FR-007, FR-008, FR-009, FR-022         | done |
| S-03 | day-meal-plan-with-targets           | dodać posiłki do planu dnia i widzieć sumę vs cel, w tym historię | S-01, S-02     | FR-012, FR-013, FR-014, FR-023         | done |
| S-04 | shopping-list-from-plan              | zaznaczyć dni i dostać listę zakupów, odhaczać pozycje            | S-03, F-01     | FR-015, FR-024, US-01                  | done |
| S-05 | chat-add-recipe-command              | poleceniem w czacie dodać przepis do bazy (po zatwierdzeniu)      | F-02, S-02     | FR-016, FR-021                         | done     |
| S-06 | chat-recipe-from-link                | w czacie utworzyć przepis z wklejonego linku (po zatwierdzeniu)   | F-02, S-02     | FR-019, FR-021, US-02                  | done |
| S-07 | chat-add-meal-to-plan                | poleceniem w czacie dodać danie do planu dnia                     | F-02, S-03     | FR-017, FR-021                         | done |
| S-08 | chat-shopping-list-command           | poleceniem w czacie utworzyć listę zakupów dla wskazanych dni     | F-02, S-04     | FR-018                                 | done |

## Streams

Pomoc nawigacyjna — grupuje elementy wzdłuż wspólnego łańcucha Prerequisites. Kanoniczna kolejność nadal wynika z grafu zależności poniżej (`## Foundations` + `## Slices`); ta tabela to zaproponowana kolejność czytania wzdłuż równoległych ścieżek.

| Stream | Theme                        | Chain                                      | Note                                                                                   |
| ------ | ----------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| A      | Rdzeń: przepisy → plan → lista | `F-01` → `S-02` → `S-03` → `S-04`           | Gwiazda przewodnia `S-04` kończy ten strumień; dołącza do niego `S-01` przy `S-03`.      |
| B      | Skróty czatowe                | `F-02` → `S-05`, `S-06`, `S-07`, `S-08`      | Każde polecenie czatu zależy też od odpowiedniego wycinka ze strumienia A (np. `S-07` od `S-03`). |
| C      | Preferencje                   | `S-01`                                     | Samodzielny wycinek bez fundamentu-prerekwizytu; dołącza do strumienia A przy `S-03`.   |

## Baseline

Co już jest na miejscu w kodzie na dzień `2026-11-03` (zbadane automatycznie + potwierdzone przez użytkownika).
Foundations poniżej zakładają, że to już istnieje i NIE budują tego od nowa.

- **Frontend:** partial — szkielet Astro 7 + React 19 (strony auth, pusty dashboard: `src/pages/dashboard.astro`); brak UI dla przepisów/planu/listy zakupów/czatu.
- **Backend / API:** partial — tylko trasy auth (`src/pages/api/auth/{signin,signup,signout}.ts`); brak endpointów domenowych.
- **Data:** absent — brak `supabase/migrations/`; brak schematu przepisów, składników, planu dnia i listy zakupów.
- **Auth:** present — `src/lib/supabase.ts` + `src/middleware.ts` + strony `src/pages/auth/*`; pokrywa must-have FR-001 i FR-002 — już spełnione, poza zakresem tej mapy drogowej.
- **Deploy / infra:** present — Worker `meal-mate` wdrożony i zweryfikowany end-to-end (`context/deployment/deploy-plan.md`, status `deployed-verified`).
- **Observability:** absent — brak biblioteki logowania/monitoringu w zależnościach.

## Foundations

### F-01: Silnik przeliczeń jednostek i wartości odżywczych

- **Outcome:** (foundation) Ustalony jest wspólny silnik przeliczeń oparty na danych w bazie: przeliczniki sztuk i miar domowych (jajko, łyżka, łyżeczka) na gramy oraz wartości odżywcze na gram składnika są odczytywane z bazy — gotowe do użycia przez wyliczenia kcal/B/T/W i listę zakupów.
- **Change ID:** unit-and-nutrition-conversion-engine
- **PRD refs:** FR-008, FR-015
- **Unlocks:** S-02 (wyliczenia kcal/B/T/W), S-04 (poprawna lista zakupów — gwiazda przewodnia)
- **Prerequisites:** —
- **Parallel with:** F-02, S-01
- **Blockers:** —
- **Unknowns:**
  - Co, gdy składnika nie ma w bazie wartości odżywczych lub przeliczników (np. ostrzeżenie przy przepisie / pozycji listy) — Owner: użytkownik. Block: no. (reszta PRD Open Question 8)
- **Decisions:** Źródło wartości odżywczych (PRD Open Question 3) i przeliczników na gramy (PRD Open Question 8) — dane w bazie, wpisywane ręcznie przez użytkownika podczas testów; bez zewnętrznego API (rozstrzygnięte 2026-11-03). Wyjątek (2026-12-18, zmiana `ai-recipe-ingredient-macros`): asystent czatu szuka przybliżonych wartości odżywczych składników bez wartości przez wyszukiwanie w sieci bramki modelu (ok. 0,01 USD za wyszukiwanie, w budżecie asystenta); wartości są oznaczone jako przybliżone na karcie szkicu i edytowalne na stronie przepisu.
- **Risk:** Dane wpisywane ręcznie oznaczają, że wyliczenia są tak dobre jak zawartość tabel — przy pustej lub niepełnej bazie kcal i sumy na liście zakupów będą niepełne, co zagraża guardrailowi „nic nie brakuje, nic nie jest zdublowane”; brakujący składnik musi być widoczny, nie cicho pomijany.
- **Status:** done

### F-02: Szkielet asystenta czatu

- **Outcome:** (foundation) Istnieje wspólny szkielet: endpoint czatu wywołujący model AI oraz mechanizm „szkic do zatwierdzenia” (draft/approve) używany przez każde polecenie czatu, zanim cokolwiek trafi do bazy lub planu.
- **Change ID:** chat-assistant-scaffold
- **PRD refs:** FR-021
- **Unlocks:** S-05, S-06, S-07, S-08 (wszystkie polecenia czatu)
- **Prerequisites:** —
- **Parallel with:** F-01, S-01, S-02, S-03, S-04
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Każde polecenie czatu musi przechodzić przez ten sam mechanizm zatwierdzania (guardrail „czat nie dodaje po cichu”); zbudowanie go raz, zamiast cztery razy osobno, zapobiega rozjazdowi zachowania między poleceniami. Koszt wywołań modelu wymaga obserwacji pod kątem limitu 10 USD/mies. (PRD NFR) już od pierwszego polecenia.
- **Status:** done

## Slices

### S-01: Ustawiam dzienny cel kcal i liczbę posiłków

- **Outcome:** Członek ustawia dzienny cel kcal i liczbę posiłków dziennie.
- **Change ID:** daily-targets-preferences
- **PRD refs:** FR-006
- **Prerequisites:** —
- **Parallel with:** F-01, F-02, S-02, S-05, S-06
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Najmniejszy możliwy wycinek — bez zależności — ale jego wartość ujawnia się dopiero w S-03 (suma dnia na tle celu); sekwencjonowany wcześnie, bo nic go nie blokuje, a odblokowuje czytelność S-03.
- **Status:** done

### S-02: Biblioteka przepisów z wyliczonymi makro

- **Outcome:** Członek dodaje, edytuje i usuwa własne przepisy formularzem (składniki z ilościami, kroki, opcjonalnie zdjęcie), widzi wyliczone kcal/B/T/W i przeszukuje własną bazę.
- **Change ID:** recipe-library-with-macros
- **PRD refs:** FR-007, FR-008, FR-009, FR-022
- **Prerequisites:** F-01
- **Parallel with:** F-02, S-01
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Zależny od silnika przeliczeń (F-01) do poprawnego wyliczenia kcal/B/T/W; bez niego wartości odżywcze byłyby zgadywane.
- **Status:** done

### S-03: Plan dnia z celem

- **Outcome:** Członek dodaje posiłki z biblioteki do planu wybranego dnia, widzi sumę kcal/B/T/W dnia na tle celu, przegląda plany z minionych dni i usuwa posiłek z planu.
- **Change ID:** day-meal-plan-with-targets
- **PRD refs:** FR-012, FR-013, FR-014, FR-023
- **Prerequisites:** S-01, S-02
- **Parallel with:** F-02, S-05, S-06
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Potrzebuje jednocześnie ustawionego celu (S-01) i istniejących przepisów (S-02); dane historyczne (FR-014) narastają naturalnie wraz z użyciem, nie wymagają osobnego zasilenia.
- **Status:** done

### S-04: Lista zakupów z planu

- **Outcome:** Członek zaznacza dni, dostaje listę zakupów z łącznymi ilościami w gramach (obok miary domowej) ze wszystkich posiłków tych dni i odhacza kupione pozycje.
- **Change ID:** shopping-list-from-plan
- **PRD refs:** FR-015, FR-024, US-01
- **Prerequisites:** S-03, F-01
- **Parallel with:** F-02, S-05, S-06, S-07
- **Blockers:** —
- **Unknowns:** —
- **Risk:** To jest gwiazda przewodnia — najbardziej ryzykowna matematyka produktu (sumowanie składników w różnych jednostkach, bez duplikatów i braków); wymaga gotowego planu dnia (S-03) i silnika przeliczeń (F-01), więc nie może ruszyć przed nimi.
- **Status:** done

### S-05: Czat — dodaję przepis do bazy

- **Outcome:** Członek poleceniem w czacie dodaje przepis do bazy; przepis trafia do bazy dopiero po zatwierdzeniu szkicu.
- **Change ID:** chat-add-recipe-command
- **PRD refs:** FR-016, FR-021
- **Prerequisites:** F-02, S-02
- **Parallel with:** S-01, S-03, S-04, S-06, S-07, S-08
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Częściowo dubluje formularz z S-02, ale to zamierzone (ta sama baza, inny sposób wprowadzania); korzysta z tego samego szkicu do zatwierdzenia co S-06.
- **Status:** done

### S-06: Czat — tworzę przepis z linku

- **Outcome:** Członek wkleja link do strony z przepisem w czacie i prosi o dodanie; asystent pokazuje szkic (nazwa, składniki, kroki, kcal/B/T/W) do zatwierdzenia; strona bez przepisu lub brakujące ilości → komunikat, nic nie jest zapisywane automatycznie.
- **Change ID:** chat-recipe-from-link
- **PRD refs:** FR-019, FR-021, US-02
- **Prerequisites:** F-02, S-02
- **Parallel with:** S-01, S-03, S-04, S-05, S-07, S-08
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Czytelność stron źródłowych jest nierówna (różne układy przepisów w sieci); ryzyko dotyczy jakości parsowania, nie architektury — zaakceptowane w PRD bez kontrargumentu.
- **Status:** done

### S-07: Czat — dodaję danie do planu dnia

- **Outcome:** Członek poleceniem w czacie dodaje danie do planu dnia; przy niejednoznacznej nazwie asystent dopytuje, o które danie chodzi, zamiast zgadywać.
- **Change ID:** chat-add-meal-to-plan
- **PRD refs:** FR-017, FR-021
- **Prerequisites:** F-02, S-03
- **Parallel with:** S-04, S-05, S-06, S-08
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Wymaga dopasowania nazwy dania do konkretnego przepisu w bazie; niejednoznaczność jest świadomie rozwiązywana dopytaniem, nie zgadywaniem (PRD FR-017).
- **Status:** done

### S-08: Czat — tworzę listę zakupów dla wskazanych dni

- **Outcome:** Członek poleceniem w czacie tworzy listę zakupów dla wskazanych dni — ten sam wynik co ręczne zaznaczenie dni w S-04, jednym poleceniem.
- **Change ID:** chat-shopping-list-command
- **PRD refs:** FR-018
- **Prerequisites:** F-02, S-04
- **Parallel with:** S-05, S-06, S-07
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Czysta nakładka komunikacyjna na S-04 — żadnej nowej logiki liczenia, tylko inne wejście (polecenie zamiast zaznaczenia); ryzyko niskie.
- **Status:** done

## Backlog Handoff

| Roadmap ID | Change ID                            | Issue                                                    | Suggested issue title                                   | Ready for `/10x-plan` | Notes                                              |
| ---------- | ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------- | --------------------- | -------------------------------------------------- |
| F-01       | unit-and-nutrition-conversion-engine | [#1](https://github.com/tymekito/MealMate/issues/1)      | Build unit & nutrition conversion engine                | done                  | Zrobione — `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/`; issue zamknięte. |
| F-02       | chat-assistant-scaffold              | [#2](https://github.com/tymekito/MealMate/issues/2)      | Build chat assistant scaffold + draft/approve mechanism | done                  | Zrobione — `context/archive/2026-11-11-chat-assistant-scaffold/`; issue zamknięte. |
| S-01       | daily-targets-preferences            | [#3](https://github.com/tymekito/MealMate/issues/3)      | Let member set daily kcal target & meal count           | done                  | Zrobione — `context/archive/2026-11-11-daily-targets-preferences/`; issue zamknięte. |
| S-02       | recipe-library-with-macros           | [#4](https://github.com/tymekito/MealMate/issues/4)      | Build recipe library with computed macros               | done                  | Zrobione — `context/archive/2026-11-15-recipe-library-with-macros/`; issue zamknięte. |
| S-03       | day-meal-plan-with-targets           | [#5](https://github.com/tymekito/MealMate/issues/5)      | Build day meal plan with target comparison              | done                  | Zrobione — `context/archive/2026-11-15-day-meal-plan-with-targets/`; issue zamknięte. |
| S-04       | shopping-list-from-plan              | [#6](https://github.com/tymekito/MealMate/issues/6)      | Generate shopping list from selected days (north star)  | done                  | Zrobione — `context/archive/2026-11-15-shopping-list-from-plan/`; issue zamknięte. |
| S-05       | chat-add-recipe-command              | [#7](https://github.com/tymekito/MealMate/issues/7)      | Add chat command: add recipe to library                 | done                  | Zrobione — `context/archive/2026-11-27-chat-add-recipe-command/`; issue #7 nadal otwarte (do zamknięcia). |
| S-06       | chat-recipe-from-link                | [#8](https://github.com/tymekito/MealMate/issues/8)      | Add chat command: create recipe from link               | done                  | Zrobione — `context/archive/2026-11-28-chat-recipe-from-link/`; issue #8 do zamknięcia. |
| S-07       | chat-add-meal-to-plan                | [#9](https://github.com/tymekito/MealMate/issues/9)      | Add chat command: add meal to day plan                  | done                  | Zrobione — `context/archive/2026-11-28-chat-add-meal-to-plan/`; issue #9 do zamknięcia. |
| S-08       | chat-shopping-list-command           | [#10](https://github.com/tymekito/MealMate/issues/10)    | Add chat command: generate shopping list for days       | done                  | Zrobione — `context/archive/2026-11-27-chat-shopping-list-command/`; issue zamknięte. |

Issues live in the private repo `tymekito/MealMate` (labels `foundation` / `slice` / `north-star`; prerequisites wired as native GitHub "blocked by" links).

## Open Roadmap Questions

1. **Otwarta rejestracja przy grupie „rodzina”** (PRD Open Question 1) — zaakceptowane świadomie na v1; do ponownej decyzji przed współdzieleniem bibliotek w v2. Owner: użytkownik. Block: roadmap-wide (nie blokuje v1).
2. **Dodanie cudzego przepisu jako odnośnik** (PRD Open Question 2) — zaakceptowane świadomie na v1, przeniesione do v2 razem z FR-010/FR-011. Owner: użytkownik. Block: roadmap-wide (nie blokuje v1).
3. **Rola admina w v1** (PRD Open Question 5) — wszystkie uprawnienia admina są nice-to-have i zaparkowane; czy konto admina jest w ogóle potrzebne w v1? Owner: użytkownik. Block: no.
4. **Zapomniane hasło w v1** (PRD Open Question 6) — brak samodzielnego resetu w zakresie; członek, który zapomni hasła, nie odzyska dostępu w aplikacji. Owner: użytkownik. Block: no.
5. **Wartość dla persony drugorzędnej w v1** (PRD Open Question 7) — żona i teściowa mają w v1 tylko własne bazy; ich przepisy nie trafiają automatycznie do biblioteki użytkownika głównego. Owner: użytkownik. Block: no.
6. **Platformy telefonów dla pełnoekranowego uruchamiania z ekranu głównego** (PRD Open Question 9) — iPhone, Android, czy oba? Wpływa na dokładną implementację NFR „jak Luncher”. Owner: użytkownik. Block: no.
7. **`target_scale.qps` i `target_scale.data_volume` nieokreślone** (PRD Open Question 10) — na razie przyjęto `users: small` jako wystarczające założenie sekwencjonowania. Owner: użytkownik. Block: no.

## Parked

- **Otwarta rejestracja z zaproszeniem admina, usuwanie konta, reset hasła przez admina** (FR-003, FR-004, FR-005) — Why parked: nice-to-have, poza zakresem MVP (PRD §Non-Goals).
- **Przeglądanie cudzych bibliotek i dodawanie cudzego przepisu jako odnośnik** (FR-010, FR-011) — Why parked: całe współdzielenie bibliotek przeniesione do v2 (PRD §Non-Goals).
- **Przenoszenie posiłku na inny dzień w planie** (FR-025) — Why parked: nice-to-have; usuń + dodaj daje ten sam efekt w v1.
- **Import przepisu z Instagrama/Facebooka przez czat** (FR-020) — Why parked: nice-to-have.
- **Rekomendacje i układanie diety przez AI** — Why parked: reguła v2 (PRD §Non-Goals, §Business Logic).
- **Monetyzacja i publikacja w sklepach z aplikacjami** — Why parked: produkt dla zamkniętego grona, bez subskrypcji/płatności/reklam (PRD §Non-Goals).
- **Pobieranie danych z innych aplikacji (Centrum Respo, Luncher)** — Why parked: ryzyko regulaminowe i kruchość (PRD §Non-Goals, Open Question 4).
- **Śledzenie spożycia, polecenia głosowe, tworzenie przepisu ze zdjęcia przez AI** — Why parked: kandydaci do v2 (PRD §Non-Goals).
- **Automatyczne skalowanie porcji pod cel kcal i polubienia przepisu** — Why parked: odłożone do v2 (PRD §Non-Goals).

## Milestone History

- **M-1: MVP — ręczny rdzeń i skróty czatowe** (`mvp-manual-and-chat-flows`) — closed 2026-12-09. Rodzina ma kompletny przepływ: biblioteka przepisów, plan dnia z celem kcal i lista zakupów — ręcznie oraz przez czat (dodanie przepisu, przepisu z linku, dania do planu, listy zakupów).

## Done

- **F-01: (foundation) Ustalony jest wspólny silnik przeliczeń oparty na danych w bazie: przeliczniki sztuk i miar domowych (jajko, łyżka, łyżeczka) na gramy oraz wartości odżywcze na gram składnika są odczytywane z bazy — gotowe do użycia przez wyliczenia kcal/B/T/W i listę zakupów.** — Archived 2026-11-11 → `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/`. Lesson: —.
- **F-02: (foundation) Istnieje wspólny szkielet: endpoint czatu wywołujący model AI oraz mechanizm „szkic do zatwierdzenia” (draft/approve) używany przez każde polecenie czatu, zanim cokolwiek trafi do bazy lub planu.** — Archived 2026-11-11 → `context/archive/2026-11-11-chat-assistant-scaffold/`. Lesson: —.
- **S-01: Członek ustawia dzienny cel kcal i liczbę posiłków dziennie.** — Archived 2026-11-11 → `context/archive/2026-11-11-daily-targets-preferences/`. Lesson: —.
- **S-03: Członek dodaje posiłki z biblioteki do planu wybranego dnia, widzi sumę kcal/B/T/W dnia na tle celu, przegląda plany z minionych dni i usuwa posiłek z planu.** — Archived 2026-11-15 → `context/archive/2026-11-15-day-meal-plan-with-targets/`. Lesson: —.
- **S-02: Członek dodaje, edytuje i usuwa własne przepisy formularzem (składniki z ilościami, kroki, opcjonalnie zdjęcie), widzi wyliczone kcal/B/T/W i przeszukuje własną bazę.** — Archived 2026-11-15 → `context/archive/2026-11-15-recipe-library-with-macros/`. Lesson: —.
- **S-04: Członek zaznacza dni, dostaje listę zakupów z łącznymi ilościami w gramach (obok miary domowej) ze wszystkich posiłków tych dni i odhacza kupione pozycje.** — Archived 2026-11-15 → `context/archive/2026-11-15-shopping-list-from-plan/`. Lesson: —.
- **S-05: Członek poleceniem w czacie dodaje przepis do bazy; przepis trafia do bazy dopiero po zatwierdzeniu szkicu.** — Archived 2026-11-27 → `context/archive/2026-11-27-chat-add-recipe-command/`. Lesson: —.
- **S-08: Członek poleceniem w czacie tworzy listę zakupów dla wskazanych dni — ten sam wynik co ręczne zaznaczenie dni w S-04, jednym poleceniem.** — Archived 2026-11-28 → `context/archive/2026-11-27-chat-shopping-list-command/`. Lesson: —.
- **S-07: Członek poleceniem w czacie dodaje danie do planu dnia; przy niejednoznacznej nazwie asystent dopytuje, o które danie chodzi, zamiast zgadywać.** — Archived 2026-11-28 → `context/archive/2026-11-28-chat-add-meal-to-plan/`. Lesson: —.
- **S-06: Członek wkleja link do strony z przepisem w czacie i prosi o dodanie; asystent pokazuje szkic (nazwa, składniki, kroki, kcal/B/T/W) do zatwierdzenia; strona bez przepisu lub brakujące ilości → komunikat, nic nie jest zapisywane automatycznie.** — Archived 2026-12-09 → `context/archive/2026-11-28-chat-recipe-from-link/`. Lesson: —.
