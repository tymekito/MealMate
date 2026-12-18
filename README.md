# MealMate

Planer posiłków z asystentem AI. Układasz plan na kilka dni z własnej biblioteki przepisów, widzisz kcal/B/T/W na tle dziennego celu i jednym kliknięciem dostajesz listę zakupów z zsumowanymi ilościami. Czat potrafi zrobić to samo poleceniem — także utworzyć przepis z wklejonego linku — ale niczego nie zapisuje bez zatwierdzenia.

**Produkcja:** https://meal-mate.tymekito-dev.workers.dev (rejestracja otwarta, e-mail + hasło)

Projekt zaliczeniowy kursu 10xDevs 4.0, budowany łańcuchem skilli `/10x-*` — od PRD przez roadmapę po plany i implementację każdej zmiany (patrz [Dokumentacja i proces](#dokumentacja-i-proces)).

## Funkcje

| Obszar | Co robi użytkownik |
| --- | --- |
| Konto | Rejestracja i logowanie (Supabase Auth); wszystkie widoki aplikacji są chronione, dane izolowane per użytkownik (RLS). |
| Cel dzienny | Ustawia dzienny cel kcal i liczbę posiłków. |
| Przepisy | Dodaje, edytuje i usuwa przepisy; kcal/B/T/W liczą się z katalogu składników i przelicznika jednostek. Składnik bez danych odżywczych jest wprost oznaczony jako „niepoliczony”. |
| Plan dnia | Dodaje i usuwa posiłki w planie dnia, widzi sumę na tle celu, przegląda historię. |
| Lista zakupów | Zaznacza dni, dostaje listę — ten sam składnik z wielu posiłków raz, z sumą ilości — i odhacza pozycje w sklepie. |
| Asystent (czat) | Poleceniem dodaje przepis, tworzy przepis z linku, dodaje danie do planu, tworzy listę zakupów. Każda zmiana to szkic do zatwierdzenia lub odrzucenia. |

## Stack

Astro 7 (SSR) + React 19 (wyspy) · Tailwind 4 + shadcn/ui · Supabase (Postgres, Auth, RLS) · Cloudflare Workers · asystent przez OpenRouter lub Anthropic API (Claude Haiku) · Vitest + Playwright · GitHub Actions.

## Uruchomienie lokalne

Wymagania: Node z [`.nvmrc`](.nvmrc), Docker (dla lokalnego Supabase).

```bash
npm install                    # instaluje też hooki pre-commit (husky)
npx supabase start             # lokalny Supabase
npx supabase db reset          # migracje + seed katalogu składników
cp .env.example .env           # uzupełnij SUPABASE_URL / SUPABASE_KEY z `npx supabase status`
cp .dev.vars.example .dev.vars # to samo dla runtime Cloudflare (dev/preview)
npm run dev                    # http://localhost:4321
```

Asystent działa, gdy ustawiony jest `OPENROUTER_API_KEY` albo `ANTHROPIC_API_KEY` (OpenRouter ma pierwszeństwo). Bez klucza reszta aplikacji działa normalnie.
Przy dodawaniu przepisu asystent może wyszukać w sieci przybliżone wartości odżywcze składników bez wartości (narzędzie `calculate_ingredient_macros`, przez wyszukiwanie bramki, ok. 0,01 USD za wyszukiwanie); wartości trafiają do katalogu dopiero po zatwierdzeniu szkicu i można je poprawić na stronie przepisu.

## Testy i jakość

| Polecenie | Co sprawdza |
| --- | --- |
| `npm test` | Testy jednostkowe (Vitest) — przeliczenia jednostek i makro, walidacja, logika szkiców asystenta. |
| `npm run test:integration` | Repozytoria i izolacja danych na lokalnym Supabase. |
| `npm run test:e2e` | Testy E2E (Playwright) z perspektywy użytkownika na produkcyjnym buildzie. Wymagają użytkownika testowego z `E2E_USERNAME`/`E2E_PASSWORD` w `.env` — po `db reset` trzeba go założyć ponownie ([test-stack.md](context/foundation/test-stack.md)). |
| `npm run smoke` | Smoke test przepływu logowania na działającym serwerze. |
| `npm run lint`, `npm run lint:ui` | ESLint (reguły type-checked) i strażnik tokenów designu (brak literalnych kolorów w widokach). |

Strategia testów i ryzyka, które pokrywają: [test-plan.md](context/foundation/test-plan.md).

**CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) przy każdym pushu i PR do `main`: lint, lint:ui, testy jednostkowe, `astro check`, build oraz smoke test na podglądzie produkcyjnym (runtime Cloudflare + lokalny Supabase).

**Hooki:** pre-commit (husky + lint-staged) uruchamia ESLint, powiązane testy i lint:ui na zmienionych plikach; hooki agenta w [`.claude/hooks/`](.claude/hooks/) lintują każdą edycję i odpalają powiązane testy.

## Wdrożenie

Cloudflare Workers: `npm run build && npm run deploy` (wymaga `wrangler login`). Sekrety produkcyjne ustawiane przez `npx wrangler secret put`. Wybór platformy: [infrastructure.md](context/foundation/infrastructure.md); przebieg pierwszego wdrożenia: [deploy-plan.md](context/deployment/deploy-plan.md).

## Dokumentacja i proces

Projekt prowadzony jest łańcuchem skilli 10xDevs; każdy etap zostawia dokument w `context/`:

| Dokument | Rola |
| --- | --- |
| [shape-notes.md](context/foundation/shape-notes.md) → [prd.md](context/foundation/prd.md) | Problem, persona, user stories z kryteriami akceptacji, wymagania funkcjonalne. |
| [tech-stack.md](context/foundation/tech-stack.md), [infrastructure.md](context/foundation/infrastructure.md) | Wybór stacku i platformy z uzasadnieniem. |
| [roadmap.md](context/foundation/roadmap.md) | Milestone MVP pocięty na pionowe slice'y (F-01…S-08) — wszystkie `done`. |
| [test-plan.md](context/foundation/test-plan.md), [test-stack.md](context/foundation/test-stack.md) | Strategia testów oparta o ryzyka, konfiguracja E2E. |
| [context/archive/](context/archive/) | Każda zrealizowana zmiana: `change.md`, research, `plan.md` z postępem, przeglądy planu i implementacji. |
| [context/audits/](context/audits/) | Audyt observability krytycznych przepływów. |

Konwencje kodu dla agentów: [CLAUDE.md](CLAUDE.md).
