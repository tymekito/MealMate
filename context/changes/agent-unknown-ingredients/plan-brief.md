# Agent a składniki spoza katalogu — Plan Brief

> Full plan: `context/changes/agent-unknown-ingredients/plan.md`
> Frame brief: `context/changes/agent-unknown-ingredients/frame.md`

## What & Why

Przepis dodany przez agenta kończy z niepełnym makro z trzech osobnych powodów, które „sprawdzaj w internecie” rozwiązuje najwyżej w jednym: (1) składniki znane katalogowi stają się „nowymi” przez niedopasowanie słów, bo model nie widzi katalogu; (2) produkty naprawdę spoza katalogu nie mają źródła makro; (3) agent w tekście twierdzi, że dodał składnik z makro z internetu, co jest sprzeczne z tym, co kod robi. Ten plan naprawia (1) i (3); (2) zostaje na osobną zmianę.

## Starting Point

Agent ma cztery narzędzia (`add_recipe`, `create_shopping_list`, `add_meal_to_plan`, `read_recipe_page`), nie ma internetu ani wglądu w katalog składników. Nieznany składnik nie jest „nieistniejący”: po zatwierdzeniu szkicu powstaje jako „(nowy składnik)” bez wartości odżywczych (decyzja F-01: makro wpisuje się ręcznie, bez zewnętrznego API). Model nie dostaje wyniku o nowych składnikach, a komunikat po zapisie każe „uzupełnić wartości”, czego członek nie może zrobić.

## Desired End State

Agent przed szkicem sprawdza katalog i używa nazw z katalogu dosłownie (przy kilku pasujących pyta członka). Składnik spoza katalogu nadal zapisuje się bez makro, ale agent mówi to wprost i nie twierdzi, że sprawdził internet, dodał coś do bazy ani zna makro. Tekst agenta zgadza się z kartą szkicu, a komunikat po zatwierdzeniu nie obiecuje nieistniejącej akcji.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Zakres | Źródła 1 + 3 teraz, źródło 2 później | Źródło 2 zmienia decyzję F-01 (RLS, migracja, koszt, bezpieczeństwo) i ma własne pytania | Plan |
| Skąd model zna katalog | Nowe narzędzie odczytu `find_ingredients` | Działa przy dowolnej wielkości katalogu, wzorzec `read_recipe_page`, nic nie zapisuje | Plan |
| Niejednoznaczne dopasowanie | Model pyta członka, nie zgaduje | Spójne z `add_meal_to_plan`; zła nazwa trafiłaby do wspólnego katalogu | Plan |
| Dopasowanie nazw | Czysty dopasowywacz: równość → zawieranie w obie strony, fraza ≥ 3 znaki, bez fuzzy | Wzorzec `matchRecipeName`; model sam wybiera z listy kandydatów | Plan |
| Uczciwość tekstu agenta | Prompt + opis `add_recipe` + treść karty w wyniku szkicu; bez filtra po słowach | Filtr maskowałby objaw; sentinel testy chronią kluczowe zdania | Plan |
| Komunikat po zapisie | Bez „uzupełnij wartości” | Członek nie ma jak uzupełniać makro (RLS, brak UI) | Frame |
| Limit wywołań modelu | 4 → 5 | Dodatkowe wywołanie `find_ingredients` w turze | Plan |
| Pewność ramy | ŚREDNIA; dodatkowo ręczna próba z żywym modelem w fazie 2 | Brak zapisu rozmowy z twierdzeniem agenta; pomiar skali niedopasowania nazw dopiero w próbie | Frame |

## Scope

**In scope:** narzędzie `find_ingredients` + dopasowywacz nazw, kontekst narzędzi odczytu z sesją członka, limit 5, prompt i opis `add_recipe`, treść karty w wyniku szkicu, nowy komunikat po zapisie, testy unit/integracyjne/sentinel, ręczna próba z żywym modelem.

**Out of scope:** makro dla produktów spoza katalogu (internet lub szacunek), dodawanie składników do katalogu przez agenta, UI do uzupełniania makro, dopasowanie rozmyte i zmiany SQL, filtrowanie tekstu modelu, porcje na sztuki, tabela list zakupów.

## Architecture / Approach

Narzędzie odczytu `find_ingredients` dostaje sesję członka przez rozszerzony `ReadToolContext`, wczytuje nazwy katalogu (`listIngredientNames`) i dla każdej podanej nazwy zwraca: jedna pozycja / kilka do wyboru / brak (zapisze się jako nowy bez makro). Model wywołuje je przed `add_recipe` (reguła w prompcie i opisie narzędzia) i przekazuje nazwy z katalogu dalej, więc istniejące `lower`-równościowe dopasowanie w podglądzie i w `save_recipe` działa bez zmian. Po szkicu model dostaje treść karty, więc jego odpowiedź jest zgodna z tym, co zobaczy członek.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Wyszukiwanie składników w katalogu | Dopasowywacz, narzędzie `find_ingredients`, rejestracja, kontekst z sesją, limit 5, testy unit i integracyjny | Zbyt luźne lub zbyt ścisłe zawieranie (za dużo kandydatów albo ich brak) |
| 2. Szczery agent | Prompt, opis `add_recipe`, treść karty w wyniku szkicu, nowy komunikat po zapisie, sentinel, integracja, ręczna próba z żywym modelem | Model może zignorować regułę mimo promptu; wykaże to dopiero ręczna próba |

**Prerequisites:** lokalny Supabase (`npx supabase start`, `npx supabase db reset`) do testów integracyjnych; klucz modelu do ręcznej próby.
**Estimated effort:** ~2 sesje, 2 fazy.

## Open Risks & Assumptions

- Zachowania modelu nie da się przetestować jednostkowo; sentinel przypina tylko obecność zdań. Ręczna próba w fazie 2 jest jedynym dowodem, że model słucha.
- Zakładamy (inferencja z ramy), że po naprawie dopasowania znika większość „braku makro”; skala niezmierzona. Jeśli próba pokaże dużo składników naprawdę spoza katalogu, to argument za osobną zmianą dla źródła 2.
- Treść karty w wyniku szkicu dodaje tokeny; przy limicie 10 USD/mies. do obserwacji.
- Katalog jest wspólny: wszelka zmiana jego treści (źródło 2) wymaga osobnej decyzji o zaufaniu do danych.

## Success Criteria (Summary)

- Przepis z nazwą „mąka” przy katalogu „Mąka pszenna” kończy ze składnikiem z katalogu (z makro), nie „nowym”.
- Przy składniku spoza katalogu agent mówi, że zapisze się bez wartości odżywczych, i nie twierdzi o internecie ani bazie.
- Po zatwierdzeniu członek nie widzi nakazu „uzupełnij wartości”.
