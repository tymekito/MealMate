# Szkielet asystenta czatu — Plan Brief

> Full plan: `context/changes/chat-assistant-scaffold/plan.md`

## What & Why

Budujemy fundament F-02: wspólny szkielet asystenta czatu, na którym powstaną cztery polecenia czatu (S-05…S-08: dodaj przepis, przepis z linku, danie do planu, lista zakupów). Każda zmiana proponowana przez asystenta jest szkicem, który członek musi zatwierdzić (FR-021 — „czat nie zmienia niczego po cichu”), a koszt AI dla całej rodziny ma zostać poniżej 10 USD miesięcznie (NFR).

## Starting Point

Projekt nie ma żadnej integracji z modelem językowym ani UI czatu. Są gotowe wzorce z F-01: migracje z RLS, wygenerowane typy bazy, Vitest w CI, trasy API z autoryzacją przez Supabase.

## Desired End State

Zalogowany członek otwiera `/chat` na telefonie i rozmawia z Claude Haiku 5.5. Gdy asystent (od S-05) zaproponuje zmianę, pojawia się karta szkicu z „Zatwierdź” / „Odrzuć”; zatwierdzenie wykonuje akcję dokładnie raz. Każde wywołanie modelu jest liczone, a po 9,00 USD w miesiącu czat grzecznie odmawia. Dodanie nowego polecenia czatu to zarejestrowanie jednego obiektu akcji.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Model | Claude Haiku 5.5 (`claude-haiku-5-5`), `effort: low` | ~0,25 USD/mies. przy 300 rozmowach zamiast ~9,60 USD dla Opus 5.5 — mieści się w NFR z zapasem na import stron. |
| Szkice | Tabela `assistant_drafts` (pending → applying → applied/failed, albo rejected) | Serwer wykonuje dokładnie to, co zaproponował asystent, i zostaje ślad decyzji. |
| Historia rozmowy | Tylko w stanie strony | Bez dodatkowej tabeli; krótsze rozmowy to niższy koszt; szkice i tak przetrwają odświeżenie. |
| Streaming | Brak — jedna odpowiedź JSON | Omija ryzyko buforowania streamingu na Workers; prostszy kod i testy. |
| Limit kosztów | Log w `ai_usage` + odmowa przy ≥ 9,00 USD w miesiącu UTC (wszyscy użytkownicy) | NFR jest egzekwowany przez aplikację, nie dopiero widoczny na fakturze. |
| Zakres | Strona `/chat` + backend, pusty rejestr akcji | S-05…S-08 dodają po jednej akcji, bez budowania UI cztery razy. |
| Mechanizm propozycji | Wywołanie narzędzi (`tool_use`, `strict: true`) → szkic, nie wykonanie | Dane propozycji zawsze zgodne ze schematem; wykonanie dopiero po zatwierdzeniu. |
| Jedno wykonanie | Warunkowe przejście `pending → applying` w SQL | Podwójne kliknięcie dostaje 409 zamiast drugiego zapisu. |

## Scope

**In scope:**
- Migracja: `assistant_drafts`, `ai_usage`, funkcja `ai_cost_this_month()`, RLS na właściciela
- `@anthropic-ai/sdk` + `zod`, sekret `ANTHROPIC_API_KEY`
- Kontrakt `AssistantAction` i pusty rejestr, pętla czatu, zatwierdzanie/odrzucanie, wycena i limit
- Endpointy `/api/assistant/chat`, `/api/assistant/drafts` (+ approve/reject), testy z zamockowanym klientem
- Strona `/chat` z kartami szkiców, link z dashboardu, wdrożenie na produkcję

**Out of scope:**
- Akcje domenowe (S-05…S-08), streaming, zapis historii rozmowy
- Edycja szkicu przed zatwierdzeniem, wybór modelu, fallback przy odmowie, prompt caching
- Panel administracyjny zużycia

## Architecture / Approach

`/chat` (wyspa React, historia w pamięci) → `POST /api/assistant/chat` (auth, zod, limit) → `runAssistantTurn` (Claude Haiku 5.5; każdy `tool_use` z rejestru → szkic w `assistant_drafts` + odpowiedź „czeka na zatwierdzenie”; zużycie do `ai_usage`) → karta szkicu → `POST /api/assistant/drafts/:id/approve` → `approveDraft` (pending → applying → `execute` → applied/failed). Logika ma wstrzykiwane zależności, więc testy działają bez sieci i bazy.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Baza i konfiguracja | Tabele szkiców i zużycia z RLS, funkcja sumy, sekret, zależności | Funkcja `SECURITY DEFINER` musi ujawniać tylko sumę, nie wiersze |
| 2. Backend asystenta | Kontrakt akcji, pętla czatu, zatwierdzanie, limit, endpointy, testy | Poprawna ciągłość historii z wynikami narzędzi |
| 3. Strona czatu i wdrożenie | `/chat` na telefonie, wdrożenie sekretu, migracji i aplikacji | Ścieżki sukcesu zatwierdzenia nie da się sprawdzić w UI przed S-05 |

**Prerequisites:** klucz API Anthropic (konsola Anthropic), lokalny Supabase (Docker), dostęp do `wrangler secret put` i `supabase db push`.
**Estimated effort:** ~2–3 sesje w 3 fazach.

## Open Risks & Assumptions

- Haiku 5.5 może gorzej radzić sobie z niejednoznacznymi poleceniami i trudnymi stronami (S-06) — model jest stałą w jednym miejscu, więc zmiana to jedna linia i nowa ocena kosztów.
- Członek może wstawić szkic do własnej tabeli przez REST; ryzyko akceptowane, bo akcje dotyczą tylko jego danych, a payload jest ponownie walidowany przed wykonaniem.
- Limit liczony przed wiadomością — pojedyncza tura może przekroczyć 9,00 USD o ułamek centa (zapas do 10 USD to 1 USD).

## Success Criteria (Summary)

- Członek rozmawia z asystentem na telefonie, a każda propozycja zmiany wymaga jego kliknięcia „Zatwierdź”, wykonywana jest dokładnie raz i ma widoczny wynik.
- Koszt każdego wywołania jest zapisany, a po 9,00 USD w miesiącu czat odmawia z czytelnym komunikatem.
- S-05 dodaje pierwsze polecenie czatu, rejestrując jeden obiekt akcji — bez zmian w endpointach i UI.
