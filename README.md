# CaloVision PWA v8 — Pakiet 1 (Natywny UX) + Pakiet 3 (Analityka Pro)

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z bazą IndexedDB na urządzeniu.

## Nowości w wersji v8

### Pakiet 1 — Natywny wygląd i UX
- **Jednolite, monochromatyczne ikony wektorowe `<svg>` (`js/icons.js`):** zastąpiono wszystkie systemowe emoji spójnym zestawem ikon wektorowych w całym interfejsie (nawigacja, akcje, pory dnia, modale, ustawienia).
- **Obsługa gestu „Wstecz” na Androidzie (`History API`):** przesunięcie palcem od krawędzi ekranu zamyka aktywny modal, skaner EAN, podgląd zdjęcia lub menu `+` zamiast zamykać całą aplikację.
- **Usuwanie z paskiem „Cofnij” (Undo Toast):** usunięcie posiłku, ulubionego produktu lub pomiaru wagi działa natychmiast bez okienek przeglądarki `confirm()`, a przez 5,5 sekundy pozwala jednym kliknięciem przywrócić wpis.
- **Czystszy ekran „Dziś” + menu pod przyciskiem `+` (Speed-Dial):** jeden kompaktowy rząd 4 akcji pod paskiem Pro (lista posiłków jest widoczna od razu) oraz rozwijany arkusz wszystkich 8 akcji pod dolnym `+`.
- **Interaktywny pierścień kalorii:** dotknięcie pierścienia przełącza widok między **Pozostało** a **Zjedzono (% celu)**.

### Pakiet 3 — Analityka Pro + inteligentniejsze „Domknij makro”
- **Dotykowe wykresy SVG na telefonie:** dotknięcie dowolnego dnia na wykresie wagi lub historii podświetla dzień i pokazuje dokładny pasek odczytu (a z wykresu historii pozwala jednym kliknięciem przejść do wybranego dnia).
- **Przełącznik Kalorie / Białko oraz zakresy `7d / 14d / 30d`** na obu wykresach w zakładce Historia.
- **Automatyczna estymacja realnego TDEE:** wyliczana z 7-dniowej średniej kroczącej wagi (`MA7`) i średniej kaloryczności z ostatnich 7–28 dni, wraz z tempem zmiany wagi (`kg/tydz.`), bilansem względem celu oraz wskaźnikiem postępu podczas zbierania danych.
- **Cache ostatnich propozycji + klikalne Ulubione w „Domknij makro”:** ponowne otwarcie okna bez zmiany bilansu dnia przywraca ostatnie 3 propozycje za 0 zapytań AI, a klikalne pigułki Ulubionych pozwalają jednym dotknięciem wskazać bazowe produkty.

## Jak zaktualizować na GitHub Pages
1. Rozpakuj `calo_vision_pwa_v8.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files** i przeciągnij całą zawartość folderu (`index.html`, `manifest.json`, `sw.js`, `README.md` oraz foldery `css`, `js`, `icons` — w tym nowy `js/icons.js`).
3. Kliknij **Commit changes**, poczekaj ~1 min na zielony znacznik w **Actions** i na telefonie kliknij baner **Odśwież teraz** (Service Worker `v9`).
