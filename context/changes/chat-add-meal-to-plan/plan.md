# Czat — dodaję danie do planu dnia — Implementation Plan

## Overview

Slice S-07 z roadmapy (FR-017, FR-021, US-01). Członek pisze w `/chat` np. „Dodaj owsiankę na jutro” albo „owsianka na jutro, kurczak na pojutrze”. Asystent dopasowuje nazwę do przepisu z biblioteki członka i proponuje szkic: po jednej linii na posiłek (dzień, przepis, porcje, kcal) oraz sumę każdego dotkniętego dnia na tle celu po dodaniu. Posiłki trafiają do planu dopiero po „Zatwierdź”, jednym atomowym zapisem, tą samą ścieżką danych co formularz `/plan/[date]/add`. Przy niejednoznacznej albo nieznanej nazwie szkic nie powstaje: asystent dostaje listę pasujących przepisów i dopytuje członka, zamiast zgadywać. To trzecie polecenie czatu na szkielecie F-02.

## Current State Analysis

- Zapis posiłku istnieje: `addMealToPlan(supabase, {date, recipeId, servings})` sprawdza, czy przepis należy do członka, i wstawia wiersz (`src/lib/services/meal-plan-repository.ts:105`). Politykę własności egzekwuje też RLS (`meal_plan_entries_insert_authenticated`, `supabase/migrations/20261115130000_meal_plan.sql:43`), więc jeden obcy przepis odrzuca cały `insert`. Plan nie ma slotów posiłków, kolumn „pora dnia” ani ograniczenia unikalności: ten sam przepis można dodać do dnia wielokrotnie.
- Walidacja istnieje: `mealPlanInputSchema` waliduje dzień (`isPlanDate`, lata 2000–2099) i porcje 0,5–20 co 0,5 z polskimi komunikatami (`src/lib/services/meal-plan.ts:75-92`). Formularz domyślnie ustawia 1 porcję (`AddMealView.astro`).
- Obliczenia dnia są gotowe i czyste: `summarizePlanMeal(entry, catalog)` (`meal-plan.ts:110`), `summarizeDay(date, meals, target)` (`:140`), `kcalProgress` (`:125`), `pickTargetForDate(targets, date)` (`daily-targets.ts:93`). `getDayPlan` składa je dla jednego dnia, ale robi to osobnym zestawem zapytań na dzień, więc dla wielu dni byłoby to zbyt drogie (`meal-plan-repository.ts:84`).
- Biblioteka przepisów: `listRecipes` ładuje przepisy z makro, ale robi to trzema zapytaniami na wywołanie (`recipes-repository.ts:68`); dla wielu fraz oznaczałoby to dziesiątki zapytań. Prosta lista samych nazw dla przepisów nie istnieje (jest tylko `listIngredientNames` dla składników, `:336`).
- Mechanizm szkicu z S-05/S-08 jest sprawdzony: `summarize(input, ctx)` czyta bazę i może rzucić `DraftRejectedError`, którego polski komunikat trafia do modelu jako wynik narzędzia (`src/lib/assistant/actions.ts:11`, `chat.ts:87`). Pasuje to do ścieżki dopytania. Prompt systemowy zawiera już datę i reguły dat, ale reguły są wpisane w zdanie o liście zakupów (`chat.ts:23`).
- `execute` dostaje tylko `{supabase, userId}`, a payload szkicu musi być idempotentny (`parse(parse(x)) = parse(x)`; `actions.ts:22-26`). Model nie zna identyfikatorów przepisów, więc payload niesie nazwy, a identyfikatory trzeba ustalić ponownie przy zatwierdzeniu.
- Znana luka szkieletu F-02, której ten plan nie zmienia: właściciel może przez REST zmienić `payload` szkicu, a zapisze się nowy payload przy starym podsumowaniu (blok characterization w `src/lib/assistant/drafts.integration.test.ts`).

## Desired End State

Zalogowany członek w `/chat`:

- pisze „dodaj owsiankę na jutro” i dostaje kartę szkicu: „Dodać do planu 1 posiłek?”, linia „Jutro, sob. 28.11: Owsianka — 1 porcja, 306 kcal” oraz „Po dodaniu — sob. 28.11: 1450 z 2000 kcal”. Przed zatwierdzeniem posiłku nie ma na `/plan`;
- pisze „owsianka na jutro, kurczak na pojutrze” i dostaje jedną kartę z dwoma posiłkami, jedno „Zatwierdź” dodaje oba;
- klika „Zatwierdź”: posiłki trafiają do planu, a karta pokazuje „Dodano do planu: 2 posiłki. Zobaczysz je na stronie Plan.”; „Odrzuć” niczego nie zapisuje;
- nie podaje dnia: asystent pyta o dzień; nie podaje porcji: szkic pokazuje „1 porcja”;
- podaje nazwę pasującą do kilku przepisów (np. „Owsianka z bananem”, „Owsianka z jagodami”): asystent wypisuje je i pyta, o który chodzi; podaje nazwę, której nie ma w bibliotece: asystent mówi to wprost. W obu przypadkach nie powstaje szkic;
- dodaje przepis, który już jest w planie tego dnia: szkic ostrzega, a zatwierdzenie i tak go dodaje.

Weryfikacja: testy Vitest (jednostkowe i integracyjne na lokalnej bazie), `lint`, `astro check`, `build`, `smoke` oraz ręczne przejście z prawdziwym modelem lokalnie i na produkcji.

### Key Discoveries:

- Zapytania w podglądzie muszą być ograniczone liczbą dni i przepisów, a nie rosnąć liniowo: jedna lista nazw przepisów dopasowana w TS, jedno zapytanie o składniki dopasowanych przepisów, jedno o plan wszystkich dni, jedno o cele i jedno o katalog składników (łącznie kilka zapytań dla do 21 posiłków). Ten sam wzorzec „wczytaj całość i dopasuj w TS” stosuje `add_recipe` dla nazw składników (`add-recipe.ts`, `listIngredientNames`).
- Nowy posiłek można policzyć tym samym kodem co plan: wystarczy nadać przepisowi kształt `PlanEntry` (porcje przepisu, linie składników) i przepuścić przez `summarizePlanMeal`, więc liczby w szkicu zgadzają się z tym, co potem pokaże `/plan`.
- Wiele posiłków można zapisać atomowo jednym `insert` wielu wierszy: zapis jednej instrukcji w Postgresie jest transakcyjny, a polityka wstawiania odrzuca całość, gdy choć jeden przepis nie należy do członka.
- Payload przechowuje nazwy z wejścia modelu, więc `execute` ustala przepisy na nowo; zmiana biblioteki między propozycją a zatwierdzeniem kończy się polskim błędem na karcie (podgląd jest migawką, zapis jest prawdą, jak w S-05 i S-08).
- Testy szkicu na prawdziwej bazie mają gotowy wzorzec: prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, prawdziwy `approveDraft`, dwóch użytkowników (`create-shopping-list.integration.test.ts`, `add-recipe.integration.test.ts`).

## What We're NOT Doing

- Usuwania i przenoszenia posiłków przez czat (FR-023 i FR-025 pozostają w formularzu) oraz zmiany porcji istniejącego posiłku.
- Pór posiłków („na obiad”): plan ich nie ma; asystent ignoruje takie słowa albo mówi, że planuje tylko dzień. Bez zmian w schemacie.
- Dopasowania rozmytego (literówki, odmiana, brak polskich znaków): model ma podawać nazwę w mianowniku jak w bibliotece, a nietrafienie kończy się odmową i dopytaniem.
- Podawania modelowi listy przepisów członka w prompcie (decyzja: dopasowanie po frazie w akcji).
- Zakresu dat innego niż formularz: każdy poprawny dzień kalendarzowy 2000–2099, bez okna od dziś; brak dnia to pytanie, nie domyślne „dziś”.
- Domyślnych porcji innych niż 1 i pytania o porcje.
- Edycji szkicu przed zatwierdzeniem: zmiana to „Odrzuć” i nowa prośba.
- Zmian w `DraftCard`, schemacie `assistant_drafts`, migracjach i RLS.
- Naprawy luki edytowalnego `payload` szkicu (luka F-02, osobny temat testów izolacji).
- Prompt cachingu i zmiany modelu.

## Implementation Approach

1. **Dane i dopasowanie najpierw.** Faza 1 dodaje czyste dopasowanie nazwy do przepisu i funkcje repozytorium (nazwy przepisów, przepisy ze składnikami, cele, atomowy zapis wielu posiłków), bez żadnej zmiany w czacie. Dopasowanie nazwy jest sercem tej zmiany i testuje się je osobno, bez modelu.
2. **Akcja `add_meal_to_plan` w jednym pliku**, z prostym schematem dla modelu (lista posiłków: nazwa przepisu, dzień, opcjonalne porcje), pełną walidacją w refinemencie (reguły formularza), jednym wspólnym krokiem „ustal przepisy” dla podglądu i wykonania, podglądem składanym czystą funkcją i wykonaniem przez `addMealsToPlan`.
3. **Bramka na żywo.** Faza 3 sprawdza prawdziwy model przez prawdziwą bramkę (schemat `strict`, dopasowanie nazw, dopytywanie), potem wdrożenie bez migracji.

## Critical Implementation Details

- **Reguła dopasowania nazwy** (jedna, współdzielona przez podgląd i wykonanie): po przycięciu, zwinięciu spacji i zmniejszeniu liter (`toLocaleLowerCase("pl")`) nazwa równa frazie wygrywa nawet wtedy, gdy inne nazwy ją zawierają; wiele nazw równych frazie (dwa przepisy o tej samej nazwie) to niejednoznaczność; bez równości jedno trafienie „nazwa zawiera frazę” jest dopasowaniem, wiele to niejednoznaczność, zero to brak. Pusta fraza to brak.
- **Schemat narzędzia kontra walidacja.** Jak w `add_recipe` i `create_shopping_list`: schemat dla modelu zawiera tylko proste słowa kluczowe (`type`, `properties`, `required`, `items`, `description`, `additionalProperties`; porcje są opcjonalnym polem), a reguły (1–21 posiłków, poprawny dzień, porcje 0,5–20 co 0,5, niepusta nazwa) egzekwuje refinement oparty na polach `mealPlanInputSchema`. Parsowanie jest idempotentne: schemat niczego nie przekształca, domyślne 1 porcja jest stosowane w podglądzie i wykonaniu, nie w payloadzie.
- **Nic nie zapisuje przed zatwierdzeniem**: `summarize` tylko czyta. Zapis wielu posiłków ma być jednym `insert`, żeby błąd jednego wiersza nie zostawiał połowy planu.

## Phase 1: Dane i dopasowanie nazw

### Overview

Czyste dopasowanie nazwy do przepisu oraz funkcje repozytorium potrzebne akcji: lista nazw przepisów, przepisy ze składnikami, lista celów dziennych i atomowe dodanie wielu posiłków. Brak zmian w czacie, rejestrze i UI; formularz planu działa jak dotąd.

### Changes Required:

#### 1. Dopasowanie nazwy do przepisu

**File**: `src/lib/services/recipe-match.ts` (nowy)

**Intent**: Jedno miejsce, które mówi, który przepis ma na myśli fraza członka, albo że nie wiadomo.

**Contract**: `matchRecipeName(recipes: { id: string; name: string }[], phrase: string): RecipeMatch`, gdzie `RecipeMatch = { kind: "found"; recipe } | { kind: "none" } | { kind: "ambiguous"; candidates: recipe[] }` (kandydaci posortowani po nazwie). Reguła z „Critical Implementation Details”. Funkcja czysta, bez bazy.

#### 2. Funkcje repozytorium przepisów i planu

**File**: `src/lib/services/recipes-repository.ts`, `src/lib/services/meal-plan-repository.ts`, `src/lib/services/daily-targets-repository.ts`

**Intent**: Dostarczyć dane potrzebne akcji w stałej liczbie zapytań i zapis wielu posiłków w jednym kroku.

**Contract**:

- `listRecipeNames(supabase): Promise<{ id: string; name: string }[]>`: jedno zapytanie, posortowane po nazwie; RLS ogranicza do przepisów członka.
- `loadRecipesForPlan(supabase, ids: string[]): Promise<Map<string, { name: string; servings: number; lines: QuantityLine[] }>>`: jedno zapytanie z osadzonymi składnikami w kolejności przepisu, ten sam kształt co `PlanEntry.recipe` (`meal-plan-repository.ts:37`); nieistniejące id nie trafiają do mapy; pusta lista id daje pustą mapę bez zapytania.
- `listTargets(supabase): Promise<DailyTarget[]>`: wszystkie cele członka jednym zapytaniem (wybór celu dla dnia robi `pickTargetForDate`).
- `addMealsToPlan(supabase, inputs: MealPlanInput[]): Promise<{ ids: string[] }>`: pusta lista → pusta odpowiedź bez zapytania; jedno zapytanie sprawdzające, że wszystkie przepisy istnieją i są członka (brak któregokolwiek → `PlanRecipeNotFoundError` z pierwszym brakującym id); potem jeden `insert` wszystkich wierszy z `select("id")`; błąd Supabase rzuca `Error` z kontekstem. `addMealToPlan` pozostaje bez zmian.

#### 3. Testy

**File**: `src/lib/services/recipe-match.test.ts` (nowy), `src/lib/services/meal-plan.integration.test.ts` (nowy)

**Intent**: Pokryć regułę dopasowania i nowe funkcje repozytorium na prawdziwej bazie.

**Contract**:

- Jednostkowe `matchRecipeName`: dokładna nazwa (z inną wielkością liter i spacjami) wygrywa mimo nazw, które ją zawierają; dwie nazwy równe frazie to niejednoznaczność; jedno trafienie częściowe to dopasowanie; wiele to niejednoznaczność z posortowanymi kandydatami; brak trafień i pusta fraza to `none`; polskie litery (`ł`, `ś`) i wielkie litery nie psują dopasowania.
- Integracyjne (jeden użytkownik plus drugi do izolacji, dni z roku 2030 i unikalne nazwy): `listRecipeNames` zwraca tylko przepisy członka, posortowane; `loadRecipesForPlan` zwraca składniki w kolejności przepisu i pomija cudze oraz nieistniejące id; `listTargets` zwraca cele członka; `addMealsToPlan` dodaje kilka posiłków jednym wywołaniem, a gdy jeden przepis jest cudzy albo nie istnieje, nie dodaje żadnego (`PlanRecipeNotFoundError`, plan bez zmian); pusta lista nic nie robi.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Testy integracyjne (w tym nowe i dotychczasowe planu) przechodzą: `npm run test:integration`

**Implementation Note**: Ta faza nie ma kroków ręcznych (nie dotyka czatu ani UI). Po zielonej weryfikacji automatycznej przejdź do fazy 2.

---

## Phase 2: Akcja `add_meal_to_plan`

### Overview

Akcja czatu proponująca posiłki do planu: schemat dla modelu, wspólne ustalanie przepisów, podgląd z sumą dnia na tle celu, wykonanie przez `addMealsToPlan`, komunikat po zatwierdzeniu, rejestracja i reguły w prompcie. Testy jednostkowe i integracyjne.

### Changes Required:

#### 1. Akcja `add_meal_to_plan`

**File**: `src/lib/assistant/add-meal-to-plan.ts` (nowy)

**Intent**: Cała akcja w jednym miejscu: schemat dla modelu, ustalanie przepisów, składanie podglądu, wykonanie i komunikat wyniku.

**Contract**:

- **Nazwa i opis narzędzia:** `add_meal_to_plan`, opis po polsku: proponuje dodanie posiłków (przepisów z biblioteki użytkownika) do planu wskazanych dni; posiłki zapiszą się dopiero po zatwierdzeniu szkicu; wywołać tylko gdy znane są przepis i dzień każdego posiłku, w przeciwnym razie zapytać, nie zgadywać.
- **`inputSchema`:** `{ meals: { recipe: string, date: string, servings?: number }[] }` bez limitów w schemacie JSON; `superRefine` zgłasza polskie komunikaty z poprawnymi ścieżkami: 1–21 posiłków („Podaj co najmniej jeden posiłek.”, „Można dodać najwyżej 21 posiłków naraz.”), niepusta nazwa przepisu po przycięciu („Podaj nazwę przepisu.”), `date` przez pole `mealPlanInputSchema.shape.date`, `servings` (gdy podane) przez `mealPlanInputSchema.shape.servings`. Schemat nie przekształca wejścia; domyślne porcje to stała 1 stosowana w podglądzie i wykonaniu (`DEFAULT_SERVINGS`).
- **Ustalanie przepisów** (jedna funkcja dla podglądu i wykonania): `listRecipeNames` raz, `matchRecipeName` dla każdej różnej frazy. Problemy zbierane dla wszystkich posiłków naraz: brak → „Nie ma przepisu pasującego do „X”.”; niejednoznaczność → „„X” pasuje do kilku przepisów: A, B, C (i N innych). Zapytaj użytkownika, o który chodzi.” (do 8 nazw, potem „i N innych”). Jeden nierozwiązany posiłek odrzuca całą propozycję.
- **`summarize(input, ctx)`:** ustala przepisy; problemy → `DraftRejectedError` ze wszystkimi komunikatami (jeden na linię). Potem jednym zestawem zapytań: `loadRecipesForPlan` dla dopasowanych id, `loadPlanEntries` dla wszystkich dotkniętych dni, `listTargets`, `loadIngredientCatalog` dla składników obu źródeł. Nowe posiłki liczy `summarizePlanMeal` na obiektach kształtu `PlanEntry`, sumę dnia `summarizeDay(date, [...istniejące, ...nowe], pickTargetForDate(cele, dzień))`. Wynik składa osobna czysta funkcja `renderMealPlanPreview`.
- **Podgląd:** nagłówek „Dodać do planu N posiłek/posiłki/posiłków?” (odmiana); jedna linia na posiłek w kolejności dni i podania: `- <Jutro, >pt. 27.11: <przepis> — <porcje>, <kcal> kcal` (`relativeDayLabel`, `formatShortDate`, `servingsLabel`; gdy makro posiłku jest niepełne, dopisek „(makro niepełne)”); dla każdego dotkniętego dnia linia „Po dodaniu — <dzień>: <suma> z <cel> kcal”, z dopiskiem „(o X kcal ponad cel)” po przekroczeniu, „<suma> kcal (brak celu)” bez celu i „(suma niepełna)”, gdy któryś posiłek dnia ma niepełne makro; ostrzeżenie „Uwaga: „<przepis>” jest już w planie na <dzień>.” dla każdego dnia, w którym ten przepis już jest. Zaokrąglenia kcal jak na `/plan`.
- **`execute(ctx, input)`:** ponownie ustala przepisy (problem → `Error` „Biblioteka przepisów zmieniła się od propozycji: <problem> Spróbuj ponownie.”), buduje `MealPlanInput` (porcje domyślnie 1, przez `mealPlanInputSchema.parse`) i woła `addMealsToPlan`; `PlanRecipeNotFoundError` → „Nie znaleziono przepisu. Spróbuj ponownie.”, każdy inny wyjątek logowany i zamieniony na „Nie udało się dodać posiłków do planu. Spróbuj ponownie.”. Komunikat po sukcesie: „Dodano do planu: N posiłek/posiłki/posiłków. Zobaczysz je na stronie Plan.”.
- Nic w tym pliku nie zapisuje przed zatwierdzeniem: `summarize` tylko czyta.

#### 2. Rejestr i prompt

**File**: `src/lib/assistant/registry.ts`, `src/lib/assistant/chat.ts`

**Intent**: Udostępnić akcję modelowi i nauczyć go zbierać dzień, podawać nazwy w mianowniku i dopytywać po odmowie.

**Contract**: `assistantActions = [addRecipeAction, createShoppingListAction, addMealToPlanAction]`. W prompcie systemowym reguły rozwiązywania dat („jutro”, „pojutrze”, nazwa dnia tygodnia, „przyszły tydzień”, zakres „pon–śr”) wyodrębnić ze zdania o liście zakupów do wspólnej reguły dla narzędzi z datami; dopisać regułę posiłków: `add_meal_to_plan` z nazwą przepisu w mianowniku, jak w bibliotece („owsianka”, nie „owsiankę”); dzień jest wymagany, a gdy go brak — dopytać; porcje opcjonalne (domyślnie 1); plan nie ma pór posiłków, więc „na obiad” się pomija albo mówi, że planuje się tylko dzień; gdy narzędzie zwróci listę pasujących przepisów, zapytać użytkownika, o który chodzi, nie wybierać samemu; gdy nie ma takiego przepisu, powiedzieć to wprost. Reguły listy zakupów (okno dat, zastąpienie listy) bez zmian w treści.

#### 3. Testy jednostkowe

**File**: `src/lib/assistant/add-meal-to-plan.test.ts` (nowy), `src/lib/assistant/actions.test.ts`

**Intent**: Pokryć schemat, szczelność schematu narzędzia, komunikaty problemów, składanie podglądu i komunikat wyniku.

**Contract**:

- `inputSchema`: poprawne wejście (jeden posiłek, kilka, z porcjami i bez); pusta lista, 22 posiłki, pusta nazwa, zła data (`2030-02-30`, `jutro`), porcje 0, 25 i 0,3 odrzucone z polskimi komunikatami; parsowanie idempotentne.
- Narzędzie z `toTools([addMealToPlanAction])`: `strict: true`, `additionalProperties: false`, `meals` wymagane, a zbiór słów kluczowych w całym schemacie mieści się w allowliście.
- Komunikaty problemów: brak, niejednoznaczność z kilkoma nazwami, ucięcie listy po 8 nazwach.
- Podgląd (czysta funkcja): jeden i kilka posiłków z odmianą; dzień względny („Dziś”, „Jutro”) i bez; suma dnia z celem, z przekroczeniem, bez celu, z niepełnym makro; ostrzeżenie o duplikacie tylko gdy przepis już jest w dniu; porcje ułamkowe.
- Komunikat wyniku dla 1, 2 i 5 posiłków.
- `actions.test.ts`: rejestr zawiera trzy narzędzia `strict`.

#### 4. Testy integracyjne

**File**: `src/lib/assistant/add-meal-to-plan.integration.test.ts` (nowy)

**Intent**: Potwierdzić na prawdziwej bazie, że nic nie jest zapisywane przed zatwierdzeniem, a zatwierdzenie dodaje dokładnie to, co pokazał szkic.

**Contract**: wzorzec z `create-shopping-list.integration.test.ts` (prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, `createAssistantRepository`, `approveDraft`, dwóch członków przez `createUserPair`; dni z roku 2030, więc bez zależności od zegara, i unikalne nazwy przepisów). Przypadki: (1) propozycja tworzy szkic `pending`, w planie nie przybywa wpisów, a podgląd zawiera linię posiłku i sumę dnia na tle celu zgodne z ręcznie policzonymi wartościami z `src/test/fixtures/seed-catalog.ts`; (2) zatwierdzenie dodaje kilka posiłków jednym zapisem z porcjami (brak porcji = 1), a plan dnia (`getDayPlan`) ma tę samą sumę co szkic; (3) nazwa równa jednemu przepisowi wygrywa mimo drugiego, który ją zawiera; (4) nazwa pasująca do kilku przepisów daje `is_error` z ich nazwami i brak szkicu; (5) nieznana nazwa daje `is_error` i brak szkicu; (6) jeden nierozwiązany posiłek wśród kilku odrzuca całą propozycję; (7) przepis drugiego członka nie jest dopasowywany; (8) przepis już obecny w dniu daje ostrzeżenie, a zatwierdzenie go mimo to dodaje; (9) bez celu podgląd pokazuje „brak celu”; (10) usunięcie przepisu między propozycją a zatwierdzeniem kończy szkic jako `failed` z polskim błędem, a plan bez zmian; (11) odrzucenie niczego nie zapisuje; (12) nieprawidłowe wejście (zły dzień, puste posiłki) daje `is_error` i brak szkicu.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Testy integracyjne `add_meal_to_plan` i planu przechodzą: `npm run test:integration`

**Implementation Note**: Ta faza nie ma kroków ręcznych; ręczne przejście z prawdziwym modelem jest w fazie 3. Po zielonej weryfikacji automatycznej przejdź do fazy 3.

---

## Phase 3: Weryfikacja na żywo i wdrożenie

### Overview

Sprawdzenie, że prawdziwy model przez prawdziwą bramkę przyjmuje narzędzie `strict`, podaje nazwy przepisów w mianowniku, dopytuje po odmowie i poprawnie rozwiązuje dni, że szkic i zatwierdzenie działają w przeglądarce, oraz wdrożenie (bez migracji).

### Changes Required:

#### 1. Poprawki po żywym przebiegu (warunkowo)

**File**: `src/lib/assistant/add-meal-to-plan.ts`, `src/lib/assistant/chat.ts`

**Intent**: Jeśli bramka odrzuci element schematu narzędzia (błąd `model_error` albo 400 z komunikatem o schemacie) albo model myli się w nazwach (odmiana zamiast mianownika), datach lub pomija dopytanie, uprościć schemat do akceptowanego zestawu albo doprecyzować opis narzędzia i prompt, zachowując walidację w refinemencie.

**Contract**: bez zmiany interfejsu akcji; test allowlisty z fazy 2 zostaje zaktualizowany do faktycznie akceptowanego zbioru słów kluczowych. Jeśli żywy przebieg nie zgłosi problemów, brak zmian w kodzie.

#### 2. Wdrożenie na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić polecenie na wdrożonym adresie. Zmiana nie ma migracji ani nowych sekretów (klucz bramki istnieje od F-02).

**Contract**: `npm run build`, a następnie `npm run deploy`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test przechodzi na lokalnym preview: `npm run smoke`
- Testy integracyjne przechodzą: `npm run test:integration`

#### Manual Verification:

- Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`, kilka przepisów i ustawiony cel kcal): „dodaj owsiankę na jutro” daje kartę szkicu z linią „Jutro, …”, porcjami, kcal i sumą dnia na tle celu, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem `/plan` nie zawiera nowego posiłku
- „Zatwierdź” pokazuje „Dodano do planu …”, a `/plan` pokazuje posiłek z tym samym kcal co szkic i tą samą sumą dnia; „Odrzuć” niczego nie zapisuje
- Prośba bez dnia kończy się pytaniem o dzień; prośba bez porcji daje szkic z „1 porcja”; słowa typu „na obiad” nie psują szkicu
- Dwa przepisy o podobnych nazwach („Owsianka z bananem”, „Owsianka z jagodami”): „dodaj owsiankę na jutro” kończy się pytaniem, o który chodzi, z wypisanymi nazwami, a po odpowiedzi powstaje szkic; nazwa nieistniejąca kończy się wyjaśnieniem, bez szkicu
- „Owsianka na jutro, kurczak na pojutrze” daje jedną kartę z dwoma posiłkami, a jedno „Zatwierdź” dodaje oba; przepis już planowany tego dnia daje ostrzeżenie na karcie
- Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość)
- Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

- `src/lib/services/recipe-match.test.ts`: reguła dopasowania (równość wygrywa, duplikaty nazw, jedno i wiele trafień częściowych, brak, pusta fraza, polskie litery).
- `src/lib/assistant/add-meal-to-plan.test.ts`: schemat (wejścia poprawne i błędne, polskie komunikaty, idempotencja), szczelność narzędzia (allowlista słów kluczowych), komunikaty problemów dopasowania, składanie podglądu, komunikat po zapisie.
- `src/lib/assistant/actions.test.ts`: rejestr udostępnia trzy narzędzia `strict`.

### Integration Tests:

- `src/lib/services/meal-plan.integration.test.ts` na lokalnym Supabase: nowe funkcje repozytorium, atomowość `addMealsToPlan`, izolacja członków.
- `src/lib/assistant/add-meal-to-plan.integration.test.ts`: nic nie zapisuje się przed zatwierdzeniem; zatwierdzenie dodaje to, co pokazał szkic; reguła dopasowania i odmowy; izolacja drugiego członka; duplikat; przepis usunięty między propozycją a zatwierdzeniem; odrzucenie; wejście nieprawidłowe.
- Istniejące testy planu, listy zakupów, szkiców i izolacji (`shopping-list.integration.test.ts`, `drafts.integration.test.ts`, `src/test/api/isolation.integration.test.ts`) pozostają zielone bez zmian.

### Manual Testing Steps:

1. Lokalnie przejść scenariusze z fazy 3 z prawdziwym modelem (`npm run dev`).
2. Po wdrożeniu powtórzyć przepływ z telefonu jedną ręką.

## Performance Considerations

- Każda tura czatu niesie teraz trzy definicje narzędzi i dłuższy prompt, co zwiększa tokeny wejściowe o kilkaset na wywołanie; przy Haiku 5.5 i limicie 9 USD/mies. z F-02 to pomijalne, a faza 3 zapisuje faktyczny koszt tury.
- Podgląd wykonuje stałą liczbę zapytań niezależną od liczby posiłków (lista nazw, składniki dopasowanych przepisów, plan dotkniętych dni, cele, katalog); zapis to dwa zapytania (sprawdzenie przepisów i jeden `insert`). Lista nazw przepisów jest wczytywana w całości, co przy skali rodzinnej biblioteki jest tanie.

## Migration Notes

- Brak migracji i nowych sekretów. Wdrożenie to `npm run build` i `npm run deploy`.
- Wycofanie: usunięcie `addMealToPlanAction` z rejestru wyłącza polecenie; istniejące szkice `add_meal_to_plan` zostałyby oznaczone jako „Nieznana akcja” przy zatwierdzeniu, więc przed wycofaniem warto rozpatrzyć oczekujące szkice. Nowe funkcje repozytorium są addytywne.
- Kontrakt dla kolejnych poleceń: wspólne reguły dat w prompcie obejmują teraz każde narzędzie z datami.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-07, PRD refs FR-017, FR-021)
- PRD: `context/foundation/prd.md` (FR-012, FR-013, FR-017, FR-021, US-01, Guardrails „czat nie zmienia po cichu”)
- Poprzednie polecenia czatu: `context/archive/2026-11-27-chat-shopping-list-command/plan.md`, `context/archive/2026-11-27-chat-add-recipe-command/plan.md`, `src/lib/assistant/{create-shopping-list,add-recipe}.ts`
- Plan dnia: `src/lib/services/meal-plan.ts:75,110,140`, `src/lib/services/meal-plan-repository.ts:37,105`, `supabase/migrations/20261115130000_meal_plan.sql:43`
- Cele dzienne: `src/lib/services/daily-targets-repository.ts:21`, `src/lib/services/daily-targets.ts:93`
- Szkielet F-02: `src/lib/assistant/{actions,chat,drafts,registry}.ts`, `src/pages/api/assistant/chat.ts`
- Wzorzec testu szkicu na prawdziwej bazie: `src/lib/assistant/create-shopping-list.integration.test.ts`, `src/test/integration/supabase.ts`
- Znana luka szkieletu (poza zakresem): blok characterization w `src/lib/assistant/drafts.integration.test.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Dane i dopasowanie nazw

#### Automated

- [x] 1.1 Testy jednostkowe przechodzą: `npm test` — 2aef1f2
- [x] 1.2 Lint przechodzi: `npm run lint` — 2aef1f2
- [x] 1.3 Sprawdzenie typów przechodzi: `npx astro check` — 2aef1f2
- [x] 1.4 Testy integracyjne (w tym nowe i dotychczasowe planu) przechodzą: `npm run test:integration` — 2aef1f2

### Phase 2: Akcja `add_meal_to_plan`

#### Automated

- [x] 2.1 Testy jednostkowe przechodzą: `npm test` — 29720d6
- [x] 2.2 Lint przechodzi: `npm run lint` — 29720d6
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — 29720d6
- [x] 2.4 Build przechodzi: `npm run build` — 29720d6
- [x] 2.5 Testy integracyjne `add_meal_to_plan` i planu przechodzą: `npm run test:integration` — 29720d6

### Phase 3: Weryfikacja na żywo i wdrożenie

#### Automated

- [x] 3.1 Testy jednostkowe przechodzą: `npm test` — 4f3bd8d
- [x] 3.2 Lint przechodzi: `npm run lint` — 4f3bd8d
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — 4f3bd8d
- [x] 3.4 Build przechodzi: `npm run build` — 4f3bd8d
- [x] 3.5 Smoke test przechodzi na lokalnym preview: `npm run smoke` — 4f3bd8d
- [x] 3.6 Testy integracyjne przechodzą: `npm run test:integration` — 4f3bd8d

#### Manual

- [x] 3.7 Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`, kilka przepisów i ustawiony cel kcal): „dodaj owsiankę na jutro” daje kartę szkicu z linią „Jutro, …”, porcjami, kcal i sumą dnia na tle celu, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem `/plan` nie zawiera nowego posiłku — 4f3bd8d
- [x] 3.8 „Zatwierdź” pokazuje „Dodano do planu …”, a `/plan` pokazuje posiłek z tym samym kcal co szkic i tą samą sumą dnia; „Odrzuć” niczego nie zapisuje — 4f3bd8d
- [x] 3.9 Prośba bez dnia kończy się pytaniem o dzień; prośba bez porcji daje szkic z „1 porcja”; słowa typu „na obiad” nie psują szkicu — 4f3bd8d
- [x] 3.10 Dwa przepisy o podobnych nazwach („Owsianka z bananem”, „Owsianka z jagodami”): „dodaj owsiankę na jutro” kończy się pytaniem, o który chodzi, z wypisanymi nazwami, a po odpowiedzi powstaje szkic; nazwa nieistniejąca kończy się wyjaśnieniem, bez szkicu — 4f3bd8d
- [x] 3.11 „Owsianka na jutro, kurczak na pojutrze” daje jedną kartę z dwoma posiłkami, a jedno „Zatwierdź” dodaje oba; przepis już planowany tego dnia daje ostrzeżenie na karcie — 4f3bd8d
- [x] 3.12 Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość) — 4f3bd8d
- [x] 3.13 Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką — 4f3bd8d
