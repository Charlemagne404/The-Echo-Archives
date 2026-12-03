import { initializeArchivistLauncher } from "./archivist-launcher.js";
import { trackDiscoveryEvent, trackDiscoveryPageview } from "./discovery-analytics.js";
import { initializeShowCardImpressions } from "./discovery-impressions.js";
import { initializeHorizontalScrollAffordances } from "./horizontal-scroll-affordance.js";
import { initializeManagedImages } from "./images.js";
import { initializeMobileNav } from "./mobile-nav.js";
import { initializeServiceWorker } from "./service-worker.js";
import { showToast } from "./toast.js";
import { initializeViewportMetrics } from "./viewport-metrics.js";

export async function initializeApp() {
  initializeDiscoveryAnalytics();
  initializeLibraryIntegrationLazily();
  initializeViewportMetrics();
  initializeServiceWorker();
  initializeMobileNav();
  initializeHorizontalScrollAffordances();
  initializeArchivistLauncher();
  initializeBackToTop();
  initializeHistoryBackLinks();
  initializeManagedImages();
  initializeLazySharedChatLauncher();

  if (document.body.classList.contains("home-page") && document.getElementById("podcast-grid")) {
    const { initializeHomePage } = await import("./pages/home.js");
    await initializeHomePage();
  }

  if (document.body.classList.contains("entity-directory-page")) {
    const { initializeEntityDirectory } = await import("./pages/entity-directory.js");
    await initializeEntityDirectory();
  }

  if (document.body.classList.contains("show-page")) {
    const { initializeShowPage } = await import("./pages/show.js");
    await initializeShowPage();
  }

  if (document.body.classList.contains("collections-page")) {
    const { initializeCollectionsPage } = await import("./pages/collections.js");
    await initializeCollectionsPage();
  }

  if (document.body.classList.contains("collection-page")) {
    const { initializeCollectionPage } = await import("./pages/collection.js");
    await initializeCollectionPage();
  }

  if (document.body.classList.contains("about-page")) {
    const { initializeAboutPage } = await import("./pages/about.js");
    await initializeAboutPage();
  }

  if (document.body.classList.contains("help-center-page")) {
    const { initializeHelpCenterPage } = await import("./pages/help-center.js");
    initializeHelpCenterPage();
  }

  if (document.body.classList.contains("submit-page")) {
    const { initializeSubmitPage } = await import("./pages/submit.js");
    await initializeSubmitPage();
  }

  if (document.body.classList.contains("maintainer-analytics-page")) {
    const { initializeMaintainerAnalyticsPage } = await import("./pages/maintainer-analytics.js");
    await initializeMaintainerAnalyticsPage();
  } else if (document.body.classList.contains("maintainer-page")) {
    const { initializeMaintainerPage } = await import("./pages/maintainer.js");
    await initializeMaintainerPage();
  }

  if (document.body.classList.contains("maintainer-import-page")) {
    const { initializeMaintainerImportsPage } = await import("./pages/maintainer-imports.js");
    await initializeMaintainerImportsPage();
  }

  if (document.body.classList.contains("maintainer-collection-page")) {
    const { initializeMaintainerCollectionsPage } = await import("./pages/maintainer-collections.js");
    await initializeMaintainerCollectionsPage();
  }

  if (document.body.classList.contains("for-creators-page")) {
    const { initializeForCreatorsPage } = await import("./pages/creators.js");
    await initializeForCreatorsPage();
  }

  if (document.body.classList.contains("developers-page")) {
    const { initializeEmbedGenerator } = await import("./growth/embed-generator.js");
    await initializeEmbedGenerator();
  }

  if (document.body.classList.contains("research-page")) {
    const { initializeResearchLab } = await import("./growth/research-lab.js");
    await initializeResearchLab();
  }

  if (document.body.classList.contains("creator-standards-page")) {
    const { initializeCreatorStandardsPage } = await import("./pages/creators.js");
    initializeCreatorStandardsPage();
  }

  if (document.body) {
    document.body.dataset.appReady = "true";
  }
}

function initializeLibraryIntegrationLazily() {
  const version = encodeURIComponent(document.body?.dataset.libraryVersion || "local");
  void import(`./library/integration.js?v=${version}`)
    .then(({ initializeLibraryIntegration }) => initializeLibraryIntegration())
    .catch((error) => {
      console.error("Failed to initialize local Library controls.", error);
    });
}

function initializeDiscoveryAnalytics() {
  if (document.documentElement.dataset.discoveryAnalyticsBound === "true") {
    return;
  }

  if (document.body?.classList.contains("home-page")) {
    document.body.dataset.homePopularityReady = "false";
  }
  document.documentElement.dataset.discoveryAnalyticsBound = "true";
  trackDiscoveryPageview();
  initializeShowCardImpressions();

  document.addEventListener("click", (event) => {
    if (event.isTrusted !== true || event.defaultPrevented) {
      return;
    }
    if (document.body?.classList.contains("home-page") && document.body.dataset.homeViewMode === "my-shows") return;

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const anchor = target.closest("a");
    if (!anchor || anchor.closest('[data-collection-clone="true"]')) {
      return;
    }

    const listenShowId = anchor.dataset.discoveryListenShowId;
    if (listenShowId) {
      trackDiscoveryEvent("Listen Link Opened", {
        show_id: listenShowId,
        provider: anchor.dataset.discoveryProvider || "other",
        link_role: anchor.dataset.discoveryLinkRole || "alternate",
        discovery_surface: anchor.dataset.discoverySurface || "show_page_facts",
        content_profile: anchor.dataset.discoveryContentProfile || "unknown",
      });
      return;
    }

    const showId = anchor.dataset.discoveryShowId;
    if (showId) {
      const surface = anchor.dataset.discoverySurface || "unknown_internal";
      if (surface === "home_archive_grid" && document.body?.dataset.homePopularityReady === "false") {
        return;
      }
      const props = {
        show_id: showId,
        discovery_surface: surface,
        browse_state: anchor.dataset.discoveryBrowseState || "default",
        result_type: anchor.dataset.discoveryResultType || "show_card",
        recommendation_source: anchor.dataset.discoveryRecommendationSource || "unknown",
        result_position_bucket: anchor.dataset.discoveryResultPositionBucket || "unknown",
        content_profile: anchor.dataset.discoveryContentProfile || "unknown",
      };

      if (anchor.dataset.discoveryCollectionId) {
        props.collection_id = anchor.dataset.discoveryCollectionId;
      }
      if (anchor.dataset.discoveryEntityId) {
        props.entity_id = anchor.dataset.discoveryEntityId;
      }

      trackDiscoveryEvent("Show Opened", props);
      return;
    }

    const collectionId = anchor.dataset.discoveryCollectionId;
    if (collectionId) {
      trackDiscoveryEvent("Collection Opened", {
        collection_id: collectionId,
        collection_kind: anchor.dataset.discoveryCollectionKind || "curated",
        discovery_surface: anchor.dataset.discoverySurface || "internal_navigation",
      });
      return;
    }

    const entityId = anchor.dataset.discoveryEntityId;
    if (entityId) {
      trackDiscoveryEvent("Entity Opened", {
        entity_id: entityId,
        entity_type: anchor.dataset.discoveryEntityType || "unknown",
        discovery_surface: anchor.dataset.discoverySurface || "internal_navigation",
      });
    }
  });
}

function initializeLazySharedChatLauncher() {
  const toggleBtn = document.getElementById("chat-toggle");
  if (document.body?.dataset.archivistEnabled !== "true") {
    document.querySelectorAll("#chat-toggle, [data-open-chat]").forEach((element) => element.remove());
    return;
  }

  if (!toggleBtn) {
    return;
  }

  const mobileLauncherQuery = window.matchMedia("(max-width: 959px)");
  let sharedChatPromise;
  let sharedChatStylesPromise;

  const loadSharedChatStyles = () => {
    if (sharedChatStylesPromise) {
      return sharedChatStylesPromise;
    }

    const href = document.body.dataset.chatStylesheet?.trim();
    if (!href) {
      sharedChatStylesPromise = Promise.resolve();
      return sharedChatStylesPromise;
    }

    const existing = document.querySelector('link[data-shared-chat-styles="true"]');
    if (existing instanceof HTMLLinkElement && existing.sheet) {
      sharedChatStylesPromise = Promise.resolve();
      return sharedChatStylesPromise;
    }

    sharedChatStylesPromise = new Promise((resolve, reject) => {
      const stylesheet = existing instanceof HTMLLinkElement ? existing : document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = href;
      stylesheet.dataset.sharedChatStyles = "true";
      stylesheet.addEventListener("load", resolve, { once: true });
      stylesheet.addEventListener(
        "error",
        () => {
          stylesheet.remove();
          sharedChatStylesPromise = undefined;
          reject(new Error("Ask the Archivist styles failed to load."));
        },
        { once: true },
      );
      if (!stylesheet.isConnected) {
        document.head.appendChild(stylesheet);
      }
    });
    return sharedChatStylesPromise;
  };

  const syncLauncherVisibility = () => {
    const chatContainer = document.getElementById("chat-container");
    const shouldDelayLauncher =
      mobileLauncherQuery.matches &&
      !chatContainer?.classList.contains("is-open") &&
      window.scrollY < 140;

    toggleBtn.classList.toggle("is-delayed-mobile-toggle", shouldDelayLauncher);
  };

  const openChat = (initialPrompt = "") => {
    if (!sharedChatPromise) {
      sharedChatPromise = Promise.all([loadSharedChatStyles(), import("./chat-loader.js")]).then(
        ([, { mountAndInitializeSharedChat }]) => mountAndInitializeSharedChat(),
      );
    }

    toggleBtn.setAttribute("aria-busy", "true");
    sharedChatPromise
      .then(({ setChatOpen }) => {
        setChatOpen(true);

        if (initialPrompt) {
          const userInput = document.getElementById("userInput");
          if (userInput instanceof HTMLInputElement) {
            userInput.value = initialPrompt;
            userInput.focus();
          }
        }
      })
      .catch((error) => {
        console.error("Failed to load Ask the Archivist.", error);
        showToast({
          message: "Ask the Archivist is unavailable right now. Try again when your connection recovers.",
          tone: "error",
          label: "Archivist unavailable",
        });
        sharedChatPromise = undefined;
      })
      .finally(() => toggleBtn.removeAttribute("aria-busy"));
  };

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const launcher = target.closest("#chat-toggle, [data-open-chat]");
    if (!launcher) {
      return;
    }

    event.preventDefault();
    openChat(launcher.getAttribute("data-chat-initial-prompt")?.trim() || "");
  });

  mobileLauncherQuery.addEventListener("change", syncLauncherVisibility);
  window.addEventListener("scroll", syncLauncherVisibility, { passive: true });
  window.addEventListener("resize", syncLauncherVisibility);
  window.addEventListener("echo:chat-open-change", syncLauncherVisibility);
  syncLauncherVisibility();
}

function initializeHistoryBackLinks() {
  const historyBackLinks = Array.from(document.querySelectorAll("[data-history-back]"));

  if (historyBackLinks.length === 0) {
    return;
  }

  const currentUrl = new URL(window.location.href);
  const safeReferrer = getSafeHistoryReferrer(currentUrl);

  historyBackLinks.forEach((link) => {
    const labelNode = link.querySelector("[data-history-back-label]");
    const fallbackLabel = link.dataset.fallbackLabel?.trim();

    if (!safeReferrer) {
      if (labelNode && fallbackLabel) {
        labelNode.textContent = fallbackLabel;
      }
      return;
    }

    if (labelNode) {
      labelNode.textContent = "Back to previous page";
    }

    link.addEventListener("click", (event) => {
      event.preventDefault();
      window.history.back();
    });
  });
}

function getSafeHistoryReferrer(currentUrl) {
  if (!document.referrer) {
    return null;
  }

  let referrerUrl;

  try {
    referrerUrl = new URL(document.referrer);
  } catch {
    return null;
  }

  if (referrerUrl.origin !== currentUrl.origin) {
    return null;
  }

  if (referrerUrl.href === currentUrl.href) {
    return null;
  }

  return referrerUrl;
}

function initializeBackToTop() {
  const backToTopBtn = document.getElementById("backToTop");
  if (!backToTopBtn) {
    return;
  }

  const siteFooter = document.getElementById("site-footer");
  const floatingChatToggle = document.getElementById("chat-toggle");
  const mobileReadingQuery = window.matchMedia("(max-width: 959px)");
  let previousScrollY = window.scrollY;
  let revealTimer = 0;

  function syncBackToTopState() {
    const showBackToTop = window.scrollY > 420;
    const baseClearance = window.innerWidth <= 959 ? 16 : 18;
    const topSafeZone = window.innerWidth <= 959 ? 92 : 96;
    const maxFloatingHeight = window.innerWidth <= 959 ? 54 : 56;
    const panelGap = window.innerWidth <= 959 ? 12 : 14;
    let clearance = baseClearance;
    let hideFloatingControls = false;

    if (siteFooter) {
      const footerRect = siteFooter.getBoundingClientRect();

      if (footerRect.top < window.innerHeight) {
        const footerClearance = Math.max(baseClearance, Math.round(window.innerHeight - footerRect.top + baseClearance));
        const maxVisibleClearance = Math.max(baseClearance, window.innerHeight - maxFloatingHeight - topSafeZone);
        clearance = Math.min(footerClearance, maxVisibleClearance);
        hideFloatingControls = window.innerWidth <= 959 && footerClearance > maxVisibleClearance;
      }
    }

    backToTopBtn.style.display = showBackToTop ? "flex" : "none";
    backToTopBtn.style.bottom = `${clearance}px`;
    backToTopBtn.style.opacity = showBackToTop && !hideFloatingControls ? "1" : "0";
    backToTopBtn.style.pointerEvents = showBackToTop && !hideFloatingControls ? "auto" : "none";
    backToTopBtn.style.visibility = showBackToTop && !hideFloatingControls ? "visible" : "hidden";

    if (floatingChatToggle) {
      floatingChatToggle.style.bottom = `${clearance}px`;
      floatingChatToggle.style.opacity = hideFloatingControls ? "0" : "";
      floatingChatToggle.style.pointerEvents = hideFloatingControls ? "none" : "";
      floatingChatToggle.style.visibility = hideFloatingControls ? "hidden" : "";
    }

    const activeChatContainer = document.getElementById("chat-container");
    if (activeChatContainer) {
      if (window.innerWidth <= 959) {
        activeChatContainer.style.removeProperty("top");
        activeChatContainer.style.removeProperty("bottom");
      } else {
        activeChatContainer.style.top = "auto";
        activeChatContainer.style.bottom = `${clearance}px`;
      }

      const panelRect = activeChatContainer.getBoundingClientRect();
      const maxVisibleRight = Math.max(baseClearance, window.innerWidth - maxFloatingHeight - baseClearance);
      const openRight = Math.min(
        maxVisibleRight,
        Math.max(baseClearance, Math.round(window.innerWidth - panelRect.left + panelGap)),
      );
      backToTopBtn.style.setProperty("--back-to-top-chat-open-right", `${openRight}px`);
    }
  }

  function hideWhileReading() {
    if (document.activeElement === backToTopBtn) return;
    backToTopBtn.classList.add("is-mobile-reading-hidden");
  }

  function revealBriefly() {
    backToTopBtn.classList.remove("is-mobile-reading-hidden");
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(() => {
      revealTimer = 0;
      hideWhileReading();
    }, 1800);
  }

  function syncMobileReadingVisibility() {
    const currentScrollY = window.scrollY;
    if (!mobileReadingQuery.matches || currentScrollY <= 420) {
      window.clearTimeout(revealTimer);
      revealTimer = 0;
      backToTopBtn.classList.remove("is-mobile-reading-hidden");
    } else if (document.activeElement === backToTopBtn) {
      window.clearTimeout(revealTimer);
      revealTimer = 0;
      backToTopBtn.classList.remove("is-mobile-reading-hidden");
    } else if (currentScrollY < previousScrollY - 2) {
      revealBriefly();
    } else if (currentScrollY > previousScrollY + 2) {
      window.clearTimeout(revealTimer);
      revealTimer = 0;
      hideWhileReading();
    } else if (!revealTimer) {
      hideWhileReading();
    }
    previousScrollY = currentScrollY;
  }

  function syncOnScroll() {
    syncBackToTopState();
    syncMobileReadingVisibility();
  }

  backToTopBtn.addEventListener("focus", () => {
    window.clearTimeout(revealTimer);
    revealTimer = 0;
    backToTopBtn.classList.remove("is-mobile-reading-hidden");
  });
  backToTopBtn.addEventListener("blur", () => {
    if (mobileReadingQuery.matches && window.scrollY > 420) hideWhileReading();
  });

  window.addEventListener("scroll", syncOnScroll, { passive: true });
  window.addEventListener("resize", syncOnScroll);
  mobileReadingQuery.addEventListener("change", syncMobileReadingVisibility);
  window.addEventListener("echo:chat-open-change", syncBackToTopState);
  syncBackToTopState();
  syncMobileReadingVisibility();

  backToTopBtn.addEventListener("click", () => {
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
  });
}
