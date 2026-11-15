# Szkielet asystenta czatu — Implementation Plan

## Overview

Fundament F-02 z roadmapy: wspólny szkielet asystenta, na którym S-05…S-08 zbudują polecenia czatu. Claude Haiku 5.5 odpowiada przez endpoint bez streamingu; każda propozycja zmiany przychodzi jako wywołanie narzędzia, które serwer zapisuje jako **szkic** w bazie — nic nie trafia do danych użytkownika, dopóki członek nie kliknie „Zatwierdź” (FR-021, guardrail „czat nie zmienia niczego po cichu”). Koszt każdego wywołania jest logowany, a czat odmawia po przekroczeniu 9,00 USD w bieżącym miesiącu (NFR: ≤ 10 USD/mies. łącznie). Strona `/chat` daje rozmowę i karty szkiców. Rejestr akcji jest pusty — pierwszą akcję doda S-05.

## Current State Analysis

- Brak jakiejkolwiek integracji z LLM: żadnego SDK w `package.json`; `tech-stack.md` dopuszcza Vercel AI SDK lub Anthropic SDK. Aktualny `@anthropic-ai/sdk` to 1.8.0 (oparty na `fetch`, zgodny z Workers).
- Sekrety serwera są deklarowane w `astro.config.mjs` (`env.schema`, `SUPABASE_URL`/`SUPABASE_KEY` jako `context: "server", access: "secret", optional: true`) i czytane przez `astro:env/server` (`src/lib/supabase.ts:3`); produkcyjnie jako Workers Secrets (`context/foundation/infrastructure.md`, Operational Story).
- Trasy API: `APIRoute` z `createClient(context.request.headers, context.cookies)` (`src/pages/api/auth/signin.ts:4-9`); middleware chroni tylko strony z `PROTECTED_ROUTES` (`src/middleware.ts:4`), więc trasy `/api/*` muszą same sprawdzać `context.locals.user`.
- `zod` jest w `node_modules` tylko pośrednio (4.6.7), a CLAUDE.md wymaga walidacji wejścia API przez zod.
- Wzorce z F-01: migracje z RLS w `supabase/migrations/`, typy z `npm run db:types` → `src/db/database.types.ts`, Vitest (`npm test`) dla czystej logiki, typy współdzielone w `src/types.ts`, logika w `src/lib/`.
- Ryzyko z `infrastructure.md`: streaming na Workers może się po cichu buforować — omijamy je decyzją „bez streamingu”.

## Desired End State

- Zalogowany członek otwiera `/chat`, pisze wiadomość i dostaje odpowiedź Claude Haiku 5.5; po odświeżeniu rozmowa zaczyna się od nowa, ale oczekujące szkice nadal są widoczne.
- Gdy model zaproponuje akcję (w S-05+), serwer tworzy wiersz `assistant_drafts` (`pending`); karta szkicu ma „Zatwierdź” / „Odrzuć”; zatwierdzenie wykonuje akcję dokładnie raz.
- Każde wywołanie modelu zapisuje tokeny i koszt w `ai_usage`; przy sumie ≥ 9,00 USD w bieżącym miesiącu UTC (wszyscy użytkownicy) czat zwraca czytelny komunikat zamiast wołać model.
- S-05…S-08 dodają akcję, rejestrując jeden obiekt `AssistantAction` — bez zmian w endpointach i UI.

Weryfikacja: testy Vitest z zamockowanym klientem, `db reset` + lint/check/build, ręczny test na lokalnej bazie z prawdziwym kluczem, a na końcu na produkcji.

### Key Discoveries:

- `src/middleware.ts:4` — `PROTECTED_ROUTES` obejmuje tylko strony; trasy API sprawdzają użytkownika same.
- `astro.config.mjs` (`env.schema`) — miejsce na `ANTHROPIC_API_KEY` jako opcjonalny sekret serwera; build w CI nie potrzebuje klucza.
- Claude Haiku 5.5 (`claude-haiku-5-5`): $0.10 / $0.50 za 1M tokenów (do 100K tokenów promptu); myślenie adaptacyjne domyślnie włączone; `tool_choice` `any`/`tool` nie jest wymagane — `auto` + `strict: true` daje dane zgodne ze schematem; brak serwerowego fallbacku przy odmowie (`stop_reason: "refusal"` trzeba obsłużyć).
- RLS „tylko własne wiersze” uniemożliwia policzenie sumy kosztów wszystkich użytkowników — potrzebna funkcja `SECURITY DEFINER`.

## What We're NOT Doing

- Żadnych akcji domenowych (dodanie przepisu, dodanie do planu, lista zakupów, import z linku) — to S-05…S-08; rejestr akcji jest pusty.
- Streaming odpowiedzi — decyzja: jedna odpowiedź JSON.
- Zapisywanie historii rozmowy w bazie — historia żyje w stanie strony; w bazie są tylko szkice i zużycie.
- Wybór modelu w UI lub fallback na inny model przy odmowie — stały model `claude-haiku-5-5`.
- Edycja szkicu przed zatwierdzeniem — tylko „Zatwierdź” / „Odrzuć”; poprawki przez dalszą rozmowę.
- Prompt caching — prompt systemowy jest za krótki, żeby się opłacał.
- Panel administracyjny zużycia — suma jest dostępna przez funkcję SQL i tabelę w Studio.

## Implementation Approach

Trzy warstwy, każda testowalna osobno:

1. **Dane** — `assistant_drafts` (szkice z cyklem `pending → applying → applied | failed`, albo `pending → rejected`) i `ai_usage` (koszt każdego wywołania) z RLS na właściciela; funkcja `ai_cost_this_month()` zwraca łączną sumę bieżącego miesiąca UTC.
2. **Logika** — czyste funkcje z wstrzykiwanymi zależnościami (wywołanie modelu, zapis szkicu, zapis zużycia), więc pętla czatu i zatwierdzanie są w pełni testowalne bez sieci i bazy. Pętla czatu: wołaj model; każdy `tool_use` z rejestru → walidacja zod → zapis szkicu → `tool_result` „szkic czeka na zatwierdzenie, nic nie zapisano”; kontynuuj, aż model skończy turę (maks. 3 wywołania na wiadomość).
3. **Prezentacja** — endpointy `/api/assistant/*` (cienkie: auth, walidacja, limit, wywołanie logiki) i wyspa React na `/chat`.

Zatwierdzenie wykonuje akcję dokładnie raz dzięki warunkowej zmianie statusu w SQL (`update … where id = $1 and status = 'pending' returning *` → `applying`); drugie kliknięcie dostaje 409.

## Critical Implementation Details

**Kolejność w pętli czatu** — wiadomość z wynikami narzędzi (`tool_result`) musi zawierać wynik dla **każdego** `tool_use` z poprzedniej odpowiedzi, w jednej wiadomości `user`, także dla odrzuconych (`is_error: true`). Treść asystenta (`response.content`) dopisujemy do historii w całości i bez zmian — razem z blokami myślenia — bo model weryfikuje ciągłość historii.

**Bezpieczeństwo szkiców** — szkic tworzy serwer na sesji użytkownika (klucz anon + JWT), więc RLS nie odróżni go od wiersza wstawionego przez samego użytkownika przez REST. To akceptowalne: akcje działają wyłącznie na własnych danych członka, a endpoint zatwierdzania **ponownie waliduje** `payload` schematem akcji przed wykonaniem. Kolumny kosztów mają `check (>= 0)`, żeby nikt nie „odblokował” limitu ujemnym wpisem.

**Limit kosztów** — sprawdzany przed każdą wiadomością użytkownika (nie między iteracjami pętli); pojedyncza tura może więc nieznacznie przekroczyć 9,00 USD — przy cenach Haiku to ułamki centa, a zapas do 10 USD to 1 USD.

## Phase 1: Baza i konfiguracja

### Overview

Schemat szkiców i zużycia z RLS, funkcja sumy miesięcznej, wygenerowane typy, sekret klucza API i zależności.

### Changes Required:

#### 1. Migracja szkiców i zużycia

**File**: `supabase/migrations/20261111200000_assistant_drafts_and_usage.sql`

**Intent**: Utworzyć miejsce na szkice propozycji asystenta i dziennik kosztów wywołań, z dostępem wyłącznie do własnych wierszy, oraz funkcję zwracającą łączny koszt bieżącego miesiąca dla egzekwowania limitu.

**Contract**:
- Enum `assistant_draft_status`: `pending`, `applying`, `applied`, `rejected`, `failed`.
- `assistant_drafts`: `id uuid` PK (`gen_random_uuid()`), `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`, `action text not null`, `payload jsonb not null`, `summary text not null`, `status assistant_draft_status not null default 'pending'`, `result_message text`, `error text`, `created_at timestamptz not null default now()`, `decided_at timestamptz`. Indeks na `(user_id, status)`.
- `ai_usage`: `id uuid` PK, `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`, `model text not null`, `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` jako `integer not null default 0 check (>= 0)`, `cost_usd numeric(12,6) not null check (cost_usd >= 0)`, `created_at timestamptz not null default now()`. Indeks na `created_at`.
- RLS na obu tabelach, polityki per operacja dla `authenticated`: `assistant_drafts` — `select`, `insert` (with check `user_id = auth.uid()`), `update` (using/with check `user_id = auth.uid()`), bez `delete`; `ai_usage` — `select` i `insert` własnych wierszy, bez `update`/`delete`. Brak polityk dla `anon`.
- Funkcja `public.ai_cost_this_month() returns numeric`, `language sql stable security definer set search_path = ''`: suma `cost_usd` z `public.ai_usage` od `date_trunc('month', now(), 'UTC')`, `coalesce(..., 0)`. `revoke execute ... from public, anon`; `grant execute ... to authenticated`.

#### 2. Typy bazy

**File**: `src/db/database.types.ts` (wygenerowany)

**Intent**: Odświeżyć typy, żeby repozytorium szkiców i zużycia było typowane schematem.

**Contract**: `npm run db:types` po `npx supabase db reset`; plik pozostaje ignorowany przez ESLint.

#### 3. Sekret klucza API

**File**: `astro.config.mjs`, `.dev.vars.example`, `.env.example`

**Intent**: Zadeklarować klucz Anthropic jako sekret serwera, czytany tak samo jak klucze Supabase.

**Contract**: `ANTHROPIC_API_KEY: envField.string({ context: "server", access: "secret", optional: true })` w `env.schema`; linia `ANTHROPIC_API_KEY=###` w obu plikach przykładowych. Brak klucza nie psuje buildu (CI go nie ma).

#### 4. Zależności

**File**: `package.json`, `package-lock.json`

**Intent**: Dodać oficjalny SDK Anthropic i zod jako bezpośrednie zależności.

**Contract**: `@anthropic-ai/sdk` (`^1.8.0`) i `zod` (`^4`) w `dependencies`.

### Success Criteria:

#### Automated Verification:

- Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset`
- Typy bazy zawierają nowe tabele i funkcję: `npm run db:types`
- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- RLS: w SQL editor rola `authenticated` z ustawionym `request.jwt.claims` widzi tylko własne szkice i zużycie; rola `anon` nie widzi nic
- `select public.ai_cost_this_month()` zwraca sumę wszystkich użytkowników dla bieżącego miesiąca, a rola `anon` nie może jej wywołać
- Wpis zużycia z ujemnym kosztem lub ujemną liczbą tokenów jest odrzucany

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 2: Backend asystenta

### Overview

Kontrakt akcji i pusty rejestr, wycena i limit, pętla czatu tworząca szkice, zatwierdzanie i odrzucanie, endpointy oraz testy na zamockowanym kliencie.

### Changes Required:

#### 1. Kontrakt akcji i rejestr

**File**: `src/lib/assistant/actions.ts`, `src/lib/assistant/registry.ts`

**Intent**: Jeden kontrakt, który S-05…S-08 implementują, żeby dodać polecenie czatu bez dotykania endpointów i UI.

**Contract**: Kontrakt, na którym opierają się kolejne wycinki:

```ts
export interface AssistantActionContext { supabase: SupabaseClient<Database>; userId: string; }
export interface AssistantActionResult { message: string } // shown to the member after approval

export interface AssistantAction<TInput = unknown> {
  name: string;                       // tool name, snake_case, unique
  description: string;                // tool description for the model
  inputSchema: z.ZodType<TInput>;     // strict object schema; also the source of the tool's JSON Schema
  summarize(input: TInput): string;   // one-line Polish summary shown on the draft card
  execute(ctx: AssistantActionContext, input: TInput): Promise<AssistantActionResult>;
}
```

`toTools(actions): Anthropic.Tool[]` — `input_schema` wyprowadzone z `inputSchema` przez `z.toJSONSchema` (musi mieć `additionalProperties: false`), `strict: true`. `registry.ts` eksportuje `assistantActions: AssistantAction[]` = `[]` i `findAction(name)`.

#### 2. Wycena i limit

**File**: `src/lib/assistant/pricing.ts`

**Intent**: Liczyć koszt każdego wywołania z `usage` odpowiedzi i trzymać stałe limitu w jednym miejscu.

**Contract**: `ASSISTANT_MODEL = "claude-haiku-5-5"`; `MONTHLY_BUDGET_USD = 9`; `costUsd(usage): number` = `input × 0.10 + output × 0.50 + cache_creation × 0.125 + cache_read × 0.01` (USD za 1M tokenów; brakujące pola cache = 0); `isBudgetExhausted(monthCostUsd): boolean` = `monthCostUsd >= MONTHLY_BUDGET_USD`.

#### 3. Pętla czatu

**File**: `src/lib/assistant/chat.ts`

**Intent**: Obsłużyć jedną wiadomość członka: wołać model, zamieniać propozycje akcji na szkice (nigdy ich nie wykonując) i zwrócić tekst, nowe szkice oraz fragment historii do dopisania po stronie klienta.

**Contract**: `runAssistantTurn(deps, history: Anthropic.MessageParam[]): Promise<AssistantTurnResult>`, gdzie `deps = { createMessage(params): Promise<Anthropic.Message>; createDraft(input: { action; payload; summary }): Promise<AssistantDraftDTO>; recordUsage(model, usage): Promise<void>; actions: AssistantAction[] }`, a `AssistantTurnResult = { appendedMessages: Anthropic.MessageParam[]; text: string; drafts: AssistantDraftDTO[]; refused: boolean }`.
- Parametry wywołania: `model: ASSISTANT_MODEL`, `max_tokens: 4096`, `output_config: { effort: "low" }`, polski prompt systemowy (stały tekst: asystent MealMate; nigdy nie twierdzi, że coś zapisał; zmiany proponuje wyłącznie narzędziami i każda wymaga zatwierdzenia; gdy żadne narzędzie nie pasuje — mówi to wprost), `tools: toTools(actions)` tylko gdy rejestr niepusty.
- Po każdym wywołaniu `recordUsage`. `stop_reason === "refusal"` → koniec, `refused: true`. Każdy `tool_use`: akcja z rejestru + `inputSchema.safeParse` → `createDraft` + `tool_result` „Szkic <id> czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.”; nieznana akcja lub błędne dane → `tool_result` z `is_error: true`, bez szkicu. `stop_reason === "tool_use"` → dopisz odpowiedź i wyniki, kolejne wywołanie; w przeciwnym razie koniec. Maksymalnie 3 wywołania modelu na turę.

#### 4. Zatwierdzanie i odrzucanie

**File**: `src/lib/assistant/drafts.ts`

**Intent**: Wykonać akcję ze szkicu dokładnie raz i tylko po decyzji członka; zapisać wynik lub błąd tak, żeby członek widział, co się stało.

**Contract**: `approveDraft(deps, id)` i `rejectDraft(deps, id)` zwracają `{ ok: true; draft } | { ok: false; reason: "not_found" | "not_pending" }`. Zatwierdzenie: warunkowe przejście `pending → applying` (brak wiersza → rozróżnij `not_found` / `not_pending`), znalezienie akcji, ponowna walidacja `payload`, `execute`; sukces → `applied` + `result_message`, wyjątek / nieznana akcja / błędne dane → `failed` + `error`; `decided_at = now()`. Odrzucenie: tylko `pending → rejected`. Zależności (operacje na bazie) wstrzykiwane — implementacja na Supabase w `src/lib/assistant/repository.ts` (insert szkicu, warunkowe przejścia statusu, insert zużycia, `rpc("ai_cost_this_month")`, lista oczekujących szkiców użytkownika).

#### 5. Typy DTO

**File**: `src/types.ts`

**Intent**: Wspólny kształt szkicu dla endpointów i UI.

**Contract**: `AssistantDraftStatus` (z enuma bazy) i `AssistantDraftDTO = { id: string; action: string; summary: string; status: AssistantDraftStatus; resultMessage: string | null; error: string | null; createdAt: string }`.

#### 6. Endpointy

**File**: `src/pages/api/assistant/chat.ts`, `src/pages/api/assistant/drafts/index.ts`, `src/pages/api/assistant/drafts/[id]/approve.ts`, `src/pages/api/assistant/drafts/[id]/reject.ts`

**Intent**: Cienkie trasy: autoryzacja, walidacja zod, limit, wywołanie logiki, czytelne kody błędów dla UI.

**Contract** (każda z `export const prerender = false`; brak `locals.user` → 401):
- `POST /api/assistant/chat` — body `{ messages: MessageParam[] }` (maks. 40 wiadomości; ostatnia to `user` z tekstem 1–2000 znaków). Brak `ANTHROPIC_API_KEY` → 503 `{ error: "not_configured" }`; `isBudgetExhausted(ai_cost_this_month())` → 429 `{ error: "budget_exhausted" }`; błąd API Anthropic → 502 `{ error: "model_error" }`. Sukces → 200 `AssistantTurnResult`.
- `GET /api/assistant/drafts` — oczekujące (`pending`) szkice użytkownika, najnowsze pierwsze → `AssistantDraftDTO[]`.
- `POST /api/assistant/drafts/:id/approve` i `/reject` → 200 `AssistantDraftDTO`; `not_found` → 404; `not_pending` → 409.

#### 7. Testy

**File**: `src/lib/assistant/chat.test.ts`, `src/lib/assistant/drafts.test.ts`, `src/lib/assistant/pricing.test.ts`, `src/lib/assistant/actions.test.ts`

**Intent**: Zablokować testami gwarancje FR-021 i limitu bez sieci i bazy.

**Contract**: Zamockowany `createMessage` ze skryptowanymi odpowiedziami i akcja testowa zdefiniowana w testach. Przypadki z sekcji Testing Strategy.

### Success Criteria:

#### Automated Verification:

- Testy backendu asystenta przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Z kluczem w `.dev.vars` `POST /api/assistant/chat` (zalogowany) zwraca tekst odpowiedzi po polsku i dopisuje wiersz do `ai_usage` z dodatnim kosztem
- Bez zalogowania endpointy zwracają 401; bez klucza czat zwraca 503 `not_configured`
- Po ręcznym ustawieniu sumy kosztów ≥ 9,00 USD (wiersz w `ai_usage`) czat zwraca 429 `budget_exhausted` bez wywołania modelu

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 3: Strona czatu i wdrożenie

### Overview

Chroniona strona `/chat` z wyspą React: rozmowa, karty szkiców z decyzją, stany błędów; link z dashboardu; wdrożenie sekretu, migracji i aplikacji na produkcję.

### Changes Required:

#### 1. Strona i ochrona trasy

**File**: `src/pages/chat.astro`, `src/middleware.ts`, `src/pages/dashboard.astro`

**Intent**: Udostępnić czat tylko zalogowanym i dać do niego wejście z dashboardu.

**Contract**: `/chat` dodane do `PROTECTED_ROUTES`; strona renderuje `Layout` z `<ChatAssistant client:load />`; link „Asystent” na dashboardzie.

#### 2. Wyspa czatu

**File**: `src/components/assistant/ChatAssistant.tsx`, `src/components/assistant/DraftCard.tsx`, `src/components/hooks/useAssistantChat.ts`

**Intent**: Rozmowa obsługiwana jedną ręką na telefonie, z jawnie widocznymi szkicami i ich statusem — członek zawsze widzi, co asystent zaproponował i co zostało zapisane.

**Contract**:
- `useAssistantChat`: stan historii (`MessageParam[]`, tylko w pamięci), wysyłanie do `/api/assistant/chat` (dopisuje `appendedMessages`), lista szkiców (przy starcie `GET /api/assistant/drafts`, potem łączona z `drafts` z odpowiedzi), `approve(id)` / `reject(id)` aktualizujące kartę z odpowiedzi, „Nowa rozmowa” czyści historię (nie szkice), stan `sending`.
- `ChatAssistant`: lista wiadomości (tekst użytkownika i asystenta; bloki techniczne niewidoczne), pole tekstowe przyklejone do dołu ekranu, wskaźnik „Asystent pisze…”, komunikaty błędów po polsku: `budget_exhausted` („Miesięczny limit asystenta został wykorzystany — wróć w przyszłym miesiącu”), `not_configured`, `model_error`, odmowa modelu, brak sieci.
- `DraftCard`: podsumowanie szkicu, status (`pending` → przyciski „Zatwierdź” / „Odrzuć”, duże cele dotyku; `applying` → blokada przycisków; `applied` → `resultMessage`; `failed` → `error`; `rejected` → „Odrzucono”). Klasy łączone przez `cn()`, przyciski z `@/components/ui/button`.

#### 3. Wdrożenie na produkcję

**File**: — (operacje ręczne, bramka człowieka)

**Intent**: Uruchomić czat na hostowanym środowisku.

**Contract**: `npx wrangler secret put ANTHROPIC_API_KEY`; `npx supabase db push --linked` (migracja z fazy 1); `npm run deploy`. Opcjonalnie limit wydatków w konsoli Anthropic jako druga linia obrony.

### Success Criteria:

#### Automated Verification:

- Wszystkie testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test auth przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- Lokalnie na telefonie lub w widoku mobilnym: `/chat` bez logowania przekierowuje do logowania; po zalogowaniu rozmowa działa jedną ręką, a „Nowa rozmowa” czyści historię
- Szkic wstawiony ręcznie przez SQL (`pending`, nieznana akcja) pojawia się na karcie po wejściu na `/chat`; „Odrzuć” zmienia status na „Odrzucono”; drugi taki szkic po „Zatwierdź” pokazuje błąd (`failed`), a drugie kliknięcie nic nie wykonuje
- Przy wyczerpanym limicie UI pokazuje komunikat o limicie zamiast odpowiedzi
- Na produkcji: sekret ustawiony, migracja wdrożona, `/chat` na wdrożonym adresie odpowiada po polsku, a wiersz zużycia pojawia się w hostowanym `ai_usage`

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`runAssistantTurn`:
- odpowiedź tylko tekstowa → `text`, zero szkiców, jedno wywołanie modelu, jeden wpis zużycia
- `tool_use` znanej akcji z poprawnymi danymi → jeden szkic, `tool_result` bez błędu, drugie wywołanie zwraca tekst; akcja **nie** jest wykonywana
- dwa `tool_use` w jednej odpowiedzi → dwa szkice i oba `tool_result` w jednej wiadomości `user`
- nieznana akcja lub dane niezgodne ze schematem → `tool_result` z `is_error: true`, brak szkicu
- `stop_reason: "refusal"` → `refused: true`, brak szkiców
- model ciągle zwraca `tool_use` → pętla kończy się po 3 wywołaniach
- `appendedMessages` zawiera odpowiedzi modelu bez zmian (w tym bloki myślenia) i wyniki narzędzi

`approveDraft` / `rejectDraft`:
- zatwierdzenie `pending` → `execute` wywołane raz, status `applied`, `resultMessage` z wyniku
- drugie zatwierdzenie tego samego szkicu → `not_pending`, `execute` nie wywołane ponownie
- `execute` rzuca wyjątek → `failed` z komunikatem błędu
- `payload` niezgodny ze schematem lub nieznana akcja → `failed`, `execute` nie wywołane
- odrzucenie `pending` → `rejected`; odrzucenie szkicu już zatwierdzonego → `not_pending`; nieistniejące id → `not_found`

`pricing`:
- `costUsd` dla 1 000 000 tokenów wejścia = 0,10 USD, wyjścia = 0,50 USD; brak pól cache liczy się jako 0
- `isBudgetExhausted(8.99)` → `false`, `isBudgetExhausted(9)` → `true`

`toTools`:
- schemat narzędzia ma `additionalProperties: false` i `strict: true`; pusty rejestr → pusta lista

### Integration Tests:

- Job `smoke` w CI stosuje nową migrację przez `supabase start`.
- Pierwsza prawdziwa akcja (S-05) przejdzie pełną ścieżkę „szkic → zatwierdzenie → zapis” end-to-end.

### Manual Testing Steps:

1. `npx supabase db reset`, klucz w `.dev.vars`, `npm run dev`; zaloguj się i napisz na `/chat` „Cześć, co umiesz?” — odpowiedź po polsku, wiersz w `ai_usage`.
2. W SQL editor wstaw dwa szkice `pending` dla swojego użytkownika z akcją `nieistniejaca`; odśwież `/chat`: odrzuć pierwszy, zatwierdź drugi (→ błąd), kliknij ponownie (→ nic).
3. Wstaw wiersz `ai_usage` z `cost_usd = 9`; wyślij wiadomość → komunikat o limicie; usuń wiersz.
4. Po wdrożeniu powtórz krok 1 na produkcyjnym adresie z telefonu.

## Performance Considerations

Jedno wywołanie Haiku na typową wiadomość (do 3 przy akcjach); limit 40 wiadomości historii i 4096 tokenów wyjścia trzyma koszt i czas odpowiedzi w ryzach. Dodatkowe zapytanie o sumę miesięczną przed każdą wiadomością jest pomijalne przy skali rodzinnej.

## Migration Notes

Migracja jest addytywna (nowe typy, tabele, funkcja). Wycofanie: usunięcie obu tabel, enuma i funkcji — bezpieczne, dopóki żadna akcja nie powstała. `wrangler rollback` nie cofa bazy ani sekretów.

## References

- Roadmap: `context/foundation/roadmap.md` — F-02, Unlocks S-05…S-08; GitHub issue #2
- PRD: `context/foundation/prd.md` — FR-016…FR-021, US-02, NFR kosztu AI
- Infrastruktura: `context/foundation/infrastructure.md` — ryzyko streamingu, sekrety, rollback
- Wzorzec trasy API: `src/pages/api/auth/signin.ts:4-9`; ochrona tras: `src/middleware.ts:4`
- Poprzednia zmiana (wzorce migracji, typów, testów): `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Baza i konfiguracja

#### Automated

- [x] 1.1 Lokalna baza resetuje się czysto z nową migracją: `npx supabase db reset` — c3bef44
- [x] 1.2 Typy bazy zawierają nowe tabele i funkcję: `npm run db:types` — c3bef44
- [x] 1.3 Testy przechodzą: `npm test` — c3bef44
- [x] 1.4 Lint przechodzi: `npm run lint` — c3bef44
- [x] 1.5 Sprawdzenie typów przechodzi: `npx astro check` — c3bef44
- [x] 1.6 Build przechodzi: `npm run build` — c3bef44

#### Manual

- [x] 1.7 RLS: w SQL editor rola `authenticated` z ustawionym `request.jwt.claims` widzi tylko własne szkice i zużycie; rola `anon` nie widzi nic — c3bef44
- [x] 1.8 `select public.ai_cost_this_month()` zwraca sumę wszystkich użytkowników dla bieżącego miesiąca, a rola `anon` nie może jej wywołać — c3bef44
- [x] 1.9 Wpis zużycia z ujemnym kosztem lub ujemną liczbą tokenów jest odrzucany — c3bef44

### Phase 2: Backend asystenta

#### Automated

- [x] 2.1 Testy backendu asystenta przechodzą: `npm test` — 01887da
- [x] 2.2 Lint przechodzi: `npm run lint` — 01887da
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check` — 01887da
- [x] 2.4 Build przechodzi: `npm run build` — 01887da

#### Manual

- [x] 2.5 Z kluczem w `.dev.vars` `POST /api/assistant/chat` (zalogowany) zwraca tekst odpowiedzi po polsku i dopisuje wiersz do `ai_usage` z dodatnim kosztem — 01887da
- [x] 2.6 Bez zalogowania endpointy zwracają 401; bez klucza czat zwraca 503 `not_configured` — 01887da
- [x] 2.7 Po ręcznym ustawieniu sumy kosztów ≥ 9,00 USD (wiersz w `ai_usage`) czat zwraca 429 `budget_exhausted` bez wywołania modelu — 01887da

### Phase 3: Strona czatu i wdrożenie

#### Automated

- [x] 3.1 Wszystkie testy przechodzą: `npm test` — ca1f096
- [x] 3.2 Lint przechodzi: `npm run lint` — ca1f096
- [x] 3.3 Sprawdzenie typów przechodzi: `npx astro check` — ca1f096
- [x] 3.4 Build przechodzi: `npm run build` — ca1f096
- [x] 3.5 Smoke test auth przechodzi na lokalnym preview: `npm run smoke` — ca1f096

#### Manual

- [x] 3.6 Lokalnie na telefonie lub w widoku mobilnym: `/chat` bez logowania przekierowuje do logowania; po zalogowaniu rozmowa działa jedną ręką, a „Nowa rozmowa” czyści historię — ca1f096
- [x] 3.7 Szkic wstawiony ręcznie przez SQL (`pending`, nieznana akcja) pojawia się na karcie po wejściu na `/chat`; „Odrzuć” zmienia status na „Odrzucono”; drugi taki szkic po „Zatwierdź” pokazuje błąd (`failed`), a drugie kliknięcie nic nie wykonuje — ca1f096
- [x] 3.8 Przy wyczerpanym limicie UI pokazuje komunikat o limicie zamiast odpowiedzi — ca1f096
- [x] 3.9 Na produkcji: sekret ustawiony, migracja wdrożona, `/chat` na wdrożonym adresie odpowiada po polsku, a wiersz zużycia pojawia się w hostowanym `ai_usage` — ca1f096
