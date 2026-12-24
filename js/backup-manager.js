/* Simulation Lab automatic backup & restore (local stage, unpublished).
   Internal backups live in the EXISTING IndexedDB "versions" store under a
   reserved projectId namespace — no new object store, no schema migration,
   no move of localStorage data. Internal backup protects against ordinary
   faults only; it shares the site's storage, so deleting site data removes
   it too. The external .simlab archive is independent and is saved to
   Files (or any destination the user picks, e.g. MEGA / Google Drive in a
   future stage — no connection or upload here) only on a user tap, because
   iOS does not allow silent background writes to Files. */
(function (root) {
  "use strict";
  var NS = "simulation-lab-backup";
  var META_KEY = "simulation-lab-backup-meta-v1";
  var CREATION_KEY = "simulation-lab-creation-v1";
  /* Only application data/settings are restorable. Update timestamps and
     backup metadata are device-local control state and must never be imported. */
  var RESTORABLE_LOCAL_KEYS = Object.freeze({
    "simulation-lab-creation-v1": true,
    "simulation-lab-touch-options": true
  });
  var MAX_CHAIN = 20;
  var KEEP_FULL_CHAINS = 3;
  var MIN_BUDGET_BYTES = 50 * 1024 * 1024;
  var MAX_BUDGET_BYTES = 500 * 1024 * 1024;
  var MAX_IMPORT_BYTES = 64 * 1024 * 1024;
  var MAX_DEPTH = 100;
  var MAX_ENTRIES = 200000;
  var MAX_MESH_NUMBERS = 20000000;
  var KNOWN_STORES = { projects: true, versions: true, customComponents: true };
  var POLICY_TEXT = "נשמרות עד " + KEEP_FULL_CHAINS + " שרשראות גיבוי מלאות " +
    "(מלא + עד " + (MAX_CHAIN - 1) + " הדרגתיים). רוטציה מוחקת רק שרשרת ישנה " +
    "מעבר למדיניות ורק אחרי שגיבוי חדש נוצר ואומת. הגיבוי התקין האחרון לעולם " +
    "אינו נמחק כדי לפנות מקום.";

  function canonical(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    return "{" + Object.keys(value).sort().map(function (k) {
      return JSON.stringify(k) + ":" + canonical(value[k]);
    }).join(",") + "}";
  }
  async function sha256(text) {
    var subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error("SHA-256 אינו זמין במכשיר זה.");
    var buf = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
  }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function byteLength(text) { return new TextEncoder().encode(text).length; }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function newId(prefix) {
    return prefix + "-" + Date.now().toString(36) + "-" +
      Math.random().toString(36).slice(2, 10);
  }

  /* Iterative structural validation: depth / breadth limits before any
     recursive canonicalisation, so a hostile or corrupt file cannot blow
     the stack. Returns total node count. */
  function validateStructure(value, maxDepth) {
    var stack = [{ v: value, d: 0 }], nodes = 0;
    while (stack.length) {
      var item = stack.pop();
      if (++nodes > 5000000) throw new Error("הקובץ גדול מדי לעיבוד בטוח.");
      if (item.v && typeof item.v === "object") {
        if (item.d > (maxDepth || MAX_DEPTH)) throw new Error("מבנה הקובץ מקונן עמוק מדי.");
        if (Array.isArray(item.v) && item.v.length > MAX_MESH_NUMBERS) {
          throw new Error("מערך נתונים / Mesh בקובץ חריג בגודלו. לא שונה דבר.");
        }
        if (item.v.mesh && typeof item.v.mesh === "object") {
          var meshNums = ((item.v.mesh.positions || []).length || 0) +
            ((item.v.mesh.indices || []).length || 0);
          if (meshNums > MAX_MESH_NUMBERS) throw new Error("נתוני Mesh בקובץ חריגים בגודלם. לא שונה דבר.");
        }
        var vals = Array.isArray(item.v) ? item.v : Object.values(item.v);
        for (var i = 0; i < vals.length; i++) stack.push({ v: vals[i], d: item.d + 1 });
      }
    }
    return nodes;
  }
  function validatePayload(payload) {
    if (!payload || typeof payload !== "object" ||
        payload.format !== "simulation-lab-device-backup" ||
        !payload.indexedDB || typeof payload.indexedDB !== "object" ||
        !payload.indexedDB.stores || typeof payload.indexedDB.stores !== "object" ||
        !Array.isArray(payload.localStorage)) {
      throw new Error("מבנה הגיבוי אינו תקין. לא שונה דבר.");
    }
    if (payload.formatVersion !== 1) {
      throw new Error("גרסת פורמט גיבוי לא נתמכת: " + payload.formatVersion + ". לא שונה דבר.");
    }
    var total = 0;
    var seenStores = Object.create(null);
    Object.keys(payload.indexedDB.stores).forEach(function (store) {
      if (!Object.prototype.hasOwnProperty.call(KNOWN_STORES, store)) {
        throw new Error("קובץ הגיבוי מכיל מאגר לא מוכר: " + store + ". לא שונה דבר.");
      }
      if (seenStores[store]) throw new Error("מאגר כפול בקובץ הגיבוי: " + store + ".");
      seenStores[store] = true;
      var arr = payload.indexedDB.stores[store];
      if (!Array.isArray(arr)) throw new Error("מבנה הגיבוי אינו תקין (store " + store + ").");
      total += arr.length;
      var seenKeys = Object.create(null);
      arr.forEach(function (e) {
        if (!e || typeof e !== "object" || !("key" in e) || !("value" in e)) {
          throw new Error("רשומת גיבוי פגומה ב־" + store + ". לא שונה דבר.");
        }
        var key = canonical(e.key);
        if (Object.prototype.hasOwnProperty.call(seenKeys, key)) {
          throw new Error("מפתח כפול בקובץ הגיבוי ב־" + store + ". לא שונה דבר.");
        }
        seenKeys[key] = true;
      });
    });
    var seenLocalKeys = Object.create(null);
    payload.localStorage.forEach(function (e) {
      if (!e || typeof e.key !== "string") throw new Error("רשומת localStorage פגומה בגיבוי.");
      if (!Object.prototype.hasOwnProperty.call(RESTORABLE_LOCAL_KEYS, e.key)) {
        throw new Error("קובץ הגיבוי מכיל מפתח localStorage שאינו מאושר לשחזור: " + e.key + ". לא שונה דבר.");
      }
      if (Object.prototype.hasOwnProperty.call(seenLocalKeys, e.key)) {
        throw new Error("מפתח localStorage כפול בקובץ הגיבוי. לא שונה דבר.");
      }
      seenLocalKeys[e.key] = true;
    });
    if (total + payload.localStorage.length > MAX_ENTRIES) {
      throw new Error("בגיבוי יותר מדי רשומות לעיבוד בטוח. לא שונה דבר.");
    }
    validateStructure(payload);
    return payload;
  }

  /* Decode values encoded by backup-export ($type markers). */
  function decodeValue(value, ignoreMarker) {
    if (Array.isArray(value)) return value.map(function (item) { return decodeValue(item); });
    if (value && typeof value === "object") {
      if (!ignoreMarker) {
        if (value.$type === "undefined") return undefined;
        if (value.$type === "Date") return new Date(value.value);
        if (value.$type === "String") return value.value;
        if (value.$type === "BigInt") {
          if (typeof BigInt !== "function") throw new Error("BigInt אינו נתמך בדפדפן זה.");
          return BigInt(value.value);
        }
        if (value.$type === "RegExp") return new RegExp(value.source, value.flags || "");
        if (value.$type === "Map") {
          var decodedMap = new Map();
          (value.entries || []).forEach(function (pair) {
            if (!Array.isArray(pair) || pair.length !== 2) throw new Error("נתוני Map פגומים בגיבוי.");
            decodedMap.set(decodeValue(pair[0]), decodeValue(pair[1]));
          });
          return decodedMap;
        }
        if (value.$type === "Set") {
          var decodedSet = new Set();
          (value.values || []).forEach(function (item) { decodedSet.add(decodeValue(item)); });
          return decodedSet;
        }
        if (value.$type === "Object") return decodeValue(value.value, true);
        if (value.$type === "ArrayBuffer" || value.$type === "TypedArray" ||
            value.$type === "DataView" || value.$type === "Blob" || value.$type === "File") {
          var bin = root.atob(value.base64 || "");
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          if (value.$type === "ArrayBuffer") return bytes.buffer;
          if (value.$type === "DataView") return new DataView(bytes.buffer);
          if (value.$type === "Blob") return new Blob([bytes], { type: value.mimeType || "" });
          if (value.$type === "File") {
            return typeof File === "function"
              ? new File([bytes], value.name || "backup-file", {
                  type: value.mimeType || "", lastModified: value.lastModified || 0
                })
              : new Blob([bytes], { type: value.mimeType || "" });
          }
          var typedArrayConstructors = {
            Int8Array: Int8Array, Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray,
            Int16Array: Int16Array, Uint16Array: Uint16Array, Int32Array: Int32Array,
            Uint32Array: Uint32Array, Float32Array: Float32Array, Float64Array: Float64Array,
            BigInt64Array: typeof BigInt64Array === "undefined" ? null : BigInt64Array,
            BigUint64Array: typeof BigUint64Array === "undefined" ? null : BigUint64Array
          };
          var Ctor = typedArrayConstructors[value.constructor];
          if (value.$type === "TypedArray" && typeof Ctor !== "function") {
            throw new Error("סוג TypedArray אינו נתמך בקובץ הגיבוי.");
          }
          if (value.$type === "TypedArray" && bytes.byteLength % Ctor.BYTES_PER_ELEMENT !== 0) {
            throw new Error("נתוני TypedArray פגומים בקובץ הגיבוי.");
          }
          return value.$type === "TypedArray" ? new Ctor(bytes.buffer) : bytes.buffer;
        }
      }
      var out = {};
      Object.keys(value).forEach(function (k) {
        Object.defineProperty(out, k, {
          value: decodeValue(value[k]), enumerable: true, configurable: true, writable: true
        });
      });
      return out;
    }
    return value;
  }

  /* Flatten a device payload into independently hashed entries.
     Backup-namespace records and backup meta are excluded (no recursion). */
  function payloadEntries(payload) {
    var entries = {};
    var stores = (payload.indexedDB && payload.indexedDB.stores) || {};
    Object.keys(stores).forEach(function (store) {
      (stores[store] || []).forEach(function (e) {
        if (store === "versions" && e.value && e.value.projectId === NS) return;
        entries["idb:" + store + ":" + JSON.stringify(e.key)] = e;
      });
    });
    (payload.localStorage || []).forEach(function (e) {
      if (e.key === META_KEY) return;
      entries["local:" + e.key] = e;
    });
    return entries;
  }
  /* Hash in chunks, yielding to the UI between batches; each entry is
     canonicalised once and its size reused (no repeated whole-payload copies). */
  async function hashEntries(entries) {
    var hashes = {}, sizes = {}, keys = Object.keys(entries), batchBytes = 0;
    for (var i = 0; i < keys.length; i++) {
      var text = canonical(entries[keys[i]]);
      sizes[keys[i]] = byteLength(text);
      hashes[keys[i]] = await sha256(text);
      batchBytes += byteLength(text);
      if (batchBytes > 1024 * 1024) { batchBytes = 0; await tick(); }
    }
    return { hashes: hashes, sizes: sizes };
  }
  function diffEntries(prevHashes, entries, hashes) {
    var changed = {}, deleted = [];
    Object.keys(entries).forEach(function (k) {
      if (!prevHashes || prevHashes[k] !== hashes[k]) changed[k] = entries[k];
    });
    if (prevHashes) Object.keys(prevHashes).forEach(function (k) {
      if (!(k in entries)) deleted.push(k);
    });
    return { changed: changed, deleted: deleted };
  }
  function entriesToPayload(entries, base) {
    var payload = clone(base || {});
    payload.format = "simulation-lab-device-backup";
    payload.formatVersion = 1;
    payload.indexedDB = payload.indexedDB || { name: "simulation-lab-test-local", version: 2, exists: true, stores: {} };
    payload.indexedDB.stores = { projects: [], versions: [], customComponents: [] };
    payload.localStorage = [];
    Object.keys(entries).sort().forEach(function (k) {
      if (k.indexOf("idb:") === 0) {
        var rest = k.slice(4), i = rest.indexOf(":");
        var store = rest.slice(0, i);
        if (!payload.indexedDB.stores[store]) payload.indexedDB.stores[store] = [];
        payload.indexedDB.stores[store].push(entries[k]);
      } else if (k.indexOf("local:") === 0) payload.localStorage.push(entries[k]);
    });
    return payload;
  }

  /* .simlab v2: checksum covers the WHOLE document except the checksum
     field itself (format, version, createdAt, manifest, payload). */
  async function createSimlab(payload, createdAt) {
    validatePayload(payload);
    var entries = payloadEntries(payload);
    var hashed = await hashEntries(entries);
    var manifestEntries = Object.keys(entries).sort().map(function (k) {
      return { key: k, sha256: hashed.hashes[k], bytes: hashed.sizes[k] };
    });
    var doc = {
      format: "simulation-lab-archive", formatVersion: 2,
      createdAt: createdAt || new Date().toISOString(),
      manifest: { entries: manifestEntries, checksum: null },
      payload: payload
    };
    doc.manifest.checksum = await sha256(canonical(doc));
    return JSON.stringify(doc, null, 2);
  }
  async function parseSimlab(text, options) {
    options = options || {};
    var maxBytes = options.maxBytes || MAX_IMPORT_BYTES;
    if (typeof text !== "string") throw new Error("קובץ הגיבוי פגום: לא נקרא טקסט.");
    /* Size is measured in actual UTF-8 BYTES, before any processing. */
    var fileBytes = byteLength(text);
    if (fileBytes > maxBytes) {
      throw new Error("קובץ הגיבוי גדול מהמותר (" + Math.round(fileBytes / 1048576) +
        "MB בבתים, מותר עד " + Math.round(maxBytes / 1048576) + "MB). לא שונה דבר.");
    }
    var doc;
    try { doc = JSON.parse(text); } catch (e) { throw new Error("קובץ הגיבוי פגום או קטוע: אינו JSON תקין. לא שונה דבר."); }
    validateStructure(doc);
    if (!doc || doc.format !== "simulation-lab-archive" || !doc.manifest ||
        !Array.isArray(doc.manifest.entries) || !doc.payload) {
      throw new Error("קובץ הגיבוי פגום: פורמט לא מוכר. לא שונה דבר.");
    }
    if (doc.formatVersion === 2) {
      var claimed = doc.manifest.checksum;
      doc.manifest.checksum = null;
      var wholeChecksum = await sha256(canonical(doc));
      doc.manifest.checksum = claimed;
      if (!claimed || wholeChecksum !== claimed) {
        throw new Error("קובץ הגיבוי פגום: checksum של כל הקובץ אינו תואם. לא שונה דבר.");
      }
    } else if (doc.formatVersion === 1) {
      /* Legacy archives: checksum covered payload + manifest entries. */
      var body = { payload: doc.payload, entries: doc.manifest.entries };
      if (await sha256(canonical(body)) !== doc.manifest.checksum) {
        throw new Error("קובץ הגיבוי פגום: checksum אינו תואם. לא שונה דבר.");
      }
    } else {
      throw new Error("גרסת קובץ .simlab לא נתמכת: " + doc.formatVersion + ". לא שונה דבר.");
    }
    validatePayload(doc.payload);
    if (doc.manifest.entries.length > MAX_ENTRIES) {
      throw new Error("בקובץ יותר מדי קבצים/רשומות ב־manifest. לא שונה דבר.");
    }
    var manifestBytes = doc.manifest.entries.reduce(function (sum, m) {
      return sum + (m && typeof m.bytes === "number" ? m.bytes : 0);
    }, 0);
    if (manifestBytes > maxBytes) {
      throw new Error("הגודל המצטבר לאחר חילוץ חורג מהמותר (" +
        Math.round(manifestBytes / 1048576) + "MB). לא שונה דבר.");
    }
    var entries = payloadEntries(doc.payload);
    var hashed = await hashEntries(entries);
    var manifestKeys = {};
    for (var m of doc.manifest.entries) {
      if (!m || typeof m.key !== "string" || manifestKeys[m.key]) {
        throw new Error("manifest הגיבוי פגום. לא שונה דבר.");
      }
      manifestKeys[m.key] = true;
      if (hashed.hashes[m.key] !== m.sha256) {
        throw new Error("קובץ הגיבוי פגום: רשומה " + m.key + " אינה תואמת. לא שונה דבר.");
      }
    }
    Object.keys(entries).forEach(function (k) {
      if (!manifestKeys[k]) throw new Error("קובץ הגיבוי פגום: רשומה חסרה ב־manifest. לא שונה דבר.");
    });
    var extractedBytes = Object.keys(hashed.sizes).reduce(function (sum, k) {
      return sum + byteLength(canonical(entries[k]));
    }, 0);
    if (extractedBytes > maxBytes) {
      throw new Error("הגודל המצטבר של הנתונים לאחר חילוץ חורג מהמותר. לא שונה דבר.");
    }
    return doc;
  }

  /* Manager with injected backend (browser IDB or test fake).
     backend: readPayload(), fingerprint?(), listBackups(), putBackup(rec),
       getBackup(id), deleteBackup(id), getMeta(), setMeta(meta), estimate(),
       putRecords(store, records), deleteRecords(store, keys),
       getLocal(key), setLocal(key, value), removeLocal(key) */
  function createManager(backend, options) {
    options = options || {};
    var maxChain = options.maxChain || MAX_CHAIN;
    var keepChains = options.keepFullChains || KEEP_FULL_CHAINS;
    var queue = Promise.resolve();
    var debounceTimer = null, periodicTimer = null;

    function meta() { return backend.getMeta() || {}; }
    function setMeta(patch) {
      var m = Object.assign({}, meta(), patch);
      backend.setMeta(m); return m;
    }
    /* Explicit states: writing -> verifying -> valid; retiring during
       rotation. A point counts as valid ONLY when its whole chain back to
       a full backup is present and valid, so an interrupted rotation can
       never leave a listed point that cannot be reconstructed. */
    function completeValid(all) {
      var byId = {};
      all.forEach(function (r) { if (r.data && r.data.kind) byId[r.versionId] = r; });
      return all.filter(function (r) {
        if (!r.data || r.data.state !== "valid" || !r.data.kind) return false;
        var cur = r, guard = 0;
        while (cur && cur.data.kind !== "full") {
          if (guard++ > 1000 || !cur.data.baseId) return false;
          cur = byId[cur.data.baseId];
          if (!cur || !cur.data || cur.data.state !== "valid") return false;
        }
        return !!cur;
      }).sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
    }
    /* A rotation interrupted after marking a complete chain "retiring"
       (but before deleting it) recovers that chain to valid, preserving
       history. Incomplete retiring records stay excluded, never listed. */
    async function recoverInterruptedRotation() {
      var all = await backend.listBackups();
      var retiring = all.filter(function (r) { return r.data && r.data.state === "retiring"; });
      if (!retiring.length) return;
      var probe = all.map(function (r) {
        if (r.data && r.data.state === "retiring") {
          var c = clone(r); c.data.state = "valid"; return c;
        }
        return r;
      });
      var completeIds = {};
      completeValid(probe).forEach(function (r) { completeIds[r.versionId] = true; });
      for (var rec of retiring) {
        if (completeIds[rec.versionId]) {
          rec.data.state = "valid";
          await backend.putBackup(rec).catch(function () {});
        }
      }
    }
    async function validBackups() {
      await recoverInterruptedRotation();
      return completeValid(await backend.listBackups());
    }
    /* Group valid backups into chains (full + following deltas). */
    function chainsOf(valid) {
      var byId = {}, chains = [];
      valid.forEach(function (r) { byId[r.versionId] = r; });
      valid.forEach(function (r) {
        if (r.data.kind === "full") chains.push([r]);
      });
      valid.forEach(function (r) {
        if (r.data.kind !== "delta") return;
        var cur = r, guard = 0;
        while (cur && cur.data.kind !== "full" && guard++ < 1000) cur = byId[cur.data.baseId];
        if (cur) {
          var chain = chains.find(function (c) { return c[0].versionId === cur.versionId; });
          if (chain) chain.push(r);
        }
      });
      chains.forEach(function (c) {
        c.sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
      });
      return chains.sort(function (a, b) {
        return String(a[0].createdAt).localeCompare(String(b[0].createdAt));
      });
    }
    function recordBytes(rec) {
      if (rec.data && typeof rec.data.bytes === "number") return rec.data.bytes;
      return byteLength(canonical(rec.data || {}));
    }
    async function externalBytes() {
      var rec = await backend.getBackup("external-ready").catch(function () { return null; });
      return rec && rec.data && rec.data.text ? byteLength(rec.data.text) : 0;
    }
    /* Flexible budget from the real quota; never below the old 50MiB floor
       when quota is unknown, never a hard wall that deadlocks rotation. */
    function budgetFor(est) {
      if (options.budgetBytes) return options.budgetBytes;
      if (est && est.quota) {
        return Math.max(MIN_BUDGET_BYTES, Math.min(MAX_BUDGET_BYTES, Math.floor(est.quota * 0.3)));
      }
      return MIN_BUDGET_BYTES;
    }
    async function reconstruct(backupId) {
      var chain = [], seen = Object.create(null), cur = await backend.getBackup(backupId);
      while (cur) {
        if (seen[cur.versionId]) throw new Error("שרשרת גיבוי פגומה: מעגל.");
        seen[cur.versionId] = true; chain.unshift(cur);
        if (cur.data.kind === "full") break;
        cur = cur.data.baseId ? await backend.getBackup(cur.data.baseId) : null;
        if (!cur) throw new Error("שרשרת גיבוי פגומה: חסר גיבוי בסיס.");
      }
      var entries = Object.create(null);
      for (var rec of chain) {
        var d = rec.data;
        var expect = await sha256(canonical({ kind: d.kind, baseId: d.baseId || null,
          changed: d.changed, deleted: d.deleted, hashes: d.hashes }));
        if (expect !== d.checksum) throw new Error("גיבוי פגום: checksum אינו תואם (" + rec.versionId + ").");
        (d.deleted || []).forEach(function (k) { delete entries[k]; });
        Object.keys(d.changed || {}).forEach(function (k) { entries[k] = d.changed[k]; });
        await tick();
      }
      var hashed = await hashEntries(entries);
      var last = chain[chain.length - 1].data;
      if (canonical(hashed.hashes) !== canonical(last.hashes)) {
        throw new Error("גיבוי פגום: תוכן משוחזר אינו תואם ל־manifest.");
      }
      return entriesToPayload(entries, last.payloadMeta);
    }

    /* Consistent snapshot: fingerprint before/after the read; if the user
       edited during the read, retry. Editing is never blocked or lost —
       the backup simply represents one point in time or fails clearly. */
    async function readConsistentPayload() {
      for (var attempt = 0; attempt < 5; attempt++) {
        if (backend.snapshot) {
          /* Each snapshot includes its own payload and fingerprint. Two
             snapshots detect concurrent edits without a third full read. */
          var first = await backend.snapshot();
          var second = await backend.snapshot();
          if (first.fingerprint === second.fingerprint) return first.payload;
        } else {
          var before = backend.fingerprint ? await backend.fingerprint() : null;
          var payload = await backend.readPayload();
          var after = backend.fingerprint ? await backend.fingerprint() : null;
          if (!before || before === after) return payload;
        }
        await tick();
      }
      throw new Error("הנתונים השתנו בזמן יצירת הגיבוי. הגיבוי ינוסה שוב אוטומטית; העריכה לא נפגעה.");
    }

    async function doBackup(reason, opts) {
      opts = opts || {};
      var now = new Date().toISOString();
      try {
        /* Clear only incomplete temp records (writing/verifying) left by
           an interrupted backup; valid history is never touched here. */
        var stale = await backend.listBackups();
        for (var sr of stale) {
          if (sr.data && (sr.data.state === "writing" || sr.data.state === "verifying") &&
              String(sr.versionId).indexOf(":writing") > 0) {
            await backend.deleteBackup(sr.versionId).catch(function () {});
          }
        }
        var payload = await readConsistentPayload();
        validatePayload(payload);
        var entries = payloadEntries(payload);
        var hashed = await hashEntries(entries);
        var valid = await validBackups();
        var last = valid[valid.length - 1] || null;
        if (last && canonical(last.data.hashes) === canonical(hashed.hashes) &&
            reason !== "before-dangerous") {
          return { skipped: true, reason: "no-change", backupId: last.versionId };
        }
        var chainLen = 0, cur = last;
        var byId = Object.create(null); valid.forEach(function (r) { byId[r.versionId] = r; });
        while (cur && cur.data.kind !== "full") { chainLen++; cur = byId[cur.data.baseId]; }
        var kind = (!last || chainLen >= maxChain - 1) ? "full" : "delta";
        var diff = kind === "full"
          ? { changed: entries, deleted: [] }
          : diffEntries(last.data.hashes, entries, hashed.hashes);
        var id = newId("backup");
        var changedBytes = Object.keys(diff.changed)
          .reduce(function (s, k) { return s + (hashed.sizes[k] || 0); }, 0);
        var data = {
          state: "writing", kind: kind, baseId: kind === "delta" ? last.versionId : null,
          reason: reason || "automatic",
          purpose: reason === "before-dangerous" ? "protection" : "restore-point",
          createdAt: now,
          changed: diff.changed, deleted: diff.deleted, hashes: hashed.hashes,
          bytes: changedBytes + byteLength(canonical(hashed.hashes)) + 512,
          payloadMeta: { app: payload.app, appVersion: payload.appVersion, exportedAt: payload.exportedAt }
        };
        data.checksum = await sha256(canonical({ kind: data.kind, baseId: data.baseId,
          changed: data.changed, deleted: data.deleted, hashes: data.hashes }));
        /* Space check BEFORE writing. Projected size accounts for the
           retention rotation that will run only after verification, so a
           full budget cannot deadlock; nothing is deleted to make room. */
        var est = backend.estimate ? await backend.estimate().catch(function () { return null; }) : null;
        var budget = budgetFor(est);
        var chains = chainsOf(valid);
        var projectedChains = kind === "full" ? chains.length + 1 : chains.length;
        var rotateBytes = 0;
        if (projectedChains > keepChains) {
          chains.slice(0, projectedChains - keepChains).forEach(function (c) {
            c.forEach(function (r) { rotateBytes += recordBytes(r); });
          });
        }
        var usedByBackups = valid.reduce(function (s, r) { return s + recordBytes(r); }, 0) +
          await externalBytes();
        var projected = usedByBackups + data.bytes - rotateBytes;
        var quotaBlocked = est && est.quota && est.usage + data.bytes > est.quota * 0.95;
        if (projected > budget || quotaBlocked) {
          throw new Error("אין מספיק מקום לגיבוי בטוח (נדרש כ־" +
            Math.ceil(data.bytes / 1048576) + "MB, תקציב גיבויים " +
            Math.round(budget / 1048576) + "MB). הגיבוי התקין האחרון נשמר ולא נמחק דבר. " +
            "פתרונות: שמור קובץ .simlab ב״קבצים״, פנה מקום במכשיר, או מחק נקודות ישנות ידנית מהרשימה.");
        }
        /* Safe write: temp key -> read back & verify -> final valid. */
        var tempId = id + ":writing";
        await backend.putBackup({ versionId: tempId, projectId: NS, createdAt: now, reason: "backup-writing", data: data });
        data.state = "verifying";
        await backend.putBackup({ versionId: tempId, projectId: NS, createdAt: now, reason: "backup-verifying", data: data });
        var readBack = await backend.getBackup(tempId);
        var verify = readBack && readBack.data && await sha256(canonical({ kind: readBack.data.kind,
          baseId: readBack.data.baseId, changed: readBack.data.changed,
          deleted: readBack.data.deleted, hashes: readBack.data.hashes }));
        if (!readBack || verify !== data.checksum) {
          await backend.deleteBackup(tempId).catch(function () {});
          throw new Error("אימות הגיבוי החדש נכשל. הגיבוי התקין הקודם נשמר.");
        }
        data.state = "valid";
        await backend.putBackup({ versionId: id, projectId: NS, projectName: "גיבוי אוטומטי",
          createdAt: now, reason: "backup-valid", data: data, schemaVersion: 1 });
        await backend.deleteBackup(tempId).catch(function () {});
        /* Retention rotation AFTER the new backup is verified: keep the
           newest KEEP_FULL_CHAINS chains, never the last valid alone. */
        var allChains = chainsOf(await validBackups());
        if (allChains.length > keepChains) {
          var excess = allChains.length - keepChains;
          var doomed = [];
          for (var ci = 0; ci < allChains.length && doomed.length < excess; ci++) {
            var cand = allChains[ci];
            /* Never rotate away a chain containing the point the user
               selected for restore, nor the chain just created. */
            if (opts.protectBackupId && cand.some(function (r) { return r.versionId === opts.protectBackupId; })) continue;
            if (cand.some(function (r) { return r.versionId === id; })) continue;
            doomed.push(cand);
          }
          for (var chain of doomed) {
            /* Mark every record successfully before deleting anything.
               If marking fails, stop rotation and preserve the full chain. */
            for (var rec of chain) {
              rec.data.state = "retiring";
              await backend.putBackup(rec);
            }
            /* Delete newest-first. Any failure is surfaced; a complete
               retiring chain can recover, while an incomplete chain is
               excluded from restore points. */
            var reversed = chain.slice().reverse();
            for (var old of reversed) await backend.deleteBackup(old.versionId);
          }
        }
        setMeta({ lastInternalAt: now, lastBackupId: id, lastFailureReason: null });
        /* Prepare external .simlab automatically; sharing needs a user tap. */
        try {
          var text = await createSimlab(entriesToPayload(entries, data.payloadMeta), now);
          await parseSimlab(text);
          await backend.putBackup({ versionId: "external-ready:writing", projectId: NS, createdAt: now,
            reason: "external-writing", data: { state: "writing", text: text } });
          var extBack = await backend.getBackup("external-ready:writing");
          if (extBack && extBack.data.text === text) {
            await backend.putBackup({ versionId: "external-ready", projectId: NS, createdAt: now,
              reason: "external-ready", data: { state: "valid", text: text, createdAt: now }, schemaVersion: 1 });
            await backend.deleteBackup("external-ready:writing").catch(function () {});
            setMeta({ externalReadyAt: now, externalPending: true });
            if (typeof root.dispatchEvent === "function" && typeof root.CustomEvent === "function") {
              root.dispatchEvent(new root.CustomEvent("simulation:backup-external-ready", { detail: { createdAt: now } }));
            }
          }
        } catch (e) {
          setMeta({ lastFailureAt: new Date().toISOString(),
            lastFailureReason: "הכנת קובץ חיצוני נכשלה: " + e.message });
        }
        return { backupId: id, kind: kind, createdAt: now, bytes: data.bytes };
      } catch (e) {
        setMeta({ lastFailureAt: new Date().toISOString(), lastFailureReason: e.message });
        throw e;
      }
    }
    function backup(reason, opts) {
      var run = queue.then(function () { return doBackup(reason, opts); });
      queue = run.catch(function () {});
      return run;
    }
    function schedule(reason) {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(function () { backup(reason || "significant-change").catch(function () {}); }, 3000);
    }
    async function listRestorePoints() {
      var valid = await validBackups();
      return valid.map(function (r) {
        return { id: r.versionId, kind: r.data.kind, createdAt: r.createdAt,
          state: r.data.state, purpose: r.data.purpose ||
            (r.data.reason === "before-dangerous" ? "protection" : "restore-point"),
          reason: r.data.reason || null, bytes: recordBytes(r) };
      }).reverse();
    }
    /* Manual pruning only, with explicit user confirmation. The newest
       chain (last valid) is never pruned. */
    async function pruneOldBackups(opts) {
      if (!opts || opts.userConfirmed !== true) {
        throw new Error("מחיקת נקודות גיבוי דורשת אישור מפורש.");
      }
      var chains = chainsOf(await validBackups());
      var keep = Math.max(1, opts.keepFullChains || 1);
      var doomed = chains.slice(0, Math.max(0, chains.length - keep));
      var removed = 0;
      for (var chain of doomed) {
        for (var rec of chain) {
          rec.data.state = "retiring";
          await backend.putBackup(rec);
        }
        for (var rec of chain.slice().reverse()) {
          await backend.deleteBackup(rec.versionId);
          removed++;
        }
      }
      return { removed: removed, remainingChains: Math.min(chains.length, keep) };
    }
    /* ---- Full restore into a NEW environment, never overwriting ----
       Every project / version / custom component / creation project+model
       is restored under a fresh id. A mapping table remaps ALL internal
       references consistently: component ids, connections, assembly
       nodes/joints, custom refs, creation model/part refs. Orphan or
       duplicate references fail BEFORE any write; any later failure rolls
       back everything added. Success is reported only after read-back
       verification of every restored record. The source payload (and the
       backup itself) is never mutated. */
    var REF_KEYS = { id: 1, customId: 1, componentId: 1, projectId: 1, versionId: 1,
      parentId: 1, rootId: 1, modelRef: 1, modelId: 1, projectRef: 1, ref: 1,
      sourceId: 1, targetId: 1, definitionId: 1, baseId: 1, a: 1, b: 1 };
    function remapRefs(node, map) {
      if (Array.isArray(node)) { node.forEach(function (v) { remapRefs(v, map); }); return; }
      if (node && typeof node === "object") {
        Object.keys(node).forEach(function (k) {
          var v = node[k];
          if (typeof v === "string" && map[v] &&
              (Object.prototype.hasOwnProperty.call(REF_KEYS, k) || /Ref$/.test(k) || /Id$/.test(k))) node[k] = map[v];
          else if (typeof v === "string" && k === "id" && v.indexOf("component:") === 0 &&
                   map[v.slice(10)]) node[k] = "component:" + map[v.slice(10)];
          else remapRefs(v, map);
        });
      }
    }
    async function restorePayloadToNewEnvironment(payload) {
      validatePayload(payload);
      var stores = payload.indexedDB.stores;
      Object.keys(stores).forEach(function (store) {
        if (!Object.prototype.hasOwnProperty.call(KNOWN_STORES, store) && (stores[store] || []).length) {
          throw new Error("בגיבוי נתונים מסוג לא מוכר (" + store + ") שאי אפשר לשחזר במלואם. השחזור בוטל, לא שונה דבר.");
        }
      });
      var stamp = new Date().toLocaleString("he-IL");
      var errors = [];
      function dupCheck(ids, label) {
        var seen = Object.create(null);
        ids.forEach(function (id) {
          if (seen[id]) errors.push("מזהה כפול ב" + label + ": " + id);
          seen[id] = true;
        });
      }
      /* --- Mapping tables (source ids untouched in the backup) --- */
      var projectMap = Object.create(null), customMap = Object.create(null),
        versionMap = Object.create(null), creationMap = Object.create(null);
      var rawProjects = (stores.projects || []).map(function (e) { return decodeValue(clone(e.value)); });
      var rawCustoms = (stores.customComponents || []).map(function (e) { return decodeValue(clone(e.value)); });
      var rawVersions = (stores.versions || []).map(function (e) { return decodeValue(clone(e.value)); })
        .filter(function (v) { return v && v.projectId !== NS; });
      dupCheck(rawProjects.map(function (p, i) { return String(p.id || (stores.projects[i] || {}).key); }), "פרויקטים");
      dupCheck(rawCustoms.map(function (c, i) { return String(c.id || (stores.customComponents[i] || {}).key); }), "רכיבים אישיים");
      dupCheck(rawVersions.map(function (v) { return String(v.versionId); }), "גרסאות");
      rawProjects.forEach(function (p, i) {
        projectMap[String(p.id || stores.projects[i].key)] = newId("restored-project");
      });
      rawCustoms.forEach(function (c, i) {
        customMap[String(c.id || stores.customComponents[i].key)] = newId("restored-custom");
      });
      rawVersions.forEach(function (v) {
        if (!projectMap[v.projectId]) errors.push("גרסה " + v.versionId + " מפנה לפרויקט חסר " + v.projectId);
        versionMap[String(v.versionId)] = newId("restored-version");
      });
      /* Creation items first (ids needed for modelRef remapping). */
      var creationEntry = null;
      payload.localStorage.forEach(function (le) { if (le.key === CREATION_KEY) creationEntry = le; });
      var incomingCreation = null;
      if (creationEntry) {
        try { incomingCreation = JSON.parse(creationEntry.value || "{}"); } catch (e) { incomingCreation = null; }
        if (!incomingCreation || typeof incomingCreation !== "object") {
          throw new Error("נתוני היצירה בגיבוי פגומים. לא שונה דבר.");
        }
        ["projects", "models"].forEach(function (kind) {
          Object.keys(incomingCreation[kind] || {}).forEach(function (oldId) {
            if (creationMap[oldId]) errors.push("מזהה יצירה כפול: " + oldId);
            creationMap[oldId] = newId("restored-creation");
          });
        });
      }
      /* Component ids: consistent per source project across the project
         and all its versions. */
      var compMaps = Object.create(null);
      function compMapFor(oldProjectId) {
        if (!Object.prototype.hasOwnProperty.call(compMaps, oldProjectId)) {
          compMaps[oldProjectId] = Object.create(null);
        }
        return compMaps[oldProjectId];
      }
      function mapComponent(oldProjectId, oldCompId) {
        var m = compMapFor(oldProjectId);
        if (!Object.prototype.hasOwnProperty.call(m, oldCompId)) {
          m[oldCompId] = newId("restored-component");
        }
        return m[oldCompId];
      }
      function prepareProjectData(data, oldProjectId, label) {
        if (!data || typeof data !== "object") return data;
        var comps = Array.isArray(data.components) ? data.components : [];
        dupCheck(comps.map(function (c) { return String(c && c.id); }), "רכיבי " + label);
        comps.forEach(function (c) { if (c && c.id) mapComponent(oldProjectId, String(c.id)); });
        comps.forEach(function (c) {
          if (c && typeof c.customId === "string" && c.customId &&
              !Object.prototype.hasOwnProperty.call(customMap, c.customId)) {
            errors.push("רכיב ב" + label + " מפנה לרכיב אישי חסר: " + c.customId);
          }
        });
        (Array.isArray(data.connections) ? data.connections : []).forEach(function (conn) {
          ["a", "b"].forEach(function (side) {
            var ref = conn && conn[side] && conn[side].componentId;
            if (!ref || !compMapFor(oldProjectId)[String(ref)]) {
              errors.push("חיבור ב" + label + " מפנה לרכיב חסר: " + ref);
            }
          });
          if (conn && conn.id) conn.id = newId("restored-connection");
        });
        if (data.assembly && typeof data.assembly === "object") {
          var nodeMap = Object.create(null);
          (data.assembly.nodes || []).forEach(function (n) {
            if (n && n.id) {
              var raw = String(n.id);
              if (raw.indexOf("component:") === 0 &&
                  !compMapFor(oldProjectId)[raw.slice(10)]) {
                errors.push("צומת מכלול מפנה לרכיב חסר: " + raw);
              }
              nodeMap[raw] = raw.indexOf("component:") === 0
                ? "component:" + mapComponent(oldProjectId, raw.slice(10))
                : newId("restored-node");
            }
          });
          dupCheck((data.assembly.nodes || []).map(function (n) { return String(n && n.id); }), "צמתי מכלול");
          (data.assembly.nodes || []).forEach(function (n) {
            if (n && n.parentId && !nodeMap[String(n.parentId)]) {
              errors.push("צומת מכלול מפנה לאב חסר: " + n.parentId);
            }
          });
          (data.assembly.joints || []).forEach(function (j) {
            if (!j || !nodeMap[String(j.a)] || !nodeMap[String(j.b)]) {
              errors.push("מפרק מכלול מפנה לצומת חסר.");
            }
            if (j && j.id) j.id = newId("restored-joint");
          });
          if (data.assembly.id) data.assembly.id = newId("restored-assembly");
          remapRefs(data.assembly, Object.assign(Object.create(null), nodeMap, compMapFor(oldProjectId)));
        }
        /* One combined map for every reference kind inside project data. */
        var combined = Object.assign(Object.create(null), compMapFor(oldProjectId), customMap, projectMap, creationMap);
        remapRefs(data, combined);
        return data;
      }
      var projects = rawProjects.map(function (value, i) {
        var oldId = String(value.id || stores.projects[i].key);
        prepareProjectData(value.data, oldId, "פרויקט " + oldId);
        value.id = projectMap[oldId];
        value.name = String(value.name || "פרויקט") + " (שחזור " + stamp + ")";
        value.restoredFrom = oldId;
        return value;
      });
      var versions = rawVersions.map(function (value) {
        var oldProjectId = String(value.projectId);
        prepareProjectData(value.data, oldProjectId, "גרסה " + value.versionId);
        value.versionId = versionMap[String(value.versionId)];
        value.projectId = projectMap[oldProjectId];
        return value;
      });
      var customs = rawCustoms.map(function (value, i) {
        var oldId = String(value.id || stores.customComponents[i].key);
        remapRefs(value, Object.assign(Object.create(null), customMap, creationMap));
        value.id = customMap[oldId];
        value.name = String(value.name || "רכיב אישי") + " (שחזור)";
        return value;
      });
      /* Creation merge under fresh ids, references remapped. */
      var creationAdded = { projects: 0, models: 0 };
      var localPlan = [], keptExistingLocalKeys = [];
      for (var le of payload.localStorage) {
        if (le.key === META_KEY) continue;
        if (le.key === CREATION_KEY && incomingCreation) {
          var currentRaw = await backend.getLocal(CREATION_KEY);
          var current;
          try { current = JSON.parse(currentRaw || "{}"); } catch (e) { current = {}; }
          current.projects = current.projects || {};
          current.models = current.models || {};
          /* Build one global part-id map first so references between
             different creation projects/models are remapped consistently. */
          var partMap = Object.create(null);
          ["projects", "models"].forEach(function (kind) {
            Object.keys(incomingCreation[kind] || {}).forEach(function (oldId) {
              (function collectParts(node) {
                if (Array.isArray(node)) { node.forEach(collectParts); return; }
                if (node && typeof node === "object") {
                  if (typeof node.id === "string" && node.kind) {
                    if (Object.prototype.hasOwnProperty.call(partMap, node.id)) {
                      errors.push("מזהה חלק יצירה כפול בין פריטים: " + node.id);
                    } else {
                      partMap[node.id] = newId("restored-part");
                    }
                  }
                  Object.keys(node).forEach(function (key) { collectParts(node[key]); });
                }
              })(incomingCreation[kind][oldId]);
            });
          });
          var creationRefMap = Object.assign(Object.create(null), creationMap, customMap, partMap);
          ["projects", "models"].forEach(function (kind) {
            Object.keys(incomingCreation[kind] || {}).forEach(function (oldId) {
              var item = clone(incomingCreation[kind][oldId]);
              remapRefs(item, creationRefMap);
              if (item && typeof item === "object") {
                item.id = creationMap[oldId];
                item.name = String(item.name || (kind === "projects" ? "פרויקט יצירה" : "מודל")) + " (שחזור)";
              }
              current[kind][creationMap[oldId]] = item;
              creationAdded[kind]++;
            });
          });
          /* Orphan creation references (modelRef to a missing model). */
          (function checkRefs(node) {
            if (Array.isArray(node)) { node.forEach(checkRefs); return; }
            if (node && typeof node === "object") {
              ["modelRef", "modelId", "projectRef"].forEach(function (k) {
                if (typeof node[k] === "string" && node[k] &&
                    Object.keys(creationMap).indexOf(node[k]) < 0 &&
                    !Object.values(creationMap).includes(node[k])) {
                  errors.push("הפניית יצירה יתומה: " + k + "=" + node[k]);
                }
              });
              Object.values(node).forEach(checkRefs);
            }
          })(incomingCreation);
          localPlan.push({ key: CREATION_KEY, value: JSON.stringify(current),
            previous: currentRaw === undefined ? null : currentRaw });
        } else {
          var existing = await backend.getLocal(le.key);
          if (existing === null || existing === undefined) {
            localPlan.push({ key: le.key, value: le.value, previous: null });
          } else if (existing !== le.value) {
            /* Existing settings are never overwritten; reported openly,
               never silently counted as restored. */
            keptExistingLocalKeys.push(le.key);
          }
        }
      }
      if (errors.length) {
        throw new Error("השחזור בוטל לפני כל שינוי, נמצאו הפניות פגומות: " +
          errors.slice(0, 5).join("; ") + ". לא שונה דבר.");
      }
      /* Write phase with compensating rollback. */
      var written = { projects: [], versions: [], customComponents: [] };
      try {
        if (backend.putAllRecords) {
          /* Track intended keys before the transaction starts so even an
             unusual partial commit can be compensated safely. */
          written.projects = projects.map(function (p) { return p.id; });
          written.versions = versions.map(function (v) { return v.versionId; });
          written.customComponents = customs.map(function (c) { return c.id; });
          await backend.putAllRecords({
            projects: projects, versions: versions, customComponents: customs
          });
        } else {
          if (projects.length) {
            written.projects = projects.map(function (p) { return p.id; });
            await backend.putRecords("projects", projects);
          }
          if (versions.length) {
            written.versions = versions.map(function (v) { return v.versionId; });
            await backend.putRecords("versions", versions);
          }
          if (customs.length) {
            written.customComponents = customs.map(function (c) { return c.id; });
            await backend.putRecords("customComponents", customs);
          }
        }
        for (var lp of localPlan) await backend.setLocal(lp.key, lp.value);
        /* Full read-back verification: every record, exact content. */
        var after = await backend.readPayload();
        var afterStores = after.indexedDB.stores;
        async function verifyStore(store, keyField, records) {
          var byKey = Object.create(null);
          (afterStores[store] || []).forEach(function (e) {
            if (e.value && e.value[keyField]) byKey[e.value[keyField]] = e.value;
          });
          for (var rec of records) {
            var found = byKey[rec[keyField]];
            if (!found) throw new Error("אימות שחזור נכשל: חסר רשומה ב־" + store + " (" + rec[keyField] + ").");
            /* Re-encode structured-clone values before comparing. This
               verifies Map/Set/Blob/TypedArray contents, not empty {} shells. */
            var expectedEncoded = await root.SimulationBackup.encodeValue(rec);
            var actualEncoded = await root.SimulationBackup.encodeValue(found);
            if (canonical(actualEncoded) !== canonical(expectedEncoded)) {
              throw new Error("אימות שחזור נכשל: תוכן שונה ב־" + store + " (" + rec[keyField] + ").");
            }
          }
        }
        await verifyStore("projects", "id", projects);
        await verifyStore("versions", "versionId", versions);
        await verifyStore("customComponents", "id", customs);
        if (creationAdded.projects + creationAdded.models > 0) {
          var creationAfter = JSON.parse((await backend.getLocal(CREATION_KEY)) || "{}");
          Object.keys(creationMap).forEach(function (oldId) {
            var newIdValue = creationMap[oldId];
            var found = (creationAfter.projects || {})[newIdValue] ||
                        (creationAfter.models || {})[newIdValue];
            if (!found) throw new Error("אימות שחזור נכשל: פריט יצירה חסר (" + newIdValue + ").");
          });
        }
        for (var lpv of localPlan) {
          if (lpv.key !== CREATION_KEY && await backend.getLocal(lpv.key) !== lpv.value) {
            throw new Error("אימות שחזור נכשל: הגדרה מקומית " + lpv.key + ".");
          }
        }
      } catch (e) {
        var rollbackErrors = [];
        for (var store of Object.keys(written)) {
          if (!written[store].length) continue;
          try {
            await backend.deleteRecords(store, written[store]);
          } catch (deleteError) {
            rollbackErrors.push("מחיקת רשומות מ-" + store + " נכשלה: " + deleteError.message);
          }
        }
        for (var lp2 of localPlan) {
          try {
            if (lp2.previous === null) await backend.removeLocal(lp2.key);
            else await backend.setLocal(lp2.key, lp2.previous);
          } catch (restoreError) {
            rollbackErrors.push("החזרת localStorage (" + lp2.key + ") נכשלה: " + restoreError.message);
          }
        }
        /* Verify the compensation itself before claiming rollback success. */
        try {
          var rollbackPayload = await backend.readPayload();
          var rollbackStores = rollbackPayload.indexedDB.stores || {};
          Object.keys(written).forEach(function (storeName) {
            var removedIds = Object.create(null);
            written[storeName].forEach(function (key) { removedIds[String(key)] = true; });
            (rollbackStores[storeName] || []).forEach(function (entry) {
              var record = entry && entry.value;
              var keyField = storeName === "versions" ? "versionId" : "id";
              if (record && Object.prototype.hasOwnProperty.call(removedIds, String(record[keyField]))) {
                rollbackErrors.push("אימות הביטול נכשל: רשומה שנוספה עדיין קיימת ב־" + storeName + ".");
              }
            });
          });
          for (var checkLocal of localPlan) {
            var actualLocal = await backend.getLocal(checkLocal.key);
            var expectedLocal = checkLocal.previous === null ? null : checkLocal.previous;
            if (actualLocal !== expectedLocal) {
              rollbackErrors.push("אימות הביטול נכשל: ערך localStorage לא הוחזר (" + checkLocal.key + ").");
            }
          }
        } catch (verifyRollbackError) {
          rollbackErrors.push("לא ניתן היה לאמת את תוצאות הביטול: " + verifyRollbackError.message);
        }
        if (rollbackErrors.length) {
          throw new Error("השחזור נכשל וגם הביטול לא הושלם או לא אומת. נדרשת בדיקה ידנית; אין להניח שהנתונים הוחזרו למצבם הקודם. כשל מקורי: " +
            e.message + ". כשלים בביטול: " + rollbackErrors.join("; "));
        }
        throw new Error("השחזור נכשל; פעולות הביטול אומתו. נתוני המקור נשמרו. סיבת הכשל: " + e.message);
      }
      var main = projects[0] || null;
      return {
        projectId: main ? main.id : null,
        name: main ? main.name : "שחזור " + stamp,
        components: main && main.data && main.data.components ? main.data.components.length : 0,
        projectIds: projects.map(function (p) { return p.id; }),
        idMapping: { projects: projectMap, customComponents: customMap,
          versions: versionMap, creation: creationMap },
        keptExistingLocalKeys: keptExistingLocalKeys,
        counts: { projects: projects.length, versions: versions.length,
          customComponents: customs.length,
          creationProjects: creationAdded.projects, creationModels: creationAdded.models,
          localKeys: localPlan.length }
      };
    }
    /* Restore exactly the point the user selected. The selected id is
       captured FIRST; only then is a protection backup of the current
       state created (purpose "protection", a different kind of point),
       with the selected chain protected from rotation. The selected
       point can therefore never be swapped for the protection backup. */
    async function restoreSelectedPoint(selectedBackupId) {
      if (!selectedBackupId) throw new Error("לא נבחרה נקודת שחזור. בחר נקודה מהרשימה.");
      var valid = await validBackups();
      var selected = valid.find(function (r) { return r.versionId === selectedBackupId; });
      if (!selected) throw new Error("נקודת השחזור שנבחרה אינה תקינה או אינה קיימת עוד. לא שונה דבר.");
      var protection = await backup("before-dangerous", { protectBackupId: selectedBackupId });
      var payload = await reconstruct(selectedBackupId);
      var result = await restorePayloadToNewEnvironment(payload);
      result.selectedBackupId = selectedBackupId;
      result.protectionBackupId = protection && protection.backupId ? protection.backupId : null;
      return result;
    }
    async function restoreToNewProject(backupId) {
      if (!backupId) throw new Error("שחזור דורש בחירת נקודת שחזור מפורשת.");
      var payload = await reconstruct(backupId);
      var result = await restorePayloadToNewEnvironment(payload);
      result.selectedBackupId = backupId;
      return result;
    }
    async function restorePayloadToNewProject(payload) {
      return restorePayloadToNewEnvironment(payload);
    }
    function status() {
      var m = meta();
      return { lastInternalAt: m.lastInternalAt || null, lastExternalAt: m.lastExternalAt || null,
        externalReadyAt: m.externalReadyAt || null, externalPending: !!m.externalPending,
        lastFailureAt: m.lastFailureAt || null, lastFailureReason: m.lastFailureReason || null,
        policy: POLICY_TEXT, keepFullChains: keepChains };
    }
    return { backup: backup, schedule: schedule, reconstruct: reconstruct,
      restoreToNewProject: restoreToNewProject,
      restoreSelectedPoint: restoreSelectedPoint,
      restorePayloadToNewProject: restorePayloadToNewProject,
      restorePayloadToNewEnvironment: restorePayloadToNewEnvironment,
      validBackups: validBackups, listRestorePoints: listRestorePoints,
      pruneOldBackups: pruneOldBackups, status: status, setMeta: setMeta,
      _timers: function () { return { debounceTimer: debounceTimer, periodicTimer: periodicTimer }; },
      startPeriodic: function (checkFn) {
        if (periodicTimer) return;
        periodicTimer = setInterval(function () { checkFn && checkFn(); }, 60000);
      } };
  }

  /* ---- Browser backend: existing stores only, no schema change ---- */
  function browserBackend() {
    function openDb() {
      return new Promise(function (resolve, reject) {
        var req = root.indexedDB.open("simulation-lab-test-local");
        var missing = false;
        req.onupgradeneeded = function () {
          missing = true;
          try { req.transaction.abort(); } catch (e) {}
        };
        req.onsuccess = function () {
          if (missing) {
            req.result.close();
            reject(new Error("מסד הנתונים של האפליקציה לא קיים; לא נוצר מסד ריק."));
            return;
          }
          resolve(req.result);
        };
        req.onerror = function () {
          if (missing || (req.error && req.error.name === "AbortError")) {
            reject(new Error("מסד הנתונים של האפליקציה לא קיים; לא נוצר מסד ריק."));
          } else reject(req.error || new Error("פתיחת IndexedDB נכשלה."));
        };
        req.onblocked = function () {
          reject(new Error("פתיחת IndexedDB נחסמה. לא בוצע שינוי."));
        };
      });
    }
    async function tx(stores, mode, fn) {
      var db = await openDb();
      try {
        return await new Promise(function (resolve, reject) {
          var t = db.transaction(stores, mode);
          var out;
          var settled = false;
          function fail(error) {
            if (settled) return;
            settled = true;
            try { if (t.readyState !== "done") t.abort(); } catch (abortError) {}
            reject(error || new Error("IndexedDB נכשל."));
          }
          Promise.resolve().then(function () { return fn(t); }).then(function (v) {
            out = v;
          }, fail);
          t.oncomplete = function () {
            if (settled) return;
            settled = true;
            resolve(out);
          };
          t.onabort = t.onerror = function () {
            if (settled) return;
            settled = true;
            reject(t.error || new Error("IndexedDB נכשל או בוטל."));
          };
        });
      } finally { db.close(); }
    }
    function req(r) { return new Promise(function (res, rej) {
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
    return {
      readPayload: async function () {
        return root.SimulationBackup.readPayload();
      },
      /* Read and fingerprint one snapshot without allocating a JSON file,
         Blob, or File object in memory. */
      snapshot: async function () {
        var payload = await root.SimulationBackup.readPayload();
        var entries = payloadEntries(payload);
        var hashed = await hashEntries(entries);
        return { payload: payload, fingerprint: await sha256(canonical(hashed.hashes)) };
      },
      fingerprint: async function () {
        var snapshot = await this.snapshot();
        return snapshot.fingerprint;
      },
      listBackups: function () {
        return tx("versions", "readonly", async function (t) {
          var all = await req(t.objectStore("versions").index("projectId").getAll(NS));
          return all || [];
        });
      },
      putBackup: function (rec) { return tx("versions", "readwrite", function (t) { t.objectStore("versions").put(rec); }); },
      getBackup: function (id) { return tx("versions", "readonly", function (t) { return req(t.objectStore("versions").get(id)); }); },
      deleteBackup: function (id) { return tx("versions", "readwrite", function (t) { t.objectStore("versions").delete(id); }); },
      putRecords: function (store, records) {
        return tx(store, "readwrite", function (t) {
          var os = t.objectStore(store);
          records.forEach(function (r) { os.put(r); });
        });
      },
      putAllRecords: function (groups) {
        var names = ["projects", "versions", "customComponents"];
        return tx(names, "readwrite", function (t) {
          names.forEach(function (name) {
            var os = t.objectStore(name);
            (groups[name] || []).forEach(function (record) { os.put(record); });
          });
        });
      },
      deleteRecords: function (store, keys) {
        return tx(store, "readwrite", function (t) {
          var os = t.objectStore(store);
          keys.forEach(function (k) { os.delete(k); });
        });
      },
      getLocal: function (key) {
        try {
          return root.localStorage.getItem(key);
        } catch (e) {
          throw new Error("לא ניתן לקרוא localStorage בזמן שחזור (" + key + "): " + e.message);
        }
      },
      setLocal: function (key, value) { root.localStorage.setItem(key, value); },
      removeLocal: function (key) { root.localStorage.removeItem(key); },
      getMeta: function () {
        try { return JSON.parse(root.localStorage.getItem(META_KEY) || "{}"); } catch (e) { return {}; }
      },
      setMeta: function (m) { try { root.localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {} },
      estimate: async function () {
        if (root.navigator && root.navigator.storage && root.navigator.storage.estimate) {
          return root.navigator.storage.estimate();
        }
        return null;
      }
    };
  }

  var manager = null;
  function getManager() {
    if (!manager) manager = createManager(browserBackend());
    return manager;
  }
  async function shareExternal() {
    var backend = browserBackend();
    var rec = await backend.getBackup("external-ready");
    if (!rec || !rec.data || !rec.data.text) throw new Error("אין קובץ גיבוי חיצוני מוכן עדיין.");
    await parseSimlab(rec.data.text);
    var stamp = String(rec.data.createdAt || "").replace(/[:.]/g, "-");
    var filename = "simulation-lab-" + stamp + ".simlab";
    var blob = new Blob([rec.data.text], { type: "application/json" });
    var file = null;
    try { file = new File([blob], filename, { type: "application/json" }); } catch (e) {}
    if (file && root.navigator && root.navigator.share && root.navigator.canShare &&
        root.navigator.canShare({ files: [file] })) {
      try {
        await root.navigator.share({ files: [file], title: "גיבוי Simulation Lab" });
      } catch (e) {
        if (e && e.name === "AbortError") return { cancelled: true, filename: filename };
        throw e;
      }
    } else {
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
    getManager().setMeta({ lastExternalAt: new Date().toISOString(), externalPending: false });
    return { cancelled: false, filename: filename };
  }
  /* No ambiguous "latest" restore: the user-selected point id is
     captured before any protection backup is created. */
  async function restoreSelectedPoint(selectedBackupId) {
    return getManager().restoreSelectedPoint(selectedBackupId);
  }
  async function parseImportText(text) {
    if (typeof text !== "string" || byteLength(text) > MAX_IMPORT_BYTES) {
      throw new Error("קובץ הגיבוי גדול מהמותר או אינו טקסט תקין. לא שונה דבר.");
    }
    var parsed;
    try { parsed = JSON.parse(text); }
    catch (e) { throw new Error("קובץ הגיבוי פגום או קטוע: אינו JSON תקין. לא שונה דבר."); }
    if (parsed && parsed.format === "simulation-lab-device-backup") {
      validatePayload(parsed);
      return { payload: parsed, createdAt: parsed.exportedAt || null, format: "json" };
    }
    var archive = await parseSimlab(text);
    archive.importFormat = "simlab";
    return archive;
  }
  async function restoreFromText(text) {
    var doc = await parseImportText(text); /* validate first, touch nothing */
    var protection = await getManager().backup("before-dangerous");
    var result = await getManager().restorePayloadToNewEnvironment(doc.payload);
    result.protectionBackupId = protection && protection.backupId ? protection.backupId : null;
    result.archiveCreatedAt = doc.createdAt || null;
    return result;
  }
  /* Dangerous operations: a verified restore point first; if that fails,
     the operation is blocked with an explanation. Ordinary operations
     are untouched. */
  async function guardWith(manager, label, fn) {
    try {
      await manager.backup("before-dangerous");
    } catch (e) {
      throw new Error("הפעולה (" + label + ") נעצרה: לא נוצרה נקודת שחזור מאומתת לפניו. " + e.message);
    }
    return fn();
  }
  async function guardDangerous(label, fn) { return guardWith(getManager(), label, fn); }
  function init() {
    if (!root.indexedDB || !root.SimulationBackup) return;
    var m = getManager();
    if (root.SimulationStorage && !root.SimulationStorage.__backupWrapped) {
      var orig = root.SimulationStorage;
      try {
        root.SimulationStorage = Object.assign({}, orig, {
          saveProject: function (opts) {
            var p = orig.saveProject(opts);
            p.then(function () { m.schedule("significant-change"); }, function () {});
            return p;
          },
          deleteProject: function (id) {
            return guardDangerous("מחיקת פרויקט", function () { return orig.deleteProject(id); });
          },
          deleteCustomComponent: function (id) {
            return guardDangerous("מחיקת רכיב אישי", function () { return orig.deleteCustomComponent(id); });
          },
          restoreVersion: function (projectId, versionId) {
            return guardDangerous("שחזור גרסה על פרויקט קיים", function () {
              return orig.restoreVersion(projectId, versionId);
            });
          },
          __backupWrapped: true });
      } catch (e) {}
    }
    var lastLocal = null, lastPoint = Date.now();
    m.startPeriodic(function () {
      var cur = "";
      try { cur = (root.localStorage.getItem(CREATION_KEY) || "").length + ""; } catch (e) {}
      if (lastLocal !== null && cur !== lastLocal) m.schedule("creation-change");
      lastLocal = cur;
      if (Date.now() - lastPoint >= 10 * 60 * 1000) { lastPoint = Date.now(); m.backup("periodic").catch(function () {}); }
    });
    root.addEventListener("pagehide", function () { m.backup("pagehide").catch(function () {}); });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") m.backup("background").catch(function () {});
    });
    setTimeout(function () { m.backup("startup").catch(function () {}); }, 5000);
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }

  root.SimulationBackupManager = Object.freeze({
    createManager: createManager, createSimlab: createSimlab, parseSimlab: parseSimlab,
    payloadEntries: payloadEntries, canonical: canonical, sha256: sha256,
    validatePayload: validatePayload, parseImportText: parseImportText,
    MAX_IMPORT_BYTES: MAX_IMPORT_BYTES,
    MAX_MESH_NUMBERS: MAX_MESH_NUMBERS, _guardWith: guardWith,
    POLICY_TEXT: POLICY_TEXT,
    getManager: getManager, shareExternal: shareExternal,
    restoreSelectedPoint: restoreSelectedPoint, restoreFromText: restoreFromText,
    guardDangerous: guardDangerous,
    backupBeforeDangerous: function () { return getManager().backup("before-dangerous"); },
    listRestorePoints: function () { return getManager().listRestorePoints(); },
    pruneOldBackups: function (opts) { return getManager().pruneOldBackups(opts); },
    status: function () { return getManager().status(); }
  });
})(typeof window !== "undefined" ? window : globalThis);
