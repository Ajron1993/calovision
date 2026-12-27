(function (global) {
  "use strict";

  const DB_NAME = "calovision_pwa_db";
  const DB_VERSION = 1;
  const STORE_MEALS = "meals";
  const STORE_SETTINGS = "settings";

  const DEFAULT_SETTINGS = {
    gemini_api_key: "",
    gemini_model: "gemini-3.8-flash",
    auto_retry_enabled: true,
    fallback_model: "gemini-3.5-flash-lite",
    daily_kcal: 2200,
    daily_protein_g: 180,
    daily_fat_g: 70,
    daily_carbs_g: 212,
    custom_context:
      "Preferuję produkty pełnoziarniste, chudy nabiał (twaróg chudy, skyr, serek wiejski lekki) oraz posiłki o wysokiej zawartości białka. Zwracaj uwagę na ukryte tłuszcze (olej, masło, sosy).",
    save_photos: true,
    photo_retention_days: 30,
    pin_hash: "",
    ai_usage_date: "",
    ai_usage_count: 0,
  };

  const INT_KEYS = new Set([
    "daily_kcal",
    "daily_protein_g",
    "daily_fat_g",
    "daily_carbs_g",
    "photo_retention_days",
    "ai_usage_count",
  ]);
  const BOOL_KEYS = new Set(["save_photos", "auto_retry_enabled"]);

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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Nie udało się otworzyć bazy IndexedDB."));
    });
    return dbPromise;
  }

  function runTx(storeName, mode, operation) {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, mode);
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

  function round1(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 10) / 10;
  }

  function getLocalTodayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function getLocalTimeHm() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  /**
   * Zwraca bieżącą datę w strefie America/Los_Angeles (reset limitów Gemini API o północy PT ≈ 9:00 PL).
   */
  function getApiQuotaDateIso() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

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
          val = Math.max(0, Math.round(Number(val) || 0));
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

  async function getAiUsageToday() {
    const s = await getSettings();
    const todayPt = getApiQuotaDateIso();
    if (s.ai_usage_date !== todayPt) {
      return { date: todayPt, count: 0 };
    }
    return { date: todayPt, count: Math.max(0, Number(s.ai_usage_count) || 0) };
  }

  async function incrementAiUsage(delta = 1) {
    const cur = await getAiUsageToday();
    const nextCount = cur.count + Math.max(1, Number(delta) || 1);
    await saveSettings({ ai_usage_date: cur.date, ai_usage_count: nextCount });
    return { date: cur.date, count: nextCount };
  }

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

  async function addMeal(data) {
    const meal = sanitizeMeal(data);
    const id = await runTx(STORE_MEALS, "readwrite", (store) => store.add(meal));
    return { ...meal, id };
  }

  async function getMeal(id) {
    return runTx(STORE_MEALS, "readonly", (store) => store.get(Number(id)));
  }

  async function updateMeal(id, data) {
    const existing = await getMeal(id);
    if (!existing) throw new Error("Nie znaleziono posiłku do aktualizacji.");
    const updated = sanitizeMeal(data, existing);
    await runTx(STORE_MEALS, "readwrite", (store) => store.put(updated));
    return updated;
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
    // Preserve chronological order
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
    const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;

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
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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

  async function exportBackupJson() {
    const [settings, meals] = await Promise.all([getSettings(), getAllMeals()]);
    const safeSettings = { ...settings, gemini_api_key: "", pin_hash: "" };
    return {
      app: "CaloVision PWA",
      version: 3,
      exported_at: new Date().toISOString(),
      settings: safeSettings,
      meals,
    };
  }

  async function importBackupJson(backupObj) {
    if (!backupObj || !Array.isArray(backupObj.meals)) {
      throw new Error("Nieprawidłowy plik kopii zapasowej JSON.");
    }
    let importedCount = 0;
    for (const m of backupObj.meals) {
      const copy = { ...m };
      delete copy.id;
      await addMeal(copy);
      importedCount += 1;
    }
    if (backupObj.settings && typeof backupObj.settings === "object") {
      const s = { ...backupObj.settings };
      delete s.gemini_api_key;
      delete s.pin_hash;
      delete s.ai_usage_date;
      delete s.ai_usage_count;
      await saveSettings(s);
    }
    return importedCount;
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
    exportBackupJson,
    importBackupJson,
    estimateStorageUsage,
  };
})(window);
