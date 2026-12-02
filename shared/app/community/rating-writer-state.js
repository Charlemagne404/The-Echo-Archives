import { fetchCommunityConfig } from "./api.js";
import { configureRatingVerification } from "./turnstile.js";

export function configureCommunityWriter(widget, config) {
  widget.writesEnabled = Boolean(config?.ratings?.writeEnabled);

  if (!widget.writesEnabled) {
    setCommunityWidgetReadOnly(widget);
    return;
  }

  widget.ratingMode = "enabled";
  widget.ratingButtons.forEach((button) => { button.disabled = false; });
  widget.clearButton.hidden = !widget.lastSummary?.myRating;
  widget.clearButton.disabled = false;
  widget.ratingHint.textContent = "Choose a score to save it.";
  widget.ratingHint.hidden = Boolean(widget.lastSummary?.myRating);

  if (config?.turnstile?.enabled) {
    widget.turnstileEnabled = true;
    widget.verification.hidden = false;
    widget.verificationPromise = configureRatingVerification(widget, config);
    return;
  }

  widget.turnstileEnabled = false;
  widget.verification.hidden = true;
  widget.verificationRetry.hidden = true;
  widget.verificationRetry.disabled = true;
  widget.verificationStatus.textContent = "";
  widget.verificationPromise = Promise.resolve();
}

export async function loadRatingConfiguration(widget, isCurrent = () => true) {
  try {
    const config = await fetchCommunityConfig();
    if (widget.root.isConnected && isCurrent()) configureCommunityWriter(widget, config);
  } catch (_error) {
    if (widget.root.isConnected && isCurrent()) setRatingConfigurationUnavailable(widget);
  }
}

export function setRatingConfigurationUnavailable(widget) {
  widget.writesEnabled = false;
  widget.ratingMode = "unavailable";
  widget.turnstileEnabled = true;
  widget.ratingButtons.forEach((button) => { button.disabled = true; });
  widget.clearButton.hidden = true;
  widget.clearButton.disabled = true;
  widget.ratingHint.hidden = false;
  widget.ratingHint.textContent = "Published ratings remain visible; rating submissions are temporarily unavailable.";
  widget.verification.hidden = false;
  widget.verificationState = "unavailable";
  widget.verificationStatus.textContent = "Could not check rating verification. Retry when your connection is available.";
  widget.verificationRetry.hidden = false;
  widget.verificationRetry.disabled = false;
}

export async function retryRatingConfiguration(widget) {
  widget.verificationRetry.disabled = true;
  widget.verificationRetry.hidden = true;
  widget.verificationStatus.textContent = "Checking rating verification…";
  await loadRatingConfiguration(widget);
}

function setCommunityWidgetReadOnly(widget) {
  widget.writesEnabled = false;
  widget.ratingMode = "read-only";
  widget.turnstileEnabled = false;
  widget.verification.hidden = true;
  widget.verificationRetry.hidden = true;
  widget.verificationRetry.disabled = true;
  widget.ratingHint.textContent = "Public ratings are visible; new rating submissions are not enabled on this deployment.";
  widget.ratingHint.hidden = false;
  widget.ratingButtons.forEach((button) => {
    button.disabled = true;
  });
  widget.clearButton.hidden = true;
  widget.clearButton.disabled = true;
}
