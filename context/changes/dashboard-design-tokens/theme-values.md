# Wartości motywu — dashboard-design-tokens

Surowe wartości tokenów motywu ciemnego (`.dark` w `src/styles/global.css`) i ich źródła. Kolejna sesja bierze
wartości stąd, a nie wymyśla nowych.

Aplikacja ma tylko motyw ciemny: `.dark` jest włączony dla całego dokumentu przez `<html lang={lang} class="dark">`
w `src/layouts/Layout.astro`. Wartości w `:root` (jasne, ze startera) pozostają bez zmian i nie są używane.

Kolumna „Kontrast” zostanie uzupełniona w fazie 4; jeśli kontrola kontrastu przesunie wartość, ten plik zawiera
wartość końcową.

| Token                        | Wartość `.dark`                    | Źródło                                                                              | Kontrast (faza 4)         |
| ---------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------- | ------------------------- |
| `--background`               | `oklch(0.166 0.026 269.4)`         | hex `#0a0e1a` z dawnego `bg-cosmic` (stop początkowy i końcowy)                     | do uzupełnienia w fazie 4 |
| `--background-accent` (nowy) | `oklch(0.201 0.041 269.8)`         | hex `#0f1529` — środkowy stop dawnego `bg-cosmic`; w `:root` = `var(--background)`  | do uzupełnienia w fazie 4 |
| `--card`                     | `oklch(1 0 0 / 8%)`                | szklana karta ≈ `bg-white/5`–`bg-white/10` z literałów stron                        | do uzupełnienia w fazie 4 |
| `--card-foreground`          | `oklch(0.985 0 0)`                 | bez zmian (wartość shadcn `.dark`) ≈ `text-white`                                   | do uzupełnienia w fazie 4 |
| `--foreground`               | `oklch(0.985 0 0)`                 | bez zmian (wartość shadcn `.dark`) ≈ `text-white`                                   | do uzupełnienia w fazie 4 |
| `--primary`                  | `oklch(0.558 0.288 302.321)`       | Tailwind `purple-600`, `node_modules/tailwindcss/theme.css:172`                     | do uzupełnienia w fazie 4 |
| `--primary-foreground`       | `oklch(0.985 0 0)`                 | biały tekst na CTA (`text-white` na `bg-purple-600`)                                | do uzupełnienia w fazie 4 |
| `--muted-foreground`         | `oklch(0.932 0.032 255.585 / 75%)` | ≈ `text-blue-100/80`; Tailwind `blue-100`, `node_modules/tailwindcss/theme.css:131` | do uzupełnienia w fazie 4 |
| `--ring`                     | `oklch(0.714 0.203 305.504)`       | Tailwind `purple-400`, `node_modules/tailwindcss/theme.css:170`                     | do uzupełnienia w fazie 4 |
| `--input`                    | `oklch(1 0 0 / 20%)`               | ≈ `border-white/20` w przyciskach outline na `/chat`                                | do uzupełnienia w fazie 4 |
| `--border`                   | `oklch(1 0 0 / 10%)`               | bez zmian (wartość shadcn `.dark`) ≈ `border-white/10`                              | do uzupełnienia w fazie 4 |

Pozostałe tokeny `.dark` (`--popover*`, `--secondary*`, `--muted`, `--accent*`, `--destructive`, `--chart-*`,
`--sidebar-*`) mają wartości domyślne shadcn (new-york, neutral) i nie zostały zmienione w tej zmianie.

## Tło `bg-cosmic`

`@utility bg-cosmic` w `src/styles/global.css` buduje gradient z tokenów zamiast hex:
`linear-gradient(to bottom, var(--background), var(--background-accent), var(--background))`.
Dawna definicja: `linear-gradient(to bottom, #0a0e1a, #0f1529, #0a0e1a)`.

Konwersja hex → oklch: standardowa ścieżka sRGB → linear sRGB → OKLab → OKLCH, zaokrąglenie do 3 miejsc (L, C)
i 1 miejsca (H).
