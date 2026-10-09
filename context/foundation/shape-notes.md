---
project: "MealMate"
context_type: greenfield
created: 2026-10-07
updated: 2026-10-09
checkpoint:
  current_phase: 8
  phases_completed: [1, 2, 3, 4, 5, 6, 7]
  gray_areas_resolved:
    - topic: "context type"
      decision: "greenfield (no project markers in cwd; confirmed by user)"
    - topic: "primary pain"
      decision: "shopping list derived from planned meals with quantities (what and how much to buy for N days); calorie/macro portions are its foundation, not a separate module"
    - topic: "primary persona"
      decision: "the author (me); wife and mother-in-law are secondary"
    - topic: "status quo"
      decision: "paid apps (Centrum Respo, Luncher, ~30–50 PLN/month) plus paper notes / notes / spreadsheet"
    - topic: "insight"
      decision: "subscription cost; free alternatives have ads and no AI assistant; family-shared recipe links should land quickly in one dedicated library"
    - topic: "auth strategy"
      decision: "email + password account; very long-lived sign-in"
    - topic: "sign-up"
      decision: "open registration (accepted knowingly despite closed family audience)"
    - topic: "data separation"
      decision: "per-user recipe library and per-user plans; other members' libraries browsable by signed-in members; own-library search shows only own recipes"
    - topic: "adding another member's recipe"
      decision: "reference to the original (accepted knowingly: author's edits/deletion propagate)"
    - topic: "roles"
      decision: "member + admin; admin is an access-management-only account"
    - topic: "MVP scope"
      decision: "scoped down to manual core (recipe form → day plan → code-generated shopping list) + text chat shortcut over the same actions; chat also imports a recipe from a link"
    - topic: "macro source"
      decision: "kcal/P/F/C computed from ingredients (nutrition data source open)"
    - topic: "kcal preference in v1"
      decision: "day plan shows daily sum vs kcal target; no automatic portion scaling"
    - topic: "v1 boundaries"
      decision: "liking recipes → v2; past plans viewable but no eaten-meal tracking in v1; Instagram/Facebook link import nice-to-have"
    - topic: "link import behavior"
      decision: "assistant shows a draft for approval before saving; missing recipe/quantities → message, nothing saved, missing fields pointed out"
    - topic: "domain rule v1"
      decision: "calculation: planned meals of selected days → one shopping list, each ingredient once, total in grams; recommendation deferred to v2"
    - topic: "NFRs"
      decision: "home-screen full-screen app on phone (no browser UI); AI cost <= 10 USD/month for all users"
  frs_drafted: 25
  quality_check_status: accepted
product_type: web-app
target_scale:
  users: small
timeline_budget:
  mvp_weeks: 3
  hard_deadline: null
  after_hours_only: true
---

# Shape notes

## Vision & Problem Statement

Przy komponowaniu diety na kilka dni (np. 3) brakuje mi pomysłu, co jeść, a gdy już ułożę posiłki, muszę ręcznie ustalić, co i ile kupić, żeby je przygotować. Dziś korzystam z płatnych aplikacji (Centrum Respo, Luncher — ok. 30–50 zł/mies.) oraz z kartek, notatek i arkusza. Przepisy podsyłane przez żonę i teściową (linki do Instagrama, stron) nie trafiają do jednej bazy.

Lista zakupów ma sens tylko jako wynik zaplanowanych posiłków z porcjami — „co i ile kupić, żeby zrobić te posiłki na N dni”. Znane mi darmowe alternatywy mają reklamy i nie mają asystenta AI; przepisy z linków od rodziny mają szybko trafiać do jednej, dedykowanej biblioteki.

```
Pain:        Nie wiem, co jeść w diecie; po ułożeniu posiłków muszę ręcznie ustalić, co i ile kupić.
Person:      Ja (autor projektu), w zamkniętym gronie rodzinnym.
Moment:      (1) komponowanie diety na N dni → (2) tworzenie listy zakupów do tych posiłków.
Cost today:  Płatne aplikacje (Centrum Respo, Luncher) ~30–50 zł/mies. + kartki / notatki / arkusz.
```

## User & Persona

**Primary — Ja (autor projektu).** Układam dietę na kilka dni do przodu, brakuje mi pomysłów na posiłki, a potem robię zakupy pod zaplanowane menu. Sięgam po produkt w momencie komponowania diety i przy tworzeniu listy zakupów.

### Secondary persona

Żona i teściowa — zamknięte grono rodzinne. Podsyłają przepisy (linki do Instagrama, stron), które mają trafiać do wspólnej biblioteki posiłków.

## Success Criteria

### Primary
- Planuję posiłki na zaznaczone dni (ręcznie lub przez czat) i dostaję listę zakupów z ilościami, z którą robię zakupy zamiast z kartki — i rezygnuję z płatnej aplikacji.

### Secondary
- Większość planów tworzę przez czat, a nie ręcznie.

### Guardrails
- Ilości na liście zakupów zawsze odpowiadają składnikom posiłków z zaznaczonych dni — nic nie brakuje, nic nie jest zdublowane.
- Czat nie dodaje ani nie zmienia przepisów/planu po cichu — użytkownik widzi, co asystent zrobił.
- Cały przepływ da się przejść jedną ręką na telefonie w sklepie.

### MVP flow (zablokowany w fazie 3, zakres zmniejszony)

Rdzeń (ręcznie):
1. (jednorazowo) Panel preferencji: dzienny cel kcal i liczba posiłków dziennie.
2. Dodaję posiłek formularzem: zdjęcie (załącznik), lista składników, opis z listą kroków; kcal/B/T/W liczone ze składników.
3. Dodaję posiłki do planu na wybrane dni; plan dnia pokazuje sumę kcal/B/T/W vs cel.
4. Zaznaczam dni → aplikacja generuje listę zakupów (co i ile) z posiłków tych dni.

Skrót — czat tekstowy (te same akcje bez klikania): dodaj przepis do bazy · dodaj danie do planu dnia · utwórz listę zakupów · utwórz przepis z linku do strony. Generowanie listy zakupów wykonuje zawsze aplikacja, nie asystent.

Odłożone do v2: polecenia głosowe, przepis ze zdjęcia przez AI, rekomendacje / sesja z agentem przy układaniu diety, automatyczne skalowanie porcji pod cel kcal, polubienie przepisu, śledzenie zjedzonych posiłków.

## User Stories

### US-01: Planuję 3 dni i dostaję listę zakupów

- **Given** zalogowany członek z przepisami w bazie i ustawionym celem kcal
- **When** dodaje posiłki do planu na poniedziałek–środę (ręcznie lub poleceniem w czacie), zaznacza te dni i wybiera „utwórz listę zakupów”
- **Then** widzi listę składników z łącznymi ilościami ze wszystkich posiłków tych dni

#### Acceptance Criteria
- Ten sam składnik z kilku posiłków występuje na liście raz, z sumą ilości
- Plan każdego dnia pokazuje sumę kcal/B/T/W na tle celu
- Po akcji w czacie członek widzi, co asystent dodał lub zmienił

### US-02: Tworzę przepis z linku w czacie

- **Given** zalogowany członek z linkiem do strony z przepisem
- **When** wkleja link w czacie i prosi o dodanie przepisu
- **Then** asystent pokazuje szkic: nazwę, składniki z ilościami, kroki i wyliczone kcal/B/T/W — a przepis trafia do bazy dopiero po zatwierdzeniu przez członka

#### Acceptance Criteria
- Bez zatwierdzenia nic nie jest zapisywane do bazy
- Strona bez przepisu → komunikat z wyjaśnieniem; nic nie jest zapisywane
- Brak ilości lub porcji → asystent wskazuje brakujące pola do uzupełnienia przez członka; nic nie jest zapisywane automatycznie

## Functional Requirements

### Konta i dostęp
- FR-001: Osoba może założyć konto e-mailem i hasłem (rejestracja otwarta). Priority: must-have
  > Socratic: Rozważono rejestrację tylko z zaproszenia / konta zakładane przez admina. Resolution: bez kontrargumentu — zostaje otwarta rejestracja.
- FR-002: Członek pozostaje zalogowany przez bardzo długi czas. Priority: must-have
  > Socratic: Rozważono ryzyko zgubionego telefonu przy bardzo długiej sesji. Resolution: bez kontrargumentu — wygoda ważniejsza.
- FR-003: Admin może wysłać zaproszenie do aplikacji. Priority: nice-to-have
  > Socratic: Kontrargument: przydatne, ale niepotrzebne do pierwszej listy zakupów. Resolution: obniżone do nice-to-have.
- FR-004: Admin może usunąć konto użytkownika. Priority: nice-to-have
  > Socratic: Kontrargument: przy 3 osobach usunięcie konta można zrobić ręcznie poza aplikacją. Resolution: obniżone do nice-to-have.
- FR-005: Admin może wysłać link resetu hasła. Priority: nice-to-have
  > Socratic: Kontrargument: przy długiej sesji (FR-002) reset będzie rzadki; na v1 ręcznie. Resolution: obniżone do nice-to-have.

### Preferencje
- FR-006: Członek może ustawić dzienny cel kcal i liczbę posiłków dziennie. Priority: must-have
  > Socratic: Rozważono, że liczba posiłków nic nie zmienia w v1 i że brak celów makro. Resolution: bez kontrargumentu — zostaje jak jest.

### Biblioteka przepisów
- FR-007: Członek może dodać przepis formularzem: składniki z ilościami, opis z krokami, opcjonalnie zdjęcie. Priority: must-have
  > Socratic: Kontrargument: wymagane zdjęcie spowalnia dodawanie; przepis bez zdjęcia też tworzy listę zakupów. Resolution: zdjęcie opcjonalne.
- FR-008: Członek widzi kcal/B/T/W przepisu wyliczone ze składników. Priority: must-have
  > Socratic: Rozważono koszt źródła danych o produktach (Open Question 3). Resolution: bez kontrargumentu — zostaje.
- FR-009: Członek może przeszukiwać własną bazę (wyniki bez cudzych przepisów). Priority: must-have
  > Socratic: Rozważono, że na start wystarczy lista/filtr. Resolution: bez kontrargumentu — zostaje.
- FR-010: Członek może przeglądać biblioteki innych członków. Priority: nice-to-have
  > Socratic: Kontrargument: pierwsza lista zakupów nie wymaga cudzych bibliotek. Resolution: całe współdzielenie bibliotek przeniesione do v2 (razem z FR-011).
- FR-011: Członek może dodać cudzy przepis do swojej bazy jako odnośnik. Priority: nice-to-have
  > Socratic: Kontrargument: jeśli przeglądanie bibliotek jest w v2, dodawanie też. Resolution: przeniesione do v2 razem z FR-010.
- FR-022: Członek może edytować i usuwać własne przepisy. Priority: must-have
  > Socratic: Rozważono, że usunięcie przepisu użytego w planach zmienia listy. Resolution: bez kontrargumentu — zostaje.

### Plan posiłków
- FR-012: Członek może dodać posiłek z bazy do planu wybranego dnia. Priority: must-have
  > Socratic: Rozważono brak wyboru liczby porcji w planie. Resolution: bez kontrargumentu — zostaje.
- FR-013: Członek widzi sumę kcal/B/T/W dnia na tle celu. Priority: must-have
  > Socratic: Rozważono rozjazd porcja vs przepis. Resolution: bez kontrargumentu — zostaje.
- FR-014: Członek może przeglądać plany z minionych dni. Priority: must-have
  > Socratic: Rozważono obniżenie do nice-to-have. Resolution: bez kontrargumentu — użytkownik chce widzieć, co miał w planie kilka dni temu.
- FR-023: Członek może usunąć posiłek z planu dnia. Priority: must-have
  > Socratic: Kontrargument: przenoszenie to dodatkowa praca, a usuń + dodaj daje ten sam efekt. Resolution: FR podzielony — usuwanie zostaje must-have, przenoszenie wydzielone do FR-025.
- FR-025: Członek może przenieść posiłek z planu na inny dzień. Priority: nice-to-have
  > Socratic: Rozważono, że czat może zastąpić ręczne przenoszenie. Resolution: bez kontrargumentu — zostaje jako nice-to-have.

### Lista zakupów
- FR-015: Członek może zaznaczyć dni i dostać listę zakupów (co i ile) z posiłków tych dni. Priority: must-have
  > Socratic: Kontrargument: różne jednostki (sztuki, gramy, łyżki) tego samego składnika mogą dać błędną sumę. Resolution: wspólna jednostka to gramy — sztuki i miary (np. jajko, łyżka, łyżeczka) są przeliczane na gramy według stałych w aplikacji; na liście obok miary domowej pojawia się waga (np. „2 jajka — ok. 60 g”), tak jak w dotychczas używanych aplikacjach.
- FR-024: Członek może odhaczać kupione pozycje na liście zakupów. Priority: must-have
  > Socratic: Rozważono obniżenie do nice-to-have. Resolution: bez kontrargumentu — wynika wprost z guardrail „jedną ręką w sklepie”.

### Asystent (czat tekstowy)
- FR-016: Członek może poleceniem w czacie dodać przepis do bazy. Priority: must-have
  > Socratic: Rozważono, że dubluje FR-019 i jest wolniejsze niż formularz. Resolution: zostaje, z tym samym szkicem do zatwierdzenia co import z linku (US-02).
- FR-017: Członek może poleceniem w czacie dodać danie do planu dnia. Priority: must-have
  > Socratic: Kontrargument: niejednoznaczne nazwy („dodaj owsiankę”, gdy jest kilka). Resolution: asystent dopytuje na podstawie kontekstu, o które danie chodzi, zamiast zgadywać.
- FR-018: Członek może poleceniem w czacie utworzyć listę zakupów dla wskazanych dni. Priority: must-have
  > Socratic: Rozważono, że to tylko jeden przycisk. Resolution: bez kontrargumentu — „plan na pon–śr i lista” jednym poleceniem to sedno czatu.
- FR-019: Członek może w czacie utworzyć przepis z linku do strony (kroki, składniki, makro). Priority: must-have
  > Socratic: Rozważono nierówną czytelność stron. Resolution: bez kontrargumentu — zostaje.
- FR-020: Członek może w czacie utworzyć przepis z linku z Instagrama/Facebooka. Priority: nice-to-have
  > Socratic: Kontrargument: przepis bywa tylko w nagraniu lub komentarzach. Resolution: zostaje; jeśli opis/bio nie wystarczy, asystent informuje, jakie informacje udało się zdobyć, i pyta, czy na ich podstawie utworzyć przepis.
- FR-021: Członek zatwierdza każdą zmianę, którą asystent chce wprowadzić w bazie lub planie, zanim zostanie zapisana. Priority: must-have
  > Socratic: Kontrargument: samo pokazanie zmian po fakcie nie wystarczy, gdy asystent się pomyli. Resolution: każda zmiana z czatu jest szkicem do zatwierdzenia, jak w US-02.

## Non-Functional Requirements

- MealMate uruchamia się z ikony na ekranie głównym telefonu i działa na pełnym ekranie, bez interfejsu przeglądarki (jak Luncher).
- Miesięczny koszt asystenta AI dla wszystkich użytkowników łącznie nie przekracza 10 USD.

## Business Logic

Aplikacja zamienia posiłki zaplanowane na wybrane dni w jedną listę zakupów, na której każdy składnik występuje raz, z łączną ilością w gramach.

Wejście: posiłki z planu zaznaczonych dni oraz składniki każdego przepisu z ilościami w gramach, sztukach lub miarach domowych (łyżka, łyżeczka). Wyjście: lista zakupów — składnik, suma w gramach, obok miara domowa (np. „2 jajka — ok. 60 g”); sztuki i miary są przeliczane na gramy według stałych w aplikacji.

Członek spotyka regułę, gdy zaznacza dni (lub prosi o listę w czacie), dostaje listę i odhacza pozycje w sklepie. Te same wyliczenia dają kcal/B/T/W przepisu i sumę dnia na tle celu kcal.

Reguła v2 (poza MVP): rekomendacja — na podstawie opisu „na co mam ochotę” i celu kcal aplikacja uzupełnia dzień posiłkami.

## Access Control

Konto zakładane przez e-mail i hasło; użytkownik pozostaje zalogowany przez bardzo długi czas. Rejestracja jest otwarta — każdy z linkiem może od razu założyć konto.

| Rola | Może |
| --- | --- |
| Członek | Zarządzać własną biblioteką przepisów, własnymi planami i listami zakupów; (v2) przeglądać biblioteki innych członków i dodać cudzy przepis do swojej bazy jako odnośnik do oryginału. |
| Admin | Konto wyłącznie do zarządzania dostępem (nie korzysta z funkcji posiłkowych): wysyła zaproszenie do aplikacji, usuwa konto użytkownika, wysyła link resetu hasła — wszystkie trzy jako nice-to-have (FR-003–FR-005). |

- (v2) Biblioteki przepisów są widoczne tylko dla zalogowanych członków; w v1 każdy widzi tylko własną bazę; niezalogowana osoba nie widzi żadnych danych i jest kierowana do logowania/rejestracji.
- Wyszukiwanie we własnej bazie przepisów zwraca tylko własne przepisy (oraz dodane odnośniki) — cudze biblioteki przegląda się osobno.

Świadomie zaakceptowane kompromisy (do `## Open Questions`):

1. Otwarta rejestracja przy grupie docelowej „rodzina”: w v1 obca osoba widzi tylko własną bazę; od v2 (współdzielone biblioteki) zobaczy biblioteki wszystkich członków.
2. Dodanie cudzego przepisu jako odnośnik: zmiana lub usunięcie przepisu przez autora zmienia plan i listę zakupów osoby, która go dodała; nie można go dopasować do siebie.

## Non-Goals

- Brak rekomendacji i układania diety przez AI — aplikacja nie podpowiada, co zjeść; to reguła v2.
- Brak monetyzacji i publikacji w sklepach z aplikacjami — bez subskrypcji, płatności, reklam, App Store / Google Play; produkt dla zamkniętego grona.
- Brak pobierania danych z innych aplikacji (Centrum Respo, Luncher itp.) — ryzyko regulaminowe i kruchość (Open Question 4).
- Brak śledzenia spożycia, poleceń głosowych i tworzenia przepisu ze zdjęcia przez AI w v1 — poza przepływem MVP; kandydaci do v2.

## Open Questions (robocze)

1. **Otwarta rejestracja przy grupie „rodzina”** — w v1 każdy członek widzi tylko własną bazę, więc obca osoba po rejestracji nie ma dostępu do cudzych przepisów. Ryzyko dotyczy v2: po włączeniu współdzielonych bibliotek (FR-010, FR-011) obca osoba zobaczy biblioteki wszystkich członków. Zaakceptowane świadomie w fazie 2; do ponownej decyzji przed v2. Owner: użytkownik.
2. **Dodanie cudzego przepisu jako odnośnik** — zmiana/usunięcie przez autora zmienia plan i listę osoby, która go dodała. Zaakceptowane świadomie w fazie 2. Owner: użytkownik.
3. **Źródło wartości odżywczych składników** — kcal/B/T/W liczone ze składników wymagają danych o produktach; źródło nieustalone. Owner: użytkownik.
4. **Zapełnianie biblioteki przez pobieranie danych z innych aplikacji (Centrum Respo, Luncher)** — możliwy konflikt z ich regulaminem i kruchość; nie jest wymaganiem MVP. Owner: użytkownik.
5. **Rola admina w v1** — wszystkie uprawnienia admina (FR-003–FR-005) są nice-to-have; w v1 admin nie ma żadnej możliwości must-have. Czy konto admina jest potrzebne w v1? Owner: użytkownik.
6. **Zapomniane hasło w v1** — reset przez admina jest nice-to-have, a samodzielnego resetu nie ma w zakresie; członek, który zapomni hasła, nie odzyska dostępu w aplikacji. Owner: użytkownik.
7. **Wartość dla persony drugorzędnej w v1** — współdzielenie bibliotek (FR-010, FR-011) przeniesione do v2; w v1 żona i teściowa mają tylko własne bazy, a ich przepisy nie trafiają do biblioteki użytkownika głównego. Owner: użytkownik.
8. **Stałe przeliczników na gramy** — skąd pochodzą średnie wagi sztuk i miar domowych (jajko, łyżka, łyżeczka) i co, gdy składnika nie ma w przelicznikach. Owner: użytkownik.
9. **Platformy telefonów** — czy pełnoekranowe uruchamianie z ekranu głównego ma działać na iPhone, Androidzie czy obu (zależy od telefonów członków rodziny). Owner: użytkownik.

## Quality cross-check

Run on 2026-10-09 — status: accepted. Access Control, Business Logic (one-sentence rule), project artifacts, timeline-cost (mvp_weeks: 3), Non-Goals: all present. Preserved behavior: n/a (greenfield). No gaps; open questions above carry forward to the PRD.
