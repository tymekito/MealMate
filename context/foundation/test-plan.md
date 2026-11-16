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

| #   | Phase name                        | Goal (one line)                                                                                    | Risks covered     | Test types                                        | Status        | Change folder                                             |
| --- | --------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------- | ------------- | --------------------------------------------------------- |
| 1   | Critical-path numbers             | Udowodnić, że przepis → makro → plan → lista nie gubi i nie dubluje składników, a luki są widoczne | #1, #2            | unit + integration (local Supabase)               | complete      | context/archive/2026-11-15-testing-critical-path-numbers/ |
| 2   | Forms and API routes              | Błędne dane dają 4xx, zapis jest atomowy, zapisane = wpisane                                       | #3                | integration (API routes) + component where needed | change opened | context/changes/testing-forms-and-api-routes/             |
| 3   | Data isolation and draft approval | Brak dostępu do cudzych danych i brak zapisu bez zatwierdzenia — przed S-05–S-08                   | #4, #5            | integration (two users, draft lifecycle)          | not started   | —                                                         |
| 4   | AI cost cap and quality gates     | Limit kosztu chroni budżet; testy integracyjne wymagane w CI; lokalny hook po edycji               | #6, cross-cutting | unit + integration, CI gate, post-edit hook       | not started   | —                                                         |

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
  - jeden użytkownik na plik (pliki biegną równolegle, a `shopping_lists` ma `unique(user_id)`);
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

- TBD — see §3 Phase 3 (dwóch użytkowników, cudze id przez API i REST bazy).

### 6.5 Adding a test for a chat action / draft

- TBD — see §3 Phase 3 (brak zapisu bez zatwierdzenia, podwójne zatwierdzenie, zmieniony payload); limit kosztu — see §3 Phase 4.

### 6.6 Per-rollout-phase notes

(Uzupełniane przez `/10x-implement` po każdym etapie.)

**Phase 1 — Critical-path numbers** (`context/changes/testing-critical-path-numbers/`):

- Testy charakteryzujące (przypinają obecne zachowanie, nie wymaganie PRD): dwa usunięte posiłki o tej samej nazwie tego samego dnia → dwie luki; dwa nieznane id → dwa wiersze „Nieznany składnik”; warianty nazw (jajko/jajka) → dwa wiersze (zob. §7).
- Bramka CI dla testów integracyjnych odłożona do §3 Phase 4 (§5); dziś uruchamiane lokalnie.
- Użytkownicy testowi i składniki dodane po nazwie zostają w lokalnej bazie do `npx supabase db reset`; każdy przebieg robi N+1 rejestracji (N plików + global setup) przy limicie 30 / 5 min.
- Poza zakresem: etykieta „brak przelicznika” dla `unknown_ingredient` na liście (stan praktycznie nieosiągalny przez ograniczenia bazy) oraz „Zostało X kcal” z częściowej sumy w DayTotals (sygnał „niepełne” jest obecny).

**Phase 2 — Forms and API routes** (`context/changes/testing-forms-and-api-routes/`):

- Dwie poprawki produkcyjne wyszły z badania: (1) `POST /api/preferences` łapie błąd `formData()` i przekierowuje na `/settings?error=…` zamiast rzucać 500 (jak trasy planu); (2) nieznany `ingredientId` w `POST`/`PUT /api/recipes` daje `400` z błędem na `ingredients.<i>.ingredientId` (`UnknownIngredientError` w `saveRecipe`) zamiast 500 `save_failed`. Błąd FK z `save_recipe` niesie w `message` nazwę ograniczenia, a nie UUID składnika w `details`, więc wiersz z błędem znajdujemy wyszukaniem w katalogu, nie parsowaniem błędu.
- Pinezki parsowania ilości (unit): polskie `"1,000"` = 1 (przecinek dziesiętny) — decyzja planu, nie błąd; `"1.000,5"` i inne wielokrotne separatory nie przechodzą walidacji; serwer nie normalizuje przecinków (robi to klient, `normalizeQuantity`).
- Poza zakresem: okablowanie cookie → sesja w `src/lib/supabase.ts` (pokrywa `npm run smoke`); ścieżki zdjęć przepisu (upload, wymiana, `removePhoto`; wymagają bucketu i wymuszonych awarii storage); izolacja danych (cudze id) — §3 Phase 3.
- Cel dzienny zapisuje na wierszu `(użytkownik, dziś)`, a „dziś” liczone jest w czasie asercji (`todayInAppTimeZone()`); przebieg przekraczający północ Europe/Warsaw może zrobić flake — zaakceptowane, wystarczy powtórzyć.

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
