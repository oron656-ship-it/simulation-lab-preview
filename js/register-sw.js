/* Manage service-worker updates with explicit user approval. */
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  var registrationRef = null;
  var updateRequested = false;
  var reloadStarted = false;
  var VERSION_STORAGE_KEY = "simulation-lab-preview-last-update-v1";

  function formatDate(value) {
    try {
      return new Intl.DateTimeFormat("he-IL", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hour12: false
      }).format(new Date(value));
    } catch (error) {
      return new Date(value).toLocaleString();
    }
  }

  function renderLastUpdate() {
    var stamp = localStorage.getItem(VERSION_STORAGE_KEY);
    if (!stamp) return;
    var label = document.getElementById("last-update-time");
    if (!label) {
      label = document.createElement("div");
      label.id = "last-update-time";
      label.style.cssText = [
        "position:fixed",
        "top:calc(env(safe-area-inset-top, 0px) + 8px)",
        "left:8px",
        "z-index:9998",
        "max-width:55vw",
        "padding:5px 8px",
        "border:1px solid #334155",
        "border-radius:8px",
        "background:#111923",
        "color:#cbd5e1",
        "font:11px/1.4 sans-serif",
        "direction:rtl",
        "text-align:left",
        "pointer-events:none"
      ].join(";");
      document.body.appendChild(label);
    }
    label.textContent = "עודכן במכשיר: " + formatDate(stamp);
  }

  function showUpdatePrompt(registration) {
    if (!registration || !registration.waiting || document.getElementById("app-update-prompt")) return;
    var panel = document.createElement("section");
    panel.id = "app-update-prompt";
    panel.dir = "rtl";
    panel.style.cssText = "position:fixed;z-index:10001;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom, 0px) + 76px);padding:14px;border:1px solid #64748b;border-radius:14px;background:#111923;color:#fff;box-shadow:0 8px 28px #0008;font:14px/1.5 sans-serif";
    var message = document.createElement("div");
    message.textContent = "נמצאה גרסה חדשה של מעבדת ההדמיות. אפשר להמשיך לעבוד ולעדכן כשתסיים.";
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = "סיימתי לעבוד – עדכן עכשיו";
    button.style.cssText = "display:block;width:100%;margin-top:10px;padding:11px;border:0;border-radius:9px;background:#2563eb;color:white;font-weight:700";
    button.addEventListener("click", function () {
      button.disabled = true;
      button.textContent = "מפעיל את העדכון...";
      updateRequested = true;
      try {
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      } catch (error) {
        button.disabled = false;
        button.textContent = "לא הצלחנו להפעיל. נסה שוב";
        updateRequested = false;
      }
    });
    panel.appendChild(message);
    panel.appendChild(button);
    document.body.appendChild(panel);
  }

  function watchRegistration(registration) {
    registrationRef = registration;
    if (registration.waiting && navigator.serviceWorker.controller) {
      showUpdatePrompt(registration);
    }
    registration.addEventListener("updatefound", function () {
      var installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", function () {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          showUpdatePrompt(registration);
        }
      });
    });
  }

  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!updateRequested || reloadStarted) return;
    reloadStarted = true;
    try {
      localStorage.setItem(VERSION_STORAGE_KEY, new Date().toISOString());
    } catch (error) {
      console.warn("Could not store update timestamp:", error);
    }
    window.location.reload();
  });

  window.addEventListener("load", function () {
    renderLastUpdate();
    navigator.serviceWorker.register("./service-worker.js")
      .then(function (registration) {
        watchRegistration(registration);
        return registration.update();
      })
      .catch(function (error) {
        console.warn("Service worker update check failed:", error);
      });
  }, { once: true });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible" || !registrationRef) return;
    registrationRef.update().catch(function (error) {
      console.warn("Background update check failed:", error);
    });
  });
})();
