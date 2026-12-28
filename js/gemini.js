(function (global) {
  "use strict";

  const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

  const AVAILABLE_MODELS = [
    { id: "gemini-helium", label: "Gemini Helium (najlepszy do dań z talerza • 20/d)", freeRpd: 20 },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (b. dobry do talerza • 20/d)", freeRpd: 20 },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (etykiety/reszta • 500/d)", freeRpd: 500 },
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (dobry ogólny • 20/d)", freeRpd: 20 },
    { id: "gemma-4-31b-it", label: "Gemma 4 31B IT (duży darmowy zapas)", freeRpd: 14400 },
    { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite (starsze projekty)", freeRpd: 1000 },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (przekierowuje na 3.5 Lite)", freeRpd: 500 },
  ];

  const MEAL_SYSTEM_PROMPT = `Jesteś precyzyjnym asystentem dietetycznym analizującym zdjęcia posiłków, etykiety produktów i opisy tekstowe.
Zasady działania:
1. Zawsze odpowiadaj wyłącznie po polsku w ścisłym formacie JSON.
2. Jeśli na zdjęciu widać etykietę wartości odżywczych lub pudełko cateringowe z podanym makro/kcal, odczytaj dokładne liczby z etykiety (zwracając uwagę, czy wartości są na 100 g czy na całe opakowanie/porcję).
3. Jeśli na zdjęciu jest gotowe danie na talerzu, oszacuj realistyczną wagę każdego składnika w gramach, uwzględniając wielkość talerza, sztućców oraz prawdopodobny tłuszcz do smażenia lub sosy.
4. Dla każdego składnika upewnij się, że kcal zgadzają się ze wzorem (4*B + 9*T + 4*W), a suma listy "ingredients" jest dokładnie równa polom głównym ("kcal", "protein_g", "fat_g", "carbs_g", "total_weight_g").
5. Pole "confidence" musi mieć jedną z wartości: "wysoka", "srednia" lub "niska".
6. W polu "notes" napisz jedno zwięzłe zdanie o kluczowych założeniach (np. "Założono 1 łyżkę oliwy do smażenia" lub "Odczytano bezpośrednio z etykiety").`;

  const LABEL_SYSTEM_PROMPT = `Jesteś precyzyjnym systemem OCR do odczytu etykiet wartości odżywczych i pudełek cateringowych.
Zasady działania:
1. Zawsze odpowiadaj wyłącznie po polsku w ścisłym formacie JSON.
2. Odczytaj DOKŁADNE liczby z etykiety (wartość energetyczna w kcal, białko, tłuszcz, węglowodany) oraz nazwę dania lub produktu.
3. Sprawdź uważnie, czy podane wartości dotyczą całej porcji/pudełka cateringowego, czy 100 g produktu:
   - Jeśli to pudełko cateringowe z podanym makro na porcję — wpisz dokładnie wartości dla całej porcji i jej wagę (jeśli podana).
   - Jeśli to produkt sklepowy z tabelą na 100 g oraz widoczną masą netto (np. 200 g) — przelicz na całe opakowanie (chyba że użytkownik w opisie podał inną zjedzoną gramaturę, wtedy przelicz dokładnie na wagę od użytkownika).
   - Jeśli nie widać masy netto i użytkownik nie podał wagi — podaj wartości dla 100 g i wyraźnie napisz to w "notes".
4. W liście "ingredients" wpisz 1 główną pozycję odpowiadającą temu produktowi/daniu (z dokładną wagą i makro), aby użytkownik mógł łatwo zmienić gramaturę proporcjonalnie.
5. Ustaw "confidence" na "wysoka", jeśli liczby na etykiecie są czytelne. W "notes" zanotuj krótko źródło (np. "Odczyt z etykiety: całe opakowanie 250 g" lub "Odczyt z pudełka cateringowego").`;

  const MACRO_CLOSER_SYSTEM_PROMPT = `Jesteś precyzyjnym dietetykiem sportowym pomagającym użytkownikowi domknąć dzienne zapotrzebowanie na kalorie i makroskładniki.
Zasady działania:
1. Zawsze odpowiadaj wyłącznie po polsku w ścisłym, poprawnym formacie JSON (bez dodatkowego tekstu przed ani po obiekcie JSON).
2. Jeśli użytkownik podaje konkretny produkt markowy lub gotowiec ze sklepu (np. z Żabki, Lidla, Biedronki, Netto, restauracji), sprawdź w wyszukiwarce Google jego prawdziwą gramaturę, kaloryczność oraz makroskładniki (B/T/W) na opakowanie i 100 g zanim ułożysz posiłek! Nigdy nie zaniżaj kalorii gotowych kanapek ani sosów.
3. Zaproponuj dokładnie 3 szybkie, proste i realistyczne posiłki (lub przekąski), dopasowane do pozostałego budżetu kalorii i białka użytkownika. Jeśli użytkownik wspomniał konkretny produkt (np. kanapkę), uwzględnij go w co najmniej 1–2 propozycjach z prawdziwym makro i dobierz dodatki tak, aby sensownie domknąć białko.
4. Jeśli użytkownik ma zapisane "Ulubione produkty", chętnie wykorzystuj je z ich dokładnymi wartościami z listy.
5. BARDZO WAŻNE — SPÓJNOŚĆ MATEMATYCZNA:
   - Dla KAŻDEGO pojedynczego składnika w "ingredients" podaj prawdziwe "weight_g", "kcal", "protein_g", "fat_g", "carbs_g" zgodne ze wzorem 4*B + 9*T + 4*W.
   - Pola główne posiłku ("total_weight_g", "kcal", "protein_g", "fat_g", "carbs_g") MUSZĄ być dokładną sumą składników z "ingredients".
6. WAGA PRZED I PO OBRÓBCE TERMICZNEJ (dla mięsa, ryb, ryżu, kasz, makaronu):
   - Dla składników wymagających gotowania, pieczenia lub smażenia ZAWSZE podawaj bazowe "weight_g" i makro jako wagę PRZED obróbką (surowy / suchy) ORAZ dodatkowo podaj przeliczenie po obróbce w polach:
     * "raw_state_label": "surowy" (dla mięsa/ryby) lub "suchy" (dla ryżu/makaronu/kaszy),
     * "cooked_weight_g": orientacyjna waga po obróbce (dla mięsa/ryby ok. 75% wagi surowej, np. 200 g surowego kurczaka -> 150 g po upieczeniu; dla ryżu/makaronu/kaszy ok. 280% wagi suchej, np. 80 g suchego ryżu -> 225 g po ugotowaniu),
     * "cooked_state_label": np. "po upieczeniu/usmażeniu" albo "po ugotowaniu".
   - Dla produktów gotowych bez zmiany wagi (skyr, twaróg, pieczywo, warzywa surowe, owoce, oliwa, odżywka białkowa, gotowa kanapka) ustaw "raw_state_label": "", "cooked_weight_g": 0, "cooked_state_label": "".
7. Jeśli pozostało bardzo mało kalorii (np. poniżej 150 kcal) lub jest nadwyżka, zaproponuj lekkie warianty wysokobiałkowe/niskokaloryczne i zaznacz to w "summary".`;

  const MEAL_RESPONSE_SCHEMA = {
    type: "OBJECT",
    properties: {
      meal_name: { type: "STRING", description: "Krótka nazwa posiłku lub produktu po polsku" },
      total_weight_g: { type: "NUMBER", description: "Łączna waga posiłku w gramach" },
      kcal: { type: "NUMBER", description: "Łączne kalorie posiłku" },
      protein_g: { type: "NUMBER", description: "Łączne białko w gramach" },
      fat_g: { type: "NUMBER", description: "Łączne tłuszcze w gramach" },
      carbs_g: { type: "NUMBER", description: "Łączne węglowodany w gramach" },
      confidence: { type: "STRING", description: "wysoka, srednia lub niska" },
      notes: { type: "STRING", description: "Krótka uwaga o założeniach lub odczytanej etykiecie" },
      ingredients: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            weight_g: { type: "NUMBER" },
            kcal: { type: "NUMBER" },
            protein_g: { type: "NUMBER" },
            fat_g: { type: "NUMBER" },
            carbs_g: { type: "NUMBER" },
          },
          required: ["name", "weight_g", "kcal", "protein_g", "fat_g", "carbs_g"],
        },
      },
    },
    required: [
      "meal_name",
      "total_weight_g",
      "kcal",
      "protein_g",
      "fat_g",
      "carbs_g",
      "confidence",
      "notes",
      "ingredients",
    ],
  };

  const MACRO_SUGGESTIONS_SCHEMA = {
    type: "OBJECT",
    properties: {
      summary: { type: "STRING", description: "Krótkie jednozdaniowe podsumowanie pozostałego budżetu makro" },
      suggestions: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            meal_name: { type: "STRING" },
            prep_time_min: { type: "NUMBER" },
            why_it_fits: { type: "STRING" },
            total_weight_g: { type: "NUMBER" },
            kcal: { type: "NUMBER" },
            protein_g: { type: "NUMBER" },
            fat_g: { type: "NUMBER" },
            carbs_g: { type: "NUMBER" },
            ingredients: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  name: { type: "STRING" },
                  weight_g: { type: "NUMBER" },
                  kcal: { type: "NUMBER" },
                  protein_g: { type: "NUMBER" },
                  fat_g: { type: "NUMBER" },
                  carbs_g: { type: "NUMBER" },
                  raw_state_label: { type: "STRING" },
                  cooked_weight_g: { type: "NUMBER" },
                  cooked_state_label: { type: "STRING" },
                },
                required: [
                  "name",
                  "weight_g",
                  "kcal",
                  "protein_g",
                  "fat_g",
                  "carbs_g",
                  "raw_state_label",
                  "cooked_weight_g",
                  "cooked_state_label",
                ],
              },
            },
          },
          required: [
            "meal_name",
            "prep_time_min",
            "why_it_fits",
            "total_weight_g",
            "kcal",
            "protein_g",
            "fat_g",
            "carbs_g",
            "ingredients",
          ],
        },
      },
    },
    required: ["summary", "suggestions"],
  };

  function round1(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 10) / 10;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractVisibleText(apiResponse) {
    const candidate = apiResponse?.candidates?.[0];
    if (!candidate) {
      const blockReason = apiResponse?.promptFeedback?.blockReason;
      if (blockReason) {
        throw new Error(`Model zablokował zapytanie (${blockReason}). Spróbuj z innym zdjęciem lub opisem.`);
      }
      throw new Error("Brak odpowiedzi od modelu Gemini.");
    }

    const parts = candidate?.content?.parts || [];
    const visibleParts = parts.filter((p) => !p.thought && typeof p.text === "string" && p.text.trim());
    if (visibleParts.length > 0) {
      return visibleParts.map((p) => p.text).join("\n").trim();
    }

    const anyText = parts.filter((p) => typeof p.text === "string" && p.text.trim());
    if (anyText.length > 0) {
      return anyText.map((p) => p.text).join("\n").trim();
    }

    const finish = candidate.finishReason || "NIEZNANY";
    throw new Error(`Model zwrócił pustą odpowiedź (finishReason: ${finish}).`);
  }

  function extractGroundingSources(apiResponse) {
    const meta = apiResponse?.candidates?.[0]?.groundingMetadata;
    if (!meta) return { used: false, queries: [], sources: [] };

    const queries = Array.isArray(meta.webSearchQueries)
      ? meta.webSearchQueries.filter((q) => typeof q === "string" && q.trim())
      : [];

    const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
    const seen = new Set();
    const sources = [];
    chunks.forEach((ch) => {
      const web = ch?.web;
      if (!web || !web.uri) return;
      const title = String(web.title || "").trim() || web.uri;
      if (seen.has(title)) return;
      seen.add(title);
      sources.push({ title, uri: web.uri });
    });

    return {
      used: queries.length > 0 || sources.length > 0,
      queries,
      sources: sources.slice(0, 5),
    };
  }

  function parseJsonRobust(rawText) {
    let text = String(rawText || "").trim();
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch) {
      text = fenceMatch[1].trim();
    }
    try {
      return JSON.parse(text);
    } catch {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start !== -1 && end > start) {
        return JSON.parse(text.slice(start, end + 1));
      }
      throw new Error("Nie udało się odczytać JSON z odpowiedzi modelu. Spróbuj ponownie.");
    }
  }

  /**
   * Ścisła matematyczna normalizacja posiłku:
   * - sprawdza energetykę pojedynczego składnika (4*B + 9*T + 4*W),
   * - gdy istnieje lista składników, ZAWSZE wylicza sumę posiłku ze składników (eliminuje rozjazdy AI).
   */
  function normalizeAnalysis(raw) {
    const confRaw = String(raw?.confidence || "srednia").toLowerCase().trim();
    let confidence = "srednia";
    if (confRaw.includes("wysok")) confidence = "wysoka";
    else if (confRaw.includes("nisk")) confidence = "niska";

    let anyIngredientAdjusted = false;
    const ingredients = Array.isArray(raw?.ingredients)
      ? raw.ingredients.map((ing) => {
          const weight_g = round1(ing?.weight_g);
          const protein_g = round1(ing?.protein_g);
          const fat_g = round1(ing?.fat_g);
          const carbs_g = round1(ing?.carbs_g);
          let kcal = round1(ing?.kcal);

          const atwater = round1(protein_g * 4 + fat_g * 9 + carbs_g * 4);
          if (kcal === 0 && atwater > 0) {
            kcal = atwater;
            anyIngredientAdjusted = true;
          } else if (
            atwater > 0 &&
            Math.abs(kcal - atwater) > 45 &&
            Math.abs(kcal - atwater) / atwater > 0.35
          ) {
            // Skoryguj skrajną halucynację kcal dla składnika (np. B:25 T:15 W:40 opisane jako 120 kcal)
            kcal = atwater;
            anyIngredientAdjusted = true;
          }

          const item = {
            name: String(ing?.name || "Składnik").trim() || "Składnik",
            weight_g,
            kcal,
            protein_g,
            fat_g,
            carbs_g,
          };
          const cookedW = round1(ing?.cooked_weight_g);
          const rawLbl = String(ing?.raw_state_label || "").trim();
          const cookedLbl = String(ing?.cooked_state_label || "").trim();
          if (cookedW > 0 && cookedLbl) {
            item.raw_state_label = rawLbl || "przed obróbką";
            item.cooked_weight_g = cookedW;
            item.cooked_state_label = cookedLbl;
          }
          return item;
        })
      : [];

    const hasIngredients = ingredients.length > 0;
    const sumW = round1(ingredients.reduce((s, i) => s + i.weight_g, 0));
    const sumKcal = round1(ingredients.reduce((s, i) => s + i.kcal, 0));
    const sumP = round1(ingredients.reduce((s, i) => s + i.protein_g, 0));
    const sumF = round1(ingredients.reduce((s, i) => s + i.fat_g, 0));
    const sumC = round1(ingredients.reduce((s, i) => s + i.carbs_g, 0));

    const rawKcal = round1(raw?.kcal);
    const rawP = round1(raw?.protein_g);
    const rawF = round1(raw?.fat_g);
    const rawC = round1(raw?.carbs_g);
    const rawW = round1(raw?.total_weight_g);

    const finalKcal = hasIngredients && sumKcal > 0 ? sumKcal : rawKcal || round1(rawP * 4 + rawF * 9 + rawC * 4);
    const finalP = hasIngredients && (sumP > 0 || sumKcal > 0) ? sumP : rawP;
    const finalF = hasIngredients && (sumF > 0 || sumKcal > 0) ? sumF : rawF;
    const finalC = hasIngredients && (sumC > 0 || sumKcal > 0) ? sumC : rawC;
    const finalW = hasIngredients && sumW > 0 ? sumW : rawW;

    const totalsRecalculated =
      anyIngredientAdjusted || (hasIngredients && rawKcal > 0 && Math.abs(finalKcal - rawKcal) >= 15);

    return {
      meal_name: String(raw?.meal_name || "Posiłek").trim() || "Posiłek",
      total_weight_g: finalW,
      kcal: finalKcal,
      protein_g: finalP,
      fat_g: finalF,
      carbs_g: finalC,
      confidence,
      notes: String(raw?.notes || "").trim(),
      ingredients,
      totals_recalculated: totalsRecalculated,
    };
  }

  function formatApiError(status, errBody, modelName) {
    const msg = errBody?.error?.message || errBody?.message || "";
    if (status === 400 && /api key|API_KEY_INVALID/i.test(msg)) {
      return "Nieprawidłowy klucz Gemini API (400). Sprawdź klucz w Google AI Studio.";
    }
    if (status === 401 || status === 403) {
      return `Brak dostępu do API (${status}). Sprawdź klucz lub jego ograniczenia domeny. ${msg}`;
    }
    if (status === 404) {
      return `Model „${modelName}” nie został znaleziony (404). Wybierz inny model w Ustawieniach.`;
    }
    if (status === 429) {
      return `Przekroczono limit zapytań API (429) dla „${modelName}”. Odczekaj chwilę lub użyj modelu flash-lite.`;
    }
    if (status >= 500) {
      return `Chwilowy błąd serwera Google Gemini (${status}) dla „${modelName}”.`;
    }
    return `Błąd Gemini API (${status}): ${msg || "nieznany błąd"}`;
  }

  function isRetryableError(err) {
    if (!err) return false;
    if (err.status === 401 || err.status === 403) return false;
    if (err.status === 400 && /api key|API_KEY_INVALID/i.test(err.rawMessage || err.message || "")) {
      return false;
    }
    if (err.isTimeout || err.isNetwork) return true;
    return [404, 408, 429, 500, 502, 503, 504].includes(Number(err.status));
  }

  async function callGenerateContent(apiKey, modelName, body, timeoutMs = 45000) {
    const cleanModel = String(modelName || "gemini-3.8-flash").trim().replace(/^models\//, "");
    const url = `${API_BASE}/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err.name === "AbortError") {
        const timeoutErr = new Error(
          `Przekroczono czas oczekiwania na odpowiedź ${cleanModel} (${Math.round(timeoutMs / 1000)} s).`
        );
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      const netErr = new Error("Brak połączenia z serwerem Gemini (sprawdź internet lub blokery reklam).");
      netErr.isNetwork = true;
      throw netErr;
    }
    clearTimeout(timer);

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(formatApiError(res.status, data, cleanModel));
      error.status = res.status;
      error.rawMessage = data?.error?.message || "";
      throw error;
    }
    return data;
  }

  async function executeSingleModelAnalysis({
    apiKey,
    modelName,
    systemText,
    promptText,
    imageBase64,
    mimeType,
  }) {
    const buildPayload = (useSchema) => {
      const text = useSchema
        ? promptText
        : promptText +
          '\n\nZwróć wyłącznie czysty obiekt JSON o kluczach: {"meal_name": string, "total_weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number, "confidence": "wysoka"|"srednia"|"niska", "notes": string, "ingredients": [{"name": string, "weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number}]}.';

      const parts = [{ text }];
      if (imageBase64) {
        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: imageBase64,
          },
        });
      }
      const genConfig = {
        responseMimeType: "application/json",
        temperature: 0.2,
      };
      if (useSchema) {
        genConfig.responseSchema = MEAL_RESPONSE_SCHEMA;
      }
      return {
        system_instruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts }],
        generationConfig: genConfig,
      };
    };

    let response;
    try {
      response = await callGenerateContent(apiKey, modelName, buildPayload(true));
    } catch (err) {
      if (err.status === 400 && !/api key|API_KEY_INVALID/i.test(err.rawMessage || "")) {
        response = await callGenerateContent(apiKey, modelName, buildPayload(false));
      } else {
        throw err;
      }
    }

    const visibleText = extractVisibleText(response);
    const parsed = parseJsonRobust(visibleText);
    return normalizeAnalysis(parsed);
  }

  function normalizeModelQueue(modelQueue, primaryFallback, secondaryFallback, autoRetryEnabled) {
    const rawList = Array.isArray(modelQueue) && modelQueue.length
      ? modelQueue
      : autoRetryEnabled
      ? [primaryFallback, secondaryFallback]
      : [primaryFallback];

    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const m = String(item || "").trim().replace(/^models\//, "");
      if (!m || seen.has(m)) continue;
      seen.add(m);
      cleaned.push(m);
    }
    if (!cleaned.length) cleaned.push("gemini-3.5-flash-lite");
    return autoRetryEnabled ? cleaned : [cleaned[0]];
  }

  async function analyzeMeal({
    apiKey,
    modelName,
    modelQueue = null,
    autoRetryEnabled = true,
    fallbackModel = "gemini-3.5-flash-lite",
    mode = "meal",
    imageBase64 = null,
    mimeType = "image/jpeg",
    userNote = "",
    customContext = "",
    previousResult = null,
    correctionText = "",
    onStatus = null,
    onRequestSent = null,
  }) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      throw new Error("Brak klucza Gemini API. Wpisz go w zakładce Ustawienia i kliknij Zapisz.");
    }
    if (!imageBase64 && !String(userNote || "").trim() && !String(correctionText || "").trim()) {
      throw new Error("Dodaj zdjęcie posiłku albo wpisz opis tekstowy.");
    }

    const queue = normalizeModelQueue(
      modelQueue,
      modelName || "gemini-3.5-flash-lite",
      fallbackModel || "gemini-3.8-flash",
      Boolean(autoRetryEnabled)
    );

    let systemText = mode === "label" ? LABEL_SYSTEM_PROMPT : MEAL_SYSTEM_PROMPT;
    if (String(customContext || "").trim()) {
      systemText += `\n\nDodatkowy kontekst użytkownika:\n${String(customContext).trim()}`;
    }

    const promptLines = [];
    if (previousResult && String(correctionText || "").trim()) {
      const slimPrev = { ...previousResult };
      delete slimPrev.photo_data_url;
      promptLines.push(
        "Poprzednie oszacowanie posiłku (JSON):\n" +
          JSON.stringify(slimPrev) +
          `\n\nKorekta użytkownika: ${String(correctionText).trim()}\n` +
          "Zaktualizuj oszacowanie zgodnie z korektą użytkownika i zdjęciem (jeśli jest dołączone)."
      );
    } else if (mode === "label") {
      if (imageBase64) {
        promptLines.push(
          "Odczytaj dokładną tabelę wartości odżywczych lub etykietę pudełka cateringowego z tego zdjęcia."
        );
      } else {
        promptLines.push("Przelicz makroskładniki z poniższego opisu etykiety produktu.");
      }
      if (String(userNote || "").trim()) {
        promptLines.push(`Informacja o zjedzonej porcji / uwagi użytkownika: ${String(userNote).trim()}`);
      }
    } else {
      if (imageBase64) {
        promptLines.push(
          "Przeanalizuj posiłek lub etykietę na tym zdjęciu i oszacuj kalorie, wagę oraz makroskładniki."
        );
      } else {
        promptLines.push(
          "Oszacuj kalorie, wagę i makroskładniki posiłku na podstawie poniższego opisu tekstowego."
        );
      }
      if (String(userNote || "").trim()) {
        promptLines.push(`Dodatkowy opis od użytkownika: ${String(userNote).trim()}`);
      }
    }
    const promptText = promptLines.join("\n");

    const emitStatus = (msg) => {
      if (typeof onStatus === "function") onStatus(msg);
    };
    const emitReq = (usedModel) => {
      if (typeof onRequestSent === "function") onRequestSent(usedModel);
    };

    const failedAttempts = [];
    for (let idx = 0; idx < queue.length; idx++) {
      const currentModel = queue[idx];
      if (idx === 0) {
        emitStatus(
          mode === "label"
            ? `Odczyt etykiety (${currentModel})...`
            : imageBase64
            ? `Analiza talerza (${currentModel})...`
            : `Gemini (${currentModel}) analizuje opis...`
        );
      } else {
        const prev = failedAttempts[failedAttempts.length - 1];
        const labelReason = prev.status === 429 ? "wyczerpany limit (429)" : prev.reason;
        emitStatus(`${prev.model}: ${labelReason} — przełączam na ${currentModel}...`);
        await delay(550);
      }

      emitReq(currentModel);

      try {
        const result = await executeSingleModelAnalysis({
          apiKey: cleanKey,
          modelName: currentModel,
          systemText,
          promptText,
          imageBase64,
          mimeType,
        });
        result.used_model = currentModel;
        result.retried = idx > 0;
        result.failed_attempts = failedAttempts;
        if (idx > 0) {
          result.primary_failed_model = failedAttempts[0].model;
          result.fallback_reason = failedAttempts[0].reason;
        }
        return result;
      } catch (err) {
        const reasonTag = err.status
          ? err.status === 429
            ? "limit 429"
            : `błąd ${err.status}`
          : err.isTimeout
          ? "timeout"
          : "błąd połączenia";
        failedAttempts.push({ model: currentModel, status: err.status || 0, reason: reasonTag });

        const hasNext = idx + 1 < queue.length;
        if (!hasNext || !isRetryableError(err)) {
          if (failedAttempts.length <= 1) {
            throw err;
          }
          const summaryStr = failedAttempts.map((f) => `${f.model} (${f.reason})`).join(" → ");
          throw new Error(
            `Nie powiodła się analiza na żadnym z modeli: ${summaryStr}. Możesz ręcznie wybrać inny model w Ustawieniach lub spróbować ponownie za chwilę.`
          );
        }
      }
    }
  }

  /**
   * Uzupełnia przeliczenie wagi przed/po obróbce termicznej, jeśli model nie wpisał go jawnie.
   */
  function enrichIngredientThermalWeight(ing) {
    if (!ing || !(ing.weight_g > 0)) return ing;
    if (ing.cooked_weight_g > 0 && ing.cooked_state_label) {
      return ing;
    }

    const name = String(ing.name || "");
    const lower = name.toLowerCase();
    // Produkty gotowe / wędliny / kanapki — brak obróbki termicznej zmieniającej wagę
    if (/(wędzon|plastr|szynk|polędwic[ay]?\s+sopock|kiełbas|kabanos|parówk|puszc|puszk|kanapk|wrap|tortill|gotow[aey]|wafle|chleb|pieczyw|bułk|mąk|napój|mleko)/.test(lower)) {
      return ing;
    }

    const kcalPer100 = (ing.kcal / ing.weight_g) * 100;

    // 1. Mięso chude / drób / białe ryby (ok. 25% ubytku wody podczas pieczenia/smażenia)
    if (/(kurczak|indyk|drób|pierś z|filet z piersi|dorsz|mintaj|morszczuk|pstrąg|polędwic|schab|wołowin|wieprzow|cielęcin|mięso mielon|łosoś)/.test(lower)) {
      const isFattyFish = /łosoś/.test(lower);
      const isAlreadyCookedByName = /(pieczon|smażon|grillowan|gotowan|duszon)/.test(lower);

      if (isAlreadyCookedByName || (!isFattyFish && kcalPer100 >= 155 && kcalPer100 <= 230)) {
        return {
          ...ing,
          raw_state_label: "po obróbce",
          cooked_weight_g: Math.round(ing.weight_g / 0.75),
          cooked_state_label: "surowy przed obróbką",
        };
      }
      if (kcalPer100 >= 65 && kcalPer100 <= (isFattyFish ? 220 : 154)) {
        return {
          ...ing,
          raw_state_label: "surowy",
          cooked_weight_g: Math.round(ing.weight_g * 0.75),
          cooked_state_label: "po upieczeniu/usmażeniu",
        };
      }
    }

    // 2. Ryż / makaron / kasze (chłoną wodę ~2.7–2.8× podczas gotowania)
    if (/(ryż|makaron|kasza|kaszy|quinoa|komosa)/.test(lower)) {
      const isCookedByName = /ugotowan|gotowan/.test(lower);
      if (isCookedByName || (kcalPer100 >= 85 && kcalPer100 <= 170)) {
        return {
          ...ing,
          raw_state_label: "po ugotowaniu",
          cooked_weight_g: Math.round(ing.weight_g / 2.8),
          cooked_state_label: "suchy przed ugotowaniem",
        };
      }
      if (kcalPer100 >= 280 && kcalPer100 <= 420) {
        return {
          ...ing,
          raw_state_label: "suchy",
          cooked_weight_g: Math.round(ing.weight_g * 2.8),
          cooked_state_label: "po ugotowaniu",
        };
      }
    }

    return ing;
  }

  function normalizeMacroSuggestions(raw, groundingInfo = null) {
    const list = Array.isArray(raw?.suggestions) ? raw.suggestions : [];
    const normalized = list.slice(0, 3).map((item) => {
      const base = normalizeAnalysis({
        meal_name: item?.meal_name || "Propozycja posiłku",
        total_weight_g: item?.total_weight_g,
        kcal: item?.kcal,
        protein_g: item?.protein_g,
        fat_g: item?.fat_g,
        carbs_g: item?.carbs_g,
        confidence: "wysoka",
        notes: item?.why_it_fits || "Propozycja AI (Domknij makro)",
        ingredients: item?.ingredients || [],
      });
      base.ingredients = (base.ingredients || []).map(enrichIngredientThermalWeight);
      return {
        ...base,
        prep_time_min: Math.max(1, Math.min(60, Math.round(Number(item?.prep_time_min) || 5))),
        why_it_fits: String(item?.why_it_fits || "").trim(),
      };
    });

    if (!normalized.length) {
      throw new Error("Model nie zwrócił propozycji posiłków. Spróbuj ponownie.");
    }

    return {
      summary: String(raw?.summary || "").trim(),
      suggestions: normalized,
      grounding: groundingInfo || { used: false, queries: [], sources: [] },
    };
  }

  /**
   * Wywołanie pojedynczego modelu dla "Domknij makro" z opcjonalnym Google Search Grounding
   * oraz bezpiecznym fallbackiem do trybu Schema JSON, gdy model odrzuci narzędzie wyszukiwania (HTTP 400).
   */
  async function executeSingleModelMacroSuggestions({
    apiKey,
    modelName,
    systemText,
    promptText,
    useSearchGrounding = true,
  }) {
    const jsonFormatHint =
      '\n\nZwróć WYŁĄCZNIE poprawny obiekt JSON (bez tekstu przed ani po) o strukturze: {"summary": string, "suggestions": [{"meal_name": string, "prep_time_min": number, "why_it_fits": string, "total_weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number, "ingredients": [{"name": string, "weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number, "raw_state_label": string, "cooked_weight_g": number, "cooked_state_label": string}]}]}.';

    const buildStandardPayload = (useSchema) => {
      const genConfig = {
        responseMimeType: "application/json",
        temperature: 0.35,
      };
      if (useSchema) {
        genConfig.responseSchema = MACRO_SUGGESTIONS_SCHEMA;
      }
      return {
        system_instruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text: useSchema ? promptText : promptText + jsonFormatHint }] }],
        generationConfig: genConfig,
      };
    };

    let searchFallbackNotice = "";
    if (useSearchGrounding) {
      // Uwaga: połączenie tools:[{google_search:{}}] z responseMimeType:"application/json" zwraca 400 na części modeli,
      // dlatego w trybie Search Grounding wymuszamy JSON promptem i parsujemy odpornie przez parseJsonRobust().
      const searchPayload = {
        system_instruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text: promptText + jsonFormatHint }] }],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.3,
        },
      };

      try {
        const searchResp = await callGenerateContent(apiKey, modelName, searchPayload, 55000);
        const visibleText = extractVisibleText(searchResp);
        const parsed = parseJsonRobust(visibleText);
        const grounding = extractGroundingSources(searchResp);
        return normalizeMacroSuggestions(parsed, grounding);
      } catch (searchErr) {
        const isInvalidKey =
          searchErr.status === 401 ||
          searchErr.status === 403 ||
          (searchErr.status === 400 && /api key|API_KEY_INVALID/i.test(searchErr.rawMessage || ""));
        // Przy 429 w trybie Search (na Free Tier limit Google Search = 0) nie przerywamy od razu,
        // tylko schodzimy do zwykłego trybu bez Search na tym samym modelu.
        if (isInvalidKey || (isRetryableError(searchErr) && Number(searchErr.status) !== 429)) {
          throw searchErr;
        }
        searchFallbackNotice =
          Number(searchErr.status) === 429
            ? "Wyszukiwanie Google ma limit 0 na darmowym planie API (błąd 429) — automatycznie użyto trybu standardowego."
            : "Ten model nie obsłużył narzędzia Google Search — użyto trybu standardowego.";
      }
    }

    let response;
    try {
      response = await callGenerateContent(apiKey, modelName, buildStandardPayload(true));
    } catch (err) {
      if (err.status === 400 && !/api key|API_KEY_INVALID/i.test(err.rawMessage || "")) {
        response = await callGenerateContent(apiKey, modelName, buildStandardPayload(false));
      } else {
        throw err;
      }
    }

    const visibleText = extractVisibleText(response);
    const parsed = parseJsonRobust(visibleText);
    return normalizeMacroSuggestions(parsed, {
      used: false,
      queries: [],
      sources: [],
      fallbackNotice: searchFallbackNotice,
    });
  }

  async function suggestMacroMeals({
    apiKey,
    modelName,
    autoRetryEnabled = true,
    fallbackModel = "gemini-3.5-flash-lite",
    useSearchGrounding = true,
    remaining,
    consumed,
    targets,
    customContext = "",
    favoriteProducts = [],
    userPrefs = "",
    onStatus = null,
    onRequestSent = null,
  }) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      throw new Error("Brak klucza Gemini API. Wpisz go w zakładce Ustawienia i kliknij Zapisz.");
    }

    const primary = String(modelName || "gemini-3.5-flash-lite").trim().replace(/^models\//, "");
    const fallback = String(fallbackModel || "gemini-3.8-flash").trim().replace(/^models\//, "");

    let systemText = MACRO_CLOSER_SYSTEM_PROMPT;
    if (String(customContext || "").trim()) {
      systemText += `\n\nPreferencje dietetyczne użytkownika:\n${String(customContext).trim()}`;
    }

    const lines = [
      `Dzisiejszy cel dzienny: ${Math.round(targets.kcal)} kcal | Białko: ${round1(targets.protein_g)} g | Tłuszcz: ${round1(targets.fat_g)} g | Węglowodany: ${round1(targets.carbs_g)} g.`,
      `Zjedzono dotąd: ${Math.round(consumed.kcal)} kcal | Białko: ${round1(consumed.protein_g)} g | Tłuszcz: ${round1(consumed.fat_g)} g | Węglowodany: ${round1(consumed.carbs_g)} g.`,
      `DO DOMKNIĘCIA POZOSTAŁO: ${Math.round(remaining.kcal)} kcal | Białko: ${round1(remaining.protein_g)} g | Tłuszcz: ${round1(remaining.fat_g)} g | Węglowodany: ${round1(remaining.carbs_g)} g.`,
    ];

    if (Array.isArray(favoriteProducts) && favoriteProducts.length > 0) {
      // Przekazuj pełną listę do 50 ulubionych produktów
      const topFavs = favoriteProducts.slice(0, 50).map((p) => {
        const unit = p.unit_type === "piece" ? `1 ${p.unit_label}` : "100 g";
        return `- ${p.name}${p.brand ? ` (${p.brand})` : ""}: ${Math.round(p.kcal)} kcal, B:${p.protein_g}g, T:${p.fat_g}g, W:${p.carbs_g}g / ${unit}`;
      });
      lines.push(`\nUlubione produkty użytkownika (do 50 pozycji — wykorzystuj ich dokładne wartości):\n${topFavs.join("\n")}`);
    }

    if (String(userPrefs || "").trim()) {
      lines.push(`\nDodatkowe życzenie / posiadane produkty użytkownika: ${String(userPrefs).trim()}`);
    }

    lines.push(
      "\nZaproponuj 3 konkretne, szybkie posiłki dopasowane do pozostałych makroskładników. Pamiętaj o sprawdzeniu prawdziwych kcal gotowców ze sklepu i pełnej zgodności sumy składników."
    );
    const promptText = lines.join("\n");

    const emitStatus = (msg) => typeof onStatus === "function" && onStatus(msg);
    const emitReq = (usedModel) => typeof onRequestSent === "function" && onRequestSent(usedModel);

    emitStatus(
      useSearchGrounding
        ? `Gemini (${primary}) sprawdza produkty w Google i dobiera 3 posiłki...`
        : `Gemini (${primary}) dobiera 3 posiłki pod Twoje makro...`
    );
    emitReq(primary);

    try {
      const res = await executeSingleModelMacroSuggestions({
        apiKey: cleanKey,
        modelName: primary,
        systemText,
        promptText,
        useSearchGrounding,
      });
      res.used_model = primary;
      res.retried = false;
      return res;
    } catch (firstErr) {
      if (!autoRetryEnabled || !isRetryableError(firstErr)) {
        throw firstErr;
      }

      const reasonTag = firstErr.status
        ? `błąd ${firstErr.status}`
        : firstErr.isTimeout
        ? "timeout"
        : "błąd połączenia";
      const isSameModel = fallback === primary;
      emitStatus(
        isSameModel
          ? `Wystąpił ${reasonTag} na ${primary} — ponawiam próbę...`
          : `Wystąpił ${reasonTag} na ${primary} — przełączam na zapasowy: ${fallback}...`
      );

      await delay(isSameModel ? 1400 : 700);
      emitReq(fallback);

      try {
        const retryRes = await executeSingleModelMacroSuggestions({
          apiKey: cleanKey,
          modelName: fallback,
          systemText,
          promptText,
          useSearchGrounding,
        });
        retryRes.used_model = fallback;
        retryRes.retried = true;
        retryRes.primary_failed_model = primary;
        retryRes.fallback_reason = reasonTag;
        return retryRes;
      } catch (secondErr) {
        const secondReason = secondErr.status ? `HTTP ${secondErr.status}` : secondErr.message;
        throw new Error(
          `Nie udało się wygenerować propozycji na modelu głównym (${primary}: ${reasonTag}) ani na zapasowym (${fallback}: ${secondReason}).`
        );
      }
    }
  }

  async function testConnection(apiKey, modelName) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      throw new Error("Wpisz klucz Gemini API przed testem połączenia.");
    }
    const t0 = performance.now();
    const payload = {
      contents: [{ role: "user", parts: [{ text: "Odpowiedz wyłącznie jednym słowem: OK" }] }],
      generationConfig: { temperature: 0 },
    };
    const data = await callGenerateContent(cleanKey, modelName, payload, 25000);
    const reply = extractVisibleText(data);
    const ms = Math.round(performance.now() - t0);
    return { ok: true, reply, model: modelName, latencyMs: ms };
  }

  global.CaloGemini = {
    AVAILABLE_MODELS,
    analyzeMeal,
    suggestMacroMeals,
    testConnection,
    _extractVisibleText: extractVisibleText,
    _extractGroundingSources: extractGroundingSources,
    _parseJsonRobust: parseJsonRobust,
    _normalizeAnalysis: normalizeAnalysis,
    _isRetryableError: isRetryableError,
  };
})(window);
