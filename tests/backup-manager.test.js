/* Permanent Backup Manager tests. Run: node tests/backup-manager.test.js
   These assert on restored DATA, not only on function return values. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
globalThis.window = undefined;
require(path.join(__dirname, "..", "js", "backup-manager.js"));
const BM = globalThis.SimulationBackupManager;
require(path.join(__dirname, "..", "js", "backup-export.js"));
const BackupExport = globalThis.SimulationBackup;
assert(BM, "SimulationBackupManager exported");
assert(BackupExport, "SimulationBackup export module loaded");

const NS = "simulation-lab-backup";
const clone = (v) => structuredClone(v);

function projectData(marker) {
  return {
    format: "simulation-lab-project", dataVersion: 1, marker,
    components: [
      { id: "c1", type: "tank", name: "tank-" + marker, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], customId: null },
      { id: "c2", type: "customFlangedSpool", name: "spool-" + marker, position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
        customId: "cu1", customDefinition: { id: "cu1", name: "spool" },
        engineering: { identity: { componentId: "c2" } } }
    ],
    connections: [{ id: "conn1", a: { componentId: "c1", portId: "p0" }, b: { componentId: "c2", portId: "p1" } }],
    assembly: {
      id: "asm1", rootId: "g1",
      nodes: [
        { id: "g1", parentId: null, name: "group" },
        { id: "component:c1", parentId: "g1" },
        { id: "component:c2", parentId: "g1" }
      ],
      joints: [{ id: "j1", a: "component:c1", b: "component:c2", type: "fixed" }]
    }
  };
}
function makeBackend(marker) {
  const stores = { projects: new Map(), versions: new Map(), customComponents: new Map() };
  const local = new Map();
  const backend = {
    stores, local, meta: {}, failStore: null, failDeleteStore: null,
    failLocalKey: null, failPutBackupState: null, silentDeleteStore: null, fingerprintHook: null,
    setMarker(m) {
      stores.projects.set("p1", { id: "p1", name: "proj-" + m, updatedAt: m, data: projectData(m) });
      stores.versions.set("v1", { versionId: "v1", projectId: "p1", createdAt: "t", data: projectData(m) });
      stores.customComponents.set("cu1", { id: "cu1", name: "custom-" + m, selfRef: "cu1", definitionId: "cu1" });
      local.set("simulation-lab-creation-v1", JSON.stringify({
        projects: { cp1: { id: "cp1", name: "creation-" + m, modelRef: "cm1",
          parts: [{ id: "part1", kind: "cube", name: "cube" },
                  { kind: "boolean", name: "bool", mesh: { positions: [0, 0, 0], indices: [0, 0, 0] },
                    opTree: { op: "subtract", inputs: [{ id: "part2", kind: "cylinder" }] } }] } },
        models: { cm1: { id: "cm1", name: "model-" + m, parts: [{ id: "mp1", kind: "sphere" }] } }
      }));
      local.set("simulation-lab-touch-options", JSON.stringify({ marker: m }));
    },
    async readPayload() {
      const out = { format: "simulation-lab-device-backup", formatVersion: 1,
        app: "test", exportedAt: "now",
        indexedDB: { name: "simulation-lab-test-local", version: 2, exists: true, stores: {} },
        localStorage: [] };
      for (const [name, map] of Object.entries(stores)) {
        out.indexedDB.stores[name] = [...map.entries()].map(([key, value]) => ({ key, value: clone(value) }));
      }
      for (const [key, value] of local.entries()) out.localStorage.push({ key, value });
      return out;
    },
    async fingerprint() {
      if (backend.fingerprintHook) return backend.fingerprintHook();
      const payload = await backend.readPayload();
      const entries = BM.payloadEntries(payload);
      return BM.sha256(BM.canonical(Object.keys(entries).sort().map((k) => entries[k])));
    },
    async listBackups() {
      return [...stores.versions.values()].filter((v) => v.projectId === NS).map(clone);
    },
    async putBackup(rec) {
      if (backend.failPutBackupState && rec.data && rec.data.state === backend.failPutBackupState) {
        throw new Error("injected backup state write failure " + rec.data.state);
      }
      stores.versions.set(rec.versionId, clone(rec));
    },
    async getBackup(id) { const r = stores.versions.get(id); return r ? clone(r) : null; },
    async deleteBackup(id) { stores.versions.delete(id); },
    async putRecords(store, records) {
      if (backend.failStore === store) throw new Error("injected write failure " + store);
      for (const r of records) stores[store].set(r.id || r.versionId, clone(r));
    },
    async putAllRecords(groups) {
      const staged = {};
      for (const name of ["projects", "versions", "customComponents"]) {
        staged[name] = new Map(stores[name]);
        if (backend.failStore === name) throw new Error("injected atomic write failure " + name);
        for (const r of groups[name] || []) staged[name].set(r.id || r.versionId, clone(r));
      }
      for (const name of Object.keys(staged)) stores[name] = staged[name];
    },
    async deleteRecords(store, keys) {
      if (backend.failDeleteStore === store) throw new Error("injected rollback failure " + store);
      if (backend.silentDeleteStore === store) return;
      for (const k of keys) stores[store].delete(k);
    },
    async getLocal(k) { return local.has(k) ? local.get(k) : null; },
    async setLocal(k, v) {
      if (backend.failLocalKey === k) throw new Error("injected localStorage write failure " + k);
      local.set(k, v);
    },
    async removeLocal(k) { local.delete(k); },
    getMeta() { return clone(backend.meta); },
    setMeta(m) { backend.meta = clone(m); },
    async estimate() { return { usage: 0, quota: 10 * 1024 * 1024 * 1024 }; }
  };
  backend.setMarker(marker);
  return backend;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("ok - " + name);
}

(async () => {
  /* 1-8: A -> backup A -> B -> backup B -> select A -> protection(B) -> restore A */
  const backend = makeBackend("A");
  const manager = BM.createManager(backend);
  const backupA = await manager.backup("manual");
  backend.setMarker("B");
  const backupB = await manager.backup("manual");
  assert.notStrictEqual(backupA.backupId, backupB.backupId);
  let restored;
  await test("A->B->restore selected A yields A, not B", async () => {
    restored = await manager.restoreSelectedPoint(backupA.backupId);
    assert.strictEqual(restored.selectedBackupId, backupA.backupId);
    assert(restored.protectionBackupId, "protection backup created");
    assert.notStrictEqual(restored.protectionBackupId, backupA.backupId,
      "selected point must not be swapped for protection backup");
    const proj = backend.stores.projects.get(restored.projectId);
    assert(proj, "restored project exists");
    assert.strictEqual(proj.data.marker, "A", "restored data is A");
    assert.strictEqual(backend.stores.projects.get("p1").data.marker, "B", "source untouched (still B)");
    const pts = await manager.listRestorePoints();
    const protection = pts.find((p) => p.id === restored.protectionBackupId);
    assert(protection && protection.purpose === "protection", "protection point labelled distinctly");
    assert(pts.some((p) => p.id === backupA.backupId), "selected point still exists after protection+restore");
    const protectionPayload = await manager.reconstruct(restored.protectionBackupId);
    assert.strictEqual(protectionPayload.indexedDB.stores.projects[0].value.data.marker, "B",
      "protection backup holds current state B");
  });

  await test("full restore counts: projects/versions/custom/creation", async () => {
    assert.strictEqual(restored.counts.projects, 1);
    assert.strictEqual(restored.counts.versions, 1);
    assert.strictEqual(restored.counts.customComponents, 1);
    assert.strictEqual(restored.counts.creationProjects, 1);
    assert.strictEqual(restored.counts.creationModels, 1);
    assert(restored.keptExistingLocalKeys.includes("simulation-lab-touch-options"),
      "existing settings kept and reported, not silently overwritten");
  });

  await test("id mapping: components/connections/assembly/custom/creation refs", async () => {
    const proj = backend.stores.projects.get(restored.projectId);
    const [nc1, nc2] = proj.data.components.map((c) => c.id);
    assert(nc1 !== "c1" && nc2 !== "c2" && nc1 !== nc2, "fresh component ids");
    assert.strictEqual(proj.data.connections[0].a.componentId, nc1);
    assert.strictEqual(proj.data.connections[0].b.componentId, nc2);
    assert.notStrictEqual(proj.data.connections[0].id, "conn1");
    const nodeIds = proj.data.assembly.nodes.map((n) => n.id);
    assert(nodeIds.includes("component:" + nc1) && nodeIds.includes("component:" + nc2));
    assert.strictEqual(proj.data.assembly.joints[0].a, "component:" + nc1);
    assert.strictEqual(proj.data.assembly.joints[0].b, "component:" + nc2);
    const group = proj.data.assembly.nodes.find((n) => n.name === "group");
    assert.strictEqual(proj.data.assembly.rootId, group.id);
    assert.strictEqual(proj.data.components[1].engineering.identity.componentId, nc2);
    const newCustomId = proj.data.components[1].customId;
    assert(newCustomId !== "cu1");
    assert.strictEqual(proj.data.components[1].customDefinition.id, newCustomId);
    const custom = backend.stores.customComponents.get(newCustomId);
    assert(custom, "restored custom exists under mapped id");
    assert.strictEqual(custom.selfRef, newCustomId, "custom self-reference remapped");
    const creation = JSON.parse(backend.local.get("simulation-lab-creation-v1"));
    const cp = Object.values(creation.projects).find((x) => x.name.includes("creation-A"));
    const cm = Object.values(creation.models).find((x) => x.name.includes("model-A"));
    assert(cp && cm, "creation project+model restored");
    assert.strictEqual(cp.modelRef, cm.id, "creation modelRef points at restored model, not original");
    assert(cp.parts[0].id !== "part1", "creation part id remapped");
    assert(cp.parts[1].mesh && cp.parts[1].opTree, "Boolean mesh+opTree preserved");
    const version = [...backend.stores.versions.values()]
      .find((v) => v.projectId === restored.projectId);
    assert(version, "restored version attached to restored project");
    assert.strictEqual(version.data.components[0].id, nc1, "version component ids consistent with project");
  });

  await test("source payload not mutated by restore", async () => {
    const b2 = makeBackend("A");
    const m2 = BM.createManager(b2);
    const payload = await b2.readPayload();
    const before = BM.canonical(payload);
    await m2.restorePayloadToNewEnvironment(payload);
    assert.strictEqual(BM.canonical(payload), before);
  });

  await test("orphan / duplicate / unknown-store restore fails before any write", async () => {
    for (const mutate of [
      (p) => { p.indexedDB.stores.projects[0].value.data.connections[0].b.componentId = "ghost"; },
      (p) => { p.indexedDB.stores.projects[0].value.data.components[1].id = "c1"; },
      (p) => { p.indexedDB.stores.futureStore = [{ key: "x", value: { id: "x" } }]; },
      (p) => { p.indexedDB.stores.versions[0].value.projectId = "ghost-project"; }
    ]) {
      const b = makeBackend("A");
      const m = BM.createManager(b);
      const payload = await b.readPayload();
      mutate(payload);
      const countsBefore = [b.stores.projects.size, b.stores.customComponents.size, b.local.size];
      await assert.rejects(() => m.restorePayloadToNewEnvironment(payload));
      assert.deepStrictEqual([b.stores.projects.size, b.stores.customComponents.size, b.local.size], countsBefore);
    }
  });

  await test("restore failure mid-write rolls back fully", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    b.failStore = "versions";
    const localBefore = b.local.get("simulation-lab-creation-v1");
    await assert.rejects(() => m.restorePayloadToNewEnvironment(payload), /פעולות הביטול אומתו|הביטול לא הושלם/);
    assert.strictEqual(b.stores.projects.size, 1, "no partial project left");
    assert.strictEqual(b.stores.customComponents.size, 1, "no partial custom left");
    assert.strictEqual(b.local.get("simulation-lab-creation-v1"), localBefore, "creation unchanged");
  });

  await test("rollback failure is reported honestly and never claimed as fully reverted", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    b.failLocalKey = "simulation-lab-creation-v1";
    b.failDeleteStore = "projects";
    await assert.rejects(
      () => m.restorePayloadToNewEnvironment(payload),
      /הביטול לא הושלם/
    );
    assert.strictEqual(b.stores.projects.size, 2,
      "test backend deliberately retains the project when rollback deletion fails");
  });

  await test("rollback read-back catches silent delete failures", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    b.failLocalKey = "simulation-lab-creation-v1";
    b.silentDeleteStore = "projects";
    await assert.rejects(
      () => m.restorePayloadToNewEnvironment(payload),
      /אימות הביטול נכשל/
    );
    assert.strictEqual(b.stores.projects.size, 2,
      "the test simulates a delete that resolves without removing the record");
  });

  await test("restore rejects unapproved localStorage keys and duplicate record keys before writes", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    payload.localStorage.push({ key: "simulation-lab-main-last-update-v1", value: "old-device-state" });
    const before = b.stores.projects.size;
    await assert.rejects(() => m.restorePayloadToNewEnvironment(payload), /שאינו מאושר לשחזור/);
    assert.strictEqual(b.stores.projects.size, before);
    payload.localStorage.pop();
    payload.indexedDB.stores.projects.push(clone(payload.indexedDB.stores.projects[0]));
    await assert.rejects(() => m.restorePayloadToNewEnvironment(payload), /מפתח כפול/);
    assert.strictEqual(b.stores.projects.size, before);
  });

  await test("prototype-sensitive IDs are safely remapped", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    payload.indexedDB.stores.projects[0].value.id = "__proto__";
    payload.indexedDB.stores.versions[0].value.projectId = "__proto__";
    payload.indexedDB.stores.customComponents[0].value.id = "constructor";
    payload.indexedDB.stores.customComponents[0].value.selfRef = "constructor";
    payload.indexedDB.stores.projects[0].value.data.components[1].customId = "constructor";
    payload.indexedDB.stores.projects[0].value.data.components[1].customDefinition.id = "constructor";
    payload.indexedDB.stores.versions[0].value.data.components[1].customId = "constructor";
    payload.indexedDB.stores.versions[0].value.data.components[1].customDefinition.id = "constructor";
    const result = await m.restorePayloadToNewEnvironment(payload);
    const restoredProject = b.stores.projects.get(result.projectId);
    assert(restoredProject && restoredProject.id !== "__proto__");
    const customId = restoredProject.data.components[1].customId;
    assert(customId !== "constructor");
    assert.strictEqual(b.stores.customComponents.get(customId).selfRef, customId);
  });

  await test("backup encoder rejects circular values without hanging or corrupting output", async () => {
    const cyclic = { name: "cycle" };
    cyclic.self = cyclic;
    await assert.rejects(() => BackupExport.encodeValue(cyclic), /מעגלית/);
  });

  await test("encoded Map Set BigInt and reserved $type objects survive restore", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const payload = await b.readPayload();
    const source = {
      map: new Map([["key", 123n]]),
      set: new Set(["alpha", "beta"]),
      literal: { "$type": "Date", value: "this is user data" },
      typed: new Uint16Array([4, 8, 15, 16, 23, 42]),
      view: new DataView(new Uint8Array([10, 20, 30]).buffer)
    };
    payload.indexedDB.stores.customComponents[0].value.structured =
      await BackupExport.encodeValue(source);
    const result = await m.restorePayloadToNewEnvironment(payload);
    const restoredId = result.idMapping.customComponents.cu1;
    const restored = b.stores.customComponents.get(restoredId).structured;
    assert(restored.map instanceof Map);
    assert.strictEqual(restored.map.get("key"), 123n);
    assert(restored.set instanceof Set);
    assert.deepStrictEqual(Array.from(restored.set), ["alpha", "beta"]);
    assert.deepStrictEqual(restored.literal, source.literal);
    assert(restored.typed instanceof Uint16Array);
    assert.deepStrictEqual(Array.from(restored.typed), [4, 8, 15, 16, 23, 42]);
    assert(restored.view instanceof DataView);
    assert.deepStrictEqual(Array.from(new Uint8Array(restored.view.buffer)), [10, 20, 30]);
  });

  await test("interrupted rotation: orphan delta never listed; retiring chain recovers", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    const full = await m.backup("manual");
    b.setMarker("B");
    const delta = await m.backup("manual");
    assert.strictEqual(delta.kind, "delta");
    await b.deleteBackup(full.backupId); /* rotation died after deleting base */
    const pts = await m.listRestorePoints();
    assert(!pts.some((p) => p.id === delta.backupId), "orphan delta not listed as valid");
    await assert.rejects(() => m.restoreSelectedPoint(delta.backupId));

    const b2 = makeBackend("A");
    const m2 = BM.createManager(b2);
    const f2 = await m2.backup("manual");
    const rec = await b2.getBackup(f2.backupId);
    rec.data.state = "retiring"; /* rotation interrupted after marking */
    await b2.putBackup(rec);
    const pts2 = await m2.listRestorePoints();
    assert(pts2.some((p) => p.id === f2.backupId), "complete retiring chain recovered to valid");
  });

  await test("rotation stops before deleting a chain if retiring state cannot be saved", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b, { maxChain: 1, keepFullChains: 1 });
    const first = await m.backup("manual");
    b.setMarker("B");
    b.failPutBackupState = "retiring";
    await assert.rejects(() => m.backup("manual"), /injected backup state write failure/);
    b.failPutBackupState = null;
    const points = await m.listRestorePoints();
    assert(points.some((p) => p.id === first.backupId),
      "old chain remains available when its retiring marker could not be committed");
  });

  await test("rotation keeps newest chains; selected oldest survives protection backup", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b, { maxChain: 1, keepFullChains: 3 });
    const ids = [];
    for (const marker of ["A", "B", "C"]) { b.setMarker(marker); ids.push((await m.backup("manual")).backupId); }
    b.setMarker("D");
    const r = await m.restoreSelectedPoint(ids[0]); /* protection would rotate ids[0] away */
    assert.strictEqual(b.stores.projects.get(r.projectId).data.marker, "A");
    const pts = await m.listRestorePoints();
    assert(pts.some((p) => p.id === ids[0]), "selected chain protected from rotation");
  });

  await test("browser snapshot path retries when data changes between two snapshots", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    let calls = 0;
    b.snapshot = async () => {
      calls++;
      const payload = await b.readPayload();
      const entries = BM.payloadEntries(payload);
      const fingerprint = await BM.sha256(BM.canonical(entries));
      if (calls === 1) b.setMarker("Z");
      return { payload, fingerprint };
    };
    const point = await m.backup("manual");
    const restored = await m.reconstruct(point.backupId);
    assert.strictEqual(restored.indexedDB.stores.projects[0].value.data.marker, "Z");
    assert.strictEqual(calls, 4, "one inconsistent pair is retried with a stable pair");
  });

  await test("snapshot: same-length edit during read detected; retry consistent; edit kept", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b);
    let calls = 0;
    const realFp = async () => {
      const payload = await b.readPayload();
      const entries = BM.payloadEntries(payload);
      return BM.sha256(BM.canonical(Object.keys(entries).sort().map((k) => entries[k])));
    };
    b.fingerprintHook = async () => {
      calls++;
      if (calls === 2) b.setMarker("Z"); /* same-length edit mid-snapshot */
      return realFp();
    };
    const bk = await m.backup("manual");
    const payload = await m.reconstruct(bk.backupId);
    assert.strictEqual(payload.indexedDB.stores.projects[0].value.data.marker, "Z",
      "backup is one consistent point (the edited state), not a mix");
    assert.strictEqual(b.stores.projects.get("p1").data.marker, "Z", "edit not lost");

    const b2 = makeBackend("A");
    const m2 = BM.createManager(b2);
    let n = 0;
    b2.fingerprintHook = async () => "fp-" + (++n); /* never stable */
    await assert.rejects(() => m2.backup("manual"), /השתנו בזמן/);
    assert.strictEqual(b2.stores.projects.get("p1").data.marker, "A", "data preserved after cancelled backup");
  });

  await test("64MB limit measured in bytes; cumulative/depth/manifest limits", async () => {
    assert.strictEqual(BM.MAX_IMPORT_BYTES, 64 * 1024 * 1024);
    const hebrew = "א".repeat(100); /* 100 chars, 200 bytes */
    await assert.rejects(() => BM.parseSimlab(hebrew, { maxBytes: 150 }), /בבתים/);
    let deep = {}; let cur = deep;
    for (let i = 0; i < 150; i++) { cur.next = {}; cur = cur.next; }
    await assert.rejects(() => BM.parseSimlab(JSON.stringify(deep)), /עמוק|פורמט/);
    const b = makeBackend("A");
    const text = await BM.createSimlab(await b.readPayload());
    const doc = JSON.parse(text);
    doc.manifest.entries[0].bytes = 100 * 1024 * 1024; /* cumulative extracted */
    doc.manifest.checksum = null;
    doc.manifest.checksum = await BM.sha256(BM.canonical(doc));
    await assert.rejects(() => BM.parseSimlab(JSON.stringify(doc)), /מצטבר/);
    assert(BM.MAX_MESH_NUMBERS > 0, "mesh number limit defined");
  });

  await test(".simlab independent: restore in fresh context without original DB", async () => {
    const b1 = makeBackend("A");
    const text = await BM.createSimlab(await b1.readPayload());
    const doc = await BM.parseSimlab(text);
    const b2 = makeBackend("X");
    b2.stores.projects.clear(); b2.stores.versions.clear();
    b2.stores.customComponents.clear(); b2.local.clear();
    const m2 = BM.createManager(b2);
    const r = await m2.restorePayloadToNewEnvironment(doc.payload);
    assert.strictEqual(b2.stores.projects.get(r.projectId).data.marker, "A");
    await assert.rejects(() => BM.parseSimlab(text.slice(0, 40)), /פגום|קטוע/);
    const tampered = JSON.parse(text);
    tampered.createdAt = "2099-01-01T00:00:00.000Z";
    await assert.rejects(() => BM.parseSimlab(JSON.stringify(tampered)), /checksum/);
  });

  await test("device export excludes internal backup chains from user versions", async () => {
    const b = makeBackend("A");
    const payload = await b.readPayload();
    payload.indexedDB.stores.versions.push({
      key: "internal-backup-record",
      value: { versionId: "internal-backup-record", projectId: NS, data: { kind: "full" } }
    });
    const exported = await BackupExport.buildBackupPayload(payload);
    assert.strictEqual(exported.indexedDB.stores.versions.length, 1);
    assert.strictEqual(exported.counts.indexedDBByStore.versions, 1);
  });

  await test("both direct JSON exports and .simlab archives are accepted for import", async () => {
    const b = makeBackend("A");
    const payload = await b.readPayload();
    const jsonImport = await BM.parseImportText(JSON.stringify(payload));
    assert.strictEqual(jsonImport.format, "json");
    assert.strictEqual(jsonImport.payload.format, "simulation-lab-device-backup");
    const simlabText = await BM.createSimlab(payload);
    const simlabImport = await BM.parseImportText(simlabText);
    assert.strictEqual(simlabImport.importFormat, "simlab");
    assert.strictEqual(simlabImport.payload.format, "simulation-lab-device-backup");
  });

  await test("reopen: new manager over same storage lists and restores points", async () => {
    const mNew = BM.createManager(backend);
    const pts = await mNew.listRestorePoints();
    assert(pts.length >= 3);
    assert(pts.every((p) => p.state === "valid"));
    const r = await mNew.restoreSelectedPoint(backupB.backupId);
    assert.strictEqual(backend.stores.projects.get(r.projectId).data.marker, "B");
  });

  await test("guard: failed protection backup blocks dangerous action", async () => {
    const b = makeBackend("A");
    const m = BM.createManager(b, { budgetBytes: 1 });
    let ran = false;
    await assert.rejects(() => BM._guardWith(m, "מחיקה", async () => { ran = true; }), /נעצרה/);
    assert.strictEqual(ran, false, "dangerous action did not run");
  });

  await test("no ambiguous latest-restore API; UI selects a point", async () => {
    assert.strictEqual(BM.restoreLatest, undefined);
    await assert.rejects(() => manager.restoreSelectedPoint(null), /לא נבחרה/);
    const ui = fs.readFileSync(path.join(__dirname, "..", "js", "home-creation.js"), "utf8");
    assert(ui.includes("restoreSelect") && ui.includes("restoreSelectedPoint(selectedId)"));
    assert(!ui.includes("restoreLatest"));
  });

  console.log("\n" + passed + " tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
