(function (global) {
  "use strict";

  const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

  const AVAILABLE_MODELS = [
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (szybki, polecany)" },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (najwyższy limit, stabilny)" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (nowy ogólny)" },
    { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite (stabilny zapasowy)" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (sprawdzony klasyk)" },
    { id: "gemini-helium", label: "Gemini Helium (najnowszy szybki)" },
  ];

  const MEAL_SYSTEM_PROMPT = `Jesteś precyzyjnym asystentem dietetycznym analizującym zdjęcia posiłków, etykiety produktów i opisy tekstowe.
Zasady działania:
1. Zawsze odpowiadaj wyłącznie po polsku w ścisłym formacie JSON.
2. Jeśli na zdjęciu widać etykietę wartości odżywczych lub pudełko cateringowe z podanym makro/kcal, odczytaj dokładne liczby z etykiety (zwracając uwagę, czy wartości są na 100 g czy na całe opakowanie/porcję).
3. Jeśli na zdjęciu jest gotowe danie na talerzu, oszacuj realistyczną wagę każdego składnika w gramach, uwzględniając wielkość talerza, sztućców oraz prawdopodobny tłuszcz do smażenia lub sosy.
4. Suma kalorii i makroskładników składników z listy "ingredients" musi być spójna z polami "kcal", "protein_g", "fat_g", "carbs_g" oraz "total_weight_g".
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

  function normalizeAnalysis(raw) {
    const confRaw = String(raw?.confidence || "srednia").toLowerCase().trim();
    let confidence = "srednia";
    if (confRaw.includes("wysok")) confidence = "wysoka";
    else if (confRaw.includes("nisk")) confidence = "niska";

    const ingredients = Array.isArray(raw?.ingredients)
      ? raw.ingredients.map((ing) => ({
          name: String(ing?.name || "Składnik").trim() || "Składnik",
          weight_g: round1(ing?.weight_g),
          kcal: round1(ing?.kcal),
          protein_g: round1(ing?.protein_g),
          fat_g: round1(ing?.fat_g),
          carbs_g: round1(ing?.carbs_g),
        }))
      : [];

    const sumKcal = round1(ingredients.reduce((s, i) => s + i.kcal, 0));
    const sumP = round1(ingredients.reduce((s, i) => s + i.protein_g, 0));
    const sumF = round1(ingredients.reduce((s, i) => s + i.fat_g, 0));
    const sumC = round1(ingredients.reduce((s, i) => s + i.carbs_g, 0));
    const sumW = round1(ingredients.reduce((s, i) => s + i.weight_g, 0));

    return {
      meal_name: String(raw?.meal_name || "Posiłek").trim() || "Posiłek",
      total_weight_g: round1(raw?.total_weight_g) || sumW,
      kcal: round1(raw?.kcal) || sumKcal,
      protein_g: round1(raw?.protein_g) || sumP,
      fat_g: round1(raw?.fat_g) || sumF,
      carbs_g: round1(raw?.carbs_g) || sumC,
      confidence,
      notes: String(raw?.notes || "").trim(),
      ingredients,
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
    // Never retry invalid API key or permission errors
    if (err.status === 401 || err.status === 403) return false;
    if (err.status === 400 && /api key|API_KEY_INVALID/i.test(err.rawMessage || err.message || "")) {
      return false;
    }
    // Retry on overload/server/rate-limit/model-not-found/network/timeout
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

  async function analyzeMeal({
    apiKey,
    modelName,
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

    const primary = String(modelName || "gemini-3.8-flash").trim().replace(/^models\//, "");
    const fallback = String(fallbackModel || "gemini-3.5-flash-lite").trim().replace(/^models\//, "");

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
    const emitReq = () => {
      if (typeof onRequestSent === "function") onRequestSent();
    };

    // --- Próba 1: model główny ---
    emitStatus(
      mode === "label"
        ? `Odczyt etykiety (${primary})...`
        : `Gemini (${primary}) analizuje posiłek...`
    );
    emitReq();

    try {
      const result = await executeSingleModelAnalysis({
        apiKey: cleanKey,
        modelName: primary,
        systemText,
        promptText,
        imageBase64,
        mimeType,
      });
      result.used_model = primary;
      result.retried = false;
      return result;
    } catch (firstErr) {
      if (!autoRetryEnabled || !isRetryableError(firstErr)) {
        throw firstErr;
      }

      // --- Próba 2: od razu po 1 nieudanej próbie przełącz na model zapasowy ---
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
      emitReq();

      try {
        const retryResult = await executeSingleModelAnalysis({
          apiKey: cleanKey,
          modelName: fallback,
          systemText,
          promptText,
          imageBase64,
          mimeType,
        });
        retryResult.used_model = fallback;
        retryResult.retried = true;
        retryResult.primary_failed_model = primary;
        retryResult.fallback_reason = reasonTag;
        return retryResult;
      } catch (secondErr) {
        const secondReason = secondErr.status ? `HTTP ${secondErr.status}` : secondErr.message;
        throw new Error(
          `Nie powiodła się analiza na modelu głównym (${primary}: ${reasonTag}) ani na zapasowym (${fallback}: ${secondReason}). Spróbuj ponownie za chwilę.`
        );
      }
    }
  }


  const MACRO_CLOSER_SYSTEM_PROMPT = `Jesteś praktycznym dietetykiem sportowym pomagającym użytkownikowi domknąć dzienne zapotrzebowanie na kalorie i makroskładniki.
Zasady działania:
1. Zawsze odpowiadaj wyłącznie po polsku w ścisłym formacie JSON.
2. Zaproponuj dokładnie 3 szybkie, proste i realistyczne posiłki (lub przekąski), które jak najdokładniej trafiają w pozostały budżet kalorii oraz białka użytkownika (tolerancja ok. ±10% kcal i trafienie jak najbliżej brakującego białka, bez zbędnego przekraczania tłuszczu).
3. Jeśli użytkownik ma zapisane "Ulubione produkty", chętnie wykorzystuj je w propozycjach (wraz z realistycznymi gramaturami).
4. Każdy posiłek musi mieć:
   - krótką, konkretną nazwę ("meal_name"),
   - szacowany czas przygotowania w minutach ("prep_time_min"),
   - jedno zwięzłe zdanie wyjaśniające dopasowanie i sposób przygotowania ("why_it_fits"),
   - dokładną listę składników z gramaturą i makroskładnikami ("ingredients"), których suma jest spójna z polami głównymi ("total_weight_g", "kcal", "protein_g", "fat_g", "carbs_g").
5. Jeśli użytkownik ma bardzo mało pozostałych kalorii (np. poniżej 150 kcal) lub lekką nadwyżkę, zaproponuj lekkie warianty wysokobiałkowe/niskokaloryczne (np. sam izolat białka na wodzie, chudy twaróg/skyr, lekką przekąskę) i zaznacz to w "summary".`;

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
                },
                required: ["name", "weight_g", "kcal", "protein_g", "fat_g", "carbs_g"],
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

  function normalizeMacroSuggestions(raw) {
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
    };
  }

  async function executeSingleModelMacroSuggestions({ apiKey, modelName, systemText, promptText }) {
    const buildPayload = (useSchema) => {
      const text = useSchema
        ? promptText
        : promptText +
          '\n\nZwróć wyłącznie czysty obiekt JSON: {"summary": string, "suggestions": [{"meal_name": string, "prep_time_min": number, "why_it_fits": string, "total_weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number, "ingredients": [{"name": string, "weight_g": number, "kcal": number, "protein_g": number, "fat_g": number, "carbs_g": number}]}]}.';

      const genConfig = {
        responseMimeType: "application/json",
        temperature: 0.45,
      };
      if (useSchema) {
        genConfig.responseSchema = MACRO_SUGGESTIONS_SCHEMA;
      }
      return {
        system_instruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text }] }],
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
    return normalizeMacroSuggestions(parsed);
  }

  async function suggestMacroMeals({
    apiKey,
    modelName,
    autoRetryEnabled = true,
    fallbackModel = "gemini-3.5-flash-lite",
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

    const primary = String(modelName || "gemini-3.8-flash").trim().replace(/^models\//, "");
    const fallback = String(fallbackModel || "gemini-3.5-flash-lite").trim().replace(/^models\//, "");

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
      const topFavs = favoriteProducts.slice(0, 15).map((p) => {
        const unit = p.unit_type === "piece" ? `1 ${p.unit_label}` : "100 g";
        return `- ${p.name}${p.brand ? ` (${p.brand})` : ""}: ${Math.round(p.kcal)} kcal, B:${p.protein_g}g, T:${p.fat_g}g, W:${p.carbs_g}g / ${unit}`;
      });
      lines.push(`\nUlubione produkty użytkownika (możesz z nich korzystać):\n${topFavs.join("\n")}`);
    }

    if (String(userPrefs || "").trim()) {
      lines.push(`\nDodatkowe życzenie użytkownika na ten posiłek: ${String(userPrefs).trim()}`);
    }

    lines.push("\nZaproponuj 3 konkretne, szybkie posiłki dopasowane do pozostałych makroskładników.");
    const promptText = lines.join("\n");

    const emitStatus = (msg) => typeof onStatus === "function" && onStatus(msg);
    const emitReq = () => typeof onRequestSent === "function" && onRequestSent();

    emitStatus(`Gemini (${primary}) dobiera 3 posiłki pod Twoje makro...`);
    emitReq();

    try {
      const res = await executeSingleModelMacroSuggestions({
        apiKey: cleanKey,
        modelName: primary,
        systemText,
        promptText,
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
      emitReq();

      try {
        const retryRes = await executeSingleModelMacroSuggestions({
          apiKey: cleanKey,
          modelName: fallback,
          systemText,
          promptText,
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
    _parseJsonRobust: parseJsonRobust,
    _normalizeAnalysis: normalizeAnalysis,
    _isRetryableError: isRetryableError,
  };
})(window);
