(function (global) {
  "use strict";

  const EAN_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"];
  const OFF_FIELDS =
    "code,product_name,product_name_pl,brands,quantity,serving_size,serving_quantity,nutriments,image_front_small_url";
  const HTML5_QRCODE_CDN = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";

  let activeStream = null;
  let rafId = null;
  let fallbackScanner = null;
  let scanning = false;
  let torchOn = false;
  let lastDetectTs = 0;

  function round1(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 10) / 10;
  }

  function cleanBarcode(raw) {
    return String(raw || "").replace(/[^0-9A-Za-z]/g, "").trim();
  }

  function parseQuantityGrams(quantityStr, servingQty) {
    const raw = String(quantityStr || "").replace(",", ".").trim();
    const m = raw.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i);
    if (m) {
      let val = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (unit === "kg" || unit === "l") val *= 1000;
      if (Number.isFinite(val) && val > 0 && val <= 5000) {
        return Math.round(val);
      }
    }
    const srv = Number(servingQty);
    if (Number.isFinite(srv) && srv > 0 && srv <= 2000) {
      return Math.round(srv);
    }
    return 100;
  }

  function extractNutriment(nutriments, keys) {
    if (!nutriments || typeof nutriments !== "object") return null;
    for (const k of keys) {
      const v = Number(nutriments[k]);
      if (Number.isFinite(v) && v >= 0) return v;
    }
    return null;
  }

  async function fetchOffEndpoint(host, ean, timeoutMs = 12000) {
    const url = `https://${host}/api/v2/product/${encodeURIComponent(ean)}.json?fields=${encodeURIComponent(OFF_FIELDS)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || data.status !== 1 || !data.product) return null;
      return data.product;
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  /**
   * Pobiera dane produktu z darmowego Open Food Facts (0 zużycia Gemini API).
   */
  async function lookupOpenFoodFacts(rawCode) {
    const ean = cleanBarcode(rawCode);
    if (!ean || ean.length < 6) {
      throw new Error("Kod kreskowy powinien mieć co najmniej 6 cyfr.");
    }

    let prod = await fetchOffEndpoint("world.openfoodfacts.org", ean, 12000);
    if (!prod) {
      prod = await fetchOffEndpoint("pl.openfoodfacts.org", ean, 10000);
    }
    if (!prod) {
      return null;
    }

    const n = prod.nutriments || {};
    let kcal100 = extractNutriment(n, ["energy-kcal_100g", "energy-kcal_value", "energy-kcal"]);
    if (kcal100 === null) {
      const kj100 = extractNutriment(n, ["energy-kj_100g", "energy_100g"]);
      if (kj100 !== null) {
        kcal100 = kj100 / 4.184;
      }
    }

    const protein100 = extractNutriment(n, ["proteins_100g", "proteins_value", "proteins"]) ?? 0;
    const fat100 = extractNutriment(n, ["fat_100g", "fat_value", "fat"]) ?? 0;
    const carbs100 = extractNutriment(n, ["carbohydrates_100g", "carbohydrates_value", "carbohydrates"]) ?? 0;

    if (kcal100 === null) {
      kcal100 = protein100 * 4 + fat100 * 9 + carbs100 * 4;
    }

    const name = String(prod.product_name_pl || prod.product_name || "").trim() || `Produkt ${ean}`;
    const brand = String(prod.brands || "").split(",")[0].trim();
    const packageGrams = parseQuantityGrams(prod.quantity, prod.serving_quantity);
    const servingGrams = Number(prod.serving_quantity) > 0 ? Math.round(Number(prod.serving_quantity)) : 0;

    return {
      source: "openfoodfacts",
      barcode: ean,
      name,
      brand,
      quantity_label: String(prod.quantity || "").trim(),
      serving_label: String(prod.serving_size || "").trim(),
      package_g: packageGrams,
      serving_g: servingGrams,
      unit_type: "g",
      unit_label: "g",
      unit_weight_g: 100,
      default_amount: packageGrams <= 400 ? packageGrams : 100,
      kcal: round1(kcal100),
      protein_g: round1(protein100),
      fat_g: round1(fat100),
      carbs_g: round1(carbs100),
      image_url: prod.image_front_small_url || null,
    };
  }

  async function hasNativeBarcodeDetector() {
    if (!("BarcodeDetector" in window)) return false;
    try {
      if (typeof window.BarcodeDetector.getSupportedFormats === "function") {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        return formats.includes("ean_13") || formats.includes("ean_8");
      }
      return true;
    } catch {
      return false;
    }
  }

  function loadFallbackScript() {
    if (window.Html5Qrcode) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${HTML5_QRCODE_CDN}"]`);
      if (existing) {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", () => reject(new Error("Nie udało się pobrać modułu skanera.")));
        return;
      }
      const s = document.createElement("script");
      s.src = HTML5_QRCODE_CDN;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Brak internetu do pobrania zapasowego skanera (wpisz kod EAN ręcznie)."));
      document.head.appendChild(s);
    });
  }

  async function startCameraScanner({ videoEl, fallbackContainerId, onDetected, onStatus, onTorchSupport }) {
    await stopCameraScanner();
    scanning = true;
    torchOn = false;

    const emitStatus = (msg) => typeof onStatus === "function" && onStatus(msg);
    const emitTorch = (supported, active) =>
      typeof onTorchSupport === "function" && onTorchSupport(supported, active);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      scanning = false;
      throw new Error("Ta przeglądarka nie udostępnia aparatu na żywo. Wpisz kod EAN ręcznie poniżej.");
    }

    const nativeSupported = await hasNativeBarcodeDetector();

    if (nativeSupported) {
      emitStatus("Uruchamianie aparatu...");
      const detector = new window.BarcodeDetector({ formats: EAN_FORMATS });
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (!scanning) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      activeStream = stream;
      videoEl.srcObject = stream;
      videoEl.classList.remove("hidden");
      await videoEl.play();

      // Check torch capability
      const track = stream.getVideoTracks()[0];
      const caps = track && typeof track.getCapabilities === "function" ? track.getCapabilities() : {};
      emitTorch(Boolean(caps && caps.torch), false);

      emitStatus("Nakieruj aparat na kod kreskowy (EAN)...");

      const scanLoop = async (ts) => {
        if (!scanning) return;
        if (ts - lastDetectTs >= 180 && videoEl.readyState >= 2) {
          lastDetectTs = ts;
          try {
            const barcodes = await detector.detect(videoEl);
            if (barcodes && barcodes.length > 0) {
              const code = cleanBarcode(barcodes[0].rawValue);
              if (code && code.length >= 6) {
                if (navigator.vibrate) navigator.vibrate(45);
                await stopCameraScanner();
                onDetected(code);
                return;
              }
            }
          } catch {
            // Ignore transient frame decode errors
          }
        }
        rafId = requestAnimationFrame(scanLoop);
      };
      rafId = requestAnimationFrame(scanLoop);
      return;
    }

    // Fallback for browsers without native BarcodeDetector (e.g., iOS Safari / Firefox)
    emitTorch(false, false);
    emitStatus("Ładowanie zapasowego skanera dla tej przeglądarki...");
    await loadFallbackScript();
    if (!scanning) return;

    videoEl.classList.add("hidden");
    const containerEl = document.getElementById(fallbackContainerId);
    if (containerEl) containerEl.classList.remove("hidden");

    const html5Qr = new window.Html5Qrcode(fallbackContainerId);
    fallbackScanner = html5Qr;
    emitStatus("Nakieruj aparat na kod kreskowy (EAN)...");

    await html5Qr.start(
      { facingMode: "environment" },
      {
        fps: 8,
        qrbox: { width: 250, height: 120 },
      },
      async (decodedText) => {
        const code = cleanBarcode(decodedText);
        if (code && code.length >= 6) {
          if (navigator.vibrate) navigator.vibrate(45);
          await stopCameraScanner();
          onDetected(code);
        }
      },
      () => {}
    );
  }

  async function toggleTorch() {
    if (!activeStream) return false;
    const track = activeStream.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== "function") return false;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: nextState }] });
      torchOn = nextState;
      return torchOn;
    } catch {
      return false;
    }
  }

  async function stopCameraScanner() {
    scanning = false;
    torchOn = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (activeStream) {
      activeStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      activeStream = null;
    }
    if (fallbackScanner) {
      const sc = fallbackScanner;
      fallbackScanner = null;
      try {
        await sc.stop();
      } catch {}
      try {
        sc.clear();
      } catch {}
    }
  }

  global.CaloBarcode = {
    cleanBarcode,
    lookupOpenFoodFacts,
    startCameraScanner,
    stopCameraScanner,
    toggleTorch,
    _parseQuantityGrams: parseQuantityGrams,
  };
})(window);
