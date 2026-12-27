# CaloVision PWA v6 — Inteligentny podział modeli AI

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z bazą IndexedDB na urządzeniu.

## Nowości w wersji v6
- **Osobna kolejka modeli dla dań z talerza (zdjęcia posiłków):**
  1. Pierwszy wybór (domyślnie): **`gemini-helium`** (najdokładniejsza analiza złożonych talerzy i ukrytych tłuszczów — 20/dzień).
  2. Po wykorzystaniu limitu (`429`) lub błędzie serwera (`503`): automatyczne przełączenie na **`gemini-4-hydrogen`** (kolejne 20/dzień).
  3. Po wyczerpaniu obu pul (gdy Auto-retry aktywne): płynne przejście na model domyślny **`gemini-3.5-flash-lite`** (500/dzień).
  4. W **Ustawieniach** możesz w każdej chwili ręcznie zmienić oba modele dla talerza na dowolny inny z listy (w tym `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemma-4-31b-it`) albo wpisać własną nazwę modelu.
- **Domyślny `gemini-3.5-flash-lite` dla pozostałych zdjęć i zadań:**
  - Etykiety / pudełka cateringowe (tryb OCR), opisy tekstowe / dyktowanie bez zdjęcia oraz Asystent „Domknij makro” korzystają domyślnie z **`gemini-3.5-flash-lite`** (500 zapytań/dzień).
- **Licznik użycia per model + podgląd aktywnego modelu:**
  - W oknie dodawania od razu widać aktywną ścieżkę (np. `🍽️ Danie z talerza: gemini-helium → gemini-4-hydrogen → gemini-3.5-flash-lite`), a na ekranie wyniku etykietę użytego modelu (`AI: helium`).
  - W Ustawieniach widoczne są dzienne pigułki zużycia osobno dla każdego modelu (`helium: X/20`, `4-hydrogen: Y/20`, `3.5-flash-lite: Z/500`).
- **Poprawka Google Search Grounding przy błędzie 429:**
  - Domyślnie wyłączone na Free Tier (można włączyć w 1 klik), a jeśli zostanie włączone na koncie bez płatności Tier 1 i zwróci `429`, aplikacja automatycznie przechodzi w tryb standardowy zamiast przerywać błędem.

## Jak zaktualizować na GitHub Pages
1. Rozpakuj `calo_vision_pwa_v6.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files** i przeciągnij całą zawartość folderu (`index.html`, `manifest.json`, `sw.js`, `README.md` oraz foldery `css`, `js`, `icons`).
3. Kliknij **Commit changes**, poczekaj ~1 min na zielony znacznik w **Actions** i otwórz aplikację na telefonie — u góry pojawi się baner **„✨ Dostępna nowa wersja aplikacji — Odśwież teraz”**.
