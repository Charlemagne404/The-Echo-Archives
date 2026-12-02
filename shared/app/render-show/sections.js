import { createSubmissionHref } from "../urls.js";
import {
  escapeHtml,
  formatCount,
  formatDate,
  formatRating,
  getSummaryDescriptor,
  normalizeArchiveRating,
  renderParagraphMarkup,
  safeExternalHref,
  toLabel,
} from "./utils.js";

const CATEGORY_ORDER = [
  ["voiceActing", "Voice acting"],
  ["soundDesign", "Sound design"],
  ["story", "Story"],
  ["characters", "Characters"],
  ["ads", "Ad experience"],
  ["length", "Episode length & pacing"],
];

export function renderOfficialSummarySection(show) {
  const summary = getSummaryDescriptor(show);
  if (!summary) return "";
  const sourceHref = safeExternalHref(summary.sourceUrl);
  const checkedAt = summary.verifiedAt ? ` <span class="detail-source-checked">Source checked ${escapeHtml(formatDate(summary.verifiedAt))}</span>` : "";
  const attribution = summary.title === "Official description" && summary.description
    ? `<p class="detail-summary-attribution">${escapeHtml(summary.description)}${checkedAt}</p>`
    : summary.title === "About this show" ? `<p>${escapeHtml(summary.description)}</p>` : "";
  const sourceLink = sourceHref
    ? `<a class="detail-link-chip" href="${escapeHtml(sourceHref)}" target="_blank" rel="noreferrer">View source</a>`
    : "";
  return `
    <section class="detail-section detail-official-summary-section">
      <div class="detail-section-header"><div><h2>${escapeHtml(summary.title)}</h2>${attribution}</div></div>
      <article class="detail-summary detail-summary-official">
        <div class="detail-mobile-expandable" data-mobile-expandable data-mobile-expand-mode="clamp" data-mobile-expand-threshold="320" data-mobile-expand-label="Read full description" data-mobile-collapse-label="Show less">
          <div id="detail-official-summary-${escapeHtml(show.id)}" data-mobile-expandable-content><p>${escapeHtml(summary.text)}</p></div>
          <button class="detail-mobile-expand-toggle" data-mobile-expand-toggle type="button" aria-expanded="true" aria-controls="detail-official-summary-${escapeHtml(show.id)}" hidden>Read full description</button>
        </div>
        ${sourceLink ? `<div class="detail-link-chip-row">${sourceLink}</div>` : ""}
      </article>
    </section>
  `;
}

export function renderOverviewSection(show) {
  return renderOfficialSummarySection(show);
}

export function renderImportedTransparency(show) {
  if (show.reviewStatus !== "imported") return "";
  return `
    <aside class="detail-imported-disclosure" aria-labelledby="imported-disclosure-title">
      <span class="detail-imported-signal" aria-hidden="true"></span>
      <div class="detail-imported-disclosure-copy">
        <p class="detail-summary-kicker" id="imported-disclosure-title">Imported · source checked by automation</p>
        <p class="detail-imported-disclosure-short">Facts checked by automation, not an archive maintainer. Ratings and listener reviews remain separate.</p>
        <div class="detail-mobile-expandable detail-imported-disclosure-details" data-mobile-expandable data-mobile-expand-mode="disclosure" data-mobile-expand-threshold="0" data-mobile-expand-label="How this entry was checked" data-mobile-collapse-label="Hide source-check details">
          <div id="detail-imported-disclosure-full" data-mobile-expandable-content>
            <p class="detail-imported-disclosure-full">Factual metadata was assembled from official feeds and directories and has not yet been individually checked by an archive maintainer. Ratings and listener reviews remain separate.</p>
          </div>
          <button class="detail-mobile-expand-toggle" data-mobile-expand-toggle type="button" aria-expanded="true" aria-controls="detail-imported-disclosure-full" hidden>How this entry was checked</button>
        </div>
      </div>
    </aside>
  `;
}

function hasArchiveReviewContent(show) {
  return [show.archiveTake, show.spoilerFreeReview, show.thoughts].some((value) => String(value || "").trim());
}

function formatPublishedDate(value) {
  const publishedAt = String(value || "").trim();
  return publishedAt && !Number.isNaN(new Date(publishedAt).getTime())
    ? new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(publishedAt))
    : "";
}

function renderArchiveReviewCard(show) {
  if (!hasArchiveReviewContent(show)) return "";
  const isFullReview = show.reviewStatus === "full-review";
  const reviewCopy = renderParagraphMarkup(show.spoilerFreeReviewParagraphs, show.spoilerFreeReview);
  const reactionCopy = renderParagraphMarkup(show.thoughtsParagraphs, show.thoughts);
  const reviewBody = [
    reviewCopy ? `<div class="detail-review-prose">${reviewCopy}</div>` : "",
    reactionCopy ? `<div class="detail-review-reaction">${reactionCopy}</div>` : "",
  ].filter(Boolean).join("");
  const archiveRating = normalizeArchiveRating(show.finalRating);
  const rating = archiveRating === null ? "Unrated" : `${formatRating(archiveRating)}/10`;
  const publishedAt = String(show.reviewPublishedAt || "").trim();
  const publishedDate = formatPublishedDate(publishedAt);
  return `
    <article class="detail-authored-review detail-archive-review">
      <header class="detail-authored-review-header"><div><span class="detail-review-kind">${isFullReview ? "Archive review" : "Archive note"}</span><h3>The Echo Archives</h3></div><div class="detail-review-header-meta"><span class="detail-review-rating">${rating}</span>${publishedDate ? `<p class="detail-review-published"><time datetime="${escapeHtml(publishedAt)}">Published ${escapeHtml(publishedDate)}</time></p>` : ""}</div></header>
      ${show.archiveTake ? `<p class="detail-review-verdict"><span>Archive verdict</span>${escapeHtml(show.archiveTake)}</p>` : ""}
      ${reviewBody ? `<div class="detail-mobile-expandable detail-review-expandable" data-mobile-expandable data-mobile-expand-mode="clamp" data-mobile-expand-threshold="380" data-mobile-expand-label="Read full review" data-mobile-collapse-label="Show less"><div id="detail-archive-review-copy-${escapeHtml(show.id)}" data-mobile-expandable-content>${reviewBody}</div><button class="detail-mobile-expand-toggle" data-mobile-expand-toggle type="button" aria-expanded="true" aria-controls="detail-archive-review-copy-${escapeHtml(show.id)}" hidden>Read full review</button></div>` : ""}
    </article>
  `;
}

export function renderIndexedArchiveNote(show) {
  if (show.reviewStatus === "full-review" || !hasArchiveReviewContent(show)) return "";
  const reviewCopy = renderParagraphMarkup(show.spoilerFreeReviewParagraphs, show.spoilerFreeReview);
  const reactionCopy = renderParagraphMarkup(show.thoughtsParagraphs, show.thoughts);
  const reviewBody = [reviewCopy, reactionCopy].filter(Boolean).join("");
  return `
    <section class="detail-section detail-indexed-archive-note" id="archive-note" tabindex="-1" aria-labelledby="indexed-archive-note-title">
      <article class="detail-summary detail-archive-note-summary">
        <p class="detail-summary-kicker" id="indexed-archive-note-title">Archive note</p>
        ${show.archiveTake ? `<p>${escapeHtml(show.archiveTake)}</p>` : ""}
        ${reviewBody ? `<div class="detail-mobile-expandable detail-review-expandable" data-mobile-expandable data-mobile-expand-mode="clamp" data-mobile-expand-threshold="380" data-mobile-expand-label="Read full note" data-mobile-collapse-label="Show less"><div id="detail-indexed-note-copy-${escapeHtml(show.id)}" data-mobile-expandable-content>${reviewBody}</div><button class="detail-mobile-expand-toggle" data-mobile-expand-toggle type="button" aria-expanded="true" aria-controls="detail-indexed-note-copy-${escapeHtml(show.id)}" hidden>Read full note</button></div>` : ""}
      </article>
    </section>
  `;
}

export function renderListenerReviewCard(review) {
  const spoilerLevel = String(review?.spoilerLevel || "spoiler-free").trim();
  const hasSpoilers = spoilerLevel !== "spoiler-free";
  const body = `<div class="detail-review-prose">${renderParagraphMarkup([], review?.body || "")}</div>`;
  const context = [
    Array.isArray(review?.bestFor) && review.bestFor.length ? `<span><b>Best for</b> ${review.bestFor.map(toLabel).join(" • ")}</span>` : "",
    Array.isArray(review?.workedBest) && review.workedBest.length ? `<span><b>Worked best</b> ${review.workedBest.map(toLabel).join(" • ")}</span>` : "",
  ].filter(Boolean).join("");
  const publishedAt = String(review?.publishedAt || "").trim();
  const publishedDate = formatPublishedDate(publishedAt);
  const helpfulCount = Number(review?.helpfulCount || 0);
  const markedHelpful = Boolean(review?.viewerMarkedHelpful);
  return `
    <article class="detail-authored-review detail-listener-review" data-listener-review-id="${escapeHtml(review?.id || "")}">
      <header class="detail-authored-review-header"><div><span class="detail-review-kind">Listener review</span><h3>${escapeHtml(review?.title || "Listener review")}</h3><p class="detail-review-byline">${escapeHtml(review?.authorName || "Anonymous listener")}</p></div><div class="detail-review-header-meta"><span class="detail-review-rating">${escapeHtml(String(review?.ratingStars || "--"))}/5</span>${publishedDate ? `<p class="detail-review-published"><time datetime="${escapeHtml(publishedAt)}">Published ${escapeHtml(publishedDate)}</time></p>` : ""}</div></header>
      <span class="detail-spoiler-label${hasSpoilers ? " is-warning" : ""}">${escapeHtml(toLabel(spoilerLevel))}</span>
      ${hasSpoilers ? `<details class="detail-listener-spoilers"><summary>Reveal spoilers</summary>${body}</details>` : body}
      ${context ? `<div class="detail-review-context">${context}</div>` : ""}
      <div class="detail-review-community-actions"><button class="detail-review-helpful${markedHelpful ? " is-active" : ""}" type="button" data-review-helpful="${escapeHtml(review?.id || "")}" aria-pressed="${String(markedHelpful)}">Helpful <span data-review-helpful-count>${helpfulCount}</span></button></div>
    </article>
  `;
}

function getReviewPage(reviewData) {
  if (Array.isArray(reviewData)) {
    return { reviews: reviewData, pagination: { page: 1, totalReviews: reviewData.length, totalPages: reviewData.length || 1 } };
  }
  return {
    reviews: Array.isArray(reviewData?.reviews) ? reviewData.reviews : [],
    pagination: reviewData?.pagination || { page: 1, totalReviews: 0, totalPages: 1 },
  };
}

function getVisibleDotIndexes(totalSlides, currentIndex) {
  if (totalSlides <= 7) return Array.from({ length: totalSlides }, (_unused, index) => index);
  const middle = new Set([0, totalSlides - 1]);
  for (let index = Math.max(1, currentIndex - 2); index <= Math.min(totalSlides - 2, currentIndex + 2); index += 1) middle.add(index);
  return [...middle].sort((left, right) => left - right);
}

function renderDots(totalSlides, currentIndex) {
  const indexes = getVisibleDotIndexes(totalSlides, currentIndex);
  return indexes.map((index, position) => {
    const previous = indexes[position - 1];
    const ellipsis = position > 0 && index - previous > 1 ? '<span class="detail-review-carousel-ellipsis" aria-hidden="true">…</span>' : "";
    return `${ellipsis}<button type="button" class="detail-review-carousel-dot${index === currentIndex ? " is-active" : ""}" data-review-carousel-dot="${index}" aria-label="Show review ${index + 1} of ${totalSlides}" aria-current="${index === currentIndex ? "true" : "false"}"></button>`;
  }).join("");
}

export function renderReviewSection(show, reviewData = {}) {
  const reviewPage = getReviewPage(reviewData);
  const isFullReview = show.reviewStatus === "full-review";
  const archiveCard = isFullReview ? renderArchiveReviewCard(show) : "";
  const hasArchive = Boolean(archiveCard);
  const initialListenerReview = reviewPage.reviews[0] || null;
  const totalListenerReviews = Number(reviewPage.pagination?.totalReviews || 0);
  if (!isFullReview && totalListenerReviews === 0) return "";
  const totalSlides = totalListenerReviews + (hasArchive ? 1 : 0);
  const initialIndex = hasArchive ? 0 : 0;
  const initialCard = hasArchive ? archiveCard : initialListenerReview ? renderListenerReviewCard(initialListenerReview) : "";
  const empty = totalSlides === 0;
  return `
    <section class="detail-section detail-review-section" id="review-notes" tabindex="-1">
      <div class="detail-section-header detail-review-section-header"><div><h2>Reviews</h2><p>Archive Rating is editorial. Listener Review Score averages published listener reviews. Community Rating is a quick score from listeners.</p></div><a class="detail-primary-action detail-primary-action-compact" href="${escapeHtml(createSubmissionHref("listener-review", show.id))}">Write a review</a></div>
      ${empty ? `<div class="empty-state-card detail-reviews-empty-state"><p>No reviews are published for this show yet. Listener reviews are moderated before appearing here.</p><div class="empty-state-actions"><a class="detail-primary-action detail-primary-action-compact" href="${escapeHtml(createSubmissionHref("listener-review", show.id))}">Submit the first review</a></div></div>` : `
        <div class="detail-review-carousel" data-review-carousel data-show-id="${escapeHtml(show.id)}" data-has-archive="${String(hasArchive)}" data-listener-total="${totalListenerReviews}" data-current-index="${initialIndex}">
          <button type="button" class="detail-review-carousel-arrow is-previous" data-review-carousel-previous aria-label="Previous review" ${totalSlides <= 1 ? "hidden " : ""}${initialIndex === 0 ? "disabled" : ""}>‹</button>
          <div class="detail-review-carousel-viewport" data-review-carousel-viewport tabindex="0" aria-label="Review carousel"><div data-review-carousel-slide>${initialCard}</div></div>
          <button type="button" class="detail-review-carousel-arrow is-next" data-review-carousel-next aria-label="Next review" ${totalSlides <= 1 ? "hidden disabled" : ""}>›</button>
          <div class="detail-review-carousel-pagination" ${totalSlides <= 1 ? "hidden" : ""}><div class="detail-review-carousel-dots" data-review-carousel-dots>${renderDots(totalSlides, initialIndex)}</div><p class="detail-review-carousel-status" data-review-carousel-status aria-live="polite">Review ${initialIndex + 1} of ${totalSlides}</p></div>
        </div>
      `}
    </section>
  `;
}

export function renderFirstReviewCta(show, reviewData = {}) {
  const totalListenerReviews = Number(getReviewPage(reviewData).pagination?.totalReviews || 0);
  if (show.reviewStatus === "full-review" || totalListenerReviews > 0) return "";
  return `
    <section class="detail-section detail-first-review-card" aria-label="Listener review invitation">
      <p>Add your take to help listeners find their next show.</p>
      <a class="detail-primary-action detail-primary-action-compact" href="${escapeHtml(createSubmissionHref("listener-review", show.id))}">Be the first to review</a>
    </section>
  `;
}

export function renderCommunityScoreBreakdown(show, scoreSummary = {}) {
  const categoriesToRender = CATEGORY_ORDER.filter(([key]) => {
    const summary = scoreSummary?.[key] || {};
    return Boolean(summary.isPublic) && Number.isFinite(Number(summary.averageRating));
  });
  if (categoriesToRender.length === 0) return "";
  return `
    <section class="detail-section detail-community-score-section" aria-labelledby="community-score-breakdown-title">
      <div class="detail-section-header"><div><h2 id="community-score-breakdown-title">Written review score breakdown</h2><p>Category averages use published listener reviews. They are separate from Archive Rating and quick Community Rating.</p></div><a class="detail-primary-action detail-primary-action-compact" href="${escapeHtml(createSubmissionHref("listener-review", show.id))}">Add your scores</a></div>
      <div class="detail-ratings-grid detail-community-ratings-grid">
        ${categoriesToRender.map(([key, label]) => {
          const summary = scoreSummary?.[key] || {};
          const ratingCount = Number(summary.ratingCount || 0);
          const average = Number(summary.averageRating);
          const display = `${average.toFixed(1)}/10`;
          const subline = formatCount(ratingCount, "rating");
          return `<article class="detail-rating-card detail-community-rating-card"><div class="detail-rating-topline"><span>${escapeHtml(label)}</span><span>${display}</span></div><div class="detail-rating-bar"><div class="detail-rating-fill" style="width: ${Math.max(0, Math.min(100, average * 10))}%"></div></div><p>${escapeHtml(subline)}</p></article>`;
        }).join("")}
      </div>
    </section>
  `;
}

export function renderCommunityFallback() {
  return `
    <section class="detail-section detail-community-slot detail-community-fallback" aria-busy="true" aria-live="polite">
      <div class="detail-section-header"><div><h2>Community Rating</h2><p>Quick ratings from listeners. Archive Rating and Listener Review Score are separate.</p></div></div>
      <p class="detail-community-fallback-copy">Loading community rating…</p>
    </section>
  `;
}
