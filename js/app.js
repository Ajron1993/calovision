(function () {
  "use strict";

  const MEAL_SLOTS = ["Śniadanie", "II Śniadanie", "Obiad", "Kolacja", "Przekąska"];
  const SLOT_ICON_NAMES = {
    "Śniadanie": "sunrise",
    "II Śniadanie": "sun",
    "Obiad": "utensils",
    "Kolacja": "moon",
    "Przekąska": "apple",
  };

  function ico(name, cls = "") {
    return window.CaloIcons ? window.CaloIcons.svg(name, cls) : "";
  }

  const state = {
    currentDate: CaloDB.getLocalTodayIso(),
    settings: { ...CaloDB.DEFAULT_SETTINGS },
    aiUsageToday: 0,
    aiUsageByModel: {},
    dayData: null,
    products: [],

    // Meal modal state
    editingMealId: null,
    captureMode: "meal", // "meal" | "label"
    lastAnalysisMode: "meal",
    preferredSlot: null,
    pendingAiBase64: null,
    pendingThumbDataUrl: null,
    baseAnalysis: null,
    currentMultiplier: 1.0,

    // Barcode modal state
    barcodeProduct: null,
    barcodeLastCode: "",
    barcodePurpose: "log", // "log" | "products"

    // Quick-add product modal state
    quickProduct: null,

    // Product form modal state
    editingProductId: null,
    pfUnitType: "g",

    // Voice target ("note" | "refine" | null)
    voiceTarget: null,

    // Hardening & PWA update state
    lastKnownToday: CaloDB.getLocalTodayIso(),
    savingMeal: false,
    savingProduct: false,
    savingQuickProd: false,
    savingBarcode: false,
    swWaitingWorker: null,
    swRegistration: null,

    // Pakiet 1 & 3 state
    ringMode: "remaining", // "remaining" | "consumed"
    historyDays: 14,
    historyMetric: "kcal", // "kcal" | "protein"
    selectedHistoryDate: null,
    lastHistoryData: null,
    overlayStack: [],
    suppressNextPopstate: false,
  };

  const $ = (id) => document.getElementById(id);

  function parseNum(val) {
    if (typeof val === "string") {
      val = val.replace(",", ".").trim();
    }
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }

  function round1(val) {
    const n = parseNum(val);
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

  function showToast(msg, opts = null) {
    const t = $("toast");
    const msgEl = $("toastMessage");
    const btn = $("toastActionBtn");
    msgEl.textContent = msg;

    if (opts && opts.actionLabel && typeof opts.onAction === "function") {
      btn.textContent = opts.actionLabel;
      btn.classList.remove("hidden");
      btn.onclick = async () => {
        clearTimeout(showToast._timer);
        t.classList.add("hidden");
        try {
          await opts.onAction();
        } catch (err) {
          console.error(err);
        }
      };
    } else {
      btn.classList.add("hidden");
      btn.onclick = null;
    }

    t.classList.remove("hidden");
    clearTimeout(showToast._timer);
    const ms = (opts && Number(opts.durationMs)) || (opts && opts.actionLabel ? 5500 : 3400);
    showToast._timer = setTimeout(() => t.classList.add("hidden"), ms);
  }

  // ---------- ANDROID BACK / HISTORY API OVERLAY STACK ----------
  function pushOverlay(id, closeFn) {
    if (state.overlayStack.some((item) => item.id === id)) return;
    state.overlayStack.push({ id, closeFn });
    try {
      window.history.pushState({ calovisionOverlay: id, depth: state.overlayStack.length }, "");
    } catch {}
  }

  function popOverlay(id) {
    const idx = state.overlayStack.findIndex((item) => item.id === id);
    if (idx === -1) return;
    state.overlayStack.splice(idx, 1);
    if (window.history.state && window.history.state.calovisionOverlay === id) {
      state.suppressNextPopstate = true;
      window.history.back();
    }
  }

  window.addEventListener("popstate", () => {
    if (state.suppressNextPopstate) {
      state.suppressNextPopstate = false;
      return;
    }
    if (state.overlayStack.length > 0) {
      const top = state.overlayStack.pop();
      if (top && typeof top.closeFn === "function") {
        top.closeFn(true);
      }
    }
  });

  // ---------- FAB SPEED-DIAL SHEET ----------
  function openFabSpeedDial() {
    $("fabSpeedDial").classList.remove("hidden");
    pushOverlay("fabSpeedDial", (fromPop) => closeFabSpeedDial(fromPop));
  }

  function closeFabSpeedDial(fromPopstate = false) {
    $("fabSpeedDial").classList.add("hidden");
    if (!fromPopstate) popOverlay("fabSpeedDial");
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

  function showRetryInfo(msg) {
    const box = $("retryInfoBanner");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function showBarcodeError(msg) {
    const box = $("barcodeErrorBox");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function showProdFormError(msg) {
    const box = $("prodFormError");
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
    let h = 0;
    for (let i = 0; i < raw.length; i++) {
      h = (h * 31 + raw.charCodeAt(i)) >>> 0;
    }
    return `fallback_${h.toString(16)}`;
  }

  // ---------- LIGHTBOX ----------
  function openLightbox(src, caption) {
    if (!src) return;
    $("lightboxImg").src = src;
    $("lightboxCaption").textContent = caption || "";
    $("photoLightbox").classList.remove("hidden");
    pushOverlay("photoLightbox", (fromPop) => closeLightbox(fromPop));
  }

  function closeLightbox(fromPopstate = false) {
    $("photoLightbox").classList.add("hidden");
    $("lightboxImg").src = "";
    if (!fromPopstate) popOverlay("photoLightbox");
  }

  // ---------- DATA LOADING ----------
  async function loadSettings() {
    let s = await CaloDB.getSettings();
    // Jednorazowa aktualizacja domyślnego routingu v6 (zachowuje klucz API, cele, posiłki i produkty)
    if (!s.v6_routing_migrated) {
      s = await CaloDB.saveSettings({
        plate_model_primary: "gemini-helium",
        plate_model_secondary: "gemini-4-hydrogen",
        plate_model_custom: "",
        gemini_model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-3.8-flash",
        macro_search_grounding: false,
        v6_routing_migrated: true,
      });
    }
    state.settings = s;
    const usage = await CaloDB.getAiUsageToday();
    state.aiUsageToday = usage.count;
    state.aiUsageByModel = usage.byModel || {};
    renderApiStatus();
    await renderSettingsUI();
  }

  function renderAiUsageByModelPills() {
    const box = $("aiUsageByModelBox");
    if (!box) return;
    const map = state.aiUsageByModel || {};
    const limitMap = {};
    CaloGemini.AVAILABLE_MODELS.forEach((m) => {
      if (m.freeRpd) limitMap[m.id] = m.freeRpd;
    });

    const primaryPlate = (state.settings.plate_model_custom || state.settings.plate_model_primary || "gemini-helium").trim();
    const secondaryPlate = (state.settings.plate_model_secondary || "gemini-4-hydrogen").trim();
    const generalModel = (state.settings.gemini_model || "gemini-3.5-flash-lite").trim();

    const orderedKeys = [];
    [primaryPlate, secondaryPlate, generalModel, ...Object.keys(map)].forEach((k) => {
      if (k && !orderedKeys.includes(k)) orderedKeys.push(k);
    });

    box.innerHTML = "";
    orderedKeys.forEach((modelId) => {
      const used = Number(map[modelId]) || 0;
      const rpd = limitMap[modelId];
      const chip = document.createElement("span");
      let cls = "usage-chip";
      if (rpd && used >= rpd) cls += " full";
      else if (rpd && used >= Math.round(rpd * 0.75)) cls += " warn";
      chip.className = cls;
      const shortName = modelId.replace(/^gemini-/, "");
      chip.textContent = rpd ? `${shortName}: ${used}/${rpd}` : `${shortName}: ${used}`;
      box.appendChild(chip);
    });
  }

  async function refreshAiUsageUi() {
    const usage = await CaloDB.getAiUsageToday();
    state.aiUsageToday = usage.count;
    state.aiUsageByModel = usage.byModel || {};
    $("aiCounterPill").textContent = `AI: ${state.aiUsageToday}`;
    $("aiUsageDetailText").textContent = `Dzisiejsze zapytania AI: ${state.aiUsageToday} (reset limitów Google ok. 9:00 PL)`;
    renderAiUsageByModelPills();
  }

  async function loadDay(isoDate) {
    state.currentDate = isoDate;
    $("datePicker").value = isoDate;
    $("dateHumanLabel").textContent = formatDateHuman(isoDate);
    state.dayData = await CaloDB.getDailySummary(isoDate);
    renderDashboard();
    if (window.CaloPro && typeof window.CaloPro.onDayLoaded === "function") {
      window.CaloPro.onDayLoaded(isoDate).catch(() => {});
    }
  }

  async function loadProducts() {
    state.products = await CaloDB.getProducts();
    renderProductsList();
  }

  async function loadHistory() {
    const data = await CaloDB.getHistoryStats(state.historyDays);
    state.lastHistoryData = data;
    renderHistoryChart(data.timeline);
    renderRecentMeals(data.recent_meals);
    if (window.CaloPro && typeof window.CaloPro.onHistoryOpened === "function") {
      await window.CaloPro.onHistoryOpened();
    }
  }

  // ---------- RENDERERS ----------
  function populateAllSlotSelects() {
    ["mealSlotSelect", "barcodeSlotSelect", "quickProdSlotSelect"].forEach((id) => {
      const sel = $(id);
      if (!sel) return;
      sel.innerHTML = "";
      MEAL_SLOTS.forEach((slot) => {
        const opt = document.createElement("option");
        opt.value = slot;
        opt.textContent = slot;
        sel.appendChild(opt);
      });
    });
  }

  function renderApiStatus() {
    const dot = $("apiStatusDot");
    $("aiCounterPill").textContent = `AI: ${state.aiUsageToday}`;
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

    const pct = Math.round((t.kcal / targetKcal) * 100);
    if (state.ringMode === "consumed") {
      $("kcalRemainingValue").textContent = Math.round(t.kcal);
      $("kcalRemainingLabel").textContent = `zjedzono (${pct}%)`;
      $("kcalConsumedText").textContent =
        diffKcal >= 0 ? `Zostało: ${diffKcal} kcal` : `Ponad cel: +${Math.abs(diffKcal)} kcal`;
    } else {
      $("kcalRemainingValue").textContent = Math.abs(diffKcal);
      $("kcalRemainingLabel").textContent = diffKcal >= 0 ? "kcal zostało" : "kcal ponad cel";
      $("kcalConsumedText").textContent = `${Math.round(t.kcal)} / ${targetKcal} kcal (${pct}%)`;
    }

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

  function buildMealCard(m) {
    const card = document.createElement("div");
    card.className = "meal-card";
    const thumbHtml = m.photo_data_url
      ? `<img class="meal-thumb" src="${m.photo_data_url}" alt="${escapeHtml(m.meal_name)}" loading="lazy" />`
      : `<div class="meal-thumb-placeholder">${ico("utensils")}</div>`;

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
          <div class="meal-subline">${escapeHtml(m.meal_time)}${m.total_weight_g ? ` • ~${Math.round(m.total_weight_g)} g` : ""}</div>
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

    const imgEl = card.querySelector(".meal-thumb");
    if (imgEl && m.photo_data_url) {
      imgEl.onclick = () =>
        openLightbox(
          m.photo_data_url,
          `${m.meal_name} — ${Math.round(m.kcal)} kcal (B: ${round1(m.protein_g)}g • T: ${round1(m.fat_g)}g • W: ${round1(m.carbs_g)}g)`
        );
    }
    card.querySelector('[data-act="edit"]').onclick = () => openEditMealModal(m);
    card.querySelector('[data-act="delete"]').onclick = () => handleDeleteMeal(m.id);
    return card;
  }

  function renderMealsList(meals) {
    const container = $("mealsList");
    $("mealCountBadge").textContent = meals.length;

    if (!meals.length) {
      container.innerHTML = `
        <div class="empty-state">
          Brak zapisanych posiłków na ten dzień.<br/>
          Użyj przycisków powyżej lub dolnego <strong>+</strong> (Zdjęcie, Skanuj EAN, Etykieta, Głos, Ulubione).
        </div>`;
      return;
    }

    const grouped = new Map();
    MEAL_SLOTS.forEach((s) => grouped.set(s, []));
    meals.forEach((m) => {
      const slotName = grouped.has(m.slot) ? m.slot : "Przekąska";
      grouped.get(slotName).push(m);
    });

    container.innerHTML = "";
    grouped.forEach((slotMeals, slotName) => {
      if (!slotMeals.length) return;
      const slotKcal = Math.round(slotMeals.reduce((s, m) => s + (Number(m.kcal) || 0), 0));
      const slotProt = round1(slotMeals.reduce((s, m) => s + (Number(m.protein_g) || 0), 0));

      const groupEl = document.createElement("div");
      groupEl.className = "slot-group";

      const header = document.createElement("div");
      header.className = "slot-group-header";
      header.innerHTML = `
        <div class="slot-group-title">
          <span class="slot-ico">${ico(SLOT_ICON_NAMES[slotName] || "utensils", "ico-sm")}</span>
          <span>${escapeHtml(slotName)}</span>
        </div>
        <div class="slot-group-right">
          <span class="slot-totals"><strong>${slotKcal} kcal</strong> • B: ${slotProt}g</span>
          <button class="slot-add-btn" type="button" title="Dodaj posiłek do: ${escapeHtml(slotName)}">+</button>
        </div>
      `;
      header.querySelector(".slot-add-btn").onclick = () => openCaptureModal(null, "meal", slotName);

      groupEl.appendChild(header);
      slotMeals.forEach((m) => groupEl.appendChild(buildMealCard(m)));
      container.appendChild(groupEl);
    });
  }

  // ---------- FAVORITE / STAPLE PRODUCTS UI ----------
  function renderProductsList() {
    const q = ($("productsSearchInput").value || "").trim().toLowerCase();
    const sortMode = $("productsSortSelect") ? $("productsSortSelect").value : "popular";

    const list = state.products
      .filter((p) => {
        if (!q) return true;
        return (
          (p.name || "").toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          (p.barcode || "").toLowerCase().includes(q)
        );
      })
      .slice();

    if (sortMode === "name") {
      list.sort((a, b) => (a.name || "").localeCompare(b.name || "", "pl"));
    } else if (sortMode === "protein") {
      list.sort((a, b) => (Number(b.protein_g) || 0) - (Number(a.protein_g) || 0));
    }

    const maxLimit = CaloDB.MAX_FAVORITE_PRODUCTS || 50;
    $("productsCountBadge").textContent = `${state.products.length} / ${maxLimit}`;
    const container = $("productsList");

    if (!state.products.length) {
      container.innerHTML = `
        <div class="empty-state">
          Brak zapisanych stałych produktów.<br/>
          Kliknij <strong>+ Dodaj produkt</strong> albo <strong>Skanuj kod EAN</strong>, żeby dodać swoje ulubione produkty i logować je w 2 kliknięcia bez AI.
        </div>`;
      return;
    }

    if (!list.length) {
      container.innerHTML = `<div class="empty-state">Brak produktów pasujących do „${escapeHtml(q)}”.</div>`;
      return;
    }

    container.innerHTML = "";
    list.forEach((p) => {
      const defCalc = CaloDB.computeProductMacros(p, p.default_amount);
      const baseDesc =
        p.unit_type === "piece"
          ? `1 ${p.unit_label}${p.unit_weight_g ? ` (${p.unit_weight_g} g)` : ""}: ${Math.round(p.kcal)} kcal`
          : `100 g: ${Math.round(p.kcal)} kcal`;
      const defDesc =
        p.unit_type === "piece"
          ? `${p.default_amount} ${p.unit_label}`
          : `${p.default_amount} g`;

      const card = document.createElement("div");
      card.className = "product-card";
      card.innerHTML = `
        <div class="product-card-top">
          <div class="product-meta">
            <div class="product-title">${escapeHtml(p.name)}${p.brand ? ` <span class="muted">(${escapeHtml(p.brand)})</span>` : ""}</div>
            <div class="product-sub">${escapeHtml(baseDesc)} • Domyślnie: <strong>${escapeHtml(defDesc)} = ${Math.round(defCalc.kcal)} kcal</strong></div>
            <div class="macro-pills">
              <span class="pill pill-p">B: ${round1(defCalc.protein_g)}g</span>
              <span class="pill pill-f">T: ${round1(defCalc.fat_g)}g</span>
              <span class="pill pill-c">W: ${round1(defCalc.carbs_g)}g</span>
            </div>
          </div>
          <button class="btn-primary btn-sm" type="button" data-act="quick-add">+ Dodaj</button>
        </div>
        <div class="product-card-footer">
          <span>${p.barcode ? `<span class="ean-tag">EAN: ${escapeHtml(p.barcode)}</span>` : `<span class="muted">Użyto: ${p.use_count || 0}×</span>`}</span>
          <div class="meal-actions">
            <button class="btn-secondary btn-xs" type="button" data-act="edit">Edytuj</button>
            <button class="btn-danger-ghost" type="button" data-act="delete">Usuń</button>
          </div>
        </div>
      `;

      card.querySelector('[data-act="quick-add"]').onclick = () => openQuickProductModal(p);
      card.querySelector('[data-act="edit"]').onclick = () => openProductFormModal(p);
      card.querySelector('[data-act="delete"]').onclick = async () => {
        const snapshot = { ...p };
        delete snapshot.id;
        await CaloDB.deleteProduct(p.id);
        await loadProducts();
        showToast(`Usunięto „${p.name}”`, {
          actionLabel: "Cofnij",
          durationMs: 5500,
          onAction: async () => {
            await CaloDB.addProduct(snapshot);
            await loadProducts();
            showToast(`Przywrócono „${snapshot.name}”`);
          },
        });
      };
      container.appendChild(card);
    });
  }

  function openQuickProductModal(product) {
    state.quickProduct = product;
    $("quickProdTitle").textContent = product.name;
    const baseText =
      product.unit_type === "piece"
        ? `Wartości bazowe dla 1 ${product.unit_label}${product.unit_weight_g ? ` (${product.unit_weight_g} g)` : ""}: ${Math.round(product.kcal)} kcal • B: ${product.protein_g}g • T: ${product.fat_g}g • W: ${product.carbs_g}g`
        : `Wartości bazowe na 100 g: ${Math.round(product.kcal)} kcal • B: ${product.protein_g}g • T: ${product.fat_g}g • W: ${product.carbs_g}g`;
    $("quickProdBaseInfo").textContent = baseText;

    $("quickProdQtyLabel").textContent =
      product.unit_type === "piece" ? `Ilość (${product.unit_label})` : "Waga (g)";
    $("quickProdQtyInput").step = product.unit_type === "piece" ? "0.5" : "5";
    $("quickProdQtyInput").value = product.default_amount;
    $("quickProdSlotSelect").value = guessDefaultSlot();

    // Quick preset chips
    const chipsBox = $("quickProdChips");
    chipsBox.innerHTML = "";
    const presets =
      product.unit_type === "piece"
        ? [0.5, 1, 2, 3, 4]
        : Array.from(new Set([50, 100, 150, 200, 250, product.default_amount]))
            .filter((v) => v > 0)
            .sort((a, b) => a - b)
            .slice(0, 6);

    presets.forEach((val) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (Number(val) === Number(product.default_amount) ? " active" : "");
      btn.textContent = product.unit_type === "piece" ? `${val} ${product.unit_label}` : `${val} g`;
      btn.onclick = () => {
        $("quickProdQtyInput").value = val;
        chipsBox.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === btn));
        updateQuickProdLiveMacros();
      };
      chipsBox.appendChild(btn);
    });

    updateQuickProdLiveMacros();
    $("quickProductModal").classList.remove("hidden");
    pushOverlay("quickProductModal", (fromPop) => closeQuickProductModal(fromPop));
  }

  function updateQuickProdLiveMacros() {
    if (!state.quickProduct) return;
    const qty = Number($("quickProdQtyInput").value) || 0;
    const calc = CaloDB.computeProductMacros(state.quickProduct, qty);
    $("qpCalcKcal").textContent = Math.round(calc.kcal);
    $("qpCalcP").textContent = `${calc.protein_g} g`;
    $("qpCalcF").textContent = `${calc.fat_g} g`;
    $("qpCalcC").textContent = `${calc.carbs_g} g`;
  }

  function closeQuickProductModal(fromPopstate = false) {
    $("quickProductModal").classList.add("hidden");
    state.quickProduct = null;
    if (!fromPopstate) popOverlay("quickProductModal");
  }

  async function confirmQuickProductAdd() {
    if (!state.quickProduct || state.savingQuickProd) return;
    const p = state.quickProduct;
    const qty = parseNum($("quickProdQtyInput").value);
    if (qty <= 0) {
      showToast("Wpisz ilość większą od 0.");
      return;
    }
    state.savingQuickProd = true;
    $("btnQuickProdConfirm").disabled = true;
    try {
    const calc = CaloDB.computeProductMacros(p, qty);
    const amountDesc = p.unit_type === "piece" ? `${calc.amount} ${p.unit_label}` : `${calc.amount} g`;

    await CaloDB.addMeal({
      meal_date: state.currentDate,
      slot: $("quickProdSlotSelect").value,
      meal_name: `${p.name} (${amountDesc})`,
      total_weight_g: calc.total_weight_g,
      kcal: calc.kcal,
      protein_g: calc.protein_g,
      fat_g: calc.fat_g,
      carbs_g: calc.carbs_g,
      confidence: "wysoka",
      notes: p.brand ? `Stały produkt (${p.brand})` : "Stały produkt",
      ingredients: [
        {
          name: p.name,
          weight_g: calc.total_weight_g || calc.amount,
          kcal: calc.kcal,
          protein_g: calc.protein_g,
          fat_g: calc.fat_g,
          carbs_g: calc.carbs_g,
        },
      ],
      photo_data_url: null,
    });
    await CaloDB.incrementProductUsage(p.id);
    closeQuickProductModal();
    await loadProducts();
    await loadDay(state.currentDate);
    showToast(`Dodano „${p.name}” (${Math.round(calc.kcal)} kcal)`);
    } finally {
      state.savingQuickProd = false;
      $("btnQuickProdConfirm").disabled = false;
    }
  }

  // ---------- CREATE / EDIT PRODUCT FORM ----------
  function setPfUnitType(type) {
    state.pfUnitType = type === "piece" ? "piece" : "g";
    $("pfUnitG").classList.toggle("active", state.pfUnitType === "g");
    $("pfUnitPiece").classList.toggle("active", state.pfUnitType === "piece");
    $("pfPieceFields").classList.toggle("hidden", state.pfUnitType !== "piece");

    if (state.pfUnitType === "piece") {
      const lbl = $("pfUnitLabel").value.trim() || "szt.";
      $("pfDefaultAmtLabel").textContent = `Domyślna ilość przy dodawaniu (${lbl})`;
      $("pfMacroHeading").textContent = `Wartości odżywcze dla 1 ${lbl}:`;
    } else {
      $("pfDefaultAmtLabel").textContent = "Domyślna porcja przy dodawaniu (g)";
      $("pfMacroHeading").textContent = "Wartości odżywcze na 100 g:";
    }
  }

  function openProductFormModal(product = null, prefill = null) {
    showProdFormError("");
    state.editingProductId = product ? product.id : null;
    $("prodFormTitle").textContent = product ? "Edytuj stały produkt" : "Nowy stały produkt";

    const src = product || prefill || {};
    $("pfName").value = src.name || "";
    $("pfBrand").value = src.brand || "";
    $("pfBarcode").value = src.barcode || "";
    $("pfUnitLabel").value = src.unit_label && src.unit_type === "piece" ? src.unit_label : "szt.";
    $("pfUnitWeight").value = src.unit_weight_g && src.unit_type === "piece" ? src.unit_weight_g : "";
    setPfUnitType(src.unit_type || "g");
    $("pfDefaultAmt").value = src.default_amount || (state.pfUnitType === "piece" ? 1 : 100);
    $("pfKcal").value = src.kcal ?? "";
    $("pfProtein").value = src.protein_g ?? "";
    $("pfFat").value = src.fat_g ?? "";
    $("pfCarbs").value = src.carbs_g ?? "";

    $("productFormModal").classList.remove("hidden");
    pushOverlay("productFormModal", (fromPop) => closeProductFormModal(fromPop));
    setTimeout(() => $("pfName").focus(), 40);
  }

  function closeProductFormModal(fromPopstate = false) {
    $("productFormModal").classList.add("hidden");
    state.editingProductId = null;
    showProdFormError("");
    if (!fromPopstate) popOverlay("productFormModal");
  }

  async function handleSaveProductForm() {
    if (state.savingProduct) return;
    showProdFormError("");
    const name = $("pfName").value.trim();
    if (!name) {
      showProdFormError("Wpisz nazwę produktu.");
      return;
    }
    state.savingProduct = true;
    $("btnSaveProduct").disabled = true;

    const payload = {
      name,
      brand: $("pfBrand").value.trim(),
      barcode: CaloBarcode.cleanBarcode($("pfBarcode").value),
      unit_type: state.pfUnitType,
      unit_label: state.pfUnitType === "piece" ? $("pfUnitLabel").value.trim() || "szt." : "g",
      unit_weight_g: state.pfUnitType === "piece" ? Number($("pfUnitWeight").value) || 0 : 100,
      default_amount: Number($("pfDefaultAmt").value) || (state.pfUnitType === "piece" ? 1 : 100),
      kcal: Number($("pfKcal").value) || 0,
      protein_g: Number($("pfProtein").value) || 0,
      fat_g: Number($("pfFat").value) || 0,
      carbs_g: Number($("pfCarbs").value) || 0,
    };

    try {
      if (state.editingProductId) {
        await CaloDB.updateProduct(state.editingProductId, payload);
        showToast("Zaktualizowano produkt");
      } else {
        await CaloDB.addProduct(payload);
        showToast(`Dodano „${name}” do Ulubionych`);
      }
      closeProductFormModal();
      await loadProducts();
    } catch (err) {
      showProdFormError("Błąd zapisu produktu: " + (err.message || err));
    } finally {
      state.savingProduct = false;
      $("btnSaveProduct").disabled = false;
    }
  }

  // ---------- BARCODE SCANNER MODAL ----------
  function showBarcodeStep(stepId) {
    ["barcodeStepScan", "barcodeStepLoading", "barcodeStepNotFound", "barcodeStepFound"].forEach((id) => {
      $(id).classList.toggle("hidden", id !== stepId);
    });
  }

  async function openBarcodeModal(purpose = "log") {
    state.barcodePurpose = purpose;
    state.barcodeProduct = null;
    state.barcodeLastCode = "";
    showBarcodeError("");
    $("manualEanInput").value = "";
    $("btnBarcodeTorch").classList.add("hidden");
    $("btnBarcodeTorch").classList.remove("active");
    $("barcodeFallbackReader").classList.add("hidden");

    showBarcodeStep("barcodeStepScan");
    $("barcodeModal").classList.remove("hidden");
    pushOverlay("barcodeModal", (fromPop) => closeBarcodeModal(fromPop));
    await startScannerInsideModal();
  }

  async function startScannerInsideModal() {
    showBarcodeError("");
    showBarcodeStep("barcodeStepScan");
    try {
      await CaloBarcode.startCameraScanner({
        videoEl: $("barcodeVideo"),
        fallbackContainerId: "barcodeFallbackReader",
        onStatus: (msg) => {
          $("barcodeStatusText").textContent = msg;
        },
        onTorchSupport: (supported, active) => {
          $("btnBarcodeTorch").classList.toggle("hidden", !supported);
          $("btnBarcodeTorch").classList.toggle("active", Boolean(active));
        },
        onDetected: (code) => {
          handleBarcodeLookup(code);
        },
      });
    } catch (err) {
      $("barcodeStatusText").textContent = "Aparat niedostępny — wpisz kod EAN ręcznie poniżej.";
      showBarcodeError(err.message || "Nie udało się uruchomić aparatu.");
    }
  }

  async function closeBarcodeModal(fromPopstate = false) {
    await CaloBarcode.stopCameraScanner();
    $("barcodeModal").classList.add("hidden");
    showBarcodeError("");
    if (!fromPopstate) popOverlay("barcodeModal");
  }

  async function handleBarcodeLookup(rawCode) {
    showBarcodeError("");
    const code = CaloBarcode.cleanBarcode(rawCode);
    if (!code || code.length < 6) {
      showBarcodeError("Wpisz poprawny kod kreskowy (min. 6 cyfr).");
      return;
    }

    await CaloBarcode.stopCameraScanner();
    state.barcodeLastCode = code;
    $("barcodeLoadingText").textContent = `Szukam kodu ${code}...`;
    showBarcodeStep("barcodeStepLoading");

    try {
      // 1. Check local favorites first (instant, offline!)
      const localProd = await CaloDB.getProductByBarcode(code);
      if (localProd) {
        state.barcodeProduct = { ...localProd, source: "local" };
        renderBarcodeFound(state.barcodeProduct);
        showBarcodeStep("barcodeStepFound");
        return;
      }

      // 2. Query Open Food Facts API v2 (free, 0 Gemini calls)
      const offProd = await CaloBarcode.lookupOpenFoodFacts(code);
      if (!offProd) {
        $("barcodeNotFoundCode").textContent = `Kod ${code}`;
        showBarcodeStep("barcodeStepNotFound");
        return;
      }

      state.barcodeProduct = offProd;
      renderBarcodeFound(offProd);
      showBarcodeStep("barcodeStepFound");
    } catch (err) {
      showBarcodeError(err.message || "Błąd podczas wyszukiwania kodu EAN.");
      showBarcodeStep("barcodeStepScan");
    }
  }

  function renderBarcodeFound(prod) {
    const isLocal = prod.source === "local";
    $("barcodeSourceBadge").textContent = isLocal
      ? "Z Twoich Ulubionych (offline)"
      : "Open Food Facts (0 AI)";
    $("barcodeFoundName").textContent = prod.name;
    $("barcodeFoundSub").textContent = [prod.brand, prod.quantity_label, `EAN: ${prod.barcode}`]
      .filter(Boolean)
      .join(" • ");

    $("barcodeFoundPer100").textContent =
      prod.unit_type === "piece"
        ? `1 ${prod.unit_label}: ${Math.round(prod.kcal)} kcal (B:${prod.protein_g}g T:${prod.fat_g}g W:${prod.carbs_g}g)`
        : `100 g: ${Math.round(prod.kcal)} kcal (B:${prod.protein_g}g T:${prod.fat_g}g W:${prod.carbs_g}g)`;

    const imgEl = $("barcodeFoundImg");
    if (prod.image_url) {
      imgEl.src = prod.image_url;
      imgEl.classList.remove("hidden");
    } else {
      imgEl.classList.add("hidden");
    }

    $("barcodeQtyLabel").textContent =
      prod.unit_type === "piece" ? `Zjedzona ilość (${prod.unit_label})` : "Zjedzona waga (g)";
    $("barcodeQtyInput").step = prod.unit_type === "piece" ? "0.5" : "5";
    $("barcodeQtyInput").value = prod.default_amount || 100;
    $("barcodeSlotSelect").value = guessDefaultSlot();

    // Hide "Save to favorites" checkbox if already in local favorites
    $("barcodeSaveFavWrap").classList.toggle("hidden", isLocal);
    $("barcodeSaveFavCheck").checked = true;

    // Smart portion chips
    const chipsBox = $("barcodeQtyChips");
    chipsBox.innerHTML = "";
    const chipItems = [];
    if (prod.unit_type === "piece") {
      [0.5, 1, 2, 3].forEach((v) => chipItems.push({ label: `${v} ${prod.unit_label}`, val: v }));
    } else {
      chipItems.push({ label: "100 g", val: 100 });
      if (prod.package_g && prod.package_g !== 100 && prod.package_g <= 1500) {
        chipItems.push({ label: `Całe (${prod.package_g} g)`, val: prod.package_g });
        const half = Math.round(prod.package_g / 2);
        if (half !== 100 && half > 15) {
          chipItems.push({ label: `½ (${half} g)`, val: half });
        }
      }
      if (prod.serving_g && prod.serving_g !== 100 && prod.serving_g !== prod.package_g) {
        chipItems.push({ label: `Porcja (${prod.serving_g} g)`, val: prod.serving_g });
      }
      if (chipItems.length < 3) {
        [150, 200, 250].forEach((v) => {
          if (!chipItems.some((c) => c.val === v)) chipItems.push({ label: `${v} g`, val: v });
        });
      }
    }

    const defVal = Number($("barcodeQtyInput").value);
    chipItems.slice(0, 5).forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (item.val === defVal ? " active" : "");
      btn.textContent = item.label;
      btn.onclick = () => {
        $("barcodeQtyInput").value = item.val;
        chipsBox.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === btn));
        updateBarcodeLiveMacros();
      };
      chipsBox.appendChild(btn);
    });

    $("btnBarcodeConfirmAdd").textContent =
      state.barcodePurpose === "products" ? "Zapisz w Ulubionych" : "Dodaj do dziennika";

    updateBarcodeLiveMacros();
  }

  function updateBarcodeLiveMacros() {
    if (!state.barcodeProduct) return;
    const qty = Number($("barcodeQtyInput").value) || 0;
    const calc = CaloDB.computeProductMacros(state.barcodeProduct, qty);
    $("bcCalcKcal").textContent = Math.round(calc.kcal);
    $("bcCalcP").textContent = `${calc.protein_g} g`;
    $("bcCalcF").textContent = `${calc.fat_g} g`;
    $("bcCalcC").textContent = `${calc.carbs_g} g`;
  }

  async function confirmBarcodeAction() {
    if (state.savingBarcode) return;
    const p = state.barcodeProduct;
    if (!p) return;
    const qty = parseNum($("barcodeQtyInput").value);
    if (qty <= 0) {
      showBarcodeError("Wpisz ilość większą od 0.");
      return;
    }
    state.savingBarcode = true;
    $("btnBarcodeConfirmAdd").disabled = true;
    try {

    // Save to favorites if requested or if launched from Products tab
    let savedLocalId = p.source === "local" ? p.id : null;
    if (!savedLocalId && ($("barcodeSaveFavCheck").checked || state.barcodePurpose === "products")) {
      const created = await CaloDB.addProduct({
        name: p.name,
        brand: p.brand,
        barcode: p.barcode,
        unit_type: p.unit_type || "g",
        unit_label: p.unit_label || "g",
        unit_weight_g: p.unit_weight_g || 100,
        default_amount: qty,
        kcal: p.kcal,
        protein_g: p.protein_g,
        fat_g: p.fat_g,
        carbs_g: p.carbs_g,
      });
      savedLocalId = created.id;
    }

    if (state.barcodePurpose === "products") {
      await closeBarcodeModal();
      await loadProducts();
      showToast(`Zapisano „${p.name}” w Ulubionych`);
      return;
    }

    const calc = CaloDB.computeProductMacros(p, qty);
    const amountDesc = p.unit_type === "piece" ? `${calc.amount} ${p.unit_label}` : `${calc.amount} g`;

    await CaloDB.addMeal({
      meal_date: state.currentDate,
      slot: $("barcodeSlotSelect").value,
      meal_name: `${p.name} (${amountDesc})`,
      total_weight_g: calc.total_weight_g,
      kcal: calc.kcal,
      protein_g: calc.protein_g,
      fat_g: calc.fat_g,
      carbs_g: calc.carbs_g,
      confidence: "wysoka",
      notes: p.source === "local" ? `EAN ${p.barcode} (Ulubione)` : `EAN ${p.barcode} (Open Food Facts)`,
      ingredients: [
        {
          name: p.name,
          weight_g: calc.total_weight_g || calc.amount,
          kcal: calc.kcal,
          protein_g: calc.protein_g,
          fat_g: calc.fat_g,
          carbs_g: calc.carbs_g,
        },
      ],
      photo_data_url: null,
    });

    if (savedLocalId) {
      await CaloDB.incrementProductUsage(savedLocalId);
    }

    await closeBarcodeModal();
    await loadProducts();
    await loadDay(state.currentDate);
    showToast(`Dodano „${p.name}” (${Math.round(calc.kcal)} kcal)`);
    } catch (err) {
      showBarcodeError(err.message || "Nie udało się zapisać produktu.");
    } finally {
      state.savingBarcode = false;
      $("btnBarcodeConfirmAdd").disabled = false;
    }
  }

  // ---------- VOICE DICTATION (WEB SPEECH API) ----------
  function resetVoiceUi() {
    state.voiceTarget = null;
    $("btnVoiceNote").classList.remove("recording");
    $("btnVoiceNote").innerHTML = `${ico("mic", "ico-xs")} Dyktuj`;
    $("btnVoiceRefine").classList.remove("recording");
    $("voiceLiveStatus").classList.add("hidden");
  }

  function toggleVoiceDictation(target) {
    if (CaloVoice.listening()) {
      CaloVoice.stop();
      resetVoiceUi();
      return;
    }

    if (!CaloVoice.isSupported()) {
      showModalError(
        "Ta przeglądarka nie obsługuje dyktowania głosowego (Web Speech API). Użyj Chrome na Androidzie lub komputerze."
      );
      return;
    }

    showModalError("");
    state.voiceTarget = target;
    const isNote = target === "note";
    const inputEl = isNote ? $("aiNoteInput") : $("refineInput");
    const existingPrefix = inputEl.value.trim();

    CaloVoice.start({
      onStart: () => {
        if (isNote) {
          $("btnVoiceNote").classList.add("recording");
          $("btnVoiceNote").innerHTML = `${ico("stop", "ico-xs")} Stop`;
          $("voiceLiveStatus").classList.remove("hidden");
          $("voiceLiveText").textContent = "Słucham po polsku... mów teraz";
        } else {
          $("btnVoiceRefine").classList.add("recording");
          showToast("Słucham korekty po polsku...");
        }
      },
      onInterim: (text) => {
        if (isNote) {
          $("voiceLiveText").textContent = text || "Słucham po polsku...";
        } else if (text) {
          inputEl.value = existingPrefix ? `${existingPrefix} ${text}` : text;
        }
      },
      onResult: (finalText) => {
        inputEl.value = existingPrefix ? `${existingPrefix} ${finalText}` : finalText;
        if (isNote && state.settings.voice_auto_send && finalText.length >= 3) {
          setTimeout(() => runAiAnalysis(false), 250);
        } else if (!isNote && state.settings.voice_auto_send && finalText.length >= 3) {
          setTimeout(() => runAiAnalysis(true), 250);
        }
      },
      onError: (msg) => {
        showModalError(msg);
      },
      onEnd: () => {
        resetVoiceUi();
      },
    });
  }

  // ---------- HISTORY & SETTINGS RENDERERS ----------
  function renderHistoryReadout(dayObj) {
    const box = $("historyChartReadout");
    if (!box) return;
    if (!dayObj) {
      box.classList.add("hidden");
      return;
    }
    const dayFmt = `${dayObj.meal_date.slice(8, 10)}.${dayObj.meal_date.slice(5, 7)}`;
    box.innerHTML = `
      <div class="readout-main">
        <span class="readout-date">${dayFmt}</span>
        <span><strong style="color:var(--primary)">${Math.round(dayObj.kcal)} kcal</strong></span>
        <span>B: <strong style="color:var(--protein)">${round1(dayObj.protein_g)}g</strong></span>
        <span>T: <strong style="color:var(--fat)">${round1(dayObj.fat_g)}g</strong></span>
        <span>W: <strong style="color:var(--carbs)">${round1(dayObj.carbs_g)}g</strong></span>
      </div>
      <button type="button" class="btn-secondary btn-xs readout-jump-btn">Otwórz dzień</button>
    `;
    box.querySelector(".readout-jump-btn").onclick = async () => {
      switchTab("today");
      await loadDay(dayObj.meal_date);
    };
    box.classList.remove("hidden");
  }

  function renderHistoryChart(timeline) {
    const box = $("historyChart");
    const isProtein = state.historyMetric === "protein";

    // Sync active toggle pills and title
    document.querySelectorAll(".hist-metric-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.metric === state.historyMetric);
    });
    document.querySelectorAll(".hist-range-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.days) === state.historyDays);
    });
    $("historyChartTitle").textContent = `Ostatnie ${state.historyDays} dni (${isProtein ? "Białko" : "Kalorie"})`;

    const validSel = timeline.some((d) => d.meal_date === state.selectedHistoryDate);
    if (!validSel) {
      const lastWithData = [...timeline].reverse().find((d) => d.kcal > 0) || timeline[timeline.length - 1];
      state.selectedHistoryDate = lastWithData ? lastWithData.meal_date : null;
    }
    const activeIdx = Math.max(
      0,
      timeline.findIndex((d) => d.meal_date === state.selectedHistoryDate)
    );
    renderHistoryReadout(timeline[activeIdx]);

    const goal = isProtein
      ? Math.max(1, Number(state.settings.daily_protein_g) || 180)
      : Math.max(1, Number(state.settings.daily_kcal) || 2200);
    const getVal = (d) => (isProtein ? Number(d.protein_g) || 0 : Number(d.kcal) || 0);
    const maxVal = Math.max(goal * 1.15, ...timeline.map(getVal), isProtein ? 60 : 500);

    const w = 640;
    const h = 196;
    const padL = 12;
    const padR = 12;
    const padT = 20;
    const padB = 28;
    const chartH = h - padT - padB;
    const n = timeline.length;
    const barGap = n > 20 ? 4 : 8;
    const barW = (w - padL - padR - barGap * (n - 1)) / n;
    const goalY = padT + chartH * (1 - goal / maxVal);
    const labelEvery = n > 18 ? 4 : n > 10 ? 2 : 1;

    let barsSvg = "";
    timeline.forEach((d, idx) => {
      const val = getVal(d);
      const bh = (val / maxVal) * chartH;
      const x = padL + idx * (barW + barGap);
      const y = padT + chartH - bh;
      const isSel = idx === activeIdx;

      let color;
      if (val === 0) {
        color = "#242e42";
      } else if (isProtein) {
        color = val >= goal * 0.9 ? "#38bdf8" : "#64748b";
      } else {
        color = val > goal * 1.06 ? "#ef4444" : "#22c55e";
      }

      const dayLabel = `${d.meal_date.slice(8, 10)}.${d.meal_date.slice(5, 7)}`;
      const showLabel = idx === 0 || idx === n - 1 || idx % labelEvery === 0 || isSel;
      const rx = n > 20 ? 3 : 5;

      barsSvg += `
        <g>
          ${isSel ? `<rect x="${(x - 2).toFixed(1)}" y="${padT}" width="${(barW + 4).toFixed(1)}" height="${chartH}" rx="6" fill="rgba(255,255,255,0.06)" />` : ""}
          <rect x="${x.toFixed(1)}" y="${Math.max(padT, y).toFixed(1)}" width="${barW.toFixed(1)}"
                height="${Math.max(3, bh).toFixed(1)}" rx="${rx}" fill="${color}"
                stroke="${isSel ? "#f8fafc" : "none"}" stroke-width="${isSel ? 1.8 : 0}" />
          ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="${isSel ? "#f8fafc" : "#94a3b8"}" font-weight="${isSel ? "700" : "400"}" font-size="9.5">${dayLabel}</text>` : ""}
          <rect class="chart-hit" data-hidx="${idx}" x="${(x - barGap / 2).toFixed(1)}" y="${padT}" width="${(barW + barGap).toFixed(1)}" height="${chartH + padB}" fill="transparent" />
        </g>`;
    });

    const goalColor = isProtein ? "#38bdf8" : "#06b6d4";
    const goalUnit = isProtein ? "g" : "kcal";

    box.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" class="interactive-svg">
        <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${w - padR}" y2="${goalY.toFixed(1)}"
              stroke="${goalColor}" stroke-width="1.5" stroke-dasharray="5 5" />
        <text x="${w - padR}" y="${(goalY - 5).toFixed(1)}" text-anchor="end" fill="${goalColor}" font-size="10">
          Cel: ${goal} ${goalUnit}
        </text>
        ${barsSvg}
      </svg>`;

    box.querySelectorAll(".chart-hit").forEach((rect) => {
      rect.addEventListener("click", () => {
        const idx = Number(rect.dataset.hidx);
        if (timeline[idx]) {
          state.selectedHistoryDate = timeline[idx].meal_date;
          renderHistoryChart(timeline);
        }
      });
    });

    const activeDays = timeline.filter((d) => d.kcal > 0);
    const count = Math.max(1, activeDays.length);
    const avgKcal = Math.round(activeDays.reduce((s, d) => s + d.kcal, 0) / count);
    const avgP = round1(activeDays.reduce((s, d) => s + d.protein_g, 0) / count);
    const avgF = round1(activeDays.reduce((s, d) => s + d.fat_g, 0) / count);
    const avgC = round1(activeDays.reduce((s, d) => s + d.carbs_g, 0) / count);

    $("historyAverages").innerHTML = `
      <div class="avg-tile"><strong>${avgKcal}</strong><small>Śr. kcal (${state.historyDays}d)</small></div>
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

  function resolveModelPlan(mode, hasImage) {
    const s = state.settings;
    const isPlatePhoto = mode === "meal" && Boolean(hasImage);
    const generalModel = (s.gemini_model || "gemini-3.5-flash-lite").trim();
    const generalFallback = (s.fallback_model || "gemini-3.8-flash").trim();

    if (isPlatePhoto) {
      const p1 = (s.plate_model_custom || s.plate_model_primary || "gemini-helium").trim();
      const p2 = (s.plate_model_secondary || "gemini-4-hydrogen").trim();
      const rawQueue = s.auto_retry_enabled ? [p1, p2, generalModel] : [p1];
      const queue = [...new Set(rawQueue.filter(Boolean))];
      return { isPlatePhoto: true, queue };
    }

    const rawQueue = s.auto_retry_enabled ? [generalModel, generalFallback] : [generalModel];
    const queue = [...new Set(rawQueue.filter(Boolean))];
    return { isPlatePhoto: false, queue };
  }

  function updateActiveModelHint() {
    const el = $("activeModelHint");
    if (!el) return;
    const hasPhoto = Boolean(state.pendingAiBase64 || state.pendingThumbDataUrl);
    const plan = resolveModelPlan(state.captureMode, hasPhoto);
    const chain = plan.queue.join(" → ");
    if (plan.isPlatePhoto) {
      el.innerHTML = `${ico("utensils", "ico-xs")} Danie z talerza: ${escapeHtml(chain)}`;
    } else if (state.captureMode === "label") {
      el.innerHTML = `${ico("tag", "ico-xs")} Etykieta / Catering: ${escapeHtml(chain)}`;
    } else {
      el.innerHTML = `${ico("edit", "ico-xs")} Opis tekstowy (bez zdjęcia talerza): ${escapeHtml(chain)}`;
    }
  }

  function syncFallbackSelectVisibility() {
    const enabled = $("setAutoRetry").checked;
    $("fallbackModelField").classList.toggle("hidden", !enabled);
    $("plateSecondaryField").classList.toggle("hidden", !enabled);
  }

  async function renderSettingsUI() {
    const s = state.settings;
    $("maskedKeyHint").textContent = s.gemini_api_key
      ? `(zapisany: ${maskKey(s.gemini_api_key)})`
      : "(brak klucza)";
    $("setApiKey").value = "";

    const fillModelSelect = (selectEl, selectedId, allowCustomFallbackOption = false) => {
      selectEl.innerHTML = "";
      let matched = false;
      CaloGemini.AVAILABLE_MODELS.forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.label;
        if (m.id === selectedId) {
          opt.selected = true;
          matched = true;
        }
        selectEl.appendChild(opt);
      });
      if (!matched && selectedId && allowCustomFallbackOption) {
        const customOpt = document.createElement("option");
        customOpt.value = selectedId;
        customOpt.textContent = selectedId;
        customOpt.selected = true;
        selectEl.appendChild(customOpt);
        matched = true;
      }
      return matched;
    };

    const matchedPlate1 = fillModelSelect($("setPlatePrimarySelect"), s.plate_model_primary || "gemini-helium", false);
    fillModelSelect($("setPlateSecondarySelect"), s.plate_model_secondary || "gemini-4-hydrogen", true);
    $("setPlateCustomModel").value = s.plate_model_custom || (matchedPlate1 ? "" : s.plate_model_primary || "");

    const matchedGeneral = fillModelSelect($("setModelSelect"), s.gemini_model || "gemini-3.5-flash-lite", false);
    fillModelSelect($("setFallbackModelSelect"), s.fallback_model || "gemini-3.8-flash", true);
    $("setCustomModel").value = matchedGeneral ? "" : s.gemini_model || "";

    $("setAutoRetry").checked = Boolean(s.auto_retry_enabled);
    $("setMacroSearchGrounding").checked = Boolean(s.macro_search_grounding);
    $("setVoiceAutoSend").checked = Boolean(s.voice_auto_send);
    syncFallbackSelectVisibility();

    $("setKcal").value = s.daily_kcal;
    $("setProtein").value = s.daily_protein_g;
    $("setFat").value = s.daily_fat_g;
    $("setCarbs").value = s.daily_carbs_g;
    $("setContext").value = s.custom_context || "";
    $("setSavePhotos").checked = Boolean(s.save_photos);
    $("setPhotoRetention").value = String(s.photo_retention_days ?? 30);
    $("pinStatusHint").textContent = s.pin_hash
      ? "PIN: aktywny (chroni otwarcie aplikacji na tym urządzeniu)"
      : "PIN: wyłączony";

    await refreshAiUsageUi();

    const est = await CaloDB.estimateStorageUsage();
    if (est) {
      const mb = (est.usageBytes / (1024 * 1024)).toFixed(2);
      $("storageInfoText").textContent = `Zajęta pamięć lokalna aplikacji: ~${mb} MB`;
    } else {
      $("storageInfoText").textContent = "Pamięć lokalna: IndexedDB aktywne";
    }
  }

  // ---------- MEAL MODAL FLOW ----------
  function showModalStep(stepId) {
    ["stepInput", "stepLoading", "stepReview"].forEach((id) => {
      $(id).classList.toggle("hidden", id !== stepId);
    });
  }

  function setCaptureMode(mode) {
    state.captureMode = mode === "label" ? "label" : "meal";
    $("modeBtnMeal").classList.toggle("active", state.captureMode === "meal");
    $("modeBtnLabel").classList.toggle("active", state.captureMode === "label");

    if (state.captureMode === "label") {
      $("aiNoteLabel").textContent = "Opcjonalnie: zjedzona porcja (np. połowa opakowania, 150 g)";
      $("aiNoteInput").placeholder =
        "Zostaw puste dla całego pudełka/opakowania albo wpisz/podyktuj np. 'zjadłem 150 g'";
      $("btnRunAi").innerHTML = `${ico("tag", "ico-sm")} Odczytaj etykietę z Gemini AI`;
    } else {
      $("aiNoteLabel").textContent = "Opis lub podpowiedź dla AI (opcjonalnie przy zdjęciu)";
      $("aiNoteInput").placeholder =
        "Np. 200 g twarogu chudego + 2 kromki tostowego pełnoziarnistego + łyżka dżemu, albo podyktuj głosowo...";
      $("btnRunAi").innerHTML = `${ico("sparkles", "ico-sm")} Analizuj z Gemini AI`;
    }
    updateActiveModelHint();
  }

  function resetModalState() {
    CaloVoice.stop();
    resetVoiceUi();
    state.editingMealId = null;
    state.preferredSlot = null;
    state.pendingAiBase64 = null;
    state.pendingThumbDataUrl = null;
    state.baseAnalysis = null;
    state.currentMultiplier = 1.0;
    showModalError("");
    showRetryInfo("");
  }

  async function openCaptureModal(file = null, mode = "meal", preferredSlot = null, autoVoice = false) {
    resetModalState();
    state.preferredSlot = preferredSlot;
    setCaptureMode(mode);

    $("modalTitle").textContent =
      mode === "label" ? "Skanuj etykietę / catering" : autoVoice ? "Dyktuj posiłek dla AI" : "Nowy posiłek AI";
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
    pushOverlay("mealModal", (fromPop) => closeModal(fromPop));

    if (autoVoice) {
      toggleVoiceDictation("note");
    }
  }

  function openManualModal(preferredSlot = null) {
    resetModalState();
    state.preferredSlot = preferredSlot;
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
    populateReviewFromAnalysis(state.baseAnalysis, preferredSlot || guessDefaultSlot());
    showModalStep("stepReview");
    $("mealModal").classList.remove("hidden");
    pushOverlay("mealModal", (fromPop) => closeModal(fromPop));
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
    pushOverlay("mealModal", (fromPop) => closeModal(fromPop));
  }

  function closeModal(fromPopstate = false) {
    CaloVoice.stop();
    resetVoiceUi();
    $("mealModal").classList.add("hidden");
    showModalError("");
    showRetryInfo("");
    if (!fromPopstate) popOverlay("mealModal");
  }

  async function handleImageSelected(file) {
    showModalError("");
    try {
      const processed = await CaloImage.processMealFile(file, state.captureMode === "label");
      state.pendingAiBase64 = processed.aiBase64;
      state.pendingThumbDataUrl = processed.thumbDataUrl;
      $("photoPreviewImg").src = processed.thumbDataUrl;
      $("photoPreviewWrap").classList.remove("hidden");
      updateActiveModelHint();
    } catch (err) {
      showModalError(err.message || "Nie udało się przetworzyć zdjęcia.");
    }
  }

  function clearPendingPhoto() {
    state.pendingAiBase64 = null;
    state.pendingThumbDataUrl = null;
    $("photoPreviewImg").src = "";
    $("photoPreviewWrap").classList.add("hidden");
    updateActiveModelHint();
  }

  async function runAiAnalysis(isRefine = false) {
    CaloVoice.stop();
    resetVoiceUi();
    showModalError("");
    showRetryInfo("");

    const apiKey = state.settings.gemini_api_key;
    if (!apiKey) {
      showModalError("Brak zapisanego klucza Gemini API. Wejdź w Ustawienia, wklej klucz i kliknij „Zapisz ustawienia”.");
      return;
    }

    const note = $("aiNoteInput").value.trim();
    const correction = $("refineInput").value.trim();

    if (isRefine && !correction) {
      showModalError("Wpisz lub podyktuj korektę, np. „to był skyr” albo „bez oliwy”.");
      return;
    }
    if (!isRefine && !state.pendingAiBase64 && !note) {
      showModalError("Dodaj zdjęcie posiłku albo wpisz/podyktuj jego opis powyżej.");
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

    const effectiveMode = isRefine ? (state.lastAnalysisMode || "meal") : state.captureMode;
    state.lastAnalysisMode = effectiveMode;
    const plan = resolveModelPlan(effectiveMode, Boolean(imageBase64));

    $("loadingText").textContent = `Gemini (${plan.queue[0]}) analizuje...`;
    $("loadingSubText").textContent =
      plan.queue.length > 1
        ? `Kolejność modeli: ${plan.queue.join(" → ")}`
        : "Auto-retry wyłączone";
    showModalStep("stepLoading");

    try {
      const result = await CaloGemini.analyzeMeal({
        apiKey,
        modelQueue: plan.queue,
        autoRetryEnabled: Boolean(state.settings.auto_retry_enabled),
        mode: effectiveMode,
        imageBase64,
        mimeType: "image/jpeg",
        userNote: isRefine ? "" : note,
        customContext: state.settings.custom_context,
        previousResult: isRefine ? collectReviewData() : null,
        correctionText: isRefine ? correction : "",
        onStatus: (msg) => {
          $("loadingText").textContent = msg;
        },
        onRequestSent: (usedModel) => {
          CaloDB.incrementAiUsage(1, usedModel).then(() => refreshAiUsageUi()).catch(() => {});
        },
      });

      result.photo_data_url = state.settings.save_photos ? state.pendingThumbDataUrl : null;
      state.baseAnalysis = result;
      state.currentMultiplier = 1.0;
      $("refineInput").value = "";
      $("refineBox").classList.remove("hidden");
      $("portionBar").classList.remove("hidden");

      if (result.retried && Array.isArray(result.failed_attempts) && result.failed_attempts.length) {
        const skipped = result.failed_attempts.map((f) => `${f.model} (${f.reason})`).join(" → ");
        showRetryInfo(
          `Auto-przełączenie: ${skipped} — analizę wykonał model ${result.used_model}.`
        );
      }

      const currentSlot = isRefine
        ? $("mealSlotSelect").value
        : state.preferredSlot || guessDefaultSlot();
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
      thumb.onclick = () => openLightbox(previewSrc, data.meal_name || "Podgląd zdjęcia");
    } else {
      thumb.classList.add("hidden");
      thumb.onclick = null;
    }

    const confMap = {
      wysoka: "Pewność: wysoka",
      srednia: "Pewność: średnia",
      niska: "Pewność: niska",
    };
    $("confidenceBadge").textContent = confMap[data.confidence] || "Pewność: średnia";
    const mBadge = $("usedModelBadge");
    if (mBadge) {
      if (data.used_model) {
        mBadge.textContent = `AI: ${data.used_model.replace(/^gemini-/, "")}`;
        mBadge.classList.remove("hidden");
      } else {
        mBadge.classList.add("hidden");
      }
    }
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

    const w0 = round1(ing.weight_g);
    const k0 = round1(ing.kcal);
    const p0 = round1(ing.protein_g);
    const f0 = round1(ing.fat_g);
    const c0 = round1(ing.carbs_g);

    row.dataset.baseW = String(w0);
    row.dataset.baseK = String(k0);
    row.dataset.baseP = String(p0);
    row.dataset.baseF = String(f0);
    row.dataset.baseC = String(c0);

    row.innerHTML = `
      <div class="ing-row-top">
        <input type="text" class="ing-name" value="${escapeHtml(ing.name || "")}" placeholder="Nazwa składnika" />
        <button type="button" class="ing-del" title="Usuń składnik">&times;</button>
      </div>
      <div class="ing-row-nums">
        <label class="ing-cell"><span>Waga (g)</span><input type="number" class="ing-w" value="${w0}" step="1" min="0" inputmode="decimal" /></label>
        <label class="ing-cell"><span>Kcal</span><input type="number" class="ing-k" value="${k0}" step="1" min="0" inputmode="decimal" /></label>
        <label class="ing-cell"><span>B (g)</span><input type="number" class="ing-p" value="${p0}" step="0.5" min="0" inputmode="decimal" /></label>
        <label class="ing-cell"><span>T (g)</span><input type="number" class="ing-f" value="${f0}" step="0.5" min="0" inputmode="decimal" /></label>
        <label class="ing-cell"><span>W (g)</span><input type="number" class="ing-c" value="${c0}" step="0.5" min="0" inputmode="decimal" /></label>
      </div>
    `;

    const wInp = row.querySelector(".ing-w");
    const kInp = row.querySelector(".ing-k");
    const pInp = row.querySelector(".ing-p");
    const fInp = row.querySelector(".ing-f");
    const cInp = row.querySelector(".ing-c");

    wInp.addEventListener("input", () => {
      const baseW = Number(row.dataset.baseW) || 0;
      const newW = Number(wInp.value);
      if (baseW > 0 && Number.isFinite(newW) && newW >= 0) {
        const factor = newW / baseW;
        kInp.value = round1((Number(row.dataset.baseK) || 0) * factor);
        pInp.value = round1((Number(row.dataset.baseP) || 0) * factor);
        fInp.value = round1((Number(row.dataset.baseF) || 0) * factor);
        cInp.value = round1((Number(row.dataset.baseC) || 0) * factor);
      }
      recalcTotalsFromIngredients();
    });

    const syncBaseFromManualMacro = () => {
      const curW = Number(wInp.value);
      if (Number.isFinite(curW) && curW > 0) {
        row.dataset.baseW = String(curW);
        row.dataset.baseK = String(Number(kInp.value) || 0);
        row.dataset.baseP = String(Number(pInp.value) || 0);
        row.dataset.baseF = String(Number(fInp.value) || 0);
        row.dataset.baseC = String(Number(cInp.value) || 0);
      }
      recalcTotalsFromIngredients();
    };
    [kInp, pInp, fInp, cInp].forEach((inp) => inp.addEventListener("input", syncBaseFromManualMacro));

    row.querySelector(".ing-del").onclick = () => {
      row.remove();
      recalcTotalsFromIngredients();
    };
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
    if (state.savingMeal) return;
    showModalError("");
    state.savingMeal = true;
    $("btnSaveMeal").disabled = true;
    try {
      const payload = collectReviewData();
      if (!payload.meal_name.trim()) {
        showModalError("Wpisz nazwę posiłku przed zapisaniem.");
        return;
      }

      let saved;
      if (state.editingMealId) {
        saved = await CaloDB.updateMeal(state.editingMealId, payload);
        showToast(
          saved.photo_dropped_for_quota
            ? "Zaktualizowano posiłek (bez zdjęcia — brak miejsca, wyczyść stare miniatury)."
            : "Zaktualizowano posiłek"
        );
      } else {
        saved = await CaloDB.addMeal(payload);
        showToast(
          saved.photo_dropped_for_quota
            ? "Zapisano posiłek bez zdjęcia (brak miejsca w pamięci — wyczyść stare miniatury)."
            : "Zapisano posiłek"
        );
      }

      closeModal();
      await loadDay(state.currentDate);
    } catch (err) {
      showModalError("Błąd zapisu do bazy urządzenia: " + (err.message || err));
    } finally {
      state.savingMeal = false;
      $("btnSaveMeal").disabled = false;
    }
  }

  async function handleSaveCurrentMealAsFavorite() {
    const data = collectReviewData();
    if (!data.meal_name.trim()) {
      showModalError("Wpisz najpierw nazwę posiłku.");
      return;
    }
    const useGrams = data.total_weight_g > 0;
    const factor = useGrams ? 100 / data.total_weight_g : 1;

    try {
      await CaloDB.addProduct({
        name: data.meal_name,
        brand: "",
        barcode: "",
        unit_type: useGrams ? "g" : "piece",
        unit_label: useGrams ? "g" : "porcja",
        unit_weight_g: useGrams ? 100 : data.total_weight_g || 0,
        default_amount: useGrams ? data.total_weight_g : 1,
        kcal: round1(data.kcal * factor),
        protein_g: round1(data.protein_g * factor),
        fat_g: round1(data.fat_g * factor),
        carbs_g: round1(data.carbs_g * factor),
      });
      await loadProducts();
      showToast(`Zapisano „${data.meal_name}” w Ulubionych!`);
    } catch (err) {
      showModalError(err.message || "Nie udało się zapisać w Ulubionych.");
    }
  }

  async function handleDeleteMeal(mealId) {
    const existing = await CaloDB.getMeal(mealId);
    if (!existing) return;
    const snapshot = { ...existing };
    delete snapshot.id;

    await CaloDB.deleteMeal(mealId);
    await loadDay(state.currentDate);

    showToast(`Usunięto „${existing.meal_name}”`, {
      actionLabel: "Cofnij",
      durationMs: 5500,
      onAction: async () => {
        await CaloDB.addMeal(snapshot);
        await loadDay(state.currentDate);
        showToast(`Przywrócono „${snapshot.meal_name}”`);
      },
    });
  }

  async function handleCopyYesterday() {
    const prevDate = shiftDate(state.currentDate, -1);
    const prevMeals = await CaloDB.getMealsForDate(prevDate);
    if (!prevMeals.length) {
      showToast(`Brak posiłków z dnia ${prevDate} do skopiowania.`);
      return;
    }
    if (!confirm(`Skopiować ${prevMeals.length} posiłków z dnia ${prevDate} na ${state.currentDate}?`)) {
      return;
    }
    const count = await CaloDB.copyDayMeals(prevDate, state.currentDate);
    showToast(`Skopiowano ${count} posiłków z ${prevDate}`);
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

  // ---------- NAVIGATION & SWIPE ----------
  function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
    $(`tab-${tabName}`).classList.add("active");

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });

    if (tabName === "products") loadProducts();
    if (tabName === "history") loadHistory();
    if (tabName === "settings") renderSettingsUI();
  }

  function bindSwipeGestures() {
    const el = $("swipeDayArea");
    let startX = 0;
    let startY = 0;

    el.addEventListener(
      "touchstart",
      (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      },
      { passive: true }
    );

    el.addEventListener(
      "touchend",
      (e) => {
        if (!e.changedTouches || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          loadDay(shiftDate(state.currentDate, dx < 0 ? 1 : -1));
        }
      },
      { passive: true }
    );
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

    // Lightbox
    $("lightboxCloseBtn").onclick = () => closeLightbox(false);
    $("photoLightbox").onclick = (e) => {
      if (e.target === $("photoLightbox")) closeLightbox(false);
    };

    // Interactive Calorie Ring Toggle
    const toggleRing = () => {
      state.ringMode = state.ringMode === "remaining" ? "consumed" : "remaining";
      renderDashboard();
    };
    $("kcalRingToggle").onclick = toggleRing;
    $("kcalRingToggle").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleRing();
      }
    });

    // Quick actions on Today tab (1-row compact dock)
    $("btnCamera").onclick = () => {
      setCaptureMode("meal");
      $("cameraInput").click();
    };
    $("btnBarcode").onclick = () => openBarcodeModal("log");
    $("btnScanLabel").onclick = () => {
      setCaptureMode("label");
      $("cameraInput").click();
    };
    $("btnQuickFavorites").onclick = () => switchTab("products");
    $("btnQuickManual").onclick = () => openManualModal(null);
    $("btnCopyYesterday").onclick = handleCopyYesterday;

    // FAB Speed-Dial Sheet
    $("fabCapture").onclick = openFabSpeedDial;
    $("fabSpeedCloseBtn").onclick = () => closeFabSpeedDial(false);
    $("fabSpeedBackdrop").onclick = () => closeFabSpeedDial(false);
    $("sdCamera").onclick = () => {
      closeFabSpeedDial(false);
      setCaptureMode("meal");
      $("cameraInput").click();
    };
    $("sdBarcode").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => openBarcodeModal("log"), 30);
    };
    $("sdLabel").onclick = () => {
      closeFabSpeedDial(false);
      setCaptureMode("label");
      $("cameraInput").click();
    };
    $("sdVoice").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => openCaptureModal(null, "meal", null, true), 30);
    };
    $("sdGallery").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => openCaptureModal(null, "meal"), 30);
    };
    $("sdManual").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => openManualModal(null), 30);
    };
    $("sdWeight").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => window.CaloPro && window.CaloPro.openWeightModal(), 30);
    };
    $("sdMacroCloser").onclick = () => {
      closeFabSpeedDial(false);
      setTimeout(() => window.CaloPro && window.CaloPro.openMacroCloserModal(), 30);
    };

    // History Metric (Kcal/Protein) & Range (7d/14d/30d) pills
    document.querySelectorAll(".hist-metric-btn").forEach((btn) => {
      btn.onclick = () => {
        state.historyMetric = btn.dataset.metric === "protein" ? "protein" : "kcal";
        if (state.lastHistoryData) renderHistoryChart(state.lastHistoryData.timeline);
      };
    });
    document.querySelectorAll(".hist-range-btn").forEach((btn) => {
      btn.onclick = () => {
        state.historyDays = Number(btn.dataset.days) || 14;
        loadHistory();
      };
    });

    // Products tab controls
    $("productsSearchInput").addEventListener("input", renderProductsList);
    $("productsSortSelect").addEventListener("change", renderProductsList);
    $("btnNewProduct").onclick = () => openProductFormModal(null);
    $("btnScanToProducts").onclick = () => openBarcodeModal("products");

    // Quick-add product modal
    $("quickProdCloseBtn").onclick = () => closeQuickProductModal(false);
    $("quickProdBackdrop").onclick = () => closeQuickProductModal(false);
    $("quickProdQtyInput").addEventListener("input", updateQuickProdLiveMacros);
    $("btnQuickProdConfirm").onclick = confirmQuickProductAdd;

    // Product form modal
    $("prodFormCloseBtn").onclick = () => closeProductFormModal(false);
    $("prodFormBackdrop").onclick = () => closeProductFormModal(false);
    $("pfUnitG").onclick = () => setPfUnitType("g");
    $("pfUnitPiece").onclick = () => setPfUnitType("piece");
    $("pfUnitLabel").addEventListener("input", () => {
      if (state.pfUnitType === "piece") setPfUnitType("piece");
    });
    $("btnSaveProduct").onclick = handleSaveProductForm;

    // Barcode modal controls
    $("barcodeCloseBtn").onclick = () => closeBarcodeModal(false);
    $("barcodeBackdrop").onclick = () => closeBarcodeModal(false);
    $("btnManualEanLookup").onclick = () => handleBarcodeLookup($("manualEanInput").value);
    $("manualEanInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleBarcodeLookup($("manualEanInput").value);
    });
    $("btnBarcodeTorch").onclick = async () => {
      const on = await CaloBarcode.toggleTorch();
      $("btnBarcodeTorch").classList.toggle("active", Boolean(on));
    };
    $("barcodeQtyInput").addEventListener("input", updateBarcodeLiveMacros);
    $("btnBarcodeRescan").onclick = startScannerInsideModal;
    $("btnNotFoundRescan").onclick = startScannerInsideModal;
    $("btnBarcodeConfirmAdd").onclick = confirmBarcodeAction;
    $("btnNotFoundAddFav").onclick = async () => {
      const ean = state.barcodeLastCode;
      await closeBarcodeModal();
      openProductFormModal(null, { barcode: ean, unit_type: "g", default_amount: 100 });
    };
    $("btnNotFoundScanLabel").onclick = async () => {
      await closeBarcodeModal();
      await openCaptureModal(null, "label");
    };

    // Meal modal controls
    $("modeBtnMeal").onclick = () => setCaptureMode("meal");
    $("modeBtnLabel").onclick = () => setCaptureMode("label");
    $("modalCameraBtn").onclick = () => $("cameraInput").click();
    $("modalGalleryBtn").onclick = () => $("galleryInput").click();
    $("btnVoiceNote").onclick = () => toggleVoiceDictation("note");
    $("btnVoiceRefine").onclick = () => toggleVoiceDictation("refine");

    const handleFilePick = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if ($("mealModal").classList.contains("hidden")) {
        await openCaptureModal(file, state.captureMode);
      } else {
        await handleImageSelected(file);
      }
    };
    $("cameraInput").addEventListener("change", handleFilePick);
    $("galleryInput").addEventListener("change", handleFilePick);

    window.addEventListener("paste", async (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            if ($("mealModal").classList.contains("hidden")) {
              await openCaptureModal(file, state.captureMode);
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
    $("modalCloseBtn").onclick = () => closeModal(false);
    $("modalBackdrop").onclick = () => closeModal(false);

    $("btnRunAi").onclick = () => runAiAnalysis(false);
    $("btnRefineAi").onclick = () => runAiAnalysis(true);
    $("btnSaveMealAsFavorite").onclick = handleSaveCurrentMealAsFavorite;

    $("btnManualSkip").onclick = () => {
      CaloVoice.stop();
      resetVoiceUi();
      showModalError("");
      showRetryInfo("");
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
      populateReviewFromAnalysis(state.baseAnalysis, state.preferredSlot || guessDefaultSlot());
      showModalStep("stepReview");
    };

    $("btnBackToInput").onclick = () => {
      showModalError("");
      showRetryInfo("");
      showModalStep("stepInput");
    };
    $("btnSaveMeal").onclick = handleSaveMeal;

    $("btnAddIngredient").onclick = () => {
      $("ingredientsEditor").appendChild(createIngredientRow());
    };

    document.querySelectorAll("#portionBar .portion-chips .chip").forEach((chip) => {
      chip.onclick = () => applyPortionMultiplier(Number(chip.dataset.mult));
    });

    // Settings
    $("setAutoRetry").addEventListener("change", syncFallbackSelectVisibility);

    $("btnSaveSettings").onclick = async () => {
      const typedKey = $("setApiKey").value.trim();
      const customGeneral = $("setCustomModel").value.trim();
      const customPlate = $("setPlateCustomModel").value.trim();
      const updates = {
        plate_model_primary: $("setPlatePrimarySelect").value,
        plate_model_secondary: $("setPlateSecondarySelect").value,
        plate_model_custom: customPlate,
        gemini_model: customGeneral || $("setModelSelect").value,
        auto_retry_enabled: $("setAutoRetry").checked,
        fallback_model: $("setFallbackModelSelect").value,
        macro_search_grounding: $("setMacroSearchGrounding").checked,
        voice_auto_send: $("setVoiceAutoSend").checked,
        v6_routing_migrated: true,
        daily_kcal: $("setKcal").value,
        daily_protein_g: $("setProtein").value,
        daily_fat_g: $("setFat").value,
        daily_carbs_g: $("setCarbs").value,
        custom_context: $("setContext").value,
        save_photos: $("setSavePhotos").checked,
        photo_retention_days: $("setPhotoRetention").value,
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
        await CaloDB.incrementAiUsage(1, modelToTest);
        if (typedKey || modelToTest !== state.settings.gemini_model) {
          state.settings = await CaloDB.saveSettings({
            gemini_api_key: keyToTest,
            gemini_model: modelToTest,
          });
          renderApiStatus();
          await renderSettingsUI();
        } else {
          await refreshAiUsageUi();
        }
        box.className = "inline-box ok";
        box.textContent = `Połączono z ${res.model} (${res.latencyMs} ms). Klucz i model zapisane!`;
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

    // Exports, Backup & Cleanup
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
        const meta = CaloDB.validateBackupObject(parsed);
        const ok = confirm(
          `Wykryto kopię zapasową:\n• Posiłki: ${meta.mealsCount}\n• Ulubione produkty: ${meta.productsCount}\n• Pomiary wagi: ${meta.weightsCount}\n\nDuplikaty zostaną pominięte automatycznie. Kontynuować import?`
        );
        if (!ok) return;

        const res = await CaloDB.importBackupJson(parsed);
        await loadSettings();
        await loadProducts();
        await loadDay(state.currentDate);
        if (window.CaloPro && typeof window.CaloPro.onBackupImported === "function") {
          await window.CaloPro.onBackupImported();
        }
        const skipInfo = res.meals_skipped ? ` (pominięto ${res.meals_skipped} duplikatów)` : "";
        const wPart = res.weights ? `, ${res.weights} pomiarów wagi` : "";
        showToast(`Zaimportowano ${res.meals} posiłków${skipInfo}, ${res.products} produktów${wPart}.`);
      } catch (err) {
        showToast("Błąd importu: " + (err.message || "nieprawidłowy plik JSON"));
      }
    });

    $("btnPrunePhotosNow").onclick = async () => {
      const days = Number($("setPhotoRetention").value) || 30;
      const cleaned = await CaloDB.pruneOldPhotos(days);
      await renderSettingsUI();
      await loadDay(state.currentDate);
      showToast(
        cleaned > 0
          ? `Wyczyszczono ${cleaned} miniatur starszych niż ${days} dni (wpisy zachowane).`
          : `Brak miniatur starszych niż ${days} dni.`
      );
    };

    bindSwipeGestures();
  }


  // ---------- SMOOTH PWA UPDATES & MIDNIGHT ROLLOVER ----------
  function showPwaUpdateBanner(waitingWorker) {
    state.swWaitingWorker = waitingWorker;
    $("pwaUpdateBanner").classList.remove("hidden");
  }

  function setupServiceWorkerUpdates() {
    if (!("serviceWorker" in navigator)) return;

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        state.swRegistration = reg;
        if (reg.waiting) {
          showPwaUpdateBanner(reg.waiting);
        }
        reg.addEventListener("updatefound", () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
              showPwaUpdateBanner(newWorker);
            }
          });
        });
      })
      .catch(() => {});

    $("btnApplyPwaUpdate").onclick = () => {
      if (state.swWaitingWorker) {
        state.swWaitingWorker.postMessage({ type: "SKIP_WAITING" });
      } else {
        window.location.reload();
      }
    };

    $("btnCheckPwaUpdate").onclick = async () => {
      if (!state.swRegistration) {
        showToast("Brak aktywnego Service Workera (tryb lokalny).");
        return;
      }
      try {
        await state.swRegistration.update();
        if (state.swRegistration.waiting) {
          showPwaUpdateBanner(state.swRegistration.waiting);
        } else {
          showToast("Masz już najnowszą wersję aplikacji (v8).");
        }
      } catch {
        showToast("Nie udało się sprawdzić aktualizacji (sprawdź połączenie).");
      }
    };
  }

  function setupMidnightRolloverCheck() {
    const checkDateRollover = () => {
      const nowToday = CaloDB.getLocalTodayIso();
      if (nowToday !== state.lastKnownToday) {
        const wasViewingPreviousToday = state.currentDate === state.lastKnownToday;
        state.lastKnownToday = nowToday;
        if (wasViewingPreviousToday) {
          loadDay(nowToday).catch(() => {});
        } else {
          $("dateHumanLabel").textContent = formatDateHuman(state.currentDate);
        }
        refreshAiUsageUi().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkDateRollover();
    });
    window.addEventListener("focus", checkDateRollover);
  }

  // ---------- BRIDGE FOR PRO MODULE ----------
  window.CaloApp = {
    getCurrentDate: () => state.currentDate,
    getSettings: () => state.settings,
    getDayData: () => state.dayData,
    guessDefaultSlot,
    showToast,
    pushOverlay,
    popOverlay,
    refreshDay: () => loadDay(state.currentDate),
    refreshAiUsage: () => refreshAiUsageUi(),
    openAnalysisInReview: (analysisObj) => {
      resetModalState();
      state.baseAnalysis = JSON.parse(JSON.stringify(analysisObj));
      $("modalTitle").textContent = "Dostosuj proponowany posiłek";
      $("refineInput").value = "";
      $("refineBox").classList.toggle("hidden", !state.settings.gemini_api_key);
      $("portionBar").classList.remove("hidden");
      $("btnBackToInput").classList.add("hidden");
      populateReviewFromAnalysis(state.baseAnalysis, guessDefaultSlot());
      showModalStep("stepReview");
      $("mealModal").classList.remove("hidden");
      pushOverlay("mealModal", (fromPop) => closeModal(fromPop));
    },
  };

  // ---------- INIT ----------
  async function init() {
    if (window.CaloIcons && typeof window.CaloIcons.hydrate === "function") {
      window.CaloIcons.hydrate(document);
    }
    populateAllSlotSelects();
    bindEvents();
    if (window.CaloPro && typeof window.CaloPro.init === "function") {
      window.CaloPro.init();
    }

    setupServiceWorkerUpdates();
    setupMidnightRolloverCheck();

    await loadSettings();
    checkPinGate();

    if (state.settings.photo_retention_days > 0) {
      CaloDB.pruneOldPhotos(state.settings.photo_retention_days).catch(() => {});
    }

    await Promise.all([loadDay(state.currentDate), loadProducts()]);
  }

  init().catch((err) => {
    console.error(err);
    showToast("Błąd uruchamiania aplikacji: " + (err.message || err));
  });
})();
