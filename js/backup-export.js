/* Simulation Lab device-data backup export.
   Read-only: this module never writes to IndexedDB or localStorage and
   never deletes data. Restore is intentionally not implemented here; the
   exported format preserves store names, keys and values for a future,
   separately approved restore flow. */
(function (root) {
  "use strict";

  var APP_VERSION = "v62";
  var DB_NAME = "simulation-lab-test-local";
  var EXPECTED_STORES = ["projects", "versions", "customComponents"];
  var INTERNAL_BACKUP_NAMESPACE = "simulation-lab-backup";
  var EXPORTABLE_LOCAL_KEYS = Object.freeze({
    "simulation-lab-creation-v1": true,
    "simulation-lab-touch-options": true
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" &&
      Object.prototype.toString.call(value) === "[object Object]";
  }

  function utf8ByteLength(value) {
    return new TextEncoder().encode(value).byteLength;
  }

  function bytesToBase64(bytes) {
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return root.btoa(binary);
  }

  async function encodeValue(value, ancestors, depth) {
    if (value === null || value === undefined ||
        typeof value === "string" || typeof value === "number" ||
        typeof value === "boolean") {
      return value === undefined ? { "$type": "undefined" } : value;
    }
    if (typeof value === "bigint") return { "$type": "BigInt", value: String(value) };
    if (typeof value !== "object") return { "$type": "String", value: String(value) };

    ancestors = ancestors || [];
    depth = depth || 0;
    if (depth > 100) throw new Error("מבנה הנתונים מקונן עמוק מדי לייצוא בטוח.");
    if (ancestors.indexOf(value) !== -1) {
      throw new Error("נמצאה הפניה מעגלית בנתוני הגיבוי; הייצוא נעצר כדי למנוע קובץ פגום.");
    }
    ancestors.push(value);
    try {
      if (Object.prototype.toString.call(value) === "[object Date]") {
        return { "$type": "Date", value: value.toISOString() };
      }
      if (Object.prototype.toString.call(value) === "[object ArrayBuffer]") {
        return { "$type": "ArrayBuffer", base64: bytesToBase64(new Uint8Array(value)) };
      }
      if (typeof ArrayBuffer !== "undefined" && value instanceof DataView) {
        return {
          "$type": "DataView",
          base64: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
        };
      }
      if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) {
        var viewBytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        return {
          "$type": "TypedArray",
          constructor: value.constructor && value.constructor.name,
          base64: bytesToBase64(viewBytes)
        };
      }
      if (typeof File !== "undefined" && value instanceof File) {
        var fileBuffer = await value.arrayBuffer();
        return {
          "$type": "File", name: value.name, lastModified: value.lastModified,
          mimeType: value.type || "", base64: bytesToBase64(new Uint8Array(fileBuffer))
        };
      }
      if (typeof Blob !== "undefined" && value instanceof Blob) {
        var buffer = await value.arrayBuffer();
        return {
          "$type": "Blob",
          mimeType: value.type || "",
          base64: bytesToBase64(new Uint8Array(buffer))
        };
      }
      if (value instanceof Map) {
        var mapEntries = [];
        for (var pair of value.entries()) {
          mapEntries.push([
            await encodeValue(pair[0], ancestors, depth + 1),
            await encodeValue(pair[1], ancestors, depth + 1)
          ]);
        }
        return { "$type": "Map", entries: mapEntries };
      }
      if (value instanceof Set) {
        var setValues = [];
        for (var item of value.values()) {
          setValues.push(await encodeValue(item, ancestors, depth + 1));
        }
        return { "$type": "Set", values: setValues };
      }
      if (value instanceof RegExp) {
        return { "$type": "RegExp", source: value.source, flags: value.flags };
      }
      if (Array.isArray(value)) {
        var outArray = [];
        for (var i = 0; i < value.length; i++) {
          outArray.push(await encodeValue(value[i], ancestors, depth + 1));
        }
        return outArray;
      }
      if (isPlainObject(value)) {
        var out = {};
        var keys = Object.keys(value);
        for (var j = 0; j < keys.length; j++) {
          Object.defineProperty(out, keys[j], {
            value: await encodeValue(value[keys[j]], ancestors, depth + 1),
            enumerable: true, configurable: true, writable: true
          });
        }
        if (Object.prototype.hasOwnProperty.call(value, "$type")) {
          return { "$type": "Object", value: out };
        }
        return out;
      }
      return { "$type": "String", value: String(value) };
    } finally {
      ancestors.pop();
    }
  }

  function parseMaybeJson(raw) {
    if (typeof raw !== "string") return null;
    try { return JSON.parse(raw); } catch (error) { return null; }
  }

  async function buildBackupPayload(input) {
    input = input || {};
    var exportedAt = input.exportedAt || new Date().toISOString();
    var database = input.indexedDB || {};
    var stores = database.stores || {};
    var storeNames = Object.keys(stores).sort();
    var encodedStores = {};
    var storeCounts = {};
    var totalRecords = 0;

    for (var i = 0; i < storeNames.length; i++) {
      var name = storeNames[i];
      var entries = stores[name] || [];
      if (name === "versions") {
        /* Internal recovery chains are device-local protection data, not
           user project versions. Excluding them prevents recursive backup
           growth and avoids exporting duplicate recovery archives. */
        entries = entries.filter(function (entry) {
          return !(entry && entry.value && entry.value.projectId === INTERNAL_BACKUP_NAMESPACE);
        });
      }
      var encodedEntries = [];
      for (var j = 0; j < entries.length; j++) {
        encodedEntries.push({
          key: await encodeValue(entries[j].key),
          value: await encodeValue(entries[j].value)
        });
      }
      encodedStores[name] = encodedEntries;
      storeCounts[name] = encodedEntries.length;
      totalRecords += encodedEntries.length;
    }
    EXPECTED_STORES.forEach(function (name) {
      if (!(name in storeCounts)) storeCounts[name] = 0;
      if (!(name in encodedStores)) encodedStores[name] = [];
    });

    var localEntries = input.localStorage || [];
    var encodedLocal = [];
    for (var k = 0; k < localEntries.length; k++) {
      encodedLocal.push({
        key: String(localEntries[k].key),
        value: localEntries[k].value === null ? null : String(localEntries[k].value),
        parsedValue: parseMaybeJson(localEntries[k].value)
      });
    }

    return {
      format: "simulation-lab-device-backup",
      formatVersion: 1,
      app: "Simulation Lab",
      appVersion: input.appVersion || APP_VERSION,
      exportedAt: exportedAt,
      counts: {
        indexedDBStores: storeNames.length,
        indexedDBRecords: totalRecords,
        indexedDBByStore: storeCounts,
        localStorageKeys: encodedLocal.length
      },
      indexedDB: {
        name: database.name || DB_NAME,
        version: database.version === undefined ? null : database.version,
        exists: database.exists !== false,
        stores: encodedStores
      },
      localStorage: encodedLocal
    };
  }

  function requestResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () {
        reject(request.error || new Error("IndexedDB request failed"));
      };
    });
  }

  async function databaseExists() {
    if (!root.indexedDB) throw new Error("המכשיר אינו תומך ב־IndexedDB.");
    if (typeof root.indexedDB.databases === "function") {
      try {
        var databases = await root.indexedDB.databases();
        return databases.some(function (db) { return db.name === DB_NAME; });
      } catch (error) {
        /* Fall through to a non-creating existence probe. */
      }
    }
    return new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(DB_NAME);
      var missing = false;
      req.onupgradeneeded = function () {
        missing = true;
        try { req.transaction.abort(); } catch (e) {}
      };
      req.onsuccess = function () {
        req.result.close();
        resolve(!missing);
      };
      req.onerror = function () {
        if (missing || (req.error && req.error.name === "AbortError")) resolve(false);
        else reject(req.error || new Error("לא ניתן לבדוק אם מסד הנתונים קיים."));
      };
      req.onblocked = function () {
        reject(new Error("בדיקת קיום מסד הנתונים נחסמה. לא בוצע ייצוא."));
      };
    });
  }

  async function readIndexedDB() {
    var exists = await databaseExists();
    if (!exists) {
      return { name: DB_NAME, version: null, exists: false, stores: {} };
    }
    var db = await requestResult(root.indexedDB.open(DB_NAME));
    try {
      var storeNames = Array.prototype.slice.call(db.objectStoreNames).sort();
      var stores = {};
      if (storeNames.length) {
        var transaction = db.transaction(storeNames, "readonly");
        var done = new Promise(function (resolve, reject) {
          transaction.oncomplete = resolve;
          transaction.onabort = transaction.onerror = function () {
            reject(transaction.error || new Error("קריאת IndexedDB נכשלה."));
          };
        });
        var reads = storeNames.map(async function (name) {
          var store = transaction.objectStore(name);
          var values = await requestResult(store.getAll());
          var keys = await requestResult(store.getAllKeys());
          stores[name] = values.map(function (value, index) {
            return { key: keys[index], value: value };
          });
        });
        await Promise.all(reads);
        await done;
      }
      return { name: db.name, version: db.version, exists: true, stores: stores };
    } finally {
      db.close();
    }
  }

  function readLocalStorage() {
    var entries = [];
    if (!root.localStorage) return entries;
    try {
      for (var i = 0; i < root.localStorage.length; i++) {
        var key = root.localStorage.key(i);
        if (key !== null && Object.prototype.hasOwnProperty.call(EXPORTABLE_LOCAL_KEYS, key)) {
          entries.push({ key: key, value: root.localStorage.getItem(key) });
        }
      }
    } catch (error) {
      throw new Error("קריאת localStorage נכשלה; הגיבוי נעצר כדי לא לייצא נתונים חלקיים: " + error.message);
    }
    entries.sort(function (a, b) { return a.key.localeCompare(b.key); });
    return entries;
  }

  function backupFilename(exportedAt) {
    var stamp = String(exportedAt || new Date().toISOString())
      .replace(/[:.]/g, "-").replace("T", "_").replace("Z", "");
    return "simulation-lab-backup-" + stamp + ".json";
  }

  async function readPayload() {
    var exportedAt = new Date().toISOString();
    return buildBackupPayload({
      exportedAt: exportedAt,
      appVersion: APP_VERSION,
      indexedDB: await readIndexedDB(),
      localStorage: readLocalStorage()
    });
  }

  async function createBackupFile() {
    var exportedAt = new Date().toISOString();
    var payload = await readPayload();
    var text = JSON.stringify(payload, null, 2);
    /* Verify the exact text we hand to the user parses as JSON. */
    JSON.parse(text);
    var filename = backupFilename(exportedAt);
    var blob = new Blob([text], { type: "application/json" });
    var file = null;
    try {
      file = new File([blob], filename, { type: "application/json" });
    } catch (error) {
      file = null;
    }
    return { payload: payload, text: text, blob: blob, file: file, filename: filename, bytes: utf8ByteLength(text) };
  }

  function downloadBackup(backup) {
    var url = URL.createObjectURL(backup.blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = backup.filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return "download";
  }

  async function exportBackup() {
    var backup = await createBackupFile();
    var method = "download";
    if (backup.file && root.navigator && typeof root.navigator.share === "function" &&
        typeof root.navigator.canShare === "function" &&
        root.navigator.canShare({ files: [backup.file] })) {
      try {
        await root.navigator.share({
          files: [backup.file],
          title: "גיבוי Simulation Lab",
          text: "קובץ גיבוי נתוני Simulation Lab"
        });
        method = "share";
      } catch (error) {
        if (error && error.name === "AbortError") {
          return { cancelled: true, payload: backup.payload, filename: backup.filename };
        }
        method = downloadBackup(backup);
      }
    } else {
      method = downloadBackup(backup);
    }
    return {
      cancelled: false,
      method: method,
      payload: backup.payload,
      filename: backup.filename,
      bytes: backup.blob.size
    };
  }

  root.SimulationBackup = Object.freeze({
    appVersion: APP_VERSION,
    buildBackupPayload: buildBackupPayload,
    readPayload: readPayload,
    createBackupFile: createBackupFile,
    exportBackup: exportBackup,
    backupFilename: backupFilename,
    encodeValue: encodeValue
  });
})(typeof window !== "undefined" ? window : globalThis);
