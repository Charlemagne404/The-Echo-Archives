const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_SCRIPT_TIMEOUT_MS = 12_000;
let turnstileScriptPromise = null;
let turnstileScriptElement = null;

class RatingVerificationError extends Error {
  constructor(message) {
    super(message);
    this.name = "RatingVerificationError";
  }
}

function setVerificationFailure(widget, generation, message) {
  if (generation !== widget.verificationGeneration) return;
  widget.turnstileToken = "";
  widget.verificationState = "unavailable";
  widget.verificationStatus.textContent = message;
  widget.verificationRetry.hidden = false;
  widget.verificationRetry.disabled = false;
}

function configureRatingVerification(widget, config) {
  if (widget.verificationSetupPromise) return widget.verificationSetupPromise;

  const setupPromise = configureRatingVerificationOnce(widget, config);
  widget.verificationSetupPromise = setupPromise;
  widget.verificationPromise = setupPromise;
  const clearSetupPromise = () => {
    if (widget.verificationSetupPromise === setupPromise) {
      widget.verificationSetupPromise = null;
    }
  };
  void setupPromise.then(clearSetupPromise, clearSetupPromise);
  return setupPromise;
}

async function configureRatingVerificationOnce(widget, config) {
  const generation = (widget.verificationGeneration || 0) + 1;
  widget.verificationGeneration = generation;
  widget.turnstileToken = "";
  widget.verificationState = "loading";
  widget.verification.hidden = false;
  widget.verificationRetry.hidden = true;
  widget.verificationRetry.disabled = true;
  widget.verificationStatus.textContent = "Loading the listener check…";

  if (widget.turnstileWidgetId !== null && globalThis.turnstile?.remove) {
    try {
      globalThis.turnstile.remove(widget.turnstileWidgetId);
    } catch (_error) {
      // Removing an expired widget is best-effort; the slot is cleared below.
    }
  }
  widget.turnstileWidgetId = null;
  widget.verificationSlot.replaceChildren();

  try {
    if (!config?.turnstile?.siteKey) {
      throw new Error("Rating verification is not configured.");
    }

    await loadTurnstileScript();
    if (generation !== widget.verificationGeneration) return false;
    if (!globalThis.turnstile?.render) {
      throw new Error("Rating verification could not load.");
    }

    widget.turnstileWidgetId = globalThis.turnstile.render(widget.verificationSlot, {
      sitekey: config.turnstile.siteKey,
      theme: "dark",
      callback(token) {
        if (generation !== widget.verificationGeneration) return;
        widget.turnstileToken = typeof token === "string" ? token : "";
        widget.verificationState = widget.turnstileToken ? "verified" : "unavailable";
        widget.verificationStatus.textContent = widget.turnstileToken
          ? "Rating check complete."
          : "The listener check did not return a token. Retry it before saving.";
        widget.verificationRetry.hidden = Boolean(widget.turnstileToken);
        widget.verificationRetry.disabled = false;
      },
      "expired-callback"() {
        if (generation !== widget.verificationGeneration) return;
        widget.turnstileToken = "";
        widget.verificationState = "expired";
        widget.verificationStatus.textContent = "Rating check expired. Retry the listener check before saving.";
        widget.verificationRetry.hidden = false;
        widget.verificationRetry.disabled = false;
      },
      "error-callback"() {
        setVerificationFailure(
          widget,
          generation,
          "The listener check could not load. Check your connection and retry.",
        );
      },
    });
    widget.verificationRetry.disabled = false;
    return true;
  } catch (_error) {
    setVerificationFailure(
      widget,
      generation,
      "The listener check is unavailable. Check your connection and retry.",
    );
    return false;
  }
}

function loadTurnstileScript() {
  if (globalThis.turnstile?.render) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  const script = document.createElement("script");
  script.src = TURNSTILE_SCRIPT_URL;
  script.async = true;
  script.defer = true;
  turnstileScriptElement = script;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    let timeoutId = 0;
    let settled = false;

    const cleanup = () => {
      if (timeoutId) window.clearTimeout(timeoutId);
      script.removeEventListener("load", handleLoad);
      script.removeEventListener("error", handleError);
    };

    const finish = (error = null) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const handleLoad = () => {
      if (!globalThis.turnstile?.render) {
        finish(new Error("Rating verification loaded without its render API."));
        return;
      }
      finish();
    };
    const handleError = () => finish(new Error("Rating verification script failed to load."));

    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    timeoutId = window.setTimeout(
      () => finish(new Error("Rating verification script timed out.")),
      TURNSTILE_SCRIPT_TIMEOUT_MS,
    );
    document.head.appendChild(script);
  }).catch((error) => {
    script.remove();
    if (turnstileScriptElement === script) {
      turnstileScriptElement = null;
      turnstileScriptPromise = null;
    }
    throw error;
  });

  return turnstileScriptPromise;
}

async function getRatingVerificationToken(widget) {
  await widget.verificationPromise;

  if (!widget.turnstileEnabled) return "";
  if (widget.turnstileToken) return widget.turnstileToken;

  const message = widget.verificationState === "expired"
    ? "Rating check expired. Retry the listener check before saving."
    : widget.verificationState === "unavailable"
      ? "Rating verification is unavailable. Retry the listener check before saving."
      : "Complete the listener check before saving a rating.";
  throw new RatingVerificationError(message);
}

function resetRatingVerification(widget) {
  if (!widget.turnstileEnabled) return;

  widget.turnstileToken = "";
  widget.verificationState = "pending";
  widget.verificationRetry.hidden = true;
  widget.verificationRetry.disabled = true;
  if (widget.turnstileWidgetId !== null && globalThis.turnstile?.reset) {
    try {
      globalThis.turnstile.reset(widget.turnstileWidgetId);
    } catch (_error) {
      setVerificationFailure(
        widget,
        widget.verificationGeneration,
        "The listener check needs to be refreshed before another rating can be saved.",
      );
      return;
    }
  }
  widget.verificationStatus.textContent = "Complete the listener check before saving a rating.";
}

export {
  RatingVerificationError,
  configureRatingVerification,
  getRatingVerificationToken,
  loadTurnstileScript,
  resetRatingVerification,
};
