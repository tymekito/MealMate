# Test Plan

> Phased test rollout for this project. Strategy is frozen at the top
> (§1–§5); cookbook patterns at the bottom (§6) fill in as phases ship.
> Read before writing any new test.
>
> Refresh: re-run `/10x-test-plan --refresh` when stale (see §8).
>
> Last updated: 2026-11-15

## 1. Strategy

Tests follow three non-negotiable principles for this project:

1. **Cost × signal.** The cheapest test that gives a real signal for the
   risk wins. Do not promote to e2e because e2e "feels safer." Do not put a
   vision model on top of a deterministic visual diff that already catches
   the regression.
2. **User concerns are first-class evidence.** Risks anchored in "the
   team is worried about X, and the failure would surface somewhere in
   <area>" carry the same weight as PRD lines or hot-spot data.
3. **Risks are scenarios, not code locations.** This plan documents _what
   could fail_ and _why we believe it's likely_ — drawn from documents,
   interview, and codebase _signal_ (churn, structure, test base). It does
   NOT claim to know which line owns the failure. That knowledge is
   produced by `/10x-research` during each rollout phase. If the plan and
   research disagree about where the failure lives, research is the
   ground truth.

Hot-spot scope used for likelihood weighting: `src/`, `supabase/migrations/`, `scripts/` (wykluczone: `src/db/database.types.ts`, `context/`, `.claude/`, lockfile, wynik buildu).

## 2. Risk Map

Najważniejsze scenariusze awarii, uporządkowane wg ryzyko = wpływ × prawdopodobieństwo. Kolumna Source cytuje _dowód, który podniósł ryzyko_ — nigdy plik jako „miejsce awarii” (zob. §1 zasada #3).

| #   | Risk (failure scenario)                                                                                                                                                                                                                          | Impact | Likelihood | Source (evidence — not anchor)                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Lista zakupów z zaznaczonych dni pomija składnik albo dubluje go (te same jajka jako osobne pozycje w sztukach i gramach, warianty nazwy, posiłek z usuniętego przepisu znika zamiast być widoczną luką) — członek wraca ze sklepu bez produktu. | High   | High       | PRD Guardrails, FR-015, US-01; interview Q1; archive `2026-11-15-shopping-list-from-plan`, `2026-11-11-unit-and-nutrition-conversion-engine`; hot-spot dir `src/lib/services/` (26 zmian plików, 10 commitów/30d)                     |
| 2   | Przepis zapisany formularzem ma brakujące lub błędne kcal/B/T/W (składnik bez wartości odżywczych lub przelicznika sztuk/miar), a ekran nie sygnalizuje, że wartości są niepełne.                                                                | High   | High       | PRD FR-008; interview Q1, Q4; archive `2026-11-11-unit-and-nutrition-conversion-engine` (katalog wpisywany ręcznie, celowe luki); roadmap F-01 Risk; hot-spot dir `src/lib/services/`                                                 |
| 3   | Członek wypełnia formularz (przepis, posiłek w planie, cel), a zapis kończy się 500, przechodzi częściowo albo zapisuje inne wartości niż wpisane — bez czytelnego komunikatu; wpisane dane przepadają.                                          | High   | High       | interview Q4; archive `2026-11-15-day-meal-plan-with-targets` (review: 500 przy parsowaniu formularza), `2026-11-11-daily-targets-preferences` (luka wciąż otwarta); hot-spot dir `src/pages/api/` (18 zmian plików, 11 commitów/30d) |
| 4   | **Nadużycie:** obca osoba po otwartej rejestracji czyta lub zmienia cudze przepisy, plany albo listy, podając cudze id (IDOR / luka w politykach dostępu).                                                                                       | High   | Medium     | PRD Access Control, Open Question 1; archive: wszystkie polityki dostępu weryfikowane wyłącznie ręcznie (S-02, S-03, S-04); hot-spot dir `supabase/migrations/` (6 commitów/30d)                                                      |
| 5   | Asystent zapisuje zmianę bez zatwierdzenia albo zatwierdzony szkic zapisuje się dwukrotnie lub w innej postaci niż pokazana.                                                                                                                     | High   | Medium     | PRD FR-021, Guardrails; roadmap S-05–S-08 (kolejne w kolejce); archive `2026-11-11-chat-assistant-scaffold` (e2e szkic → zatwierdzenie → zapis odłożony do S-05)                                                                      |
| 6   | **Nadużycie zasobów:** koszt modelu przekracza 10 USD/mies. — pętla wywołań, zmiana bramki lub dowolny nowo zarejestrowany użytkownik wypala budżet, a limit tego nie zatrzymuje.                                                                | Medium | Medium     | PRD NFR (10 USD/mies.); otwarta zmiana `assistant-openrouter-gateway` (ręczne sprawdzenie limitu niewykonane); hot-spot dir `src/lib/assistant/` (15 zmian plików/30d)                                                                |

### Risk Response Guidance

| Risk | What would prove protection                                                                                                                                                      | Must challenge                                                                                                                                                          | Context `/10x-research` must ground                                                                                | Likely cheapest layer                                                        | Anti-pattern to avoid                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| #1   | Dla znanego planu kilku dni każdy składnik występuje dokładnie raz z sumą w gramach; brak przelicznika lub usunięty przepis jest widoczną luką na liście, nie znikniętą pozycją. | „Zielony test sumowania = poprawna lista w sklepie”; czy osobne pozycje sztuki/gramy to zamierzony kompromis, czy wada wobec PRD FR-015 („wspólna jednostka to gramy”). | Droga plan → zapisana lista → widok; reguły scalania nazw i jednostek; fixture katalogu z lukami.                  | unit (wyrocznia z ręcznych wyliczeń wg PRD) + integracja z lokalnym Supabase | Oczekiwana wartość podniesiona z implementacji (problem wyroczni).          |
| #2   | Przepis ze składnikiem bez danych lub przelicznika pokazuje „niepełne” i wskazuje brakujący składnik; kompletny przepis daje wartości zgodne z ręcznym wyliczeniem.              | „Brak błędu = wartości pełne”.                                                                                                                                          | Kiedy liczone są makra (zapis vs odczyt); jak brak danych trafia do UI.                                            | unit + integracja ścieżki zapisu                                             | Tylko kompletny katalog w fixture (happy path).                             |
| #3   | Błędne dane formularza dają 4xx z komunikatem, nie 500; zapis atomowy (zła linia cofa całość); zapisane = wpisane.                                                               | „Schemat walidacji przechodzi = trasa obsługuje formularz”.                                                                                                             | Kształt danych wysyłanych przez formularz; tłumaczenie błędów; transakcja zapisu przepisu.                         | integracja tras API; test komponentu tylko dla logiki po stronie klienta     | e2e tam, gdzie wystarczy integracja trasy; mockowanie bazy w teście zapisu. |
| #4   | Użytkownik B dostaje 404/brak danych przy odczycie, edycji i usuwaniu zasobu użytkownika A — przez API i bezpośrednio przez REST bazy.                                           | „Zalogowany = uprawniony”.                                                                                                                                              | Polityki per tabela i operacja; funkcje uruchamiane z uprawnieniami właściciela; uprawnienia kolumn; bucket zdjęć. | integracja z dwoma użytkownikami na lokalnym Supabase                        | Test tylko dostępu anonimowego.                                             |
| #5   | Bez zatwierdzenia baza się nie zmienia; podwójne zatwierdzenie zapisuje raz; zapis odpowiada pokazanemu szkicowi, zmieniony payload jest odrzucany.                              | „Końcowy status 200 = poprawny zapis”.                                                                                                                                  | Cykl życia szkicu; ponowna walidacja przy zatwierdzeniu; rejestr akcji.                                            | integracja                                                                   | Mock modelu zwracający idealny szkic jako jedyny przypadek.                 |
| #6   | Po przekroczeniu limitu kolejna wiadomość jest odrzucana przed wywołaniem modelu; koszt każdego wywołania trafia do rejestru na obu bramkach.                                    | „Limit działa, bo jest sprawdzany” — sprawdzany raz na wiadomość, nie na pętlę.                                                                                         | Moment sprawdzenia limitu; wycena na bramce OpenRouter.                                                            | unit + integracja z atrapą bramki                                            | Prawdziwe wywołania modelu w CI.                                            |

## 3. Phased Rollout

Each row is a discrete rollout phase that will open its own change folder
via `/10x-new`. Status moves left-to-right through the values below; the
orchestrator updates Status as artifacts appear on disk.

| #   | Phase name                        | Goal (one line)                                                                                    | Risks covered     | Test types                                        | Status      | Change folder                                                         |
| --- | --------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------- | ----------- | --------------------------------------------------------------------- |
| 1   | Critical-path numbers             | Udowodnić, że przepis → makro → plan → lista nie gubi i nie dubluje składników, a luki są widoczne | #1, #2            | unit + integration (local Supabase)               | complete    | context/archive/2026-11-15-testing-critical-path-numbers/             |
| 2   | Forms and API routes              | Błędne dane dają 4xx, zapis jest atomowy, zapisane = wpisane                                       | #3                | integration (API routes) + component where needed | complete    | context/archive/2026-11-15-testing-forms-and-api-routes/              |
| 3   | Data isolation and draft approval | Brak dostępu do cudzych danych i brak zapisu bez zatwierdzenia — przed S-05–S-08                   | #4, #5            | integration (two users, draft lifecycle)          | complete    | context/archive/2026-11-27-testing-data-isolation-and-draft-approval/ |
| 4   | AI cost cap and quality gates     | Limit kosztu chroni budżet; testy integracyjne wymagane w CI; lokalny hook po edycji               | #6, cross-cutting | unit + integration, CI gate, post-edit hook       | not started | —                                                                     |

## 4. Stack

The classic test base for this project. AI-native tools (if any) carry a
`checked:` date so future readers can see which lines need re-verification.

Profil bazy testów: **sparse** — Vitest skonfigurowany, 14 plików testowych, wszystkie w `src/lib/` (czysta logika); trasy API, polityki dostępu, funkcje SQL i UI bez testów.

| Layer                  | Tool                                                              | Version | Notes                                                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit                   | Vitest                                                            | 5.1     | Istnieje; środowisko node, testy obok kodu (`src/**/*.test.ts`).                                                                                        |
| integration (DB + API) | Vitest + lokalny Supabase (CLI)                                   | 2.122.0 | none yet — see Phase 1 (baza), Phase 2 (trasy API).                                                                                                     |
| component              | none — deliberately (Phase 2): logic in pure helpers, unit-tested | —       | Zob. §7; wracamy, gdy logika formularza przeniesie się z czystych helperów.                                                                             |
| model gateway          | atrapa klienta w testach                                          | —       | Istniejące podejście z testów asystenta; bez prawdziwych wywołań w CI (Phase 4).                                                                        |
| smoke                  | `scripts/smoke.mjs`                                               | —       | Istnieje; przepływ auth na produkcyjnym podglądzie.                                                                                                     |
| e2e                    | none                                                              | —       | Celowo nieplanowane — żadne ryzyko nie wymaga pełnej przeglądarki taniej niż integracja.                                                                |
| (optional) AI-native   | LLM-as-judge dla szkiców przepisu z linku — checked: 2026-11-15   | n/a     | Rozważyć dopiero po S-06. When NOT to use: wszystko, co da się sprawdzić deterministycznie (pola, ilości, makra), oraz każdy przebieg w CI bez budżetu. |

**Stack grounding tools (current session):**

- Docs: Cloudflare docs MCP — dostępny, nie odpytywany (platforma wykluczona z testów, §7); Context7 — not available in current session; checked: 2026-11-15
- Search: WebSearch — dostępny, nieużyty na etapie strategii; Exa.ai — not available in current session; checked: 2026-11-15
- Runtime/browser: none — brak Playwright MCP / narzędzia przeglądarki; not used; checked: 2026-11-15
- Provider/platform: Cloudflare MCP, GitHub przez `gh` CLI — możliwe do inspekcji przebiegów CI; Supabase MCP — not available in current session; checked: 2026-11-15

## 5. Quality Gates

| Gate                                             | Where              | Required?                                       | Catches                                           |
| ------------------------------------------------ | ------------------ | ----------------------------------------------- | ------------------------------------------------- |
| lint + typecheck (`npm run lint`, `astro check`) | local + CI         | required                                        | dryf składni i typów                              |
| `lint:ui`                                        | pre-commit + CI    | required                                        | literały kolorów i wartości arbitralne w widokach |
| unit (`npm test`)                                | local + CI         | required                                        | regresje logiki                                   |
| integration (lokalny Supabase)                   | local + CI         | required after §3 Phase 4 (lokalnie od Phase 1) | regresje zapisu, dostępu i tras API               |
| smoke (`npm run smoke`)                          | CI                 | required                                        | zepsuty przepływ auth na podglądzie produkcyjnym  |
| post-edit hook                                   | local (agent loop) | recommended after §3 Phase 4                    | regresje w momencie edycji                        |

## 6. Cookbook Patterns

How to add new tests in this project. Each sub-section is filled in once
the relevant rollout phase ships; before that, the sub-section reads
"TBD — see §3 Phase <N>."

### 6.1 Adding a unit test

- **Location**: obok kodu, `src/**/<module>.test.ts`.
- **Run locally**: `npm test`.
- **Reference test**: `src/lib/services/shopping-list.test.ts`.
- **Wzorzec wyroczni z ręcznych wyliczeń** (sumy listy, makra z lukami):
  - katalog z `seedCatalog()` / `seedId(name)` z `src/test/fixtures/seed-catalog.ts` — wierne lustro `supabase/seed.sql` + generycznych przeliczników z migracji katalogu (ml 1 g, tbsp 15 g, tsp 5 g, cup 250 g); zmiana seeda = zmiana fixture;
  - każda oczekiwana wartość ma obok komentarz z rachunkiem (np. `// jajko: 2 x 0.5 + 2 x 0.75 = 2.5 szt.; 2.5 x 60 g = 150 g`), nigdy wartość skopiowana z przebiegu;
  - sumy ułamków porcji porównuj przez `toBeCloseTo(x, 9)`, makra przez `toBeCloseTo`;
  - przypadki z luką sprawdzają „jeden wiersz + widoczna luka” (`grams: null` + `reason`, `complete: false` + nazwany składnik), nie pełną sumę gramów;
  - reference test: `describe("buildShoppingList with the seed catalog")` w `src/lib/services/shopping-list.test.ts` (scenariusz trzech dni).

### 6.2 Adding an integration test against local Supabase

- **Location**: obok kodu, `src/**/<module>.integration.test.ts` — projekt Vitest `integration`; `npm test` (projekt `unit`) ich nie uruchamia.
- **Run locally**: `npx supabase start` → `npx supabase db reset` (ładuje seed) → `npm run test:integration`.
- **Helpers** (`src/test/integration/`):
  - `createSignedInClient()` — świeży użytkownik przez `signUp` na plik, klient z RLS przyjmowany wprost przez repozytoria (`src/lib/services/*-repository.ts`);
  - `uniqueName(prefix)` — nazwy przepisów i nowych składników (nazwy składników są globalnie unikalne);
  - `seedIngredientIds(supabase, names)` — prawdziwe id składników z seeda.
- **Zasady**:
  - harness łączy się tylko z `SUPABASE_TEST_URL`/`SUPABASE_TEST_ANON_KEY` albo `npx supabase status -o env` i odrzuca każdy host inny niż `localhost`/`127.0.0.1` — `SUPABASE_URL` z `.env` nigdy nie jest czytany;
  - jeden użytkownik na plik (pliki biegną równolegle, a `shopping_lists` ma `unique(user_id)`); dwóch tylko w testach izolacji i szkiców — §6.4, §6.5;
  - każdy `it` tworzy własne przepisy i używa własnych dat — bez zależności od kolejności;
  - asercje na tym, co zwraca odczyt z bazy (np. zapisana migawka listy), nie na ponownym przeliczeniu.
- **Reference test**: `src/lib/services/shopping-list.integration.test.ts` (ryzyko #1); `src/lib/services/recipes.integration.test.ts` (ryzyko #2).

### 6.3 Adding a test for an API route / form

- **Location**: `src/test/api/<area>.integration.test.ts` — nigdy pod `src/pages/` (Astro routuje tam każdy `.ts` jako endpoint); wzorzec `src/**/*.integration.test.ts` projektu `integration` je łapie.
- **Run locally**: jak w §6.2 — `npx supabase start` → `npx supabase db reset` → `npm run test:integration` (jeden plik: `npm run test:integration -- src/test/api/<area>.integration.test.ts`).
- **Helpers** (`src/test/integration/route-context.ts`, obok helperów z §6.2):
  - `routeContext({ request, userId, params? })` — minimalny `APIContext` dla handlera (`locals.user`, `params`, `cookies`, `redirect` ze statusem domyślnym 302); brak `userId` = niezalogowany;
  - `formRequest(path, fields)` — natywny formularz (`application/x-www-form-urlencoded`); `multipartRequest(path, method, fields)` — wyspa przepisu (`FormData`); `jsonRequest(path, method, body)` — przypadek „to nie formularz”;
  - `redirectTarget(response)` — `{ status, pathname, searchParams }` z `Location`.
- **Mock klienta** (w każdym pliku testowym, bo `vi.mock` jest hoistowany; klient trzymany w `vi.hoisted`, wypełniany w `beforeAll`). Powód: `@/lib/supabase` importuje `astro:env/server`, którego Vitest nie rozwiązuje — podmieniamy tylko fabrykę klienta, baza, RLS i repozytoria zostają prawdziwe:

  ```ts
  const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
  vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));
  // beforeAll: ({ supabase, userId } = await createSignedInClient()); holder.client = supabase;
  // test: await POST(routeContext({ request: formRequest("/api/…", fields), userId }));
  ```

- **Zasady**:
  - asercja kontraktu odpowiedzi: trasy wysp (przepisy) — status + JSON (`400 {error:"validation", issues:[{path,message}]}`, `201/200 {id}`, `204`, `404`); trasy formularzy (plan, cel) — status + ścieżka `Location` + parametr `error` (klucz błędu planu lub czytelny komunikat), a dla kluczy dodatkowo niepusty `planErrorMessage(key)`;
  - „nic nie zapisano” sprawdzaj odczytem z bazy w każdym przypadku błędu (brak przepisu o tej nazwie, pusty dzień, niezmieniony cel, brak nowego składnika w katalogu po cofniętym zapisie);
  - „zapisane = wpisane” sprawdzaj odczytem (`getRecipe`, `getDayPlan`, `getTargetForDate`), nie odpowiedzią trasy; oczekiwane wartości wyprowadzaj z wejścia i reguł schematu/PRD (§6.1), nie z przebiegu;
  - nigdy nie mockuj bazy ani repozytoriów; stan z tego samego dnia (cel) — każdy `it` zapisuje własny punkt odniesienia; plan — własna data na `it`.
- **Reference test**: `src/test/api/recipes.integration.test.ts` (atomowość zapisu, 4xx zamiast 500) oraz `src/test/api/preferences.integration.test.ts` (przekierowanie formularza); `src/test/api/plan-meals.integration.test.ts` (klucze błędów planu). Ryzyko #3.

### 6.4 Adding a data-isolation test

- **Location**: REST/RPC i storage — `src/test/isolation/<area>.integration.test.ts`; trasy API — `src/test/api/isolation.integration.test.ts` (nigdy pod `src/pages/`, jak w §6.3).
- **Run locally**: jak w §6.2 (jeden plik: `npm run test:integration -- src/test/isolation/<area>.integration.test.ts`).
- **Helpers** (`src/test/integration/supabase.ts`): `TestUser` (`{ supabase, userId }`); `createUserPair()` — dwóch niezależnych użytkowników (`{ a, b }`, dwie rejestracje); `createAnonClient()` — klient z kluczem anon, bez sesji (ta sama gwardia hosta co `createSignedInClient()`). Wspólne fixtury w `src/test/integration/fixtures.ts`: `saveEggRecipe(user, eggId, namePrefix)`, `draftRow`, `recipesNamed`. Testy tras: `holder` z §6.3 plus mały helper przełączający `holder.client` i `userId` na czas jednego wywołania (`asUser` w `src/test/api/isolation.integration.test.ts`).
- **Kształt każdego przypadku**: A tworzy dane własnym klientem i prawdziwymi repozytoriami → kontrola pozytywna (to samo zapytanie działa dla A) → B próbuje → asercja na wyniku B **i** na danych A odczytanych jeszcze raz przez klienta A (pełna migawka wiersza; w storage — bajty obiektu). Brak klienta service-role, więc „dane A nietknięte” zawsze znaczy „A czyta je ponownie”. Pusty wynik B bez kontroli pozytywnej niczego nie dowodzi.
- **Zasady**:
  - UPDATE/DELETE na wierszu ukrytym przez RLS **nie jest błędem**: zapytanie się udaje i trafia 0 wierszy — asercja na pustym wyniku i na stanie bazy, nie na statusie. Dotyczy też tabel bez polityki danego czasownika (tabele tylko-do-dopisywania);
  - wstawienie z `user_id = A`, wiersz podpięty pod obcego rodzica (FK nie podlega RLS: `recipe_ingredients`, `meal_plan_entries`, `shopping_list_items`), „przenieś mój wiersz do A” i `upsert` na id A kończą się `42501`; ta sama reguła dla zmiany kolumn poza `update (checked)` w `shopping_list_items` (uprawnienie kolumnowe) i dla funkcji wywołanych przez `anon`; `save_recipe` z obcym id → `P0002`;
  - `anon`: select zwraca pustą tablicę (bez błędu), insert → `42501`, update/delete → 0 wierszy, z jednym wyjątkiem: UPDATE na `shopping_list_items` kończy się `42501` (uprawnienie do tabeli odebrane `anon`); katalog (`ingredients`, `unit_conversions`) jest czytelny dla zalogowanych członków i pusty dla `anon`; członek może dodać składnik (polityka insert, tylko nazwa) i zmienić jego cztery wartości odżywcze (polityka update z uprawnieniem kolumnowym: zmiana `name` → `42501`, usunięcie → 0 wierszy), a dla `anon` nic się nie zmienia (select pusty, insert `42501`, update/delete 0 wierszy) — to zamierzony wyjątek od „tylko własne wiersze” (zmiana `ingredient-nutrition-editing`);
  - trasy: JSON (`PUT`/`DELETE` przepisu, `PATCH` pozycji listy, `approve`/`reject` szkicu) → `404 {error:"not_found"}`; trasy formularzy planu → `303` + `error=recipe_not_found|not_found` (`redirectTarget`). Obcy id musi dawać dokładnie tę samą odpowiedź co losowy UUID (brak wyroczni istnienia);
  - storage (`recipe-photos`): odczyt cudzego obiektu (`download`, `createSignedUrl`) → `404`, `list` i `remove` → pusty wynik bez błędu, zapis (`upload`, `update`) → `403`; klucz `<B>/../<A>/…` nie nadpisuje obiektu A; „B ustawia własne `recipes.photo_path` na ścieżkę A” nie daje dostępu przez `signRecipePhotoUrls`/`removeRecipePhotos`;
  - każdy `it` ma własne dane i daty; `shopping_lists` ma `unique(user_id)`, więc test listy buduje ją od nowa (`createShoppingList` zastępuje listę użytkownika); plik = dwie rejestracje (limit 30 / 5 min; pełny przebieg ma dziś 17).
- **Sprawdzenie niepustości testu** (po każdej fazie izolacji): poluzuj politykę lokalnie (`docker exec -i supabase_db_<projekt> psql -U postgres -d postgres`), uruchom plik, zobacz czerwony test, przywróć `npx supabase db reset`. Postgres stosuje politykę SELECT także do UPDATE/DELETE, więc poluzowanie samej polityki UPDATE nic nie zmienia, dopóki SELECT ukrywa wiersz — luzuj SELECT + UPDATE + DELETE razem, żeby zobaczyć testy zapisu.
- **Reference test**: `src/test/isolation/rest-isolation.integration.test.ts` (tabele, RPC, anon; blok „shared ingredient catalog” — katalog składników), `src/test/api/isolation.integration.test.ts` (trasy), `src/test/api/ingredient-nutrition.integration.test.ts` (trasa `PATCH` wartości składnika i zapis przepisu z wartościami), `src/test/isolation/storage-isolation.integration.test.ts` (bucket). Ryzyko #4.

### 6.5 Adding a test for a chat action / draft

- **Location**: poziom repozytorium — `src/lib/assistant/drafts.integration.test.ts`; trasy — `src/test/api/assistant-drafts.integration.test.ts`.
- **Run locally**: jak w §6.2.
- **Rejestr akcji** (`src/lib/assistant/registry.ts`) był pusty w chwili pisania testów Phase 3; od S-05 zawiera prawdziwą akcję `add_recipe` (`assistantActions = [addRecipeAction]`, ma własne testy `add-recipe*.test.ts`). Testy szkiców celowo jej nie używają, żeby nie zależeć od treści akcji produkcyjnych: używają **akcji testowej** `create_test_recipe` (ścisły schemat `{ name, servings }`, `summarize` podaje oba pola, `execute` wywołuje prawdziwy `saveRecipe` jako zatwierdzający), dzięki czemu „baza się zmieniła” to po prostu przepis o unikalnej nazwie odczytany przez klienta właściciela:
  - poziom repozytorium: akcja wstrzyknięta przez `ApproveDraftDeps.actions` / zależność `actions` w `runAssistantTurn`; szkice przez prawdziwe `createAssistantRepository(client)`; model to atrapa `createMessage` (jak w `chat.test.ts`); `recordUsage` to `vi.fn` (`ai_usage` poza zakresem);
  - poziom tras: `vi.mock("@/lib/assistant/registry", …)` z asynchroniczną fabryką i dynamicznymi importami (`zod`, `saveRecipe`, `findActionIn`), bo fabryka jest hoistowana; `holder.executed` zlicza wykonania akcji; szkice tworzone jako właściciel przez `createDraft`.
- **Zasady**:
  - asercje na stanie bazy (liczba przepisów o tej nazwie, wiersz szkicu odczytany ponownie), nie tylko na wartości zwróconej przez `approveDraft` / trasę;
  - nigdy tylko „idealny szkic od modelu”: nieprawidłowe dane, nieznane narzędzie, urwane wywołanie (`stop_reason: "max_tokens"`) i dodatkowy klucz nie tworzą szkicu ani przepisu;
  - „raz” sprawdzaj kolejnym zatwierdzeniem (`not_pending`) **i** współbieżnym `Promise.all` 5 zatwierdzeń: dokładnie jedno `ok`, jedno wykonanie, jeden przepis;
  - cudzy szkic: `approveDraft`/`rejectDraft`/trasy → `not_found` / `404`, szkic A nadal `pending`, brak przepisu, `listPendingDrafts` B go nie zawiera, a REST select/update B trafia 0 wierszy;
  - kontrakt tras: `401 {error:"unauthorized"}` (klient z ważną sesją, ale bez `locals.user` — zatrzymuje tylko własna kontrola trasy), nie-UUID i obcy id → `404`, ponowne zatwierdzenie i mieszanka reject/approve → `409 {error:"not_pending"}`, `200` z DTO szkicu **bez** klucza `payload`;
  - integralność szkicu (zmiana `draft-payload-integrity`) to wymagania, nie charakterystyka — `describe` „draft integrity (database guard)”, „validated payload” i „stale applying recovery” w `drafts.integration.test.ts`:
    - treść niezmienna: `action`, `payload`, `summary`, `user_id`, `created_at`, `id` po utworzeniu — zmiana przez REST (także w połączeniu z legalną) → `42501`, a wiersz odczytany ponownie (pełna migawka) bez zmian; po odrzuconej próbie zatwierdzenie wykonuje oryginalny payload dokładnie raz;
    - status jednokierunkowy: tylko `pending → applying | rejected` i `applying → applied | failed`; `pending → applied | failed` (pominięcie wykonania) i powrót do `pending` → `42501`; `result_message`/`error`/`decided_at` zmieniają się tylko razem ze statusem końcowym;
    - wiersze końcowe (`applied`, `failed`, `rejected`) zamrożone w każdej kolumnie; kontrola pozytywna w tym samym pliku: legalne krawędzie działają przez REST, a `updated_at` rośnie przy każdej zmianie (ustawia go trigger — klient nie cofnie go w czasie);
    - zapisany payload to wartość po parsowaniu schematem (`proposeDraft` zapisuje `parsed.data`): dodatkowy klucz z modelu nie trafia do bazy, a payload, `summary` i `execute` opisują to samo wejście; schemat wejścia akcji musi być idempotentny (`parse(parse(x))` = `parse(x)`, zob. `actions.ts`), a nowa akcja kopiuje test z `add-recipe.test.ts`;
    - szkic w `applying` dłużej niż `STALE_APPLYING_MS` (5 min, wg `updated_at`) staje się `failed` z polskim komunikatem, bez wykonania akcji i bez ponowienia (`execute` nie jest idempotentne); zamiatanie działa w `GET /api/assistant/drafts`, która zwraca szkice `pending`, a po nich właśnie oblane. Test podaje przyszłą granicę (integracja repozytorium) albo przesuwa zegar aplikacji fałszywymi timerami tylko na czas wywołania (trasa) — `updated_at` nie da się cofnąć przez REST; świeży `applying`, `pending`, szkice końcowe i cudzy szkic zostają nietknięte;
  - przypadki przypinające obecne zachowanie (a nie wymaganie) mają w nazwie `describe` jawną etykietę „characterization (pins current behaviour, not a requirement; see follow-up in test-plan §6.6)” — zmiana zachowania ma je aktualizować świadomie. Po `draft-payload-integrity` zostaje tylko „no size cap” (brak limitu rozmiaru `payload` i `summary`).
- **Sprawdzenie niepustości testu**: usuń `.eq("status", from)` w `repository.ts` (czerwone: podwójne i współbieżne zatwierdzenie), pomiń `safeParse` w `runAction` w `drafts.ts` (czerwony: zmieniony, nieprawidłowy payload), wywołaj `execute` w `proposeDraft` (czerwone: brak zapisu bez zatwierdzenia), zmień mapowanie 404/409 lub kontrolę 401 w `approve.ts` (czerwone: testy tras); po każdym `git checkout --` zmienionego pliku. Integralność: usuń trigger `assistant_drafts_guard` lokalnie przez psql albo pozwól mu zmienić `summary` (czerwone: `describe` „draft integrity”; przywróć `npx supabase db reset`), zapisz w `proposeDraft` `toolUse.input` zamiast `parsed.data` (czerwony test dodatkowego klucza), zrób z `expireStaleApplying` no-op albo usuń filtr `status = 'applying'` w `expireStale` (czerwone: „stale applying recovery” i test trasy).
- **Reference test**: oba pliki powyżej. Ryzyko #5; limit kosztu — see §3 Phase 4.

### 6.6 Per-rollout-phase notes

(Uzupełniane przez `/10x-implement` po każdym etapie.)

**Phase 1 — Critical-path numbers** (`context/changes/testing-critical-path-numbers/`):

- Testy charakteryzujące (przypinają obecne zachowanie, nie wymaganie PRD): dwa usunięte posiłki o tej samej nazwie tego samego dnia → dwie luki; dwa nieznane id → dwa wiersze „Nieznany składnik”; warianty nazw (jajko/jajka) → dwa wiersze (zob. §7).
- Bramka CI dla testów integracyjnych odłożona do §3 Phase 4 (§5); dziś uruchamiane lokalnie.
- Użytkownicy testowi i składniki dodane po nazwie zostają w lokalnej bazie do `npx supabase db reset`; każdy przebieg robi N+1 rejestracji (N plików + global setup) przy limicie 30 / 5 min (po Phase 3: 17 — zob. §6.6 Phase 3).
- Poza zakresem: etykieta „brak przelicznika” dla `unknown_ingredient` na liście (stan praktycznie nieosiągalny przez ograniczenia bazy) oraz „Zostało X kcal” z częściowej sumy w DayTotals (sygnał „niepełne” jest obecny).

**Phase 2 — Forms and API routes** (`context/changes/testing-forms-and-api-routes/`):

- Dwie poprawki produkcyjne wyszły z badania: (1) `POST /api/preferences` łapie błąd `formData()` i przekierowuje na `/settings?error=…` zamiast rzucać 500 (jak trasy planu); (2) nieznany `ingredientId` w `POST`/`PUT /api/recipes` daje `400` z błędem na `ingredients.<i>.ingredientId` (`UnknownIngredientError` w `saveRecipe`) zamiast 500 `save_failed`. Błąd FK z `save_recipe` niesie w `message` nazwę ograniczenia, a nie UUID składnika w `details`, więc wiersz z błędem znajdujemy wyszukaniem w katalogu, nie parsowaniem błędu.
- Pinezki parsowania ilości (unit): polskie `"1,000"` = 1 (przecinek dziesiętny) — decyzja planu, nie błąd; `"1.000,5"` i inne wielokrotne separatory nie przechodzą walidacji; serwer nie normalizuje przecinków (robi to klient, `normalizeQuantity`).
- Poza zakresem: okablowanie cookie → sesja w `src/lib/supabase.ts` (pokrywa `npm run smoke`); ścieżki zdjęć przepisu (upload, wymiana, `removePhoto`; wymagają bucketu i wymuszonych awarii storage); izolacja danych (cudze id) — §3 Phase 3.
- Cel dzienny zapisuje na wierszu `(użytkownik, dziś)`, a „dziś” liczone jest w czasie asercji (`todayInAppTimeZone()`); przebieg przekraczający północ Europe/Warsaw może zrobić flake — zaakceptowane, wystarczy powtórzyć.

**Phase 3 — Data isolation and draft approval** (`context/archive/2026-11-27-testing-data-isolation-and-draft-approval/`):

- Bez zmian w kodzie produkcyjnym i polityk; żadna próba B nie dotknęła danych A, a wszystko, co badanie odczytało statycznie (0 wierszy zamiast błędu, `42501`, `P0002`, kształty odpowiedzi Storage), potwierdziło się na pierwszym żywym przebiegu. Kontrakt „nie twoje” to 404 dla tras JSON, ale `303 ?error=` dla tras formularzy planu (dodanie i usunięcie posiłku) — odpowiedź na obcy id jest identyczna jak na losowy UUID.
- **Przypięta luka (ryzyko #5) — zamknięta zmianą `draft-payload-integrity` (zob. niżej):** w Phase 3 „zmieniony payload jest odrzucany” nie było zaimplementowane — polityki `assistant_drafts` sprawdzały tylko `user_id = auth.uid()`, więc właściciel mógł przez REST zmienić `payload`, `summary`, `action` i `status` własnego szkicu, a testy z etykietą „characterization” przypinały skutki (podmieniony payload wykonywał się przy starym `summary`; reset `applied → pending` dawał drugi przepis; szkic wymuszony na `applying` nigdy się nie odzyskiwał; luźny schemat zapisywał surowy payload z dodatkowym kluczem). Te przypadki są teraz wymaganiami (§6.5). Wciąż przypięty: brak limitu rozmiaru `payload` i `summary`.
- **Follow-up z Phase 3 — zrealizowany** w `draft-payload-integrity` (niezmienność treści, jednokierunkowy status, zapis payloadu po walidacji, odzyskiwanie z `applying`; zob. notatka niżej). Świadomie niezrealizowane: skrót lub wersja payloadu sprawdzane przy zatwierdzeniu (patrz „Odłożone” niżej).
- Test tras zatwierdzania wymaga `vi.mock` rejestru (żeby użyć akcji testowej zamiast produkcyjnej `add_recipe`); zwykły test akcji — wstrzyknięcia przez `ApproveDraftDeps.actions`. Po wejściu prawdziwego rejestru test tras nadal używa akcji testowej, żeby nie zależeć od treści akcji produkcyjnych.
- `npm run lint` i Vitest nie sprawdzają typów: błąd `Uint8Array<ArrayBufferLike>` vs `Blob` w teście storage wyszedł dopiero w `astro check` — uruchamiaj `npx astro check` przy testach z `Blob`/`Uint8Array` (obejście: `new Blob([new Uint8Array(bytes)])`).
- Użytkownicy testowi, szkice, przepisy i obiekty storage zostają w lokalnej bazie do `npx supabase db reset`; pełny przebieg `npm run test:integration` robił po Phase 3 17 rejestracji (5 plików z parą użytkowników × 2 + 6 plików z jednym + 1 global setup; limit 30 / 5 min), a każdy nowy plik integracyjny dokłada 1–2 kolejne (po S-05 jest ich 19 lub więcej), więc już drugi pełny przebieg w ciągu pięciu minut przekracza limit (2 × 17 > 30) i kończy się ogólnym „Test user sign-up failed”. Pojedyncze pliki (2–3 rejestracje) można uruchamiać częściej.
- Poza zakresem: wstawianie przez członka dowolnego `cost_usd` do `ai_usage` zawyża globalną sumę `ai_cost_this_month()` (insert wymaga tylko `cost_usd >= 0`) — §3 Phase 4 (ryzyko #6); okablowanie cookie → sesja i middleware (pokrywa `npm run smoke`); punkty końcowe GraphQL i S3; widoczność `ingredients.created_by` dla wszystkich członków (decyzja o współdzieleniu katalogu).
- Poprawki do §2 z badania, **nie przeniesione** (do `/10x-test-plan --refresh`): sformułowanie #4 powinno dopuszczać `303` z kluczem błędu zamiast 404 dla tras planu; przesłanki #5 („zmieniony payload jest odrzucany”, „zapis odpowiada pokazanemu szkicowi”) opisywały w Phase 3 zachowanie, którego jeszcze nie było — po `draft-payload-integrity` obie są prawdziwe dla zmian dokonywanych przez właściciela szkicu przez REST.

**Draft payload integrity** (`context/changes/draft-payload-integrity/`; zamyka follow-up z Phase 3 powyżej):

- Wdrożone: migracja `20261127220000_assistant_draft_guard.sql` — kolumna `updated_at` i trigger `BEFORE UPDATE` `assistant_drafts_guard` (błędy `42501`): `action`/`payload`/`summary`/`user_id`/`created_at`/`id` niezmienne, status tylko `pending → applying | rejected` i `applying → applied | failed`, wiersze `applied`/`failed`/`rejected` zamrożone, `result_message`/`error`/`decided_at` tylko razem ze statusem końcowym. `proposeDraft` zapisuje `parsed.data`; `expireStaleApplying` (`drafts.ts`) oblewa szkice w `applying` dłużej niż 5 minut, a `GET /api/assistant/drafts` zamiata je przed listowaniem. Testy: §6.5; w `rest-isolation.integration.test.ts` `ownPatch` dla `assistant_drafts` to teraz legalne `pending → rejected`.
- Reszta ryzyka (zaakceptowana): członek może przez REST wstawić dla siebie spreparowany szkic (to samo, co dodanie przepisu formularzem), a własny szkic `applying` przestawić na `applied` bez wykonania akcji (dotyczy tylko jego danych).
- Odłożone decyzje: brak HMAC ani skrótu payloadu, brak polityki „insert tylko jako `pending`”, brak limitu rozmiaru `payload`/`summary` (test „no size cap” zostaje jako charakterystyka).
- Kolejność wdrożenia: najpierw migracja na hostowany projekt Supabase, potem kod aplikacji — sweep filtruje po `updated_at`, więc kod bez kolumny psuje `GET /api/assistant/drafts`.

## 7. What We Deliberately Don't Test

- **Wygląd i tokeny designu** — wystarczą `npm run lint:ui` i podgląd w `/dev/kitchen-sink`. Re-evaluate if pojawi się regresja wizualna, której oba nie wykryją. (Source: Phase 2 interview Q5.)
- **Scalanie wariantów nazw składników (jajko/jajka)** — składniki są scalane po id, więc warianty nazw dają osobne wiersze listy; to zaakceptowany limit v1, przypięty testem charakteryzującym (nie testujemy scalania, którego nie ma). Re-evaluate if scalanie wariantów nazw trafi na roadmapę albo członek zgłosi zdublowaną pozycję na liście. (Source: archive S-02 `2026-11-15-recipe-library-with-macros`, §3 Phase 1 plan.)
- **Sama platforma Supabase / Cloudflare** — wnętrze auth i storage Supabase, runtime workerd, deploy. Testy integracyjne na lokalnym Supabase zostają, bo sprawdzają _nasze_ polityki, funkcje i zapis; przepływ auth na podglądzie pokrywa istniejący smoke. Re-evaluate if błąd specyficzny dla runtime trafi na produkcję. (Source: Phase 3 brief edit.)

- **Utrata wpisanych wartości po błędzie w formularzach planu i celu** — po błędzie formularza dodawania posiłku (porcje, wyszukiwanie) i ustawień (pola wracają z zapisanego celu) wpisane wartości się resetują; trasy zwracają czytelny komunikat (to sprawdzają testy), ale zachowania pól nie testujemy. Zaakceptowany UX v1. Re-evaluate if członek zgłosi ponowne wpisywanie albo formularz urośnie powyżej dwóch pól. (Source: Phase 2 plan `testing-forms-and-api-routes`, risk #3.)
- **Testy komponentów formularza przepisu** — brak jsdom i Testing Library; logika klienta (`normalizeQuantity`, `buildRecipePayload`, `issuesToFieldErrors`, `saveErrorMessage`) jest w czystych helperach pokrytych unitami, a „hook zachowuje stan po błędzie” nie warte nowej zależności. Re-evaluate if logika formularza przeniesie się z czystych helperów do komponentów lub hooków. (Source: Phase 2 plan `testing-forms-and-api-routes`.)

## 8. Freshness Ledger

- Strategy (§1–§5) last reviewed: 2026-11-15
- Stack versions last verified: 2026-11-15
- AI-native tool references last verified: 2026-11-15

Refresh (`/10x-test-plan --refresh`) when:

- a new top-3 risk surfaces from the roadmap or archive,
- a recommended tool's `checked:` date is older than three months,
- the project's tech stack changes (new framework, new test runner),
- §7 negative-space no longer matches what the team believes.
