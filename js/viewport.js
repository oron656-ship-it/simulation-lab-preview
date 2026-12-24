/* Keep the application viewport and 3D workspace aligned on iOS Safari and installed PWA. */
(function () {
  "use strict";

  const root = document.documentElement;
  const viewport = window.visualViewport;
  const standaloneMedia = window.matchMedia &&
    window.matchMedia("(display-mode: standalone)").matches;
  const isStandalone = standaloneMedia || window.navigator.standalone === true;
  const nav = document.getElementById("bottom-nav");

  if (!isStandalone) root.classList.add("safari-browser-mode");

  let previousHeight = 0;
  let previousTop = -1;
  let previousNavHeight = -1;

  function updateVisibleViewport() {
    const height = Math.max(1, viewport ? viewport.height : window.innerHeight);
    const top = Math.max(0, viewport ? viewport.offsetTop : 0);
    const navHeight = nav ? Math.ceil(nav.getBoundingClientRect().height) : 80;

    root.style.setProperty("--bottom-nav-height", navHeight + "px");
    if (!isStandalone) {
      root.style.setProperty("--safari-visible-height", height + "px");
      root.style.setProperty("--safari-visible-top", top + "px");
    }

    if (height !== previousHeight || top !== previousTop || navHeight !== previousNavHeight) {
      previousHeight = height;
      previousTop = top;
      previousNavHeight = navHeight;
      window.dispatchEvent(new Event("resize"));
    }
  }

  function scheduleViewportUpdate() {
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(updateVisibleViewport);
    });
  }

  updateVisibleViewport();
  if (viewport) {
    viewport.addEventListener("resize", scheduleViewportUpdate, { passive: true });
    viewport.addEventListener("scroll", scheduleViewportUpdate, { passive: true });
  }
  window.addEventListener("resize", scheduleViewportUpdate, { passive: true });
  window.addEventListener("orientationchange", scheduleViewportUpdate, { passive: true });
  window.addEventListener("pageshow", scheduleViewportUpdate, { passive: true });
})();
