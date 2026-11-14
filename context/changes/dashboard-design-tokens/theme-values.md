# Wartości motywu — dashboard-design-tokens

Surowe wartości tokenów motywu ciemnego (`.dark` w `src/styles/global.css`) i ich źródła. Kolejna sesja bierze
wartości stąd, a nie wymyśla nowych.

Aplikacja ma tylko motyw ciemny: `.dark` jest włączony dla całego dokumentu przez `<html lang={lang} class="dark">`
w `src/layouts/Layout.astro`. Wartości w `:root` (jasne, ze startera) pozostają bez zmian i nie są używane.

Kolumna „Kontrast” została uzupełniona w fazie 4 (szczegóły w sekcji „Kontrola kontrastu”). Wszystkie pary spełniają
progi, więc żadna wartość nie została skorygowana — wartości poniżej są końcowe.

| Token                        | Wartość `.dark`                    | Źródło                                                                              | Kontrast (faza 4)                                                                           |
| ---------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `--background`               | `oklch(0.166 0.026 269.4)`         | hex `#0a0e1a` z dawnego `bg-cosmic` (stop początkowy i końcowy)                     | tło: `--ring` 6,91:1                                                                        |
| `--background-accent` (nowy) | `oklch(0.201 0.041 269.8)`         | hex `#0f1529` — środkowy stop dawnego `bg-cosmic`; w `:root` = `var(--background)`  | tło (najgorszy przypadek): `--ring` 6,50:1                                                  |
| `--card`                     | `oklch(1 0 0 / 8%)`                | szklana karta ≈ `bg-white/5`–`bg-white/10` z literałów stron                        | tło tekstu; po nałożeniu: `#1e212c` nad `--background`, `#22283a` nad `--background-accent` |
| `--card-foreground`          | `oklch(0.985 0 0)`                 | bez zmian (wartość shadcn `.dark`) ≈ `text-white`                                   | 14,08:1 na karcie — PASS (≥ 4,5)                                                            |
| `--foreground`               | `oklch(0.985 0 0)`                 | bez zmian (wartość shadcn `.dark`) ≈ `text-white`                                   | 14,08:1 na karcie — PASS (≥ 4,5)                                                            |
| `--primary`                  | `oklch(0.558 0.288 302.321)`       | Tailwind `purple-600`, `node_modules/tailwindcss/theme.css:172`                     | tło dla `--primary-foreground`: 5,30:1                                                      |
| `--primary-foreground`       | `oklch(0.985 0 0)`                 | biały tekst na CTA (`text-white` na `bg-purple-600`)                                | 5,30:1 na `--primary` — PASS (≥ 4,5)                                                        |
| `--muted-foreground`         | `oklch(0.932 0.032 255.585 / 75%)` | ≈ `text-blue-100/80`; Tailwind `blue-100`, `node_modules/tailwindcss/theme.css:131` | 7,44:1 na karcie — PASS (≥ 4,5)                                                             |
| `--destructive`              | `oklch(0.704 0.191 22.216)`        | bez zmian (wartość shadcn `.dark`); stan błędu w karcie celu (faza 4)               | 5,08:1 na karcie — PASS (≥ 4,5)                                                             |
| `--ring`                     | `oklch(0.714 0.203 305.504)`       | Tailwind `purple-400`, `node_modules/tailwindcss/theme.css:170`                     | 6,50:1 na tle, 5,27:1 na karcie — PASS (≥ 3)                                                |
| `--input`                    | `oklch(1 0 0 / 20%)`               | ≈ `border-white/20` w przyciskach outline na `/chat`                                | — (nie dotyczy)                                                                             |
| `--border`                   | `oklch(1 0 0 / 10%)`               | bez zmian (wartość shadcn `.dark`) ≈ `border-white/10`                              | — (nie dotyczy)                                                                             |

Wartości w kolumnie kontrastu to najgorszy przypadek — karta nad jaśniejszym stopem gradientu (`--background-accent`).

Pozostałe tokeny `.dark` (`--popover*`, `--secondary*`, `--muted`, `--accent*`, `--chart-*`, `--sidebar-*`) mają
wartości domyślne shadcn (new-york, neutral) i nie zostały zmienione w tej zmianie.

Hover: wariant `ghost` („Wyloguj się”) używa `--accent` z kryciem 50% (`dark:hover:bg-accent/50`, wartość `.dark`
bez zmian: `oklch(0.269 0 0)`), wariant `outline` („Zmień”, „Ustaw cel”, „Spróbuj ponownie”) w trybie ciemnym
zmienia tło z `--input` 30% na `--input` 50% (`dark:hover:bg-input/50`), a `default` („Asystent”) na `--primary` 90%.
Zmiany są widoczne, ale subtelne: outline na karcie `#2b2f39` → `#343741` (1,14:1), ghost na tle `#0f1529` →
`#1b1e27` (1,08:1), primary → primary/90 (1,15:1).

## Kontrola kontrastu

| Para                                  | Nad `--background` | Nad `--background-accent` | Próg  | Wynik |
| ------------------------------------- | ------------------ | ------------------------- | ----- | ----- |
| `--primary-foreground` na `--primary` | 5,30:1             | 5,30:1                    | 4,5:1 | PASS  |
| `--foreground` na `--card`            | 15,35:1            | 14,08:1                   | 4,5:1 | PASS  |
| `--muted-foreground` na `--card`      | 7,96:1             | 7,44:1                    | 4,5:1 | PASS  |
| `--destructive` na `--card`           | 5,54:1             | 5,08:1                    | 4,5:1 | PASS  |
| `--ring` na `--background`            | 6,91:1             | 6,50:1                    | 3:1   | PASS  |
| `--ring` na `--card`                  | 5,75:1             | 5,27:1                    | 3:1   | PASS  |

Metoda: oklch → OKLab → linear sRGB (przycięcie do gamutu sRGB) → sRGB z korekcją gamma; luminancja względna wg
WCAG 2.x (`L = 0,2126 R + 0,7152 G + 0,0722 B` na składowych linearyzowanych), kontrast `(L1 + 0,05) / (L2 + 0,05)`.
Kolory półprzezroczyste nałożone kanałami sRGB (jak w przeglądarce): `--card` (biel 8%) nad `--background` i nad
`--background-accent`; `--muted-foreground` (75%) nad tak otrzymanym kolorem karty. Wynik wiersza w tabeli tokenów
to gorsza z dwóch wartości.

Uwaga (pierścień fokusu): `buttonVariants` rysował pierścień jako `focus-visible:ring-ring/50` (3 px, krycie 50%),
co dawało 2,53:1 na tle i 2,36:1 na karcie — poniżej progu 3:1 dla przycisków bez obramowania („Asystent”,
„Wyloguj się”). **Poprawione w fazie 4 (decyzja użytkownika):** w `src/components/ui/button.tsx` klasa bazowa to
teraz `focus-visible:ring-ring` (pełne krycie), więc pierścień ma kontrast tokenu `--ring`: 6,50:1 na tle i 5,27:1
na karcie. Zmiana obejmuje wszystkie użycia przycisku (dashboard, czat, auth) i odbiega od domyślnego shadcn.
Wariant `outline` nadal zmienia też obramowanie na `--ring` (`focus-visible:border-ring`).
