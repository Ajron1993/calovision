(function () {
  "use strict";

  const MEAL_SLOTS = ["Śniadanie", "II Śniadanie", "Obiad", "Kolacja", "Przekąska"];

  const state = {
    currentDate: CaloDB.getLocalTodayIso(),
    settings: { ...CaloDB.DEFAULT_SETTINGS },
    dayData: null,

    // Modal state
    editingMealId: null,
    pendingAiBase64: null,
    pendingThumbDataUrl: null,
    baseAnalysis: null,
    currentMultiplier: 1.0,
  };

  const $ = (id) => document.getElementById(id);

  function round1(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 10) / 10;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.add("hidden"), 3400);
  }

  function showModalError(msg) {
    const box = $("modalErrorBox");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function guessDefaultSlot() {
    const h = new Date().getHours();
    if (h < 10) return "Śniadanie";
    if (h < 13) return "II Śniadanie";
    if (h < 17) return "Obiad";
    if (h < 22) return "Kolacja";
    return "Przekąska";
  }

  function formatDateHuman(isoDate) {
    const today = CaloDB.getLocalTodayIso();
    if (isoDate === today) return "Dzisiaj";
    const d = new Date(isoDate + "T12:00:00");
    return d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" });
  }

  function shiftDate(isoDate, deltaDays) {
    const d = new Date(isoDate + "T12:00:00");
    d.setDate(d.getDate() + deltaDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function maskKey(key) {
    if (!key) return "";
    if (key.length <= 12) return "***";
    return `${key.slice(0, 6)}...${key.slice(-4)}`;
  }

  async function hashPin(pin) {
    const raw = `calovision-pin-v2:${String(pin).trim()}`;
    if (window.crypto && window.crypto.subtle) {
      const bytes = new TextEncoder().encode(raw);
      const digest = await window.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Simple fallback hash for non-HTTPS local preview
    let h = 0;
    for (let i = 0; i < raw.length; i++) {
      h = (h * 31 + raw.charCodeAt(i)) >>> 0;
    }
    return `fallback_${h.toString(16)}`;
  }

  // ---------- DATA LOADING ----------
  async function loadSettings() {
    state.settings = await CaloDB.getSettings();
    renderApiStatus();
    renderSettingsUI();
  }

  async function loadDay(isoDate) {
    state.currentDate = isoDate;
    $("datePicker").value = isoDate;
    $("dateHumanLabel").textContent = formatDateHuman(isoDate);
    state.dayData = await CaloDB.getDailySummary(isoDate);
    renderDashboard();
  }

  async function loadHistory() {
    const data = await CaloDB.getHistoryStats(14);
    renderHistoryChart(data.timeline);
    renderRecentMeals(data.recent_meals);
  }

  // ---------- RENDERERS ----------
  function populateSlotsSelect() {
    const sel = $("mealSlotSelect");
    sel.innerHTML = "";
    MEAL_SLOTS.forEach((slot) => {
      const opt = document.createElement("option");
      opt.value = slot;
      opt.textContent = slot;
      sel.appendChild(opt);
    });
  }

  function renderApiStatus() {
    const dot = $("apiStatusDot");
    if (state.settings.gemini_api_key) {
      dot.textContent = "API: Aktywne";
      dot.className = "status-pill ok";
      dot.onclick = () => switchTab("settings");
    } else {
      dot.textContent = "Ustaw klucz API";
      dot.className = "status-pill warn";
      dot.onclick = () => switchTab("settings");
    }
  }

  function renderDashboard() {
    if (!state.dayData) return;
    const t = state.dayData.totals;
    const g = state.settings;

    const targetKcal = Math.max(1, Number(g.daily_kcal) || 2200);
    const diffKcal = Math.round(targetKcal - t.kcal);
    const ratio = Math.min(1, Math.max(0, t.kcal / targetKcal));
    const circumference = 2 * Math.PI * 76;

    const ring = $("kcalRingProgress");
    ring.style.strokeDasharray = circumference.toFixed(1);
    ring.style.strokeDashoffset = (circumference * (1 - ratio)).toFixed(1);
    ring.classList.toggle("over", diffKcal < 0);

    $("kcalRemainingValue").textContent = Math.abs(diffKcal);
    $("kcalRemainingLabel").textContent = diffKcal >= 0 ? "kcal zostało" : "kcal ponad cel";
    $("kcalConsumedText").textContent = `${Math.round(t.kcal)} / ${targetKcal} kcal`;

    updateMacroBar("protein", t.protein_g, g.daily_protein_g);
    updateMacroBar("fat", t.fat_g, g.daily_fat_g);
    updateMacroBar("carbs", t.carbs_g, g.daily_carbs_g);

    renderMealsList(state.dayData.meals);
  }

  function updateMacroBar(key, consumed, target) {
    const safeTarget = Math.max(1, Number(target) || 1);
    const pct = Math.min(100, (consumed / safeTarget) * 100);
    const rem = round1(safeTarget - consumed);

    $(`${key}Text`).textContent = `${round1(consumed)} / ${safeTarget} g`;
    $(`${key}Bar`).style.width = `${pct.toFixed(1)}%`;
    $(`${key}Rem`).textContent = rem >= 0 ? `Zostało: ${rem} g` : `Nadwyżka: +${Math.abs(rem)} g`;
  }

  function renderMealsList(meals) {
    const container = $("mealsList");
    $("mealCountBadge").textContent = meals.length;

    if (!meals.length) {
      container.innerHTML = `
        <div class="empty-state">
          Brak zapisanych posiłków na ten dzień.<br/>
          Kliknij <strong>Zrób zdjęcie</strong>, <strong>Opisz dla AI</strong> albo <strong>+ Wpis ręczny</strong>.
        </div>`;
      return;
    }

    container.innerHTML = "";
    meals.forEach((m) => {
      const card = document.createElement("div");
      card.className = "meal-card";
      const thumbHtml = m.photo_data_url
        ? `<img class="meal-thumb" src="${m.photo_data_url}" alt="${escapeHtml(m.meal_name)}" loading="lazy" />`
        : `<div class="meal-thumb-placeholder">🍽️</div>`;

      const noteLine =
        m.notes || (Array.isArray(m.ingredients) && m.ingredients.length ? m.ingredients.map((i) => i.name).join(", ") : "");

      card.innerHTML = `
        <div class="meal-card-main">
          ${thumbHtml}
          <div class="meal-info">
            <div class="meal-top-line">
              <span class="meal-title">${escapeHtml(m.meal_name)}</span>
              <span class="meal-kcal">${Math.round(m.kcal)} kcal</span>
            </div>
            <div class="meal-subline">${escapeHtml(m.slot)} • ${escapeHtml(m.meal_time)}${m.total_weight_g ? ` • ~${Math.round(m.total_weight_g)} g` : ""}</div>
            <div class="macro-pills">
              <span class="pill pill-p">B: ${round1(m.protein_g)}g</span>
              <span class="pill pill-f">T: ${round1(m.fat_g)}g</span>
              <span class="pill pill-c">W: ${round1(m.carbs_g)}g</span>
            </div>
          </div>
        </div>
        <div class="meal-card-footer">
          <span class="meal-note-small">${escapeHtml(noteLine)}</span>
          <div class="meal-actions">
            <button class="btn-secondary btn-xs" type="button" data-act="edit">Edytuj</button>
            <button class="btn-danger-ghost" type="button" data-act="delete">Usuń</button>
          </div>
        </div>
      `;

      card.querySelector('[data-act="edit"]').onclick = () => openEditMealModal(m);
      card.querySelector('[data-act="delete"]').onclick = () => handleDeleteMeal(m.id);
      container.appendChild(card);
    });
  }

  function renderHistoryChart(timeline) {
    const box = $("historyChart");
    const goal = Math.max(1, Number(state.settings.daily_kcal) || 2200);
    const maxVal = Math.max(goal * 1.15, ...timeline.map((d) => d.kcal || 0), 500);

    const w = 640;
    const h = 190;
    const padL = 12;
    const padR = 12;
    const padT = 18;
    const padB = 28;
    const chartH = h - padT - padB;
    const barGap = 8;
    const barW = (w - padL - padR - barGap * (timeline.length - 1)) / timeline.length;
    const goalY = padT + chartH * (1 - goal / maxVal);

    let barsSvg = "";
    timeline.forEach((d, idx) => {
      const val = d.kcal || 0;
      const bh = (val / maxVal) * chartH;
      const x = padL + idx * (barW + barGap);
      const y = padT + chartH - bh;
      const color = val === 0 ? "#242e42" : val > goal * 1.06 ? "#ef4444" : "#22c55e";
      const dayLabel = `${d.meal_date.slice(8, 10)}.${d.meal_date.slice(5, 7)}`;

      barsSvg += `
        <g>
          <rect x="${x.toFixed(1)}" y="${Math.max(padT, y).toFixed(1)}" width="${barW.toFixed(1)}"
                height="${Math.max(3, bh).toFixed(1)}" rx="5" fill="${color}">
            <title>${d.meal_date}: ${Math.round(val)} kcal (B:${d.protein_g}g T:${d.fat_g}g W:${d.carbs_g}g)</title>
          </rect>
          <text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle"
                fill="#94a3b8" font-size="10">${dayLabel}</text>
        </g>`;
    });

    box.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;min-width:460px;height:auto;display:block;">
        <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${w - padR}" y2="${goalY.toFixed(1)}"
              stroke="#06b6d4" stroke-width="1.5" stroke-dasharray="5 5" />
        <text x="${w - padR}" y="${(goalY - 5).toFixed(1)}" text-anchor="end" fill="#06b6d4" font-size="10">
          Cel: ${goal} kcal
        </text>
        ${barsSvg}
      </svg>`;

    const activeDays = timeline.filter((d) => d.kcal > 0);
    const count = Math.max(1, activeDays.length);
    const avgKcal = Math.round(activeDays.reduce((s, d) => s + d.kcal, 0) / count);
    const avgP = round1(activeDays.reduce((s, d) => s + d.protein_g, 0) / count);
    const avgF = round1(activeDays.reduce((s, d) => s + d.fat_g, 0) / count);
    const avgC = round1(activeDays.reduce((s, d) => s + d.carbs_g, 0) / count);

    $("historyAverages").innerHTML = `
      <div class="avg-tile"><strong>${avgKcal}</strong><small>Śr. kcal</small></div>
      <div class="avg-tile"><strong style="color:var(--protein)">${avgP} g</strong><small>Śr. białko</small></div>
      <div class="avg-tile"><strong style="color:var(--fat)">${avgF} g</strong><small>Śr. tłuszcz</small></div>
      <div class="avg-tile"><strong style="color:var(--carbs)">${avgC} g</strong><small>Śr. węgle</small></div>
    `;
  }

  function renderRecentMeals(meals) {
    const container = $("recentMealsList");
    if (!meals.length) {
      container.innerHTML = `<div class="empty-state">Tu pojawią się Twoje ostatnie posiłki do szybkiego powtórzenia jednym kliknięciem.</div>`;
      return;
    }
    container.innerHTML = "";
    meals.forEach((m) => {
      const card = document.createElement("div");
      card.className = "meal-card";
      card.innerHTML = `
        <div class="meal-card-main">
          <div class="meal-info">
            <div class="meal-top-line">
              <span class="meal-title">${escapeHtml(m.meal_name)}</span>
              <span class="meal-kcal">${Math.round(m.kcal)} kcal</span>
            </div>
            <div class="macro-pills" style="margin-top:6px;">
              <span class="pill pill-p">B: ${round1(m.protein_g)}g</span>
              <span class="pill pill-f">T: ${round1(m.fat_g)}g</span>
              <span class="pill pill-c">W: ${round1(m.carbs_g)}g</span>
            </div>
          </div>
          <button class="btn-primary btn-sm" type="button">+ Dziś</button>
        </div>`;

      card.querySelector("button").onclick = async () => {
        const copy = { ...m };
        delete copy.id;
        delete copy.created_at;
        copy.meal_date = state.currentDate;
        copy.meal_time = CaloDB.getLocalTimeHm();
        await CaloDB.addMeal(copy);
        showToast(`Dodano „${m.meal_name}” do dnia ${state.currentDate}`);
        await loadDay(state.currentDate);
      };
      container.appendChild(card);
    });
  }

  async function renderSettingsUI() {
    const s = state.settings;
    $("maskedKeyHint").textContent = s.gemini_api_key
      ? `(zapisany: ${maskKey(s.gemini_api_key)})`
      : "(brak klucza)";
    $("setApiKey").value = "";

    const sel = $("setModelSelect");
    sel.innerHTML = "";
    let matched = false;
    CaloGemini.AVAILABLE_MODELS.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      if (m.id === s.gemini_model) {
        opt.selected = true;
        matched = true;
      }
      sel.appendChild(opt);
    });
    $("setCustomModel").value = matched ? "" : s.gemini_model || "";

    $("setKcal").value = s.daily_kcal;
    $("setProtein").value = s.daily_protein_g;
    $("setFat").value = s.daily_fat_g;
    $("setCarbs").value = s.daily_carbs_g;
    $("setContext").value = s.custom_context || "";
    $("setSavePhotos").checked = Boolean(s.save_photos);
    $("pinStatusHint").textContent = s.pin_hash ? "PIN: aktywny (chroni otwarcie aplikacji na tym urządzeniu)" : "PIN: wyłączony";

    const est = await CaloDB.estimateStorageUsage();
    if (est) {
      const mb = (est.usageBytes / (1024 * 1024)).toFixed(2);
      $("storageInfoText").textContent = `Zajęta pamięć lokalna aplikacji: ~${mb} MB`;
    } else {
      $("storageInfoText").textContent = "Pamięć lokalna: IndexedDB aktywne";
    }
  }

  // ---------- MODAL FLOW ----------
  function showModalStep(stepId) {
    ["stepInput", "stepLoading", "stepReview"].forEach((id) => {
      $(id).classList.toggle("hidden", id !== stepId);
    });
  }

  function resetModalState() {
    state.editingMealId = null;
    state.pendingAiBase64 = null;
    state.pendingThumbDataUrl = null;
    state.baseAnalysis = null;
    state.currentMultiplier = 1.0;
    showModalError("");
  }

  async function openCaptureModal(file = null) {
    resetModalState();
    $("modalTitle").textContent = "Nowy posiłek AI";
    $("aiNoteInput").value = "";
    $("refineInput").value = "";
    $("refineBox").classList.remove("hidden");
    $("portionBar").classList.remove("hidden");
    $("btnBackToInput").classList.remove("hidden");

    if (file) {
      await handleImageSelected(file);
    } else {
      clearPendingPhoto();
    }

    showModalStep("stepInput");
    $("mealModal").classList.remove("hidden");
  }

  function openManualModal() {
    resetModalState();
    $("modalTitle").textContent = "Wpis ręczny";
    $("refineInput").value = "";
    $("refineBox").classList.add("hidden");
    $("portionBar").classList.add("hidden");
    $("btnBackToInput").classList.add("hidden");

    state.baseAnalysis = {
      meal_name: "",
      total_weight_g: 0,
      kcal: 0,
      protein_g: 0,
      fat_g: 0,
      carbs_g: 0,
      confidence: "wysoka",
      notes: "Wpis ręczny",
      ingredients: [],
      photo_data_url: null,
    };
    populateReviewFromAnalysis(state.baseAnalysis, guessDefaultSlot());
    showModalStep("stepReview");
    $("mealModal").classList.remove("hidden");
    setTimeout(() => $("mealNameInput").focus(), 50);
  }

  function openEditMealModal(meal) {
    resetModalState();
    state.editingMealId = meal.id;
    state.pendingThumbDataUrl = meal.photo_data_url || null;
    state.baseAnalysis = JSON.parse(JSON.stringify(meal));

    $("modalTitle").textContent = "Edycja posiłku";
    $("refineInput").value = "";
    $("refineBox").classList.remove("hidden");
    $("portionBar").classList.remove("hidden");
    $("btnBackToInput").classList.add("hidden");

    populateReviewFromAnalysis(state.baseAnalysis, meal.slot);
    showModalStep("stepReview");
    $("mealModal").classList.remove("hidden");
  }

  function closeModal() {
    $("mealModal").classList.add("hidden");
    showModalError("");
  }

  async function handleImageSelected(file) {
    showModalError("");
    try {
      const processed = await CaloImage.processMealFile(file);
      state.pendingAiBase64 = processed.aiBase64;
      state.pendingThumbDataUrl = processed.thumbDataUrl;
      $("photoPreviewImg").src = processed.thumbDataUrl;
      $("photoPreviewWrap").classList.remove("hidden");
    } catch (err) {
      showModalError(err.message || "Nie udało się przetworzyć zdjęcia.");
    }
  }

  function clearPendingPhoto() {
    state.pendingAiBase64 = null;
    state.pendingThumbDataUrl = null;
    $("photoPreviewImg").src = "";
    $("photoPreviewWrap").classList.add("hidden");
  }

  async function runAiAnalysis(isRefine = false) {
    showModalError("");
    const apiKey = state.settings.gemini_api_key;
    if (!apiKey) {
      showModalError("Brak zapisanego klucza Gemini API. Wejdź w Ustawienia, wklej klucz i kliknij „Zapisz ustawienia”.");
      return;
    }

    const note = $("aiNoteInput").value.trim();
    const correction = $("refineInput").value.trim();

    if (isRefine && !correction) {
      showModalError("Wpisz korektę w polu obok przycisku, np. „to był skyr” albo „bez oliwy”.");
      return;
    }
    if (!isRefine && !state.pendingAiBase64 && !note) {
      showModalError("Dodaj zdjęcie posiłku albo wpisz jego opis tekstowy powyżej.");
      return;
    }

    let imageBase64 = state.pendingAiBase64;
    if (!imageBase64 && state.pendingThumbDataUrl) {
      try {
        imageBase64 = await CaloImage.dataUrlToAiBase64(state.pendingThumbDataUrl);
      } catch {
        imageBase64 = null;
      }
    }

    $("loadingText").textContent = `Gemini (${state.settings.gemini_model}) analizuje posiłek...`;
    showModalStep("stepLoading");

    try {
      const result = await CaloGemini.analyzeMeal({
        apiKey,
        modelName: state.settings.gemini_model,
        imageBase64,
        mimeType: "image/jpeg",
        userNote: isRefine ? "" : note,
        customContext: state.settings.custom_context,
        previousResult: isRefine ? collectReviewData() : null,
        correctionText: isRefine ? correction : "",
      });

      result.photo_data_url = state.settings.save_photos ? state.pendingThumbDataUrl : null;
      state.baseAnalysis = result;
      state.currentMultiplier = 1.0;
      $("refineInput").value = "";
      $("refineBox").classList.remove("hidden");
      $("portionBar").classList.remove("hidden");

      const currentSlot = isRefine ? $("mealSlotSelect").value : guessDefaultSlot();
      populateReviewFromAnalysis(result, currentSlot);
      showModalStep("stepReview");
    } catch (err) {
      showModalError(err.message || "Nie udało się przeanalizować posiłku przez AI.");
      showModalStep(isRefine ? "stepReview" : "stepInput");
    }
  }

  function populateReviewFromAnalysis(data, slot) {
    const thumb = $("reviewThumb");
    const previewSrc = data.photo_data_url || state.pendingThumbDataUrl;
    if (previewSrc) {
      thumb.src = previewSrc;
      thumb.classList.remove("hidden");
    } else {
      thumb.classList.add("hidden");
    }

    const confMap = {
      wysoka: "Pewność: wysoka",
      srednia: "Pewność: średnia",
      niska: "Pewność: niska",
    };
    $("confidenceBadge").textContent = confMap[data.confidence] || "Pewność: średnia";
    $("mealSlotSelect").value = slot || guessDefaultSlot();
    $("mealNameInput").value = data.meal_name || "";
    $("aiNotesInput").value = data.notes || "";

    document.querySelectorAll(".portion-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.mult) === state.currentMultiplier);
    });
    $("portionLabel").textContent = `${state.currentMultiplier.toFixed(2).replace(/\.00$/, ".0")}×`;

    $("editKcal").value = round1(data.kcal);
    $("editProtein").value = round1(data.protein_g);
    $("editFat").value = round1(data.fat_g);
    $("editCarbs").value = round1(data.carbs_g);

    renderIngredientsEditor(data.ingredients || []);
  }

  function renderIngredientsEditor(ingredients) {
    const list = $("ingredientsEditor");
    list.innerHTML = "";
    ingredients.forEach((ing) => list.appendChild(createIngredientRow(ing)));
  }

  function createIngredientRow(ing = { name: "", weight_g: 100, kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0 }) {
    const row = document.createElement("div");
    row.className = "ing-row";
    row.innerHTML = `
      <input type="text" class="ing-name" value="${escapeHtml(ing.name || "")}" placeholder="Składnik" />
      <input type="number" class="ing-w" value="${round1(ing.weight_g)}" step="1" min="0" title="Waga (g)" placeholder="g" />
      <input type="number" class="ing-k" value="${round1(ing.kcal)}" step="1" min="0" title="Kcal" placeholder="kcal" />
      <input type="number" class="ing-p ing-macro-extra" value="${round1(ing.protein_g)}" step="0.5" min="0" title="Białko (g)" placeholder="B" />
      <input type="number" class="ing-f ing-macro-extra" value="${round1(ing.fat_g)}" step="0.5" min="0" title="Tłuszcz (g)" placeholder="T" />
      <input type="number" class="ing-c ing-macro-extra" value="${round1(ing.carbs_g)}" step="0.5" min="0" title="Węgle (g)" placeholder="W" />
      <button type="button" class="ing-del" title="Usuń składnik">&times;</button>
    `;

    row.querySelector(".ing-del").onclick = () => {
      row.remove();
      recalcTotalsFromIngredients();
    };
    row.querySelectorAll('input[type="number"]').forEach((inp) => {
      inp.addEventListener("input", recalcTotalsFromIngredients);
    });
    return row;
  }

  function recalcTotalsFromIngredients() {
    const rows = [...document.querySelectorAll("#ingredientsEditor .ing-row")];
    if (!rows.length) return;
    let kcal = 0, p = 0, f = 0, c = 0;
    rows.forEach((r) => {
      kcal += Number(r.querySelector(".ing-k").value) || 0;
      p += Number(r.querySelector(".ing-p").value) || 0;
      f += Number(r.querySelector(".ing-f").value) || 0;
      c += Number(r.querySelector(".ing-c").value) || 0;
    });
    $("editKcal").value = round1(kcal);
    $("editProtein").value = round1(p);
    $("editFat").value = round1(f);
    $("editCarbs").value = round1(c);
  }

  function applyPortionMultiplier(mult) {
    if (!state.baseAnalysis) return;
    state.currentMultiplier = mult;
    const scaled = {
      ...state.baseAnalysis,
      total_weight_g: round1((state.baseAnalysis.total_weight_g || 0) * mult),
      kcal: round1((state.baseAnalysis.kcal || 0) * mult),
      protein_g: round1((state.baseAnalysis.protein_g || 0) * mult),
      fat_g: round1((state.baseAnalysis.fat_g || 0) * mult),
      carbs_g: round1((state.baseAnalysis.carbs_g || 0) * mult),
      ingredients: (state.baseAnalysis.ingredients || []).map((i) => ({
        ...i,
        weight_g: round1((i.weight_g || 0) * mult),
        kcal: round1((i.kcal || 0) * mult),
        protein_g: round1((i.protein_g || 0) * mult),
        fat_g: round1((i.fat_g || 0) * mult),
        carbs_g: round1((i.carbs_g || 0) * mult),
      })),
    };
    populateReviewFromAnalysis(scaled, $("mealSlotSelect").value);
  }

  function collectReviewData() {
    const rows = [...document.querySelectorAll("#ingredientsEditor .ing-row")];
    const ingredients = rows.map((r) => ({
      name: r.querySelector(".ing-name").value.trim() || "Składnik",
      weight_g: round1(r.querySelector(".ing-w").value),
      kcal: round1(r.querySelector(".ing-k").value),
      protein_g: round1(r.querySelector(".ing-p").value),
      fat_g: round1(r.querySelector(".ing-f").value),
      carbs_g: round1(r.querySelector(".ing-c").value),
    }));
    const totalWeight = ingredients.length
      ? round1(ingredients.reduce((s, i) => s + i.weight_g, 0))
      : round1((state.baseAnalysis?.total_weight_g || 0) * state.currentMultiplier);

    const kcal = round1($("editKcal").value);
    const protein_g = round1($("editProtein").value);
    const fat_g = round1($("editFat").value);
    const carbs_g = round1($("editCarbs").value);

    // If user entered macros but left kcal = 0, estimate kcal automatically (4*B + 9*T + 4*W)
    const computedKcal =
      kcal > 0 ? kcal : round1(protein_g * 4 + fat_g * 9 + carbs_g * 4);

    return {
      meal_date: state.currentDate,
      slot: $("mealSlotSelect").value,
      meal_name: $("mealNameInput").value.trim() || "Posiłek",
      total_weight_g: totalWeight,
      kcal: computedKcal,
      protein_g,
      fat_g,
      carbs_g,
      confidence: state.baseAnalysis?.confidence || "wysoka",
      notes: $("aiNotesInput").value.trim(),
      ingredients,
      photo_data_url: state.settings.save_photos ? state.pendingThumbDataUrl : null,
    };
  }

  async function handleSaveMeal() {
    showModalError("");
    try {
      const payload = collectReviewData();
      if (!payload.meal_name.trim()) {
        showModalError("Wpisz nazwę posiłku przed zapisaniem.");
        return;
      }

      if (state.editingMealId) {
        await CaloDB.updateMeal(state.editingMealId, payload);
        showToast("Zaktualizowano posiłek");
      } else {
        await CaloDB.addMeal(payload);
        showToast("Zapisano posiłek");
      }

      closeModal();
      await loadDay(state.currentDate);
    } catch (err) {
      showModalError("Błąd zapisu do bazy urządzenia: " + (err.message || err));
    }
  }

  async function handleDeleteMeal(mealId) {
    if (!confirm("Usunąć ten posiłek?")) return;
    await CaloDB.deleteMeal(mealId);
    showToast("Usunięto posiłek");
    await loadDay(state.currentDate);
  }

  // ---------- EXPORTS & BACKUP ----------
  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportCsv() {
    const meals = await CaloDB.getAllMeals();
    const header = ["Data", "Godzina", "Pora", "Posiłek", "Waga (g)", "Kcal", "Białko (g)", "Tłuszcze (g)", "Węglowodany (g)", "Uwagi"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [header.map(esc).join(";")];
    meals.forEach((m) => {
      lines.push(
        [m.meal_date, m.meal_time, m.slot, m.meal_name, m.total_weight_g, m.kcal, m.protein_g, m.fat_g, m.carbs_g, m.notes]
          .map(esc)
          .join(";")
      );
    });
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    triggerDownload(blob, `calovision_export_${CaloDB.getLocalTodayIso()}.csv`);
    showToast("Pobrano plik CSV");
  }

  async function exportJson() {
    const backup = await CaloDB.exportBackupJson();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8;" });
    triggerDownload(blob, `calovision_backup_${CaloDB.getLocalTodayIso()}.json`);
    showToast("Pobrano kopię zapasową JSON");
  }

  // ---------- NAVIGATION ----------
  function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
    $(`tab-${tabName}`).classList.add("active");

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });

    if (tabName === "history") loadHistory();
    if (tabName === "settings") renderSettingsUI();
  }

  // ---------- PIN LOCK ----------
  function checkPinGate() {
    if (!state.settings.pin_hash) return;
    $("pinLockScreen").classList.remove("hidden");
    $("pinUnlockInput").value = "";
    $("pinUnlockError").classList.add("hidden");
    setTimeout(() => $("pinUnlockInput").focus(), 50);
  }

  async function tryUnlockPin() {
    const entered = $("pinUnlockInput").value.trim();
    const hashed = await hashPin(entered);
    if (hashed === state.settings.pin_hash) {
      $("pinLockScreen").classList.add("hidden");
    } else {
      $("pinUnlockError").textContent = "Nieprawidłowy PIN.";
      $("pinUnlockError").classList.remove("hidden");
      $("pinUnlockInput").value = "";
      $("pinUnlockInput").focus();
    }
  }

  // ---------- EVENTS ----------
  function bindEvents() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    $("prevDayBtn").onclick = () => loadDay(shiftDate(state.currentDate, -1));
    $("nextDayBtn").onclick = () => loadDay(shiftDate(state.currentDate, 1));
    $("datePicker").onchange = (e) => e.target.value && loadDay(e.target.value);

    $("btnCamera").onclick = () => $("cameraInput").click();
    $("btnGallery").onclick = () => $("galleryInput").click();
    $("btnTextLog").onclick = () => openCaptureModal(null);
    $("fabCapture").onclick = () => openCaptureModal(null);
    $("btnQuickManual").onclick = openManualModal;

    $("modalCameraBtn").onclick = () => $("cameraInput").click();
    $("modalGalleryBtn").onclick = () => $("galleryInput").click();

    const handleFilePick = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if ($("mealModal").classList.contains("hidden")) {
        await openCaptureModal(file);
      } else {
        await handleImageSelected(file);
      }
    };
    $("cameraInput").addEventListener("change", handleFilePick);
    $("galleryInput").addEventListener("change", handleFilePick);

    // Desktop Ctrl+V image paste
    window.addEventListener("paste", async (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            if ($("mealModal").classList.contains("hidden")) {
              await openCaptureModal(file);
            } else {
              await handleImageSelected(file);
            }
            showToast("Wklejono zdjęcie ze schowka");
          }
          break;
        }
      }
    });

    $("btnClearPhoto").onclick = clearPendingPhoto;
    $("modalCloseBtn").onclick = closeModal;
    $("modalBackdrop").onclick = closeModal;

    $("btnRunAi").onclick = () => runAiAnalysis(false);
    $("btnRefineAi").onclick = () => runAiAnalysis(true);

    $("btnManualSkip").onclick = () => {
      showModalError("");
      const noteName = $("aiNoteInput").value.trim();
      state.baseAnalysis = {
        meal_name: noteName || "",
        total_weight_g: 0,
        kcal: 0,
        protein_g: 0,
        fat_g: 0,
        carbs_g: 0,
        confidence: "wysoka",
        notes: "Wpis ręczny",
        ingredients: [],
        photo_data_url: state.pendingThumbDataUrl,
      };
      $("refineBox").classList.toggle("hidden", !state.settings.gemini_api_key);
      $("portionBar").classList.add("hidden");
      populateReviewFromAnalysis(state.baseAnalysis, guessDefaultSlot());
      showModalStep("stepReview");
    };

    $("btnBackToInput").onclick = () => {
      showModalError("");
      showModalStep("stepInput");
    };
    $("btnSaveMeal").onclick = handleSaveMeal;

    $("btnAddIngredient").onclick = () => {
      $("ingredientsEditor").appendChild(createIngredientRow());
    };

    document.querySelectorAll(".portion-chips .chip").forEach((chip) => {
      chip.onclick = () => applyPortionMultiplier(Number(chip.dataset.mult));
    });

    // Settings
    $("btnSaveSettings").onclick = async () => {
      const typedKey = $("setApiKey").value.trim();
      const customModel = $("setCustomModel").value.trim();
      const updates = {
        gemini_model: customModel || $("setModelSelect").value,
        daily_kcal: $("setKcal").value,
        daily_protein_g: $("setProtein").value,
        daily_fat_g: $("setFat").value,
        daily_carbs_g: $("setCarbs").value,
        custom_context: $("setContext").value,
        save_photos: $("setSavePhotos").checked,
      };
      if (typedKey) {
        updates.gemini_api_key = typedKey;
      }
      state.settings = await CaloDB.saveSettings(updates);
      renderApiStatus();
      await renderSettingsUI();
      renderDashboard();
      showToast("Zapisano ustawienia lokalnie");
    };

    $("btnClearApiKey").onclick = async () => {
      if (!confirm("Usunąć zapisany klucz Gemini API z tego urządzenia?")) return;
      state.settings = await CaloDB.saveSettings({ gemini_api_key: "" });
      renderApiStatus();
      await renderSettingsUI();
      showToast("Usunięto klucz API");
    };

    $("btnTestApi").onclick = async () => {
      const box = $("apiTestBox");
      const typedKey = $("setApiKey").value.trim();
      const keyToTest = typedKey || state.settings.gemini_api_key;
      const customModel = $("setCustomModel").value.trim();
      const modelToTest = customModel || $("setModelSelect").value;

      box.className = "inline-box info";
      box.textContent = `Testowanie połączenia z ${modelToTest}...`;

      try {
        const res = await CaloGemini.testConnection(keyToTest, modelToTest);
        // Auto-save key & model if test succeeded with newly typed key
        if (typedKey || modelToTest !== state.settings.gemini_model) {
          state.settings = await CaloDB.saveSettings({
            gemini_api_key: keyToTest,
            gemini_model: modelToTest,
          });
          renderApiStatus();
          await renderSettingsUI();
        }
        box.className = "inline-box ok";
        box.textContent = `Połączono z ${res.model} (${res.latencyMs} ms). Klucz i model zostały zapisane!`;
      } catch (err) {
        box.className = "inline-box err";
        box.textContent = err.message || "Nie udało się połączyć z Gemini API.";
      }
    };

    // PIN
    $("btnSetPin").onclick = async () => {
      const pin = $("setPinInput").value.trim();
      if (pin.length < 4) {
        showToast("PIN musi mieć minimum 4 cyfry.");
        return;
      }
      const hashed = await hashPin(pin);
      state.settings = await CaloDB.saveSettings({ pin_hash: hashed });
      $("setPinInput").value = "";
      await renderSettingsUI();
      showToast("Ustawiono lokalny PIN");
    };

    $("btnRemovePin").onclick = async () => {
      state.settings = await CaloDB.saveSettings({ pin_hash: "" });
      await renderSettingsUI();
      showToast("Wyłączono blokadę PIN");
    };

    $("btnPinUnlock").onclick = tryUnlockPin;
    $("pinUnlockInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") tryUnlockPin();
    });

    // Exports & Backup
    $("btnExportCsv").onclick = exportCsv;
    $("btnExportJson").onclick = exportJson;
    $("btnImportJson").onclick = () => $("importJsonInput").click();
    $("importJsonInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const count = await CaloDB.importBackupJson(parsed);
        await loadSettings();
        await loadDay(state.currentDate);
        showToast(`Zaimportowano ${count} posiłków z kopii zapasowej.`);
      } catch (err) {
        showToast("Błąd importu: " + (err.message || "nieprawidłowy plik JSON"));
      }
    });
  }

  // ---------- INIT ----------
  async function init() {
    populateSlotsSelect();
    bindEvents();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    await loadSettings();
    checkPinGate();
    await loadDay(state.currentDate);
  }

  init().catch((err) => {
    console.error(err);
    showToast("Błąd uruchamiania aplikacji: " + (err.message || err));
  });
})();
