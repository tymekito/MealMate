---
change_id: ingredient-nutrition-editing
title: Uzupełnianie i edycja wartości odżywczych składnika z formularza i strony przepisu
status: archived
created: 2026-12-10
updated: 2026-12-10
archived_at: 2026-12-10T20:22:38Z
---

## Notes

B1: uzupełnianie i edycja wartości odżywczych składnika z formularza przepisu i strony przepisu.

Ustalone decyzje (od użytkownika, 2026-12-10):
- Formularz przepisu: nowy (nieistniejący w katalogu) składnik oznaczony na żółto + przycisk „Uzupełnij wartości”, który rozwija pola; wartości zapisują się razem z przepisem (atomowo, w save_recipe).
- Strona przepisu: ten sam przycisk przy każdym niepoliczonym składniku (brak wartości) — obsługuje składniki dodane przez asystenta AI i stare puste wiersze. Jeden wspólny komponent dla obu miejsc.
- Pola kcal, B, T, W w dwóch kolumnach: „na 100 g” i „na 1 kg”, sprzężone (×10 / ÷10). Zwykłe zaokrąglenie (half-up). B/T/W do 1 miejsca po przecinku. Kalorie ZAWSZE liczba całkowita (bez części dziesiętnej), wpisywane ręcznie z etykiety (nie wyliczane z makro). W bazie zapis na 100 g.
- Uprawnienia: katalog jest wspólny dla wszystkich kont; KAŻDY zalogowany może edytować wartości zawsze (także już wypełnione). Proponowane i do potwierdzenia w planie: kolumny updated_by / updated_at na ingredients, informacja „ostatnio zmienione przez…”.
- Ograniczenie w bazie: check wymuszający całkowite kcal_per_100g (obecne dane seed i prod są całkowite).
- Poza zakresem B1 (to B2): lista dozwolonych jednostek per składnik, stałe wagi jednostek objętości (1 ml = 1 g, łyżka 15 g, łyżeczka 5 g, szklanka 250 g), usunięcie przeliczników objętości per składnik, waga sztuki w formularzu składnika, migracja starych pozycji na gramy. B3 (opcjonalnie): scalanie duplikatów (Jajko/Jajka).

Kontekst: migracja 20261210170000_ingredient_catalog_data.sql wypełniła katalog na produkcji; katalog ma RLS select dla authenticated i insert (created_by = auth.uid()) z recipe_library; brak polityki update. RecipeForm.tsx:159 pokazuje dziś szary napis „nowy składnik — wartości odżywcze uzupełnisz później”. RecipeMacros.astro wypisuje niepoliczone składniki. Widoki recipes są objęte lint:ui (tokeny, bez palety/arbitralnych wartości).

Decyzje z planowania (2026-12-10), nadpisują powyższe tam, gdzie się różnią — szczegóły w `plan.md`: bez kolumn `updated_by`/`updated_at` i bez „ostatnio zmienione przez…”; zapis jedną ścieżką UPDATE (insert bez zmian, `save_recipe` dopisuje wartości); wypełnione wartości edytuje się tylko ze strony przepisu; ostatni zapis wygrywa; limity: kcal całkowite 0–900, B/T/W 0–100, suma B+T+W ≤ 101.
