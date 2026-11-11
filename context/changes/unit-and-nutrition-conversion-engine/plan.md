# Silnik przeliczeń jednostek i wartości odżywczych — Implementation Plan

## Overview

Fundament F-01 z roadmapy: katalog składników w Supabase (wartości odżywcze na 100 g oraz przeliczniki miar na gramy) i czysty, przetestowany silnik w TypeScript, który zamienia „ilość + jednostka + składnik” na gramy oraz kcal/B/T/W i jawnie raportuje brakujące dane. Silnik nie ma UI; odblokowuje S-02 (makro przepisu, FR-008) i S-04 (lista zakupów, FR-015 — gwiazda przewodnia).

## Current State Analysis

- Baza nie ma żadnego schematu domenowego: brak katalogu `supabase/migrations/`; `supabase/config.toml:65` wskazuje seed `./seed.sql`, który nie istnieje. To pierwsza migracja projektu.
- Klient Supabase (`src/lib/supabase.ts:9`) jest tworzony bez typów bazy; nie istnieje `src/types.ts` ani wygenerowane typy.
- Projekt nie ma runnera testów (CLAUDE.md, sekcja Commands); CI (`.github/workflows/ci.yml:18-25`) uruchamia lint, `astro check` i build.
- Job `smoke` w CI wykonuje `supabase start` (`.github/workflows/ci.yml:41`), który stosuje migracje i seed — błędny SQL wywróci CI.
- Hostowany Supabase istnieje (`context/deployment/deploy-plan.md`), ale CLI nie jest z nim powiązane (brak `supabase/.temp/`).
- Postgres 17 (`supabase/config.toml:36`), Vite 8.3.5 (zgodny z Vitest 5.1: peer `^6.4 || ^7 || ^8`), Docker dostępny lokalnie.

## Desired End State

- W bazie istnieją tabele `ingredients` i `unit_conversions` z RLS (odczyt tylko dla zalogowanych) oraz cztery domyślne przeliczniki miar; lokalnie seed dodaje kilka przykładowych składników.
- `toGrams` i `computeNutrition` w `src/lib/services/` liczą gramy i kcal/B/T/W według uzgodnionej kolejności rozstrzygania i zwracają wynik częściowy z listą braków zamiast cicho pomijać pozycje.
- `loadIngredientCatalog` zamienia wiersze z Supabase na strukturę silnika — S-02 i S-04 nie piszą własnego mapowania.
- `npm test` (Vitest) działa lokalnie i w CI; migracja jest wdrożona na hostowany Supabase.

Weryfikacja: `npx supabase db reset` + `npm test` + lint/check/build lokalnie, zielony CI, ręczne sprawdzenie RLS i ograniczeń w Studio (lokalnie i na produkcji).

### Key Discoveries:

- `supabase/config.toml:36` — Postgres 17 obsługuje `UNIQUE NULLS NOT DISTINCT`, więc ogólny przelicznik (`ingredient_id IS NULL`) i przeliczniki per składnik mieszczą się w jednej tabeli bez duplikatów.
- `.github/workflows/ci.yml:41` — `supabase start` w jobie `smoke` weryfikuje migrację i seed przy każdym pushu.
- `tsconfig.json:3,8` — `include: ["**/*"]` i alias `@/*` obejmują pliki testów i `vitest.config.ts` bez zmian w konfiguracji TS.
- `CLAUDE.md` — konwencje: RLS z politykami per operacja i rola, typy współdzielone w `src/types.ts`, logika w `src/lib/services/`.

## What We're NOT Doing

- Sumowanie składników z wielu posiłków w listę zakupów (deduplikacja, suma per składnik, prezentacja „2 jajka — ok. 120 g”) — reguła biznesowa FR-015, należy do S-04.
- Zaokrąglanie i formatowanie liczb do wyświetlania — silnik zwraca surowe wartości; zaokrąglenie jest decyzją UI w S-02/S-04.
- UI do edycji katalogu składników oraz zapis z aplikacji (INSERT/UPDATE z klienta) — katalog wypełnia użytkownik przez Supabase Studio / SQL.
- Tabele przepisów, planu i list zakupów — powstaną w S-02, S-03, S-04.
- Dopasowywanie nazw składników z tekstu (import z czatu, aliasy) — należy do S-05/S-06.
- Zewnętrzne źródło danych odżywczych (API, import bazy produktów) — decyzja: dane wpisywane ręcznie.
- Wprowadzanie przykładowych składników na produkcję — seed działa tylko lokalnie i w CI.

## Implementation Approach

Dane trzymamy w bazie, a logikę w czystych funkcjach TypeScript, które dostają gotową strukturę katalogu w pamięci. Dzięki temu silnik da się w pełni przetestować bez bazy, a S-02/S-04 wołają te same funkcje. Cienki loader jest jedynym miejscem, które zna kształt wierszy z Supabase.

Kolejność rozstrzygania gramów dla linii (składnik, ilość, jednostka):

1. Niepoprawna ilość (nieskończona, ≤ 0) → brak `invalid_quantity`.
2. Składnika nie ma w katalogu → brak `unknown_ingredient`.
3. `g` → ilość; `kg` → ilość × 1000 (źródło `mass`).
4. `l` → traktowane jako 1000 × `ml`, dalej jak `ml`.
5. Przelicznik zapisany dla tego składnika i jednostki → źródło `ingredient`.
6. Ogólny przelicznik jednostki (nigdy dla `piece`) → źródło `generic`.
7. W przeciwnym razie → brak `missing_conversion`.

`computeNutrition` sumuje kcal/B/T/W tylko z linii, które mają gramy i wartości odżywcze; pozostałe trafiają do listy `missing` z powodem, a `complete` jest `false`.

## Critical Implementation Details

**Generowanie typów na Windows** — przekierowanie `>` w PowerShell zapisuje plik w UTF-16, którego TypeScript nie wczyta. Typy generuje skrypt npm `db:types` (npm na Windows używa `cmd.exe`, który zapisuje bajty bez konwersji) albo Git Bash, nigdy PowerShell.

**Konfiguracja Vitest** — `vitest.config.ts` to zwykły `defineConfig` z Vitest z aliasem `@` → absolutna ścieżka do `src` (względna wartość `./src` nie zadziała — Vite używa jej dosłownie), a nie `getViteConfig` z Astro: ten drugi ładuje adapter Cloudflare i runtime workerd, którego czyste funkcje nie potrzebują.

**Zapytania loadera** — bez filtrów PostgREST sklejanych ze stringów (`.or("ingredient_id.in.(...)")`); osobne zapytania z `.in(...)` i `.is(..., null)`. Pierwszy realny round-trip loadera z bazą nastąpi w S-02, więc kształt zapytań ma być oczywisty i typowany.

## Phase 1: Schemat katalogu w bazie

### Overview

Pierwsza migracja projektu: typ jednostek, tabele katalogu z RLS tylko do odczytu, domyślne przeliczniki miar; przykładowe dane w lokalnym seedzie; wygenerowane typy bazy podpięte do klienta Supabase.

### Changes Required:

#### 1. Migracja katalogu składników

**File**: `supabase/migrations/20261111120000_ingredient_catalog.sql`

**Intent**: Utworzyć schemat katalogu, który przechowuje wartości odżywcze składników i przeliczniki miar na gramy, z dostępem tylko do odczytu dla zalogowanych członków i wpisami wyłącznie przez Studio/SQL.

**Contract**:
- Enum `measure_unit`: `g`, `kg`, `ml`, `l`, `piece`, `tbsp`, `tsp`, `cup` (UI pokaże polskie nazwy: g, kg, ml, l, szt., łyżka, łyżeczka, szklanka). Pełny zestaw jest potrzebny przepisom w S-02, choć nie każda jednostka ma wiersz przelicznika.
- `ingredients`: `id uuid` PK (`gen_random_uuid()`), `name text not null`, `kcal_per_100g`, `protein_per_100g`, `fat_per_100g`, `carbs_per_100g` jako `numeric` nullable z `check (>= 0)`, `created_at timestamptz not null default now()`. Check „wszystkie cztery wartości odżywcze albo żadna” (`num_nulls(...) in (0, 4)`). Unikalny indeks na `lower(name)`.
- `unit_conversions`: `id uuid` PK, `ingredient_id uuid` nullable `references ingredients(id) on delete cascade` (NULL = przelicznik ogólny), `unit measure_unit not null`, `grams_per_unit numeric not null check (> 0)`, `unique nulls not distinct (ingredient_id, unit)`. Check `unit in ('ml','piece','tbsp','tsp','cup')` (g/kg są stałe w kodzie, `l` wynika z `ml`). Check `ingredient_id is not null or unit <> 'piece'` (sztuka tylko per składnik).
- Domyślne wiersze ogólne wstawiane w migracji (potrzebne też na produkcji): `ml` = 1, `tbsp` = 15, `tsp` = 5, `cup` = 250.
- RLS włączone na obu tabelach; po jednej polityce `for select to authenticated using (true)`. Brak polityk dla `anon` i brak polityk INSERT/UPDATE/DELETE — zapis tylko rolą z pominięciem RLS (Studio, SQL editor).

#### 2. Lokalny seed

**File**: `supabase/seed.sql`

**Intent**: Dać kilka przykładowych składników do lokalnej weryfikacji i do CI, w tym świadome luki, żeby ścieżki braków danych dało się sprawdzić na prawdziwych wierszach.

**Contract**: Przykładowo: jajko (z przelicznikiem `piece` = 60), mąka pszenna (`tbsp` = 10), mleko 2% (bez przeliczników — korzysta z ogólnego `ml`/`cup`), olej rzepakowy (`tbsp` = 14, `ml` = 0.92), cukier (`tsp` = 4), awokado (wartości odżywcze bez przelicznika `piece`) oraz jeden składnik bez wartości odżywczych. Wartości przybliżone i opisane w pliku jako przykładowe. Seed nie trafia na produkcję (`db push` go nie stosuje).

#### 3. Typy bazy i skrypt generujący

**File**: `src/db/database.types.ts` (wygenerowany), `package.json`, `eslint.config.js`

**Intent**: Typować dostęp do katalogu, żeby loader i przyszłe wycinki pracowały na typach wynikających ze schematu, a nie na ręcznie przepisanych kształtach.

**Contract**: Skrypt `"db:types": "supabase gen types typescript --local > src/db/database.types.ts"` (wymaga uruchomionej lokalnej bazy). Plik jest commitowany, bo job `ci` nie uruchamia Supabase. `src/db/database.types.ts` trafia bezwarunkowo do ignorowanych w `eslint.config.js` — `stylisticTypeChecked` (`eslint.config.js:17`) i `prettier/prettier` odrzucają kształt generowany przez Supabase (`type` zamiast `interface`, sygnatury indeksu); pliku nie edytuje się ręcznie.

#### 5. Ta sama wersja CLI Supabase w CI

**File**: `.github/workflows/ci.yml`

**Intent**: Stosować migracje i seed w CI tą samą wersją CLI co lokalnie, żeby weryfikacja w jobie `smoke` dotyczyła tego, co uruchamiasz u siebie.

**Contract**: W kroku `supabase/setup-cli@v1` zamienić `version: latest` (obecnie instaluje v3.x) na `version: 2.122.0`, zgodnie z devDependency `supabase` w `package.json`. Podbijanie wersji odtąd świadomie, razem w obu miejscach.

#### 4. Typowany klient Supabase

**File**: `src/lib/supabase.ts`

**Intent**: Podpiąć typ `Database` do klienta serwerowego, żeby zapytania do nowych tabel były sprawdzane przez TypeScript.

**Contract**: `createServerClient<Database>(...)`; reszta funkcji `createClient` bez zmian (auth i middleware działają jak dotąd).

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z migracją i seedem: `npx supabase db reset`
- Typy bazy wygenerowane do `src/db/database.types.ts`: `npm run db:types`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Studio pokazuje obie tabele z włączonym RLS, 4 domyślne przeliczniki i przykładowe składniki
- Ograniczenia odrzucają złe dane: ogólny przelicznik sztuki, duplikat ogólnej łyżki, częściowe wartości odżywcze
- RLS: rola anon widzi 0 wierszy, rola authenticated widzi katalog

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 2: Silnik przeliczeń z testami

### Overview

Wprowadzenie Vitest (lokalnie i w CI), typów domenowych oraz dwóch czystych funkcji: `toGrams` i `computeNutrition`, w pełni pokrytych testami jednostkowymi na katalogu w pamięci.

### Changes Required:

#### 1. Runner testów

**File**: `package.json`, `vitest.config.ts`

**Intent**: Dodać runner testów, którego S-02/S-04 będą używać dalej, bez wciągania adaptera Cloudflare do testów.

**Contract**: `vitest` w `devDependencies`; skrypt `"test": "vitest run"`. `vitest.config.ts`: `defineConfig` z `vitest/config`, `resolve.alias` `@` → ścieżka absolutna `fileURLToPath(new URL("./src", import.meta.url))` (Vite nie zamienia względnych wartości aliasu na ścieżki w systemie plików), `test.include: ["src/**/*.test.ts"]`, środowisko `node`. Testy umieszczone obok kodu jako `*.test.ts`.

#### 2. Testy w CI

**File**: `.github/workflows/ci.yml`

**Intent**: Uruchamiać testy przy każdym pushu i PR, żeby guardrail poprawności obliczeń nie zależał od pamięci.

**Contract**: Krok `- run: npm test` w jobie `ci`, po `npm run lint`, przed `npx astro check`.

#### 3. Dokumentacja konwencji

**File**: `CLAUDE.md`

**Intent**: Usunąć nieaktualne zdanie o braku runnera testów i opisać nowy.

**Contract**: W sekcji Commands dodać `npm test` (Vitest, testy jednostkowe `src/**/*.test.ts`) i `npm run db:types`; zastąpić zdanie „There is no unit/integration test runner configured yet…” opisem: Vitest dla czystej logiki, `npm run smoke` dla przepływu auth na działającym serwerze. W sekcji CI zaktualizować zdanie „runs lint + `astro check` + build” na „runs lint + tests + `astro check` + build”.

#### 4. Typy domenowe

**File**: `src/types.ts`

**Intent**: Zdefiniować kontrakt silnika, z którego korzystają loader (faza 3), S-02 i S-04.

**Contract**: Typy poniżej są kontraktem dla dalszych wycinków — nazwy i kształty powinny zostać zachowane.

```ts
export type MeasureUnit = Database["public"]["Enums"]["measure_unit"];

export interface NutritionValues { kcal: number; protein: number; fat: number; carbs: number; }

export interface CatalogIngredient {
  id: string;
  name: string;
  nutritionPer100g: NutritionValues | null;
  conversions: Partial<Record<MeasureUnit, number>>; // grams per unit, ingredient-specific
}

export interface IngredientCatalog {
  ingredients: Map<string, CatalogIngredient>;
  genericConversions: Partial<Record<MeasureUnit, number>>;
}

export interface QuantityLine { ingredientId: string; quantity: number; unit: MeasureUnit; }

export type GramsSource = "mass" | "ingredient" | "generic";
export type GramsFailure = "invalid_quantity" | "unknown_ingredient" | "missing_conversion";
export type GramsResult =
  | { ok: true; grams: number; source: GramsSource }
  | { ok: false; reason: GramsFailure };

export interface MissingLine {
  line: QuantityLine;
  ingredientName: string | null;
  reason: GramsFailure | "missing_nutrition";
}

export interface NutritionResult { totals: NutritionValues; complete: boolean; missing: MissingLine[]; }
```

#### 5. Przeliczanie na gramy

**File**: `src/lib/services/unit-conversion.ts`

**Intent**: Zamienić jedną linię (składnik, ilość, jednostka) na gramy według kolejności z sekcji Implementation Approach, oznaczając źródło przelicznika albo powód braku.

**Contract**: `toGrams(line: QuantityLine, catalog: IngredientCatalog): GramsResult`. Funkcja czysta, bez wyjątków dla danych wejściowych — każdy problem to `{ ok: false, reason }`. `piece` nigdy nie korzysta z przelicznika ogólnego; `l` = 1000 × wynik dla `ml` (z zachowaniem źródła).

#### 6. Wartości odżywcze

**File**: `src/lib/services/nutrition.ts`

**Intent**: Policzyć sumę kcal/B/T/W dla listy linii (przepis, dzień), nie gubiąc po cichu pozycji bez danych.

**Contract**: `computeNutrition(lines: QuantityLine[], catalog: IngredientCatalog): NutritionResult`. Wkład linii = gramy / 100 × wartości na 100 g. Linia bez gramów → `missing` z powodem z `toGrams`; składnik bez wartości odżywczych → `missing` z `missing_nutrition`. `complete = missing.length === 0`; pusta lista → zera i `complete: true`. Wartości bez zaokrąglania.

#### 7. Testy jednostkowe silnika

**File**: `src/lib/services/unit-conversion.test.ts`, `src/lib/services/nutrition.test.ts`

**Intent**: Zablokować testami kolejność rozstrzygania i obsługę braków — to tutaj żyje guardrail „nic nie brakuje, nic nie jest zdublowane”.

**Contract**: Katalog budowany w pamięci w testach (bez bazy). Przypadki z sekcji Testing Strategy, w tym przykład „2 łyżki mąki”.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe silnika przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Testy obejmują przykład „2 łyżki mąki” (20 g z przelicznikiem mąki, 30 g z ogólnego zapasu) oraz każdy powód braku danych
- Krok `npm test` jest widoczny i zielony w jobie `ci` po wypchnięciu na GitHub

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 3: Loader katalogu i wdrożenie

### Overview

Jedyne miejsce, które zna kształt wierszy z Supabase: czysta funkcja budująca katalog i funkcja pobierająca dane. Na koniec migracja trafia na hostowany Supabase.

### Changes Required:

#### 1. Loader katalogu

**File**: `src/lib/services/ingredient-catalog.ts`

**Intent**: Zamienić wiersze `ingredients` i `unit_conversions` na `IngredientCatalog`, żeby S-02/S-04 dostawały gotową strukturę dla silnika.

**Contract**:
- `buildCatalog(ingredientRows, conversionRows): IngredientCatalog` — czysta; wiersze z `ingredient_id = null` trafiają do `genericConversions`, pozostałe do `conversions` właściwego składnika; `nutritionPer100g = null`, gdy wartości odżywcze są puste (schemat gwarantuje „wszystkie albo żadna”). Typy wierszy pochodzą z `Database`.
- `loadIngredientCatalog(supabase: SupabaseClient<Database>, ingredientIds: string[]): Promise<IngredientCatalog>` — pobiera wskazane składniki, ich przeliczniki i wszystkie przeliczniki ogólne (osobne zapytania `.in(...)` i `.is("ingredient_id", null)`); pusta lista ID → katalog tylko z przelicznikami ogólnymi. Błąd Supabase → wyjątek z komunikatem (decyzja o prezentacji należy do wywołującego).

#### 2. Testy loadera

**File**: `src/lib/services/ingredient-catalog.test.ts`

**Intent**: Sprawdzić mapowanie wierszy na katalog bez bazy.

**Contract**: Testy `buildCatalog`: rozdział ogólne vs per składnik, `nutritionPer100g = null` dla pustych wartości, kilka przeliczników jednego składnika. `loadIngredientCatalog` nie jest testowany jednostkowo (cienka warstwa zapytań, typowana przez `Database`).

#### 3. Wdrożenie migracji na produkcję

**File**: — (operacja ręczna, bramka człowieka)

**Intent**: Udostępnić katalog na hostowanym Supabase, zanim S-02 zacznie z niego korzystać.

**Contract**: `npx supabase login` (jednorazowo, token dostępu przez przeglądarkę), `npx supabase link --project-ref <ref>` (jednorazowo; pyta o hasło bazy z panelu Supabase → Project Settings → Database), następnie `npx supabase db push` (też może zapytać o hasło bazy) — albo wklejenie migracji w SQL editor hostowanego projektu. Migracja jest addytywna (nowe obiekty, brak zmian w istniejących danych). Seed nie jest stosowany na produkcji.

### Success Criteria:

#### Automated Verification:

- Wszystkie testy przechodzą, w tym `buildCatalog`: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Migracja wdrożona na hostowany Supabase bez błędów
- Hostowane Studio: obie tabele, RLS włączone, 4 domyślne przeliczniki, brak przykładowych składników z seeda
- RLS na produkcji: w SQL editor `set role anon` zwraca 0 wierszy, `set role authenticated` zwraca wiersze

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`toGrams`:
- `250 g` → 250, źródło `mass`; `1.5 kg` → 1500, źródło `mass`
- `2 tbsp` mąki (przelicznik mąki 10) → 20 g, źródło `ingredient`
- `2 tbsp` składnika bez własnego przelicznika → 30 g, źródło `generic`
- `2 piece` jajka (60) → 120 g; `2 piece` awokado bez przelicznika → `missing_conversion` (brak ogólnej sztuki)
- `0.5 l` mleka bez przelicznika `ml` → 500 g (`generic`); `1 l` oleju z `ml` = 0.92 → 920 g (`ingredient`)
- ilość `0`, ujemna, `NaN`, `Infinity` → `invalid_quantity`
- nieznane `ingredientId` → `unknown_ingredient`

`computeNutrition`:
- dwie kompletne linie (np. 100 g mąki + 2 jajka) → poprawna suma kcal/B/T/W, `complete: true`
- linia ze składnikiem bez wartości odżywczych → pominięta w sumie, w `missing` z `missing_nutrition`, `complete: false`
- linia z brakującym przelicznikiem → w `missing` z `missing_conversion`, pozostałe linie nadal zsumowane
- pusta lista → zera, `complete: true`

`buildCatalog`:
- wiersze z `ingredient_id = null` w `genericConversions`
- składnik z pustymi wartościami odżywczymi → `nutritionPer100g: null`
- kilka przeliczników jednego składnika zgrupowanych poprawnie

### Integration Tests:

- Job `smoke` w CI stosuje migrację i seed przez `supabase start` — błąd SQL wywraca CI.
- Pierwszy round-trip `loadIngredientCatalog` z bazą nastąpi w S-02 (pierwszy konsument).

### Manual Testing Steps:

1. `npx supabase db reset`, otwórz lokalne Studio i sprawdź tabele, RLS, 4 przeliczniki ogólne i seed.
2. W SQL editor spróbuj wstawić ogólny przelicznik `piece`, drugi ogólny `tbsp` i składnik z samym `kcal_per_100g` — każde ma zostać odrzucone.
3. W SQL editor: `set role anon; select count(*) from ingredients;` → 0; `set role authenticated;` → liczba z seeda.
4. Po `db push` powtórz kroki 1 i 3 na produkcji (bez seeda).

## Performance Considerations

Brak istotnych: katalog dla przepisu lub kilku dni to kilkadziesiąt wierszy, obliczenia są liniowe w pamięci.

## Migration Notes

Migracja jest addytywna i nie dotyka istniejących danych. `wrangler rollback` nie cofa zmian w bazie (`context/foundation/infrastructure.md`, Operational Story); wycofanie oznacza ręczne usunięcie obu tabel i typu `measure_unit`, co jest bezpieczne, dopóki żaden wycinek z nich nie korzysta.

## References

- Roadmap: `context/foundation/roadmap.md` — F-01, Unlocks S-02 i S-04
- PRD: `context/foundation/prd.md` — FR-008, FR-015, Business Logic, Open Questions 3 i 8
- Infrastruktura: `context/foundation/infrastructure.md` — Operational Story (rollback, sekrety)
- Wdrożenie: `context/deployment/deploy-plan.md` — hostowany Supabase
- Klient Supabase: `src/lib/supabase.ts:9`
- CI: `.github/workflows/ci.yml:18-25,41`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Schemat katalogu w bazie

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z migracją i seedem: `npx supabase db reset` — b306747
- [x] 1.2 Typy bazy wygenerowane do `src/db/database.types.ts`: `npm run db:types` — b306747
- [x] 1.3 Lint przechodzi: `npm run lint` — b306747
- [x] 1.4 Sprawdzenie typów przechodzi: `npx astro check` — b306747
- [x] 1.5 Build przechodzi: `npm run build` — b306747

#### Manual

- [x] 1.6 Studio pokazuje obie tabele z włączonym RLS, 4 domyślne przeliczniki i przykładowe składniki — b306747
- [x] 1.7 Ograniczenia odrzucają złe dane: ogólny przelicznik sztuki, duplikat ogólnej łyżki, częściowe wartości odżywcze — b306747
- [x] 1.8 RLS: rola anon widzi 0 wierszy, rola authenticated widzi katalog — b306747

### Phase 2: Silnik przeliczeń z testami

#### Automated

- [x] 2.1 Testy jednostkowe silnika przechodzą: `npm test` — b8347ed
- [x] 2.2 Lint przechodzi: `npm run lint` — b8347ed
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — b8347ed
- [x] 2.4 Build przechodzi: `npm run build` — b8347ed

#### Manual

- [x] 2.5 Testy obejmują przykład „2 łyżki mąki” (20 g z przelicznikiem mąki, 30 g z ogólnego zapasu) oraz każdy powód braku danych — b8347ed
- [x] 2.6 Krok `npm test` jest widoczny i zielony w jobie `ci` po wypchnięciu na GitHub — b8347ed

### Phase 3: Loader katalogu i wdrożenie

#### Automated

- [x] 3.1 Wszystkie testy przechodzą, w tym `buildCatalog`: `npm test` — 3c4d4c1
- [x] 3.2 Lint przechodzi: `npm run lint` — 3c4d4c1
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — 3c4d4c1
- [x] 3.4 Build przechodzi: `npm run build` — 3c4d4c1

#### Manual

- [x] 3.5 Migracja wdrożona na hostowany Supabase bez błędów — 3c4d4c1
- [x] 3.6 Hostowane Studio: obie tabele, RLS włączone, 4 domyślne przeliczniki, brak przykładowych składników z seeda — 3c4d4c1
- [x] 3.7 RLS na produkcji: w SQL editor `set role anon` zwraca 0 wierszy, `set role authenticated` zwraca wiersze — 3c4d4c1
