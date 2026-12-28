(function (global) {
  "use strict";

  const DB_NAME = "calovision_pwa_db";
  const DB_VERSION = 3;
  const STORE_MEALS = "meals";
  const STORE_SETTINGS = "settings";
  const STORE_PRODUCTS = "products";
  const STORE_WEIGHTS = "weights";
  const MAX_FAVORITE_PRODUCTS = 50;

  const DEFAULT_SETTINGS = {
    gemini_api_key: "",
    // Dania z talerza (zdjęcia posiłków): 1. Helium -> 2. Hydrogen -> 3. model domyślny
    plate_model_primary: "gemini-helium",
    plate_model_secondary: "gemini-4-hydrogen",
    plate_model_custom: "",
    // Pozostałe zdjęcia (etykiety/catering), opisy tekstowe, Domknij makro: domyślnie 3.5 Flash-Lite
    gemini_model: "gemini-3.5-flash-lite",
    auto_retry_enabled: true,
    fallback_model: "gemini-3.8-flash",
    macro_search_grounding: false,
    v6_routing_migrated: false,
    daily_kcal: 2200,
    daily_protein_g: 180,
    daily_fat_g: 70,
    daily_carbs_g: 212,
    custom_context:
      "Preferuję produkty pełnoziarniste, chudy nabiał (twaróg chudy, skyr, serek wiejski lekki) oraz posiłki o wysokiej zawartości białka. Zwracaj uwagę na ukryte tłuszcze (olej, masło, sosy).",
    save_photos: true,
    photo_retention_days: 30,
    voice_auto_send: false,
    pin_hash: "",
    ai_usage_date: "",
    ai_usage_count: 0,
    ai_usage_by_model: "{}",
  };

  const INT_KEYS = new Set([
    "daily_kcal",
    "daily_protein_g",
    "daily_fat_g",
    "daily_carbs_g",
    "photo_retention_days",
    "ai_usage_count",
  ]);
  const BOOL_KEYS = new Set([
    "save_photos",
    "auto_retry_enabled",
    "voice_auto_send",
    "macro_search_grounding",
    "v6_routing_migrated",
  ]);

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_MEALS)) {
          const mealStore = db.createObjectStore(STORE_MEALS, {
            keyPath: "id",
            autoIncrement: true,
          });
          mealStore.createIndex("by_date", "meal_date", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_PRODUCTS)) {
          const prodStore = db.createObjectStore(STORE_PRODUCTS, {
            keyPath: "id",
            autoIncrement: true,
          });
          prodStore.createIndex("by_barcode", "barcode", { unique: false });
          prodStore.createIndex("by_name", "name_lower", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_WEIGHTS)) {
          db.createObjectStore(STORE_WEIGHTS, { keyPath: "date" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error("Nie udało się otworzyć bazy IndexedDB."));
      };
    });
    return dbPromise;
  }

  function runTx(storeName, mode, operation) {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          let tx;
          try {
            tx = db.transaction(storeName, mode);
          } catch (err) {
            dbPromise = null;
            reject(err);
            return;
          }
          const store = tx.objectStore(storeName);
          let result;
          try {
            result = operation(store, tx);
          } catch (err) {
            reject(err);
            return;
          }
          if (result && typeof result.onsuccess !== "undefined") {
            result.onsuccess = () => resolve(result.result);
            result.onerror = () => reject(result.error);
          } else {
            tx.oncomplete = () => resolve(result);
            tx.onerror = () => reject(tx.error);
          }
        })
    );
  }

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

  function formatIsoFromDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function getLocalTodayIso() {
    return formatIsoFromDate(new Date());
  }

  function getLocalTimeHm() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function getApiQuotaDateIso() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return getLocalTodayIso();
    }
  }

  function isQuotaError(err) {
    return Boolean(
      err &&
        (err.name === "QuotaExceededError" ||
          err.code === 22 ||
          /quota/i.test(String(err.message || "")))
    );
  }

  // ---------- SETTINGS ----------
  async function getSettings() {
    const rows = await runTx(STORE_SETTINGS, "readonly", (store) => store.getAll());
    const merged = { ...DEFAULT_SETTINGS };
    (rows || []).forEach((row) => {
      if (row && Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, row.key)) {
        merged[row.key] = row.value;
      }
    });
    return merged;
  }

  async function saveSettings(updates) {
    const current = await getSettings();
    const next = { ...current };
    Object.keys(DEFAULT_SETTINGS).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(updates, key)) {
        let val = updates[key];
        if (INT_KEYS.has(key)) {
          val = Math.max(0, Math.round(parseNum(val)));
        } else if (BOOL_KEYS.has(key)) {
          val = Boolean(val);
        } else {
          val = String(val ?? "").trim();
        }
        next[key] = val;
      }
    });

    await openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_SETTINGS, "readwrite");
          const store = tx.objectStore(STORE_SETTINGS);
          Object.entries(next).forEach(([key, value]) => {
            store.put({ key, value });
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    );
    return next;
  }

  function parseUsageMap(raw) {
    if (!raw || typeof raw !== "string") return {};
    try {
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch {
      return {};
    }
  }

  async function getAiUsageToday() {
    const s = await getSettings();
    const todayPt = getApiQuotaDateIso();
    if (s.ai_usage_date !== todayPt) {
      return { date: todayPt, count: 0, byModel: {} };
    }
    return {
      date: todayPt,
      count: Math.max(0, Number(s.ai_usage_count) || 0),
      byModel: parseUsageMap(s.ai_usage_by_model),
    };
  }

  async function incrementAiUsage(delta = 1, modelName = "") {
    const cur = await getAiUsageToday();
    const inc = Math.max(1, Number(delta) || 1);
    const nextCount = cur.count + inc;
    const byModel = { ...cur.byModel };
    const cleanModel = String(modelName || "").trim().replace(/^models\//, "");
    if (cleanModel) {
      byModel[cleanModel] = (Number(byModel[cleanModel]) || 0) + inc;
    }
    await saveSettings({
      ai_usage_date: cur.date,
      ai_usage_count: nextCount,
      ai_usage_by_model: JSON.stringify(byModel),
    });
    return { date: cur.date, count: nextCount, byModel };
  }

  // ---------- MEALS ----------
  function sanitizeMeal(data, existing = null) {
    const ingredients = Array.isArray(data.ingredients)
      ? data.ingredients.map((ing) => ({
          name: String(ing?.name || "Składnik").trim() || "Składnik",
          weight_g: round1(ing?.weight_g),
          kcal: round1(ing?.kcal),
          protein_g: round1(ing?.protein_g),
          fat_g: round1(ing?.fat_g),
          carbs_g: round1(ing?.carbs_g),
        }))
      : existing?.ingredients || [];

    const meal = {
      meal_date: String(data.meal_date || existing?.meal_date || getLocalTodayIso()),
      meal_time: String(data.meal_time || existing?.meal_time || getLocalTimeHm()),
      slot: String(data.slot || existing?.slot || "Obiad"),
      meal_name: String(data.meal_name || existing?.meal_name || "Posiłek").trim() || "Posiłek",
      total_weight_g: round1(data.total_weight_g ?? existing?.total_weight_g ?? 0),
      kcal: round1(data.kcal ?? existing?.kcal ?? 0),
      protein_g: round1(data.protein_g ?? existing?.protein_g ?? 0),
      fat_g: round1(data.fat_g ?? existing?.fat_g ?? 0),
      carbs_g: round1(data.carbs_g ?? existing?.carbs_g ?? 0),
      confidence: String(data.confidence || existing?.confidence || "srednia"),
      notes: String(data.notes ?? existing?.notes ?? "").trim(),
      ingredients,
      photo_data_url:
        data.photo_data_url !== undefined ? data.photo_data_url : existing?.photo_data_url || null,
      created_at: existing?.created_at || new Date().toISOString(),
    };

    if (existing && existing.id !== undefined) {
      meal.id = existing.id;
    }
    return meal;
  }

  function mealFingerprint(m) {
    return [
      String(m.meal_date || "").trim(),
      String(m.meal_time || "").trim(),
      String(m.slot || "").trim().toLowerCase(),
      String(m.meal_name || "").trim().toLowerCase(),
      Math.round(parseNum(m.kcal)),
      round1(m.protein_g),
    ].join("|");
  }

  async function addMeal(data) {
    const meal = sanitizeMeal(data);
    try {
      const id = await runTx(STORE_MEALS, "readwrite", (store) => store.add(meal));
      return { ...meal, id, photo_dropped_for_quota: false };
    } catch (err) {
      if (isQuotaError(err) && meal.photo_data_url) {
        const slimMeal = { ...meal, photo_data_url: null };
        const id = await runTx(STORE_MEALS, "readwrite", (store) => store.add(slimMeal));
        return { ...slimMeal, id, photo_dropped_for_quota: true };
      }
      throw err;
    }
  }

  async function getMeal(id) {
    return runTx(STORE_MEALS, "readonly", (store) => store.get(Number(id)));
  }

  async function updateMeal(id, data) {
    const existing = await getMeal(id);
    if (!existing) throw new Error("Nie znaleziono posiłku do aktualizacji.");
    const updated = sanitizeMeal(data, existing);
    try {
      await runTx(STORE_MEALS, "readwrite", (store) => store.put(updated));
      return { ...updated, photo_dropped_for_quota: false };
    } catch (err) {
      if (isQuotaError(err) && updated.photo_data_url) {
        const slim = { ...updated, photo_data_url: null };
        await runTx(STORE_MEALS, "readwrite", (store) => store.put(slim));
        return { ...slim, photo_dropped_for_quota: true };
      }
      throw err;
    }
  }

  async function deleteMeal(id) {
    await runTx(STORE_MEALS, "readwrite", (store) => store.delete(Number(id)));
  }

  async function getAllMeals() {
    const all = (await runTx(STORE_MEALS, "readonly", (store) => store.getAll())) || [];
    return all.sort((a, b) => {
      const cmpDate = (b.meal_date || "").localeCompare(a.meal_date || "");
      if (cmpDate !== 0) return cmpDate;
      const cmpTime = (b.meal_time || "").localeCompare(a.meal_time || "");
      if (cmpTime !== 0) return cmpTime;
      return (b.id || 0) - (a.id || 0);
    });
  }

  async function getMealsForDate(mealDate) {
    const all = await runTx(STORE_MEALS, "readonly", (store) => {
      const idx = store.index("by_date");
      return idx.getAll(mealDate);
    });
    return (all || []).sort((a, b) => {
      const cmpTime = (b.meal_time || "").localeCompare(a.meal_time || "");
      if (cmpTime !== 0) return cmpTime;
      return (b.id || 0) - (a.id || 0);
    });
  }

  async function copyDayMeals(fromDate, toDate) {
    const sourceMeals = await getMealsForDate(fromDate);
    if (!sourceMeals.length) return 0;
    const ordered = [...sourceMeals].reverse();
    for (const m of ordered) {
      const copy = { ...m };
      delete copy.id;
      delete copy.created_at;
      copy.meal_date = toDate;
      await addMeal(copy);
    }
    return ordered.length;
  }

  async function pruneOldPhotos(retentionDays) {
    const days = Math.round(Number(retentionDays) || 0);
    if (days <= 0) return 0;

    const cutoff = new Date();
    cutoff.setHours(12, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffIso = formatIsoFromDate(cutoff);

    const all = await getAllMeals();
    const toClean = all.filter((m) => m.photo_data_url && m.meal_date && m.meal_date < cutoffIso);
    if (!toClean.length) return 0;

    await openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_MEALS, "readwrite");
          const store = tx.objectStore(STORE_MEALS);
          toClean.forEach((m) => {
            store.put({ ...m, photo_data_url: null });
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    );
    return toClean.length;
  }

  async function getDailySummary(mealDate) {
    const meals = await getMealsForDate(mealDate);
    const totals = {
      kcal: round1(meals.reduce((s, m) => s + (Number(m.kcal) || 0), 0)),
      protein_g: round1(meals.reduce((s, m) => s + (Number(m.protein_g) || 0), 0)),
      fat_g: round1(meals.reduce((s, m) => s + (Number(m.fat_g) || 0), 0)),
      carbs_g: round1(meals.reduce((s, m) => s + (Number(m.carbs_g) || 0), 0)),
      meal_count: meals.length,
    };
    return { date: mealDate, totals, meals };
  }

  async function getHistoryStats(days = 14) {
    const all = await getAllMeals();
    const byDate = {};
    all.forEach((m) => {
      if (!m.meal_date) return;
      if (!byDate[m.meal_date]) {
        byDate[m.meal_date] = {
          meal_date: m.meal_date,
          kcal: 0,
          protein_g: 0,
          fat_g: 0,
          carbs_g: 0,
          meal_count: 0,
        };
      }
      const b = byDate[m.meal_date];
      b.kcal = round1(b.kcal + (Number(m.kcal) || 0));
      b.protein_g = round1(b.protein_g + (Number(m.protein_g) || 0));
      b.fat_g = round1(b.fat_g + (Number(m.fat_g) || 0));
      b.carbs_g = round1(b.carbs_g + (Number(m.carbs_g) || 0));
      b.meal_count += 1;
    });

    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const timeline = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = formatIsoFromDate(d);
      timeline.push(
        byDate[iso] || { meal_date: iso, kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, meal_count: 0 }
      );
    }

    const seen = new Set();
    const recentMeals = [];
    for (const m of all) {
      const key = (m.meal_name || "").trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      recentMeals.push(m);
      if (recentMeals.length >= 12) break;
    }

    return { timeline, recent_meals: recentMeals };
  }

  // ---------- FAVORITE / STAPLE PRODUCTS (UP TO 50) ----------
  function sanitizeProduct(data, existing = null) {
    const name = String(data.name ?? existing?.name ?? "").trim() || "Produkt";
    const unitType = (data.unit_type || existing?.unit_type) === "piece" ? "piece" : "g";
    const unitLabel =
      unitType === "g"
        ? "g"
        : String(data.unit_label ?? existing?.unit_label ?? "szt.").trim() || "szt.";

    const defaultAmountRaw = parseNum(data.default_amount ?? existing?.default_amount);
    const defaultAmount =
      Number.isFinite(defaultAmountRaw) && defaultAmountRaw > 0
        ? round1(defaultAmountRaw)
        : unitType === "g"
        ? 100
        : 1;

    const unitWeightRaw = parseNum(data.unit_weight_g ?? existing?.unit_weight_g);
    const unitWeightG =
      unitType === "g"
        ? 100
        : Number.isFinite(unitWeightRaw) && unitWeightRaw > 0
        ? round1(unitWeightRaw)
        : 0;

    const protein_g = round1(data.protein_g ?? existing?.protein_g ?? 0);
    const fat_g = round1(data.fat_g ?? existing?.fat_g ?? 0);
    const carbs_g = round1(data.carbs_g ?? existing?.carbs_g ?? 0);
    const rawKcal = round1(data.kcal ?? existing?.kcal ?? 0);
    const kcal = rawKcal > 0 ? rawKcal : round1(protein_g * 4 + fat_g * 9 + carbs_g * 4);

    const barcode = String(data.barcode ?? existing?.barcode ?? "").replace(/\s+/g, "").trim();

    const prod = {
      name,
      name_lower: name.toLowerCase(),
      brand: String(data.brand ?? existing?.brand ?? "").trim(),
      barcode,
      unit_type: unitType,
      unit_label: unitLabel,
      unit_weight_g: unitWeightG,
      default_amount: defaultAmount,
      kcal,
      protein_g,
      fat_g,
      carbs_g,
      use_count: Math.max(0, Number(data.use_count ?? existing?.use_count ?? 0) || 0),
      last_used_at: data.last_used_at ?? existing?.last_used_at ?? "",
      created_at: existing?.created_at || new Date().toISOString(),
    };

    if (existing && existing.id !== undefined) {
      prod.id = existing.id;
    }
    return prod;
  }

  function computeProductMacros(product, amount) {
    const qty = Math.max(0, parseNum(amount));
    const factor = product.unit_type === "piece" ? qty : qty / 100;
    const totalWeightG =
      product.unit_type === "piece"
        ? round1((Number(product.unit_weight_g) || 0) * qty)
        : round1(qty);
    return {
      amount: round1(qty),
      total_weight_g: totalWeightG,
      kcal: round1((Number(product.kcal) || 0) * factor),
      protein_g: round1((Number(product.protein_g) || 0) * factor),
      fat_g: round1((Number(product.fat_g) || 0) * factor),
      carbs_g: round1((Number(product.carbs_g) || 0) * factor),
    };
  }

  async function getProducts() {
    const all = (await runTx(STORE_PRODUCTS, "readonly", (store) => store.getAll())) || [];
    return all.sort((a, b) => {
      const diffUse = (b.use_count || 0) - (a.use_count || 0);
      if (diffUse !== 0) return diffUse;
      const diffLast = (b.last_used_at || "").localeCompare(a.last_used_at || "");
      if (diffLast !== 0) return diffLast;
      return (a.name || "").localeCompare(b.name || "", "pl");
    });
  }

  async function getProduct(id) {
    return runTx(STORE_PRODUCTS, "readonly", (store) => store.get(Number(id)));
  }

  async function getProductByBarcode(barcode) {
    const clean = String(barcode || "").replace(/\s+/g, "").trim();
    if (!clean) return null;
    const matches = await runTx(STORE_PRODUCTS, "readonly", (store) => {
      const idx = store.index("by_barcode");
      return idx.getAll(clean);
    });
    return matches && matches.length ? matches[0] : null;
  }

  async function addProduct(data) {
    const existingAll = await getProducts();
    const prod = sanitizeProduct(data);

    // Jeśli produkt z tym samym kodem EAN już istnieje — zaktualizuj go zamiast dublować slot
    if (prod.barcode) {
      const dupEan = existingAll.find((p) => p.barcode && p.barcode === prod.barcode);
      if (dupEan) {
        return updateProduct(dupEan.id, prod);
      }
    }

    if (existingAll.length >= MAX_FAVORITE_PRODUCTS) {
      throw new Error(
        `Osiągnięto limit ${MAX_FAVORITE_PRODUCTS} ulubionych produktów. Usuń nieużywany produkt w zakładce Produkty, aby dodać nowy.`
      );
    }

    const id = await runTx(STORE_PRODUCTS, "readwrite", (store) => store.add(prod));
    return { ...prod, id };
  }

  async function updateProduct(id, data) {
    const existing = await getProduct(id);
    if (!existing) throw new Error("Nie znaleziono produktu do aktualizacji.");
    const updated = sanitizeProduct(data, existing);
    await runTx(STORE_PRODUCTS, "readwrite", (store) => store.put(updated));
    return updated;
  }

  async function deleteProduct(id) {
    await runTx(STORE_PRODUCTS, "readwrite", (store) => store.delete(Number(id)));
  }

  async function incrementProductUsage(id) {
    const existing = await getProduct(id);
    if (!existing) return null;
    const updated = {
      ...existing,
      use_count: (Number(existing.use_count) || 0) + 1,
      last_used_at: new Date().toISOString(),
    };
    await runTx(STORE_PRODUCTS, "readwrite", (store) => store.put(updated));
    return updated;
  }

  // ---------- BODY WEIGHT TRACKER ----------
  async function setWeight(dateIso, weightKg, note = "") {
    const cleanDate = String(dateIso || getLocalTodayIso()).trim();
    const kg = round1(weightKg);
    if (!Number.isFinite(kg) || kg < 20 || kg > 350) {
      throw new Error("Wpisz poprawną masę ciała (od 20 do 350 kg).");
    }
    const entry = {
      date: cleanDate,
      weight_kg: kg,
      note: String(note || "").trim(),
      updated_at: new Date().toISOString(),
    };
    await runTx(STORE_WEIGHTS, "readwrite", (store) => store.put(entry));
    return entry;
  }

  async function getWeight(dateIso) {
    if (!dateIso) return null;
    const row = await runTx(STORE_WEIGHTS, "readonly", (store) => store.get(String(dateIso)));
    return row || null;
  }

  async function deleteWeight(dateIso) {
    if (!dateIso) return;
    await runTx(STORE_WEIGHTS, "readwrite", (store) => store.delete(String(dateIso)));
  }

  async function getAllWeights() {
    const all = (await runTx(STORE_WEIGHTS, "readonly", (store) => store.getAll())) || [];
    return all
      .filter((w) => w && w.date && Number.isFinite(Number(w.weight_kg)))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async function getWeightAnalytics(days = 14) {
    const safeDays = Math.min(90, Math.max(7, Math.round(Number(days) || 14)));
    const [allWeights, allMeals] = await Promise.all([getAllWeights(), getAllMeals()]);

    const weightByDate = {};
    allWeights.forEach((w) => {
      weightByDate[w.date] = Number(w.weight_kg);
    });

    const kcalByDate = {};
    allMeals.forEach((m) => {
      if (!m.meal_date) return;
      kcalByDate[m.meal_date] = round1((kcalByDate[m.meal_date] || 0) + (Number(m.kcal) || 0));
    });

    const today = new Date();
    today.setHours(12, 0, 0, 0);

    const calcMa7At = (targetDateObj) => {
      const vals = [];
      for (let j = 6; j >= 0; j--) {
        const wd = new Date(targetDateObj);
        wd.setDate(targetDateObj.getDate() - j);
        const wIso = formatIsoFromDate(wd);
        if (weightByDate[wIso] !== undefined) {
          vals.push(weightByDate[wIso]);
        }
      }
      if (!vals.length) return null;
      return round1(vals.reduce((s, v) => s + v, 0) / vals.length);
    };

    const calcAvg7KcalAt = (targetDateObj) => {
      const vals = [];
      for (let j = 6; j >= 0; j--) {
        const kd = new Date(targetDateObj);
        kd.setDate(targetDateObj.getDate() - j);
        const kIso = formatIsoFromDate(kd);
        if ((kcalByDate[kIso] || 0) > 0) {
          vals.push(kcalByDate[kIso]);
        }
      }
      if (!vals.length) return 0;
      return Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
    };

    const timeline = [];
    for (let i = safeDays - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = formatIsoFromDate(d);
      timeline.push({
        date: iso,
        weight_kg: weightByDate[iso] !== undefined ? weightByDate[iso] : null,
        ma7_kg: calcMa7At(d),
        kcal: kcalByDate[iso] || 0,
        avg7_kcal: calcAvg7KcalAt(d),
      });
    }

    const latestEntry = allWeights.length ? allWeights[allWeights.length - 1] : null;
    const currentMa7 = calcMa7At(today);
    const weekAgo = new Date(today);
    weekAgo.setDate(today.getDate() - 7);
    const prevMa7 = calcMa7At(weekAgo);
    const weeklyDeltaMa7 =
      currentMa7 !== null && prevMa7 !== null ? Math.round((currentMa7 - prevMa7) * 10) / 10 : null;

    const activeKcalDays = timeline.filter((t) => t.kcal > 0);
    const avgKcalPeriod = activeKcalDays.length
      ? Math.round(activeKcalDays.reduce((s, t) => s + t.kcal, 0) / activeKcalDays.length)
      : 0;

    // --- Real TDEE estimation over up to 28 recent days ---
    const tdeeWindowDays = 28;
    const tdeePoints = [];
    for (let i = tdeeWindowDays - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = formatIsoFromDate(d);
      tdeePoints.push({
        idx: tdeeWindowDays - 1 - i,
        date: iso,
        weight_kg: weightByDate[iso] !== undefined ? weightByDate[iso] : null,
        ma7_kg: calcMa7At(d),
        kcal: kcalByDate[iso] || 0,
      });
    }

    const ma7Valid = tdeePoints.filter((p) => p.ma7_kg !== null);
    const weightCount28 = tdeePoints.filter((p) => p.weight_kg !== null).length;
    const kcalCount28 = tdeePoints.filter((p) => p.kcal > 0).length;

    let tdee = {
      ready: false,
      estimated_tdee: null,
      weekly_rate_kg: null,
      avg_kcal_window: 0,
      daily_energy_delta: 0,
      span_days: 0,
      kcal_days: kcalCount28,
      weight_entries: weightCount28,
      confidence: "niska",
      reason: "collecting",
    };

    if (ma7Valid.length >= 2) {
      const firstPt = ma7Valid[0];
      const lastPt = ma7Valid[ma7Valid.length - 1];
      const spanDays = lastPt.idx - firstPt.idx;
      const inSpan = tdeePoints.slice(firstPt.idx, lastPt.idx + 1);
      const spanKcalDays = inSpan.filter((p) => p.kcal > 0);
      const spanWeights = inSpan.filter((p) => p.weight_kg !== null);

      tdee.span_days = spanDays;
      tdee.kcal_days = spanKcalDays.length;
      tdee.weight_entries = spanWeights.length;

      if (spanDays >= 7 && spanKcalDays.length >= 7 && spanWeights.length >= 4) {
        const avgKcalWin = Math.round(
          spanKcalDays.reduce((s, p) => s + p.kcal, 0) / spanKcalDays.length
        );
        const deltaKg = lastPt.ma7_kg - firstPt.ma7_kg;
        const weeklyRateKg = Math.round(((deltaKg / spanDays) * 7) * 100) / 100;
        const dailyEnergyDelta = Math.round((deltaKg * 7700) / spanDays);
        const estTdee = Math.round(avgKcalWin - dailyEnergyDelta);

        if (estTdee >= 1100 && estTdee <= 6000) {
          let confidence = "niska";
          if (spanDays >= 18 && spanKcalDays.length >= 14 && spanWeights.length >= 10) {
            confidence = "wysoka";
          } else if (spanDays >= 12 && spanKcalDays.length >= 10 && spanWeights.length >= 6) {
            confidence = "srednia";
          }
          tdee = {
            ready: true,
            estimated_tdee: estTdee,
            weekly_rate_kg: weeklyRateKg,
            avg_kcal_window: avgKcalWin,
            daily_energy_delta: dailyEnergyDelta,
            span_days: spanDays,
            kcal_days: spanKcalDays.length,
            weight_entries: spanWeights.length,
            confidence,
            reason: "ok",
          };
        } else {
          tdee.reason = "outlier";
        }
      }
    }

    return {
      days: safeDays,
      timeline,
      recent_weights: [...allWeights].reverse().slice(0, 14),
      tdee,
      summary: {
        latest_weight: latestEntry ? latestEntry.weight_kg : null,
        latest_date: latestEntry ? latestEntry.date : null,
        current_ma7: currentMa7,
        prev_ma7: prevMa7,
        weekly_delta_ma7: weeklyDeltaMa7,
        avg_kcal_period: avgKcalPeriod,
        active_kcal_days: activeKcalDays.length,
        logged_weight_days: timeline.filter((t) => t.weight_kg !== null).length,
        total_weight_entries: allWeights.length,
      },
    };
  }

  // ---------- SAFE DEDUPLICATING BACKUP ----------
  async function exportBackupJson() {
    const [settings, meals, products, weights] = await Promise.all([
      getSettings(),
      getAllMeals(),
      getProducts(),
      getAllWeights(),
    ]);
    // Nigdy nie eksportuj klucza API ani hasha PIN-u
    const safeSettings = { ...settings, gemini_api_key: "", pin_hash: "" };
    return {
      app: "CaloVision PWA",
      schema_version: 6,
      version: 6,
      exported_at: new Date().toISOString(),
      counts: {
        meals: meals.length,
        products: products.length,
        weights: weights.length,
      },
      settings: safeSettings,
      meals,
      products,
      weights,
    };
  }

  function validateBackupObject(backupObj) {
    if (!backupObj || typeof backupObj !== "object") {
      throw new Error("Plik nie zawiera poprawnego obiektu JSON.");
    }
    if (!Array.isArray(backupObj.meals)) {
      throw new Error("Nieprawidłowy plik kopii zapasowej (brak tablicy 'meals').");
    }
    return {
      mealsCount: backupObj.meals.length,
      productsCount: Array.isArray(backupObj.products) ? backupObj.products.length : 0,
      weightsCount: Array.isArray(backupObj.weights) ? backupObj.weights.length : 0,
      exportedAt: backupObj.exported_at || "",
    };
  }

  async function importBackupJson(backupObj) {
    validateBackupObject(backupObj);

    const existingMeals = await getAllMeals();
    const existingMealKeys = new Set(existingMeals.map(mealFingerprint));

    let importedMeals = 0;
    let skippedMeals = 0;
    for (const m of backupObj.meals) {
      if (!m || typeof m !== "object") continue;
      const fp = mealFingerprint(m);
      if (existingMealKeys.has(fp)) {
        skippedMeals += 1;
        continue;
      }
      const copy = { ...m };
      delete copy.id;
      await addMeal(copy);
      existingMealKeys.add(fp);
      importedMeals += 1;
    }

    let importedProducts = 0;
    let skippedProducts = 0;
    if (Array.isArray(backupObj.products)) {
      const existingProds = await getProducts();
      const existingKeys = new Set(
        existingProds.map((p) => (p.barcode ? `ean:${p.barcode}` : `name:${p.name_lower}`))
      );
      let currentTotal = existingProds.length;

      for (const p of backupObj.products) {
        if (!p || typeof p !== "object") continue;
        const key = p.barcode
          ? `ean:${String(p.barcode).trim()}`
          : `name:${String(p.name || "").trim().toLowerCase()}`;
        if (existingKeys.has(key) || currentTotal >= MAX_FAVORITE_PRODUCTS) {
          skippedProducts += 1;
          continue;
        }
        const copy = { ...p };
        delete copy.id;
        await addProduct(copy);
        existingKeys.add(key);
        currentTotal += 1;
        importedProducts += 1;
      }
    }

    let importedWeights = 0;
    if (Array.isArray(backupObj.weights)) {
      for (const w of backupObj.weights) {
        if (w && w.date && Number.isFinite(parseNum(w.weight_kg))) {
          try {
            await setWeight(w.date, parseNum(w.weight_kg), w.note || "");
            importedWeights += 1;
          } catch {}
        }
      }
    }

    if (backupObj.settings && typeof backupObj.settings === "object") {
      const s = { ...backupObj.settings };
      delete s.gemini_api_key;
      delete s.pin_hash;
      delete s.ai_usage_date;
      delete s.ai_usage_count;
      delete s.ai_usage_by_model;
      delete s.v6_routing_migrated;
      await saveSettings(s);
    }

    return {
      meals: importedMeals,
      meals_skipped: skippedMeals,
      products: importedProducts,
      products_skipped: skippedProducts,
      weights: importedWeights,
    };
  }

  async function estimateStorageUsage() {
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        return { usageBytes: est.usage || 0, quotaBytes: est.quota || 0 };
      } catch {
        return null;
      }
    }
    return null;
  }

  global.CaloDB = {
    MAX_FAVORITE_PRODUCTS,
    DEFAULT_SETTINGS,
    getLocalTodayIso,
    getLocalTimeHm,
    getApiQuotaDateIso,
    getSettings,
    saveSettings,
    getAiUsageToday,
    incrementAiUsage,
    addMeal,
    getMeal,
    updateMeal,
    deleteMeal,
    getAllMeals,
    getMealsForDate,
    copyDayMeals,
    pruneOldPhotos,
    getDailySummary,
    getHistoryStats,
    computeProductMacros,
    getProducts,
    getProduct,
    getProductByBarcode,
    addProduct,
    updateProduct,
    deleteProduct,
    incrementProductUsage,
    setWeight,
    getWeight,
    deleteWeight,
    getAllWeights,
    getWeightAnalytics,
    exportBackupJson,
    validateBackupObject,
    importBackupJson,
    estimateStorageUsage,
  };
})(window);
