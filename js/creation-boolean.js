/* Boolean core for the creation environment (Manifold engine, loaded lazily).
   Pure geometry helpers: weld + cap a triangle mesh, convert to/from a
   Manifold solid, union/subtract/intersect, and hollow with a real wall.
   The engine itself (js/vendor/manifold.js + .wasm) is only fetched on the
   first Boolean action, so the simulation never pays for it. */
(function (root) {
  "use strict";

  /* Weld duplicate vertices and cap open boundary loops with a fan, so
     open shapes (hemisphere, elbow, half torus...) become closed solids.
     Input: flat positions + triangle indices (world space). */
  function weldAndCap(positions, indices) {
    var map = {}, verts = [], tris = [];
    function vid(i) {
      var x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      var key = Math.round(x * 1e6) + "," + Math.round(y * 1e6) + "," + Math.round(z * 1e6);
      if (map[key] === undefined) { map[key] = verts.length / 3; verts.push(x, y, z); }
      return map[key];
    }
    for (var t = 0; t + 2 < indices.length; t += 3) {
      var a = vid(indices[t]), b = vid(indices[t + 1]), c = vid(indices[t + 2]);
      if (a !== b && b !== c && a !== c) tris.push(a, b, c);
    }
    /* boundary edges: directed edge with no opposite twin */
    var edgeCount = {};
    function ekey(a, b) { return a + "_" + b; }
    for (var i = 0; i < tris.length; i += 3)
      [[tris[i], tris[i + 1]], [tris[i + 1], tris[i + 2]], [tris[i + 2], tris[i]]]
        .forEach(function (e) { edgeCount[ekey(e[0], e[1])] = (edgeCount[ekey(e[0], e[1])] || 0) + 1; });
    var next = {}; /* boundary vertex -> next boundary vertex */
    Object.keys(edgeCount).forEach(function (k) {
      var p = k.split("_"), a = +p[0], b = +p[1];
      if (!edgeCount[ekey(b, a)]) (next[a] = next[a] || []).push(b);
    });
    var used = {}, capped = 0;
    Object.keys(next).forEach(function (startKey) {
      var start = +startKey;
      if (used[start]) return;
      var loop = [start], cur = start, guard = 0;
      while (guard++ < 100000) {
        used[cur] = true;
        var outs = (next[cur] || []).filter(function (n) { return n === start || !used[n]; });
        if (!outs.length) break;
        cur = outs[0];
        if (cur === start) break;
        loop.push(cur);
      }
      if (loop.length < 3 || cur !== start) return;
      var cx = 0, cy = 0, cz = 0;
      loop.forEach(function (v) { cx += verts[v * 3]; cy += verts[v * 3 + 1]; cz += verts[v * 3 + 2]; });
      var center = verts.length / 3;
      verts.push(cx / loop.length, cy / loop.length, cz / loop.length);
      for (var j = 0; j < loop.length; j++)
        tris.push(center, loop[(j + 1) % loop.length], loop[j]); /* reversed: faces outward */
      capped++;
    });
    return { positions: verts, indices: tris, cappedLoops: capped };
  }

  function meshToManifold(Manifold, mesh) {
    var m = new Manifold({
      numProp: 3,
      vertProperties: new Float32Array(mesh.positions),
      triVerts: new Uint32Array(mesh.indices)
    });
    var status = m.status();
    if (status !== "NoError" || m.isEmpty()) {
      try { m.delete(); } catch (e) {}
      throw new Error("not-a-solid:" + status);
    }
    return m;
  }

  /* meshes: [{positions, indices}] already in world space. Multi-mesh parts
     (gear, tee, support...) are unioned from their closed sub-solids. */
  function partToManifold(Manifold, meshes) {
    if (!meshes.length) throw new Error("not-a-solid:empty");
    var solids = meshes.map(function (mesh) {
      return meshToManifold(Manifold, weldAndCap(mesh.positions, mesh.indices));
    });
    if (solids.length === 1) return solids[0];
    var joined = Manifold.union(solids);
    solids.forEach(function (s) { try { s.delete(); } catch (e) {} });
    if (joined.status() !== "NoError" || joined.isEmpty()) throw new Error("not-a-solid:" + joined.status());
    return joined;
  }

  function booleanOp(Manifold, op, a, b) {
    var r = op === "union" ? a.add(b) : op === "subtract" ? a.subtract(b) : a.intersect(b);
    if (r.status() !== "NoError") throw new Error("boolean-failed:" + r.status());
    if (r.isEmpty()) throw new Error("boolean-empty");
    return r;
  }

  /* Real wall thickness: erode the solid by a sphere of radius = wall
     (Minkowski difference = exact inward offset), then subtract the eroded
     core. The remaining shell has a measurable wall everywhere. */
  function hollowManifold(Manifold, solid, wallM) {
    if (!(wallM > 0)) throw new Error("wall-invalid");
    var core = solid.minkowskiDifference(Manifold.sphere(wallM, 12));
    if (core.status() !== "NoError" || core.isEmpty()) {
      try { core.delete(); } catch (e) {}
      throw new Error("wall-too-thick");
    }
    var shell = solid.subtract(core);
    try { core.delete(); } catch (e) {}
    if (shell.status() !== "NoError" || shell.isEmpty()) throw new Error("boolean-failed:" + shell.status());
    return shell;
  }

  /* Manifold -> plain indexed mesh, recentered so the part rests on y=0
     with its centre at x/z=0; returns the world offset to place it back. */
  function manifoldToMesh(m) {
    var mesh = m.getMesh(), numProp = mesh.numProp || 3;
    var raw = mesh.vertProperties, count = raw.length / numProp;
    var box = m.boundingBox();
    var cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2;
    var positions = new Array(count * 3);
    for (var i = 0; i < count; i++) {
      positions[i * 3] = Math.round((raw[i * numProp] - cx) * 1e5) / 1e5;
      positions[i * 3 + 1] = Math.round((raw[i * numProp + 1] - box.min[1]) * 1e5) / 1e5;
      positions[i * 3 + 2] = Math.round((raw[i * numProp + 2] - cz) * 1e5) / 1e5;
    }
    return {
      positions: positions,
      indices: Array.from(mesh.triVerts),
      offset: [cx, 0, cz],
      volume: m.volume(), area: m.surfaceArea(),
      triangles: m.numTri(), status: m.status(),
      size: [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]]
    };
  }

  var enginePromise = null;
  function loadEngine() {
    if (!enginePromise) {
      var base = (typeof document !== "undefined" && document.baseURI) || "";
      var jsUrl = new URL("js/vendor/manifold.js?v=manifold-4.0.0", base).href;
      var wasmUrl = new URL("js/vendor/manifold.wasm.b64?v=manifold-4.0.0", base).href;
      enginePromise = Promise.all([import(jsUrl), fetch(wasmUrl).then(function (r) {
        if (!r.ok) throw new Error("manifold wasm fetch " + r.status);
        return r.text();
      })]).then(function (parts) {
        var bin = atob(parts[1].replace(/\s+/g, ""));
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return parts[0].default({ wasmBinary: bytes.buffer });
      }).then(function (wasm) { wasm.setup(); return wasm.Manifold; })
      .catch(function (err) { enginePromise = null; throw err; });
    }
    return enginePromise;
  }

  var api = { weldAndCap: weldAndCap, meshToManifold: meshToManifold, partToManifold: partToManifold,
    booleanOp: booleanOp, hollowManifold: hollowManifold, manifoldToMesh: manifoldToMesh, loadEngine: loadEngine };
  root.CreationBoolean = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
