# CaloVision PWA v4 (Etap 3) — Kompletny AI Licznik Kalorii

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z lokalną bazą IndexedDB na urządzeniu.

## Nowości w wersji v4 (Etap 3)
- **Asystent „Domknij makro” (`🎯 Domknij makro`):**
  - Pobiera dokładną resztę dziennych kalorii oraz makro (B/T/W) i generuje przez Gemini 3 szybkie propozycje posiłków dopasowane pod brakujące liczby (z uwzględnieniem Twoich *Ulubionych produktów* i kontekstu dietetycznego).
  - Filtry jednym kliknięciem (`⚡ Do 5 min`, `🍓 Na słodko`, `🥪 Wytrawne`, `💪 Max białka`) + pole własnych składników.
  - Pełne wsparcie dla **auto-retry** z modelem zapasowym po 1 nieudanej próbie.
  - Każdą propozycję dodajesz do dnia jednym kliknięciem (**+ Dodaj do dnia**) albo otwierasz w edytorze (**Edytuj gramy**).
- **Tracker masy ciała z wykresem 7-dniowej średniej kroczącej vs średnia kaloryczność (`⚖️ Waga` + zakładka `Historia`):**
  - Szybki wpis porannej wagi prosto z ekranu głównego (kafelek `⚖️ Waga dziś`) lub z zakładki `Historia`.
  - Dwuośny wykres SVG (`14 dni` / `30 dni`): dzienne pomiary wagi (punkty), gładka linia **7-dniowej średniej kroczącej** (wygładzająca wahania wody) oraz słupki dziennych kalorii z linią **średniej kaloryczności** w wybranym okresie.
  - 4 kafelki KPI: ostatnia waga, aktualna średnia 7-dniowa, zmiana średniej 7d tydzień-do-tygodnia oraz średnie kalorie.
  - Kopia zapasowa JSON zapisuje i przywraca teraz posiłki, ulubione produkty oraz historię pomiarów wagi.

## Jak zaktualizować na GitHub Pages
1. Rozpakuj `calo_vision_pwa_v4.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files**.
3. Przeciągnij całą zawartość folderu `calo_vision_pwa` (`index.html`, `manifest.json`, `sw.js`, `README.md` oraz foldery `css`, `js`, `icons`) — GitHub nadpisze zmienione pliki i doda nowy `js/pro.js`.
4. Kliknij **Commit changes**, poczekaj ok. 1 minutę na zielony znacznik w **Actions** i odśwież aplikację na telefonie (1–2 razy, żeby Service Worker `v5` pobrał nową wersję). Baza IndexedDB automatycznie zaktualizuje się z `v2` do `v3` bez utraty żadnych posiłków, produktów ani klucza API.
