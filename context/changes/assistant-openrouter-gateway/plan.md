# Bramka OpenRouter dla asystenta — Implementation Plan

## Overview

Asystent z F-02 (`chat-assistant-scaffold`, zarchiwizowany) woła Claude Haiku 5.5 wyłącznie przez API Anthropic z kluczem `ANTHROPIC_API_KEY`. Członek ma konto OpenRouter, a nie konto w konsoli Anthropic. Ta zmiana pozwala asystentowi działać przez wejście OpenRouter zgodne z Anthropic Messages API (`https://openrouter.ai/api`, uwierzytelnianie Bearer, model `anthropic/claude-haiku-5.5`), zachowując bezpośrednie API jako alternatywę. Następnie, z prawdziwym kluczem, nadrabia odłożone ręczne sprawdzenia F-02 (2.5–2.7, 3.6–3.9) i wdraża sekret na produkcję.

## Current State Analysis

- Klient modelu powstaje w jednym miejscu: `new Anthropic({ apiKey: ANTHROPIC_API_KEY })` (`src/pages/api/assistant/chat.ts:61`); brak klucza → 503 `not_configured` (`src/pages/api/assistant/chat.ts:46`); każdy `Anthropic.AnthropicError` → 502 `model_error` (`src/pages/api/assistant/chat.ts:75`).
- Identyfikator modelu to stała `ASSISTANT_MODEL = "claude-haiku-5-5"` (`src/lib/assistant/pricing.ts:3`), używana w parametrach wywołania `runAssistantTurn` (`src/lib/assistant/chat.ts:93`) i w testach (`src/lib/assistant/chat.test.ts:32,113,123`).
- `@anthropic-ai/sdk` 1.8.0 przyjmuje `baseURL` i `authToken` (nagłówek `Authorization: Bearer`) — `node_modules/@anthropic-ai/sdk/client.d.ts:53,98`; domyślnie czyta też `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` ze środowiska procesu.
- Sekrety serwera deklaruje `astro.config.mjs` (`env.schema`, `ANTHROPIC_API_KEY` jako opcjonalny sekret); przykładowe pliki `.dev.vars.example` i `.env.example` zawierają `ANTHROPIC_API_KEY=###`.
- OpenRouter (dokumentacja integracji Claude Code): wejście zgodne z Anthropic Messages API pod `https://openrouter.ai/api`, klucz jako Bearer; pełna zgodność gwarantowana tylko przy dostawcy Anthropic (zalecane ustawienie go jako preferowanego); bloki myślenia i natywne narzędzia są przekazywane; o `output_config`/`effort` dokumentacja milczy.
- Haiku 5.5 na OpenRouter: `anthropic/claude-haiku-5.5`, $0.10/$0.50 za 1M tokenów (u części dostawców $0.11/$0.55).
- Wycena w `src/lib/assistant/pricing.ts` zakłada $0.10/$0.50; przy najdroższym dostawcy limit 9,00 USD odpowiada ~9,90 USD faktycznego kosztu — nadal poniżej NFR 10 USD.

## Desired End State

- Z ustawionym `OPENROUTER_API_KEY` czat na `/chat` odpowiada po polsku przez OpenRouter, a `ai_usage` dostaje wiersz z dodatnim kosztem i modelem zwróconym przez bramkę; z samym `ANTHROPIC_API_KEY` działa jak dotąd; bez żadnego klucza → 503 `not_configured`.
- Odłożone ręczne sprawdzenia F-02 (odpowiedź z kosztem, 401/503, limit 9 USD → 429, UI `/chat` ze szkicami, produkcja) są wykonane na prawdziwym kluczu.
- Produkcja ma sekret `OPENROUTER_API_KEY`, konto OpenRouter ma Anthropic jako preferowanego dostawcę, aplikacja jest wdrożona.

Weryfikacja: testy Vitest wyboru bramki i przekazania modelu, lint/check/build/smoke, ręczny test lokalny z kluczem, test na produkcji.

### Key Discoveries:

- `src/pages/api/assistant/chat.ts:46,61,75` — jedyne miejsce tworzenia klienta, kontroli klucza i mapowania błędów modelu.
- `src/lib/assistant/chat.ts:93` — model wpisany na sztywno w parametrach wywołania.
- `node_modules/@anthropic-ai/sdk/client.d.ts:53,98` — `authToken` i `baseURL` w SDK; bez nowej biblioteki.

## What We're NOT Doing

- Żadnych zmian w schemacie bazy, w UI `/chat` ani w kontrakcie akcji asystenta.
- Wymuszania dostawcy w kodzie (np. pole `provider` w żądaniu) — routing ustawiany na koncie OpenRouter.
- Ogólnej konfiguracji „dowolna bramka / dowolny model” — tylko dwa profile: OpenRouter albo API Anthropic, oba z Haiku 5.5.
- Zmiany cen w wycenie i limitu 9 USD — zapas do 10 USD pokrywa droższych dostawców.
- Odczytu kosztu raportowanego przez OpenRouter — koszt liczony z tokenów jak dotąd.
- Unieważnienia klucza wklejonego w rozmowie — robi to członek w panelu OpenRouter.

## Implementation Approach

Wybór bramki jako czysta funkcja: na wejściu oba opcjonalne klucze, na wyjściu opcje klienta SDK i identyfikator modelu albo `null`. Trasa czatu używa jej zamiast bezpośredniego `ANTHROPIC_API_KEY`, a pętla czatu dostaje model jako zależność. Druga faza to weryfikacja na żywo (w tym, czy OpenRouter przyjmuje `output_config`) i wdrożenie.

## Critical Implementation Details

**Brak niejawnej konfiguracji ze środowiska** — SDK domyślnie czyta `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` i `ANTHROPIC_API_KEY` z `process.env`; opcje klienta muszą ustawiać jawnie wszystkie trzy pola (`baseURL`, `apiKey`, `authToken`, z `null` tam, gdzie nieużywane), żeby profil OpenRouter nie wysłał przypadkiem `x-api-key`, a profil Anthropic nie poszedł na adres bramki.

**`effort` przez OpenRouter** — jeśli test na żywo pokaże, że OpenRouter odrzuca `output_config` (400 → `model_error`), profil bramki dostaje flagę wyłączającą ten parametr, a `runAssistantTurn` go wtedy nie wysyła (z testem). To dopuszczalna drobna adaptacja w fazie 2; inne cechy (`strict`, bloki myślenia) wymagają tej samej ścieżki tylko wtedy, gdy test na żywo je obali.

## Phase 1: Bramka modelu w kodzie

### Overview

Nowy opcjonalny sekret, czysta funkcja wyboru bramki i modelu z testami, model przekazywany do pętli czatu, trasa czatu korzystająca z wybranej bramki, zaktualizowane pliki przykładowe.

### Changes Required:

#### 1. Sekret OpenRouter

**File**: `astro.config.mjs`, `.dev.vars.example`, `.env.example`

**Intent**: Zadeklarować klucz OpenRouter jako sekret serwera obok klucza Anthropic.

**Contract**: `OPENROUTER_API_KEY: envField.string({ context: "server", access: "secret", optional: true })` w `env.schema`; linia `OPENROUTER_API_KEY=###` w obu plikach przykładowych (obok `ANTHROPIC_API_KEY=###`).

#### 2. Wybór bramki

**File**: `src/lib/assistant/gateway.ts`, `src/lib/assistant/pricing.ts`

**Intent**: Jedno miejsce, które z dostępnych kluczy wyprowadza, dokąd i z jakim modelem woła asystent — OpenRouter ma pierwszeństwo.

**Contract**:
- `OPENROUTER_BASE_URL = "https://openrouter.ai/api"`, `OPENROUTER_MODEL = "anthropic/claude-haiku-5.5"`, `ANTHROPIC_MODEL = "claude-haiku-5-5"`.
- `AssistantGateway = { name: "openrouter" | "anthropic"; model: string; clientOptions: { baseURL: string | null; apiKey: string | null; authToken: string | null } }`.
- `resolveAssistantGateway({ openRouterKey?: string; anthropicKey?: string }): AssistantGateway | null` — niepusty `openRouterKey` → `{ name: "openrouter", model: OPENROUTER_MODEL, clientOptions: { baseURL: OPENROUTER_BASE_URL, apiKey: null, authToken: openRouterKey } }`; w przeciwnym razie niepusty `anthropicKey` → `{ name: "anthropic", model: ANTHROPIC_MODEL, clientOptions: { baseURL: null, apiKey: anthropicKey, authToken: null } }` (`baseURL: null` = domyślny adres SDK); inaczej `null`. Puste/białe znaki traktowane jak brak.
- `pricing.ts`: usunięte `ASSISTANT_MODEL` (zastąpione przez stałe bramki); ceny i `MONTHLY_BUDGET_USD` bez zmian, komentarz cen odnosi się do Haiku 5.5 niezależnie od bramki.

#### 3. Model w pętli czatu

**File**: `src/lib/assistant/chat.ts`, `src/lib/assistant/chat.test.ts`

**Intent**: Pętla czatu woła model wskazany przez bramkę, a nie stałą.

**Contract**: `AssistantTurnDeps` dostaje pole `model: string`; parametry wywołania używają `deps.model`. Testy przekazują model w zależnościach i sprawdzają, że trafia do parametrów wywołania.

#### 4. Trasa czatu

**File**: `src/pages/api/assistant/chat.ts`

**Intent**: Tworzyć klienta i wybierać model według wybranej bramki.

**Contract**: `resolveAssistantGateway({ openRouterKey: OPENROUTER_API_KEY, anthropicKey: ANTHROPIC_API_KEY })`; `null` (lub brak Supabase) → 503 `not_configured` jak dotąd; klient `new Anthropic(gateway.clientOptions)`, `deps.model = gateway.model`. Mapowanie błędów (`AnthropicError` → 502) bez zmian.

#### 5. Testy bramki

**File**: `src/lib/assistant/gateway.test.ts`

**Intent**: Zablokować regułę pierwszeństwa i kształt opcji klienta.

**Contract**: Przypadki z sekcji Testing Strategy (Unit Tests).

### Success Criteria:

#### Automated Verification:

- Testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`

#### Manual Verification:

- Bez żadnego klucza w `.dev.vars` zalogowany `POST /api/assistant/chat` zwraca 503 `not_configured`, a bez logowania 401 (F-02 2.6)

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka, zanim przejdziesz do następnej fazy.

---

## Phase 2: Weryfikacja na żywo i wdrożenie

### Overview

Test z prawdziwym kluczem OpenRouter: odpowiedź po polsku z kosztem, limit, UI `/chat` ze szkicami, zgodność `effort`/`strict`; ustawienie preferowanego dostawcy w OpenRouter; sekret i wdrożenie na produkcję. Kod zmienia się tylko, jeśli test na żywo wymusi adaptację opisaną w Critical Implementation Details.

### Changes Required:

#### 1. Test lokalny z kluczem

**File**: `.dev.vars` (lokalny, poza repo)

**Intent**: Sprawdzić asystenta end-to-end na prawdziwym modelu przez OpenRouter.

**Contract**: Członek wpisuje nowy klucz jako `OPENROUTER_API_KEY=…` w `.dev.vars` (nie w rozmowie); po przebudowie lokalny preview/dev korzysta z bramki OpenRouter.

#### 2. Adaptacja `effort` (warunkowa)

**File**: `src/lib/assistant/gateway.ts`, `src/lib/assistant/chat.ts` (+ testy)

**Intent**: Tylko jeśli OpenRouter odrzuci `output_config` — nie wysyłać go przez tę bramkę.

**Contract**: Pole profilu bramki `sendsEffort: boolean` (`false` dla OpenRouter); `runAssistantTurn` pomija `output_config`, gdy `false`; test potwierdza oba warianty. Jeśli OpenRouter przyjmuje `output_config`, ta zmiana nie powstaje.

#### 3. Routing i wdrożenie

**File**: — (operacje ręczne, bramka człowieka)

**Intent**: Uruchomić asystenta na produkcji przez OpenRouter z preferowanym dostawcą Anthropic.

**Contract**: W ustawieniach konta OpenRouter Anthropic jako preferowany dostawca (z fallbackiem); `npx wrangler secret put OPENROUTER_API_KEY`; `npm run deploy`.

### Success Criteria:

#### Automated Verification:

- Wszystkie testy przechodzą: `npm test`
- Lint przechodzi: `npm run lint`
- Sprawdzenie typów przechodzi: `npx astro check`
- Build przechodzi: `npm run build`
- Smoke test auth przechodzi na lokalnym preview: `npm run smoke`

#### Manual Verification:

- Z `OPENROUTER_API_KEY` w `.dev.vars` zalogowany `POST /api/assistant/chat` („Cześć, co umiesz?”) zwraca odpowiedź po polsku, a w `ai_usage` pojawia się wiersz z dodatnim kosztem i modelem zwróconym przez OpenRouter (F-02 2.5); odpowiedź przechodzi z `output_config` albo zastosowano adaptację `sendsEffort`
- Po wstawieniu wiersza `ai_usage` z `cost_usd = 9` czat zwraca 429 `budget_exhausted` bez nowego wiersza zużycia; wiersz usunięty po teście (F-02 2.7)
- Na `/chat` w widoku mobilnym rozmowa działa, „Nowa rozmowa” czyści historię, szkic `pending` z nieznaną akcją wstawiony przez SQL: „Odrzuć” → „Odrzucono”, drugi po „Zatwierdź” → błąd, drugie kliknięcie nic nie robi; przy wyczerpanym limicie UI pokazuje komunikat o limicie (F-02 3.6–3.8)
- Na produkcji: Anthropic ustawiony jako preferowany dostawca w OpenRouter, sekret `OPENROUTER_API_KEY` ustawiony, aplikacja wdrożona, `/chat` na wdrożonym adresie odpowiada po polsku, a wiersz zużycia pojawia się w hostowanym `ai_usage` (F-02 3.9)

**Implementation Note**: Po zakończeniu fazy i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przez człowieka.

---

## Testing Strategy

### Unit Tests:

`resolveAssistantGateway`:
- tylko `openRouterKey` → profil `openrouter`: `baseURL` `https://openrouter.ai/api`, `authToken` = klucz, `apiKey` `null`, model `anthropic/claude-haiku-5.5`
- tylko `anthropicKey` → profil `anthropic`: `apiKey` = klucz, `authToken` `null`, `baseURL` `null`, model `claude-haiku-5-5`
- oba klucze → `openrouter` (pierwszeństwo)
- brak kluczy, puste stringi lub same spacje → `null`; pusty `openRouterKey` z niepustym `anthropicKey` → `anthropic`

`runAssistantTurn`:
- model z `deps.model` trafia do parametrów każdego wywołania (istniejące testy zaktualizowane do przekazywania modelu)

### Integration Tests:

- Job `smoke` (lokalnie; CI czeka na minuty GitHub Actions) — auth i dashboard bez regresji.

### Manual Testing Steps:

1. Nowy klucz OpenRouter w `.dev.vars` jako `OPENROUTER_API_KEY`; `npm run build`, `npm run preview`; zaloguj się, na `/chat` napisz „Cześć, co umiesz?” → odpowiedź po polsku, wiersz w `ai_usage`.
2. Wstaw `ai_usage` z `cost_usd = 9` → komunikat o limicie; usuń wiersz.
3. Wstaw dwa szkice `pending` z akcją `nieistniejaca`; odrzuć pierwszy, zatwierdź drugi (błąd), kliknij ponownie (nic).
4. Ustaw preferowanego dostawcę w OpenRouter, `wrangler secret put OPENROUTER_API_KEY`, `npm run deploy`; powtórz krok 1 na produkcji z telefonu.

## Performance Considerations

Bez zmian — jedno wywołanie modelu na typową wiadomość; bramka dodaje jeden przeskok sieciowy przez OpenRouter.

## Migration Notes

Bez migracji bazy. Wycofanie: usunięcie sekretu `OPENROUTER_API_KEY` przywraca ścieżkę `ANTHROPIC_API_KEY` (albo 503, gdy go brak) bez zmian w kodzie.

## References

- Zarchiwizowana zmiana F-02: `context/archive/2026-11-11-chat-assistant-scaffold/` (plan, odłożone sprawdzenia w `change.md`)
- Roadmap: `context/foundation/roadmap.md` — F-02 (done), S-05…S-08 korzystają z asystenta; GitHub issue #2
- Trasa czatu: `src/pages/api/assistant/chat.ts:46,61,75`; pętla: `src/lib/assistant/chat.ts:93`; wycena: `src/lib/assistant/pricing.ts`
- SDK: `node_modules/@anthropic-ai/sdk/client.d.ts:53,98` (`authToken`, `baseURL`)
- OpenRouter: dokumentacja integracji Claude Code (wejście zgodne z Anthropic, Bearer, preferowany dostawca) i strona modelu `anthropic/claude-haiku-5.5`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Bramka modelu w kodzie

#### Automated

- [x] 1.1 Testy przechodzą: `npm test` — e89a36b
- [x] 1.2 Lint przechodzi: `npm run lint` — e89a36b
- [x] 1.3 Sprawdzenie typów przechodzi: `npx astro check` — e89a36b
- [x] 1.4 Build przechodzi: `npm run build` — e89a36b

#### Manual

- [x] 1.5 Bez żadnego klucza w `.dev.vars` zalogowany `POST /api/assistant/chat` zwraca 503 `not_configured`, a bez logowania 401 (F-02 2.6) — e89a36b

### Phase 2: Weryfikacja na żywo i wdrożenie

#### Automated

- [x] 2.1 Wszystkie testy przechodzą: `npm test`
- [x] 2.2 Lint przechodzi: `npm run lint`
- [x] 2.3 Sprawdzenie typów przechodzi: `npx astro check`
- [x] 2.4 Build przechodzi: `npm run build`
- [x] 2.5 Smoke test auth przechodzi na lokalnym preview: `npm run smoke`

#### Manual

- [x] 2.6 Z `OPENROUTER_API_KEY` w `.dev.vars` zalogowany `POST /api/assistant/chat` („Cześć, co umiesz?”) zwraca odpowiedź po polsku, a w `ai_usage` pojawia się wiersz z dodatnim kosztem i modelem zwróconym przez OpenRouter (F-02 2.5); odpowiedź przechodzi z `output_config` albo zastosowano adaptację `sendsEffort`
- [x] 2.7 Po wstawieniu wiersza `ai_usage` z `cost_usd = 9` czat zwraca 429 `budget_exhausted` bez nowego wiersza zużycia; wiersz usunięty po teście (F-02 2.7)
- [x] 2.8 Na `/chat` w widoku mobilnym rozmowa działa, „Nowa rozmowa” czyści historię, szkic `pending` z nieznaną akcją wstawiony przez SQL: „Odrzuć” → „Odrzucono”, drugi po „Zatwierdź” → błąd, drugie kliknięcie nic nie robi; przy wyczerpanym limicie UI pokazuje komunikat o limicie (F-02 3.6–3.8)
- [x] 2.9 Na produkcji: Anthropic ustawiony jako preferowany dostawca w OpenRouter, sekret `OPENROUTER_API_KEY` ustawiony, aplikacja wdrożona, `/chat` na wdrożonym adresie odpowiada po polsku, a wiersz zużycia pojawia się w hostowanym `ai_usage` (F-02 3.9)
