// Counts visits, downloads and copies of the pattern with PostHog, without
// cookies. docs/privacy.md says what is sent, so keep the two the same.
// The key can only add events, so it is safe to publish. Empty turns this off.
const POSTHOG_KEY = "";

// Only the real site, so local previews are not counted
if (POSTHOG_KEY && /^(www\.)?cinnamon-roll\.app$/.test(location.hostname)) {
  const script = document.createElement("script");
  script.src = "https://us-assets.i.posthog.com/static/array.js";
  script.async = true;
  script.crossOrigin = "anonymous";
  script.onload = () => {
    window.posthog.init(POSTHOG_KEY, {
      api_host: "https://us.i.posthog.com",
      // Nothing is stored in the browser, so there is no need for a cookie banner
      persistence: "memory",
      person_profiles: "identified_only",
      respect_dnt: true,
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,
      disable_session_recording: true,
      disable_surveys: true,
      // No feature flags, and no scripts beyond this one
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
    });
  };
  document.head.append(script);

  // Does nothing if a blocker stopped the script
  const count = (event, properties) => window.posthog?.capture?.(event, properties);
  for (const link of document.querySelectorAll("[data-download]")) {
    const place = link.closest("footer") ? "footer" : "top";
    link.addEventListener("click", () => count("download_clicked", { place }));
  }
  document.querySelector("[data-copy]").addEventListener("click", () => count("pattern_copied"));
}
