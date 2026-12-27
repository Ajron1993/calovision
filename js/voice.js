(function (global) {
  "use strict";

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  let recognition = null;
  let isListening = false;

  function isSupported() {
    return Boolean(SpeechRec);
  }

  function stop() {
    isListening = false;
    if (recognition) {
      const r = recognition;
      recognition = null;
      try {
        r.stop();
      } catch {}
    }
  }

  /**
   * Uruchamia polskie dyktowanie głosowe (pl-PL).
   */
  function start({ onStart, onInterim, onResult, onEnd, onError }) {
    if (!SpeechRec) {
      if (typeof onError === "function") {
        onError("Twoja przeglądarka nie obsługuje dyktowania głosowego (użyj Chrome na Androidzie / PC).");
      }
      return false;
    }

    stop();

    const rec = new SpeechRec();
    rec.lang = "pl-PL";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalTranscript = "";
    recognition = rec;
    isListening = true;

    rec.onstart = () => {
      if (typeof onStart === "function") onStart();
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          finalTranscript += (finalTranscript ? " " : "") + txt.trim();
        } else {
          interim += txt;
        }
      }
      if (typeof onInterim === "function") {
        onInterim((finalTranscript + (interim ? " " + interim : "")).trim());
      }
    };

    rec.onerror = (event) => {
      const code = event?.error || "unknown";
      let msg = "Błąd rozpoznawania mowy.";
      if (code === "not-allowed" || code === "service-not-allowed") {
        msg = "Brak zgody na mikrofon. Zezwól stronie na dostęp do mikrofonu w ustawieniach przeglądarki.";
      } else if (code === "no-speech") {
        msg = "Nie wykryto mowy. Spróbuj powiedzieć głośniej i bliżej mikrofonu.";
      } else if (code === "network") {
        msg = "Brak połączenia z usługą rozpoznawania mowy.";
      } else if (code === "aborted") {
        msg = "";
      }
      isListening = false;
      recognition = null;
      if (msg && typeof onError === "function") onError(msg);
      if (typeof onEnd === "function") onEnd(finalTranscript.trim());
    };

    rec.onend = () => {
      const wasActive = isListening;
      isListening = false;
      recognition = null;
      const cleaned = finalTranscript.trim();
      if (cleaned && typeof onResult === "function") {
        onResult(cleaned);
      }
      if (typeof onEnd === "function") {
        onEnd(cleaned, wasActive);
      }
    };

    try {
      rec.start();
      return true;
    } catch (err) {
      isListening = false;
      recognition = null;
      if (typeof onError === "function") {
        onError("Nie udało się uruchomić mikrofonu: " + (err.message || err));
      }
      return false;
    }
  }

  function listening() {
    return isListening;
  }

  global.CaloVoice = {
    isSupported,
    listening,
    start,
    stop,
  };
})(window);
