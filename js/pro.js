(function (global) {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const proState = {
    weightDays: 14,
    macroSuggestions: [],
    selectedChipTags: new Set(),
    latestWeightEntry: null,
    savingWeight: false,
  };

  function round1(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 10) / 10;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    if (window.CaloApp && typeof window.CaloApp.showToast === "function") {
      window.CaloApp.showToast(msg);
    }
  }

  // =========================================================
  // A. TODAY STRIP: WEIGHT PILL + "DOMKNIJ MAKRO" BUTTON
  // =========================================================
  async function updateTodayWeightPill(isoDate) {
    const dateToUse = isoDate || (window.CaloApp ? window.CaloApp.getCurrentDate() : CaloDB.getLocalTodayIso());
    const [dayWeight, analytics] = await Promise.all([
      CaloDB.getWeight(dateToUse),
      CaloDB.getWeightAnalytics(14),
    ]);

    proState.latestWeightEntry = dayWeight;
    const pillVal = $("todayWeightValue");
    const pillSub = $("todayWeightSub");

    if (dayWeight) {
      pillVal.textContent = `${dayWeight.weight_kg.toFixed(1)} kg`;
      if (analytics.summary.current_ma7 !== null) {
        pillSub.textContent = `Śr. 7d: ${analytics.summary.current_ma7.toFixed(1)} kg`;
      } else {
        pillSub.textContent = "Zapisano na ten dzień";
      }
    } else if (analytics.summary.latest_weight !== null) {
      pillVal.textContent = "Wpisz wagę";
      pillSub.textContent = `Ostatnio: ${analytics.summary.latest_weight.toFixed(1)} kg`;
    } else {
      pillVal.textContent = "Wpisz wagę";
      pillSub.textContent = "Śledź trend 7-dniowy";
    }
  }

  // =========================================================
  // B. QUICK WEIGHT MODAL
  // =========================================================
  function showWeightModalError(msg) {
    const box = $("weightModalError");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  async function openWeightModal() {
    showWeightModalError("");
    const currentDate = window.CaloApp ? window.CaloApp.getCurrentDate() : CaloDB.getLocalTodayIso();
    $("weightModalDate").value = currentDate;

    const existing = await CaloDB.getWeight(currentDate);
    if (existing) {
      $("weightModalInput").value = existing.weight_kg;
      $("weightModalNote").value = existing.note || "";
      $("btnWeightModalDelete").classList.remove("hidden");
    } else {
      const all = await CaloDB.getAllWeights();
      const last = all.length ? all[all.length - 1] : null;
      $("weightModalInput").value = last ? last.weight_kg : "";
      $("weightModalNote").value = "";
      $("btnWeightModalDelete").classList.add("hidden");
    }

    $("weightModal").classList.remove("hidden");
    setTimeout(() => {
      $("weightModalInput").focus();
      $("weightModalInput").select();
    }, 50);
  }

  function closeWeightModal() {
    $("weightModal").classList.add("hidden");
    showWeightModalError("");
  }

  async function saveWeightFromModal() {
    if (proState.savingWeight) return;
    showWeightModalError("");
    const dateIso = $("weightModalDate").value || CaloDB.getLocalTodayIso();
    const rawKg = String($("weightModalInput").value || "").replace(",", ".");
    const kg = Number(rawKg);
    const note = $("weightModalNote").value.trim();

    if (!Number.isFinite(kg) || kg < 20 || kg > 350) {
      showWeightModalError("Wpisz poprawną wagę w kilogramach (np. 88.5).");
      return;
    }

    proState.savingWeight = true;
    $("btnWeightModalSave").disabled = true;
    try {
      await CaloDB.setWeight(dateIso, kg, note);
      closeWeightModal();
      await updateTodayWeightPill();
      await renderWeightAnalyticsSection();
      toast(`Zapisano wagę: ${round1(kg).toFixed(1)} kg (${dateIso})`);
    } catch (err) {
      showWeightModalError(err.message || "Nie udało się zapisać wagi.");
    } finally {
      proState.savingWeight = false;
      $("btnWeightModalSave").disabled = false;
    }
  }

  async function deleteWeightFromModal() {
    const dateIso = $("weightModalDate").value;
    if (!dateIso) return;
    if (!confirm(`Usunąć pomiar wagi z dnia ${dateIso}?`)) return;
    await CaloDB.deleteWeight(dateIso);
    closeWeightModal();
    await updateTodayWeightPill();
    await renderWeightAnalyticsSection();
    toast("Usunięto pomiar wagi");
  }

  // =========================================================
  // C. WEIGHT & CALORIES CORRELATION TRACKER (HISTORY TAB)
  // =========================================================
  async function renderWeightAnalyticsSection() {
    const data = await CaloDB.getWeightAnalytics(proState.weightDays);
    const s = data.summary;

    document.querySelectorAll(".weight-range-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.days) === proState.weightDays);
    });

    if (!$("histWeightDate").value) {
      $("histWeightDate").value = CaloDB.getLocalTodayIso();
    }

    const latestTxt = s.latest_weight !== null ? `${s.latest_weight.toFixed(1)} kg` : "—";
    const ma7Txt = s.current_ma7 !== null ? `${s.current_ma7.toFixed(1)} kg` : "—";

    let deltaTxt = "—";
    let deltaColor = "var(--muted)";
    if (s.weekly_delta_ma7 !== null) {
      const sign = s.weekly_delta_ma7 > 0 ? "+" : "";
      deltaTxt = `${sign}${s.weekly_delta_ma7.toFixed(1)} kg`;
      deltaColor = s.weekly_delta_ma7 < 0 ? "var(--primary)" : s.weekly_delta_ma7 > 0 ? "var(--fat)" : "var(--cyan)";
    }

    const avgKcalTxt = s.avg_kcal_period > 0 ? `${s.avg_kcal_period} kcal` : "—";

    $("weightKpiGrid").innerHTML = `
      <div class="avg-tile">
        <strong>${latestTxt}</strong>
        <small>${s.latest_date ? `Waga (${s.latest_date.slice(5)})` : "Ostatnia waga"}</small>
      </div>
      <div class="avg-tile">
        <strong style="color:var(--cyan)">${ma7Txt}</strong>
        <small>Średnia 7-dniowa</small>
      </div>
      <div class="avg-tile">
        <strong style="color:${deltaColor}">${deltaTxt}</strong>
        <small>Trend (7d vs -7d)</small>
      </div>
      <div class="avg-tile">
        <strong style="color:var(--primary)">${avgKcalTxt}</strong>
        <small>Śr. kcal (${proState.weightDays}d)</small>
      </div>
    `;

    renderWeightCalorieChart(data);
    renderRecentWeightsList(data.recent_weights);
  }

  function renderWeightCalorieChart(data) {
    const box = $("weightCalorieChart");
    const tl = data.timeline;
    const weightValues = [];
    tl.forEach((p) => {
      if (p.weight_kg !== null) weightValues.push(p.weight_kg);
      if (p.ma7_kg !== null) weightValues.push(p.ma7_kg);
    });

    if (!weightValues.length) {
      box.innerHTML = `
        <div class="empty-state" style="padding:22px 14px;">
          Brak zapisanych pomiarów wagi z ostatnich ${data.days} dni.<br/>
          Wpisz dzisiejszą wagę powyżej (np. rano na czczo), aby uruchomić wykres <strong>7-dniowej średniej kroczącej</strong> zestawionej ze <strong>średnią kalorycznością</strong>.
        </div>`;
      return;
    }

    const w = 640;
    const h = 230;
    const padL = 44;
    const padR = 46;
    const padT = 22;
    const padB = 30;
    const chartW = w - padL - padR;
    const chartH = h - padT - padB;

    let minW = Math.min(...weightValues);
    let maxW = Math.max(...weightValues);
    if (maxW - minW < 1.2) {
      const mid = (minW + maxW) / 2;
      minW = mid - 0.8;
      maxW = mid + 0.8;
    } else {
      const margin = (maxW - minW) * 0.18;
      minW -= margin;
      maxW += margin;
    }
    const spanW = Math.max(0.5, maxW - minW);

    const settings = window.CaloApp ? window.CaloApp.getSettings() : CaloDB.DEFAULT_SETTINGS;
    const goalKcal = Math.max(1200, Number(settings.daily_kcal) || 2200);
    const maxKcal = Math.max(goalKcal * 1.25, ...tl.map((p) => p.kcal || 0), 1000);

    const n = tl.length;
    const stepX = n > 1 ? chartW / (n - 1) : chartW;
    const xAt = (idx) => padL + (n > 1 ? idx * stepX : chartW / 2);
    const yWeight = (kg) => padT + chartH * (1 - (kg - minW) / spanW);
    const yKcal = (kcal) => padT + chartH * (1 - kcal / maxKcal);

    let gridSvg = "";
    const wTicks = [minW, (minW + maxW) / 2, maxW];
    wTicks.forEach((val) => {
      const y = yWeight(val);
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}"
              stroke="#1f293d" stroke-width="1" />
        <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">
          ${val.toFixed(1)}
        </text>`;
    });

    [0, Math.round(maxKcal / 2), Math.round(maxKcal)].forEach((kv) => {
      const y = yKcal(kv);
      gridSvg += `
        <text x="${w - padR + 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="start" fill="#64748b" font-size="9.5">
          ${kv}
        </text>`;
    });

    const barW = Math.max(5, Math.min(20, (chartW / n) * 0.56));
    let barsSvg = "";
    tl.forEach((p, idx) => {
      if (p.kcal > 0) {
        const cx = xAt(idx);
        const yTop = yKcal(p.kcal);
        const bh = padT + chartH - yTop;
        barsSvg += `
          <rect x="${(cx - barW / 2).toFixed(1)}" y="${yTop.toFixed(1)}"
                width="${barW.toFixed(1)}" height="${Math.max(2, bh).toFixed(1)}"
                rx="3" fill="rgba(34, 197, 94, 0.22)">
            <title>${p.date}: ${Math.round(p.kcal)} kcal (śr. 7d: ${p.avg7_kcal} kcal)${p.weight_kg !== null ? ` • Waga: ${p.weight_kg} kg` : ""}${p.ma7_kg !== null ? ` • Śr. 7d wagi: ${p.ma7_kg} kg` : ""}</title>
          </rect>`;
      }
    });

    let avgKcalLineSvg = "";
    if (data.summary.avg_kcal_period > 0) {
      const yAvg = yKcal(data.summary.avg_kcal_period);
      avgKcalLineSvg = `
        <line x1="${padL}" y1="${yAvg.toFixed(1)}" x2="${w - padR}" y2="${yAvg.toFixed(1)}"
              stroke="#22c55e" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.75" />
        <text x="${w - padR - 4}" y="${(yAvg - 4).toFixed(1)}" text-anchor="end" fill="#86efac" font-size="9.5">
          Śr. ${data.summary.avg_kcal_period} kcal
        </text>`;
    }

    const maPoints = [];
    tl.forEach((p, idx) => {
      if (p.ma7_kg !== null) {
        maPoints.push(`${xAt(idx).toFixed(1)},${yWeight(p.ma7_kg).toFixed(1)}`);
      }
    });
    const maPathSvg =
      maPoints.length >= 2
        ? `<polyline points="${maPoints.join(" ")}" fill="none" stroke="#06b6d4" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />`
        : "";

    const rawPts = [];
    let dotsSvg = "";
    tl.forEach((p, idx) => {
      if (p.weight_kg !== null) {
        const cx = xAt(idx);
        const cy = yWeight(p.weight_kg);
        rawPts.push(`${cx.toFixed(1)},${cy.toFixed(1)}`);
        dotsSvg += `
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2" fill="#f59e0b" stroke="#0b0e14" stroke-width="1.5">
            <title>${p.date}: ${p.weight_kg.toFixed(1)} kg${p.ma7_kg !== null ? ` (Śr. 7d: ${p.ma7_kg.toFixed(1)} kg)` : ""}${p.kcal ? ` • ${Math.round(p.kcal)} kcal` : ""}</title>
          </circle>`;
      }
    });
    const rawLineSvg =
      rawPts.length >= 2
        ? `<polyline points="${rawPts.join(" ")}" fill="none" stroke="rgba(245, 158, 11, 0.45)" stroke-width="1.3" stroke-dasharray="3 3" />`
        : "";

    const labelEvery = n > 18 ? 4 : 2;
    let xLabelsSvg = "";
    tl.forEach((p, idx) => {
      if (idx === 0 || idx === n - 1 || idx % labelEvery === 0) {
        const lbl = `${p.date.slice(8, 10)}.${p.date.slice(5, 7)}`;
        xLabelsSvg += `
          <text x="${xAt(idx).toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#94a3b8" font-size="9.5">
            ${lbl}
          </text>`;
      }
    });

    box.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;min-width:460px;height:auto;display:block;">
        <text x="${padL}" y="12" fill="#94a3b8" font-size="9.5">kg</text>
        <text x="${w - padR}" y="12" text-anchor="end" fill="#64748b" font-size="9.5">kcal</text>
        ${gridSvg}
        ${barsSvg}
        ${avgKcalLineSvg}
        ${rawLineSvg}
        ${maPathSvg}
        ${dotsSvg}
        ${xLabelsSvg}
      </svg>
      <div class="chart-legend">
        <span><i class="lg-line-cyan"></i> Średnia 7-dniowa (kg)</span>
        <span><i class="lg-dot-amber"></i> Pomiar dzienny (kg)</span>
        <span><i class="lg-bar-green"></i> Kalorie dzienne / śr. kcal</span>
      </div>`;
  }

  function renderRecentWeightsList(entries) {
    const box = $("recentWeightsList");
    if (!entries || !entries.length) {
      box.innerHTML = "";
      return;
    }

    box.innerHTML = "";
    entries.slice(0, 7).forEach((w) => {
      const chip = document.createElement("div");
      chip.className = "weight-log-chip";
      chip.innerHTML = `
        <span><strong>${w.weight_kg.toFixed(1)} kg</strong> <small class="muted">${w.date.slice(5)}${w.note ? ` • ${escapeHtml(w.note)}` : ""}</small></span>
        <button type="button" class="ing-del" title="Usuń pomiar">&times;</button>
      `;
      chip.querySelector("button").onclick = async () => {
        if (!confirm(`Usunąć pomiar ${w.weight_kg.toFixed(1)} kg z dnia ${w.date}?`)) return;
        await CaloDB.deleteWeight(w.date);
        await updateTodayWeightPill();
        await renderWeightAnalyticsSection();
        toast("Usunięto pomiar wagi");
      };
      box.appendChild(chip);
    });
  }

  async function saveInlineHistoryWeight() {
    if (proState.savingWeight) return;
    const dateIso = $("histWeightDate").value || CaloDB.getLocalTodayIso();
    const rawKg = String($("histWeightInput").value || "").replace(",", ".");
    const kg = Number(rawKg);
    if (!Number.isFinite(kg) || kg < 20 || kg > 350) {
      toast("Wpisz poprawną wagę w kg (np. 88.5).");
      return;
    }
    proState.savingWeight = true;
    $("btnHistWeightSave").disabled = true;
    try {
      await CaloDB.setWeight(dateIso, kg, "");
      $("histWeightInput").value = "";
      await updateTodayWeightPill();
      await renderWeightAnalyticsSection();
      toast(`Zapisano wagę: ${round1(kg).toFixed(1)} kg (${dateIso})`);
    } finally {
      proState.savingWeight = false;
      $("btnHistWeightSave").disabled = false;
    }
  }

  // =========================================================
  // D. ASYSTENT "DOMKNIJ MAKRO" (GEMINI AI + GOOGLE SEARCH GROUNDING)
  // =========================================================
  function showMacroError(msg) {
    const box = $("macroCloserError");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function showMacroInfo(msg) {
    const box = $("macroCloserInfo");
    if (!msg) {
      box.textContent = "";
      box.classList.add("hidden");
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function getRemainingBudget() {
    const settings = window.CaloApp ? window.CaloApp.getSettings() : CaloDB.DEFAULT_SETTINGS;
    const dayData = window.CaloApp ? window.CaloApp.getDayData() : null;
    const totals = dayData?.totals || { kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0 };

    const targets = {
      kcal: Number(settings.daily_kcal) || 2200,
      protein_g: Number(settings.daily_protein_g) || 180,
      fat_g: Number(settings.daily_fat_g) || 70,
      carbs_g: Number(settings.daily_carbs_g) || 212,
    };

    return {
      targets,
      consumed: totals,
      remaining: {
        kcal: Math.round(targets.kcal - totals.kcal),
        protein_g: round1(targets.protein_g - totals.protein_g),
        fat_g: round1(targets.fat_g - totals.fat_g),
        carbs_g: round1(targets.carbs_g - totals.carbs_g),
      },
    };
  }

  function openMacroCloserModal() {
    showMacroError("");
    showMacroInfo("");
    const { remaining } = getRemainingBudget();
    const settings = window.CaloApp ? window.CaloApp.getSettings() : CaloDB.DEFAULT_SETTINGS;

    $("mcRemKcal").textContent = `${remaining.kcal} kcal`;
    $("mcRemKcal").style.color = remaining.kcal < 0 ? "var(--danger)" : "var(--primary)";
    $("mcRemP").textContent = `${remaining.protein_g} g`;
    $("mcRemF").textContent = `${remaining.fat_g} g`;
    $("mcRemC").textContent = `${remaining.carbs_g} g`;
    $("mcUseSearchCheck").checked = Boolean(settings.macro_search_grounding);

    $("macroCloserLoading").classList.add("hidden");
    $("macroCloserModal").classList.remove("hidden");
  }

  function closeMacroCloserModal() {
    $("macroCloserModal").classList.add("hidden");
    showMacroError("");
  }

  async function runMacroCloser() {
    showMacroError("");
    showMacroInfo("");

    const settings = window.CaloApp ? window.CaloApp.getSettings() : await CaloDB.getSettings();
    if (!settings.gemini_api_key) {
      showMacroError("Brak klucza Gemini API. Dodaj go najpierw w zakładce Ustawienia.");
      return;
    }

    const { targets, consumed, remaining } = getRemainingBudget();
    const favoriteProducts = await CaloDB.getProducts();
    const useSearchGrounding = $("mcUseSearchCheck").checked;

    const chipNotes = [...proState.selectedChipTags];
    const typedPrefs = $("macroPrefsInput").value.trim();
    const userPrefs = [...chipNotes, typedPrefs].filter(Boolean).join("; ");

    $("macroCloserResults").innerHTML = "";
    $("macroCloserSummary").classList.add("hidden");
    $("macroGroundingBox").classList.add("hidden");
    $("macroCloserLoading").classList.remove("hidden");
    $("macroLoadingText").textContent = useSearchGrounding
      ? `Gemini (${settings.gemini_model}) sprawdza produkty w Google...`
      : `Gemini (${settings.gemini_model}) dobiera 3 posiłki...`;
    $("btnRunMacroCloser").disabled = true;

    try {
      const res = await CaloGemini.suggestMacroMeals({
        apiKey: settings.gemini_api_key,
        modelName: settings.gemini_model,
        autoRetryEnabled: Boolean(settings.auto_retry_enabled),
        fallbackModel: settings.fallback_model,
        useSearchGrounding,
        remaining,
        consumed,
        targets,
        customContext: settings.custom_context,
        favoriteProducts,
        userPrefs,
        onStatus: (msg) => {
          $("macroLoadingText").textContent = msg;
        },
        onRequestSent: (usedModel) => {
          CaloDB.incrementAiUsage(1, usedModel)
            .then(() => window.CaloApp && window.CaloApp.refreshAiUsage())
            .catch(() => {});
        },
      });

      proState.macroSuggestions = res.suggestions;
      const infoParts = [];
      if (res.retried) {
        infoParts.push(
          `Auto-retry: po błędzie (${res.fallback_reason}) na ${res.primary_failed_model} użyto modelu ${res.used_model}.`
        );
      }
      if (res.grounding && res.grounding.fallbackNotice) {
        infoParts.push(res.grounding.fallbackNotice);
      }
      if (infoParts.length) {
        showMacroInfo(infoParts.join(" "));
      }

      if (res.summary) {
        $("macroCloserSummary").textContent = res.summary;
        $("macroCloserSummary").classList.remove("hidden");
      }

      // Grounding badge & sources
      const gBox = $("macroGroundingBox");
      if (res.grounding && res.grounding.used) {
        const srcLinks = (res.grounding.sources || [])
          .map(
            (s) =>
              `<a href="${escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)}</a>`
          )
          .join(" • ");
        gBox.innerHTML = `<strong>🌐 Zweryfikowano w Google Search</strong>${srcLinks ? `<div class="grounding-links">${srcLinks}</div>` : ""}`;
        gBox.classList.remove("hidden");
      } else {
        gBox.classList.add("hidden");
      }

      renderMacroSuggestionCards(res.suggestions);
    } catch (err) {
      showMacroError(err.message || "Nie udało się wygenerować propozycji posiłków.");
    } finally {
      $("macroCloserLoading").classList.add("hidden");
      $("btnRunMacroCloser").disabled = false;
    }
  }

  function renderMacroSuggestionCards(suggestions) {
    const container = $("macroCloserResults");
    container.innerHTML = "";

    suggestions.forEach((meal, idx) => {
      const ingHtml = (meal.ingredients || [])
        .map((i) => {
          const hasThermal = Number(i.cooked_weight_g) > 0 && i.cooked_state_label;
          const rawTag = i.raw_state_label ? `${i.raw_state_label}: ` : "";
          const thermalHtml = hasThermal
            ? `<div class="sug-ing-thermal">⚖️ ${escapeHtml(rawTag)}<strong>${Math.round(i.weight_g)} g</strong> • ${escapeHtml(i.cooked_state_label)}: <strong>~${Math.round(i.cooked_weight_g)} g</strong></div>`
            : "";
          return `
            <li class="sug-ing-item">
              <div class="sug-ing-row-top">
                <span class="sug-ing-name">${escapeHtml(i.name)}</span>
                <span class="sug-ing-vals"><strong>${Math.round(i.weight_g)} g</strong><small class="sug-ing-kcal">${Math.round(i.kcal)} kcal</small></span>
              </div>
              <div class="sug-ing-row-sub">
                <span class="sug-ing-macros">
                  <span class="im-p">B: ${round1(i.protein_g)}g</span>
                  <span class="im-f">T: ${round1(i.fat_g)}g</span>
                  <span class="im-c">W: ${round1(i.carbs_g)}g</span>
                </span>
              </div>
              ${thermalHtml}
            </li>`;
        })
        .join("");

      const card = document.createElement("div");
      card.className = "suggestion-card";
      card.innerHTML = `
        <div class="sug-head">
          <div>
            <span class="sug-num">#${idx + 1} • ⏱ ${meal.prep_time_min} min${meal.totals_recalculated ? " • ∑ przeliczono" : ""}</span>
            <h4>${escapeHtml(meal.meal_name)}</h4>
          </div>
          <span class="meal-kcal">${Math.round(meal.kcal)} kcal</span>
        </div>
        ${meal.why_it_fits ? `<p class="muted">${escapeHtml(meal.why_it_fits)}</p>` : ""}
        <div class="macro-pills">
          <span class="pill pill-p">B: ${round1(meal.protein_g)}g</span>
          <span class="pill pill-f">T: ${round1(meal.fat_g)}g</span>
          <span class="pill pill-c">W: ${round1(meal.carbs_g)}g</span>
        </div>
        ${ingHtml ? `<ul class="sug-ing-list">${ingHtml}</ul>` : ""}
        <div class="sug-actions">
          <button type="button" class="btn-secondary btn-sm" data-act="edit">Edytuj gramy</button>
          <button type="button" class="btn-primary btn-sm" data-act="add">+ Dodaj do dnia</button>
        </div>
      `;

      const addBtn = card.querySelector('[data-act="add"]');
      addBtn.onclick = async () => {
        if (addBtn.disabled) return;
        addBtn.disabled = true;
        try {
          const currentDate = window.CaloApp ? window.CaloApp.getCurrentDate() : CaloDB.getLocalTodayIso();
          await CaloDB.addMeal({
            meal_date: currentDate,
            slot: window.CaloApp ? window.CaloApp.guessDefaultSlot() : "Kolacja",
            meal_name: meal.meal_name,
            total_weight_g: meal.total_weight_g,
            kcal: meal.kcal,
            protein_g: meal.protein_g,
            fat_g: meal.fat_g,
            carbs_g: meal.carbs_g,
            confidence: "wysoka",
            notes: meal.why_it_fits || "Zaproponowane przez Asystenta Domknij makro",
            ingredients: meal.ingredients || [],
            photo_data_url: null,
          });
          closeMacroCloserModal();
          if (window.CaloApp) await window.CaloApp.refreshDay();
          toast(`Dodano „${meal.meal_name}” (${Math.round(meal.kcal)} kcal)`);
        } finally {
          addBtn.disabled = false;
        }
      };

      card.querySelector('[data-act="edit"]').onclick = () => {
        closeMacroCloserModal();
        if (window.CaloApp && typeof window.CaloApp.openAnalysisInReview === "function") {
          window.CaloApp.openAnalysisInReview({
            meal_name: meal.meal_name,
            total_weight_g: meal.total_weight_g,
            kcal: meal.kcal,
            protein_g: meal.protein_g,
            fat_g: meal.fat_g,
            carbs_g: meal.carbs_g,
            confidence: "wysoka",
            notes: meal.why_it_fits || "Propozycja AI (Domknij makro)",
            ingredients: meal.ingredients || [],
            photo_data_url: null,
          });
        }
      };

      container.appendChild(card);
    });
  }

  // =========================================================
  // E. EVENT BINDINGS & LIFECYCLE HOOKS
  // =========================================================
  function bindProEvents() {
    $("btnTodayWeight").onclick = openWeightModal;
    $("btnOpenMacroCloser").onclick = openMacroCloserModal;

    $("weightModalCloseBtn").onclick = closeWeightModal;
    $("weightModalBackdrop").onclick = closeWeightModal;
    $("btnWeightModalSave").onclick = saveWeightFromModal;
    $("btnWeightModalDelete").onclick = deleteWeightFromModal;
    $("weightModalInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") saveWeightFromModal();
    });
    $("weightModalDate").addEventListener("change", async (e) => {
      const d = e.target.value;
      if (!d) return;
      const existing = await CaloDB.getWeight(d);
      if (existing) {
        $("weightModalInput").value = existing.weight_kg;
        $("weightModalNote").value = existing.note || "";
        $("btnWeightModalDelete").classList.remove("hidden");
      } else {
        $("weightModalNote").value = "";
        $("btnWeightModalDelete").classList.add("hidden");
      }
    });

    document.querySelectorAll(".weight-range-btn").forEach((btn) => {
      btn.onclick = () => {
        proState.weightDays = Number(btn.dataset.days) || 14;
        renderWeightAnalyticsSection();
      };
    });
    $("btnHistWeightSave").onclick = saveInlineHistoryWeight;
    $("histWeightInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") saveInlineHistoryWeight();
    });

    $("macroCloserCloseBtn").onclick = closeMacroCloserModal;
    $("macroCloserBackdrop").onclick = closeMacroCloserModal;
    $("btnRunMacroCloser").onclick = runMacroCloser;
    $("macroPrefsInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") runMacroCloser();
    });

    document.querySelectorAll("#macroFilterChips .chip").forEach((chip) => {
      chip.onclick = () => {
        const tag = chip.dataset.tag;
        if (proState.selectedChipTags.has(tag)) {
          proState.selectedChipTags.delete(tag);
          chip.classList.remove("active");
        } else {
          proState.selectedChipTags.add(tag);
          chip.classList.add("active");
        }
      };
    });
  }

  function init() {
    bindProEvents();
  }

  global.CaloPro = {
    init,
    onDayLoaded: (isoDate) => updateTodayWeightPill(isoDate),
    onHistoryOpened: () => renderWeightAnalyticsSection(),
    onBackupImported: async () => {
      await updateTodayWeightPill();
      await renderWeightAnalyticsSection();
    },
  };
})(window);
