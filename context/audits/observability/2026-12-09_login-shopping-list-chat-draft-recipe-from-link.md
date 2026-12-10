---
type: observability-audit
date: 2026-12-09 19:41
mode: audit
commit: 0a29cfd
branch: main
dirty_tree: true # zmodyfikowane: CLAUDE.md, .claude/.10x-cli-manifest.json (poza zakresem audytu; audytowany kod bez zmian)
areas: [login-access, shopping-list-from-plan, chat-draft-approve, recipe-from-link]
area_source: user # propozycja z roadmapy/PRD, potwierdzona przez użytkownika
runtime_proof: not-run
error_tracker: none (tylko Cloudflare Workers Logs przez console.*; zakładane jako włączone)
previous_report: null
findings: { critical: 5, high: 23, medium: 29, low: 14 }
---

# Audyt obserwowalności — logowanie, lista zakupów, czat→szkic→zatwierdzenie, przepis z linku (2026-12-09)

## 1. TL;DR

- **Awaria jest zamieniana w „zwykłą” odpowiedź, zamiast być zapisana.** Błąd modelu to 502 bez logu, nieudany szkic to `200 {status:"failed"}`, nieudane zapisy to `303`/`?error=`, a 10 stron SSR pokazuje kartę błędu ze statusem 200. Alert oparty na statusie lub wyjątku nic z tego nie zobaczy.
- **Tożsamość błędu ginie przy pierwszym `throw`.** 39 `throw new Error(\`…${error.message}\`)` w repozytoriach gubi `code`/`details`/`hint` z Postgresa; `cause` jest ustawiane tylko w 5 miejscach. Rozróżnienie RLS (42501) od unique (23505) od timeoutu jest niemożliwe.
- **Brak loggera i korelacji.** 30 surowych `console.error`, żaden z trasą, id użytkownika, id żądania, wersją. 11 z nich loguje gołe `error` bez komunikatu.
- **Stan autoryzacji jest boolowski.** Awaria Supabase Auth, brak konfiguracji i zwykłe wylogowanie to jedno `locals.user = null` (`src/middleware.ts:10-16`). Użytkownik słyszy „Sesja wygasła”, osoba reagująca nie widzi nic.
- **Tura asystenta AI i koszty są nieobserwowalne i nieatomowe.** Odmowa, `max_tokens`, limit 4 wywołań, błąd `recordUsage` po płatnym wywołaniu, osierocone szkice: nic z tego nie zostawia śladu.
- Najważniejsza konsekwencja: **100% awaria dostawcy modelu lub Supabase Auth wygląda na produkcji jak normalny ruch (502/302/401 bez logu aplikacji).**

## 2. Model przechwytywania

Jak awaria przechodzi z kodu do człowieka:

- **Tracker błędów: brak** (`package.json` bez Sentry/Datadog/OTel/pino/winston; brak modułu loggera).
- **Jedyny potok: Cloudflare Workers Logs** — `wrangler.jsonc:12-14` `observability.enabled: true` (kod prosi o zbieranie).
- **Logowanie:** 30 surowych `console.error(msg, errorObject)` w `src/` (z `eslint-disable no-console`), bez trasy/użytkownika/id żądania. 11 wywołań w stronach `.astro` ma tylko `error` bez komunikatu (`dashboard.astro:32,38`, `settings.astro:23`, `recipes/index.astro:33`, …).
- **Nieobsłużony wyjątek w trasie/stronie:** Astro łapie go i loguje jedną flatten-owaną linią `state.logger.error(null, err.stack || err.message || String(err))` (`node_modules/astro/dist/core/routing/handler.js:189,205`; zweryfikowane), po czym zwraca 500; `cause` nie jest dołączane. Adapter Cloudflare nie ma własnego try/catch (`@astrojs/cloudflare/dist/utils/handler.js`). Brak `src/pages/500.astro`, więc 500 ma pustą treść (wg audytora infrastruktury, niezweryfikowane przeze mnie).
- **Granice przechwytywania:** żadnej globalnej. Brak `onerror`/`unhandledrejection`, React ErrorBoundary, `waitUntil` ani pracy w tle. Jedyny middleware: `src/middleware.ts` (bez try/catch, odrzuca `error` z `getUser()`).
- **Czyszczenie/próbkowanie:** brak hooków; nic nie przepisuje błędów (ryzyko prywatności dziś jest małe tylko dlatego, że loguje się mało).
- **Tożsamość wdrożenia:** brak wersji, środowiska, `version_metadata`, request id w kodzie; `ci.yml` bez kroku deploy (`npm run deploy` ręcznie). Preview/prod nierozróżnialne po tym, co zapisuje kod.
- **Klient:** wszystkie wyspy React łapią wyjątek, pokazują ogólny komunikat i nic nie raportują.

**Założenia (poza repozytorium, nie ustalenia):**

- Workers Logs jest włączone na koncie i zbiera `console.*` oraz wyniki wywołań — *niepotwierdzone*.
- Retencja, próbkowanie, przekazywanie logów, reguły alertów, panele — *nieznane*.
- Czy Workers Logs dodaje do rekordu nazwę skryptu / wersję / `cf-ray` — *nieznane*.
- Dokładny kształt `Error` przekazanego do `console.error` w UI Workers Logs (message, stack, cause, `code`/`hint`) — *niezweryfikowane*.
- Co workerd zapisuje, gdy strumień odpowiedzi kończy się błędem po wysłaniu nagłówków — *niezweryfikowane*.
- Czy logi Supabase (Auth/PostgREST/Storage) są zachowywane i oglądane — *nieznane*.

## 3. Co dociera do osoby reagującej (wersja wyłącznie statyczna — dowód runtime nie był uruchamiany)

| Kształt awarii | Odpowiedź | Logi platformy | Tracker | Werdykt (statyczny) |
|---|---|---|---|---|
| Wyjątek w trasie API / frontmatter strony | 500, pusta treść | jedna linia ze stosem od Astro, bez `cause`, trasy, użytkownika | brak | poor |
| Wyjątek w middleware | 500 | j.w. | brak | poor |
| `getUser()` zwraca `{error}` (awaria Supabase Auth) | 302 → /auth/signin lub 401 | **nic** | brak | **missed** |
| Błąd `signInWithPassword` / `signUp` | 302 `?error=<message>` | **nic** | brak | **missed** |
| Błąd zapisu w trasie (`save_failed`) | 303 / 500 | `console.error` bez kontekstu, Postgres `code` zgubiony | brak | poor |
| `preferences.ts:40` — nieudany zapis celu | 302 z komunikatem | **nic** (gołe `catch {}`) | brak | **missed** |
| Nieudane ładowanie strony SSR (10 stron) | **200** z kartą błędu | `console.error(error)` bez komunikatu | brak | poor |
| `AnthropicError` w `/api/assistant/chat` | 502 `model_error` | **nic** | brak | **missed** |
| Odmowa / `max_tokens` / limit 4 wywołań / pusta odpowiedź | 200 | **nic** | brak | **missed** |
| `recordUsage` rzuca po płatnym wywołaniu | 500 (wynik utracony) | tylko stos od Astro | brak | poor |
| Nieudana akcja szkicu (`runAction`) | **200** `status:"failed"` | 3 akcje logują same, bez id szkicu/użytkownika; nieznana akcja/payload — nic | brak | poor / missed |
| Błąd narzędzia `read_recipe_page` (sieć, SSRF, status 4xx/5xx) | tekst dla modelu | **nic** | brak | **missed** |
| Błąd strumienia po pierwszym chunku | 200 i urwane ciało | nielogowane przez Astro (Cloudflare) | brak | missed (efekt w runtime niezweryfikowany) |
| Błąd po stronie przeglądarki | ogólny komunikat | tylko konsola przeglądarki | brak | **missed** |

## 4. Systemiczne przyczyny źródłowe

1. **Błędy są obsługiwane przez zamianę w odpowiedź, nie przez zapis.** Mechanizm: `catch` → przekierowanie z `?error=` (`signin.ts:16`, `signup.ts:16`, `preferences.ts:41`), JSON ze statusem 4xx/5xx/303 (`shopping-list/index.ts:55-63`), karta błędu z HTTP 200 w 10 stronach (`dashboard.astro:26-41`, `recipes/index.astro:31-35`, `shopping/index.astro:16-20`, …), `status:"failed"` z 200 (`drafts.ts:76-81`), `model_error` 502 (`api/assistant/chat.ts:81-85`). Zwykle rozsądna lokalna decyzja (przyjazny komunikat), ale odbiera sygnał każdemu monitoringowi opartemu na statusie lub wyjątku. Wyjaśnia: A1–A4, A6, S1, S2, C1, C7, P1, P3.
2. **Tożsamość błędu jest ucinana na każdej warstwie.** `throw new Error(\`Failed to X: ${error.message}\`)` — 44 miejsca, w tym 39 w `*-repository.ts`, `ingredient-catalog.ts`, `assistant/repository.ts`, bez `cause` (`cause` tylko w `add-recipe.ts:272`, `add-meal-to-plan.ts:392,396`, `create-shopping-list.ts:228,232`, i te przyczyny gubi dalej `drafts.ts:79`, który zapisuje tylko `error.message`). `page-fetch.ts:208-216` sprowadza każdą awarię sieci do jednego z dwóch zdań; klient sprowadza każdy status do małego enuma. Wyjaśnia: P4, C7, R1, C15, S3.
3. **Nie ma loggera ani korelacji.** 30 `console.error`, żaden bez wyjątku nie niesie trasy, id użytkownika, id żądania, nazwy akcji, wersji ani środowiska; stos od Astro to spłaszczony string. Wyjaśnia: P2, P7, C10, C19, R11, R12 i brak „kto/co/gdzie” w prawie każdym ustaleniu poniżej.
4. **Auth i konfiguracja zapadają się do „brak użytkownika”.** `middleware.ts:10-16` i `lib/supabase.ts:8-10` zamieniają awarię Supabase Auth, brak `SUPABASE_URL/KEY` i zwykłe wylogowanie w `locals.user = null`; 14 tras API odpowiada wtedy 401, klient „Sesja wygasła”, a gałęzie `not_configured` 503 stają się martwym kodem (401 wygrywa). Wyjaśnia: A1–A3, A8, A9, P5.
5. **Tura asystenta AI to wielokrokowa, płatna, nieatomowa praca bez rekordu wyniku.** `runAssistantTurn` (`chat.ts:179-225`) nie inspekcjonuje `stop_reason` poza odmową, `recordUsage` (`:188`) i `createDraft` (`:105`) leżą poza jakimkolwiek `try`, a historia rozmowy (wyniki narzędzi, słowa modelu) żyje wyłącznie w przeglądarce. Model jest de facto „reporterem błędów”, a jego wypowiedź nigdy nie jest zapisana. Wyjaśnia: C1–C9, R4, R5, R6.
6. **Klient nie ma żadnej instrumentacji.** Brak `onerror`/`unhandledrejection`/ErrorBoundary; każdy `catch {}` w `useAssistantChat.ts:111,158,202`, `useShoppingChecklist.ts:43`, `useRecipeForm.ts:226`, `DeleteRecipeButton.tsx:37` wybiera komunikat i kończy. Wyjaśnia: P8, S3, C14–C16.

## 5. Ustalenia według obszaru

Oznaczenie: **[S]** = zweryfikowane przeze mnie w kodzie przy tej sesji; pozostałe zweryfikowane przez audytora czytaniem kodu; **[L]** = zależne od wiedzy o bibliotece/runtime, niezweryfikowane offline.

### Logowanie i dostęp (A)

| # | Lokalizacja | Kategoria | Waga | Co dzieje się na produkcji | Kierunek poprawki |
|---|---|---|---|---|---|
| A1 | `src/middleware.ts:10-13` [S] | swallowed + missing-throw | critical | `getUser()` zwraca `{error}` przy awarii Supabase/sieci; kod czyta tylko `data.user`. Użytkownik: traktowany jak wylogowany. Responder: zero linii logu, nie odróżnia awarii od wygasłej sesji. | Czytać `error`; klasyfikować (`AuthSessionMissingError` = oczekiwane; status ≥ 500 / `AuthRetryableFetchError` = `console.error` z nazwą, statusem, kodem). |
| A2 | `middleware.ts:18-21` | flattened-response | high | Redirect 302 do `/auth/signin` bez przyczyny i bez `?next=`. Podczas awarii każdy zalogowany jest odsyłany do formularza; w logu to zwykła fala 302. | Rozgałęzić po przyczynie z A1: awaria usługi → 503 + log; brak sesji → redirect. |
| A3 | `api/assistant/chat.ts:43`, `recipes/index.ts:19`, `recipes/[id].ts:32,97`, `preferences.ts`, `plan/meals/**`, `shopping-list/**`, `assistant/drafts/**` (14+ kopii) | flattened-response | high | Każda trasa odpowiada `401 unauthorized` także przy awarii z A1; klient: „Sesja wygasła. Zaloguj się ponownie.” (`useAssistantChat.ts:23`, `DeleteRecipeButton.tsx:13`). Ponowne logowanie też zawodzi (A4). | `locals.authError` / 503 `auth_unavailable`; log raz w middleware. |
| A4 | `api/auth/signin.ts:13-17` [S] | flattened-response + swallowed | critical | Błąd logowania → `302 /auth/signin?error=<message>`, nic nie logowane; `status`/`code`/`name` (invalid_credentials, 429, 500, fetch failure) przepadają. Awaria logowania wygląda jak zdrowy ruch 302. | Log przy błędzie z `status`/`code` i zahaszowanym e-mailem; poziom warn dla błędnych danych, error dla 5xx/sieci. |
| A5 | `signin.ts:13,16`, `signup.ts:16`, render `ServerError.tsx:11-14` | missing-context + flattened-response | high | Surowe `error.message` z Supabase (np. „fetch failed”, „Database error”) trafia do URL i na stronę. Jedyna kopia przyczyny jest w pasku adresu użytkownika; tekst w `?error=` jest też sterowalny z zewnątrz. | Mapować kody na stałe komunikaty, w URL tylko krótki kod, przyczyna do logu. |
| A6 | `api/auth/signup.ts:13-19` | missing-throw + flattened-response | high | Czytane tylko `error`, `data` odrzucone: (a) przy włączonym potwierdzeniu Supabase zwraca „sukces” z pustym `identities` dla istniejącego e-maila → strona „sprawdź skrzynkę” dla maila, który nie przyjdzie [L]; (b) „Error sending confirmation email” / „Database error saving new user” → `?error=` bez logu. | Logować `error` ze statusem/kodem; sprawdzać `data.user?.identities`. |
| A7 | `api/auth/signout.ts:6-9` | swallowed | medium | Wynik `signOut()` ignorowany, zawsze redirect na `/`. Przy błędzie sieci sesja może przetrwać [L] i użytkownik myśli, że kliknięcie nic nie zrobiło. | Sprawdzać `error`, logować, awaryjnie czyścić cookies. |
| A8 | `lib/supabase.ts:8-10` + `middleware.ts:14-16` | flattened-response + config | high | Brak `SUPABASE_URL/KEY` → `createClient` zwraca null → „wszyscy wylogowani”; trasy API zwracają 401 zanim dojdą do własnych `503 not_configured` (np. `recipes/index.ts:24`, `chat.ts:47`). Baner w `Layout.astro:22-29` widzi tylko ten, kto załaduje stronę. | Log raz na izolat gdy `createClient` = null; middleware zwraca 503. |
| A9 | `signin.ts:11`, `signup.ts:11` | swallowed | medium | Gałąź „Supabase is not configured” redirectuje bez logu. | `console.error` przed redirectem. |
| A10 | `signin.ts:5`, `signup.ts:5` [S] | missing-throw | medium | `await context.request.formData()` bez try/catch (porównaj `preferences.ts:26`); `form.get(...) as string` idzie do Supabase bez walidacji zod (wbrew CLAUDE.md). Nie-formularz → nieobsłużony 500 bez kontekstu. | try/catch → 400; zod. |
| A11 | `middleware.ts:6-25` | coverage-gap | medium | Brak try/catch w middleware i brak `500.astro`; nieoczekiwany wyjątek z `createClient/getUser` daje 500 na każdej stronie, także `/auth/signin`. | try/catch w middleware, degradacja do anonimowego lub 503. |
| A12 | `dashboard.astro:17-40`, `settings.astro:17-27` | missing-context + flattened-response | medium | Strona buduje drugiego klienta i loguje gołe `console.error(planError)`; błąd JWT/RLS wygląda jak ogólna awaria danych, bez użytkownika/trasy. | Log z `{route, userId, op}`. |
| A13 | `lib/supabase.ts:35-46` + ~20 wywołań `createClient` | swallowed (utajone) | medium | Middleware odświeża sesję, ale każda strona/trasa buduje drugiego klienta ze starego nagłówka Cookie; możliwy `refresh_token_already_used` na części żądań. **Wnioskowanie z kształtu kodu, [L]**, zależne od okna ponownego użycia w Supabase. | Jeden klient na żądanie w `locals`. |
| A14 | `middleware.ts:9-12` (po poprawce A1) | noise | medium | Po naprawie A1 `getUser()` zwraca `AuthSessionMissingError` dla każdego anonimowego żądania — naiwne logowanie zaleje logi. | Filtrować po nazwie błędu; alarmować na retryable/5xx. |
| A15 | `middleware.ts:4,18` | coverage-gap | low | `/api/*` nie jest chronione centralnie (14+ kopii guardu); `startsWith("/plan")` pasuje też do `/planner`, `/settingsfoo`. | Chronić `/api` centralnie; dopasowanie po segmentach. |
| A16 | `SignInForm.tsx:36-40`, `SignUpForm.tsx` | coverage-gap | low | Błędy hydratacji wysp i skryptów niewidoczne (patrz P8). | Zob. P8. |
| A17 | `signin.ts`, `signup.ts` | missing-context | low | Brak tagu przepływu (`auth.signin`), zahaszowanego e-maila, id żądania. | Wspólny helper logowania. |

### Lista zakupów z planu (S)

| # | Lokalizacja | Kategoria | Waga | Co dzieje się na produkcji | Kierunek poprawki |
|---|---|---|---|---|---|
| S1 | `api/shopping-list/index.ts:55-63` [S] | flattened-response | high | POST zwraca 303 zarówno przy sukcesie (`/shopping?created=1`), jak i przy `save_failed` (`/shopping/new?error=save_failed`). W logach wywołań status 303 w obu przypadkach; tylko nagłówek Location się różni. | Log strukturalny z polem `outcome`; 500 dla błędów nie-walidacyjnych. |
| S2 | `shopping/new.astro:24-37`, `shopping-list-repository.ts:116-125` | flattened-response | high | Zepsuta zapisana lista (niezgodność `storedGapsSchema/storedAmountsSchema`) wywraca całą stronę `/shopping/new` („Nie udało się wczytać planu…” — zła nazwa), więc nie można dojść do formularza, który zastąpiłby błędną listę. Ścieżka czatu to przeżywa (`create-shopping-list.ts:167-175`), formularz nie. | Fail-soft dla `current` jak w czacie; poprawić komunikat; log z id użytkownika. |
| S3 | `hooks/useShoppingChecklist.ts:37-44`, `api/shopping-list/items/[id].ts:12-14` | flattened-response + coverage-gap | high | Każde `!response.ok` i każdy `catch {}` → cofnięcie odhaczenia i „spróbuj ponownie”. 401 (sesja wygasła w sklepie) i 404 (lista zastąpiona) nigdy nie zadziałają przy ponowieniu; serwer nie loguje 401/404/400. Krok „gwiazdy przewodniej” bez śladu. | Rozgałęzić po statusie (401 → logowanie, 404 → przeładuj); raportować porażki klienta. |
| S4 | `shopping-list-repository.ts:77-80` [S] vs `create-shopping-list.ts:198-202` | missing-throw | high | Ścieżka webowa sprawdza tylko `entries.length === 0`, nie `draft.items.length === 0`. Gdy wybrane dni mają posiłki z usuniętych/pustych przepisów, istniejąca lista jest zastępowana pustą, użytkownik widzi „Utworzono listę zakupów”, potem „Brak składników”. Ścieżka czatu pilnuje tego przypadku. | `NoItemsError` współdzielony przez obie ścieżki. |
| S5 | `shopping-list.ts:100-105`, `shopping-list-repository.ts:84-95` | swallowed (ryzyko F-01) | medium | `missing_conversion` / `unknown_ingredient` / `invalid_quantity` trafiają do `amounts` i do UI jako „brak przelicznika” — widoczne dla użytkownika, ale **zero zdarzenia dla respondera**. `gapReasonLabel` jest nieużywane w UI shopping, więc różne przyczyny mają jedną etykietę. | Jedno zdarzenie `shopping_list.created {userId, items, gapCount, reasons}`; pokazać przyczynę w UI. |
| S6 | `shopping-list.ts:108-110`, `ingredient-catalog.ts:34-46` | identity-lost / swallowed | medium | Brakujący składnik → „Nieznany składnik” z `ingredientId: null`; uuid gubiony; kilka takich wierszy jest nieodróżnialnych. | Logować brakujące id przy budowie listy. |
| S7 | `api/shopping-list/index.ts:47-49`, `shopping/index.astro:12` | missing-throw / flattened-response | medium | „Nie masz jeszcze listy” i „brak posiłków w dniach” wyglądają tak samo jak odczyt przefiltrowany przez RLS (stary JWT); błąd nie jest rzucany ani logowany. | Logować wyniki `no_meals` z użytkownikiem i datami. |
| S8 | `create-shopping-list.ts:167-175` | logged-not-captured | medium | Uzasadnione fail-soft jest jedynym miejscem, gdzie zepsuta lista jest zgłaszana — jako goły log, bez id użytkownika/listy, powtarzany przy każdym szkicu. | Dodać ids; licznik. |
| S9 | `shopping-list/index.ts:42-49`, `items/[id].ts:21-24` | swallowed (low) | low | `formData()`/zod → `?error=invalid`/400 bez logu; regresja klienta (zły body) niewidoczna. | Log debug z trasą, próbkowany. |
| S10 | `shopping/new.astro:41`, `shopping-list.ts:293-298` | flattened-response | low | Nieznany klucz `?error=` → brak komunikatu; `?created=1` powtarza „Utworzono” przy każdym odświeżeniu. | Logować nieznane klucze; flash cookie. |
| S11 | `shopping-list.ts:79-87` | missing-throw | low | Brak ochrony przed NaN/Infinity w `servings/…`; NaN → `null` w RPC → później rzuca `storedAmountsSchema` (źródło S2). Nie sprawdzono ograniczeń DB. Warunkowe. | Walidacja przed zapisem. |

### Czat → szkic → zatwierdzenie (C)

| # | Lokalizacja | Kategoria | Waga | Co dzieje się na produkcji | Kierunek poprawki |
|---|---|---|---|---|---|
| C1 | `api/assistant/chat.ts:81-85` [S] | identity-lost + flattened-response + swallowed | critical | Każdy `AnthropicError` (401 zły klucz, 402 brak środków OpenRouter, 429, 400, 5xx, timeout) → `502 {error:"model_error"}` bez logu. Użytkownik: „chwilowo niedostępny, spróbuj za chwilę” także przy trwałej awarii (odwołany klucz). Responder: zwykły 502, brak `status`, `error.type`, request-id dostawcy. Nieudane wywołanie nie trafia do `ai_usage`. Błędy spoza `AnthropicError` lecą do 500 bez logu aplikacji. | Log `{gateway, model, status, error.type, request_id, userId}` przed mapowaniem; osobne kody dla config/auth vs transient. |
| C2 | `lib/assistant/chat.ts:179-225` [S] | flattened-response + missing-context | critical | Wyniki „nie-błędowe” nigdy nie są sprawdzane/logowane: odmowa → 200 `{refused:true}`; `max_tokens` bez wywołania narzędzia → ucięty tekst jako pełny; wyczerpanie `MAX_MODEL_CALLS_PER_TURN` lub odpowiedź tylko z „thinking” → 200 `text:""` (UI: cisza). To realne tryby awarii asystenta, niewidoczne. | Jedna linia na turę: `{calls, stop_reason, refused, emptyText, truncated, toolErrors, drafts}`. |
| C3 | `chat.ts:188` [S], `repository.ts:68-80` [S], `api/assistant/chat.ts:64-86` | missing-throw + flattened-response | critical | `recordUsage` po płatnym wywołaniu rzuca → cała tura przepada (także szkice utworzone w poprzednich iteracjach), użytkownik dostaje 500, koszt nie jest zapisany. Przy trwałej przyczynie (RLS, schemat, NaN `costUsd`) każde wywołanie kosztuje i zapisuje 0 — limit $9 przestaje działać bez śladu. `costThisMonth` zawodzi „zamknięte” (rzuca → 500; wydatki nie przechodzą), ale też bez loga aplikacji. | try/catch + log `{model, usage, cost, userId}`, kontynuować turę; ostrzeżenie przy ~80% limitu. |
| C4 | `chat.ts:179-188`, `useAssistantChat.ts:98-121` | flattened-response + swallowed | high | Błąd w 2./3. iteracji gubi szkice z wcześniejszych (tablica lokalna, [S]); klient wczytuje szkice tylko przy montowaniu, więc znikają do przeładowania; ponowienie tworzy duplikaty. Responder nie ma powiązania. | Zwracać wynik częściowy z flagą błędu; logować `{userId, draftIds}`. |
| C5 | `drafts.ts:107-115`, `api/assistant/drafts/index.ts:22-25`, `repository.ts:38-49` | coverage-gap + swallowed | high | Śmierć Workera w trakcie zatwierdzania zostawia szkic w `applying`; jedyna detekcja to sweep przy `GET /api/assistant/drafts`, niezależnie nielogowany, per-użytkownik (RLS). Szkic może wisieć wiecznie; po przetworzeniu karta „failed” pojawia się raz i znika. | Logować każdy wygaszony szkic `{id, userId, action, ageMs}`; sweep poza żądaniem użytkownika. |
| C6 | `drafts.ts:94-98` [S] | missing-throw + flattened-response | high | Druga transakcja (`applying → applied`) zawodzi **po** wykonaniu akcji (dane już zapisane): rzuca Error z samym id szkicu → 500; karta zostaje „pending”, ponowienie daje 409 „już rozpatrzony” dla zapisanego przepisu; możliwe duplikaty. | Log `{draftId, action, userId, outcome}` przed drugą transakcją; łapać błąd i zapisywać wynik. |
| C7 | `drafts.ts:75-81` [S] | swallowed + identity-lost + flattened-response | high | Nieudana akcja → wiersz `failed` z samym `error.message`, HTTP 200; wrapper nie loguje. Trzy akcje logują po swojemu (`add-recipe.ts:271`, `add-meal-to-plan.ts:395`, `create-shopping-list.ts:231`) bez id szkicu/użytkownika; ścieżki poza `try` (`add-meal-to-plan.ts:377`, `add-recipe.ts:264`) lądują jako surowy tekst/ZodError JSON. | Log w `runAction` `{draftId, action, userId, cause}`; zapisywać krótki kod błędu. |
| C8 | `drafts.ts:66-74` [S] | swallowed + identity-lost | high | Nieznana akcja i niepoprawny payload po zatwierdzeniu → `failed` bez logu; zodowe `issues` gubione. To dokładnie sygnał skew po wdrożeniu (szkic z starej wersji). Masowa awaria po deployu = same 200. | Log issues + id; traktować jako error. |
| C9 | `chat.ts:80-91,105` | swallowed + missing-throw | high | Błędy narzędzi oddawane modelowi jako `is_error` (uciętе wywołanie, nieznane narzędzie, niepoprawne wejście — w tym `add_recipe` z linku) są nielogowane; model przeprasza lub próbuje ponownie, paląc płatne wywołania do limitu 4. `createDraft` (`:105`) poza `try`. Wskaźnik porażek walidacji jest niemierzalny. | Log `{tool, reason, zodPaths, userId}` na każdy `tool_result` z błędem. |
| C10 | `chat.ts:95-103,148-158` | missing-context | medium | Istniejące `console.error` („Failed to summarize…”, „Read tool … failed”) niosą tylko surowy błąd; brak użytkownika/tury/modelu; 200 dla użytkownika. | Logger z kontekstem żądania. |
| C11 | `api/assistant/chat.ts:60-62`, `pricing.ts:4,27-29` | flattened-response | medium | `budget_exhausted` 429 (globalny limit $9 dla wszystkich) bez logu i bez ostrzeżenia przed progiem — jeden użytkownik może zablokować wszystkich. | Log kosztu i limitu przy każdym 429; ostrzeżenie ~80%. |
| C12 | `api/assistant/chat.ts:53-56`; `useAssistantChat.ts:22,84` | flattened-response | medium | `invalid_request` 400 gubi powód z zod; błąd 400 od dostawcy (zepsuta historia, pusta `content`) → `AnthropicError` → „spróbuj ponownie” mimo że rozmowa nigdy nie zadziała. | Log issues; mapować 400 dostawcy na `invalid_request` z logiem. |
| C13 | `api/assistant/chat.ts:64`, `gateway.ts:36-45` | identity-lost + missing-context | medium | `new Anthropic(...)` z domyślnymi `maxRetries`/timeoutem; ponowienia na 429/5xx niewidoczne (opóźnienie i koszt rosną bez śladu); `gateway.name/model` nie trafia do logów ani `ai_usage`. | Jawny timeout/`maxRetries`; log bramki i modelu przy błędach. |
| C14 | `useAssistantChat.ts:158-160` | swallowed | medium | Gołe `catch {}` w `send` → „Brak połączenia z serwerem” także dla błędu parsowania JSON, urwanej odpowiedzi i błędu w `mergeDrafts`. | Rozróżnić fetch od błędów runtime; raportować. |
| C15 | `useAssistantChat.ts:79-86,140-143,194-201` | flattened-response | medium | Status HTTP nigdzie nie czytany; `readErrorCode` sprowadza nie-JSON do `unknown`; 409 `not_pending` zawsze „już rozpatrzony” i blokuje kartę, także dla rozbitego/`applying` szkicu. | Zwracać aktualny status w 409. |
| C16 | `useAssistantChat.ts:111-113`, `ChatAssistant.tsx:118` | swallowed | low | `loadDrafts` gubi błąd; `GET /api/assistant/drafts` może paść w `expireStaleApplying` z nielogowanym 500; brak ErrorBoundary. | Raportowanie klienta (P8). |
| C17 | `pricing.ts:6-12`, `repository.ts:68-80` | missing-context | low | Stała cena Haiku dla każdej bramki; rozjazd modelu zwracanego przez bramkę nie jest wykrywany; brak linii kosztu na wywołanie. | Ostrzegać, gdy `response.model` ≠ `deps.model`. |
| C18 | `chat.ts:97-98`, `add-meal-to-plan.ts:235`, `create-shopping-list.ts:186-199` | missing-context | low | `DraftRejectedError`/`ReadToolError` celowo nielogowane (uzasadnione), ale brak liczników — jakość asystenta niemierzalna. | Linia na odrzucenie (info). |
| C19 | `drafts/[id]/approve.ts:26-37`, `reject.ts:24-28` | missing-context | low | Brak logu na decyzję; „czy zatwierdzenie użytkownika X się wykonało?” wymaga czytania bazy. | Linia `{route, userId, draftId, action, resultStatus}`. |

### Przepis z linku (R)

(C1–C9 dotyczą też tego przepływu — nie liczone ponownie.)

| # | Lokalizacja | Kategoria | Waga | Co dzieje się na produkcji | Kierunek poprawki |
|---|---|---|---|---|---|
| R1 | `services/page-fetch.ts:208-216` | identity-lost + swallowed | high | Wszystko poza `PageFetchError` (sieć, DNS, TLS, reset strumienia w `readBody`, odmowa `global_fetch_strictly_public` z `wrangler.jsonc:9`, a nawet błąd programisty) → „Nie udało się połączyć ze stroną.”; model mówi „strona nie działa”. Brak hosta, fazy, `error.name`. Wskutek tego gałąź `console.error` w `runReadTool` nigdy nie wykonuje się dla błędów fetch. | Log host, faza (connect/redirect/body), `error.name`/cause. |
| R2 | `page-fetch.ts:195-198`, `statusMessage:65-73` | missing-context + noise | high | Status HTTP zdalnej strony trafia tylko do modelu jako tekst; nigdy do logu — 429/5xx/403/404 niepoliczalne, niepowiązane z hostem. Przy późniejszym logowaniu blokady botów (UA ogłasza bota) to oczekiwany wolumen. | Log info `{host, status}` jako metryka, nie poziom error. |
| R3 | `page-fetch.ts:51-56,178-193`, `page-url.ts:25-53` | missing-context | high | Odrzucenia przez strażnika SSRF (IP, localhost, `.internal`, port, dane logowania, redirect na zablokowany cel) wracają jako tekst, bez logu: sondowanie adresów wewnętrznych nieodróżnialne od literówki. | Log reguły, hosta i hosta celu redirectu. |
| R4 | `chat.ts:81-83,141-143`, `MAX_TOKENS:21` | swallowed + flattened-response | high | Ucięte wywołanie `add_recipe` (długi przepis w 4096 tokenach) → model dostaje „ucięta” i użytkownik widzi tylko to, co model powie dalej. Prawdopodobnie powtarzalne dla przepisów z linków; nielogowane i niepoliczone. | Log `stop_reason=max_tokens` z nazwą narzędzia i tokenami wyjścia. |
| R5 | `read-recipe-page.ts:57-58` | swallowed | medium | Adres spoza `memberUrls` → „Ten adres nie został podany…”; to zarazem sygnał prompt-injection i źródło fałszywych alarmów (model przepisał URL, `URL.href` się różni); niezalogowane. | Log hosta (bez query) odmowy. |
| R6 | `read-recipe-page.ts:79-89` | flattened-response + identity-lost | medium | Komentarz mówi, że jedyny inny błąd to „za mało tekstu”, ale kod zamienia każdy `Error` (np. TypeError) w `ReadToolError(error.message)`; błąd programisty idzie surowy do modelu, bez logu. | Dedykowana klasa błędu dla „za mało tekstu”; reszta do gałęzi logującej. |
| R7 | `services/recipe-page.ts:280-295,493-495` | swallowed | medium | Niepoprawny JSON-LD (`continue` w `:287`), Recipe bez nazwy/składników, ucięte 600 KB — ciche przejście na ścieżkę tekstową; użytkownik: „Strona nie zawiera czytelnej treści” (może być fałszywe). | Licznik bloków sparsowanych/odrzuconych + host + `truncated`. |
| R8 | `recipe-page.ts:19-32,159-200,474-491` | swallowed | medium | Ciche przycięcie danych (max 60 składników, 40 kroków, 500/1000 znaków, 20 przepisów); `page.truncated` wspomniane modelowi tylko na ścieżce tekstowej. Przepis z 61 składnikami wygląda na kompletny, użytkownik zatwierdza niepełny. | Informować model i log o każdym przycięciu. |
| R9 | `api/recipes/[id].ts:60-90` | flattened-response (częściowy sukces) | medium | Gałąź usuwania zdjęcia działa po zatwierdzeniu `saveRecipe`; porażka `setRecipePhotoPath(null)` → 500 `save_failed`, a zmiany są już zapisane; log bez id przepisu/użytkownika. | 200 z ostrzeżeniem jak przy uploadzie; logować ids. |
| R10 | `recipes-repository.ts:208-210,244-246`, `recipe-request.ts:118-125` | swallowed + flattened-response | medium | `findUnknownIngredientLine` zwraca `null` przy błędzie DB → użytkownik dostaje `400 validation` („Nie ma takiego składnika”), czyli awaria Supabase jako błąd danych; nic nie zalogowane. | Logować błąd lookupu; 500, gdy nie da się wskazać linii. |
| R11 | `recipe-request.ts:139-154`, `recipes-repository.ts:285-307` | missing-context | medium | Awaria zdjęcia zostawia zapisany przepis; klient dostaje 201 z `warning`, widocznym tylko w `?warning=`; log „Recipe photo upload failed” bez id użytkownika/przepisu/ścieżki/rozmiaru/MIME; kod `statusCode` Storage gubiony. | Log ids, ścieżki, rozmiaru, typu; zachować status Storage. |
| R12 | `recipes-repository.ts:293-308`, `[id].ts:79,89,124` | missing-context | medium | Nieudane `removeRecipePhotos` loguje tylko `error.message`, bez ścieżek i id. Po DELETE wiersz DB znika, więc osierocony obiekt (`<userId>/<recipeId>/<uuid>`) jest nie do odnalezienia. | Log listy ścieżek, użytkownika, przepisu, statusu Storage. |
| R13 | `recipes-repository.ts:327-331`, `recipes/[id].astro:21-28` | swallowed | low | Błędny wpis `createSignedUrls` jest pomijany (zdjęcie znika), całkowita awaria podpisywania wywala całą stronę przepisu mimo że przepis się załadował. | Traktować jako degradację, logować ścieżki. |

### Infrastruktura / wspólny kod (P)

| # | Lokalizacja | Kategoria | Waga | Co dzieje się na produkcji | Kierunek poprawki |
|---|---|---|---|---|---|
| P1 | 10 stron: `dashboard.astro:26-41`, `recipes/index.astro:31-35`, `recipes/[id].astro:29-33`, `recipes/[id]/edit.astro:34-38`, `recipes/new.astro:20-24`, `plan/[date].astro:26-30`, `plan/[date]/add.astro:26-30`, `shopping/index.astro:16-20`, `shopping/new.astro:33-37`, `settings.astro:21-25` [S: żadna z 4 sprawdzonych nie ustawia `response.status`] | flattened-response | high | Nieudane ładowanie → karta błędu z **HTTP 200**; log `console.error(error)` istnieje, ale dla każdego alertu opartego na statusie/wyniku to zdrowe żądanie. | `Astro.response.status = 500/503` w gałęzi błędu. |
| P2 | repo-wide, 30 `console.error` (np. `plan/meals/index.ts:54`) | identity-lost + missing-context | high | Żadna linia nie niesie trasy, użytkownika, id żądania, wersji, środowiska; powiązanych błędów jednego żądania/użytkownika nie da się skorelować; prod vs preview nierozróżnialne. | Mały współdzielony logger (trasa, userId, `cf-ray`, `version_metadata`). |
| P3 | `api/preferences.ts:38-42` [S] | swallowed | high | Nieudany zapis celu: gołe `catch {}` → 302 „Nie udało się zapisać celu”, **nic zalogowane**; błąd DB/RLS/constraint nie do zdiagnozowania. | Związać błąd i zalogować jak w `plan/meals/index.ts:49-55`. |
| P4 | `*-repository.ts`, `ingredient-catalog.ts`, `assistant/repository.ts` — 39 `throw new Error(\`…${error.message}\`)` (44 w repo) [S: liczby przeliczone] | identity-lost | high | `code`/`details`/`hint`/status PostgrestError gubione, brak `cause`; RLS 42501 vs unique 23505 vs timeout nierozróżnialne. Dokumentacja postgrest-js nazywa to anty-wzorcem. | Jeden helper `throw new Error(msg, { cause: error })` / `DbError` z `code`. |
| P5 | `lib/supabase.ts:8-10`, ~14 gałęzi `supabase === null`, wszystkie `not_configured` 503 | missing-throw | medium | Brak `SUPABASE_URL/KEY` → cichy redirect lub 503 bez logu; widoczny tylko baner dla użytkownika (zob. A8). | Log raz na cold start i przy każdym 503. |
| P6 | brak `src/pages/500.astro`; `astro/.../routing/handler.js:189,205` [S] | coverage-gap | medium | Nieobsłużony wyjątek → 500 z pustą treścią; stos jako jeden string, `cause` pominięte, brak trasy/użytkownika. | `500.astro`; wrapper najwyższego poziomu logujący `cause`. |
| P7 | 11 `console.error(error)` bez komunikatu (`dashboard.astro:32,38`, `settings.astro:23`, `recipes/index.astro:33`, …) | missing-context | medium | Linia logu to tylko obiekt błędu; nie wiadomo, które ładowanie padło. | Dodać komunikat i trasę. |
| P8 | brak ErrorBoundary / `onerror` / `unhandledrejection`; catch w `useAssistantChat.ts:111,158,202`, `useShoppingChecklist.ts:43`, `useRecipeForm.ts:226`, `DeleteRecipeButton.tsx:37` | coverage-gap + swallowed | medium | Błąd renderu/hydratacji wyspy odmontowuje ją bez śladu; błędy sieci, 401, 429, 503 widzi tylko użytkownik. | ErrorBoundary na wyspę + globalne handlery + mały endpoint raportujący (`sendBeacon`). |
| P9 | `astro/.../render/astro/render.js` (`renderStreamToAsyncIterable`) | coverage-gap | low | Błąd po pierwszym chunku niezalogowany (Astro nie ma ścieżki jak adapter Node). Ekspozycja mała, bo wszystkie ładowania są we frontmatter. Skutek w workerd **[L]**. | Zachować ładowanie we frontmatter. |
| P10 | `RecipeForm.tsx:74` + `useRecipeForm.ts submit()` | swallowed | low | `void form.submit()`; `buildRecipePayload`/`validateRecipeForm` przed `try` → nieobsłużone odrzucenie tylko w konsoli przeglądarki. | Przenieść do `try`. |
| P11 | `wrangler.jsonc`, `ci.yml`, `package.json:9` | config | low | Brak `version_metadata`/tagów/env; ręczny `wrangler deploy`; logów nie da się przypisać do wydania. | Dodać `version_metadata` i id builda. |

## 6. Zalecana kolejność poprawek

Kolejność wg usuniętej „ślepoty” na jednostkę wysiłku; poprawki o szerokim zasięgu przed lokalnymi.

1. **Współdzielony logger + kontekst żądania** (`src/lib/log.ts`; trasa, `userId`, `cf-ray`/id żądania, `version_metadata`; strukturalny JSON z jawnym `{message, stack, cause, code}` zamiast polegania na serializacji `Error`). Zamyka P2, P7, C10, C19, A17 i daje punkt zaczepienia dla wszystkich poniższych. *Ograniczenie prywatności:* logować `userId`, hash e-maila, nazwy akcji, ścieżki Zod; nigdy wartości z formularzy, treści przepisów ani pełnych payloadów.
2. **Helper zachowujący przyczynę w repozytoriach** (`throw new Error(msg, { cause })` lub `DbError` z `code/details/hint`) i logowanie `cause` w `runAction`. Zamyka P4, C7 (część), R10 (część) w jednym przejściu po 39 miejscach.
3. **Obserwowalność tury AI:** log błędu dostawcy przed mapowaniem na 502 (C1), podsumowanie tury z `stop_reason` (C2), `recordUsage` w `try/catch` z logiem (C3), log `runAction`/nieznanej akcji/payloadu (C7, C8), log sweepu `applying` (C5), próg 80% budżetu (C11). Zamyka 3 z 5 ustaleń critical.
4. **Middleware: stan trójwartościowy** (`ok` / `no-session` / `auth-unavailable` / `not-configured`), log przy awarii, 503 zamiast cichego 302/401, filtr `AuthSessionMissingError` (A14). Zamyka A1, A2, A3, A8, P5, P6 (część).
5. **Wynik widoczny w HTTP:** `Astro.response.status = 500/503` w 10 stronach (P1), pole `outcome` w logu dla 303 `save_failed` (S1), nie-2xx lub jawny znacznik dla nieudanego szkicu (C7).
6. **Logowanie przepływu auth** (A4, A6, A5): `status`/`code` bez PII, stałe komunikaty w URL.
7. **Zdarzenia narzędzia czytania stron** (R1–R3, R5, R7): host, faza, status, reguła SSRF; **poziom info** dla 403/404/blokad botów, żeby nie zalać logów (R2).
8. **Reporter klienta** (P8, S3, C14–C16): ErrorBoundary na wyspę, `window.onerror`/`unhandledrejection`, `sendBeacon` do prostego `/api/client-log`.
9. **Luki biznesowe:** S4 (pusta lista zastępująca istniejącą), S2 (strona `/shopping/new` wywracana przez zepsutą listę), S5 (zdarzenie `shopping_list.created` z liczbą luk), R8 (ciche przycięcie przepisu).
10. **Tożsamość wydania** (P11) — tanio, daje możliwość porównania „przed/po” deployu.

*Poza repozytorium (nie jest ustaleniem):* po kroku 1 można założyć alert/zapytanie w Workers Logs na `level:error` — reguły alertów i retencję trzeba potwierdzić w panelu.

## 7. Zmiany od ostatniego audytu

Pominięto (pierwsze uruchomienie).

## 8. Metoda i ograniczenia

- **Agenci:** 5 podagentów tylko do odczytu (4 obszary + infrastruktura kodowa), równolegle; model przechwytywania i objaw (brak) przekazane w briefach.
- **Weryfikacja ręczna (Krok 5), potwierdzone w kodzie:** `chat.ts:81-85` (502 bez logu); `recordUsage`/`costThisMonth` rzucają bez przechwycenia, a szkice z wcześniejszych iteracji giną (`chat.ts:105,188`, `repository.ts:68-90`); pętla kończy się po limicie/odmowie/obcięciu bez sygnału; `shopping-list-repository.ts:77-80` sprawdza tylko `entries.length`; `shopping-list/index.ts:55-63` 303 w obu przypadkach; `preferences.ts:40` gołe `catch {}`; `drafts.ts:66-98` brak logu; `astro/.../routing/handler.js:189,205` loguje `err.stack || err.message || String(err)`; 4 strony SSR nie ustawiają `response.status` przy błędzie.
- **Korekty liczb po własnym przeliczeniu (vs. raport audytora):** spłaszczone `throw` = 44 (nie 48), z czego 39 w repozytoriach; gołe `catch {` = 22 (nie 20); `console.error` = 30; `cause` = 5 miejsc.
- **Obniżone/oznaczone jako niezweryfikowane:** A6 (puste `identities` przy potwierdzeniu e-mail), A7 (zachowanie `signOut`), A13 (wyścig odświeżania tokenu) — z wiedzy o bibliotece, nie z `node_modules`; P9 oraz kształt `Error` w UI Workers Logs — niedostępne offline. Uwaga audytora R: „dwie wiadomości użytkownika z rzędu po osiągnięciu limitu tury” nie sprawdzona i nie włączona do ustaleń.
- **Zasada dla ustaleń dot. konfiguracji:** brak trackera potraktowany jako fakt modelu przechwytywania, nie ustalenie; reguły alertów, retencja, przekazywanie logów, sondy uptime i panele są po stronie platformy (założenia w §2).
- **Dowód runtime:** nie uruchamiano (użytkownik wybrał analizę statyczną). Wszystkie wiersze w §3 są oznaczone jako statyczne. Brak harnessu sond; aby uzyskać dowód przed/po, uruchom ponownie z `--runtime` (wymaga Dockera, lokalnego Supabase i `wrangler dev` na buildzie produkcyjnym).
- **Nie objęto:** plan dnia / dashboard jako osobne przepływy (tylko jako infrastruktura), `scripts/`, testy, panel Cloudflare, Supabase po stronie projektu.
