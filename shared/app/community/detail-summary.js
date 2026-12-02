import {
  formatDetailCommunitySummary,
  getDetailCommunityMetricCount,
  getDetailCommunityMetricValue,
  normalizeCommunitySummary,
} from "./formatters.js";
import { setRollingTextNodeContent } from "./detail-motion.js";

export function syncDetailRatingWidget(widget, summary) {
  if (!widget) return;

  summary = normalizeCommunitySummary(summary);
  widget.lastSummary = summary || null;
  const shouldAnimateMetrics = widget.hasHydratedSummary;

  widget.summary.textContent = formatDetailCommunitySummary(summary);
  setRollingTextNodeContent(widget.metricValue, getDetailCommunityMetricValue(summary), shouldAnimateMetrics);
  setRollingTextNodeContent(widget.metricCount, getDetailCommunityMetricCount(summary), shouldAnimateMetrics);
  const hasRatings = Boolean(summary?.ratingCount);
  widget.metricCount.hidden = false;
  widget.distribution.hidden = !hasRatings;
  widget.clearButton.hidden = !summary?.myRating || !widget.writesEnabled;
  widget.ratingHint.hidden = widget.ratingMode === "checking"
    || (widget.writesEnabled && Boolean(summary?.myRating));

  widget.ratingButtons.forEach((button, index) => {
    const rating = index + 1;
    const isActive = summary?.myRating === rating;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });

  const distributionValues = Object.values(summary?.distribution || {});
  const maxCount = distributionValues.length > 0 ? Math.max(...distributionValues) : 0;

  widget.distribution.querySelectorAll(".community-distribution-row").forEach((row) => {
    const rating = row.dataset.ratingValue || "";
    const count = summary?.distribution?.[rating] || 0;
    const fill = row.querySelector(".community-distribution-fill");
    const countNode = row.querySelector(".community-distribution-count");
    row.setAttribute("aria-label", `${rating} out of 10: ${count} ${count === 1 ? "rating" : "ratings"}`);

    if (fill) fill.style.width = `${maxCount > 0 ? (count / maxCount) * 100 : 0}%`;
    if (countNode) setRollingTextNodeContent(countNode, String(count), shouldAnimateMetrics);
  });

  widget.hasHydratedSummary = true;
}

export function setCommunityWidgetUnavailable(widget) {
  widget.lastSummary = null;
  const message = "Community ratings are temporarily unavailable.";
  widget.summary.textContent = message;
  if (widget.status) widget.status.textContent = message;
  setRollingTextNodeContent(widget.metricValue, "", false);
  setRollingTextNodeContent(widget.metricCount, "", false);
  widget.metricCount.hidden = true;
  widget.distribution.hidden = true;
  widget.ratingButtons.forEach((button) => { button.disabled = true; });
  widget.clearButton.hidden = true;
  widget.ratingHint.hidden = false;
}

