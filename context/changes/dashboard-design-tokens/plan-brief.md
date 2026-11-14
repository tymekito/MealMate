# Dashboard na tokenach shadcn — Plan Brief

> Full plan: `context/changes/dashboard-design-tokens/plan.md`
> Research: `context/changes/dashboard-design-tokens/research.md`

## What & Why

Dashboard — pierwszy widok po zalogowaniu — jest zbudowany z literalnych klas palety (`bg-purple-600`, `text-blue-100/80`), ręcznych przycisków i kart, z tekstem startera i mieszanym językiem. Tokeny shadcn są w repo, ale nic ich nie czyta. Przenosimy widok na tokeny i komponenty repo, zanim kolejne widoki skopiują literały.

## Starting Point

`src/styles/global.css` ma kompletny zestaw tokenów (`:root`, `.dark`, `@theme inline`), ale 0 użyć w widokach, a `.dark` nigdy nie jest włączone. `bg-cosmic` to hex na 7 stronach. Logowanie prowadzi na stronę startera, a nie na dashboard.

## Desired End State

Po zalogowaniu członek rodziny trafia od razu na polski dashboard zbudowany z `Card`, `buttonVariants` i tokenów ról, z kosmicznym tłem pochodzącym z tokenów `.dark`. Widok ma stan błędu, a strona `/dev/kitchen-sink` (tylko w dev) pokazuje wszystkie stany. `npm run lint:ui` i reguła w `CLAUDE.md` pilnują, żeby literały nie wróciły.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Wariant kontraktu | Świeży starter z martwym plikiem tokenów | Tokeny istnieją; zadaniem jest ich użycie, nie nowy motyw | Research |
| Motyw | Tylko ciemny: `<html class="dark">`, wartości w `.dark` | Strony na literałach wyglądają bez zmian, jeden zestaw tokenów | Plan |
| Akcent (`--primary`) | Obecny fiolet (`purple-600`), `--ring` = `purple-400` | Brak skoku wizualnego względem `/settings` i `/chat` | Plan |
| `bg-cosmic` | Gradient z `var(--background)` + nowy `--background-accent` | Tło na warstwie tokenów zamiast hex | Research |
| Przyciski w `.astro` | `buttonVariants()` z `ui/button.tsx` | Jedno źródło wariantów, fokus i disabled za darmo | Research |
| Karty | `npx shadcn@latest add card`, React bez hydracji | Ścieżka stosu zamiast ręcznych `div` | Research |
| Struktura widoku | `DashboardView.astro` (props) + `dashboard.astro` (dane) | Kitchen-sink renderuje stany bez bazy | Plan |
| Kitchen-sink | `/dev/kitchen-sink`, 404 poza `npm run dev` | Nie trafia na publiczny deploy | Plan |
| Punkt wejścia | Tylko przekierowanie logowania na `/dashboard` (+ smoke) | Jeden widok; `/` to osobna zmiana | Plan |
| Język | Polski tekst, prop `lang` w `Layout` (domyślnie `en`) | Zmienia tylko dashboard, auth bez zmian | Plan |
| „Zmień” | Mały przycisk `outline` zamiast linku | Fioletowy tekst na granacie grozi kontrastem < 4,5:1 | Plan |
| Kontrola | Skrypt Node `lint:ui` w lint-staged i CI, bez zależności | Nieudana kontrola jest lepsza niż zapomniana reguła | Plan |

## Scope

**In scope:**
- `Card`, prop `lang`, `class="dark"`, wartości `.dark`, `bg-cosmic` z tokenów, `theme-values.md`
- `DashboardView.astro` + `dashboard.astro`, polski tekst, stan błędu
- Przekierowanie logowania i krok smoke
- Kitchen-sink (dev), macierz 7 stanów, kontrast, zrzuty desktop + 390 px
- `scripts/check-ui-literals.mjs`, `lint:ui`, lint-staged, CI, reguła w `CLAUDE.md`

**Out of scope:**
- Restyle `/settings`, `/chat`, auth, strony startowej; nadpisania palety w komponentach czatu
- Przekierowanie `/` dla zalogowanych, Topbar na dashboardzie (C3d), `Banner.astro` (C4)
- Jasny motyw / przełącznik, Playwright

## Architecture / Approach

Tokeny (`.dark` w `global.css`) → `@theme inline` → klasy ról (`bg-card`, `text-muted-foreground`, `bg-primary`) używane przez `Card` i `buttonVariants` → `DashboardView.astro` sterowany propsami `{ email, target: set | empty | error }` → renderowany przez `dashboard.astro` (dane z `getTargetForDate` w `try/catch`) i przez `/dev/kitchen-sink` (dane przykładowe).

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Biblioteka i środowisko | `Card`, prop `lang`, szkielet kitchen-sink | `Card`/`buttonVariants` nie renderują się w `.astro` (wtedy klasy tokenów wprost) |
| 2. Wartości tokenów | `.dark` z kosmicznymi wartościami, `bg-cosmic` z tokenów, `class="dark"` | Regresja wyglądu stron na literałach, przyciski outline na `/chat` |
| 3. Widok dashboardu | Polski widok z tokenów i komponentów, logowanie → dashboard | Smoke wymaga lokalnego Supabase |
| 4. Stany i bramka | Stan błędu, kitchen-sink, macierz 7 stanów, kontrast | Wartości startowe nie przejdą progów kontrastu |
| 5. Zabezpieczenia | `lint:ui`, pre-commit, CI, reguła w `CLAUDE.md` | Regex daje fałszywe trafienia na przyszłych plikach |

**Prerequisites:** zrzuty „przed” 7 stron z produkcji przed fazą 2; Docker + `npx supabase start` do smoke.
**Estimated effort:** ~2–3 sesje w 5 fazach.

## Open Risks & Assumptions

- Zakładamy, że `--muted-foreground` z przezroczystością i szklana `--card` dadzą kontrast ≥ 4,5:1 — w razie porażki wartości zmieniają się w fazie 4.
- Stan błędu na żywym `/dashboard` może nie dać się wymusić (zły URL Supabase może skończyć się przekierowaniem); wtedy dowodem jest kitchen-sink.
- Brak narzędzia do zrzutów w repo — porównanie „przed/po” jest ręczne.

## Success Criteria (Summary)

- Po zalogowaniu użytkownik od razu widzi polski dashboard, spójny z resztą aplikacji, z widocznym fokusem i komunikatem przy błędzie.
- Skan literałów na plikach widoku: 0 trafień, pilnowane przez `lint:ui` w pre-commit i CI.
- Pozostałe strony wyglądają tak jak przed zmianą.
