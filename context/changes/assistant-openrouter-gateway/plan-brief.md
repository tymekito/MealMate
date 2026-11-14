# Bramka OpenRouter dla asystenta — Plan Brief

> Full plan: `context/changes/assistant-openrouter-gateway/plan.md`

## What & Why

Asystent czatu z F-02 umie wołać Claude Haiku 5.5 tylko przez API Anthropic, a członek ma konto OpenRouter, nie konsolę Anthropic. Przez to odłożone ręczne sprawdzenia F-02 (odpowiedź z kosztem, limit, UI `/chat`, produkcja) wciąż czekają na klucz. Ta zmiana dodaje bramkę OpenRouter i domyka te sprawdzenia przed S-05.

## Starting Point

Klient modelu powstaje w jednym miejscu (`src/pages/api/assistant/chat.ts`) z `ANTHROPIC_API_KEY`, a model to stała `claude-haiku-5-5`. SDK `@anthropic-ai/sdk` 1.8.0 obsługuje już `baseURL` i `authToken` (Bearer), których wymaga OpenRouter. F-02 jest zarchiwizowane, stąd osobna zmiana.

## Desired End State

Z kluczem `OPENROUTER_API_KEY` członek rozmawia z asystentem na `/chat` (lokalnie i na produkcji) przez OpenRouter, koszt każdego wywołania trafia do `ai_usage`, a limit 9 USD działa. Z samym `ANTHROPIC_API_KEY` wszystko działa jak dotąd; bez klucza czat odpowiada `not_configured`.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Wybór bramki | `OPENROUTER_API_KEY` ma pierwszeństwo, inaczej `ANTHROPIC_API_KEY`, inaczej 503 | Nazwy sekretów mówią, czym są; zmiana bramki to zmiana sekretu, nie kodu. |
| Bramka OpenRouter | `https://openrouter.ai/api`, Bearer, model `anthropic/claude-haiku-5.5` | Wejście zgodne z Anthropic — ten sam SDK i ta sama pętla czatu. |
| Routing dostawców | Anthropic jako preferowany w ustawieniach konta OpenRouter (z fallbackiem) | Zgodnie z zaleceniem OpenRouter, bez kodu; przy awarii czat nadal działa. |
| Wycena i limit | Bez zmian ($0.10/$0.50, 9 USD) | Najdroższy dostawca ($0.11/$0.55) daje ~9,90 USD — nadal pod NFR 10 USD. |
| `effort` przez OpenRouter | Sprawdzony na żywo; jeśli odrzucony — flaga `sendsEffort: false` dla tej bramki | Dokumentacja OpenRouter tego nie opisuje, więc rozstrzyga test. |
| Odłożone sprawdzenia F-02 | Wykonane w fazie 2 tej zmiany | Asystent zweryfikowany end-to-end, zanim S-05 doda pierwszą akcję. |

## Scope

**In scope:**
- Sekret `OPENROUTER_API_KEY`, czysta funkcja wyboru bramki i modelu z testami
- Model przekazywany do pętli czatu; trasa czatu na wybranej bramce
- Ręczne sprawdzenia F-02 z kluczem, preferencja dostawcy, sekret i wdrożenie na produkcję

**Out of scope:**
- Zmiany bazy, UI `/chat`, kontraktu akcji; wymuszanie dostawcy w kodzie
- Ogólna konfiguracja „dowolna bramka/model”, zmiana cen i limitu, koszt raportowany przez OpenRouter
- Unieważnienie klucza wklejonego w rozmowie (robi członek w panelu OpenRouter)

## Architecture / Approach

`resolveAssistantGateway({ openRouterKey, anthropicKey })` → `{ name, model, clientOptions } | null` → trasa czatu tworzy `new Anthropic(clientOptions)` i przekazuje `model` do `runAssistantTurn`. Opcje klienta ustawiają jawnie `baseURL`, `apiKey` i `authToken`, żeby SDK nie podchwycił niczego ze środowiska.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Bramka modelu w kodzie | Sekret, wybór bramki z testami, model w pętli czatu | SDK podchwytuje zmienne środowiska — opcje muszą być jawne |
| 2. Weryfikacja na żywo i wdrożenie | Zaległe sprawdzenia F-02 z kluczem, preferencja dostawcy, produkcja | OpenRouter może odrzucić `output_config` — wtedy flaga `sendsEffort` |

**Prerequisites:** nowy klucz OpenRouter wpisany do `.dev.vars` (nie w rozmowie); lokalny Supabase; dostęp do `wrangler secret put` i `npm run deploy`.
**Estimated effort:** ~1 sesja w 2 fazach.

## Open Risks & Assumptions

- Klucz wklejony w rozmowie jest zapisany w transkrypcie — zakładamy, że członek go unieważni i użyje nowego.
- Fallback na innego dostawcę może podnieść koszt o ~10% i zmienić obsługę `strict`/myślenia; ryzyko akceptowane w zamian za dostępność.
- Model zapisany w `ai_usage` to identyfikator zwrócony przez bramkę (np. `anthropic/claude-haiku-5.5`), więc różni się od wierszy z API Anthropic.

## Success Criteria (Summary)

- Czat odpowiada po polsku przez OpenRouter lokalnie i na produkcji, a każde wywołanie ma koszt w `ai_usage`.
- Limit 9 USD, szkice z decyzją i błędy w UI działają na prawdziwym modelu — odłożone sprawdzenia F-02 są domknięte.
- Bezpośrednie API Anthropic nadal działa po samej zmianie sekretu.
