# CaloVision PWA v5 — Pakiet „Dokładność i Stabilność”

Samodzielna aplikacja PWA (bez Pythona i bez serwera) z bazą IndexedDB na urządzeniu.

## Nowości w wersji v5
- **Ścisła matematyka składników + kcal przy każdym składniku:**
  - Suma posiłku (kcal, B, T, W, waga) jest zawsze wyliczana bezpośrednio z listy składników (koniec z rozjazdami AI między nagłówkiem a składnikami), a pojedyncze składniki przechodzą kontrolę energetyczną `4B + 9T + 4W`.
  - Na kartach Asystenta **„Domknij makro”** obok gramatury każdego składnika wyświetla się od razu jego dokładna kaloryczność.
- **Google Search Grounding w „Domknij makro” (z automatycznym fallbackiem):**
  - Gdy wpiszesz produkt markowy lub gotowiec ze sklepu (np. kanapkę z Żabki, produkt z Lidla/Biedronki), Gemini weryfikuje w wyszukiwarce Google jego prawdziwe makro i wagę przed ułożeniem posiłków oraz wyświetla źródła.
  - Przełącznik dostępny bezpośrednio w oknie „Domknij makro” i w Ustawieniach; jeśli wybrany model nie obsługuje narzędzia Search, aplikacja automatycznie przełącza się na standardowy tryb JSON.
- **Limit Ulubionych produktów zwiększony do 50 + sortowanie:**
  - Licznik `X / 50`, sortowanie (*Najczęstsze*, *Nazwa A–Z*, *Najwięcej białka*), brak dublowania kodów EAN oraz przekazywanie pełnej listy do 50 ulubionych produktów do Asystenta „Domknij makro”.
- **Stabilność i niezawodność (Audyt #1, #2, #3, #5, #7):**
  - Automatyczne przełączanie daty po północy (czas lokalny bez błędów UTC/zmiany czasu).
  - Blokada podwójnego kliknięcia przy zapisie oraz obsługa przecinka dziesiętnego (np. `88,5`).
  - Ochrona przed zapełnieniem pamięci (`QuotaExceededError`) — posiłek zapisuje się bez zdjęcia zamiast wyrzucać błąd.
  - Płynne aktualizacje PWA: baner **„Dostępna nowa wersja — Odśwież teraz”** + przycisk sprawdzania aktualizacji w Ustawieniach.
  - Bezpieczny import kopii zapasowej JSON z podglądem zawartości i automatycznym pomijaniem duplikatów.

## Jak zaktualizować na GitHub Pages
1. Rozpakuj `calo_vision_pwa_v5.zip` i wejdź do środka folderu `calo_vision_pwa`.
2. W repozytorium na GitHubie kliknij **Add file → Upload files**.
3. Przeciągnij całą zawartość folderu `calo_vision_pwa` (`index.html`, `manifest.json`, `sw.js`, `README.md` oraz foldery `css`, `js`, `icons`).
4. Kliknij **Commit changes**, poczekaj ~1 min na zielony znacznik w **Actions** i odśwież aplikację na telefonie (od wersji v5 kolejne aktualizacje będą już same wyświetlać baner „Odśwież teraz”).
