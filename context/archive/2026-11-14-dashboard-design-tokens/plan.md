# Dashboard na tokenach shadcn — Implementation Plan

## Overview

Przenosimy widok `/dashboard` z literalnych klas palety Tailwind na istniejące tokeny shadcn (`src/styles/global.css`) i współdzielone komponenty (`buttonVariants`, nowy `Card`). Kosmiczny wygląd zostaje, ale jako motyw ciemny na warstwie tokenów. Przy okazji naprawiamy punkt wejścia (logowanie trafia na dashboard, nie na stronę startera), język widoku i brakujący stan błędu. Zmianę zamyka strona kitchen-sink jako bramka wizualna oraz reguła i kontrola, które trzymają kolejne widoki przy tokenach.

Wariant kontraktu (`/10x-ui`): **świeży starter z martwym plikiem tokenów** — nie wybieramy nowego motywu, tylko sprawiamy, że widok czyta tokeny, które już są.

## Current State Analysis

Na podstawie `context/changes/dashboard-design-tokens/research.md` (sekcja `## Charges`):

- Potok tokenów jest poprawny: wartości w `:root` (`src/styles/global.css:6-39`) i `.dark` (`:41-74`), publikowane przez `@theme inline` (`:76-111`). Żaden plik widoku nie używa klasy tokenu (0 trafień w 15 sprawdzonych plikach). Nic nie ustawia klasy `dark`, więc `.dark` jest martwe.
- `bg-cosmic` (`global.css:113-115`) to trzy wartości hex, użyte w 7 korzeniach stron; `#0a0e1a` jest powtórzony jako `bg-[#0a0e1a]` w `ChatAssistant.tsx:66,139`.
- `dashboard.astro` ma 13 linii z literałami (C1), trzy ręcznie zbudowane przyciski o różnych wysokościach bez focus-visible i dwie ręczne karty (C2), tekst startera i mieszany język (C3b), `lang="en"` w `Layout.astro:14`.
- Logowanie przekierowuje na `/` (`src/pages/api/auth/signin.ts:19`), czyli na stronę startera (C3a). Smoke porównuje lokalizację dokładnie (`scripts/smoke.mjs:52-55,67-69`).
- `getTargetForDate` rzuca przy błędzie Supabase (`daily-targets-repository.ts:29-30`), a `dashboard.astro:10` go nie łapie (C5). Gałąź „Supabase nieskonfigurowany” jest nieosiągalna — middleware przekierowuje wcześniej (`src/middleware.ts:9-23`).
- Brak Playwright i narzędzi do zrzutów; jest husky + lint-staged (`package.json:63-70`) i CI z krokiem `npm run lint` (`.github/workflows/ci.yml:20`).

## Desired End State

Po zalogowaniu członek rodziny trafia od razu na `/dashboard` po polsku: nagłówek, e-mail, karta „Dzienny cel” z celem / pustym stanem / komunikatem błędu, główny przycisk „Asystent” i „Wyloguj się” — wszystko z tokenów (`bg-card`, `text-muted-foreground`, `bg-primary`, `ring`) i z `Card` + `buttonVariants`. Kosmiczne tło pochodzi z tokenów `.dark`. Skan wartości zakodowanych na sztywno na plikach widoku daje 0 trafień i pilnuje tego `npm run lint:ui` (pre-commit + CI). Strona `/dev/kitchen-sink` (tylko `npm run dev`) pokazuje widok we wszystkich stanach. `CLAUDE.md` mówi kolejnemu agentowi, gdzie są tokeny i komponenty.

Weryfikacja: kryteria sukcesu faz 1–5 oraz macierz 7 stanów w fazie 4.

### Key Discoveries:

- `buttonVariants` jest eksportowany z `src/components/ui/button.tsx:50` (czysta funkcja `cva`); strony `.astro` już importują z modułów `.tsx` (`src/pages/chat.astro:3`).
- Wariant `outline` ma klasy `dark:bg-input/30 dark:border-input dark:hover:bg-input/50` (`button.tsx:16`). Po włączeniu `class="dark"` zaczną działać w `ChatAssistant.tsx:73-82` i `DraftCard.tsx:72-83`, wygrywając z literalnym `bg-white/10` — stąd dobór `.dark --input`.
- Przyciski `default` z nadpisaniem `bg-purple-600` (`SubmitButton.tsx:18`, `ChatAssistant.tsx:160`, `DraftCard.tsx:67`) zachowują wygląd (tailwind-merge zastępuje `bg-primary`), ale dostaną fioletowy pierścień fokusu z `--ring`.
- Wartości Tailwind (`node_modules/tailwindcss/theme.css:169-172`): `purple-400` = `oklch(71.4% 0.203 305.504)`, `purple-600` = `oklch(55.8% 0.288 302.321)`; `blue-100` = `oklch(93.2% 0.032 255.585)` (`:131`). Hex tła: `#0a0e1a` ≈ `oklch(0.166 0.026 269.4)`, `#0f1529` ≈ `oklch(0.201 0.041 269.8)`.
- Kontrakt treści karty celu z `context/archive/2026-11-11-daily-targets-preferences/plan.md:162` („Cel: <kcal> kcal · <n> posiłki/posiłków”, „Zmień”, „Nie ustawiono dziennego celu”, „Ustaw cel”, link „Asystent”) obowiązuje dalej.

## What We're NOT Doing

- Nie restylujemy `/settings`, `/chat`, stron auth ani `Welcome.astro` — zostają na literałach (osobne zmiany; reguła z fazy 5 obejmie je, gdy zostaną dotknięte).
- Nie przekierowujemy zalogowanych z `/` na dashboard (decyzja planu; strona startowa to osobna zmiana). Wylogowanie nadal prowadzi na `/`.
- Nie dodajemy nawigacji/Topbara na dashboard (C3d — **deferred**: zmiana layoutu, nie tokenów).
- Nie zmieniamy `Banner.astro` (C4 — **deferred**: baner błędu konfiguracji wspólny dla wszystkich stron, poza ścieżką dashboardu).
- Nie poprawiamy nadpisań palety w `ChatAssistant.tsx` / `DraftCard.tsx` ani `bg-[#0a0e1a]` (deferred do zmiany `/chat`).
- Nie dodajemy przełącznika motywu ani wartości jasnego `:root` — aplikacja jest tylko ciemna.
- Nie zmieniamy domyślnego `title` w `Layout.astro` (dotyczy strony startowej).
- Nie instalujemy Playwright ani nowej zależności lint.

## Implementation Approach

Kolejność z routera `/10x-ui`: **środowisko/biblioteka → wartości tokenów → jeden widok → stany**, na końcu zabezpieczenie. Faza 1 udowadnia, że `Card` i `buttonVariants` renderują się z `.astro`, zanim cokolwiek od nich zależy. Faza 2 zmienia wyłącznie warstwę tokenów — strony na literałach mają wyglądać tak samo, co jest testem regresji. Faza 3 przebudowuje widok jako komponent prezentacyjny sterowany propsami, dzięki czemu faza 4 może pokazać wszystkie stany na kitchen-sink bez bazy danych. Faza 5 utrwala kontrakt.

## Critical Implementation Details

- **Tokeny tylko w `:root` / `.dark`.** Nowe wartości idą do `.dark` (i odpowiednik do `:root`, jeśli token jest nowy), nigdy jako surowy kolor w `@theme inline` — inaczej `.dark` przestanie działać.
- **Zrzuty „przed”** siedmiu stron z `bg-cosmic` trzeba zrobić z produkcji (`https://meal-mate.tymekito-dev.workers.dev/`) przed fazą 2; to jedyna baza porównania, bo repo nie ma testów zrzutów.

## Phase 1: Biblioteka i środowisko

### Overview

Dodajemy `Card` ścieżką shadcn, prop `lang` w `Layout` i szkielet strony kitchen-sink, który dowodzi, że `Card` (React bez hydracji) i `buttonVariants` działają w `.astro`.

### Changes Required:

#### 1. Komponent Card

**File**: `src/components/ui/card.tsx` (nowy, z `npx shadcn@latest add card`)

**Intent**: Dostarczyć współdzielony komponent karty zamiast ręcznych `div`ów z dashboardu.

**Contract**: Plik wygenerowany przez CLI shadcn wg `components.json` (styl new-york); bez ręcznych zmian klas. Eksporty `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` (te, które generuje CLI). Nie uruchamiać `shadcn init`.

#### 2. Język dokumentu w Layout

**File**: `src/layouts/Layout.astro`

**Intent**: Pozwolić stronie zadeklarować język, żeby polskie widoki nie były czytane regułami angielskimi.

**Contract**: `interface Props { title?: string; lang?: "pl" | "en" }`, domyślnie `"en"` (strony auth i startowa bez zmian); `<html lang={lang}>`.

#### 3. Szkielet kitchen-sink (tylko dev)

**File**: `src/pages/dev/kitchen-sink.astro` (nowy)

**Intent**: Strona bramki wizualnej, dostępna wyłącznie w `npm run dev`; w tej fazie renderuje jeden `Card` i link z `buttonVariants()` jako dowód działania.

**Contract**: Na początku frontmatter: gdy `!import.meta.env.DEV` → `return new Response(null, { status: 404 })`. Używa `Layout` z `lang="pl"`. `Card` bez dyrektywy `client:*`. Zero literalnych kolorów (te same zasady co widok).

### Success Criteria:

#### Automated Verification:

- `npm run lint` przechodzi
- `npx astro check` przechodzi
- `npm run build` przechodzi
- `npm test` przechodzi

#### Manual Verification:

- `npm run dev` → `/dev/kitchen-sink` renderuje kartę i link-przycisk ze stylami wariantu (`bg-primary`, `rounded-md`, pierścień fokusu przy Tab)
- `npm run preview` (build) → `/dev/kitchen-sink` zwraca 404

**Implementation Note**: Po fazie i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 2: Wartości tokenów

### Overview

Włączamy motyw ciemny i przenosimy wartości kosmicznego wyglądu do `.dark`, w tym tło `bg-cosmic`. Strony na literałach mają wyglądać jak przed zmianą.

### Changes Required:

#### 1. Plik wartości w folderze zmiany

**File**: `context/changes/dashboard-design-tokens/theme-values.md` (nowy)

**Intent**: Zapisać surowe wartości i ich źródło w repo, żeby kolejna sesja ich nie wymyślała.

**Contract**: Tabela: token → wartość `.dark` → źródło (np. „Tailwind `purple-600`, `node_modules/tailwindcss/theme.css:172`”, „hex `#0a0e1a` z dawnego `bg-cosmic`”) → wynik kontrastu (z fazy 4). Wartości startowe:

| Token | Wartość startowa `.dark` | Źródło |
| --- | --- | --- |
| `--background` | `oklch(0.166 0.026 269.4)` | `#0a0e1a` (dawne `bg-cosmic`) |
| `--background-accent` (nowy) | `oklch(0.201 0.041 269.8)` | `#0f1529` (środkowy stop `bg-cosmic`) |
| `--card` | `oklch(1 0 0 / 8%)` | szklana karta ≈ `bg-white/5`–`/10` |
| `--card-foreground`, `--foreground` | `oklch(0.985 0 0)` | bez zmian |
| `--primary` | `oklch(0.558 0.288 302.321)` | `purple-600` |
| `--primary-foreground` | `oklch(0.985 0 0)` | biały tekst na CTA |
| `--muted-foreground` | `oklch(0.932 0.032 255.585 / 75%)` | ≈ `text-blue-100/80` |
| `--ring` | `oklch(0.714 0.203 305.504)` | `purple-400` |
| `--input` | `oklch(1 0 0 / 20%)` | ≈ `border-white/20` w przyciskach outline na `/chat` |
| `--border` | bez zmian (`oklch(1 0 0 / 10%)`) | ≈ `border-white/10` |

Wartości mogą się przesunąć po kontroli kontrastu w fazie 4; plik zawiera wartość końcową.

#### 2. Tokeny i tło

**File**: `src/styles/global.css`

**Intent**: `.dark` przechowuje wartości kosmicznego motywu; `bg-cosmic` buduje gradient z tokenów zamiast hex.

**Contract**: Wartości z tabeli w bloku `.dark`; nowy `--background-accent` zdefiniowany w `.dark` i w `:root` (w `:root` równy `var(--background)`); komentarz nad `.dark` wskazujący `context/changes/dashboard-design-tokens/theme-values.md`. `@utility bg-cosmic` = gradient `to bottom` przez `var(--background)`, `var(--background-accent)`, `var(--background)`. `@theme inline` bez surowych kolorów.

#### 3. Motyw ciemny na dokumencie

**File**: `src/layouts/Layout.astro`

**Intent**: Aktywować `.dark` dla całej aplikacji (decyzja: tylko ciemny motyw).

**Contract**: `<html lang={lang} class="dark">`.

### Success Criteria:

#### Automated Verification:

- `npm run lint` przechodzi
- `npx astro check` przechodzi
- `npm run build` przechodzi
- `grep -nE '#[0-9a-fA-F]{3,8}' src/styles/global.css` nie zwraca trafień w `@utility bg-cosmic`

#### Manual Verification:

- Zrzuty „przed” 7 stron z `bg-cosmic` (`/`, `/auth/signin`, `/auth/signup`, `/auth/confirm-email`, `/dashboard`, `/settings`, `/chat`) zrobione z produkcji przed zmianą
- Po zmianie te strony wyglądają tak samo jak na zrzutach „przed” (tło, karty, teksty)
- Na `/chat` przyciski „Nowa rozmowa” i „Odrzuć” (outline) wyglądają jak wcześniej (dopuszczalna minimalna różnica tła)
- Tab na `/auth/signin` pokazuje fioletowy pierścień fokusu na przycisku wysyłki

**Implementation Note**: Po fazie i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 3: Widok dashboardu

### Overview

Przebudowujemy dashboard jako komponent prezentacyjny z tokenów i komponentów repo, z polskim tekstem, oraz kierujemy logowanie na dashboard.

### Changes Required:

#### 1. Komponent prezentacyjny

**File**: `src/components/dashboard/DashboardView.astro` (nowy)

**Intent**: Widok bez dostępu do danych, sterowany propsami — żeby strona i kitchen-sink renderowały ten sam markup.

**Contract**:

```ts
interface Props {
  email: string | null;
  target:
    | { kind: "set"; kcalTarget: number; mealsPerDay: number }
    | { kind: "empty" }
    | { kind: "error" };
}
```

Struktura i treść (po polsku):
- nagłówek `h1` „Twój dzień” (`text-foreground`, bez gradientu), pod nim „Zalogowano jako {email}” (`text-muted-foreground`);
- `Card` „Dzienny cel”:
  - `set` → „Cel: {kcal} kcal · {n} {mealsNoun(n)}” + „Zmień” jako `buttonVariants({ variant: "outline", size: "sm" })` do `/settings`;
  - `empty` → „Nie ustawiono dziennego celu” + „Ustaw cel” jako `buttonVariants({ variant: "outline" })` do `/settings`;
  - `error` → patrz faza 4 (w tej fazie może renderować tymczasowo ten sam komunikat co faza 4);
- „Asystent” jako `buttonVariants({ size: "lg" })` do `/chat`;
- formularz `POST /api/auth/signout` z przyciskiem „Wyloguj się” (`buttonVariants({ variant: "ghost" })`).

Tylko klasy tokenów i układu (odstępy, flex, `backdrop-blur-xl` dozwolone); zero klas palety, wartości hex/rgb/oklch i wartości arbitralnych `-[Npx]`. Wszystkie kontrolki min. 44 px wysokości dotykowej na mobile (np. `size: "lg"` / `h-11` przez skalę Tailwind, nie `-[44px]`). Bez „This page is only for authenticated users.”

#### 2. Strona jako loader danych

**File**: `src/pages/dashboard.astro`

**Intent**: Strona tylko pobiera dane i mapuje je na props widoku, łapiąc błąd zapytania.

**Contract**: `Layout` z `title="Twój dzień · MealMate"` i `lang="pl"`; wrapper `bg-cosmic flex min-h-dvh items-center justify-center p-4`; `getTargetForDate` w `try/catch` → `set` / `empty`, wyjątek → `console.error` + `{ kind: "error" }`; `supabase === null` → `{ kind: "error" }` (gałąź nieosiągalna przez middleware, utrzymana dla typów).

#### 3. Przekierowanie po logowaniu

**File**: `src/pages/api/auth/signin.ts`, `scripts/smoke.mjs`

**Intent**: Po zalogowaniu użytkownik ląduje na dashboardzie, nie na stronie startera (C3a).

**Contract**: Sukces → `context.redirect("/dashboard")`. Krok smoke „signin accepts correct password” oczekuje `location: "/dashboard"`. Wylogowanie (`signout.ts:9`) i jego krok smoke bez zmian.

### Success Criteria:

#### Automated Verification:

- `npm run lint` przechodzi
- `npx astro check` przechodzi
- `npm test` przechodzi
- `npm run build` przechodzi
- Skan wartości zakodowanych na sztywno (regex z `/10x-ui`) na `src/components/dashboard/DashboardView.astro` i `src/pages/dashboard.astro` daje 0 trafień
- `npm run smoke` przechodzi na lokalnym serwerze z lokalnym Supabase

#### Manual Verification:

- Logowanie przenosi na `/dashboard`
- Zrzut dashboardu na desktopie i przy szerokości 390 px: cel ustawiony i brak celu
- Trzy akcje mają spójną wysokość, „Asystent” jest wizualnie główną akcją
- Cały tekst widoku jest po polsku, `<html lang="pl">` na dashboardzie

**Implementation Note**: Po fazie i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 4: Stany i bramka wizualna

### Overview

Dodajemy stan błędu, wypełniamy kitchen-sink widokiem we wszystkich stanach i domykamy macierz 7 stanów z kontrolą kontrastu.

### Changes Required:

#### 1. Stan błędu w karcie celu

**File**: `src/components/dashboard/DashboardView.astro`

**Intent**: Błąd zapytania pokazuje komunikat przy karcie zamiast domyślnej strony błędu (C5).

**Contract**: `kind: "error"` → w karcie „Nie udało się wczytać dziennego celu.” z `role="alert"`, kolor `text-destructive` + ikona (nie sam kolor), oraz „Spróbuj ponownie” jako `buttonVariants({ variant: "outline" })` do `/dashboard`. Pozostałe akcje widoku (Asystent, Wyloguj się) nadal dostępne.

#### 2. Kitchen-sink z widokiem

**File**: `src/pages/dev/kitchen-sink.astro`

**Intent**: Jedna strona pokazująca dashboard w każdym stanie naraz — dowód do przeglądu.

**Contract**: Sekcje z nagłówkiem stanu, każda z `DashboardView` na tle `bg-cosmic`: `set` (2000 kcal, 3 posiłki), `set` z 1 posiłkiem (odmiana), `empty`, `error`; oraz tabela macierzy 7 stanów z kolumną „pokazane / N/A + powód”. Przykładowy e-mail `ania@example.com`. Szkielet z fazy 1 zastąpiony.

#### 3. Macierz stanów i kontrast

**File**: `context/changes/dashboard-design-tokens/theme-values.md`

**Intent**: Zapisać wynik kontroli kontrastu i ewentualnie skorygowane wartości.

**Contract**: Kolumna kontrastu wypełniona dla: `primary-foreground` na `primary`, `foreground` i `muted-foreground` na `card` nad `background`, `destructive` na `card`, `ring` na `background` i `card`. Progi: tekst ≥ 4,5:1, pierścień fokusu ≥ 3:1. Korekta wartości → zmiana w `global.css` `.dark` i w tym pliku.

Macierz (kryteria ukończenia):

| Stan | Oczekiwanie |
| --- | --- |
| default | zbudowany wyłącznie z tokenów i `Card` / `buttonVariants` |
| hover | widoczna zmiana na „Zmień”/„Ustaw cel”/„Spróbuj ponownie”, „Asystent”, „Wyloguj się” — z wariantów |
| focus-visible | pierścień `--ring` na każdej z kontrolek przy Tab, kolejność: akcja w karcie → Asystent → Wyloguj się |
| disabled | N/A — widok nie ma kontrolek, które bywają wyłączone (wylogowanie zawsze dostępne) |
| error | komunikat w karcie, `text-destructive` + ikona + `role="alert"` |
| empty | „Nie ustawiono dziennego celu” + „Ustaw cel” |
| loading | N/A — SSR, dane gotowe przed pierwszym bajtem, brak pobierania po stronie klienta |

### Success Criteria:

#### Automated Verification:

- `npm run lint` przechodzi
- `npx astro check` przechodzi
- `npm run build` przechodzi
- Skan wartości zakodowanych na sztywno na `DashboardView.astro`, `dashboard.astro` i `src/pages/dev/kitchen-sink.astro` daje 0 trafień
- Po `npm run build` i `npm run preview` żądanie `/dev/kitchen-sink` zwraca 404

#### Manual Verification:

- Kitchen-sink pokazuje stany set, set z 1 posiłkiem, empty i error; tabela macierzy ma każdą komórkę „pokazane” lub „N/A + powód”
- Hover i focus-visible sprawdzone na kitchen-sink na każdej kontrolce (Tab), pierścień widoczny na karcie i na tle
- Kontrast zapisany w `theme-values.md` spełnia progi
- Zrzuty kitchen-sink na desktopie i przy 390 px dołączone jako dowód do przeglądu
- Wymuszony błąd (np. tymczasowo zły `SUPABASE_URL` lokalnie) pokazuje stan błędu na `/dashboard` — jeśli middleware przekierowuje przy złym URL, stan sprawdzony tylko na kitchen-sink

**Implementation Note**: Po fazie i zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 5: Zabezpieczenia

### Overview

Reguła dla agentów i kontrola, która zawodzi, gdy do oczyszczonych widoków wróci literał.

### Changes Required:

#### 1. Skrypt kontroli literałów

**File**: `scripts/check-ui-literals.mjs` (nowy), `package.json`

**Intent**: Bez nowej zależności wykrywać literalne kolory, klasy palety i wartości arbitralne w widokach objętych kontraktem.

**Contract**: Node, bez zależności. Stała `GUARDED_FILES` = `src/components/dashboard/**`, `src/pages/dashboard.astro`, `src/pages/dev/kitchen-sink.astro`. Z argumentami (pliki od lint-staged) sprawdza tylko te z argumentów, które należą do `GUARDED_FILES`; bez argumentów — wszystkie. Regex = skan z `/10x-ui` (hex, `rgb/rgba/hsl/hsla/oklch(`, `-[N(px|rem)]`, klasy palety `bg|text|border|ring|outline|from|via|to|fill|stroke|shadow|divide-<kolor>`). Wynik: `plik:linia: dopasowanie`, kod wyjścia 1 przy trafieniu. `package.json`: skrypt `"lint:ui": "node scripts/check-ui-literals.mjs"`.

#### 2. Pre-commit i CI

**File**: `package.json` (`lint-staged`), `.github/workflows/ci.yml`

**Intent**: Kontrola uruchamia się przy commicie i w CI, a nie tylko z pamięci agenta.

**Contract**: Wpis lint-staged dla `*.astro` uruchamia także `node scripts/check-ui-literals.mjs` (obok `eslint --fix`). W `ci.yml` krok `- run: npm run lint:ui` bezpośrednio po `npm run lint`.

#### 3. Reguła w CLAUDE.md

**File**: `CLAUDE.md`

**Intent**: Powiedzieć kolejnemu agentowi, gdzie są tokeny i komponenty, i zakazać literałów w widokach.

**Contract**: Nowy punkt w `### Key conventions` (poza blokiem `<!-- BEGIN @przeprogramowani/10x-cli -->` … `<!-- END … -->`), po angielsku jak reszta sekcji: tokeny w `src/styles/global.css` (wartości w `:root`/`.dark`, publikacja przez `@theme inline`; aplikacja jest tylko ciemna przez `<html class="dark">`, więc wartości zmienia się w `.dark`; źródło wartości w `context/changes/dashboard-design-tokens/theme-values.md`); przed utworzeniem komponentu sprawdź `src/components/ui/`, brakujące dodaj `npx shadcn@latest add <name>`; w `.astro` używaj `buttonVariants()` i `Card`; w widokach bez literalnych kolorów, klas palety i wartości arbitralnych — używaj tokenów ról; `npm run lint:ui` pilnuje plików objętych kontraktem; kitchen-sink pod `/dev/kitchen-sink` (`npm run dev`). W `## Commands` dopisać `npm run lint:ui`.

### Success Criteria:

#### Automated Verification:

- `npm run lint:ui` przechodzi (0 trafień)
- `npm run lint:ui` kończy się kodem 1, gdy do `DashboardView.astro` tymczasowo dodać `bg-purple-600` (zmiana cofnięta)
- `npm run lint` przechodzi
- `ci.yml` zawiera krok `npm run lint:ui`

#### Manual Verification:

- Reguła w `CLAUDE.md` jest poza blokiem CLI i wskazuje tokeny, komponenty, `lint:ui` i kitchen-sink
- Commit z literałem w `DashboardView.astro` jest blokowany przez pre-commit (sprawdzone i cofnięte)

**Implementation Note**: Po fazie uruchom `/10x-impl-review dashboard-design-tokens`; ustalenia UI nie są domyślnie „kosmetyczne” — każde poprawione albo zapisane jako odroczone z powodem, potem ponowna bramka wizualna.

---

## Testing Strategy

### Unit Tests:

- Brak nowych testów jednostkowych: Vitest obejmuje czystą logikę (`src/**/*.test.ts`), a zmiana dotyczy widoku i CSS. `mealsNoun` ma już pokrycie w `src/lib/services/daily-targets.test.ts`.

### Integration Tests:

- `npm run smoke` — przepływ auth z nowym przekierowaniem na `/dashboard`.

### Manual Testing Steps:

1. Zrzuty „przed” 7 stron z produkcji; po fazie 2 porównanie.
2. Logowanie → ląduje na `/dashboard`.
3. Brak celu → „Ustaw cel” → zapis na `/settings` → powrót → „Cel: 2000 kcal · 3 posiłki”.
4. Kitchen-sink: wszystkie stany, Tab przez kontrolki, hover.
5. Zrzuty desktop + 390 px.

## Performance Considerations

Bez wpływu: te same zapytania, React `Card` renderowany statycznie (bez hydracji), kilka zmiennych CSS więcej.

## Migration Notes

Brak danych do migracji. Wycofanie: revert commitów fazy; włączenie `class="dark"` jest jedną linią w `Layout.astro`.

## References

- Research: `context/changes/dashboard-design-tokens/research.md`
- Kontrakt karty celu: `context/archive/2026-11-11-daily-targets-preferences/plan.md:162`
- Tokeny: `src/styles/global.css:6-125`
- Przycisk: `src/components/ui/button.tsx:7-50`
- Widok: `src/pages/dashboard.astro:1-62`
- Przekierowanie: `src/pages/api/auth/signin.ts:19`, `scripts/smoke.mjs:52-55`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Biblioteka i środowisko

#### Automated

- [x] 1.1 `npm run lint` przechodzi — c1ede90
- [x] 1.2 `npx astro check` przechodzi — c1ede90
- [x] 1.3 `npm run build` przechodzi — c1ede90
- [x] 1.4 `npm test` przechodzi — c1ede90

#### Manual

- [x] 1.5 `npm run dev` → `/dev/kitchen-sink` renderuje kartę i link-przycisk ze stylami wariantu — c1ede90
- [x] 1.6 `npm run preview` (build) → `/dev/kitchen-sink` zwraca 404 — c1ede90

### Phase 2: Wartości tokenów

#### Automated

- [x] 2.1 `npm run lint` przechodzi — 27335f2
- [x] 2.2 `npx astro check` przechodzi — 27335f2
- [x] 2.3 `npm run build` przechodzi — 27335f2
- [x] 2.4 Brak wartości hex w `@utility bg-cosmic` — 27335f2

#### Manual

- [x] 2.5 Zrzuty „przed” 7 stron z `bg-cosmic` zrobione z produkcji przed zmianą — 27335f2
- [x] 2.6 Po zmianie 7 stron wygląda tak samo jak na zrzutach „przed” — 27335f2
- [x] 2.7 Przyciski outline na `/chat` wyglądają jak wcześniej — 27335f2
- [x] 2.8 Tab na `/auth/signin` pokazuje fioletowy pierścień fokusu — 27335f2

### Phase 3: Widok dashboardu

#### Automated

- [x] 3.1 `npm run lint` przechodzi — 97ae0fa
- [x] 3.2 `npx astro check` przechodzi — 97ae0fa
- [x] 3.3 `npm test` przechodzi — 97ae0fa
- [x] 3.4 `npm run build` przechodzi — 97ae0fa
- [x] 3.5 Skan wartości zakodowanych na sztywno na `DashboardView.astro` i `dashboard.astro` daje 0 trafień — 97ae0fa
- [x] 3.6 `npm run smoke` przechodzi na lokalnym serwerze z lokalnym Supabase — 97ae0fa

#### Manual

- [x] 3.7 Logowanie przenosi na `/dashboard` — 97ae0fa
- [x] 3.8 Zrzuty dashboardu desktop i 390 px: cel ustawiony i brak celu — 97ae0fa
- [x] 3.9 Trzy akcje mają spójną wysokość, „Asystent” jest główną akcją — 97ae0fa
- [x] 3.10 Cały tekst widoku po polsku, `<html lang="pl">` — 97ae0fa

### Phase 4: Stany i bramka wizualna

#### Automated

- [x] 4.1 `npm run lint` przechodzi — 5d5679b
- [x] 4.2 `npx astro check` przechodzi — 5d5679b
- [x] 4.3 `npm run build` przechodzi — 5d5679b
- [x] 4.4 Skan na `DashboardView.astro`, `dashboard.astro` i `kitchen-sink.astro` daje 0 trafień — 5d5679b
- [x] 4.5 `/dev/kitchen-sink` zwraca 404 w `npm run preview` — 5d5679b

#### Manual

- [x] 4.6 Kitchen-sink pokazuje stany set, set z 1 posiłkiem, empty i error; macierz kompletna — 5d5679b
- [x] 4.7 Hover i focus-visible sprawdzone na każdej kontrolce — 5d5679b
- [x] 4.8 Kontrast w `theme-values.md` spełnia progi — 5d5679b
- [x] 4.9 Zrzuty kitchen-sink desktop i 390 px dołączone jako dowód — 5d5679b
- [x] 4.10 Wymuszony błąd pokazuje stan błędu na `/dashboard` lub sprawdzony na kitchen-sink — 5d5679b

### Phase 5: Zabezpieczenia

#### Automated

- [x] 5.1 `npm run lint:ui` przechodzi — 07c565a
- [x] 5.2 `npm run lint:ui` kończy się kodem 1 dla wstawionego `bg-purple-600` — 07c565a
- [x] 5.3 `npm run lint` przechodzi — 07c565a
- [x] 5.4 `ci.yml` zawiera krok `npm run lint:ui` — 07c565a

#### Manual

- [x] 5.5 Reguła w `CLAUDE.md` poza blokiem CLI wskazuje tokeny, komponenty, `lint:ui` i kitchen-sink — 07c565a
- [x] 5.6 Pre-commit blokuje commit z literałem w `DashboardView.astro` — 07c565a
