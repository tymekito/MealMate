# Czat — dodaję przepis do bazy — Implementation Plan

## Overview

Slice S-05 z roadmapy (FR-016, FR-021). Członek pisze w `/chat` np. „Dodaj przepis: owsianka, 2 porcje, 80 g płatków owsianych, 300 ml mleka 2%, 1 banan; kroki: …”. Asystent proponuje przepis jako szkic, który pokazuje nazwę, porcje, składniki z ilościami, kroki oraz wyliczone kcal/B/T/W. Przepis trafia do bazy dopiero po „Zatwierdź”, tą samą drogą co formularz z S-02 (`saveRecipe`). Brakująca liczba porcji albo ilość składnika to dopytanie, nie zgadywanie. To pierwsza akcja w rejestrze asystenta z F-02; ten sam szkic wykorzysta S-06 (przepis z linku).

## Current State Analysis

- Szkielet F-02 jest gotowy, a rejestr akcji pusty: `assistantActions = []` (`src/lib/assistant/registry.ts:7`). Zarejestrowana akcja staje się narzędziem `strict` dla modelu (`toTools`, `src/lib/assistant/actions.ts:33`), model proponuje, serwer tworzy szkic (`proposeDraft`, `src/lib/assistant/chat.ts:46`), a `approveDraft` wykonuje `execute` dokładnie raz po ponownej walidacji payloadu (`src/lib/assistant/drafts.ts:52-70`).
- Karta szkicu pokazuje wyłącznie `summary` z zachowaniem łamania wierszy (`src/components/assistant/DraftCard.tsx:38`). `summarize(input)` jest synchroniczne i nie ma dostępu do bazy (`actions.ts:28`), więc nie policzy makro ani nie sprawdzi duplikatu nazwy.
- Zapis przepisu istnieje: `saveRecipe(supabase, null, input)` (`src/lib/services/recipes-repository.ts:206`) wywołuje funkcję SQL `save_recipe`, która dopasowuje składnik po nazwie bez rozróżniania wielkości liter albo tworzy nowy (`supabase/migrations/20261115120000_recipe_library.sql:199-205`). Nowy składnik nie ma wartości odżywczych (`ingredients.*_per_100g` są `null`), więc makro takiego przepisu jest niepełne.
- Walidację przepisu daje `recipeInputSchema` (`src/lib/services/recipes.ts:85`), a makro `summarizeRecipe` (`recipes.ts:126`) i `formatMacros` (`recipes.ts:184`). `computeNutrition` zwraca `missing` z nazwą składnika i powodem (`src/types.ts:40`).
- `z.toJSONSchema(recipeInputSchema)` działa, ale daje `minLength`, `maxLength`, `minimum`, `maximum`, `format: uuid` oraz `ingredientId` i `newName` jako osobne opcjonalne pola. Dla narzędzi `strict: true` to ryzyko: żadne dotychczasowe wywołanie modelu z narzędziami nie przeszło przez bramkę (rejestr był pusty), a mock tego nie wykryje.
- Katalog składników jest mały i wpisywany ręcznie (seed: 7 pozycji, `supabase/seed.sql:11-18`), więc można go w całości wczytać (`listIngredientNames`, `recipes-repository.ts:320`) i dopasować nazwy po stronie TS.
- Znana luka szkieletu F-02, której ten plan nie zmienia: właściciel może przez REST zmienić `payload` szkicu, a zapisze się nowy payload przy starym podsumowaniu (`src/lib/assistant/drafts.integration.test.ts`, blok characterization).

## Desired End State

Zalogowany członek w `/chat`:

- prosi o dodanie przepisu z kompletem danych i dostaje kartę szkicu z wieloliniowym podglądem: nazwa i porcje, lista składników z ilościami, kroki, makro łącznie i na porcję, oznaczenia i ostrzeżenia; przepisu nie ma jeszcze w `/recipes`;
- klika „Zatwierdź”: przepis trafia do biblioteki, a karta pokazuje „Dodano przepis „Owsianka” (306 kcal na porcję).”; „Odrzuć” nie zapisuje niczego;
- gdy brakuje liczby porcji albo ilości, asystent dopytuje i nie tworzy szkicu;
- składnik spoza katalogu jest w szkicu oznaczony „nowy składnik, brak wartości odżywczych”, a po zatwierdzeniu trafia do katalogu jak z formularza; makro nie liczy jego linii, co szkic wylicza w ostrzeżeniu;
- przy istniejącym przepisie o tej samej nazwie szkic zawiera linię „Masz już przepis o tej nazwie.”; decyzja należy do członka.

Weryfikacja: testy Vitest (jednostkowe i integracyjne na lokalnej bazie), `lint`, `astro check`, `build`, `smoke` oraz ręczne przejście z prawdziwym modelem lokalnie i na produkcji.

### Key Discoveries:

- Drzewo wywołań szkicu ma jedno miejsce, w którym brakuje kontekstu bazy: `proposeDraft` woła `action.summarize(parsed.data)` (`chat.ts:67`), a `runAssistantTurn` nie dostaje `supabase` ani `userId` (`AssistantTurnDeps`, `chat.ts:24-31`). Trasa czatu ma oba (`src/pages/api/assistant/chat.ts:46`, `:42`).
- `execute` już dostaje `{ supabase, userId }` (`actions.ts:6-9`), a trasa zatwierdzania buduje ten kontekst (`src/pages/api/assistant/drafts/[id]/approve.ts:30`); do propozycji wystarczy zrobić to samo.
- Błąd rzucony z `execute` trafia do szkicu jako `error` i jest pokazywany członkowi dosłownie (`drafts.ts:66-69`), więc komunikaty z `execute` muszą być po polsku.
- Rekordy `MissingLine` niosą `ingredientName` i powód (`types.ts:40-44`), więc ostrzeżenie o pominiętych liniach nie wymaga dodatkowych zapytań.
- Testy szkicu na prawdziwej bazie mają gotowy wzorzec: prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, prawdziwy `approveDraft` i dwóch użytkowników (`drafts.integration.test.ts`, harness `src/test/integration/supabase.ts`).

## What We're NOT Doing

- Zdjęcia przepisu z czatu (przepis z czatu nie ma `photo_path`), edycji istniejących przepisów i usuwania przez czat.
- Edycji szkicu przed zatwierdzeniem: zmiana to „Odrzuć” i nowa prośba.
- Importu z linku (S-06), dodawania dania do planu (S-07) i listy zakupów (S-08).
- Linku „Otwórz przepis” na karcie po zatwierdzeniu (sam komunikat; decyzja użytkownika) i zmian w `DraftCard`, schemacie `assistant_drafts` oraz w migracjach.
- Blokowania duplikatów nazw i pytania o nieznane składniki dodatkową turą modelu: duplikat to ostrzeżenie, nieznany składnik to oznaczenie.
- Naprawy luki edytowalnego `payload` szkicu (luka F-02, osobny temat testów izolacji).
- Podawania modelowi listy składników z katalogu w prompcie.

## Implementation Approach

1. **Kontrakt najpierw.** Faza 1 rozszerza `summarize` o kontekst i możliwość asynchroniczności oraz przekazuje kontekst przez `runAssistantTurn`, bez żadnej nowej akcji i bez zmiany zachowania. Dzięki temu refaktor jest weryfikowany osobno.
2. **Akcja `add_recipe` w jednym pliku.** Własny, prosty schemat dla modelu (składnik po nazwie, ilość, jednostka), pełna walidacja przez `recipeInputSchema` w refinemencie (limity i polskie komunikaty), podgląd składany z danych bazy, wykonanie przez `saveRecipe` i `getRecipe`. Czyste składanie tekstu jest wydzielone i testowane jednostkowo.
3. **Bramka na żywo.** Dopiero faza 3 sprawdza prawdziwy model przez prawdziwą bramkę, bo to jedyne miejsce, które potwierdzi akceptację schematu `strict`; potem wdrożenie bez migracji.

## Critical Implementation Details

- **Schemat narzędzia kontra walidacja.** Schemat przekazywany modelowi ma zawierać tylko proste słowa kluczowe (`type`, `properties`, `required`, `items`, `enum`, `description`); limity (długość nazwy, 1–50 składników, ilość > 0, porcje 1–50) egzekwuje refinement oparty na `recipeInputSchema`, który `z.toJSONSchema` pomija. Test sprawdza allowlistę słów kluczowych w wygenerowanym narzędziu, bo dopiero żywe wywołanie (faza 3) potwierdzi, które bramka akceptuje.
- **Podgląd to migawka, zapis to prawda.** Podgląd (makro, oznaczenie nowych składników, duplikat) liczy się w chwili propozycji, a zapis działa na aktualnym katalogu w chwili zatwierdzenia; różnica jest możliwa tylko wtedy, gdy ktoś zmieni katalog lub biblioteki pomiędzy tymi chwilami i jest akceptowana.

## Phase 1: Kontrakt akcji z dostępem do bazy

### Overview

`summarize` dostaje kontekst (`supabase`, `userId`) i może być asynchroniczne; `runAssistantTurn` przekazuje kontekst do `proposeDraft`, a trasa czatu go buduje. Zachowanie czatu się nie zmienia, rejestr nadal jest pusty.

### Changes Required:

#### 1. Kontrakt akcji

**File**: `src/lib/assistant/actions.ts`

**Intent**: Pozwolić akcji przygotować podgląd szkicu z danych bazy (makro, duplikaty), tak jak `execute` ma dostęp do bazy.

**Contract**: `summarize(input: TInput, ctx: AssistantActionContext): string | Promise<string>`. Akcje synchroniczne (testowe `addItem` w `actions.test.ts`, `chat.test.ts`, `drafts.integration.test.ts`) pozostają poprawne bez zmian. Zaktualizować komentarz kontraktu: podgląd może czytać z bazy, ale nie zapisuje.

#### 2. Przekazanie kontekstu przez turę czatu

**File**: `src/lib/assistant/chat.ts`

**Intent**: `proposeDraft` woła `summarize` z kontekstem i obsługuje jego awarię, żeby błąd odczytu bazy nie zrywał całej tury.

**Contract**:

- `AssistantTurnDeps` zyskuje `context: AssistantActionContext`.
- `await action.summarize(parsed.data, deps.context)`; wyjątek → `console.error` (z komentarzem eslint-disable jak w pozostałych miejscach repo) i wynik narzędzia `toolError(toolUse, "Nie udało się przygotować szkicu. Nie utworzono szkicu.")`, bez szkicu.
- Reszta pętli (limit wywołań, odmowa, ucięcie `max_tokens`) bez zmian.

#### 3. Trasa czatu

**File**: `src/pages/api/assistant/chat.ts`

**Intent**: Zbudować kontekst akcji dla tury.

**Contract**: do `runAssistantTurn` przekazać `context: { supabase, userId: context.locals.user.id }` (użytkownik jest już sprawdzony na początku trasy).

#### 4. Testy

**File**: `src/lib/assistant/chat.test.ts`

**Intent**: Pokryć nowe zachowanie kontraktu i zabezpieczyć dotychczasowe.

**Contract**: `setup()` dodaje `context` (atrapy `supabase`/`userId`). Nowe przypadki: `summarize` dostaje ten sam kontekst co tura; asynchroniczne `summarize` trafia do `createDraft` jako gotowy tekst; odrzucone `summarize` daje wynik narzędzia z `is_error` i brak wywołania `createDraft`. Pozostałe istniejące testy przechodzą bez zmian asercji.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Testy integracyjne szkiców i zatwierdzania nadal przechodzą: `npm run test:integration`

#### Manual Verification:

- Na `npm run dev` strona `/chat` odpowiada na zwykłą wiadomość bez błędu (rejestr pusty, brak narzędzi w wywołaniu modelu)

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 2: Akcja `add_recipe`

### Overview

Akcja czatu proponująca przepis: schemat dla modelu, podgląd szkicu z makro i ostrzeżeniami, zapis przez `saveRecipe`, komunikat po zatwierdzeniu, rejestracja i reguły dopytywania w prompcie. Testy jednostkowe i integracyjne.

### Changes Required:

#### 1. Zapytanie o duplikat nazwy

**File**: `src/lib/services/recipes-repository.ts`

**Intent**: Odpowiedzieć, czy członek ma już przepis o tej nazwie, bez ładowania biblioteki.

**Contract**: `recipeNameExists(supabase, name: string): Promise<boolean>`; porównanie bez rozróżniania wielkości liter przez `ilike` z `escapeLikePattern` (`recipes.ts:202`) na przyciętej nazwie, `limit(1)`; RLS ogranicza zapytanie do przepisów członka. Błąd Supabase rzuca `Error` z kontekstem, jak pozostałe funkcje pliku.

#### 2. Akcja `add_recipe`

**File**: `src/lib/assistant/add-recipe.ts` (nowy)

**Intent**: Cała akcja w jednym miejscu: schemat dla modelu, mapowanie na `RecipeInput`, składanie podglądu, wykonanie i komunikat wyniku.

**Contract**:

- **Nazwa i opis narzędzia:** `add_recipe`, opis po polsku z regułą: wywołać tylko gdy znane są nazwa, liczba porcji oraz ilość z jednostką każdego składnika; gdy czegoś brakuje, dopytać użytkownika, nie zgadywać ani nie wymyślać; jednostki to `g`, `kg`, `ml`, `l`, `piece` (sztuka), `tbsp` (łyżka), `tsp` (łyżeczka), `cup` (szklanka).
- **`inputSchema`:** obiekt `{ name: string, servings: number(integer), steps?: string, ingredients: { name: string, quantity: number, unit: enum(measure_unit) }[] }` bez limitów w schemacie JSON; `superRefine` przekłada wejście na `RecipeInput` (`ingredients[].name` → `newName`) i przepuszcza przez `recipeInputSchema`, zgłaszając jej polskie komunikaty z poprawnymi ścieżkami. Wejście modelu nie zawiera `ingredientId`.
- **`summarize(input, ctx)`:**
  - nazwy składników dopasowuje do katalogu przez `listIngredientNames` (porównanie po przycięciu i zmniejszeniu liter); znane linie wchodzą do `summarizeRecipe` (`loadIngredientCatalog` dla ich identyfikatorów), nieznane są oznaczone jako nowe;
  - duplikat sprawdza `recipeNameExists`;
  - wynik to wieloliniowy tekst: nagłówek z nazwą i liczbą porcji, lista składników (`formatQuantity` + `unitAmountLabel` z `shopping-list.ts:133,155` dla jednostek, które obsługuje, a skróty `kg`/`l` jak w `unitLabel`), kroki w całości (pomijane, gdy puste), makro łącznie i na porcję (`formatMacros`), linia ostrzeżenia z pominiętymi liniami (nowe składniki oraz `MissingLine` z `missingReasonLabel`), linia „Masz już przepis o tej nazwie.” przy duplikacie.
  - składanie tekstu z już rozwiązanych danych jest osobną czystą funkcją (testowalną bez bazy).
- **`execute(ctx, input)`:** `saveRecipe(ctx.supabase, null, recipeInput)`; każdy wyjątek z zapisu logowany i zamieniony na `Error` z polskim komunikatem („Nie udało się zapisać przepisu. Spróbuj ponownie.”). Po zapisie `getRecipe` dla komunikatu: „Dodano przepis „<nazwa>” (<kcal> kcal na porcję).” oraz, gdy makro niepełne, zdanie „Makro jest niepełne — uzupełnij wartości odżywcze składników.”; brak wyniku `getRecipe` daje komunikat bez makro.
- Nic w tym pliku nie zapisuje przed zatwierdzeniem: `summarize` tylko czyta.

#### 3. Rejestr i prompt

**File**: `src/lib/assistant/registry.ts`, `src/lib/assistant/chat.ts`

**Intent**: Udostępnić akcję modelowi i nauczyć go dopytywać zamiast zgadywać.

**Contract**: `assistantActions = [addRecipeAction]` (w razie potrzeby z rzutowaniem na `AssistantAction`, jak w testach). W `SYSTEM_PROMPT` dopisać regułę: przy prośbie o dodanie przepisu użyć `add_recipe` dopiero po zebraniu nazwy, liczby porcji i ilości każdego składnika; braki zgłosić użytkownikowi pytaniem; nigdy nie podawać wymyślonych ilości.

#### 4. Testy jednostkowe

**File**: `src/lib/assistant/add-recipe.test.ts` (nowy), `src/lib/assistant/actions.test.ts`

**Intent**: Pokryć schemat, szczelność schematu narzędzia, składanie podglądu i komunikat wyniku.

**Contract**:

- `inputSchema`: poprawne wejście; brak porcji i ilość ≤ 0, zła jednostka, pusta nazwa, 51 składników odrzucone z polskim komunikatem; `steps` opcjonalne; `toRecipeInput` mapuje nazwy na `newName`.
- Narzędzie z `toTools([addRecipeAction])`: `strict: true`, `additionalProperties: false`, a zbiór słów kluczowych w całym schemacie mieści się w allowliście (`type`, `properties`, `required`, `items`, `enum`, `description`, `additionalProperties`).
- Podgląd: komplet makro łącznie i na porcję; składnik nowy oznaczony; składnik z katalogu bez wartości odżywczych (`przyprawa domowa` z seeda) i jednostka bez przelicznika (np. `piece` dla mąki) trafiają do ostrzeżenia z powodem; duplikat dodaje linię; puste kroki pomijają sekcję; kroki pokazane w całości.
- Komunikat wyniku dla makro kompletnego i niepełnego.
- `actions.test.ts`: asercja pustego rejestru (`toTools(assistantActions)` równe `[]`) zastąpiona sprawdzeniem, że rejestr zawiera `add_recipe` jako narzędzie `strict`.

#### 5. Testy integracyjne

**File**: `src/lib/assistant/add-recipe.integration.test.ts` (nowy)

**Intent**: Potwierdzić na prawdziwej bazie, że nic nie jest zapisywane przed zatwierdzeniem i że zatwierdzenie zapisuje to, co pokazał szkic.

**Contract**: wzorzec z `drafts.integration.test.ts` (prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, `createAssistantRepository`, `approveDraft`; harness `createUserPair`, `uniqueName`). Przypadki, każdy z własnymi nazwami: (1) propozycja z katalogowymi składnikami tworzy szkic `pending`, w bazie nie przybywa przepisu, a tekst zawiera makro zgodne z wartościami z `src/test/fixtures/seed-catalog.ts`; (2) zatwierdzenie zapisuje przepis z liniami w kolejności i makro równym szkicowi, a komunikat zawiera kcal na porcję; (3) nowy składnik (unikalna nazwa) jest oznaczony w szkicu, a po zatwierdzeniu istnieje raz w katalogu bez wartości odżywczych; ta sama nazwa wpisana inną wielkością liter nie tworzy drugiego składnika; (4) duplikat nazwy dodaje ostrzeżenie, a zatwierdzenie i tak zapisuje drugi przepis; (5) odrzucenie nie zapisuje niczego; (6) nieprawidłowe wejście (brak porcji) daje `is_error` i brak szkicu.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Testy integracyjne `add_recipe` przechodzą: `npm run test:integration`

**Implementation Note**: Ta faza nie ma kroków ręcznych; ręczne przejście z prawdziwym modelem jest w fazie 3. Po zielonej weryfikacji automatycznej przejdź do fazy 3.

---

## Phase 3: Weryfikacja na żywo i wdrożenie

### Overview

Sprawdzenie, że prawdziwy model przez prawdziwą bramkę przyjmuje narzędzie `strict`, że szkic i zatwierdzenie działają w przeglądarce, oraz wdrożenie (bez migracji).

### Changes Required:

#### 1. Poprawki po żywym przebiegu (warunkowo)

**File**: `src/lib/assistant/add-recipe.ts`

**Intent**: Jeśli bramka odrzuci którykolwiek element schematu narzędzia (błąd `model_error` albo 400 z komunikatem o schemacie), uprościć schemat do akceptowanego zestawu, zachowując walidację w refinemencie.

**Contract**: bez zmiany interfejsu akcji; test allowlisty z fazy 2 zostaje zaktualizowany do faktycznie akceptowanego zbioru słów kluczowych. Jeśli żywy przebieg nie zgłosi problemów, brak zmian w kodzie.

#### 2. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić polecenie na wdrożonym adresie. Zmiana nie ma migracji ani nowych sekretów (klucz bramki istnieje od F-02).

**Contract**: `npm run deploy`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test przechodzi na lokalnym preview: `npm run smoke`
- Testy integracyjne przechodzą: `npm run test:integration`

#### Manual Verification:

- Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`): prośba o przepis z pełnymi danymi daje kartę szkicu z nazwą, porcjami, składnikami, krokami i makro, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem przepisu nie ma w `/recipes`
- „Zatwierdź” pokazuje komunikat „Dodano przepis …”, a przepis w `/recipes` ma to samo makro co szkic; „Odrzuć” nie zapisuje niczego
- Prośba bez liczby porcji albo bez ilości składnika kończy się pytaniem asystenta, a nie szkicem
- Składnik spoza katalogu jest oznaczony w szkicu; po zatwierdzeniu widać go na przepisie jako pominięty w makro, a w podpowiedziach składników w formularzu
- Przepis o istniejącej nazwie ma w szkicu ostrzeżenie „Masz już przepis o tej nazwie.”
- Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość)
- Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

- `src/lib/assistant/chat.test.ts`: kontekst przekazywany do `summarize`; `summarize` asynchroniczne; odrzucone `summarize` bez szkicu.
- `src/lib/assistant/add-recipe.test.ts`: schemat (wejścia poprawne i błędne, komunikaty po polsku), mapowanie nazw, szczelność narzędzia (allowlista słów kluczowych), składanie podglądu (makro, nowy składnik, brak wartości odżywczych, brak przelicznika, duplikat, kroki), komunikat po zapisie.
- `src/lib/assistant/actions.test.ts`: rejestr udostępnia `add_recipe` jako narzędzie `strict`.

### Integration Tests:

- `src/lib/assistant/add-recipe.integration.test.ts` na lokalnym Supabase: nic nie zapisuje się przed zatwierdzeniem; zatwierdzenie zapisuje przepis zgodny ze szkicem; nowy składnik raz w katalogu bez wartości odżywczych; duplikat nazwy; odrzucenie; wejście nieprawidłowe.
- Istniejące testy szkiców i izolacji (`drafts.integration.test.ts`, `src/test/api/isolation.integration.test.ts`) pozostają zielone bez zmian.

### Manual Testing Steps:

1. Lokalnie przejść scenariusze z fazy 3 z prawdziwym modelem (`npm run dev`).
2. Po wdrożeniu powtórzyć przepływ z telefonu jedną ręką.

## Performance Considerations

- Każda tura czatu niesie teraz definicję narzędzia, co zwiększa liczbę tokenów wejściowych o kilkaset tokenów na wywołanie; przy Haiku 5.5 i limicie 9 USD/mies. z F-02 to pomijalne, a faza 3 zapisuje faktyczny koszt tury.
- Podgląd wykonuje stałą liczbę zapytań: lista nazw katalogu, katalog dla znanych składników (składniki i przeliczniki) oraz zapytanie o duplikat. Katalog jest rodzinnej skali, więc wczytanie wszystkich nazw jest tanie.

## Migration Notes

- Brak migracji i nowych sekretów. Wdrożenie to `npm run deploy`.
- Wycofanie: usunięcie `addRecipeAction` z rejestru wyłącza polecenie; istniejące szkice `add_recipe` zostałyby oznaczone jako „Nieznana akcja” przy zatwierdzeniu (`drafts.ts:56`), więc przed wycofaniem warto rozpatrzyć oczekujące szkice.
- Kontrakt dla S-06: ten sam `add_recipe` (lub jego `execute` i podgląd) obsłuży szkic przepisu z linku; S-06 dokłada tylko pobranie i odczyt strony.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-05, PRD refs FR-016, FR-021)
- PRD: `context/foundation/prd.md` (FR-016, FR-021, US-02, Guardrails „czat nie dodaje po cichu”)
- Szkielet F-02: `context/archive/2026-11-11-chat-assistant-scaffold/plan-brief.md`, `src/lib/assistant/{actions,chat,drafts,registry,repository}.ts`
- Zapis przepisu: `src/lib/services/recipes-repository.ts:206`, `supabase/migrations/20261115120000_recipe_library.sql:199-205`, `src/lib/services/recipes.ts:85`
- Wzorzec testu szkicu na prawdziwej bazie: `src/lib/assistant/drafts.integration.test.ts`, `src/test/integration/supabase.ts`
- Znana luka szkieletu (poza zakresem): blok characterization w `src/lib/assistant/drafts.integration.test.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Kontrakt akcji z dostępem do bazy

#### Automated

- [x] 1.1 Testy jednostkowe przechodzą: `npm test` — 15cbd7b
- [x] 1.2 Lint przechodzi: `npm run lint` — 15cbd7b
- [x] 1.3 Sprawdzenie typów przechodzi: `npx astro check` — 15cbd7b
- [x] 1.4 Testy integracyjne szkiców i zatwierdzania nadal przechodzą: `npm run test:integration` — 15cbd7b

#### Manual

- [x] 1.5 Na `npm run dev` strona `/chat` odpowiada na zwykłą wiadomość bez błędu (rejestr pusty, brak narzędzi w wywołaniu modelu) — 15cbd7b

### Phase 2: Akcja `add_recipe`

#### Automated

- [x] 2.1 Testy jednostkowe przechodzą: `npm test` — ce42806
- [x] 2.2 Lint przechodzi: `npm run lint` — ce42806
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — ce42806
- [x] 2.4 Build przechodzi: `npm run build` — ce42806
- [x] 2.5 Testy integracyjne `add_recipe` przechodzą: `npm run test:integration` — ce42806

### Phase 3: Weryfikacja na żywo i wdrożenie

#### Automated

- [x] 3.1 Testy jednostkowe przechodzą: `npm test` — 2eb71b4
- [x] 3.2 Lint przechodzi: `npm run lint` — 2eb71b4
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — 2eb71b4
- [x] 3.4 Build przechodzi: `npm run build` — 2eb71b4
- [x] 3.5 Smoke test przechodzi na lokalnym preview: `npm run smoke` — 2eb71b4
- [x] 3.6 Testy integracyjne przechodzą: `npm run test:integration` — 2eb71b4

#### Manual

- [x] 3.7 Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`): prośba o przepis z pełnymi danymi daje kartę szkicu z nazwą, porcjami, składnikami, krokami i makro, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem przepisu nie ma w `/recipes` — 2eb71b4
- [x] 3.8 „Zatwierdź” pokazuje komunikat „Dodano przepis …”, a przepis w `/recipes` ma to samo makro co szkic; „Odrzuć” nie zapisuje niczego — 2eb71b4
- [x] 3.9 Prośba bez liczby porcji albo bez ilości składnika kończy się pytaniem asystenta, a nie szkicem — 2eb71b4
- [x] 3.10 Składnik spoza katalogu jest oznaczony w szkicu; po zatwierdzeniu widać go na przepisie jako pominięty w makro, a w podpowiedziach składników w formularzu — 2eb71b4
- [x] 3.11 Przepis o istniejącej nazwie ma w szkicu ostrzeżenie „Masz już przepis o tej nazwie.” — 2eb71b4
- [x] 3.12 Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość) — 2eb71b4
- [x] 3.13 Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką — 2eb71b4
