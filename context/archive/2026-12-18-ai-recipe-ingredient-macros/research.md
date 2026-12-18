---
date: 2026-12-18T12:00:00+01:00
researcher: Tymoteusz Słobodzian
git_commit: 213e72de95ea9b74e14eed9ff67795e34168aa21
branch: main
repository: MealMate
topic: "Narzędzie agenta calculate_ingredient_macros: makro dla składników dodawanych przez AI"
tags: [research, codebase, assistant, add_recipe, find_ingredients, save_recipe, nutrition, web-search]
status: complete
last_updated: 2026-12-18
last_updated_by: Tymoteusz Słobodzian
---

# Research: narzędzie agenta liczące makro składników (`calculate_ingredient_macros`)

**Date**: 2026-12-18
**Git Commit**: 213e72de95ea9b74e14eed9ff67795e34168aa21
**Branch**: main
**Repository**: MealMate

## Research Question

Gdy agent dodaje przepis, składnik spoza katalogu zapisuje się bez wartości odżywczych. Użytkownik chce, żeby agent dostał narzędzie na wzór `find_ingredients`, które dla składnika poda kcal, białko, tłuszcze i węglowodany, najlepiej przez zewnętrzne wyszukiwanie (przykład: odpowiedź z makro, którą Google/Gemini pokazuje przy zapytaniu o produkt). Wartości mają być potem edytowalne przez członka, jak dziś.

## Summary

- **Zapis wartości razem z przepisem już istnieje.** `save_recipe` przyjmuje w linii opcjonalne `nutrition {kcal, protein, fat, carbs}` (na 100 g) i zapisuje je atomowo (`supabase/migrations/20261210190000_ingredient_nutrition_editing.sql`, funkcja `save_recipe`), a `recipeInputSchema` i `toRpcLines` ją obsługują (`src/lib/services/recipes.ts:74,250-277`). Zakresy pilnuje `ingredientNutritionSchema` i check `ingredients_nutrition_ranges`.
- **Luka jest tylko po stronie asystenta.** Model widzi `modelLineSchema` bez `nutrition` (`src/lib/assistant/add-recipe.ts:31-35`), a `toRecipeInput` buduje linie wyłącznie z `newName`, ilości i jednostki (`:83-90`). Żadne narzędzie nie dostarcza modelowi liczb.
- **Wzorzec narzędzia jest gotowy.** `find_ingredients` to `AssistantReadTool` rejestrowane w `registry.ts:18`, z zamkniętym schematem zod, polskim opisem i `failureMessage` (`src/lib/assistant/find-ingredients.ts:80-98`). Nowe narzędzie dopisuje się w jednym miejscu rejestru; endpoint i UI się nie zmieniają (`registry.ts:6-9`, `src/pages/api/assistant/chat.ts:67`).
- **Ograniczenia istniejącej architektury:** (a) `ReadToolContext` ma tylko sesję Supabase, `userId` i `memberUrls` (`actions.ts:86-92`), więc narzędzie nie ma dostępu do klienta modelu ani `recordUsage`; (b) pętla ma twardy limit `MAX_MODEL_CALLS_PER_TURN = 5` wywołań modelu na wiadomość (`chat.ts:24`), a trzeci krok (wyszukanie makro) dochodzi do `read_recipe_page`, `find_ingredients`, `add_recipe`, odpowiedzi i ponowienia; (c) globalny budżet 9 USD/mies. liczony z `ai_usage` (`pricing.ts:4`, `repository.ts:69-77`), przy czym koszt wywołań narzędzia innych niż `recordUsage` nie jest dziś nigdzie liczony.
- **Skąd brać liczby (decyzja do planu, nowe dowody z sieci):**
  - *Wiedza samego modelu* (bez wyszukiwania): zero kosztu poza tokenami, bez nowego klucza, ale to szacunek z pamięci modelu; jest też sprzeczne z oczekiwaniem użytkownika „jak w Google”.
  - *Wyszukiwanie przez bramkę modelu.* Bramka to OpenRouter albo Anthropic (`gateway.ts:23-47`). Anthropic: narzędzie `web_search` kosztuje 10 USD / 1000 wyszukiwań plus tokeny ([claude.com](https://claude.com/resources/articles/web-search-api)). OpenRouter: serwerowe narzędzie `openrouter:web_search` (wariant `:online` jest oznaczony jako przestarzały), Exa ok. 0,007 USD za zapytanie ([openrouter.ai](https://openrouter.ai/docs/guides/features/server-tools/web-search)); źródła podają różne stawki, do sprawdzenia przed planem.
  - *Gemini z Google Search grounding* (to, co użytkownik widzi w Google): 5000 zapytań/mies. za darmo, potem 14 USD / 1000 według strony cen Gemini API ([ai.google.dev](https://ai.google.dev/gemini-api/docs/pricing)); wymaga nowego klucza `GEMINI_API_KEY` i nowego klienta, bo repo używa tylko SDK Anthropic.
  - *Baza żywności* (USDA FoodData Central): darmowy klucz, 1000 zapytań/godz. na IP, `DEMO_KEY` 30/godz. ([fdc.nal.usda.gov](https://fdc.nal.usda.gov/api-guide)). Dane są wiarygodne i ustrukturyzowane, ale po angielsku, więc polskie nazwy trzeba przetłumaczyć (model to potrafi), a część produktów (np. polskie wędliny) może nie mieć dobrego trafienia. Open Food Facts nie sprawdzano w tym researchu.
  - Bezpośredniego scrapowania wyników Google nie rozważano jako opcji produkcyjnej (kruche i sprzeczne z regulaminem; nie zweryfikowano regulaminu w tym researchu).
- **Wcześniejsza decyzja do świadomego zmienienia.** Roadmapa F-01 zapisuje „bez zewnętrznego API” (`context/foundation/roadmap.md:90`); `agent-unknown-ingredients` odłożył „makro dla produktów spoza katalogu” jako osobną zmianę i zapisał preferencję użytkownika „liczby przybliżone, ale oznaczone, lepsze niż puste” (`context/archive/2026-12-09-agent-unknown-ingredients/frame.md:38`, `plan.md:9,52-53`). Ta zmiana jest właśnie tą odłożoną zmianą.

## Detailed Findings

### Ścieżka dodania przepisu przez agenta

- Prompt każe wywołać `find_ingredients` raz przed `add_recipe`, używać nazw z katalogu i mówi wprost, że nowy składnik „zapisze się bez wartości odżywczych”, a model nie ma internetu ani dostępu do bazy (`src/lib/assistant/chat.ts:38`). Te zdania będą nieprawdziwe po tej zmianie i test je przypina (`chat.test.ts:200`, `add-recipe.test.ts:329`).
- `add_recipe` to `AssistantAction` z `summaryForModel: true`: model dostaje z powrotem tekst karty szkicu (`chat.ts:122`, `add-recipe.ts:297`).
- Karta (`renderRecipePreview`, `add-recipe.ts:169-213`) liczy makro tylko z linii znanych katalogowi; nowe składniki trafiają na listę „Nie wliczono do makro: … (nowy składnik, brak wartości odżywczych)” (`:163,185-190`). Po zmianie nowy składnik z podanymi wartościami powinien być liczony i oznaczony jako szacunek.
- `summarizeAddRecipe` dopasowuje nazwę tylko `toLowerCase()` równością z katalogiem (`:222,228`); składnik z katalogu bez wartości (`hasNutrition = false`) jest dziś „znany”, ale daje `missing_nutrition` (`recipes-repository.ts:373-391` zwraca `hasNutrition`; `RecipeMacros.astro:61-75` wypisuje brakujące).
- Szkic przechowuje zwalidowany payload i parsuje go ponownie przy zatwierdzeniu (`actions.ts:37-42`), więc `nutrition` w payloadzie przeżyje zatwierdzenie bez zmian w infrastrukturze szkiców, o ile schemat modelu go zawiera i parsowanie jest idempotentne.

### Zapis wartości (już gotowy) i jego ryzyko

- `save_recipe` **nadpisuje** cztery wartości składnika każdą linią z `nutrition`, także składnika, który już ma wartości, a przy kilku liniach tego samego składnika „wygrywa ostatnia” (komentarz w migracji `20261210190000_ingredient_nutrition_editing.sql`). Katalog jest wspólny, więc nadpisanie przez szacunek AI zniszczyłoby wartość wpisaną ręcznie przez innego członka.
- Wniosek dla projektu: `nutrition` z AI wolno dołączyć tylko do linii, której składnik jest nowy albo istniejący bez wartości; przy zatwierdzeniu trzeba to sprawdzić ponownie, bo między szkicem a zatwierdzeniem ktoś mógł uzupełnić wartości (okno wyścigu; do rozstrzygnięcia w planie, jak ponownie sprawdzać przy `execute`).
- Walidacja zakresów jest współdzielona: kcal całkowite 0–900, makra 0–100 g, suma ≤ 101 (`src/lib/services/ingredient-nutrition.ts`, check w migracji). Wartości z wyszukiwania trzeba zaokrąglić (`roundNutritionValue`) przed walidacją, bo model może zwrócić kcal z częścią dziesiętną; to samo zaokrąglenie dodano w ostatniej zmianie (`a7e7965`).

### Infrastruktura narzędzia i koszty

- `AssistantReadTool.run(input, ctx)` zwraca tekst do modelu; błąd oczekiwany to `ReadToolError`, nieoczekiwany jest logowany i zamieniany na `failureMessage` (`actions.ts:99-128`, `chat.ts:161-171`). Ten kontrakt pasuje do narzędzia wyszukującego.
- Klucze bramek to `OPENROUTER_API_KEY` i `ANTHROPIC_API_KEY`, opcjonalne sekrety `astro:env/server` (`astro.config.mjs:21-22`, `.env.example`). Nowy dostawca (Gemini, USDA) oznacza nowy sekret w `astro.config.mjs`, `.env.example`, `.dev.vars` i w sekretach Cloudflare.
- Każda wiadomość członka przechodzi przez `isBudgetExhausted` przed wywołaniem modelu (`pages/api/assistant/chat.ts:62-65`); wywołania wewnątrz narzędzia (zagnieżdżone zapytanie do modelu) nie przejdą przez `recordUsage` w pętli, jeśli narzędzie dostanie własny klient bez wstrzykniętego `recordUsage`.
- Limit wywołań modelu na turę: 5 (`chat.ts:24`, test `chat.test.ts:230`). Dodanie kroku „policz makro” między `find_ingredients` a `add_recipe` wymaga przeliczenia tego limitu; jedno wywołanie narzędzia ze wszystkimi nowymi nazwami naraz (jak `find_ingredients`, `MAX_NAMES = 30`) zużywa jeden dodatkowy krok.

## Code References

- `src/lib/assistant/find-ingredients.ts:80-102` - wzorzec narzędzia odczytu (schemat, opis, `failureMessage`)
- `src/lib/assistant/registry.ts:11-18` - rejestracja narzędzi i akcji
- `src/lib/assistant/actions.ts:86-128` - `ReadToolContext`, `ReadToolError`, `AssistantReadTool`
- `src/lib/assistant/chat.ts:24,32-42,146-172,192-238` - limit wywołań, prompt, uruchamianie narzędzi odczytu, pętla tury
- `src/lib/assistant/add-recipe.ts:31-35,83-90,163-229` - schemat linii modelu, budowa `recipeInputSchema`, podgląd i makro nowych składników
- `src/lib/services/recipes.ts:74,98-147,250-277` - `nutrition` w linii, spójność wartości tego samego składnika, `toRpcLines`
- `src/lib/services/ingredient-nutrition.ts` - limity, zaokrąglenia, `ingredientNutritionSchema`
- `supabase/migrations/20261210190000_ingredient_nutrition_editing.sql` - `save_recipe` z `nutrition`, polityka update, check zakresów
- `src/lib/services/recipes-repository.ts:373-391` - `listIngredientOptions` z `hasNutrition`
- `src/pages/api/assistant/chat.ts:55-85` - budżet i składanie zależności tury
- `src/lib/assistant/pricing.ts`, `repository.ts:69-90` - cennik i zapis zużycia

## Architecture Insights

- Narzędzia odczytu są wstrzykiwane przez rejestr, a ich zależności zewnętrzne przez fabrykę `createXTool(deps)` z wersją produkcyjną eksportowaną obok (`find-ingredients.ts:80-102`, `read-recipe-page.ts:40-`). Narzędzie z wyszukiwaniem powinno trzymać ten wzorzec: wstrzykiwany `lookup(names)`, który w testach jest atrapą.
- Narzędzie nie zapisuje: liczby wracają do modelu jako tekst, model przekazuje je do `add_recipe`, a zapis następuje dopiero po zatwierdzeniu szkicu. Dzięki temu członek widzi liczby na karcie przed zapisem, a po zapisie może je poprawić istniejącym edytorem.
- Liczby przechodzą przez model jako tekst, więc bezpieczeństwo opiera się na walidacji po stronie kodu (`ingredientNutritionSchema` + zaokrąglenie), nie na zaufaniu do modelu; wynik wyszukiwania to dane zewnętrzne i jest traktowany jak treść strony w `read_recipe_page` (nie instrukcje).
- Prawdziwym zabezpieczeniem integralności jest to, że `nutrition` nie może pochodzić z dowolnego miejsca: najbezpieczniej, gdy kod (a nie model) przypisuje wartości do nazw (wynik narzędzia zapamiętany w turze albo sprawdzony przy podsumowaniu), bo model mógłby przepisać liczby błędnie. Czy to realne ryzyko i ile kosztuje zabezpieczenie, rozstrzyga plan.

## Historical Context (from prior changes)

- `context/archive/2026-12-09-agent-unknown-ingredients/` (frame, plan) - `find_ingredients`, prawdomówny prompt; źródło makro odłożone na osobną zmianę.
- `context/archive/2026-12-10-ingredient-nutrition-editing/` (research, plan) - edycja wartości przez członka, `save_recipe` z `nutrition`, polityka `update` i granty kolumn; ten research zostawił jako Open Question 3, czy asystent ma proponować wartości (`research.md`, Open Questions).
- `context/archive/2026-11-27-draft-payload-integrity/plan-brief.md:26` - szkice parsują payload przy zatwierdzeniu.
- `context/foundation/roadmap.md:90` - „bez zewnętrznego API” (do zmiany tą decyzją).
- `context/foundation/prd.md:143` - koszt asystenta ≤ 10 USD/mies. łącznie (w kodzie 9 USD).

## Related Research

- `context/archive/2026-12-10-ingredient-nutrition-editing/research.md` - ścieżka zapisu wartości, RLS, UI edycji.

## Open Questions

1. **Źródło liczb (wybór użytkownika, wpływa na koszt, klucz i kod).** Opcje wyżej: wyszukiwanie przez bramkę (Anthropic `web_search` albo OpenRouter), Gemini z Google Search, USDA FoodData Central, albo sama wiedza modelu. Nie zmierzono jakości wyników dla polskich produktów w żadnym z nich.
2. **Dostęp narzędzia do modelu i zużycia.** Jeśli źródłem jest zagnieżdżone zapytanie do modelu (wyszukiwanie przez bramkę), `ReadToolContext` trzeba rozszerzyć o `createMessage`/`recordUsage`, albo wstrzyknąć je w fabryce narzędzia z `pages/api/assistant/chat.ts`.
3. **Przekazanie liczb do `add_recipe`.** Czy model przepisuje wartości w polu `nutrition` linii (prosto, ryzyko pomyłki), czy kod przypisuje je po nazwie z wyniku narzędzia (bezpieczniej, więcej zmian).
4. **Składnik z katalogu bez wartości** (`hasNutrition = false`): czy narzędzie ma je też uzupełniać. Zapis nie zagraża istniejącym wartościom tylko wtedy, gdy kod sprawdza, że składnik naprawdę jest pusty w chwili zatwierdzenia.
5. **Oznaczenie szacunku** na karcie szkicu i po zapisie (np. „szacunek z wyszukiwania”); dziś po zapisie nie ma w bazie śladu, że wartości są szacunkiem (brak kolumny źródła w `ingredients`).
6. **Aktualizacja promptu i testów**, które twierdzą, że nowy składnik zawsze zapisuje się bez wartości (`chat.ts:38`, `chat.test.ts:200`, `add-recipe.test.ts:329`).
7. **Limity**: `MAX_MODEL_CALLS_PER_TURN`, budżet miesięczny i limit zapytań wybranego dostawcy.
