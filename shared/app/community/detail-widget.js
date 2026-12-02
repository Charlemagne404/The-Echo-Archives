import {
  clearCommunityRating,
  fetchRatingSummaries,
  getExistingCommunityProfileId,
  submitCommunityRating,
} from "./api.js";
import {
  getRatingVerificationToken,
  RatingVerificationError,
  resetRatingVerification,
} from "./turnstile.js";
import {
  loadRatingConfiguration,
  retryRatingConfiguration,
} from "./rating-writer-state.js";
import { setCommunityWidgetUnavailable, syncDetailRatingWidget } from "./detail-summary.js";
import { playRatingConfirmation, prepareRollingTextNode } from "./detail-motion.js";
import { formatDetailCommunitySummary, normalizeCommunitySummary } from "./formatters.js";

function buildCommunityWidgetId(podcastId, suffix) {
  return `community-${String(podcastId || "show").replace(/[^a-zA-Z0-9_-]+/g, "-")}-${suffix}`;
}

export async function initializeDetailRatingPage(show) {
  const detailRoot = document.querySelector(".podcast-detail");
  if (!detailRoot || !show?.id) {
    return;
  }
  if (detailRoot.querySelector(".community-review-panel")) return;

  const widget = mountDetailRatingWidget(detailRoot, { podcastId: show.id });
  setRatingAnnouncement(widget, "Loading community ratings…");
  const requestId = beginSummaryRequest(widget);
  const profileId = getExistingCommunityProfileId();
  const configTask = loadRatingConfiguration(widget, () => isActiveSummaryRequest(widget, requestId));
  const summaryTask = fetchRatingSummaries([show.id], profileId)
    .then((summaries) => {
      if (isActiveSummaryRequest(widget, requestId)) {
        const summary = summaries[show.id];
        syncDetailRatingWidget(widget, summary);
        announceRatingResult(widget, "Community ratings loaded.", summary);
      }
    })
    .catch(() => {
      if (isActiveSummaryRequest(widget, requestId)) setCommunityWidgetUnavailable(widget);
    });
  await Promise.all([configTask, summaryTask]);
}

function mountDetailRatingWidget(detailRoot, podcast) {
  const section = document.createElement("section");
  section.className = "detail-section community-review-panel";
  section.dataset.podcastId = podcast.podcastId;
  section.setAttribute("aria-labelledby", buildCommunityWidgetId(podcast.podcastId, "title"));

  const kicker = document.createElement("p");
  kicker.className = "community-review-kicker";
  kicker.textContent = "Community Rating";

  const title = document.createElement("h2");
  title.id = buildCommunityWidgetId(podcast.podcastId, "title");
  title.textContent = "Quick listener ratings";

  const heading = document.createElement("div");
  heading.className = "community-review-heading";
  heading.append(kicker, title);

  const metricRow = document.createElement("div");
  metricRow.className = "community-review-metric";

  const metricValue = document.createElement("strong");
  metricValue.className = "community-review-metric-value";
  metricValue.textContent = "";

  const metricCount = document.createElement("span");
  metricCount.className = "community-review-metric-count";
  metricCount.textContent = "";
  metricCount.hidden = true;

  metricRow.append(metricValue, metricCount);

  const summary = document.createElement("p");
  summary.className = "community-review-summary";
  summary.textContent = "Loading community ratings…";

  const status = document.createElement("p");
  status.className = "community-review-announcement";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");

  const buttons = document.createElement("div");
  buttons.className = "community-review-buttons";
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", "Rate this show from 1 to 10");

  const distribution = document.createElement("div");
  distribution.className = "community-review-distribution";
  distribution.hidden = true;
  distribution.setAttribute("role", "list");
  distribution.setAttribute("aria-label", "Community rating distribution");

  const verification = document.createElement("div");
  verification.className = "community-turnstile-shell";
  verification.hidden = true;

  const verificationSlot = document.createElement("div");
  verificationSlot.className = "community-turnstile-slot";

  const verificationStatus = document.createElement("p");
  verificationStatus.className = "community-turnstile-status";
  verificationStatus.setAttribute("aria-live", "polite");

  const verificationRetry = document.createElement("button");
  verificationRetry.type = "button";
  verificationRetry.className = "community-turnstile-retry";
  verificationRetry.textContent = "Retry rating check";
  verificationRetry.hidden = true;

  verification.append(verificationSlot, verificationStatus, verificationRetry);

  const body = document.createElement("div");
  body.className = "community-review-body";
  body.id = buildCommunityWidgetId(podcast.podcastId, "body");
  body.dataset.state = "open";

  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "community-review-clear";
  clearButton.textContent = "Clear your rating";
  clearButton.hidden = true;
  clearButton.disabled = true;

  const ratingHint = document.createElement("p");
  ratingHint.className = "community-review-hint";
  ratingHint.textContent = "Choose a score to save it.";
  ratingHint.hidden = true;

  const utility = document.createElement("div");
  utility.className = "community-review-utility";
  utility.append(ratingHint, clearButton);

  const ratingButtons = [];
  const widget = {
    root: section,
    summary,
    status,
    clearButton,
    ratingHint,
    ratingButtons,
    distribution,
    metricValue,
    metricCount,
    body,
    verification,
    verificationSlot,
    verificationStatus,
    verificationRetry,
    verificationPromise: Promise.resolve(),
    verificationSetupPromise: null,
    verificationGeneration: 0,
    verificationState: "checking",
    ratingMode: "checking",
    writesEnabled: false,
    turnstileEnabled: false,
    turnstileToken: "",
    turnstileWidgetId: null,
    lastSummary: null,
    summaryRequestId: 0,
    hasHydratedSummary: false,
  };

  prepareRollingTextNode(metricValue);
  prepareRollingTextNode(metricCount);
  verificationRetry.addEventListener("click", () => {
    if (verificationRetry.disabled) return;
    void retryRatingConfiguration(widget);
  });

  for (let rating = 1; rating <= 10; rating += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "community-review-button";
    button.textContent = String(rating);
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", `Rate ${rating} out of 10`);
    button.disabled = true;
    button.addEventListener("click", async () => {
      if (!widget.writesEnabled) {
        return;
      }

      const requestId = beginSummaryRequest(widget);
      setDetailWidgetBusy(widget, true);
      setRatingAnnouncement(widget, "Saving your rating…");
      let shouldResetVerification = false;
      try {
        const turnstileToken = await getRatingVerificationToken(widget);
        shouldResetVerification = true;
        const result = await submitCommunityRating(podcast.podcastId, rating, turnstileToken);
        if (isActiveSummaryRequest(widget, requestId)) {
          syncDetailRatingWidget(widget, result.summary);
          announceRatingResult(widget, "Your rating was saved.", result.summary);
          playRatingConfirmation(widget, rating);
        }
      } catch (error) {
        if (error instanceof RatingVerificationError) {
          setRatingAnnouncement(widget, "Your rating was not saved. Complete the listener check to continue.");
        } else if (isActiveSummaryRequest(widget, requestId)) {
          widget.summary.textContent = "Saving your rating failed.";
          setRatingAnnouncement(widget, "Saving your rating failed.");
        }
      } finally {
        if (shouldResetVerification) resetRatingVerification(widget);
        setDetailWidgetBusy(widget, false);
      }
    });
    ratingButtons.push(button);
    buttons.appendChild(button);
  }

  clearButton.addEventListener("click", async () => {
    if (!widget.writesEnabled) {
      return;
    }

    const requestId = beginSummaryRequest(widget);
    setDetailWidgetBusy(widget, true);
    setRatingAnnouncement(widget, "Removing your rating…");
    let shouldResetVerification = false;
    try {
      const turnstileToken = await getRatingVerificationToken(widget);
      shouldResetVerification = true;
      const result = await clearCommunityRating(podcast.podcastId, turnstileToken);
      if (isActiveSummaryRequest(widget, requestId)) {
        syncDetailRatingWidget(widget, result.summary);
        announceRatingResult(widget, "Your rating was removed.", result.summary);
      }
    } catch (error) {
      if (error instanceof RatingVerificationError) {
        setRatingAnnouncement(widget, "Your rating was not removed. Complete the listener check to continue.");
      } else if (isActiveSummaryRequest(widget, requestId)) {
        widget.summary.textContent = "Removing your rating failed.";
        setRatingAnnouncement(widget, "Removing your rating failed.");
      }
    } finally {
      if (shouldResetVerification) resetRatingVerification(widget);
      setDetailWidgetBusy(widget, false);
    }
  });

  for (let rating = 1; rating <= 10; rating += 1) {
    const row = document.createElement("div");
    row.className = "community-distribution-row";
    row.dataset.ratingValue = String(rating);
    row.setAttribute("role", "listitem");

    const label = document.createElement("span");
    label.className = "community-distribution-label";
    label.textContent = `${rating}`;

    const bar = document.createElement("div");
    bar.className = "community-distribution-bar";
    bar.setAttribute("aria-hidden", "true");

    const fill = document.createElement("div");
    fill.className = "community-distribution-fill";
    bar.appendChild(fill);

    const count = document.createElement("span");
    count.className = "community-distribution-count";
    count.textContent = "0";
    prepareRollingTextNode(count);

    row.append(label, bar, count);
    distribution.appendChild(row);
  }

  body.append(buttons, utility, distribution, verification);
  section.append(heading, metricRow, summary, status, body);

  const communitySlot = detailRoot.querySelector(".detail-community-slot");
  if (communitySlot) {
    communitySlot.replaceWith(section);
  } else {
    detailRoot.appendChild(section);
  }

  return widget;
}

function beginSummaryRequest(widget) { widget.summaryRequestId += 1; return widget.summaryRequestId; }
function isActiveSummaryRequest(widget, requestId) { return widget.summaryRequestId === requestId; }

function setRatingAnnouncement(widget, message) {
  if (widget?.status) widget.status.textContent = message;
}

function announceRatingResult(widget, message, summary) {
  const normalized = normalizeCommunitySummary(summary);
  const details = !normalized || normalized.ratingCount === 0
    ? "No listener ratings have been recorded yet."
    : formatDetailCommunitySummary(normalized);
  setRatingAnnouncement(widget, `${message} ${details}`);
}

function setDetailWidgetBusy(widget, isBusy) {
  widget.ratingButtons.forEach((button) => { button.disabled = isBusy; });
  widget.clearButton.disabled = isBusy;
}
