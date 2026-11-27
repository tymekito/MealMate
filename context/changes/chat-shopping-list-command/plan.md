# Czat — tworzę listę zakupów dla wskazanych dni — Implementation Plan

## Overview

Slice S-08 z roadmapy (FR-018, FR-021). Członek pisze w `/chat` np. „Zrób listę zakupów na jutro i pojutrze” albo „lista na pon–śr”. Asystent zamienia opis na daty i proponuje szkic: wybrane dni z liczbą posiłków, liczba pozycji na liście, ostrzeżenie o zastąpieniu bieżącej listy. Lista powstaje dopiero po „Zatwierdź”, tą samą drogą co formularz `/shopping/new` (`createShoppingList`). To drugie polecenie czatu na szkielecie F-02; nie ma w nim żadnej nowej logiki liczenia, jest tylko nowe wejście.

## Current State Analysis

- Serwis tworzenia listy jest gotowy i opisany jako wejście dla czatu: `createShoppingList(supabase, dates)` czyta wpisy planu, buduje listę i w jednej transakcji zastępuje bieżącą listę członka (`src/lib/services/shopping-list-repository.ts:44-78`). Rzuca `NoPlannedMealsError`, gdy żaden z dni nie ma posiłku (`:15-20`).
- Walidacja dni istnieje: `shoppingInputSchema` przyjmuje daty `YYYY-MM-DD`, usuwa duplikaty, sortuje i wymaga 1–14 dni z polskimi komunikatami (`src/lib/services/shopping-list.ts:212-219`). Formularz oferuje dni od dziś do dziś+13 (`LIST_WINDOW_DAYS`, `dayOptions`, `shopping-list.ts:19,248`), ale sam schemat okna nie egzekwuje.
- Do podglądu wystarczą istniejące części: `loadPlanEntries` (`meal-plan-repository.ts:37`), `loadIngredientCatalog`, czysty `buildShoppingList` (`shopping-list.ts:66`), `getCurrentShoppingList` (`shopping-list-repository.ts:80`), `checkedProgress`, `formatShortDate`, `mealsCountLabel` (`shopping-list.ts:241,261,266`).
- Wzorzec akcji jest sprawdzony na S-05: prosty schemat dla modelu z walidacją w `superRefine`, `summarize(input, ctx)` czytające bazę, `execute` z polskim komunikatem, rejestracja jedną linią (`src/lib/assistant/add-recipe.ts`, `registry.ts:7`). `AssistantAction.summarize` może być asynchroniczne (`actions.ts:28`).
- Model nie zna dzisiejszej daty: `SYSTEM_PROMPT` jej nie zawiera (`src/lib/assistant/chat.ts:8-14`). „Jutro”, „pon–śr” i „przyszły tydzień” wymagają jej podania. Aplikacja liczy „dziś” w strefie aplikacji przez `todayInAppTimeZone` (`daily-targets.ts:24`), nie w UTC.
- Błąd rzucony z `summarize` kończy się dziś ogólnym wynikiem narzędzia „Nie udało się przygotować szkicu” i `console.error` (`chat.ts:67-74`). Powód, który członek powinien usłyszeć (w wybranych dniach nie ma posiłków, data poza oknem), nie dotrze do modelu.
- Zatwierdzenie zastępuje bieżącą listę i zeruje odhaczenia (decyzja S-04), więc szkic musi o tym uprzedzać.
- Znana luka szkieletu F-02, której ten plan nie zmienia: właściciel może przez REST zmienić `payload` szkicu, a zapisze się nowy payload przy starym podsumowaniu (blok characterization w `src/lib/assistant/drafts.integration.test.ts`).

## Desired End State

Zalogowany członek w `/chat`:

- prosi o listę na wskazane dni i dostaje kartę szkicu: nagłówek „Utworzyć listę zakupów na N dni?”, po jednym wierszu na dzień (data, liczba posiłków; dzień bez posiłków oznaczony jako pominięty), liczba pozycji na liście i ewentualne braki, a gdy ma już listę — ostrzeżenie, że zostanie zastąpiona wraz z postępem odhaczeń (np. „3 z 12 pozycji odhaczone”). Nowej listy jeszcze nie ma w `/shopping`;
- klika „Zatwierdź”: lista powstaje, a karta pokazuje „Utworzono listę zakupów: N pozycji na X dni. Znajdziesz ją na stronie Zakupy.”; „Odrzuć” nie zmienia niczego;
- prosi o dni poza oknem od dziś do dziś+13 albo o dni, w których nic nie zaplanowano: asystent mówi to wprost i nie tworzy szkicu;
- prosi niejednoznacznie („lista na zakupy”): asystent dopytuje o dni, nie zgaduje.

Weryfikacja: testy Vitest (jednostkowe i integracyjne na lokalnej bazie), `lint`, `astro check`, `build`, `smoke` oraz ręczne przejście z prawdziwym modelem lokalnie i na produkcji.

### Key Discoveries:

- Wartość tej zmiany jest w komunikacji, nie w liczeniu: lista z czatu ma być identyczna z listą z formularza, więc oba wejścia muszą wołać ten sam kod (`createShoppingList`), a podgląd musi liczyć z tych samych części (`loadPlanEntries` + `buildShoppingList`).
- `createShoppingList` składa się z dwóch kroków: zbudowanie szkicu listy (odczyt planu i katalogu, czysty `buildShoppingList`) i zapis przez `replace_shopping_list`. Podgląd potrzebuje pierwszego kroku bez drugiego; wydzielenie go do wspólnej funkcji unika dwóch kopii logiki (`shopping-list-repository.ts:56-62`).
- `proposeDraft` ma jedno miejsce obsługi awarii `summarize` (`chat.ts:67-74`); dodanie typowanego błędu „odrzucenie z powodem” wymaga zmiany tylko tam i w `actions.ts`.
- `execute` ponownie waliduje payload i buduje listę z aktualnego planu, więc zatwierdzenie nie opiera się na migawce z propozycji (podgląd jest migawką, zapis jest prawdą — jak przy S-05).
- Testy szkicu na prawdziwej bazie mają gotowy wzorzec: prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, `createAssistantRepository`, `approveDraft`, harness `src/test/integration/supabase.ts`. `shopping_lists` ma `unique(user_id)`, więc każdy plik integracyjny używa własnego użytkownika (`context/foundation/test-plan.md` §6).

## What We're NOT Doing

- Dni poza oknem od dziś do dziś+13 (przeszłe i dalsze); ręcznych pozycji, edycji ilości, wielu list i aktualizacji listy po zmianie planu (poza zakresem S-04).
- Pokazywania pełnej listy pozycji w szkicu: karta pokazuje zakres (dni, liczby), pełna lista jest na `/shopping` po zatwierdzeniu.
- Edycji szkicu przed zatwierdzeniem: zmiana to „Odrzuć” i nowa prośba.
- Blokowania tworzenia listy, gdy część dni jest pusta: puste dni są pomijane i widoczne w szkicu.
- Dodatkowej tury modelu na potwierdzanie dat przed szkicem: model rozstrzyga daty sam, a karta pokazuje je jawnie.
- Linku „Otwórz listę” na karcie po zatwierdzeniu, zmian w `DraftCard`, schemacie `assistant_drafts` i migracji.
- Naprawy luki edytowalnego `payload` szkicu (luka F-02, osobny temat testów izolacji).
- Prompt cachingu i zmian modelu (F-02 pozostaje bez zmian).

## Implementation Approach

1. **Kontrakt najpierw.** Faza 1 dodaje typowany błąd „odrzucenie z powodem” i podaje modelowi dzisiejszą datę, bez żadnej nowej akcji i bez zmiany zachowania. Refaktor jest weryfikowany osobno, jak w S-05.
2. **Akcja `create_shopping_list` w jednym pliku**, z własnym prostym schematem dla modelu (tylko lista dat), pełną walidacją przez `shoppingInputSchema` w refinemencie, podglądem składanym czystą funkcją z danych bazy i wykonaniem przez `createShoppingList`. Okno dat egzekwuje podgląd (moment propozycji), nie schemat.
3. **Bramka na żywo.** Faza 3 sprawdza prawdziwy model przez prawdziwą bramkę (schemat `strict`, rozwiązywanie dat), potem wdrożenie bez migracji.

## Critical Implementation Details

- **Okno dat sprawdza tylko propozycja.** Schemat (używany też przy zatwierdzeniu) egzekwuje wyłącznie reguły `shoppingInputSchema`, bez zegara; okno od dziś do dziś+13 sprawdza `summarize` w chwili propozycji. Szkic zaproponowany tuż przed północą i zatwierdzony po niej nie może zakończyć się błędem tylko dlatego, że „dziś” się przesunęło.
- **Schemat narzędzia kontra walidacja.** Tak jak w `add_recipe`, schemat przekazywany modelowi zawiera tylko proste słowa kluczowe (`type`, `properties`, `required`, `items`, `description`); reguły (1–14 dni, poprawne daty) egzekwuje refinement oparty na `shoppingInputSchema`. Test sprawdza allowlistę słów kluczowych, a dopiero żywe wywołanie (faza 3) potwierdzi, co przyjmuje bramka.
- **Parsowanie musi być idempotentne** (`actions.ts:22-26`): schemat nie przekształca kształtu, więc w szkicu zapisuje się lista dat tak, jak ją podał model; normalizację (unikalne, posortowane) robi `shoppingInputSchema` przy podglądzie i wykonaniu.

## Phase 1: Kontrakt błędów i data w prompcie

### Overview

`summarize` może odrzucić prośbę z powodem, który model przekaże członkowi, a prompt systemowy zawiera dzisiejszą datę i dzień tygodnia. Rejestr nadal zawiera tylko `add_recipe`, a zachowanie czatu się nie zmienia.

### Changes Required:

#### 1. Odrzucenie z powodem

**File**: `src/lib/assistant/actions.ts`

**Intent**: Pozwolić akcji powiedzieć „tego nie da się zaproponować, bo …” w sposób, który dotrze do modelu, zamiast ogólnego błędu przygotowania szkicu.

**Contract**: `export class DraftRejectedError extends Error` z polskim komunikatem przeznaczonym dla członka; rzucany z `summarize`. Komentarz kontraktu `summarize` informuje, że ten błąd jest oczekiwanym wynikiem (nie awarią).

#### 2. Obsługa w turze czatu

**File**: `src/lib/assistant/chat.ts`

**Intent**: `DraftRejectedError` kończy propozycję wynikiem narzędzia z komunikatem akcji, bez `console.error`; inne wyjątki zachowują dotychczasową obsługę.

**Contract**: w `proposeDraft` gałąź `catch` rozróżnia `DraftRejectedError` → `toolError(toolUse, \`${error.message} Nie utworzono szkicu.\`)` i brak szkicu; pozostałe wyjątki bez zmian („Nie udało się przygotować szkicu…”, `console.error`).

#### 3. Dzisiejsza data w prompcie

**File**: `src/lib/assistant/chat.ts`, `src/pages/api/assistant/chat.ts`

**Intent**: Dać modelowi punkt odniesienia do „jutro”, nazw dni tygodnia i „przyszłego tygodnia”.

**Contract**: `AssistantTurnDeps` zyskuje `today: string` (`YYYY-MM-DD`); prompt systemowy powstaje z funkcji przyjmującej dzień i dopisuje linię „Dzisiaj jest <formatPlanDate(today)> (<today>).” (`formatPlanDate` z `meal-plan.ts:192` daje dzień tygodnia po polsku). Trasa przekazuje `today: todayInAppTimeZone()`. Treść promptu poza tą linią bez zmian.

#### 4. Testy

**File**: `src/lib/assistant/chat.test.ts`

**Intent**: Pokryć nowe zachowanie kontraktu i zabezpieczyć dotychczasowe.

**Contract**: `setup()` dodaje `today`. Nowe przypadki: prompt wysłany do modelu zawiera datę i dzień tygodnia; `summarize` rzucające `DraftRejectedError` daje wynik narzędzia z `is_error`, komunikatem akcji i bez wywołania `createDraft` oraz bez `console.error`; zwykły wyjątek nadal daje ogólny komunikat. Pozostałe testy przechodzą bez zmian asercji.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Testy integracyjne szkiców i `add_recipe` nadal przechodzą: `npm run test:integration`

#### Manual Verification:

- Na `npm run dev` strona `/chat` odpowiada na zwykłą wiadomość i na prośbę o dodanie przepisu bez błędu; na pytanie „jaki mamy dziś dzień?” asystent podaje poprawną datę

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Phase 2: Akcja `create_shopping_list`

### Overview

Akcja czatu proponująca listę zakupów: schemat dla modelu, sprawdzenie okna dat, podgląd z dniami, liczbami i ostrzeżeniem o zastąpieniu listy, wykonanie przez `createShoppingList`, komunikat po zatwierdzeniu, rejestracja i reguły w prompcie. Testy jednostkowe i integracyjne.

### Changes Required:

#### 1. Wspólne budowanie szkicu listy

**File**: `src/lib/services/shopping-list-repository.ts`

**Intent**: Udostępnić pierwszą połowę `createShoppingList` (odczyt planu i katalogu, zbudowanie listy) bez zapisu, żeby podgląd i wykonanie liczyły z tego samego kodu.

**Contract**: `buildShoppingDraft(supabase, dates: string[]): Promise<{ draft: ShoppingListDraft; entries: PlanEntry[] }>`; `createShoppingList` wywołuje ją i zachowuje dotychczasowe zachowanie (w tym `NoPlannedMealsError` przy `entries.length === 0`). Brak zmian zachowania formularza; istniejące testy `shopping-list.integration.test.ts` przechodzą bez zmian.

#### 2. Akcja `create_shopping_list`

**File**: `src/lib/assistant/create-shopping-list.ts` (nowy)

**Intent**: Cała akcja w jednym miejscu: schemat dla modelu, okno dat, składanie podglądu, wykonanie i komunikat wyniku.

**Contract**:

- **Nazwa i opis narzędzia:** `create_shopping_list`, opis po polsku: proponuje utworzenie listy zakupów z posiłków zaplanowanych na podane dni; lista powstanie dopiero po zatwierdzeniu szkicu i zastąpi obecną listę; wywołać tylko gdy wiadomo, o jakie dni chodzi — w przeciwnym razie zapytać, nie zgadywać.
- **`inputSchema`:** `{ dates: string[] }` z opisem „daty w formacie RRRR-MM-DD, od dziś do dziś+13, najwyżej 14”; bez limitów w schemacie JSON; `superRefine` przepuszcza wejście przez `shoppingInputSchema` i zgłasza jego polskie komunikaty (`Zaznacz co najmniej jeden dzień.`, `Nieprawidłowa data.`, limit 14 dni) z poprawnymi ścieżkami. Schemat nie przekształca wejścia.
- **Okno dat:** czysta funkcja `listWindowError(dates, today): string | null` — pierwszy dzień spoza zakresu od `today` do `shiftDate(today, LIST_WINDOW_DAYS - 1)` daje polski komunikat z dozwolonym zakresem (np. „Lista może obejmować dni od 2026-11-27 do 2026-12-10.”). `summarize` zamienia go na `DraftRejectedError` (zegar: `todayInAppTimeZone()`).
- **`summarize(input, ctx)`:** normalizuje dni przez `shoppingInputSchema`, sprawdza okno, woła `buildShoppingDraft` i `getCurrentShoppingList`; gdy żaden z dni nie ma posiłku, rzuca `DraftRejectedError` („W wybranych dniach nie ma zaplanowanych posiłków.”). Liczba posiłków per dzień pochodzi z `entries`. Składanie tekstu z już rozwiązanych danych jest osobną czystą funkcją (`renderShoppingPreview`): nagłówek „Utworzyć listę zakupów na N dni?” (odmiana dzień/dni), wiersz per dzień (`formatShortDate`, `relativeDayLabel` gdzie jest, `mealsCountLabel`; dzień bez posiłków z dopiskiem „pominięty”), „Na liście: N pozycji.” (odmiana), linia o brakach (posiłki z usuniętych przepisów z `draft.gaps` oraz pozycje z `hasGap` z `formatShoppingItem`), a przy istniejącej liście ostrzeżenie „Uwaga: zastąpi Twoją obecną listę (X z Y pozycji odhaczone).” (`checkedProgress`).
- **`execute(ctx, input)`:** `createShoppingList(ctx.supabase, dates)` po normalizacji przez `shoppingInputSchema`; `NoPlannedMealsError` → `Error` „W wybranych dniach nie ma już zaplanowanych posiłków.”; każdy inny wyjątek logowany i zamieniony na `Error` „Nie udało się utworzyć listy zakupów. Spróbuj ponownie.”. Komunikat po sukcesie: „Utworzono listę zakupów: N pozycji na X dni. Znajdziesz ją na stronie Zakupy.” oraz, gdy są braki, zdanie „Część pozycji jest niepełna — sprawdź oznaczenia na liście.”.
- Nic w tym pliku nie zapisuje przed zatwierdzeniem: `summarize` tylko czyta.

#### 3. Rejestr i prompt

**File**: `src/lib/assistant/registry.ts`, `src/lib/assistant/chat.ts`

**Intent**: Udostępnić akcję modelowi i nauczyć go zamieniać opis dni na daty oraz dopytywać zamiast zgadywać.

**Contract**: `assistantActions = [addRecipeAction, createShoppingListAction]` (z rzutowaniem na `AssistantAction`, jak dla `add_recipe`). W prompcie systemowym dopisać regułę: listę zakupów proponujesz narzędziem `create_shopping_list` z datami `RRRR-MM-DD` od dziś do dziś+13, najwyżej 14; „jutro” i „pojutrze” liczysz od dzisiejszej daty, nazwa dnia tygodnia oznacza najbliższy taki dzień od dziś włącznie, „przyszły tydzień” to poniedziałek–niedziela tygodnia po bieżącym, zakres „pon–śr” to wszystkie dni między nimi; gdy nie wiadomo, o jakie dni chodzi, dopytaj; nowa lista zastępuje obecną — powiedz o tym użytkownikowi.

#### 4. Testy jednostkowe

**File**: `src/lib/assistant/create-shopping-list.test.ts` (nowy), `src/lib/assistant/actions.test.ts`

**Intent**: Pokryć schemat, szczelność schematu narzędzia, okno dat, składanie podglądu i komunikat wyniku.

**Contract**:

- `inputSchema`: poprawne wejście (jeden dzień, kilka dni, duplikaty); pusta lista, zła data (`2026-02-30`, `jutro`) i 15 dni odrzucone z polskim komunikatem; parsowanie jest idempotentne.
- Narzędzie z `toTools([createShoppingListAction])`: `strict: true`, `additionalProperties: false`, a zbiór słów kluczowych w całym schemacie mieści się w allowliście (`type`, `properties`, `required`, `items`, `description`, `additionalProperties`).
- Okno: dziś i dziś+13 dopuszczone; wczoraj i dziś+14 odrzucone z zakresem w komunikacie; granica przy przełomie miesiąca/roku.
- Podgląd: wszystkie dni z posiłkami; dzień bez posiłków oznaczony jako pominięty; odmiana „1 dzień / 2 dni / 5 dni” i „1 pozycja / 2 pozycje / 5 pozycji”; linia o brakach (usunięty przepis, brak przelicznika) pojawia się tylko, gdy są braki; ostrzeżenie o zastąpieniu z postępem odhaczeń pojawia się tylko przy istniejącej liście.
- Komunikat wyniku dla listy kompletnej i niepełnej.
- `actions.test.ts`: rejestr zawiera `add_recipe` i `create_shopping_list` jako narzędzia `strict`.

#### 5. Testy integracyjne

**File**: `src/lib/assistant/create-shopping-list.integration.test.ts` (nowy)

**Intent**: Potwierdzić na prawdziwej bazie, że nic nie powstaje przed zatwierdzeniem, a zatwierdzenie tworzy tę samą listę co formularz.

**Contract**: wzorzec z `add-recipe.integration.test.ts` (prawdziwy `runAssistantTurn` z oskryptowanym `createMessage`, `createAssistantRepository`, `approveDraft`; harness `createUserPair`, jeden użytkownik na plik), plan zasiany względem `todayInAppTimeZone()` przepisami z katalogu seed. Przypadki: (1) propozycja dla dni z posiłkami tworzy szkic `pending`, w bazie nie przybywa `shopping_lists`, a podgląd zawiera liczbę pozycji zgodną z `buildShoppingList` dla tych samych dni; (2) zatwierdzenie tworzy listę identyczną (pozycje, ilości) z `createShoppingList(supabase, dates)` dla tych dni, a komunikat podaje liczbę pozycji; (3) przy istniejącej liście z odhaczeniami szkic zawiera ostrzeżenie z postępem, a zatwierdzenie zastępuje listę i zeruje odhaczenia; (4) dzień bez posiłków jest w szkicu oznaczony jako pominięty i nie wpływa na listę; (5) żaden z dni bez posiłku daje wynik `is_error` z komunikatem akcji i brak szkicu; (6) data spoza okna daje `is_error` i brak szkicu; (7) odrzucenie szkicu nie zmienia istniejącej listy.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Testy integracyjne `create_shopping_list` i listy z S-04 przechodzą: `npm run test:integration`

**Implementation Note**: Ta faza nie ma kroków ręcznych; ręczne przejście z prawdziwym modelem jest w fazie 3. Po zielonej weryfikacji automatycznej przejdź do fazy 3.

---

## Phase 3: Weryfikacja na żywo i wdrożenie

### Overview

Sprawdzenie, że prawdziwy model przez prawdziwą bramkę przyjmuje narzędzie `strict`, poprawnie zamienia opisy dni na daty, że szkic i zatwierdzenie działają w przeglądarce, oraz wdrożenie (bez migracji).

### Changes Required:

#### 1. Poprawki po żywym przebiegu (warunkowo)

**File**: `src/lib/assistant/create-shopping-list.ts`, `src/lib/assistant/chat.ts`

**Intent**: Jeśli bramka odrzuci element schematu narzędzia (błąd `model_error` albo 400 z komunikatem o schemacie) albo model myli się w datach, uprościć schemat do akceptowanego zestawu lub doprecyzować regułę w opisie narzędzia i prompcie, zachowując walidację w refinemencie.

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

- Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`), przy zaplanowanych posiłkach na kilka dni: „zrób listę zakupów na jutro i pojutrze” daje kartę szkicu z poprawnymi datami, liczbami posiłków i pozycji, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem `/shopping` pokazuje starą listę (albo nic)
- „Zatwierdź” pokazuje komunikat „Utworzono listę zakupów …”, a `/shopping` ma listę zgodną ze szkicem; „Odrzuć” niczego nie zmienia
- „Lista na pon–śr”, „na weekend” i „na przyszły tydzień” dają szkic z poprawnie rozwiązanymi dniami (karta nazywa je jawnie); niejednoznaczna prośba („zrób listę zakupów”) kończy się pytaniem o dni, nie szkicem
- Prośba o dzień poza oknem (np. wczoraj albo za trzy tygodnie) i o dni bez posiłków kończy się wyjaśnieniem asystenta, bez szkicu; dzień bez posiłków wśród kilku jest w szkicu oznaczony jako pominięty
- Przy istniejącej liście z odhaczonymi pozycjami szkic ostrzega o zastąpieniu z postępem odhaczeń, a po zatwierdzeniu odhaczenia są wyzerowane
- Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość)
- Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

- `src/lib/assistant/chat.test.ts`: data w prompcie; `DraftRejectedError` bez szkicu i bez `console.error`; zwykły wyjątek z ogólnym komunikatem.
- `src/lib/assistant/create-shopping-list.test.ts`: schemat (wejścia poprawne i błędne, idempotencja), szczelność narzędzia (allowlista słów kluczowych), okno dat z granicami, składanie podglądu (dni, pominięte dni, odmiany, braki, ostrzeżenie o zastąpieniu), komunikat po zapisie.
- `src/lib/assistant/actions.test.ts`: rejestr udostępnia obie akcje jako narzędzia `strict`.

### Integration Tests:

- `src/lib/assistant/create-shopping-list.integration.test.ts` na lokalnym Supabase: nic nie powstaje przed zatwierdzeniem; zatwierdzenie tworzy listę identyczną z formularzem; zastąpienie istniejącej listy z zerowaniem odhaczeń; dzień pusty pominięty; wszystkie dni puste i data spoza okna bez szkicu; odrzucenie.
- Istniejące testy listy, szkiców i izolacji (`shopping-list.integration.test.ts`, `drafts.integration.test.ts`, `src/test/api/isolation.integration.test.ts`) pozostają zielone bez zmian.

### Manual Testing Steps:

1. Lokalnie przejść scenariusze z fazy 3 z prawdziwym modelem (`npm run dev`).
2. Po wdrożeniu powtórzyć przepływ z telefonu jedną ręką.

## Performance Considerations

- Każda tura czatu niesie teraz dwie definicje narzędzi i dłuższy prompt (dzisiejsza data, reguły dat), co zwiększa liczbę tokenów wejściowych o kilkaset na wywołanie; przy Haiku 5.5 i limicie 9 USD/mies. z F-02 to pomijalne, a faza 3 zapisuje faktyczny koszt tury.
- Podgląd wykonuje stałą liczbę zapytań: wpisy planu dla wybranych dni z przepisami, katalog dla ich składników i bieżąca lista. Skala jest rodzinna (najwyżej 14 dni).

## Migration Notes

- Brak migracji i nowych sekretów. Wdrożenie to `npm run deploy`.
- Wycofanie: usunięcie `createShoppingListAction` z rejestru wyłącza polecenie; istniejące szkice `create_shopping_list` zostałyby oznaczone jako „Nieznana akcja” przy zatwierdzeniu, więc przed wycofaniem warto rozpatrzyć oczekujące szkice.
- `buildShoppingDraft` jest czystym wydzieleniem z `createShoppingList`; ścieżka formularza nie zmienia zachowania.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-08, PRD refs FR-018)
- PRD: `context/foundation/prd.md` (FR-018, FR-021, US-01, Guardrails „czat nie zmienia po cichu”)
- Poprzednie polecenie czatu: `context/archive/2026-11-27-chat-add-recipe-command/plan.md`, `src/lib/assistant/add-recipe.ts`
- Lista zakupów S-04: `context/archive/2026-11-15-shopping-list-from-plan/plan-brief.md`, `src/lib/services/shopping-list-repository.ts:44`, `src/lib/services/shopping-list.ts:66,212`
- Szkielet F-02: `src/lib/assistant/{actions,chat,drafts,registry}.ts`, `src/pages/api/assistant/chat.ts`
- Dzisiejsza data w strefie aplikacji: `src/lib/services/daily-targets.ts:24`
- Wzorzec testu szkicu na prawdziwej bazie: `src/lib/assistant/add-recipe.integration.test.ts`, `src/test/integration/supabase.ts`
- Znana luka szkieletu (poza zakresem): blok characterization w `src/lib/assistant/drafts.integration.test.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Kontrakt błędów i data w prompcie

#### Automated

- [x] 1.1 Testy jednostkowe przechodzą: `npm test` — 7f6a593
- [x] 1.2 Lint przechodzi: `npm run lint` — 7f6a593
- [x] 1.3 Sprawdzenie typów przechodzi: `npx astro check` — 7f6a593
- [x] 1.4 Testy integracyjne szkiców i `add_recipe` nadal przechodzą: `npm run test:integration` — 7f6a593

#### Manual

- [x] 1.5 Na `npm run dev` strona `/chat` odpowiada na zwykłą wiadomość i na prośbę o dodanie przepisu bez błędu; na pytanie „jaki mamy dziś dzień?” asystent podaje poprawną datę — 7f6a593

### Phase 2: Akcja `create_shopping_list`

#### Automated

- [x] 2.1 Testy jednostkowe przechodzą: `npm test` — a99aa79
- [x] 2.2 Lint przechodzi: `npm run lint` — a99aa79
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — a99aa79
- [x] 2.4 Build przechodzi: `npm run build` — a99aa79
- [x] 2.5 Testy integracyjne `create_shopping_list` i listy z S-04 przechodzą: `npm run test:integration` — a99aa79

### Phase 3: Weryfikacja na żywo i wdrożenie

#### Automated

- [x] 3.1 Testy jednostkowe przechodzą: `npm test` — 3340b0f
- [x] 3.2 Lint przechodzi: `npm run lint` — 3340b0f
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — 3340b0f
- [x] 3.4 Build przechodzi: `npm run build` — 3340b0f
- [x] 3.5 Smoke test przechodzi na lokalnym preview: `npm run smoke` — 3340b0f
- [x] 3.6 Testy integracyjne przechodzą: `npm run test:integration` — 3340b0f

#### Manual

- [x] 3.7 Lokalnie (`npm run dev`, klucz bramki w `.dev.vars`), przy zaplanowanych posiłkach na kilka dni: „zrób listę zakupów na jutro i pojutrze” daje kartę szkicu z poprawnymi datami, liczbami posiłków i pozycji, bez błędu bramki o schemacie narzędzia; przed zatwierdzeniem `/shopping` pokazuje starą listę (albo nic) — 3340b0f
- [x] 3.8 „Zatwierdź” pokazuje komunikat „Utworzono listę zakupów …”, a `/shopping` ma listę zgodną ze szkicem; „Odrzuć” niczego nie zmienia — 3340b0f
- [x] 3.9 „Lista na pon–śr”, „na weekend” i „na przyszły tydzień” dają szkic z poprawnie rozwiązanymi dniami (karta nazywa je jawnie); niejednoznaczna prośba („zrób listę zakupów”) kończy się pytaniem o dni, nie szkicem — 3340b0f
- [x] 3.10 Prośba o dzień poza oknem (np. wczoraj albo za trzy tygodnie) i o dni bez posiłków kończy się wyjaśnieniem asystenta, bez szkicu; dzień bez posiłków wśród kilku jest w szkicu oznaczony jako pominięty — 3340b0f
- [x] 3.11 Przy istniejącej liście z odhaczonymi pozycjami szkic ostrzega o zastąpieniu z postępem odhaczeń, a po zatwierdzeniu odhaczenia są wyzerowane — 3340b0f
- [x] 3.12 Rozmowa zapisała wiersze w `ai_usage`, a koszt tury jest rzędu ułamka centa (odnotuj wartość) — 3340b0f
- [x] 3.13 Na produkcji po `npm run deploy`: to samo przejście z telefonu, jedną ręką — 3340b0f
