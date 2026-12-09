# Frame Brief: Składniki spoza katalogu dodawane przez agenta

> Etap ustalania ram przed /10x-plan. Ten dokument rejestruje, co jest *faktycznie*
> przedmiotem problemu, oddzielone od tego, co początkowo założono.

## Zgłoszona obserwacja

Użytkownik z ręcznych testów: „jak dodaję przepis przez agenta, to agent sam nie dodaje składników, uznaje je za nieistniejące, zamiast dodać nieistniejące składniki, sprawdzając je wcześniej w internecie”. Po pytaniu o objaw doprecyzował: „agent pisze, że dodał składnik do bazy danych z takim makro, które pobrał z internetu”. Główny problem: **brak makro**. Składniki „nieistniejące” bywają dwojakie: produkt spoza katalogu i produkt, który jest w katalogu pod innym słowem („jedno i drugie”).

## Początkowe ujęcie (zachowane)

- **Podana przez użytkownika przyczyna lub podejście**: agent traktuje składnik spoza katalogu jako nieistniejący zamiast go sprawdzić.
- **Proponowany przez użytkownika kierunek**: agent sprawdza nieznane składniki w internecie i dodaje je sam.
- **Zawężenie przed delegowaniem**: objaw = agent mówi, że dodał składnik z makro z internetu; rodzaj = produkt spoza katalogu i inne słowa dla znanego produktu; główna obawa = brak makro. Użytkownik nie sprawdził potem karty szkicu ani przepisu.

## Mapa wymiarów

Obserwacja może pochodzić z każdego z tych wymiarów:

1. **Treść odpowiedzi agenta** — model w tekście twierdzi coś, czego kod nie robi (baza, internet).
2. **Źródło makro dla nowych składników** — nowy składnik powstaje bez wartości odżywczych i nie ma jak ich uzyskać.  ← kierunek użytkownika („z internetu”)
3. **Dopasowanie nazw** — „mąka” i „mąka pszenna” dają osobne puste wiersze; model nie widzi katalogu.
4. **Wcześniejsze decyzje i konwencja** — czy obecne zachowanie jest celowym ograniczeniem.

## Badanie hipotez

| Hipoteza | Dowody | Werdykt |
| --- | --- | --- |
| 1. Model twierdzi coś, czego kod nie robi | Kod nie ma ścieżki do internetu ani zapisu przed zatwierdzeniem: tylko `add_recipe`, `create_shopping_list`, `add_meal_to_plan` i `read_recipe_page` (`registry.ts:11,17`), bez `plugins`/`:online` (`gateway.ts:1-47`). Prompt zabrania ogólnie „zapisałem” (`chat.ts:26`), ale nic o składnikach, makro, bazie, internecie (`chat.ts:24-33`). Model nie dostaje wyniku o nowym składniku (`chat.ts:108-112`). Tekst modelu trafia do rozmowy bez filtra (`chat.ts:199-203,228`). Brak zapisu rozmowy z takim twierdzeniem. | SILNE (mechanizm), niepotwierdzone zapisem |
| 2. Brak źródła makro | Nowy składnik: `insert into ingredients (name)` bez makro (`recipe_library.sql:272`); RLS wymusza `null` (`:131-140`); brak UI/trasy/narzędzia do edycji makro (żadnego zapisu do `ingredients` poza RPC). `recipeSavedMessage` każe „uzupełnić wartości”, czego członek nie może zrobić (`add-recipe.ts:259`). To decyzja F-01: „bez zewnętrznego API” (`roadmap.md:90`, F-01 `plan.md:39`). | SILNE |
| 3. Ścisłe dopasowanie nazw | Dopasowanie tylko `trim`+`lower` w SQL (`recipe_library.sql:266-279`), w podglądzie (`add-recipe.ts:222,228`) i formularzu (`recipe-form.ts:52-73`); brak aliasów, `unaccent`, `pg_trgm`. Model nie widzi katalogu (`chat.ts:24-33`; S-05 `plan.md:45`). Duplikaty „jajko/jajka” zaakceptowane w v1 (S-02 `plan-brief.md:77`). | SILNE (mechanizm); skala w produkcji niezmierzona |
| 4. Ograniczenie celowe | Nieznany składnik = oznaczenie, nie dopytywanie (S-05 `plan.md:43`); makro ze stron wyłączone (S-06 `plan.md:44`); makro uzupełnia właściciel w Studio (S-02 `plan-brief.md:21`). PRD Open Question 3 nadal „źródło nieustalone” (`prd.md:182`). | SILNE: to decyzja, nie przeoczenie |

## Sygnały zawężające

- Użytkownik **nie sprawdził** karty szkicu ani przepisu po twierdzeniu agenta: treść jego słów to jedyne świadectwo, bez zapisu rozmowy.
- Katalog tam, gdzie testuje, jest „dobrze uzupełniony”. **Inferencja** (nie pomiar): wtedy większość „nowych” składników to niedopasowanie słów, a nie brak produktu, więc dopasowanie nazw (wymiar 3) tłumaczy znaczną część „braku makro” bez żadnego internetu.
- Użytkownik woli liczby **przybliżone, ale oznaczone** niż puste. To zmienia założenie decyzji F-01 („tylko pewne, braki widoczne”) i jest nową informacją produktową.
- Ścieżka „z internetu” ma twarde ograniczenia, które plan musiałby ominąć lub zmienić: tylko adresy wpisane przez członka (S-06 `plan-brief.md:26`), RLS bez makro od członków, integralność szkicu (`draft-payload-integrity`), limit kosztu 10 USD/mies. (`prd.md:143`), katalog jest wspólny, więc błędna liczba trafia do wszystkich.

## Konwencja między systemami

Aplikacje z katalogiem składników zwykle rozdzielają trzy rzeczy: dopasowanie nazwy do istniejącej pozycji (synonimy, odmiana), wyszukiwanie wartości w zaufanym źródle oraz jawne oznaczenie, że wartość jest szacunkiem. Tu istnieje tylko trzecia (oznaczenie braku). **To wiedza z wcześniejszych systemów, niezweryfikowana w tym projekcie**, więc służy tylko do tworzenia hipotez, nie jest dowodem.

## Przeformułowany (lub potwierdzony) opis problemu

> **Rzeczywisty problem, wokół którego należy planować, to**: przepis dodany przez agenta kończy z niepełnym makro z trzech osobnych powodów, które „sprawdzaj w internecie” rozwiązuje najwyżej w jednym: (1) składniki znane katalogowi stają się „nowymi” przez niedopasowanie słów, bo model nie widzi katalogu; (2) produkty naprawdę spoza katalogu nie mają żadnego źródła makro ani drogi do ich uzupełnienia w aplikacji; (3) agent w tekście twierdzi, że dodał składnik z makro z internetu, co jest sprzeczne z tym, co kod robi.

Użytkownik uznał wszystko za jeden objaw („agent uznaje składniki za nieistniejące”), ale dowody pokazują trzy mechanizmy z różnymi lekarstwami i różnym kosztem. Punkty (1) i (3) są drobne i mieszczą się w istniejących decyzjach (nie wymagają internetu). Punkt (2) to dopiero zmiana decyzji F-01 („bez zewnętrznego API”), podyktowana nową preferencją „przybliżone, ale oznaczone”, i dotyka bezpieczeństwa, RLS i kosztu. Pierwotne ujęcie („agent nie sprawdza w internecie”) jest częściowo błędne: agent nie ma takiej zdolności z decyzji, a kod nie traktuje nieznanego składnika jako nieistniejącego, tylko jako „nowy”.

## Pewność

**ŚREDNIA.** Mechanizmy są potwierdzone w kodzie i dokumentach. Brakuje (a) zapisu rozmowy z twierdzeniem agenta, (b) pomiaru, jaka część „nowych” składników to niedopasowanie słów w prawdziwych przepisach użytkownika. Krok weryfikacji przed planowaniem (tani): dodać agentem 2–3 przepisy ze składnikami o znanych nazwach i odczytać karty szkicu („nowy składnik”) oraz bąbel agenta obok siebie. To rozstrzygnie, ile jest punktu (1) i czy (3) się powtarza.

## Co zmienia się dla /10x-plan

Nie planować od razu „agent szuka w internecie i dodaje składniki”. Plan powinien najpierw rozstrzygnąć, które z trzech źródeł braku makro bierze w tej zmianie: (1) i (3) są małe i bezpieczne, (2) wymaga świadomej decyzji produktowej o odejściu od F-01 (źródło makro, oznaczenie szacunku, kto je zatwierdza, ograniczenia bezpieczeństwa). Plan nie powinien też utrwalać komunikatu „uzupełnij wartości”, dopóki członek nie ma jak tego zrobić.

## Odniesienia

- Pliki źródłowe: `src/lib/assistant/chat.ts:24-33,108-112,199-229`; `src/lib/assistant/add-recipe.ts:163-229,253-262`; `src/lib/assistant/gateway.ts:1-47`; `supabase/migrations/20261115120000_recipe_library.sql:131-140,266-279`; `supabase/migrations/20261111120000_ingredient_catalog.sql:17-22`; `src/lib/services/recipe-form.ts:52-73`
- Decyzje: `context/foundation/roadmap.md:89-91`; `context/archive/2026-11-11-unit-and-nutrition-conversion-engine/plan.md:36,39`; `context/archive/2026-11-15-recipe-library-with-macros/plan-brief.md:21,77`; `context/archive/2026-11-27-chat-add-recipe-command/plan.md:24,43,45`; `context/archive/2026-11-28-chat-recipe-from-link/plan.md:44`
- PRD: `context/foundation/prd.md:143,182`
- Zadania badawcze: trzy równoległe zadania Explore/general-purpose (odpowiedź agenta, źródło makro i dopasowanie, wcześniejsze decyzje); brak identyfikatorów TaskCreate, bo to narzędzie nie było dostępne w tej sesji
