# CaloVision PWA v7 — Makro składników oraz waga przed/po obróbce

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z bazą IndexedDB na urządzeniu.

## Nowości w wersji v7
- **Waga przed i po obróbce termicznej w Asystencie „Domknij makro” (`js/gemini.js`, `js/pro.js`):**
  - Dla składników zmieniających masę podczas gotowania, pieczenia lub smażenia (mięso, drób, ryby, ryż, makaron, kasze) aplikacja podaje jasno obie wersje wagowe — np. `⚖️ surowy: 200 g • po upieczeniu/usmażeniu: ~150 g` oraz `⚖️ suchy: 80 g • po ugotowaniu: ~224 g`.
  - Działa dwupoziomowo: model Gemini zwraca ustrukturyzowane pola wagi przed i po obróbce, a dodatkowy mechanizm w kodzie JS automatycznie dopisuje przeliczenie, gdyby model pominął je dla typowego mięsa, ryby, ryżu, kaszy lub makaronu.
- **Pełne makro przy każdym składniku (B / T / W + kcal):**
  - Pod każdym składnikiem na kartach propozycji „Domknij makro” widać teraz od razu jego dokładne **Białko, Tłuszcz i Węglowodany** (obok wagi i kalorii), bez konieczności wchodzenia w „Edytuj gramy”.

## Jak zaktualizować na GitHub Pages
1. Rozpakuj `calo_vision_pwa_v7.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files** i przeciągnij całą zawartość folderu (`index.html`, `manifest.json`, `sw.js`, `README.md` oraz foldery `css`, `js`, `icons`).
3. Kliknij **Commit changes**, poczekaj ok. 1 minutę na zielony znacznik w **Actions** i odśwież aplikację na telefonie (u góry pojawi się baner **„✨ Dostępna nowa wersja aplikacji — Odśwież teraz”**).
