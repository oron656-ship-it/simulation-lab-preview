/* Offline application shell cache. Bump CACHE_VERSION when app assets change. */
"use strict";

const CACHE_VERSION = "simulation-lab-preview-shell-v62-backup-hardening-2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./styles.css?v=joystick-edge-1",
  "./manual-controls.css?v=restore-4-58",
  "./creation.css?v=backup-export-56",
  "./js/viewport.js?v=landscape-layout-1",
  "./js/vendor/three.min.js?v=three-0.160.0-local",
  "./js/axes.js?v=axes-bidirectional-lines-6",
  "./js/camera.js?v=builder-exit-isolation-1",
  "./js/scene.js?v=grid-bounds-1",
  "./js/ui.js?v=rotation-9",
  "./js/storage.js?v=builder-exit-isolation-1",
  "./js/connectors.js?v=panel-eng-protection-55",
  "./js/connection-visuals.js?v=real-flange-1",
  "./js/custom-components.js?v=builder-exit-isolation-1",
  "./js/engineering-schema.js?v=engineering-1b-59",
  "./js/components.js?v=engineering-1b-59",
  "./js/builder.js?v=panel-eng-protection-55",
  "./js/assembly.js?v=assembly-core-1",
  "./js/main.js?v=local-storage-autosave-1",
  "./js/creation-boolean.js?v=panel-eng-protection-55",
  "./js/backup-export.js?v=backup-export-62-hardening-1",
  "./js/backup-manager.js?v=backup-hardening-62-1",
  "./js/home-creation.js?v=backup-hardening-62-1",
  "./js/vendor/manifold.js?v=manifold-4.0.0",
  "./js/vendor/manifold.wasm.b64?v=manifold-4.0.0",
  "./js/register-sw.js?v=sw-update-timestamp-2"
];

self.addEventListener("install", function (event) {
  event.waitUntil((async function () {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(APP_SHELL);
  })());
});

self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key.startsWith("simulation-lab-preview-shell-") && key !== CACHE_VERSION;
      }).map(function (key) { return caches.delete(key); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(function (response) {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(new URL("./index.html", self.registration.scope).href, copy);
          });
        }
        return response;
      }).catch(async function () {
        const shellUrl = new URL("./index.html", self.registration.scope).href;
        return (await caches.match(shellUrl)) || (await caches.match("./index.html")) ||
          new Response("האפליקציה עדיין לא נשמרה לשימוש ללא אינטרנט. פתח אותה פעם אחת עם חיבור לאינטרנט.", {
            status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
      })
    );
    return;
  }

  if (url.pathname.endsWith("/js/camera.js")) {
    event.respondWith(
      fetch(request).then(async function (response) {
        if (!response || !response.ok) throw new Error("Camera module network response was not OK");
        const cache = await caches.open(CACHE_VERSION);
        await cache.put(request, response.clone());
        return response;
      }).catch(async function () {
        return (await caches.match(request)) ||
          (await caches.match(new URL("./js/camera.js?v=builder-exit-isolation-1", self.registration.scope).href)) ||
          new Response("קובץ המצלמה אינו זמין כרגע.", {
            status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && (response.ok || response.type === "opaque")) {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      });
    })
  );
});