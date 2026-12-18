# Makro składników liczone przez agenta — Plan Brief

> Full plan: `context/changes/ai-recipe-ingredient-macros/plan.md`
> Research: `context/changes/ai-recipe-ingredient-macros/research.md`

## What & Why

Gdy agent dodaje przepis, składniki spoza katalogu (i składniki z katalogu bez wartości) zapisują się bez kcal, białka, tłuszczu i węglowodanów, więc makro przepisu jest niepełne, a członek musi je uzupełniać ręcznie. Agent dostaje narzędzie `calculate_ingredient_macros`, które ustala wartości na 100 g wyszukiwaniem w sieci przez bramkę modelu, tak by składniki dodane przez AI miały od razu przybliżone, edytowalne makro.

## Starting Point

Zapis wartości razem z przepisem już działa (`save_recipe` przyjmuje `nutrition` na linię, katalog jest wspólny, wartości edytuje się na stronie przepisu), ale asystent nie ma skąd wziąć liczb i `add_recipe` nie niesie `nutrition`. `find_ingredients` jest wzorcem narzędzia odczytu. Roadmapa F-01 mówiła „bez zewnętrznego API”; ta zmiana jest świadomym wyjątkiem.

## Desired End State

Przepis z nowymi składnikami przechodzi przez `find_ingredients` i `calculate_ingredient_macros`; karta szkicu liczy makro także z przybliżonych wartości i oznacza je jako szacunek z sieci; po zatwierdzeniu wartości są w katalogu, a składnik, który już miał wartości, nigdy nie jest nadpisany. Koszt wyszukiwań jest w budżecie asystenta.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Źródło liczb | Wyszukiwanie w sieci przez obecną bramkę (OpenRouter `openrouter:web_search` lub Anthropic `web_search`) | Brak nowego klucza i SDK; działa na `/messages`, co potwierdziła próba na żywo | Plan (user) |
| Zakres składników | Nowe i istniejące bez wartości; te z wartościami nigdy | Naprawia ten sam objaw w obu przypadkach, bez ryzyka nadpisania wspólnych danych | Plan (user) |
| Limit | Do 15 nazw na wywołanie, `max_uses` = liczba nazw | Pokrywa prawie każdy przepis; najgorszy ≈ 0,2 USD | Plan (user) |
| Przekazanie liczb | Model przepisuje je z wyniku narzędzia do `nutrition`; kod waliduje i usuwa je dla składników z wartościami | Prostsze niż wiązanie po stronie kodu, a karta pokazuje liczby przed zapisem | Plan |
| Ochrona katalogu | `dropNutritionForFilledIngredients` przy podsumowaniu i przy zatwierdzeniu | `save_recipe` nadpisuje wartości każdą linią z `nutrition` | Research |
| Koszt | 0,01 USD za wyszukiwanie w `costUsd`; limit wywołań modelu 5 → 6 | Budżet 9 USD/mies. musi widzieć płatne wyszukiwania | Plan |
| Oznaczenie szacunku | Na karcie szkicu i w komunikacie po zapisie; bez nowej kolumny w bazie | Wystarcza do informowania członka, bez migracji | Plan |

## Scope

**In scope:** nowe narzędzie, `nutrition` w `add_recipe`, ochrona katalogu, karta i komunikat, `find_ingredients` (informacja o braku wartości), prompt, koszt, testy, dokumentacja decyzji.

**Out of scope:** przeliczniki gramatury (sztuki, łyżki) dla nowych składników, kolumna źródła w `ingredients`, nadpisywanie istniejących wartości, inne źródła (Gemini, USDA), nowy UI.

## Architecture / Approach

Narzędzie odczytu wykonuje własne zapytanie do modelu z samym narzędziem wyszukiwania (treść stron nie ma dostępu do akcji asystenta), parsuje JSON, zaokrągla i waliduje wartości istniejącym `ingredientNutritionSchema` i zwraca modelowi tekst. Model przekazuje liczby w `add_recipe`; podsumowanie i zatwierdzenie usuwają `nutrition` z linii, których składnik ma już wartości; zapis przechodzi przez gotowe `save_recipe`.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Wyszukiwanie, koszt, kontekst | Definicja web search per bramka, koszt w `costUsd`, klient modelu w `ReadToolContext` | Ścieżka Anthropic nie była wywołana na żywo |
| 2. Narzędzie | `calculate_ingredient_macros` z walidacją i `pause_turn` | Jakość i spójność wyników wyszukiwania |
| 3. `add_recipe` z `nutrition` | Ochrona katalogu, karta z szacunkiem, `find_ingredients`, prompt, testy integracyjne | Największa faza; wyścig przy zatwierdzeniu (zaakceptowany) |
| 4. Weryfikacja i dokumentacja | Próba na żywym modelu, wpis w roadmapie | Koszt prób i zmienność wyników |

**Prerequisites:** klucz OpenRouter w `.dev.vars` (jest), lokalny Supabase dla testów integracyjnych.
**Estimated effort:** ~2 sesje, 4 fazy.

## Open Risks & Assumptions

- Nowy składnik w „sztukach” nadal nie policzy się do makro (brak przelicznika); karta mówi to wprost.
- Wartości z sieci bywają rozbieżne (próba: 160 vs 167 kcal dla awokado); to przybliżenie, edytowalne.
- Zakładamy, że OpenRouter przekazuje `max_uses` do natywnego wyszukiwania; jeśli nie, limit zapewnia i tak `max_results` oraz liczba nazw.

## Success Criteria (Summary)

- Przepis dodany przez agenta ze składnikami bez wartości ma na karcie makro z oznaczeniem szacunku, a po zatwierdzeniu wartości w katalogu.
- Składniki z wartościami wpisanymi wcześniej nigdy się nie zmieniają.
- Koszt wyszukiwań widać w `ai_usage`.
