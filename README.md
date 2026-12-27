# CaloVision PWA — Samodzielny AI Licznik Kalorii (bez komputera i bez Pythona)

W pełni samodzielna aplikacja **PWA** w stylu **Calo** działająca bezpośrednio na telefonie i komputerze, bez własnego serwera.

## Jak działa i dlaczego jest bezpieczna?
- **Brak backendu i brak klucza w kodzie:** Na GitHub Pages lub Cloudflare Pages wrzucasz wyłącznie czysty interfejs (HTML/CSS/JS).
- **Twoje dane zostają tylko na Twoim urządzeniu:** Klucz Gemini API, posiłki, ustawienia i miniatury zdjęć zapisują się lokalnie w bazie przeglądarki (**IndexedDB**). Jeśli ktoś inny otworzy ten sam adres URL, zobaczy pustą aplikację bez Twoich posiłków i bez Twojego klucza API.
- **Opcjonalny PIN:** W zakładce **Ustawienia** możesz włączyć lokalny 4-cyfrowy PIN (haszowany SHA-256) na wypadek, gdyby ktoś korzystał z Twojego odblokowanego telefonu.
- **Dodatkowe ograniczenie klucza (polecane):** W Google Cloud Console / AI Studio możesz ograniczyć swój klucz API do swojej domeny (HTTP referrer, np. `https://twojnick.github.io/*`).

---

## Wdrożenie za darmo (3 minuty)

### Opcja A: Cloudflare Pages (najszybsza — metoda przeciągnij i upuść)
1. Załóż darmowe konto na [dash.cloudflare.com](https://dash.cloudflare.com/).
2. Wejdź w **Workers & Pages → Create → Pages → Direct Upload**.
3. Przeciągnij rozpakowany folder `calo_vision_pwa` i kliknij **Deploy site**.
4. Otrzymasz własny adres HTTPS (np. `https://calovision.pages.dev`).

### Opcja B: GitHub Pages
1. Utwórz nowe repozytorium na GitHubie (np. `calovision`).
2. Wrzuć całą zawartość folderu `calo_vision_pwa` (tak, aby `index.html` był w głównym katalogu repozytorium).
3. **NIGDY nie wpisuj swojego klucza API do plików w repozytorium!**
4. Wejdź w **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save**.
5. Po ~1 minucie aplikacja będzie dostępna pod adresem `https://TWOJ_NICK.github.io/calovision/`.

---

## Instalacja na telefonie (jak zwykła aplikacja)
1. Otwórz adres HTTPS w **Chrome (Android)** lub **Safari (iOS)**.
2. Wybierz z menu przeglądarki **Zainstaluj aplikację** / **Dodaj do ekranu głównego**.
3. Otwórz ikonę **CaloVision**, przejdź do **Ustawienia**, wklej klucz z [Google AI Studio](https://aistudio.google.com/apikey) i kliknij **Testuj połączenie** (po pomyślnym teście klucz i model zapiszą się automatycznie).

## Podgląd lokalny na komputerze (opcjonalnie)
```bash
cd calo_vision_pwa
python -m http.server 8080
```
Następnie otwórz `http://localhost:8080`.
