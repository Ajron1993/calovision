(function (global) {
  "use strict";

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Nie udało się odczytać pliku zdjęcia."));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Wybrany plik nie jest poprawnym obrazem."));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function loadImageFromDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Nie udało się wczytać zapisanego zdjęcia."));
      img.src = dataUrl;
    });
  }

  function resizeToJpegDataUrl(img, maxDim, quality) {
    let { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) {
      w = img.width || 800;
      h = img.height || 600;
    }
    if (w > maxDim || h > maxDim) {
      const ratio = Math.min(maxDim / w, maxDim / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  }

  function dataUrlToBase64(dataUrl) {
    if (!dataUrl || typeof dataUrl !== "string") return null;
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;
    return dataUrl.slice(commaIdx + 1);
  }

  /**
   * Przetwarza plik zdjęcia z aparatu/galerii:
   * - aiBase64: lekki JPEG (max 1024px, q=0.82) do szybkiej wysyłki do Gemini API
   * - thumbDataUrl: miniatura (max 480px, q=0.72, ok. 25-55 KB) do zapisu w IndexedDB
   */
  async function processMealFile(file) {
    const img = await loadImageFromFile(file);
    const aiDataUrl = resizeToJpegDataUrl(img, 1024, 0.82);
    const thumbDataUrl = resizeToJpegDataUrl(img, 480, 0.72);
    return {
      aiBase64: dataUrlToBase64(aiDataUrl),
      mimeType: "image/jpeg",
      thumbDataUrl,
    };
  }

  async function dataUrlToAiBase64(dataUrl) {
    if (!dataUrl) return null;
    const img = await loadImageFromDataUrl(dataUrl);
    const aiDataUrl = resizeToJpegDataUrl(img, 1024, 0.82);
    return dataUrlToBase64(aiDataUrl);
  }

  global.CaloImage = {
    processMealFile,
    dataUrlToAiBase64,
    dataUrlToBase64,
  };
})(window);
