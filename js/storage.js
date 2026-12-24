/* Local persistence foundation for Simulation Lab.
   IndexedDB stores project payloads and explicit recovery snapshots. */
(function () {
  "use strict";

  const DB_NAME = "simulation-lab-test-local";
  const DB_VERSION = 2;
  const PROJECTS_STORE = "projects";
  const VERSIONS_STORE = "versions";
  const CUSTOM_STORE = "customComponents";
  let databasePromise = null;

  function makeId(prefix) {
    const randomPart = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    return prefix + "-" + randomPart;
  }

  function requestResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error("IndexedDB request failed")); };
    });
  }

  function openDatabase() {
    if (!("indexedDB" in window)) {
      return Promise.reject(new Error("המכשיר או הדפדפן אינם תומכים ב-IndexedDB."));
    }
    if (databasePromise) return databasePromise;

    databasePromise = new Promise(function (resolve, reject) {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function (event) {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
          const projects = db.createObjectStore(PROJECTS_STORE, { keyPath: "id" });
          projects.createIndex("updatedAt", "updatedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(VERSIONS_STORE)) {
          const versions = db.createObjectStore(VERSIONS_STORE, { keyPath: "versionId" });
          versions.createIndex("projectId", "projectId", { unique: false });
          versions.createIndex("createdAt", "createdAt", { unique: false });
        }
        // v45: personal component library. Added in the same upgrade
        // transaction; existing projects/versions are never touched.
        if (!db.objectStoreNames.contains(CUSTOM_STORE)) {
          const custom = db.createObjectStore(CUSTOM_STORE, { keyPath: "id" });
          custom.createIndex("updatedAt", "updatedAt", { unique: false });
          custom.createIndex("category", "category", { unique: false });
        }
      };

      request.onsuccess = function () {
        const db = request.result;
        db.onversionchange = function () {
          db.close();
          databasePromise = null;
        };
        resolve(db);
      };
      request.onerror = function () {
        databasePromise = null;
        reject(request.error || new Error("לא ניתן לפתוח את מאגר השמירה המקומי."));
      };
      request.onblocked = function () {
        console.warn("Simulation Lab storage upgrade is blocked by another open tab.");
      };
    });

    return databasePromise;
  }

  function transactionDone(transaction) {
    return new Promise(function (resolve, reject) {
      transaction.oncomplete = function () { resolve(); };
      transaction.onabort = transaction.onerror = function () {
        reject(transaction.error || new Error("שמירת הנתונים נכשלה."));
      };
    });
  }

  async function saveProject(options) {
    if (!options || !options.id || options.data === null || typeof options.data !== "object") {
      throw new TypeError("saveProject דורשת id ונתוני פרויקט.");
    }

    const db = await openDatabase();
    return new Promise(function (resolve, reject) {
      let transaction;
      let savedRecord = null;
      try {
        transaction = db.transaction([PROJECTS_STORE, VERSIONS_STORE], "readwrite");
      } catch (error) {
        reject(error);
        return;
      }

      const projects = transaction.objectStore(PROJECTS_STORE);
      const versions = transaction.objectStore(VERSIONS_STORE);
      const getRequest = projects.get(String(options.id));

      getRequest.onsuccess = function () {
        const existing = getRequest.result || null;
        const now = new Date().toISOString();
        savedRecord = {
          id: String(options.id),
          name: String(options.name || (existing && existing.name) || "פרויקט ללא שם"),
          data: options.data,
          createdAt: existing ? existing.createdAt : now,
          updatedAt: now,
          schemaVersion: 1
        };

        function writeProject() { projects.put(savedRecord); }

        if (!existing || options.skipBackup) {
          writeProject();
          return;
        }

        const versionsRequest = versions.index("projectId").getAll(String(options.id));
        versionsRequest.onsuccess = function () {
          const previousVersions = versionsRequest.result || [];
          previousVersions.sort(function (x, y) {
            return String(y.createdAt).localeCompare(String(x.createdAt));
          });
          const lastVersion = previousVersions[0];
          const elapsed = lastVersion ? Date.parse(now) - Date.parse(lastVersion.createdAt) : Infinity;
          const shouldCreateVersion = options.createVersion === true ||
            (options.createVersion !== false && (!Number.isFinite(elapsed) || elapsed >= 30000));

          if (shouldCreateVersion) {
            const snapshot = {
              versionId: makeId("version"),
              projectId: savedRecord.id,
              projectName: savedRecord.name,
              createdAt: now,
              reason: String(options.reason || (options.createVersion ? "manual" : "automatic")),
              data: existing.data,
              schemaVersion: existing.schemaVersion || 1
            };
            versions.put(snapshot);
            previousVersions.unshift(snapshot);
          }

          previousVersions.sort(function (x, y) {
            return String(y.createdAt).localeCompare(String(x.createdAt));
          });
          previousVersions.slice(10).forEach(function (item) {
            versions.delete(item.versionId);
          });
          writeProject();
        };
      };

      getRequest.onerror = function () {
        try { transaction.abort(); } catch (error) {}
      };
      transaction.oncomplete = function () {
        if (!savedRecord) {
          reject(new Error("השמירה הסתיימה ללא אישור כתיבת הפרויקט."));
          return;
        }
        resolve({ id: savedRecord.id, name: savedRecord.name, updatedAt: savedRecord.updatedAt });
      };
      transaction.onabort = transaction.onerror = function () {
        reject(transaction.error || getRequest.error || new Error("שמירת הנתונים נכשלה."));
      };
    });
  }

  async function loadProject(projectId) {
    const db = await openDatabase();
    const transaction = db.transaction(PROJECTS_STORE, "readonly");
    const done = transactionDone(transaction);
    const record = await requestResult(transaction.objectStore(PROJECTS_STORE).get(String(projectId)));
    await done;
    return record || null;
  }

  async function loadVersions(projectId) {
    const db = await openDatabase();
    const transaction = db.transaction(VERSIONS_STORE, "readonly");
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore(VERSIONS_STORE).index("projectId").getAll(String(projectId)));
    await done;
    return records.sort(function (x, y) {
      return String(y.createdAt).localeCompare(String(x.createdAt));
    });
  }

  async function listProjects() {
    const db = await openDatabase();
    const transaction = db.transaction(PROJECTS_STORE, "readonly");
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore(PROJECTS_STORE).getAll());
    await done;
    return records.sort(function (a, b) {
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    }).map(function (record) {
      return {
        id: record.id,
        name: record.name,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        schemaVersion: record.schemaVersion
      };
    });
  }

  async function listVersions(projectId) {
    const db = await openDatabase();
    const transaction = db.transaction(VERSIONS_STORE, "readonly");
    const done = transactionDone(transaction);
    const index = transaction.objectStore(VERSIONS_STORE).index("projectId");
    const records = await requestResult(index.getAll(String(projectId)));
    await done;
    return records.sort(function (a, b) {
      return String(b.createdAt).localeCompare(String(a.createdAt));
    }).map(function (record) {
      return {
        versionId: record.versionId,
        projectId: record.projectId,
        projectName: record.projectName,
        createdAt: record.createdAt,
        reason: record.reason
      };
    });
  }

  async function restoreVersion(projectId, versionId) {
    const db = await openDatabase();
    return new Promise(function (resolve, reject) {
      let transaction;
      let requestError = null;
      let restored = null;
      try {
        transaction = db.transaction([PROJECTS_STORE, VERSIONS_STORE], "readwrite");
      } catch (error) {
        reject(error);
        return;
      }

      const projects = transaction.objectStore(PROJECTS_STORE);
      const versions = transaction.objectStore(VERSIONS_STORE);
      const currentRequest = projects.get(String(projectId));

      currentRequest.onsuccess = function () {
        const current = currentRequest.result || null;
        const versionRequest = versions.get(String(versionId));
        versionRequest.onsuccess = function () {
          const selectedVersion = versionRequest.result;
          if (!selectedVersion || selectedVersion.projectId !== String(projectId)) {
            requestError = new Error("גרסת השחזור לא נמצאה בפרויקט המבוקש.");
            transaction.abort();
            return;
          }

          const now = new Date().toISOString();
          if (current) {
            versions.put({
              versionId: makeId("version"),
              projectId: current.id,
              projectName: current.name,
              createdAt: now,
              reason: "before-restore",
              data: current.data,
              schemaVersion: current.schemaVersion || 1
            });
          }

          projects.put({
            id: String(projectId),
            name: selectedVersion.projectName || (current && current.name) || "פרויקט ללא שם",
            data: selectedVersion.data,
            createdAt: current ? current.createdAt : selectedVersion.createdAt,
            updatedAt: now,
            schemaVersion: selectedVersion.schemaVersion || 1
          });
          restored = { id: String(projectId), updatedAt: now };
        };
        versionRequest.onerror = function () {
          requestError = versionRequest.error || new Error("לא ניתן לקרוא את גרסת השחזור.");
          try { transaction.abort(); } catch (error) {}
        };
      };
      currentRequest.onerror = function () {
        requestError = currentRequest.error || new Error("לא ניתן לקרוא את הפרויקט הנוכחי.");
        try { transaction.abort(); } catch (error) {}
      };

      transaction.oncomplete = function () {
        if (requestError) reject(requestError);
        else resolve(restored);
      };
      transaction.onabort = transaction.onerror = function () {
        reject(requestError || transaction.error || new Error("שחזור הגרסה נכשל."));
      };
    });
  }

  async function deleteProject(projectId) {
    const db = await openDatabase();
    const transaction = db.transaction([PROJECTS_STORE, VERSIONS_STORE], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(PROJECTS_STORE).delete(String(projectId));
    const index = transaction.objectStore(VERSIONS_STORE).index("projectId");
    const request = index.openCursor(IDBKeyRange.only(String(projectId)));
    request.onsuccess = function () {
      const cursor = request.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    await done;
  }

  async function saveCustomComponent(definition) {
    if (!definition || !definition.id) throw new TypeError("saveCustomComponent דורשת הגדרת רכיב עם id.");
    const db = await openDatabase();
    const transaction = db.transaction(CUSTOM_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(CUSTOM_STORE).put(definition);
    await done;
    return definition;
  }

  async function listCustomComponents() {
    const db = await openDatabase();
    const transaction = db.transaction(CUSTOM_STORE, "readonly");
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore(CUSTOM_STORE).getAll());
    await done;
    return records.sort(function (a, b) {
      return String(a.category || "").localeCompare(String(b.category || ""), "he") ||
        String(a.name || "").localeCompare(String(b.name || ""), "he");
    });
  }

  async function deleteCustomComponent(id) {
    const db = await openDatabase();
    const transaction = db.transaction(CUSTOM_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(CUSTOM_STORE).delete(String(id));
    await done;
  }

  async function getStorageStatus() {
    const estimate = navigator.storage && navigator.storage.estimate
      ? await navigator.storage.estimate()
      : null;
    return {
      supported: "indexedDB" in window,
      persistent: navigator.storage && navigator.storage.persisted
        ? await navigator.storage.persisted()
        : null,
      usage: estimate ? estimate.usage : null,
      quota: estimate ? estimate.quota : null
    };
  }

  async function requestPersistentStorage() {
    if (!navigator.storage || !navigator.storage.persist) return false;
    return navigator.storage.persist();
  }

  window.SimulationStorage = Object.freeze({
    open: openDatabase,
    saveProject: saveProject,
    loadProject: loadProject,
    loadVersions: loadVersions,
    listProjects: listProjects,
    listVersions: listVersions,
    restoreVersion: restoreVersion,
    deleteProject: deleteProject,
    saveCustomComponent: saveCustomComponent,
    listCustomComponents: listCustomComponents,
    deleteCustomComponent: deleteCustomComponent,
    getStorageStatus: getStorageStatus,
    requestPersistentStorage: requestPersistentStorage
  });
})();