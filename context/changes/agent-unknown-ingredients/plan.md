# Agent a składniki spoza katalogu — Implementation Plan

## Overview

Agent czatu dodaje przepisy, ale kończą one z niepełnym makro z dwóch powodów, które da się naprawić bez internetu i bez zmiany decyzji F-01: (1) model nie widzi katalogu składników, więc „mąka” i „Mąka pszenna” stają się osobnymi, pustymi „nowymi” składnikami; (2) model nie dostaje żadnej informacji zwrotnej o tym, co się stało ze składnikami, więc w tekście zmyśla („dodałem do bazy z makro z internetu”), a po zapisie aplikacja każe „uzupełnić wartości”, czego członek nie może zrobić.

Ta zmiana: (1) daje modelowi narzędzie `find_ingredients`, które zwraca nazwy z katalogu pasujące do zamierzonych składników, tak by `add_recipe` używał nazw istniejących; (2) sprawia, że agent mówi prawdę (nie ma internetu ani dostępu do bazy, nowy składnik zapisuje się bez wartości odżywczych), dostaje wynik szkicu z listą nowych składników, a komunikat po zapisie przestaje obiecywać nieistniejącą akcję.

Źródło 2 z ramy (makro dla produktów naprawdę spoza katalogu, np. oznaczony szacunek modelu) **nie jest** częścią tej zmiany — użytkownik odłożył je na osobną zmianę.

## Current State Analysis

Frame (`frame.md`, pewność ŚREDNIA) jest autorytatywny; kluczowe ustalenia:

| Hipoteza z ramy | Werdykt | Co to znaczy dla planu |
| --- | --- | --- |
| Model twierdzi coś, czego kod nie robi | SILNE (mechanizm) | Prompt nic nie mówi o składnikach, bazie, internecie; wynik szkicu nie niesie informacji o nowych składnikach |
| Brak źródła makro dla nowych składników | SILNE | Poza zakresem (decyzja F-01, źródło 2 odłożone) |
| Ścisłe dopasowanie nazw | SILNE (mechanizm) | Naprawiane tutaj: model dostaje katalog przez narzędzie |
| Ograniczenie celowe (S-05, S-06) | SILNE | Nie łamiemy: nowy składnik nadal zapisuje się bez makro, nic nie jest dopytywane z automatu |

Stan kodu:

- `src/lib/assistant/chat.ts:24-33` — prompt: ogólny zakaz „zapisałem” (l. 26), reguła ilości dla `add_recipe` (l. 29); nic o katalogu składników, internecie, makro.
- `src/lib/assistant/chat.ts:108-112` — wynik szkicu: „Szkic … czeka na zatwierdzenie…; nic jeszcze nie zapisano.” — bez informacji o składnikach.
- `src/lib/assistant/chat.ts:136-160` — `runReadTool` wywołuje `tool.run(input, { memberUrls })`; niespodziewany błąd to stały tekst „Nie udało się odczytać strony…” (l. 158) — zły dla narzędzia katalogowego.
- `src/lib/assistant/chat.ts:20` — `MAX_MODEL_CALLS_PER_TURN = 4` („odczyt, propozycja, odpowiedź, ponowienie”); `chat.test.ts:422-423` przypina 4.
- `src/lib/assistant/actions.ts:76-111` — `ReadToolContext { memberUrls }`, `AssistantReadTool.run(input, ctx)`; narzędzie nie ma dostępu do sesji członka (`AssistantActionContext { supabase, userId }` jest tylko w `deps.context`).
- `src/lib/assistant/add-recipe.ts:216-247` — `summarizeAddRecipe` dopasowuje nazwy tylko `toLowerCase()` równością (l. 222, 228); brak dopasowania = „(nowy składnik)” (l. 176) i `NEW_INGREDIENT_REASON` (l. 163); `recipeSavedMessage` l. 253-262 mówi „uzupełnij wartości odżywcze składników”.
- `src/lib/services/recipes-repository.ts:350-356` — `listIngredientNames(supabase)` (id, name, posortowane); katalog jest wspólny, RLS pozwala członkom tylko dodawać nazwy bez makro.
- `src/lib/services/recipe-match.ts` + `src/lib/assistant/add-meal-to-plan.ts` — wzorzec do ponownego użycia: czysty dopasowywacz (dokładne wygrywa → zawiera → niejednoznaczne, bez fuzzy) i `problemForModel` z listą kandydatów dla modelu.
- `src/lib/assistant/read-recipe-page.ts` + `read-recipe-page.test.ts` — wzorzec narzędzia tylko do odczytu (`createXTool(deps)`, ścisła schema zod, polski opis „Niczego nie zapisuje”, `ReadToolError`) i jego testów (definicja zamknięta, tylko bezpieczne słowa kluczowe JSON-Schema, polski opis).

## Desired End State

- Gdy członek prosi o dodanie przepisu, model najpierw wywołuje `find_ingredients` z nazwami składników i w `add_recipe` używa nazw z katalogu dosłownie; przy kilku pasujących pozycjach pyta członka, którą wybrać, a nie zgaduje.
- Składnik, którego nie ma w katalogu, nadal trafia do szkicu jako „(nowy składnik)” bez makro, ale agent **mówi to wprost**: nie twierdzi, że sprawdził internet, dodał coś do bazy ani że zna makro.
- Po utworzeniu szkicu model dostaje treść karty (w tym „(nowy składnik)” i „Nie wliczono do makro”), więc jego tekst zgadza się z kartą.
- Komunikat po zatwierdzeniu nie obiecuje akcji, której członek nie ma (żadnego „uzupełnij wartości”).

Weryfikacja: testy unit i integracyjne (poniżej) oraz ręczna próba z prawdziwym modelem: 2–3 przepisy z nazwami znanymi i nieznanymi, bąbel agenta obok karty szkicu (Phase 2).

### Key Discoveries:

- Model nigdy nie widział katalogu (`chat.ts:24-33`), a podgląd dopasowuje tylko dokładną nazwę (`add-recipe.ts:222,228`) — to jedyny sposób, żeby „mąka” nie stała się nowym składnikiem, to użyć dokładnej nazwy z katalogu.
- Ścisłe narzędzia (`strict: true`) mogą odrzucać słowa kluczowe limitów — limity wejścia żyją w `superRefine` (wzorzec `read-recipe-page.ts:12-31`).
- Wynik narzędzia odczytu wraca do modelu w tej samej turze; pętla ma budżet wywołań, więc dodatkowe wywołanie `find_ingredients` wymaga podniesienia limitu 4 → 5.
- Nic tu nie zapisuje do bazy: narzędzie jest tylko do odczytu, nowe składniki powstają dalej wyłącznie w `save_recipe` po zatwierdzeniu szkicu.

## What We're NOT Doing

- Źródło makro dla produktów spoza katalogu (internet, szacunek modelu, jakakolwiek zmiana decyzji F-01, migracja, zmiana RLS) — osobna zmiana, wymaga przeglądu bezpieczeństwa i kosztu.
- Dodawanie składników do katalogu przez agenta jako osobna akcja, edycja makro, UI do uzupełniania makro.
- Dopasowanie rozmyte, synonimy, aliasy, `unaccent`/`pg_trgm` w bazie — dopasowanie zostaje tekstowe (równość, zawieranie), bo model ma sam wybrać z listy kandydatów.
- Zmiana `summarizeAddRecipe`/`save_recipe` w sposobie dopasowania nazw (nadal `lower(trim)`); to model ma przekazać nazwę z katalogu.
- Filtrowanie tekstu modelu po stronie kodu (wykrywanie „z internetu”) — jakość tekstu zapewnia prompt, bo filtr po słowach byłby kruchy i maskowałby objaw.
- Pozostałe uwagi użytkownika (porcje na sztuki przez średnią wagę, tabela list zakupów) — osobne zmiany.

## Implementation Approach

Dwie fazy, od testowalnego kodu do tekstów skierowanych do modelu:

1. **Narzędzie katalogu.** Czysty dopasowywacz nazw składników (wzorzec `matchRecipeName`), narzędzie `find_ingredients` z dostępem do sesji członka przez rozszerzony kontekst narzędzi odczytu, rejestracja, limit wywołań 5. Testowalne bez modelu; po fazie narzędzie istnieje, ale prompt jeszcze nie każe go wołać.
2. **Szczery agent.** Prompt i opisy narzędzi (wołaj `find_ingredients` przed `add_recipe`, nazwy z katalogu dosłownie, brak internetu i dostępu do bazy, nowy składnik bez makro), wynik szkicu z treścią karty, prawdziwy komunikat po zapisie, testy sentinel na teksty, test integracyjny przepływu i ręczna próba z żywym modelem.

Tekstu promptu nie da się sprawdzić testem jednostkowym pod kątem zachowania modelu; testy przypinają obecność kluczowych zdań (sentinel), a zachowanie sprawdza ręczna próba.

## Phase 1: Wyszukiwanie składników w katalogu

### Overview

Dodać narzędzie tylko do odczytu `find_ingredients`: model podaje zamierzone nazwy składników, narzędzie zwraca dla każdej nazwy to, co jest w katalogu (jedna pozycja, kilka, brak). Rozszerzyć kontekst narzędzi odczytu o sesję członka i podnieść limit wywołań modelu w turze.

### Changes Required:

#### 1. Czysty dopasowywacz nazw składników

**File**: `src/lib/services/ingredient-match.ts` (+ `ingredient-match.test.ts`)

**Intent**: Dla frazy z przepisu wskazać, co znaczy w katalogu: dokładnie jedną pozycję, kilka równie pasujących (do dopytania) albo żadną. Wzorzec jak `matchRecipeName`, ale kandydaci mogą pasować w obie strony („mąka” → „Mąka pszenna”; „mąka pszenna typ 450” → „Mąka pszenna”).

**Contract**: `matchIngredientName(catalog: readonly {id: string; name: string}[], phrase: string): IngredientMatch` gdzie `IngredientMatch = { kind: "found"; ingredient } | { kind: "none" } | { kind: "ambiguous"; candidates }`. Normalizacja jak w `recipe-match.ts` (trim, zwinięte spacje, `toLocaleLowerCase("pl")`). Reguły: nazwa równa frazie wygrywa (dwie takie → ambiguous); w przeciwnym razie kandydaci to nazwy zawierające frazę lub zawarte we frazie, **tylko gdy krótszy z dwóch napisów ma ≥ 3 znaki** (żeby „ma” nie pasowało do połowy katalogu); jeden kandydat → found, kilku → ambiguous (posortowani po nazwie `pl`, potem id), żaden → none; pusta fraza → none. Czysta funkcja, bez fuzzy.

#### 2. Kontekst narzędzi odczytu z sesją członka

**File**: `src/lib/assistant/actions.ts`, `src/lib/assistant/chat.ts`

**Intent**: Narzędzie odczytu musi móc czytać katalog z sesji członka (RLS), tak jak `summarize` czyta jego dane. Niespodziewana awaria narzędzia nie może twierdzić, że „nie udało się odczytać strony”.

**Contract**: `ReadToolContext` rozszerza `AssistantActionContext` (`supabase`, `userId`) o `memberUrls`; `runReadTool` przekazuje `{ ...deps.context, memberUrls }`. `AssistantReadTool` dostaje opcjonalne `failureMessage?: string` (polski tekst dla modelu przy niespodziewanym błędzie; domyślnie ogólny „Nie udało się wykonać narzędzia. Spróbuj ponownie.”); `read_recipe_page` zachowuje dotychczasowy tekst o stronie. `log.error("Read tool failed", { tool, error })` bez zmian (przyczyna zachowana).

#### 3. Narzędzie `find_ingredients`

**File**: `src/lib/assistant/find-ingredients.ts` (+ `find-ingredients.test.ts`), `src/lib/assistant/registry.ts`

**Intent**: Dać modelowi jedno wywołanie na całą listę składników przepisu: dla każdej podanej nazwy wynik z katalogu, w formie, z której model wie, co zrobić dalej (użyć nazwy, zapytać członka, uznać za nowy składnik).

**Contract**: `createFindIngredientsTool(deps: { listIngredientNames })` + eksport `findIngredientsTool` (wiązany z `listIngredientNames(ctx.supabase)` z `recipes-repository.ts`); nazwa `find_ingredients`; wejście `{ names: string[] }` (ścisły obiekt; 1–30 nazw, każda niepusta, ograniczenia w `superRefine`, nie w słowach kluczowych JSON-Schema). Polski opis zawiera „Niczego nie zapisuje”, kiedy wołać (przed `add_recipe`, jedno wywołanie ze wszystkimi składnikami) i że nazwy z wyniku należy użyć dosłownie. Wynik tekstowy, jedna linia na nazwę, trzy warianty: jedna pozycja („`<fraza>` → w katalogu: „`<Nazwa>`” — użyj tej nazwy”), kilka („`<fraza>` → pasuje kilka: A, B, C — zapytaj użytkownika, którego użyć; nie wybieraj sam”, lista ograniczona stałą `MAX_CANDIDATES_LISTED` z dopiskiem „i N innych” jak w `add-meal-to-plan.ts`) i brak („`<fraza>` → brak w katalogu — zostanie zapisany jako nowy składnik bez wartości odżywczych”). Błąd wczytania katalogu nie jest łapany tutaj (idzie do `runReadTool`: log z przyczyną + `failureMessage` „Nie udało się sprawdzić katalogu składników. Spróbuj ponownie.”). Rejestracja w `assistantReadTools` obok `readRecipePageTool`.

#### 4. Limit wywołań modelu

**File**: `src/lib/assistant/chat.ts`, `src/lib/assistant/chat.test.ts`

**Intent**: Pętla musi pomieścić: wyszukanie składników, ewentualne odczytanie strony, propozycję, odpowiedź i jedno ponowienie.

**Contract**: `MAX_MODEL_CALLS_PER_TURN = 5`, komentarz przy stałej uaktualniony. W `chat.test.ts` (l. 415-424) asercje `toBe(4)`/`toHaveBeenCalledTimes(4)` zmieniają się na 5 — wymaganie się zmieniło, to nie jest dopasowanie testu do błędu.

### Success Criteria:

#### Automated Verification:

- Testy dopasowywacza przechodzą (dokładna nazwa wygrywa; zawieranie w obie strony; niejednoznaczne posortowane; fraza < 3 znaków nie dopasowuje podciągu; pusta fraza → none; polska wielkość liter): `npm test -- ingredient-match`
- Testy narzędzia przechodzą (definicja zamknięta i ścisła, tylko bezpieczne słowa kluczowe JSON-Schema, polski opis „Niczego nie zapisuje”; trzy warianty wyniku; limit kandydatów z dopiskiem; walidacja wejścia 0 i > 30 nazw; błąd katalogu propaguje się): `npm test -- find-ingredients`
- Testy pętli czatu przechodzą z limitem 5 i z narzędziem odczytu dostającym `supabase`/`userId`/`memberUrls`; `read-recipe-page.test.ts` przechodzi z uzupełnionym kontekstem: `npm test -- assistant`
- Test integracyjny na lokalnym Supabase: `find_ingredients` na katalogu z seeda zwraca found/ambiguous/none zgodnie z `src/test/fixtures/seed-catalog.ts` i nie zapisuje niczego do `ingredients` (liczba wierszy przed i po taka sama): `npm run test:integration`
- Cały zestaw unit: `npm test`
- Lint (w tym zakaz `console.*`): `npm run lint`
- Sprawdzenie typów Astro: `npx astro check`
- Strażnik tokenów UI (nie dotykamy UI, ale pre-commit go uruchamia): `npm run lint:ui`

Ta faza nie ma kryteriów ręcznych: nie zmienia zachowania widocznego dla członka (prompt jeszcze nie każe wołać narzędzia). Zachowanie z żywym modelem weryfikuje Phase 2.

**Implementation Note**: Po zakończeniu fazy i zielonych kontrolach automatycznych przejdź do rytuału commitu; ta faza nie czeka na ręczne potwierdzenie. Pola wyboru dla tych pozycji żyją w sekcji `## Progress` na dole planu.

---

## Phase 2: Szczery agent

### Overview

Sprawić, by model używał `find_ingredients`, mówił prawdę o tym, co potrafi (brak internetu i dostępu do bazy, nowy składnik bez makro) i dostawał po utworzeniu szkicu treść karty; poprawić komunikat po zatwierdzeniu.

### Changes Required:

#### 1. Prompt systemowy

**File**: `src/lib/assistant/chat.ts` (`BASE_SYSTEM_PROMPT`)

**Intent**: Dodać regułę o składnikach, bez ruszania istniejących zdań (l. 26 „Nigdy nie twierdź, że coś zapisałeś…” zostaje).

**Contract**: Nowy akapit (po regule ilości dla `add_recipe`, l. 29) wymagający: (a) przed `add_recipe` jedno wywołanie `find_ingredients` ze wszystkimi składnikami przepisu; (b) w `add_recipe` używać nazw z wyniku dosłownie, a przy odpowiedzi „pasuje kilka” zapytać użytkownika, którego użyć; (c) nie masz internetu ani dostępu do bazy składników poza narzędziami i nigdy nie twierdzisz, że coś wyszukałeś, dodałeś do bazy albo znasz makro z internetu; (d) składnik, którego nie ma w katalogu, zapisze się jako nowy bez wartości odżywczych — powiedz o tym wprost, gdy szkic takie ma (wiesz z treści karty szkicu), i nie podawaj własnych liczb makro jako danych z bazy. Odniesienie do `find_ingredients` także przy przepisie z linku (reguła l. 33): po `read_recipe_page` ten sam krok przed `add_recipe`.

#### 2. Opis `add_recipe`

**File**: `src/lib/assistant/add-recipe.ts` (`addRecipeAction.description`; opis `name` w `modelLineSchema` l. 32 tylko jeśli mówi coś sprzecznego)

**Intent**: Opis narzędzia (drugie miejsce, które model czyta) wzmacnia tę samą regułę.

**Contract**: Do opisu dochodzi zdanie: nazwy składników najpierw sprawdź narzędziem `find_ingredients` i użyj nazw z katalogu dosłownie; składnik spoza katalogu zapisze się bez wartości odżywczych. Bez zmiany schemy wejścia (kontrakt payloadu szkicu i integralność zostają nietknięte).

#### 3. Treść karty w wyniku szkicu

**File**: `src/lib/assistant/chat.ts` (`proposeDraft`), `src/lib/assistant/chat.test.ts`

**Intent**: Model ma zobaczyć to, co zobaczy członek — w tym „(nowy składnik)” i „Nie wliczono do makro” — żeby jego tekst się z tym zgadzał.

**Contract**: Wynik szkicu: `Szkic ${draft.id} czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.` + nowa linia + „Tak wygląda szkic, który zobaczy użytkownik:” + treść `summary` (dla wszystkich akcji; jedno miejsce, bez haka per akcja). Treść zawiera dane członka, ale wraca do modelu w tej samej turze i nie jest logowana. Asercja `chat.test.ts:242` (dokładna równość) zmienia się na zawieranie pierwszego zdania i `summary`; wymaganie się zmieniło.

#### 4. Prawdziwy komunikat po zapisie

**File**: `src/lib/assistant/add-recipe.ts` (`recipeSavedMessage`), `add-recipe.test.ts:351`, `add-recipe.integration.test.ts:225`

**Intent**: Komunikat nie obiecuje akcji, której członek nie ma.

**Contract**: Dla niepełnego makro: „Dodano przepis „X”. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.” (bez „uzupełnij”). Pozostałe warianty bez zmian. Dwie asercje z dotychczasowym tekstem zmieniają się razem z komunikatem (zmiana wymagania, wskazana w ramie).

#### 5. Testy sentinel tekstów dla modelu

**File**: `src/lib/assistant/chat.test.ts`, `src/lib/assistant/add-recipe.test.ts`

**Intent**: Zabezpieczyć kluczowe zdania przed przypadkowym usunięciem (zachowania modelu nie da się przetestować jednostkowo).

**Contract**: Test czyta `system` z `createMessage.mock.calls[0][0]` (wzorzec l. 189-195) i sprawdza obecność: nazwy `find_ingredients`, zdania o braku internetu/dostępu do bazy oraz o składniku bez wartości odżywczych, i dalej zdania „Nigdy nie twierdź, że coś zapisałeś”. Test `addRecipeAction.description` zawiera `find_ingredients`.

#### 6. Test integracyjny przepływu

**File**: `src/lib/assistant/add-recipe.integration.test.ts`

**Intent**: Na prawdziwej bazie z modelem udawanym sprawdzić cały łańcuch: `find_ingredients` → `add_recipe` z nazwą z katalogu → karta bez „(nowy składnik)” dla znanego, z „(nowy składnik)” dla nieznanego, a wynik szkicu dla modelu zawiera treść karty.

**Contract**: Model udawany: wywołanie 1 `find_ingredients` (znany + nieznany składnik), wywołanie 2 `add_recipe` z nazwą z katalogu i nieznanym, wywołanie 3 tekst końcowy. Wzorzec harnessu jak w `recipe-from-link.integration.test.ts` (wstrzyknięte `readTools`).

### Success Criteria:

#### Automated Verification:

- Testy tekstów i wyniku szkicu przechodzą (sentinel promptu, opisu `add_recipe`, wynik szkicu z treścią karty, nowy komunikat po zapisie): `npm test -- assistant`
- Test integracyjny przepływu przechodzi (karta: znany składnik bez „(nowy składnik)”, nieznany z; tool result szkicu zawiera treść karty; po zatwierdzeniu komunikat bez „uzupełnij”): `npm run test:integration`
- Cały zestaw unit: `npm test`
- Lint: `npm run lint`
- Sprawdzenie typów Astro: `npx astro check`
- Strażnik tokenów UI: `npm run lint:ui`
- Build: `npm run build`

#### Manual Verification:

- Próba z żywym modelem (`npm run dev`, czat): poproś o przepis ze składnikami o nazwach spotykanych w twoim katalogu inaczej niż w prośbie (np. „mąka” przy katalogu „Mąka pszenna”) — karta szkicu pokazuje nazwę z katalogu bez „(nowy składnik)”, a gdy pasuje kilka pozycji, agent pyta, którą wybrać.
- Poproś o przepis ze składnikiem, którego na pewno nie ma w katalogu — bąbel agenta mówi wprost, że składnik zapisze się jako nowy bez wartości odżywczych, i nie twierdzi, że sprawdził internet, dodał do bazy ani zna makro; karta ma „(nowy składnik)” i „Nie wliczono do makro”.
- Przepis podany linkiem (jeśli masz stronę pod ręką): ten sam krok z `find_ingredients` przed szkicem, tekst zgodny z kartą.
- Po zatwierdzeniu szkicu z nowym składnikiem komunikat na karcie nie mówi „uzupełnij wartości”.
- Czat nie wyczerpuje limitu wywołań przy przepisie z linkiem i wieloma składnikami (odpowiedź przychodzi, bez komunikatu o błędzie).

**Implementation Note**: Po zakończeniu fazy i zielonych kontrolach automatycznych zatrzymaj się i poczekaj na potwierdzenie człowieka, że ręczne próby się powiodły, zanim przejdziesz dalej. Pola wyboru dla tych pozycji żyją w sekcji `## Progress` na dole planu.

---

## Testing Strategy

### Unit Tests:

- `ingredient-match.test.ts`: reguły dopasowania i przypadki brzegowe (poniżej).
- `find-ingredients.test.ts`: definicja narzędzia, trzy warianty wyniku, limit kandydatów, walidacja wejścia, propagacja błędu katalogu.
- `chat.test.ts`: kontekst narzędzia odczytu (`supabase`, `userId`, `memberUrls`), limit 5, wynik szkicu z treścią karty, sentinel promptu, `failureMessage` narzędzia.
- `add-recipe.test.ts`: komunikat po zapisie, sentinel opisu narzędzia.

Przypadki brzegowe dopasowania (nieokreślone terminy z prośby): „pasuje” znaczy równość lub zawieranie po normalizacji, nie podobieństwo; „kilka równie pasujących” = więcej niż jedna nazwa spełnia regułę zawierania przy braku dokładnej; dokładna nazwa wygrywa nawet, gdy inne ją zawierają (np. „Mleko” przy „Mleko 2%”).

### Integration Tests:

- `find_ingredients` na seedzie (found/ambiguous/none; brak zapisu do `ingredients`).
- Przepływ czatu z modelem udawanym: `find_ingredients` → `add_recipe` → karta i wynik szkicu.

### Manual Testing Steps:

1. `npm run dev`, zaloguj się, otwórz czat; poproś o przepis ze składnikami „znanymi pod inną nazwą” — sprawdź kartę.
2. Poproś o przepis ze składnikiem spoza katalogu — porównaj bąbel agenta z kartą szkicu.
3. Zatwierdź szkic z nowym składnikiem — sprawdź komunikat po zapisie i makro przepisu.

## Performance Considerations

Jedno dodatkowe wywołanie modelu na przepis (`find_ingredients`) i jedno zapytanie o nazwy katalogu (ten sam koszt co formularz przepisu); katalog jest mały. Treść karty w wyniku szkicu dodaje kilkaset tokenów do jednego wywołania. Limit 10 USD/mies. (`prd.md:143`) nie jest zagrożony; koszt do obserwacji w ręcznej próbie.

## Migration Notes

Brak migracji bazy. Zmiana jest wsteczna: istniejące szkice i przepisy działają bez zmian; zmienia się tylko tekst komunikatu po zapisie dla nowych zatwierdzeń.

## References

- Frame: `context/changes/agent-unknown-ingredients/frame.md`
- Wzorzec narzędzia odczytu: `src/lib/assistant/read-recipe-page.ts:41-93`, testy `read-recipe-page.test.ts`
- Wzorzec dopasowania: `src/lib/services/recipe-match.ts:31-50`, `src/lib/assistant/add-meal-to-plan.ts` (`problemForModel`, `MAX_CANDIDATES_LISTED`)
- Katalog: `src/lib/services/recipes-repository.ts:350-356`
- Decyzja F-01 (bez zewnętrznego API): `context/foundation/roadmap.md:90`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Wyszukiwanie składników w katalogu

#### Automated

- [x] 1.1 Testy dopasowywacza przechodzą: `npm test -- ingredient-match` — 850fca3
- [x] 1.2 Testy narzędzia `find_ingredients` przechodzą: `npm test -- find-ingredients` — 850fca3
- [x] 1.3 Testy pętli czatu i narzędzi odczytu przechodzą (limit 5, kontekst z sesją): `npm test -- assistant` — 850fca3
- [x] 1.4 Test integracyjny `find_ingredients` na seedzie, bez zapisu do `ingredients`: `npm run test:integration` — 850fca3
- [x] 1.5 Cały zestaw unit: `npm test` — 850fca3
- [x] 1.6 Lint: `npm run lint` — 850fca3
- [x] 1.7 Sprawdzenie typów Astro: `npx astro check` — 850fca3
- [x] 1.8 Strażnik tokenów UI: `npm run lint:ui` — 850fca3

### Phase 2: Szczery agent

#### Automated

- [x] 2.1 Testy tekstów i wyniku szkicu przechodzą (sentinel promptu, opis `add_recipe`, treść karty, komunikat po zapisie): `npm test -- assistant` — ad1de2b
- [x] 2.2 Test integracyjny przepływu przechodzi: `npm run test:integration` — ad1de2b
- [x] 2.3 Cały zestaw unit: `npm test` — ad1de2b
- [x] 2.4 Lint: `npm run lint` — ad1de2b
- [x] 2.5 Sprawdzenie typów Astro: `npx astro check` — ad1de2b
- [x] 2.6 Strażnik tokenów UI: `npm run lint:ui` — ad1de2b
- [x] 2.7 Build: `npm run build` — ad1de2b

#### Manual

- [x] 2.8 Znane składniki pod inną nazwą: karta pokazuje nazwę z katalogu, przy kilku pasujących agent pyta — ad1de2b
- [x] 2.9 Składnik spoza katalogu: agent mówi wprost, że zapisze się bez wartości odżywczych, nie twierdzi o internecie ani bazie; karta zgodna z bąblem — ad1de2b
- [x] 2.10 Przepis z linku: krok `find_ingredients` przed szkicem, tekst zgodny z kartą — ad1de2b
- [x] 2.11 Komunikat po zatwierdzeniu szkicu z nowym składnikiem nie mówi „uzupełnij wartości” — ad1de2b
- [x] 2.12 Przepis z linkiem i wieloma składnikami mieści się w limicie wywołań (jest odpowiedź, bez błędu) — ad1de2b
