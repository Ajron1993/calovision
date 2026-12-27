# CaloVision PWA v2 (Etap 1) — AI Licznik Kalorii

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z integracją Gemini REST API i bazą IndexedDB na urządzeniu.

## Nowości w wersji v2 (Etap 1)
- **Auto-retry z modelem zapasowym po 1 nieudanej próbie:** w razie błędu `503` / `429` / timeout aplikacja automatycznie przełącza się na model zapasowy (domyślnie `gemini-3.5-flash-lite`). Można wyłączyć jednym kliknięciem w Ustawieniach.
- **Lokalny licznik zapytań AI (`AI: X`):** zliczanie zapytań w bieżącym dniu API (reset ok. 9:00 czasu polskiego).
- **Tryb „Skanuj etykietę / Catering”:** dedykowany prompt OCR do odczytu tabel wartości odżywczych i pudełek cateringowych.
- **Proporcjonalne przeliczanie wagi składników:** zmiana gramatury składnika w edytorze automatycznie skaluje jego kcal, B, T, W oraz sumę całego posiłku.
- **Grupowanie posiłków po porach dnia** (z sumą kcal/białka każdej pory i przyciskiem `+`), **„Skopiuj z wczoraj”**, **podgląd zdjęcia na pełnym ekranie**, **gesty przesuwania dni (swipe)** oraz **automatyczne czyszczenie starych miniatur** (wpisy i makro zostają).

## Jak zaktualizować na GitHub Pages
1. Rozpakuj archiwum `calo_vision_pwa_v2.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files**.
3. Przeciągnij wszystkie pliki i foldery z wnętrza `calo_vision_pwa` (`index.html`, `manifest.json`, `sw.js`, `README.md`, `css`, `js`, `icons`) — GitHub automatycznie nadpisze zmienione pliki.
4. Kliknij **Commit changes**, poczekaj ok. 1 minutę na zielony status w **Actions**, a następnie odśwież aplikację na telefonie. Twoje zapisane posiłki i klucz API w IndexedDB pozostają nienaruszone.
