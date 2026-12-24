/* Engineering component library with in-scene selection and basic transforms. */
(function () {
  "use strict";

  // v58: only the four fixed components the user chose to restore
  // (tank, pipe, valve, pump) exactly as they were before cleanup.
  // The 12 plant fittings stay removed; their saved instances load
  // as preserved placeholders.
  const CATALOG = [
    { id: "tank", name: "מכל", description: "מכל גלילי אנכי", category: "מכלים ומכונות" },
    { id: "pipe", name: "צינור ישר", description: "קטע ישר בלבד", category: "מכלים ומכונות" },
    { id: "valve", name: "ברז", description: "ברז סגירה בסיסי", category: "מכלים ומכונות" },
    { id: "pump", name: "משאבה", description: "גוף משאבה ומנוע", category: "מכלים ומכונות" }
  ];

  // ---- Real flange geometry infrastructure ----
  // Kept for custom/future components: a fluid port is the outer face
  // of a real flange disc, face exactly on the mating plane, disc and
  // bolts extending only backward, no adapter or sleeve.
  const FLANGE_OD_RATIO = 1.55;
  const FLANGE_THICKNESS = 0.07;
  const FLANGE_BOLT_COUNT = 8;
  const COMPONENT_PORTS = {
    tank: [
      { x: 0.8775, y: 1.02, z: 0, dx: 1, dy: 0, dz: 0, bore: 0.21, dn: 200 },
      { x: -0.8775, y: 1.02, z: 0, dx: -1, dy: 0, dz: 0, bore: 0.21, dn: 200 },
      { x: 0, y: 1.02, z: 0.8775, dx: 0, dy: 0, dz: 1, bore: 0.21, dn: 200 },
      { x: 0, y: 1.02, z: -0.8775, dx: 0, dy: 0, dz: -1, bore: 0.21, dn: 200 },
      { x: 0, y: 0.01, z: 0, dx: 0, dy: -1, dz: 0, bore: 0.21, dn: 200 }
    ],
    pipe: [
      { x: -1.0, y: 0.18, z: 0, dx: -1, dy: 0, dz: 0, bore: 0.26, dn: 250 },
      { x: 1.0, y: 0.18, z: 0, dx: 1, dy: 0, dz: 0, bore: 0.26, dn: 250 }
    ],
    valve: [
      { x: -0.4, y: 0.18, z: 0, dx: -1, dy: 0, dz: 0, bore: 0.32, dn: 300 },
      { x: 0.4, y: 0.18, z: 0, dx: 1, dy: 0, dz: 0, bore: 0.32, dn: 300 }
    ],
    pump: [
      { x: -1.13, y: 0.35, z: 0, dx: -1, dy: 0, dz: 0, bore: 0.26, dn: 250 },
      { x: 0.72, y: 0.35, z: 0, dx: 1, dy: 0, dz: 0, bore: 0.26, dn: 250 }
    ],
  };


  // ---- Missing-component protection (pre-cleanup safety stage) ----
  // A saved component whose type is no longer in the catalog must never
  // invalidate the whole project or lose data. It loads as a clearly
  // labelled placeholder carrying a deep copy of its complete original
  // saved record; serialization starts from that record and overlays
  // only the live transform/identity fields, so unknown settings, ports
  // and future fields survive save/load byte-for-byte (as JSON values)
  // until the type returns to the catalog and it rebuilds for real.
  function cloneJsonValue(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }
  // Stage 1a: optional `engineering` field. Preserved verbatim if the
  // saved record carries it; never injected into old records, never
  // migrated. A malformed value only records a warning on userData --
  // it must not invalidate the project or lose the original data.
  function attachEngineering(group, savedData) {
    if (!savedData || typeof savedData !== "object" ||
        !Object.prototype.hasOwnProperty.call(savedData, "engineering")) return;
    group.userData.engineering = cloneJsonValue(savedData.engineering);
    const schema = typeof window !== "undefined" && window.SimulationEngineeringSchema;
    if (schema && schema.validateEngineering) {
      const result = schema.validateEngineering(group.userData.engineering);
      if (!result.ok || result.warnings.length) {
        group.userData.engineeringWarnings =
          result.errors.concat(result.warnings);
      }
    }
  }
  // Stage 1b: a NEWLY created built-in (tank/pipe/valve/pump, no saved
  // record) receives a real legacy engineering record built from the
  // geometry/port data above. Geometry, Scale, connector ports (ids,
  // positions, axes, DN) and assemblies are untouched. A component
  // loaded from a saved record never passes through here: old records
  // without `engineering` load exactly as before, with no injection
  // and no migration.
  function createBuiltinEngineering(group, type) {
    const catalogItem = CATALOG.find(function (item) { return item.id === type; });
    if (!catalogItem) return null;
    const schema = typeof window !== "undefined" && window.SimulationEngineeringSchema;
    const input = {
      type: type,
      componentId: group.userData.componentId,
      name: catalogItem.name,
      description: catalogItem.description,
      dimensions: cloneJsonValue(group.userData.dimensions || {}),
      ports: cloneJsonValue(group.userData.connectorPorts || [])
    };
    if (schema && schema.createLegacyEngineering) {
      group.userData.engineering = schema.createLegacyEngineering(input);
    } else {
      // Schema module unavailable (should not happen: it is precached
      // and loaded before this file). Still record honest legacy data
      // rather than inventing values.
      group.userData.engineering = {
        schemaVersion: 1,
        identity: { componentId: input.componentId, type: type,
          name: input.name, description: input.description,
          manufacturer: null, model: null,
          source: "legacy-builtin-geometry", reliability: "legacy" },
        parameters: {}, properties: {},
        ports: input.ports.map(function (port) {
          return { id: String(port.id), role: "unknown",
            system: port.system || "fluid",
            interfaceType: port.interfaceType || "generic-fluid",
            flowDirection: "bidirectional",
            position: port.position, axis: port.axis,
            nominalDiameter: port.nominalDiameter != null
              ? port.nominalDiameter : null,
            reliability: "legacy", source: "legacy-geometry" };
        }),
        metadata: { definitionId: "builtin-" + type, definitionVersion: 1,
          stage: "1b", dataQuality: "legacy-geometry (schema module unavailable)" }
      };
    }
    return group.userData.engineering;
  }
  // Engineering port for diagnosis: prefer the engineering record's own
  // independent port definition; fall back to the live connector port
  // (old components without engineering) without changing either.
  function engineeringPortFor(object, portId) {
    if (!object || !object.userData) return null;
    const eng = object.userData.engineering;
    if (eng && Array.isArray(eng.ports)) {
      const found = eng.ports.find(function (port) {
        return port && String(port.id) === String(portId);
      });
      if (found) return cloneJsonValue(found);
    }
    const live = (object.userData.connectorPorts || []).find(function (port) {
      return String(port.id) === String(portId);
    });
    if (!live) return null;
    return {
      id: String(live.id), role: "unknown",
      system: live.system || "fluid",
      interfaceType: live.interfaceType || "generic-fluid",
      flowDirection: "bidirectional",
      position: cloneJsonValue(live.position),
      axis: cloneJsonValue(live.axis),
      nominalDiameter: live.nominalDiameter != null ? live.nominalDiameter : null,
      dimensions: {
        boreDiameter: Number.isFinite(live.flangeBoreDiameter)
          ? live.flangeBoreDiameter : null,
        flangeOuterDiameter: Number.isFinite(live.flangeOuterDiameter)
          ? live.flangeOuterDiameter : null,
        flangeThickness: Number.isFinite(live.flangeThickness)
          ? live.flangeThickness : null
      },
      flange: { type: null, standard: null },
      pressureRating: { pn: null, unit: "bar" },
      reliability: "legacy", source: "legacy-geometry"
    };
  }
  // Stage 1b diagnosis only: explains a mismatch between two ports and
  // lists possible solutions. It does not block an existing connection,
  // does not change the connector mechanism, adds no adapter and
  // changes no component. The user decides.
  function diagnoseComponentConnection(objectA, portIdA, objectB, portIdB, existingConnection) {
    const schema = typeof window !== "undefined" && window.SimulationEngineeringSchema;
    const portA = engineeringPortFor(objectA, portIdA);
    const portB = engineeringPortFor(objectB, portIdB);
    if (!schema || !schema.diagnosePortCompatibility) {
      return { status: existingConnection ? "existing-unverified" : "new-checked",
        existingConnection: !!existingConnection, engineeringCompatible: null,
        blocking: false, autoAdapterAdded: false, requiresUserApproval: true,
        differences: [], warnings: [{ field: "schema",
          explanationHe: "מודול הסכמה ההנדסית אינו זמין; לא בוצעה בדיקה." }],
        suggestedSolutions: [] };
    }
    return schema.diagnosePortCompatibility(portA, portB,
      { existingConnection: !!existingConnection });
  }
  function isKnownComponentType(type, customDefinition) {
    if (CATALOG.some(function (item) { return item.id === type; })) return true;
    if (type !== "customFlangedSpool") return false;
    const custom = typeof window !== "undefined" && window.SimulationCustomComponents;
    return !!(custom && custom.validateDefinition &&
      custom.validateDefinition(customDefinition).valid);
  }
  function preservedPortsFromSaved(saved) {
    const source = [saved.connectorPorts, saved.ports, saved.snapPoints]
      .find(function (value) { return Array.isArray(value); }) || [];
    return source.filter(function (port) {
      return port && typeof port === "object";
    }).map(function (port, index) {
      const copy = cloneJsonValue(port);
      const position = Array.isArray(copy.position) && copy.position.length === 3 &&
        copy.position.every(Number.isFinite)
        ? copy.position.slice()
        : [copy.x, copy.y, copy.z].map(function (v) { return Number.isFinite(v) ? v : 0; });
      const axis = Array.isArray(copy.axis) && copy.axis.length === 3 &&
        copy.axis.every(Number.isFinite)
        ? copy.axis.slice()
        : [copy.dx, copy.dy, copy.dz].map(function (v) { return Number.isFinite(v) ? v : 0; });
      if (!axis.some(function (v) { return Math.abs(v) > 1e-9; })) axis[0] = 1;
      return Object.assign(copy, {
        id: String(copy.id || (saved.type + "-fluid-" + index)),
        system: copy.system || copy.kind || "fluid",
        interfaceType: copy.interfaceType || "generic-fluid",
        nominalDiameter: copy.nominalDiameter != null ? copy.nominalDiameter
          : (copy.dn != null ? copy.dn : null),
        gender: copy.gender || "neutral",
        position: position,
        axis: axis
      });
    });
  }
  function createMissingComponentPlaceholder(savedInput, THREE) {
    const saved = savedInput && typeof savedInput === "object"
      ? cloneJsonValue(savedInput) : { type: String(savedInput || "unknown") };
    if (!saved.type) saved.type = "unknown";
    const originalName = typeof saved.name === "string" && saved.name
      ? saved.name : saved.type;
    const label = "רכיב חסר: " + originalName + " (" + saved.type + ")";
    const dims = saved.dimensions && typeof saved.dimensions === "object"
      ? saved.dimensions : {};
    function dim(keys, fallback) {
      for (const key of keys) {
        if (Number.isFinite(dims[key]) && dims[key] > 0) return dims[key];
      }
      return fallback;
    }
    const width = Math.min(5, dim(["length", "width", "diameter", "nominalDiameter"], 0.6));
    const depth = Math.min(5, dim(["width", "diameter", "nominalDiameter", "length"], 0.6));
    const height = Math.min(5, dim(["height", "diameter", "nominalDiameter"], 0.6));
    const group = new THREE.Group();
    group.name = label;
    group.userData.componentType = saved.type;
    group.userData.componentId = typeof saved.id === "string" && saved.id
      ? saved.id
      : saved.type + "-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
    group.userData.displayName = label;
    group.userData.originalDisplayName = originalName;
    group.userData.missingComponent = true;
    group.userData.placeholderLabel = label;
    group.userData.preservedComponentData = saved;
    attachEngineering(group, saved);
    group.userData.dimensions = cloneJsonValue(saved.dimensions || {});
    group.userData.baseDimensions = cloneJsonValue(
      saved.baseDimensions || saved.dimensions || {});
    group.userData.transformSpace = saved.transformSpace === "global" ? "global" : "local";
    group.userData.snapEnabled = saved.snapEnabled !== false;
    group.userData.customId = saved.customId || null;
    group.userData.customDefinition = cloneJsonValue(saved.customDefinition || null);
    group.userData.connectorPorts = preservedPortsFromSaved(saved);
    group.userData.snapPoints = group.userData.connectorPorts.map(function (port) {
      return {
        x: port.position[0], y: port.position[1], z: port.position[2],
        dx: port.axis[0], dy: port.axis[1], dz: port.axis[2],
        bore: port.flangeBoreDiameter || port.bore || null,
        dn: port.nominalDiameter || null, kind: port.system || "fluid"
      };
    });
    const fill = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth),
      new THREE.MeshStandardMaterial({
        color: 0xe07b24, transparent: true, opacity: 0.28,
        metalness: 0.05, roughness: 0.8, depthWrite: false
      }));
    fill.position.y = height / 2;
    fill.name = "missing-component-placeholder";
    fill.userData.placeholderLabel = label;
    group.add(fill);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(fill.geometry),
      new THREE.LineBasicMaterial({ color: 0xff9f2e }));
    edges.position.copy(fill.position);
    edges.name = "missing-component-edges";
    group.add(edges);
    // Diagonal cross on the front face: unmistakably "not the real part".
    const crossGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-width / 2, 0, depth / 2 + 0.002),
      new THREE.Vector3(width / 2, height, depth / 2 + 0.002),
      new THREE.Vector3(-width / 2, height, depth / 2 + 0.002),
      new THREE.Vector3(width / 2, 0, depth / 2 + 0.002)
    ]);
    const cross = new THREE.LineSegments(crossGeometry,
      new THREE.LineBasicMaterial({ color: 0xff9f2e }));
    cross.name = "missing-component-cross";
    group.add(cross);
    group.traverse(function (child) {
      if (child.isMesh) child.userData.parentComponent = group;
    });
    return group;
  }
  function serializeComponentObject(object) {
    const data = object.userData || {};
    const preserved = data.preservedComponentData &&
      typeof data.preservedComponentData === "object"
      ? cloneJsonValue(data.preservedComponentData) : {};
    const rotation = [object.rotation.x, object.rotation.y, object.rotation.z];
    if (Array.isArray(preserved.rotation) && preserved.rotation.length === 4) {
      rotation.push(object.rotation.order || preserved.rotation[3] || "XYZ");
    }
    const record = Object.assign(preserved, {
      id: data.componentId,
      type: data.componentType,
      name: data.missingComponent
        ? (data.originalDisplayName || preserved.name || "")
        : (data.displayName || ""),
      position: object.position.toArray(),
      rotation: rotation,
      scale: object.scale.toArray(),
      dimensions: cloneJsonValue(data.dimensions || {}),
      baseDimensions: cloneJsonValue(data.baseDimensions || data.dimensions || {}),
      transformSpace: data.transformSpace === "global" ? "global" : "local",
      snapEnabled: data.snapEnabled !== false,
      customId: data.customId || null,
      customDefinition: cloneJsonValue(data.customDefinition || null)
    });
    // Stage 1a: write `engineering` back exactly as held; records that
    // never had it stay without it (no defaults, no migration).
    if (Object.prototype.hasOwnProperty.call(data, "engineering")) {
      record.engineering = cloneJsonValue(data.engineering);
    }
    return record;
  }
  function jsonValueIsSafe(value, depth) {
    if ((depth || 0) > 30) return false;
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (Array.isArray(value)) {
      return value.every(function (item) { return jsonValueIsSafe(item, (depth || 0) + 1); });
    }
    if (value && typeof value === "object") {
      return Object.keys(value).every(function (key) {
        return jsonValueIsSafe(value[key], (depth || 0) + 1);
      });
    }
    return false;
  }
  // Pure project validation: an unknown component type is NOT an error
  // (it becomes a placeholder); only structurally corrupt data is.
  function validateProjectDataPure(data) {
    if (!data || data.format !== "simulation-lab-project" || data.dataVersion !== 1 ||
        !Array.isArray(data.components) || data.components.length > 500) {
      return { valid: false, reason: "מבנה הפרויקט אינו תקין." };
    }
    const ids = new Set();
    for (const saved of data.components) {
      if (!saved || typeof saved !== "object" || Array.isArray(saved) ||
          typeof saved.type !== "string" || !saved.type || saved.type.length > 200 ||
          typeof saved.id !== "string" || !saved.id || saved.id.length > 200 ||
          ids.has(saved.id) || !jsonValueIsSafe(saved)) {
        return { valid: false, reason: "נמצא רכיב לא תקין או מזהה כפול." };
      }
      ids.add(saved.id);
      for (const key of ["position", "scale"]) {
        const values = saved[key];
        if (!Array.isArray(values) || values.length !== 3 ||
            !values.every(function (value) { return Number.isFinite(value); })) {
          return { valid: false, reason: "נמצאו נתוני מיקום או שינוי צורה לא תקינים." };
        }
      }
      const rotation = saved.rotation;
      const validRotationOrder = rotation && rotation.length === 4 &&
        ["XYZ", "YZX", "ZXY", "XZY", "YXZ", "ZYX"].includes(rotation[3]);
      if (!Array.isArray(rotation) ||
          (rotation.length !== 3 && !validRotationOrder) ||
          !rotation.slice(0, 3).every(function (value) { return Number.isFinite(value); })) {
        return { valid: false, reason: "נמצאו נתוני מיקום או שינוי צורה לא תקינים." };
      }
      if (saved.position.some(function (value) { return Math.abs(value) > 10000; }) ||
          saved.rotation.slice(0, 3).some(function (value) { return Math.abs(value) > 100000; }) ||
          saved.scale.some(function (value) { return value <= 0 || value > 100; })) {
        return { valid: false, reason: "נמצאו נתוני רכיב מחוץ לטווח בטוח." };
      }
      const known = isKnownComponentType(saved.type, saved.customDefinition);
      for (const key of ["dimensions", "baseDimensions"]) {
        const dimensions = saved[key] || {};
        if (!dimensions || typeof dimensions !== "object" || Array.isArray(dimensions)) {
          return { valid: false, reason: "נתוני מידות הרכיב אינם תקינים." };
        }
        if (known) {
          for (const dimensionKey of Object.keys(dimensions)) {
            if (dimensionKey !== "unit" &&
                (!Number.isFinite(dimensions[dimensionKey]) || dimensions[dimensionKey] <= 0)) {
              return { valid: false, reason: "נמצאה מידת רכיב לא תקינה." };
            }
          }
        }
      }
    }
    if (data.connections !== undefined) {
      if (!Array.isArray(data.connections) || data.connections.length > 5000 ||
          !data.connections.every(function (connection) {
            return connection && typeof connection === "object" &&
              connection.a && connection.b &&
              typeof connection.a.componentId === "string" && connection.a.componentId &&
              typeof connection.a.portId === "string" && connection.a.portId &&
              typeof connection.b.componentId === "string" && connection.b.componentId &&
              typeof connection.b.portId === "string" && connection.b.portId &&
              jsonValueIsSafe(connection);
          })) {
        return { valid: false, reason: "נתוני החיבורים אינם תקינים." };
      }
    }
    return { valid: true, componentIds: ids };
  }

  function createComponent(type, THREE, customDefinition, savedData) {
    if (!isKnownComponentType(type, customDefinition)) {
      const saved = savedData && typeof savedData === "object"
        ? cloneJsonValue(savedData) : { type: type };
      saved.type = type;
      if (customDefinition !== undefined && saved.customDefinition === undefined) {
        saved.customDefinition = cloneJsonValue(customDefinition);
      }
      return createMissingComponentPlaceholder(saved, THREE);
    }
    // Custom parametric parts (v45) are built by their own module from
    // the embedded definition; they expose the exact same userData
    // contract (componentId/connectorPorts/dimensions) as built-ins.
    if (type === "customFlangedSpool") {
      const customObject = window.SimulationCustomComponents.build(customDefinition, THREE);
      if (savedData && typeof savedData === "object") {
        customObject.userData.preservedComponentData = cloneJsonValue(savedData);
        attachEngineering(customObject, savedData);
      }
      return customObject;
    }
    const group = new THREE.Group();
    group.userData.componentType = type;
    group.userData.transformSpace = "local";
    group.userData.snapEnabled = true;
    group.userData.componentId = type + "-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
    const metal = new THREE.MeshStandardMaterial({ color: 0x8296a8, metalness: 0.62, roughness: 0.34 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x278bd2, metalness: 0.35, roughness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x263746, metalness: 0.5, roughness: 0.45 });
    // Flanges are steel, not bright-blue plastic: dark machined disc,
    // near-black gasket on the face, darker hex bolts, and only a thin
    // blue identification ring on the rim of a free port.
    const flangeSteel = new THREE.MeshStandardMaterial({ color: 0x5d6f80, metalness: 0.78, roughness: 0.34 });
    const gasketMaterial = new THREE.MeshStandardMaterial({ color: 0x161d24, metalness: 0.15, roughness: 0.85 });
    const boltMaterial = new THREE.MeshStandardMaterial({ color: 0x333f4c, metalness: 0.8, roughness: 0.38 });
    const boreMaterial = new THREE.MeshStandardMaterial({ color: 0x0b1118, metalness: 0.2, roughness: 0.9 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x1d242c, metalness: 0.05, roughness: 0.92 });
    const safetyOrange = new THREE.MeshStandardMaterial({ color: 0xe07b24, metalness: 0.25, roughness: 0.5 });
    const gaugeFace = new THREE.MeshStandardMaterial({ color: 0xf2f5f7, metalness: 0.05, roughness: 0.55 });
    const supportSteel = new THREE.MeshStandardMaterial({ color: 0x315a7d, metalness: 0.55, roughness: 0.45 });

    function part(geometry, material, x, y, z) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x || 0, y || 0, z || 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    }

    // Straight round bar/pipe between two local points (real fitting
    // bodies, branches and small-bore drain/vent lines).
    function barBetween(a, b, radius, material, segments) {
      const start = new THREE.Vector3(a[0], a[1], a[2]);
      const end = new THREE.Vector3(b[0], b[1], b[2]);
      const direction = end.clone().sub(start);
      const length = direction.length();
      const mesh = part(new THREE.CylinderGeometry(radius, radius, length, segments || 20),
        material || metal,
        (start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2);
      mesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), direction.normalize());
      return mesh;
    }
    // Smooth bent tube along sampled centreline points (elbows).
    function bentTube(points, radius, material) {
      const curve = new THREE.CatmullRomCurve3(points.map(function (point) {
        return new THREE.Vector3(point[0], point[1], point[2]);
      }));
      return part(new THREE.TubeGeometry(curve, 28, radius, 20, false), material || metal, 0, 0, 0);
    }
    function arcPoints(center, radius, fromAngle, toAngle, y) {
      const points = [];
      for (let i = 0; i <= 10; i += 1) {
        const angle = fromAngle + (toAngle - fromAngle) * (i / 10);
        points.push([center[0] + Math.cos(angle) * radius, y,
          center[1] + Math.sin(angle) * radius]);
      }
      return points;
    }
    // Horizontal spool body ending at both flange backs.
    function spoolBody(halfFace, radius, material) {
      return part(new THREE.CylinderGeometry(radius, radius,
        (halfFace - FLANGE_THICKNESS) * 2, 24), material || metal, 0, 0.30, 0)
        .rotation.z = Math.PI / 2;
    }

    // Build one flange whose mating face is the group origin (local z=0)
    // and whose body extends to local z=-FLANGE_THICKNESS. The group is
    // then placed on the port point with local +Z along the port axis.
    function addFlange(spec, index) {
      const od = spec.bore * FLANGE_OD_RATIO;
      const flange = new THREE.Group();
      flange.name = "flange-" + type + "-" + index;
      flange.userData.flangePortId = type + "-fluid-" + index;
      flange.userData.flangeBoreDiameter = spec.bore;
      flange.userData.flangeOuterDiameter = od;
      flange.userData.flangeThickness = FLANGE_THICKNESS;
      flange.position.set(spec.x, spec.y, spec.z);
      flange.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(spec.dx, spec.dy, spec.dz).normalize());
      function flangePart(geometry, material, z, partName) {
        geometry.rotateX(Math.PI / 2); // cylinder Y axis -> flange Z axis
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.z = z;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.flangePart = partName;
        flange.add(mesh);
        return mesh;
      }
      // One integral disc per flange. The dark "gasket" is only the
      // material of the disc's own face cap (zero extra thickness, no
      // separate gasket object): two connected flanges touch directly,
      // steel face to steel face, with a dark face line between them.
      flangePart(new THREE.CylinderGeometry(od / 2, od / 2, FLANGE_THICKNESS, 36),
        [flangeSteel, gasketMaterial, flangeSteel],
        -FLANGE_THICKNESS / 2, "disc");
      // Open bore, recessed 1 mm behind the face plane.
      flangePart(new THREE.CylinderGeometry(spec.bore / 2, spec.bore / 2, 0.004, 28),
        boreMaterial, -0.003, "bore");
      // Subtle blue identification ring on the rim (free-port cue only).
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(od / 2 - 0.004, 0.0035, 8, 40), accent);
      ring.position.z = -FLANGE_THICKNESS + 0.007;
      ring.userData.flangePart = "accent-ring";
      flange.add(ring);
      // Bolt circle: 8 hex studs through the disc, flush with the face
      // and protruding 20 mm behind it as nuts. One InstancedMesh per
      // flange keeps the draw-call cost at one per port.
      const boltLength = FLANGE_THICKNESS + 0.02;
      const boltGeometry = new THREE.CylinderGeometry(0.011, 0.011, boltLength, 6);
      boltGeometry.rotateX(Math.PI / 2);
      // Pre-translate so the geometry bounds match the instanced extent
      // (face z=0 back to z=-boltLength) for Box3/footprint calculations.
      boltGeometry.translate(0, 0, -boltLength / 2);
      const bolts = new THREE.InstancedMesh(boltGeometry, boltMaterial, FLANGE_BOLT_COUNT);
      bolts.userData.flangePart = "bolts";
      // Proportional to OD so matched flanges (scaled to a common OD)
      // have bolt circles of exactly the same radius.
      const boltCircleRadius = od * 0.44;
      const boltMatrix = new THREE.Matrix4();
      for (let i = 0; i < FLANGE_BOLT_COUNT; i += 1) {
        const angle = (i / FLANGE_BOLT_COUNT) * Math.PI * 2;
        boltMatrix.makeTranslation(
          Math.cos(angle) * boltCircleRadius,
          Math.sin(angle) * boltCircleRadius,
          0);
        bolts.setMatrixAt(i, boltMatrix);
      }
      bolts.instanceMatrix.needsUpdate = true;
      bolts.castShadow = true;
      flange.add(bolts);
      group.add(flange);
      return flange;
    }

    if (type === "tank") {
      // Elevated tank body with a visible support frame and two fluid outlets.
      part(new THREE.CylinderGeometry(0.62, 0.62, 1.65, 40, 1, false), metal, 0, 1.30, 0);
      part(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 40), accent, 0, 2.14, 0);
      part(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 40), dark, 0, 0.46, 0);
      // Four support legs and lower cross-braces keep clearance for a bottom pipe.
      [[-0.43,-0.43],[0.43,-0.43],[-0.43,0.43],[0.43,0.43]].forEach(function (p) {
        part(new THREE.BoxGeometry(0.09, 0.42, 0.09), dark, p[0], 0.22, p[1]);
        part(new THREE.BoxGeometry(0.13, 0.05, 0.13), metal, p[0], 0.035, p[1]);
      });
      part(new THREE.BoxGeometry(1.02, 0.07, 0.08), dark, 0, 0.12, -0.43);
      part(new THREE.BoxGeometry(1.02, 0.07, 0.08), dark, 0, 0.12, 0.43);
      part(new THREE.BoxGeometry(0.08, 0.07, 0.86), dark, -0.43, 0.12, 0);
      part(new THREE.BoxGeometry(0.08, 0.07, 0.86), dark, 0.43, 0.12, 0);
      // Four radial side outlets with visible necks, flanges and open bores.
      [
        { x: 1, z: 0, rz: Math.PI / 2 },
        { x: -1, z: 0, rz: Math.PI / 2 },
        { x: 0, z: 1, rx: Math.PI / 2 },
        { x: 0, z: -1, rx: Math.PI / 2 }
      ].forEach(function (port) {
        const direction = new THREE.Vector3(port.x, 0, port.z);
        // Neck ends exactly at the flange back (face 0.8775 - 0.07 =
        // 0.8075): no stub inside or beyond the flange disc.
        const neck = part(new THREE.CylinderGeometry(0.105, 0.105, 0.2275, 24),
          metal, direction.x * 0.69375, 1.02, direction.z * 0.69375);
        neck.rotation.set(port.rx || 0, 0, port.rz || 0);
      });
      // Bottom outlet: face flush with the support feet (y=0.01 before
      // floor offset), neck ends at the flange back (0.01 + 0.07).
      part(new THREE.CylinderGeometry(0.105, 0.105, 0.34, 24), metal, 0, 0.25, 0);
      group.userData.dimensions = { diameter: 1.24, height: 2.18, unit: "m" };
    } else if (type === "pipe") {
      // Body ends at the hub, hub ends at the flange back (x=+-0.93):
      // nothing of the pipe protrudes into or beyond the flange disc.
      part(new THREE.CylinderGeometry(0.13, 0.13, 1.72, 24), metal, 0, 0.18, 0).rotation.z = Math.PI / 2;
      [-1, 1].forEach(function (side) {
        const hub = part(new THREE.CylinderGeometry(0.165, 0.13, 0.07, 24),
          metal, side * 0.895, 0.18, 0);
        hub.rotation.z = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      });
      group.userData.dimensions = { length: 2, diameter: 0.26, unit: "m" };
    } else if (type === "valve") {
      // Body ends at the flange backs (x=+-0.33, faces at +-0.40).
      part(new THREE.CylinderGeometry(0.16, 0.16, 0.66, 24), metal, 0, 0.18, 0).rotation.z = Math.PI / 2;
      part(new THREE.SphereGeometry(0.29, 24, 16), accent, 0, 0.18, 0);
      part(new THREE.CylinderGeometry(0.045, 0.045, 0.55, 12), metal, 0, 0.62, 0);
      part(new THREE.TorusGeometry(0.22, 0.035, 10, 28), accent, 0, 0.92, 0);
      group.userData.dimensions = { length: 0.8, nominalDiameter: 0.32, unit: "m" };
    } else if (type === "pump") {
      part(new THREE.CylinderGeometry(0.42, 0.42, 0.62, 32), accent, 0, 0.35, 0);
      // Discharge neck ends at the flange back (face 0.72 - 0.07 = 0.65).
      part(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 24), metal, 0.48, 0.35, 0).rotation.z = Math.PI / 2;
      part(new THREE.BoxGeometry(0.72, 0.5, 0.62), dark, -0.62, 0.35, 0);
      part(new THREE.CylinderGeometry(0.12, 0.12, 0.28, 20), metal, -0.62, 0.72, 0);
      // Suction neck ends at the flange back (face -1.13 + 0.07 = -1.06).
      part(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 20), metal, -1.02, 0.35, 0).rotation.z = Math.PI / 2;
      group.userData.dimensions = { length: 1.85, width: 0.84, height: 0.9, unit: "m" };
    }

    // One real flange per port, face exactly on the port point.
    (COMPONENT_PORTS[type] || []).forEach(function (spec, index) {
      addFlange(spec, index);
    });

    // Move each component geometry so its lowest point is at local Y=0.
    // This makes the component origin represent its contact with the floor.
    group.updateMatrixWorld(true);
    const localBounds = new THREE.Box3().setFromObject(group);
    const floorOffset = Number.isFinite(localBounds.min.y) ? localBounds.min.y : 0;
    if (Math.abs(floorOffset) > 0.000001) {
      group.children.forEach(function (child) { child.position.y -= floorOffset; });
      group.updateMatrixWorld(true);
    }

    // Fluid connection points are the flange face centres from
    // COMPONENT_PORTS (single source of truth with the geometry above).
    group.userData.snapPoints = (COMPONENT_PORTS[type] || []).map(function (point) {
      return Object.assign({}, point, { kind: "fluid", y: point.y - floorOffset });
    });
    // Every component exposes the same connector-port contract to the shared solver.
    group.userData.connectorPorts = group.userData.snapPoints.map(function (point, index) {
      return {
        id: type + "-fluid-" + index,
        system: point.kind || "fluid",
        interfaceType: "generic-fluid",
        nominalDiameter: point.dn || null,
        sizeVerified: !!point.dn,
        strictNominal: false,
        gender: "neutral",
        position: [point.x, point.y, point.z],
        axis: [point.dx, point.dy, point.dz],
        flangeBoreDiameter: point.bore,
        flangeOuterDiameter: point.bore * FLANGE_OD_RATIO,
        flangeThickness: FLANGE_THICKNESS,
        engagementDepth: 0,
        visibleInterface: true
      };
    });

    group.userData.displayName = CATALOG.find(function (item) { return item.id === type; }).name;
    if (savedData && typeof savedData === "object") {
      // Loaded component: preserve exactly. If the saved record has no
      // `engineering`, none is injected (no migration of old projects).
      group.userData.preservedComponentData = cloneJsonValue(savedData);
      attachEngineering(group, savedData);
    } else {
      // Newly created built-in: attach its legacy engineering record.
      createBuiltinEngineering(group, type);
    }
    group.traverse(function (child) {
      if (child.isMesh) child.userData.parentComponent = group;
    });
    return group;
  }


  // ---- Flange pair matching (pure, also used by Node tests) ----
  function flangeGroupFor(object, port) {
    if (!object || !port) return null;
    let found = null;
    object.traverse(function (node) {
      if (!found && node.userData && node.userData.flangePortId === port.id) {
        found = node;
      }
    });
    return found;
  }

  // World state of the ACTUAL flange face: position is the flange group
  // origin (the mating plane), axis its outward normal, and bore/OD are
  // measured through the component's world transform (scale included).
  function worldFlangeState(object, port, THREE) {
    object.updateMatrixWorld(true);
    const group = flangeGroupFor(object, port);
    const face = group
      ? group.getWorldPosition(new THREE.Vector3())
      : new THREE.Vector3().fromArray(port.position).applyMatrix4(object.matrixWorld);
    const axis = new THREE.Vector3().fromArray(port.axis)
      .transformDirection(object.matrixWorld).normalize();
    // Radial scale: how long a unit vector across the face becomes.
    const localAxis = new THREE.Vector3().fromArray(port.axis).normalize();
    const helper = Math.abs(localAxis.y) < 0.9
      ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(localAxis, helper).normalize();
    const v = new THREE.Vector3().crossVectors(localAxis, u).normalize();
    const origin = new THREE.Vector3().fromArray(port.position);
    function scaledLength(direction) {
      const end = origin.clone().add(direction).applyMatrix4(object.matrixWorld);
      const start = origin.clone().applyMatrix4(object.matrixWorld);
      return end.distanceTo(start);
    }
    const radialScale = (scaledLength(u) + scaledLength(v)) / 2;
    const bore = (port.flangeBoreDiameter || 0.26) * radialScale;
    const baseOd = (port.flangeOuterDiameter || bore * FLANGE_OD_RATIO) * radialScale;
    const groupScale = group ? Math.abs(group.scale.x) : 1;
    return {
      group: group,
      position: face,
      axis: axis,
      boreDiameter: bore,
      outerDiameter: baseOd * groupScale,
      baseOuterDiameter: baseOd,
      thickness: (port.flangeThickness || FLANGE_THICKNESS) *
        scaledLength(localAxis) * (group ? Math.abs(group.scale.z) : 1)
    };
  }

  function setFlangeOuterDiameter(object, port, desiredOd, THREE) {
    const state = worldFlangeState(object, port, THREE);
    if (!state.group || !(desiredOd > 0) || !(state.baseOuterDiameter > 0)) return false;
    const scale = desiredOd / state.baseOuterDiameter;
    state.group.scale.x = scale;
    state.group.scale.y = scale;
    // Thickness follows the matched OD too, so a pipe adapted to a
    // scaled tank does not keep a thicker disc than the tank flange.
    const desiredThickness = desiredOd * (FLANGE_THICKNESS / (0.26 * FLANGE_OD_RATIO));
    if (state.thickness > 0) {
      state.group.scale.z = desiredThickness / state.thickness;
    }
    object.updateMatrixWorld(true);
    return true;
  }

  function resetFlange(object, port) {
    const group = flangeGroupFor(object, port);
    if (!group) return;
    group.scale.x = 1;
    group.scale.y = 1;
    group.scale.z = 1;
    object.updateMatrixWorld(true);
  }

  // Make two mating flanges identical: same outer diameter (from the
  // larger bore, so neither bore is covered) and bolt circles in phase,
  // so each stud meets its counterpart at the face plane.
  function matchFlangePair(objectA, portA, objectB, portB, THREE) {
    const stateA = worldFlangeState(objectA, portA, THREE);
    const stateB = worldFlangeState(objectB, portB, THREE);
    const commonOd = Math.max(stateA.boreDiameter, stateB.boreDiameter) * FLANGE_OD_RATIO;
    setFlangeOuterDiameter(objectA, portA, commonOd, THREE);
    setFlangeOuterDiameter(objectB, portB, commonOd, THREE);
    if (stateA.group && stateB.group) {
      // Rotate A's flange around its own axis by the smallest angle that
      // brings its bolt pattern into phase with B's (pattern repeats
      // every 360/FLANGE_BOLT_COUNT degrees).
      const refA = new THREE.Vector3(1, 0, 0)
        .transformDirection(stateA.group.matrixWorld).normalize();
      const refB = new THREE.Vector3(1, 0, 0)
        .transformDirection(stateB.group.matrixWorld).normalize();
      const axisA = stateA.axis;
      let angle = Math.atan2(
        new THREE.Vector3().crossVectors(refA, refB).dot(axisA),
        refA.dot(refB));
      const period = (Math.PI * 2) / FLANGE_BOLT_COUNT;
      angle = ((angle % period) + period) % period;
      if (angle > period / 2) angle -= period;
      if (Math.abs(angle) > 0.000001) {
        stateA.group.quaternion.multiply(
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle));
        objectA.updateMatrixWorld(true);
      }
    }
    return {
      outerDiameter: commonOd,
      a: worldFlangeState(objectA, portA, THREE),
      b: worldFlangeState(objectB, portB, THREE)
    };
  }

  // ---- Move-only manual drag lock (v40, pure, also used by Node tests) ----
  // A one-finger drag that starts on the selected component, its end, or
  // the narrow screen margin around it is translation only. The screen
  // hull test claims that margin before the camera can orbit (which made
  // the component appear to grow/shrink by perspective), while touches
  // farther away remain ordinary camera gestures. The lock snapshot is
  // restored during the drag, on release, and after the fixed-joint
  // solver runs, so no solver or release path can resize/rotate a dragged
  // or connected component. Size/angle changes remain menu actions.
  const MOVE_ONLY_EDGE_MARGIN_PX = 36;
  const FLANGE_OD_EQUAL_TOLERANCE = 0.0005; // 0.5 mm
  function convexHull2D(points) {
    const sorted = (points || []).filter(function (point) {
      return point && Number.isFinite(point.x) && Number.isFinite(point.y);
    }).slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    const unique = [];
    sorted.forEach(function (point) {
      const last = unique[unique.length - 1];
      if (!last || last.x !== point.x || last.y !== point.y) unique.push(point);
    });
    if (unique.length <= 1) return unique;
    function cross(origin, a, b) {
      return (a.x - origin.x) * (b.y - origin.y) -
        (a.y - origin.y) * (b.x - origin.x);
    }
    const lower = [], upper = [];
    unique.forEach(function (point) {
      while (lower.length >= 2 &&
          cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
      lower.push(point);
    });
    unique.slice().reverse().forEach(function (point) {
      while (upper.length >= 2 &&
          cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
      upper.push(point);
    });
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }
  function distancePointToSegment2D(point, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? Math.max(0, Math.min(1,
      ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq)) : 0;
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
  }
  function screenPointNearHull(point, points, marginPx) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const hull = convexHull2D(points);
    if (!hull.length) return false;
    const margin = Number.isFinite(marginPx) ? Math.max(0, marginPx) : MOVE_ONLY_EDGE_MARGIN_PX;
    if (hull.length === 1) {
      return Math.hypot(point.x - hull[0].x, point.y - hull[0].y) <= margin;
    }
    if (hull.length === 2) {
      return distancePointToSegment2D(point, hull[0], hull[1]) <= margin;
    }
    let sign = 0, nearestEdge = Infinity;
    for (let i = 0; i < hull.length; i += 1) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      nearestEdge = Math.min(nearestEdge, distancePointToSegment2D(point, a, b));
      const cross = (b.x - a.x) * (point.y - a.y) -
        (b.y - a.y) * (point.x - a.x);
      if (Math.abs(cross) > 1e-9) {
        const currentSign = Math.sign(cross);
        if (sign && currentSign !== sign) return nearestEdge <= margin;
        sign = currentSign;
      }
    }
    return true; // inside the projected component hull
  }
  function flangeOuterDiametersEqual(odA, odB) {
    return Number.isFinite(odA) && Number.isFinite(odB) &&
      Math.abs(odA - odB) <= FLANGE_OD_EQUAL_TOLERANCE;
  }
  function captureMoveOnlyLock(objects) {
    const seen = new Set(), snapshots = [];
    (objects || []).forEach(function (object) {
      if (!object || seen.has(object)) return;
      seen.add(object);
      const flanges = [];
      object.traverse(function (node) {
        if (node.userData && node.userData.flangePortId) {
          flanges.push({
            node: node,
            scale: node.scale.clone(),
            quaternion: node.quaternion.clone()
          });
        }
      });
      snapshots.push({
        object: object,
        scale: object.scale.clone(),
        quaternion: object.quaternion.clone(),
        flanges: flanges
      });
    });
    return snapshots;
  }
  function enforceMoveOnlyLock(lock) {
    (lock || []).forEach(function (snapshot) {
      snapshot.object.scale.copy(snapshot.scale);
      snapshot.object.quaternion.copy(snapshot.quaternion);
      snapshot.flanges.forEach(function (flange) {
        flange.node.scale.copy(flange.scale);
        flange.node.quaternion.copy(flange.quaternion);
      });
      snapshot.object.updateMatrixWorld(true);
    });
  }
  function moveOnlyLockHas(lock, object) {
    return !!(lock || []).some(function (snapshot) {
      return snapshot.object === object;
    });
  }

  // ---- Stable relative drag mapping (v41, pure, Node-testable) ----
  // The old drag intersected the finger ray with a horizontal plane at
  // selected.position.y. Touching the top/edge of a tall component put
  // that intersection metres behind it, and at a low camera angle a
  // 10 px vertical finger move could move the component metres (the
  // component "escaped"). Relative screen-to-world mapping has no
  // absolute grab point to jump from: zero finger delta is exactly zero
  // world delta, and sensitivity is capped at low camera angles.
  const STABLE_DRAG_DEADZONE_PX = 6;
  const STABLE_DRAG_MIN_VERTICAL_SINE = 0.5; // cap vertical gain at 2x
  function stableDragBasis(camera, THREE) {
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3(1, 0, 0)
      .applyQuaternion(camera.quaternion);
    right.y = 0;
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const groundForward = new THREE.Vector3(forward.x, 0, forward.z);
    if (groundForward.lengthSq() < 1e-8) {
      groundForward.set(-right.z, 0, right.x);
    }
    groundForward.normalize();
    return {
      right: right,
      groundForward: groundForward,
      // Sine of camera elevation: 1 looking straight down, ~0 at horizon.
      verticalSine: Math.min(1, Math.abs(forward.y))
    };
  }
  function stableDragDelta(startClient, currentClient, basis,
      metersPerPixel) {
    let dx = currentClient.x - startClient.x;
    let dy = currentClient.y - startClient.y;
    const distancePx = Math.hypot(dx, dy);
    if (!(distancePx > STABLE_DRAG_DEADZONE_PX) ||
        !(metersPerPixel > 0) || !basis) {
      return { x: 0, z: 0, active: false };
    }
    // Subtractive deadzone: crossing it starts from zero, never jumps.
    const scale = (distancePx - STABLE_DRAG_DEADZONE_PX) / distancePx;
    dx *= scale; dy *= scale;
    const verticalMetersPerPixel = metersPerPixel /
      Math.max(STABLE_DRAG_MIN_VERTICAL_SINE, basis.verticalSine || 0);
    // Screen right -> camera right on the ground. Screen down -> toward
    // the camera on the ground (-groundForward), with capped gain.
    return {
      x: basis.right.x * dx * metersPerPixel -
        basis.groundForward.x * dy * verticalMetersPerPixel,
      z: basis.right.z * dx * metersPerPixel -
        basis.groundForward.z * dy * verticalMetersPerPixel,
      active: true
    };
  }

  // ---- One straight connection axis (pure, also used by Node tests) ----
  // Port centreline heights differ a lot by design (tank side port
  // y=1.01 m, pipe 0.20 m, valve 0.29 m, pump 0.31 m at base scale, and
  // scaling a tank to 0.6/1.4 moves its side port to 0.61/1.41 m), so a
  // floor-dragged pipe can never sit on the tank's connection line by
  // itself. Menu connect therefore aligns in full 3D: the moving
  // component rotates until its port axis is anti-parallel to the target
  // axis and translates (lifting/lowering included, never floor-locked)
  // until the flange faces coincide on that one straight line.
  function axisMatchMetrics(sourcePosition, targetPosition, targetAxis) {
    const axis = targetAxis.clone().normalize();
    const delta = sourcePosition.clone().sub(targetPosition);
    const axial = delta.dot(axis); // >0: source in front of target face
    const lateralVector = delta.clone().addScaledVector(axis, -axial);
    const lateral = lateralVector.length();
    return {
      axial: axial,
      lateral: lateral,
      distance: delta.length(),
      // Prefer the port whose straight axis line the moving port is
      // already closest to; axial gap and height difference matter less
      // because alignment closes them exactly.
      score: lateral * 1.5 + Math.max(0, axial) * 0.35 + delta.length() * 0.05
    };
  }
  function alignPortToAxis(object, sourcePort, targetPosition, targetAxis, THREE) {
    if (!object || !sourcePort) return false;
    const desiredAxis = targetAxis.clone().negate().normalize();
    const currentAxis = worldFlangeState(object, sourcePort, THREE).axis;
    const rotation = new THREE.Quaternion()
      .setFromUnitVectors(currentAxis, desiredAxis);
    object.quaternion.premultiply(rotation);
    object.updateMatrixWorld(true);
    const sourcePosition = worldFlangeState(object, sourcePort, THREE).position;
    object.position.add(targetPosition.clone().sub(sourcePosition));
    object.updateMatrixWorld(true);
    return true;
  }
  // Centreline guide points (world) for a component's ports: one thin
  // straight segment through each port along its axis.
  function centerlineGuidePoints(object, THREE) {
    const points = [];
    (object.userData.connectorPorts || []).forEach(function (port) {
      const state = worldFlangeState(object, port, THREE);
      points.push(
        state.position.clone().addScaledVector(state.axis, -0.45),
        state.position.clone().addScaledVector(state.axis, 0.75));
    });
    return points;
  }

  // ---- Grid bounds guard (pure math, also used by Node tests) ----
  // The grid is 20 x 20 m: x/z in [-10, 10] (scene.js GridHelper(20, 40)).
  // A component's footprint is the XZ extent of every mesh's oriented
  // bounding box, so rotation, scale and pipe length are all accounted.
  const GRID_HALF_SIZE = 10;
  const GRID_EPSILON = 0.001;

  function gridFootprintBounds(objects, THREE) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    (objects || []).forEach(function (object) {
      if (!object) return;
      object.updateMatrixWorld(true);
      object.traverse(function (node) {
        if (!node.isMesh || node.isInstancedMesh || !node.visible || !node.geometry) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const bb = node.geometry.boundingBox;
        if (!bb || bb.isEmpty()) return;
        [bb.min.x, bb.max.x].forEach(function (x) {
          [bb.min.y, bb.max.y].forEach(function (y) {
            [bb.min.z, bb.max.z].forEach(function (z) {
              const corner = new THREE.Vector3(x, y, z).applyMatrix4(node.matrixWorld);
              if (corner.x < minX) minX = corner.x;
              if (corner.x > maxX) maxX = corner.x;
              if (corner.z < minZ) minZ = corner.z;
              if (corner.z > maxZ) maxZ = corner.z;
            });
          });
        });
      });
    });
    if (!Number.isFinite(minX)) return null;
    return {
      minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ,
      width: maxX - minX, depth: maxZ - minZ
    };
  }

  // Shift needed to bring bounds fully inside [-half, half] on both axes.
  // fits=false when the footprint is larger than the grid itself.
  function gridShiftForBounds(bounds, half) {
    if (!bounds) return { dx: 0, dz: 0, fits: true, hit: false };
    const fits = bounds.width <= half * 2 + GRID_EPSILON &&
      bounds.depth <= half * 2 + GRID_EPSILON;
    let dx = 0, dz = 0;
    if (fits) {
      if (bounds.minX < -half) dx = -half - bounds.minX;
      else if (bounds.maxX > half) dx = half - bounds.maxX;
      if (bounds.minZ < -half) dz = -half - bounds.minZ;
      else if (bounds.maxZ > half) dz = half - bounds.maxZ;
    }
    return {
      dx: dx, dz: dz, fits: fits,
      hit: !fits || Math.abs(dx) > GRID_EPSILON || Math.abs(dz) > GRID_EPSILON
    };
  }

  // Clamp a translation delta so bounds+delta stays inside the grid.
  // Each axis clamps independently, so dragging slides along the edge.
  // An oversize footprint may only move toward the grid centre.
  function gridClampDelta(bounds, delta, half) {
    if (!bounds) return { x: delta.x, z: delta.z, hit: false };
    let x = delta.x, z = delta.z;
    const minDx = -half - bounds.minX, maxDx = half - bounds.maxX;
    const minDz = -half - bounds.minZ, maxDz = half - bounds.maxZ;
    if (minDx <= maxDx) x = Math.min(maxDx, Math.max(minDx, x));
    else {
      const cx = (bounds.minX + bounds.maxX) / 2;
      if (cx > 0) x = Math.min(x, 0); else if (cx < 0) x = Math.max(x, 0);
    }
    if (minDz <= maxDz) z = Math.min(maxDz, Math.max(minDz, z));
    else {
      const cz = (bounds.minZ + bounds.maxZ) / 2;
      if (cz > 0) z = Math.min(z, 0); else if (cz < 0) z = Math.max(z, 0);
    }
    return {
      x: x, z: z,
      hit: Math.abs(x - delta.x) > GRID_EPSILON ||
        Math.abs(z - delta.z) > GRID_EPSILON
    };
  }

  // One angle definition for the whole rotation menu: 0°–359°,
  // positive = counter-clockwise viewed from above (↶).
  function normalizeDegrees360(degrees) {
    const value = Number(degrees);
    if (!Number.isFinite(value)) return 0;
    return ((value % 360) + 360) % 360;
  }
  function shortestAngleDelta(targetDegrees, currentDegrees) {
    return ((normalizeDegrees360(targetDegrees) -
      normalizeDegrees360(currentDegrees) + 540) % 360) - 180;
  }
  function formatAngleDegrees(degrees) {
    const value = normalizeDegrees360(degrees);
    const rounded = Math.round(value * 10) / 10;
    const shown = rounded >= 360 ? 0 : rounded;
    return (Number.isInteger(shown) ? String(shown) : shown.toFixed(1)) + "°";
  }

  // ---- Alignment indicator (read-only; never moves anything) ----
  // The user arranges components himself: this only reports whether the
  // selected centre shares an X or Z line with another component centre
  // and whether its angle is straight with the grid. No snap, no layout.
  const ALIGNMENT_TOLERANCE_M = 0.02; // 2 cm counts as "in line"
  const ALIGNMENT_NEAR_M = 0.30;      // report deviation up to 30 cm
  function alignmentIndicatorState(selected, others, yawDegrees) {
    const yaw = normalizeDegrees360(yawDegrees);
    const nearestStraight = (Math.round(yaw / 90) * 90) % 360;
    const angleDeviation = Math.abs(shortestAngleDelta(nearestStraight, yaw));
    const angle = {
      yaw: yaw,
      nearestStraight: nearestStraight,
      deviationDegrees: angleDeviation,
      straightWithGrid: angleDeviation <= 0.5
    };
    let best = null;
    (others || []).forEach(function (other) {
      if (!other || !Number.isFinite(other.x) || !Number.isFinite(other.z)) return;
      // Same x => centres share a line running along Z; the lateral
      // deviation is measured on X. Same z => line along X, deviation on Z.
      const candidates = [
        { axis: "x", lineAxis: "z", signedDeviation: selected.x - other.x },
        { axis: "z", lineAxis: "x", signedDeviation: selected.z - other.z }
      ];
      candidates.forEach(function (candidate) {
        const deviation = Math.abs(candidate.signedDeviation);
        if (!best || deviation < best.deviationM) {
          best = {
            name: other.name || "רכיב",
            x: other.x,
            z: other.z,
            axis: candidate.axis,
            lineAxis: candidate.lineAxis,
            signedDeviationM: candidate.signedDeviation,
            deviationM: deviation
          };
        }
      });
    });
    const line = best && best.deviationM <= ALIGNMENT_NEAR_M ? {
      name: best.name,
      x: best.x,
      z: best.z,
      axis: best.axis,
      lineAxis: best.lineAxis,
      signedDeviationM: best.signedDeviationM,
      deviationM: best.deviationM,
      deviationCm: Math.round(best.deviationM * 100),
      aligned: best.deviationM <= ALIGNMENT_TOLERANCE_M
    } : null;
    const angleText = angle.straightWithGrid
      ? "ישר עם הגריד ✓ (" + formatAngleDegrees(yaw) + ")"
      : "זווית " + formatAngleDegrees(yaw) + ", " +
        formatAngleDegrees(angleDeviation) + " מהישר הקרוב (" +
        formatAngleDegrees(nearestStraight) + ")";
    let lineText;
    if (!line) lineText = "אין רכיב באותו קו";
    else if (line.aligned) lineText = "בקו ישר ✓ עם " + line.name;
    else {
      lineText = "סטייה " + line.deviationCm + " ס״מ מהקו עם " + line.name +
        " — הזז בציר " + line.axis.toUpperCase();
    }
    return {
      toleranceM: ALIGNMENT_TOLERANCE_M,
      nearM: ALIGNMENT_NEAR_M,
      line: line,
      angle: angle,
      text: lineText + " · " + angleText
    };
  }

  function initialize(sceneApi) {
    if (!sceneApi || !sceneApi.scene || !sceneApi.camera || !window.THREE) return;
    const THREE = window.THREE;
    const workspace = document.getElementById("workspace");
    const canvas = sceneApi.renderer.domElement;
    if (!workspace || !canvas || document.getElementById("component-library")) return;

    const panel = document.createElement("section");
    panel.id = "component-library";
    panel.dir = "rtl";
    panel.setAttribute("aria-label", "ספריית רכיבים הנדסיים");
    panel.hidden = true;
    panel.innerHTML =
      '<div class="component-library-header"><strong>רכיבים</strong><button type="button" id="open-component-manager">ניהול רכיבים</button><button type="button" id="open-assembly-manager">מבנה מכלולים</button><button type="button" id="close-component-library" aria-label="סגור ספרייה">✕</button></div>' +
      '<p class="component-library-hint">אבני בניין: בחר רכיב, הצב וסדר בעצמך. אין בנייה אוטומטית.</p>' +
      ["מכלים ומכונות"].map(function (category) {
        return '<h3 class="component-library-group">' + category + '</h3>' +
          '<div class="component-library-grid">' +
          CATALOG.filter(function (item) { return item.category === category; })
            .map(function (item) {
              return '<button type="button" class="component-card" data-component="' + item.id + '">' +
                '<span class="component-card-icon" aria-hidden="true">' +
                ({ tank: "▤", pipe: "━", valve: "◉", pump: "⚙" }[item.id] || "•") + '</span>' +
                '<span class="component-card-text"><strong class="component-card-name">' + item.name + '</strong><small class="component-card-desc">' + item.description + '</small></span></button>';
            }).join("") + '</div>';
      }).join("") +
      '<p id="component-library-status" role="status">טוען את הפרויקט השמור...</p>';
    panel.setAttribute("data-no-camera-gesture", "");
    workspace.appendChild(panel);
    // v54 full touch isolation: touches/scrolls inside the components
    // bottom sheet never reach the scene camera or component dragging
    // (camera.js also excludes #component-library explicitly). Clicks
    // are not stopped, so adding a component still works. Scene drags
    // never open/close/move this panel: selection no longer closes it;
    // only the close button or explicitly adding a component does.
    ["pointerdown", "pointermove", "pointerup", "pointercancel",
     "touchstart", "touchmove", "touchend", "touchcancel",
     "mousedown", "mousemove", "mouseup", "wheel", "dblclick",
     "contextmenu", "gesturestart", "gesturechange", "gestureend"]
      .forEach(function (type) {
        panel.addEventListener(type, function (event) {
          event.stopPropagation();
        }, { passive: true });
      });

    const manager = document.createElement("section");
    manager.id = "component-manager";
    manager.dir = "rtl";
    manager.hidden = true;
    manager.setAttribute("aria-label", "ניהול רכיבים בסצנה");
    manager.style.cssText = "position:absolute;z-index:30;top:calc(env(safe-area-inset-top) + 12px);right:12px;left:12px;max-height:65%;overflow:auto;padding:14px;border:1px solid #3b4b5d;border-radius:16px;background:rgba(14,20,28,.98);color:#e6edf3;touch-action:pan-y;";
    manager.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><strong>ניהול רכיבים</strong><button type="button" id="close-component-manager">סגור</button></div>' +
      '<p style="margin:10px 0;color:#aebdca">בחר רכיב מהרשימה כדי לסמן אותו בסצנה, או מחק אותו כאן.</p>' +
      '<div id="component-manager-list" style="display:grid;gap:8px"></div>' +
      '<button type="button" id="delete-all-components" style="width:100%;margin-top:12px;padding:12px;border:1px solid #a94444;border-radius:10px;background:#4b2025;color:white">מחק את כל הרכיבים</button>' +
      '<p id="component-manager-status" role="status" style="margin:8px 0 0"></p>';
    workspace.appendChild(manager);

    const assemblyPanel = document.createElement("section");
    assemblyPanel.id = "assembly-manager";
    assemblyPanel.dir = "rtl";
    assemblyPanel.hidden = true;
    assemblyPanel.setAttribute("aria-label", "מבנה מכלולים");
    assemblyPanel.style.cssText = "position:absolute;z-index:32;top:calc(env(safe-area-inset-top) + 12px);right:12px;left:12px;max-height:72%;overflow:auto;padding:14px;border:1px solid #46627c;border-radius:16px;background:rgba(10,17,26,.98);color:#e6edf3;touch-action:pan-y;";
    assemblyPanel.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><strong>מבנה המכלולים</strong><button type="button" id="close-assembly-manager">סגור</button></div>' +
      '<p style="margin:8px 0;color:#aebdca">סמן לפחות שני רכיבים כדי ליצור מהם תת־מכלול. הפעולה מארגנת את המבנה בלבד ואינה מזיזה את הרכיבים בסצנה.</p>' +
      '<label style="display:block;margin:10px 0 6px">שם תת־המכלול <input id="assembly-group-name" type="text" maxlength="60" placeholder="לדוגמה: מערכת קירור" style="width:100%;padding:10px;border-radius:8px;border:1px solid #40536a;background:#111b27;color:#fff"></label>' +
      '<button type="button" id="create-assembly-group" style="width:100%;padding:11px;border:1px solid #438bd4;border-radius:10px;background:#183b5a;color:#fff">צור תת־מכלול מהרכיבים המסומנים</button>' +
      '<div style="display:grid;gap:7px;margin-top:14px;padding:10px;border:1px solid #52677c;border-radius:10px"><strong>מפרק קשיח פעיל</strong><small>בחר שני רכיבים. המפרק ישמור בפועל על המרחק והכיוון היחסיים ביניהם גם בזמן הזזה או סיבוב.</small><select id="joint-part-a" style="padding:9px;background:#111b27;color:#fff;border:1px solid #40536a;border-radius:8px"><option value="">רכיב ראשון</option></select><select id="joint-part-b" style="padding:9px;background:#111b27;color:#fff;border:1px solid #40536a;border-radius:8px"><option value="">רכיב שני</option></select><button type="button" id="create-fixed-joint" style="padding:10px;border:1px solid #438bd4;border-radius:8px;background:#183b5a;color:#fff">צור מפרק קשיח</button><div id="joint-list" style="display:grid;gap:5px"></div><small>כרגע ממומש ונפתר בפועל מפרק קשיח. מפרקים סיבוביים והחלקה יתווספו רק לאחר מימוש מגבלות התנועה שלהם.</small></div>' +
      '<div id="assembly-tree" style="display:grid;gap:7px;margin-top:12px"></div>' +
      '<p id="assembly-manager-status" role="status" style="margin:10px 0 0;color:#b8c8d8"></p>';
    workspace.appendChild(assemblyPanel);

    const properties = document.createElement("section");
    properties.id = "object-properties";
    properties.dir = "rtl";
    properties.hidden = true;
    properties.setAttribute("aria-label", "מאפייני האובייקט הנבחר");
    properties.innerHTML =
      '<div class="object-properties-header"><strong>מאפייני אובייקט</strong><button type="button" id="close-object-properties" aria-label="סגור מאפיינים">✕</button></div>' +
      '<p id="selected-object-name">לא נבחר אובייקט</p>' +
      '<div class="transform-grid">' +
      '<label>מיקום X <input data-position="x" type="number" step="0.1"></label>' +
      '<label>מיקום Y <input data-position="y" type="number" step="0.1"></label>' +
      '<label>מיקום Z <input data-position="z" type="number" step="0.1"></label>' +
      '</div>' +
      '<strong class="properties-section-title">מידות הרכיב</strong><div id="component-dimensions" class="transform-grid"></div>' +
      '<p id="object-properties-hint">בחר רכיב בסצנה כדי לערוך את מיקומו ואת מידותיו.</p>' +
      '';
    workspace.appendChild(properties);

    const navButtons = Array.from(document.querySelectorAll("#bottom-nav button"));
    const componentsButton = navButtons.find(function (button) { return button.textContent.trim() === "רכיבים"; });
    const closeLibrary = panel.querySelector("#close-component-library");
    const status = panel.querySelector("#component-library-status");
    const nameLabel = properties.querySelector("#selected-object-name");
    const hint = properties.querySelector("#object-properties-hint");
    let deleteButton = null;
    const managerList = manager.querySelector("#component-manager-list");
    const managerStatus = manager.querySelector("#component-manager-status");
    const openManagerButton = panel.querySelector("#open-component-manager");
    const openAssemblyButton = panel.querySelector("#open-assembly-manager");
    const assemblyTree = assemblyPanel.querySelector("#assembly-tree");
    const assemblyStatus = assemblyPanel.querySelector("#assembly-manager-status");
    const assemblyGroupName = assemblyPanel.querySelector("#assembly-group-name");
    const createAssemblyGroupButton = assemblyPanel.querySelector("#create-assembly-group");
    const jointPartA = assemblyPanel.querySelector("#joint-part-a");
    const jointPartB = assemblyPanel.querySelector("#joint-part-b");
    const createFixedJointButton = assemblyPanel.querySelector("#create-fixed-joint");
    const jointList = assemblyPanel.querySelector("#joint-list");
    const checkedAssemblyComponents = new Set();
    let activeAssemblyId = null;
    let count = 0;
    let selected = null;
    let selectionBox = null;
    let pointerStart = null;
    let dragState = null;
    function getTransformSpace() {
      return selected && selected.userData.transformSpace === "global" ? "global" : "local";
    }
    const STORAGE_PROJECT_ID = "simulation-lab-default-project";
    let storageReady = false;
    let storageFailed = false;
    let storageFailureReason = "";
    let saveRequestedWhileLoading = false;
    let saveTimer = null;
    let saveQueue = Promise.resolve();
    // Undo/redo history: snapshots use the existing project serialization
    // (collectProjectData), excluding camera view and save timestamp.
    const HISTORY_LIMIT = 50;
    const undoStack = [];
    const redoStack = [];
    let historyReady = false;
    let applyingHistory = false;
    let currentHistorySnapshot = null;
    let currentHistorySignature = "";
    let historyCoalesceUntil = 0;
    let undoButton = null;
    let redoButton = null;


    // Link the existing scene components to the assembly data model without changing the Three.js scene graph.
    let assemblyModel = window.SimulationAssembly
      ? window.SimulationAssembly.create({ name: "המכלול הראשי" })
      : null;


    // ---- Grid bounds guard: no component leaves the 20 x 20 m grid ----
    // Every path that moves/scales/rotates components goes through here:
    // body drag and arrows clamp the delta (slide along the edge),
    // rotation/size shift the whole connected assembly back inside or are
    // rejected when larger than the grid, spawn/duplicate/connect/load/
    // undo clamp as a unit so flange contact is never broken for bounds.
    const GRID_HALF = Number.isFinite(sceneApi.gridHalfSize) && sceneApi.gridHalfSize > 0
      ? sceneApi.gridHalfSize : GRID_HALF_SIZE;
    let lastGridNoticeAt = 0;
    let pendingGridNotice = "";
    function gridNotice(message, force) {
      const now = Date.now();
      if (!force && now - lastGridNoticeAt < 1200) return false;
      lastGridNoticeAt = now;
      pendingGridNotice = message;
      try { if (dockStatus) dockStatus.textContent = message; } catch (error) {}
      return true;
    }
    function takeGridNotice() {
      const message = pendingGridNotice;
      pendingGridNotice = "";
      return message;
    }
    // Connected assembly closure: fluid connections + fixed joints.
    function boundsClosure(objects) {
      const byId = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      const adjacency = new Map();
      function link(a, b) {
        a = String(a); b = String(b);
        if (!adjacency.has(a)) adjacency.set(a, new Set());
        if (!adjacency.has(b)) adjacency.set(b, new Set());
        adjacency.get(a).add(b);
        adjacency.get(b).add(a);
      }
      if (window.SimulationConnectors) {
        window.SimulationConnectors.getConnections().forEach(function (connection) {
          link(connection.a.componentId, connection.b.componentId);
        });
      }
      if (assemblyModel) {
        const nodeById = new Map(assemblyModel.getNodes().map(function (node) {
          return [node.id, node];
        }));
        assemblyModel.getJoints().forEach(function (joint) {
          const a = nodeById.get(joint.a), b = nodeById.get(joint.b);
          if (a && b && a.componentId && b.componentId) link(a.componentId, b.componentId);
        });
      }
      const seen = new Set(), queue = [];
      (objects || []).forEach(function (object) {
        if (!object) return;
        const id = String(object.userData.componentId);
        if (!seen.has(id)) { seen.add(id); queue.push(id); }
      });
      while (queue.length) {
        (adjacency.get(queue.shift()) || new Set()).forEach(function (id) {
          if (!seen.has(id)) { seen.add(id); queue.push(id); }
        });
      }
      const result = Array.from(seen).map(function (id) { return byId.get(id); })
        .filter(Boolean);
      (objects || []).forEach(function (object) {
        if (object && !result.includes(object)) result.push(object);
      });
      return result;
    }
    function clampObjectsToGrid(objects, options) {
      options = options || {};
      const group = options.expand === false
        ? (objects || []).filter(Boolean)
        : boundsClosure(objects);
      const bounds = gridFootprintBounds(group, THREE);
      if (!bounds) return { ok: true, fits: true, shifted: false, hit: false, group: group };
      const shift = gridShiftForBounds(bounds, GRID_HALF);
      let dx = shift.dx, dz = shift.dz;
      if (!shift.fits && options.centerIfOversize) {
        dx = -(bounds.minX + bounds.maxX) / 2;
        dz = -(bounds.minZ + bounds.maxZ) / 2;
      }
      if (dx || dz) {
        group.forEach(function (object) {
          object.position.x += dx;
          object.position.z += dz;
          object.updateMatrixWorld(true);
        });
      }
      if (shift.hit && options.notify !== false) {
        gridNotice(options.message ||
          "הגעת לגבול הגריד — הרכיב נשאר בתוך הגריד.", options.forceNotice);
      }
      return {
        ok: shift.fits, fits: shift.fits, shifted: !!(dx || dz),
        hit: shift.hit, dx: dx, dz: dz, group: group, bounds: bounds
      };
    }
    // Clamp every assembly in the scene as a unit (load / undo / redo).
    function clampAllComponentsToGrid(options) {
      options = options || {};
      const remaining = new Set(getSceneComponents());
      let shifted = false, oversize = false;
      while (remaining.size) {
        const first = remaining.values().next().value;
        const group = boundsClosure([first]);
        group.forEach(function (object) { remaining.delete(object); });
        if (group.some(function (object) { return object.userData.missingComponent; })) {
          continue;
        }
        const result = clampObjectsToGrid(group, {
          expand: false, centerIfOversize: true, notify: false
        });
        shifted = shifted || result.shifted;
        oversize = oversize || !result.fits;
      }
      if (shifted && options.notify !== false) {
        gridNotice(oversize
          ? "רכיב גדול מהגריד מורכז בגריד; הקטן אותו כדי שייכנס כולו."
          : "רכיבים שהיו מחוץ לגריד הוחזרו לתוך הגריד.", true);
      }
      return { shifted: shifted, oversize: oversize };
    }
    // Re-seat saved connections face-to-face (v39). Projects saved by
    // older versions can hold registered connections whose flange faces
    // no longer touch (port geometry moved since). For each such
    // connection, rotate/shift the whole side assembly beyond that edge
    // (internal connections preserved) until the two flange faces meet
    // exactly: zero gap, zero penetration, coaxial, same OD, bolts in
    // phase. No adapter/sleeve is created. Loop connections that cannot
    // be re-seated without breaking another connection are left as-is.
    function reseatAllConnections(anchorObject, options) {
      options = options || {};
      const anchorId = anchorObject
        ? String(anchorObject.userData.componentId) : null;
      if (!window.SimulationConnectors) return { reseated: 0, unseated: 0 };
      const connections = window.SimulationConnectors.getConnections();
      if (!connections.length) return { reseated: 0, unseated: 0 };
      const byId = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      function portOf(object, portId) {
        return (object.userData.connectorPorts || []).find(function (port) {
          return port.id === portId;
        }) || null;
      }
      // Adjacency over fluid connections (removable edge) + fixed joints
      // (rigid edges that must never be broken by re-seating).
      const adjacency = new Map();
      function link(a, b, connectionId) {
        a = String(a); b = String(b);
        if (!adjacency.has(a)) adjacency.set(a, []);
        if (!adjacency.has(b)) adjacency.set(b, []);
        adjacency.get(a).push({ to: b, connectionId: connectionId });
        adjacency.get(b).push({ to: a, connectionId: connectionId });
      }
      connections.forEach(function (connection) {
        link(connection.a.componentId, connection.b.componentId, connection.id);
      });
      if (assemblyModel) {
        const nodeById = new Map(assemblyModel.getNodes().map(function (node) {
          return [node.id, node];
        }));
        assemblyModel.getJoints().forEach(function (joint) {
          const a = nodeById.get(joint.a), b = nodeById.get(joint.b);
          if (a && b && a.componentId && b.componentId) {
            link(a.componentId, b.componentId, null);
          }
        });
      }
      function sideGroup(startId, excludedConnectionId) {
        const seen = new Set([String(startId)]);
        const queue = [String(startId)];
        while (queue.length) {
          (adjacency.get(queue.shift()) || []).forEach(function (edge) {
            if (edge.connectionId === excludedConnectionId) return;
            if (!seen.has(edge.to)) { seen.add(edge.to); queue.push(edge.to); }
          });
        }
        return seen;
      }
      let reseated = 0;
      for (let pass = 0; pass < connections.length * 2 + 2; pass += 1) {
        let progress = false;
        connections.forEach(function (connection) {
          const objectA = byId.get(String(connection.a.componentId));
          const objectB = byId.get(String(connection.b.componentId));
          if (!objectA || !objectB) return;
          if (objectA.userData.missingComponent || objectB.userData.missingComponent) return;
          const portA = portOf(objectA, connection.a.portId);
          const portB = portOf(objectB, connection.b.portId);
          if (!portA || !portB) return;
          matchFlangePair(objectA, portA, objectB, portB, THREE);
          if (faceToFaceState(objectA, portA, objectB, portB).ok) return;
          const sideB = sideGroup(connection.b.componentId, connection.id);
          if (sideB.has(String(connection.a.componentId))) return; // loop
          // Anchored re-seat (connected scaling): the scaled component
          // stays exactly where it is (e.g. tank base on the floor) and
          // the assembly on the other side of the connection follows it,
          // so neighbours track the new port height/line.
          let movingObject = objectB, movingPort = portB;
          let fixedObject = objectA, fixedPort = portA;
          let side = sideB;
          if (anchorId && sideB.has(anchorId)) {
            side = sideGroup(connection.a.componentId, connection.id);
            movingObject = objectA; movingPort = portA;
            fixedObject = objectB; fixedPort = portB;
          }
          const group = Array.from(side).map(function (id) { return byId.get(id); })
            .filter(Boolean);
          if (!group.length) return;
          const stateFixed = worldFlangeState(fixedObject, fixedPort, THREE);
          const stateMoving = worldFlangeState(movingObject, movingPort, THREE);
          const desiredAxis = stateFixed.axis.clone().negate().normalize();
          if (stateMoving.axis.dot(desiredAxis) < 0.9995) {
            const rotation = new THREE.Quaternion()
              .setFromUnitVectors(stateMoving.axis, desiredAxis);
            const pivot = stateMoving.position.clone();
            group.forEach(function (object) {
              object.position.sub(pivot).applyQuaternion(rotation).add(pivot);
              object.quaternion.premultiply(rotation);
              object.updateMatrixWorld(true);
            });
          }
          const delta = worldFlangeState(fixedObject, fixedPort, THREE).position
            .sub(worldFlangeState(movingObject, movingPort, THREE).position);
          if (delta.lengthSq() > 0) {
            group.forEach(function (object) {
              object.position.add(delta);
              object.updateMatrixWorld(true);
            });
          }
          matchFlangePair(objectA, portA, objectB, portB, THREE);
          if (faceToFaceState(objectA, portA, objectB, portB).ok) {
            reseated += 1;
            progress = true;
          }
        });
        if (!progress) break;
      }
      // Lift whole assemblies above the floor as units (contact kept),
      // unless the caller validates floor clearance itself and rejects
      // the change instead (connected scaling must not float the tank).
      const remaining = options.liftAboveFloor === false
        ? new Set() : new Set(getSceneComponents());
      while (remaining.size) {
        const first = remaining.values().next().value;
        const closure = boundsClosure([first]);
        closure.forEach(function (object) { remaining.delete(object); });
        keepTransformGroupAboveFloor(closure);
      }
      let unseated = 0;
      connections.forEach(function (connection) {
        const objectA = byId.get(String(connection.a.componentId));
        const objectB = byId.get(String(connection.b.componentId));
        if (!objectA || !objectB) return;
        if (objectA.userData.missingComponent || objectB.userData.missingComponent) return;
        const portA = portOf(objectA, connection.a.portId);
        const portB = portOf(objectB, connection.b.portId);
        if (portA && portB &&
            !faceToFaceState(objectA, portA, objectB, portB).ok) unseated += 1;
      });
      return { reseated: reseated, unseated: unseated };
    }
    function resetConnectionFlanges(connection) {
      const byId = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      [connection.a, connection.b].forEach(function (end) {
        const object = byId.get(String(end.componentId));
        if (!object) return;
        const port = (object.userData.connectorPorts || []).find(function (item) {
          return item.id === end.portId;
        });
        if (port) resetFlange(object, port);
      });
    }
    function resetFlangesForComponent(componentId) {
      if (!window.SimulationConnectors) return;
      window.SimulationConnectors.getConnections()
        .filter(function (connection) {
          return String(connection.a.componentId) === String(componentId) ||
            String(connection.b.componentId) === String(componentId);
        })
        .forEach(resetConnectionFlanges);
    }
    function captureGroupTransforms(group) {
      return group.map(function (object) {
        const flanges = [];
        object.traverse(function (node) {
          if (node.userData && node.userData.flangePortId) {
            flanges.push({
              node: node,
              scale: node.scale.clone(),
              quaternion: node.quaternion.clone()
            });
          }
        });
        return {
          object: object,
          position: object.position.clone(),
          quaternion: object.quaternion.clone(),
          scale: object.scale.clone(),
          flanges: flanges
        };
      });
    }
    function restoreGroupTransforms(snapshots) {
      snapshots.forEach(function (snapshot) {
        snapshot.object.position.copy(snapshot.position);
        snapshot.object.quaternion.copy(snapshot.quaternion);
        snapshot.object.scale.copy(snapshot.scale);
        (snapshot.flanges || []).forEach(function (flange) {
          flange.node.scale.copy(flange.scale);
          flange.node.quaternion.copy(flange.quaternion);
        });
        snapshot.object.updateMatrixWorld(true);
      });
    }
    // Run a rotation/size mutation under the guard: shift the whole
    // connected assembly back inside, or reject (full restore) when the
    // result is larger than the grid. A legacy oversize assembly may
    // still shrink/rotate toward fitting, never grow further.
    function guardedGridTransform(objects, mutate, options) {
      options = options || {};
      const group = boundsClosure(objects);
      const before = captureGroupTransforms(group);
      const beforeBounds = gridFootprintBounds(group, THREE);
      const beforeExcess = beforeBounds
        ? Math.max(0, beforeBounds.width - GRID_HALF * 2) +
          Math.max(0, beforeBounds.depth - GRID_HALF * 2)
        : 0;
      mutate();
      keepTransformGroupAboveFloor(group);
      const bounds = gridFootprintBounds(group, THREE);
      const fits = !bounds ||
        (bounds.width <= GRID_HALF * 2 + GRID_EPSILON &&
         bounds.depth <= GRID_HALF * 2 + GRID_EPSILON);
      if (!fits) {
        const excess = Math.max(0, bounds.width - GRID_HALF * 2) +
          Math.max(0, bounds.depth - GRID_HALF * 2);
        if (beforeExcess <= GRID_EPSILON || excess > beforeExcess + GRID_EPSILON) {
          restoreGroupTransforms(before);
          keepTransformGroupAboveFloor(group);
          const message = options.oversizeMessage ||
            "אי אפשר: הרכיב או המכלול גדול מהגריד (20×20 מ׳), ולכן השינוי בוטל.";
          gridNotice(message, true);
          return { ok: false, rejected: true, hit: true, message: message, group: group };
        }
        clampObjectsToGrid(group, {
          expand: false, centerIfOversize: true, notify: false
        });
        gridNotice("הרכיב או המכלול עדיין גדול מהגריד; הקטן אותו כדי שייכנס כולו.");
        return { ok: true, rejected: false, hit: true, group: group };
      }
      const result = clampObjectsToGrid(group, {
        expand: false, message: options.boundaryMessage
      });
      return {
        ok: true, rejected: false, hit: result.hit,
        shifted: result.shifted, group: group
      };
    }
    function groupCollidesWithExternal(group) {
      const inGroup = new Set(group);
      return group.some(function (object) {
        const obbs = getComponentMeshObbs(object);
        return getSceneComponents().some(function (other) {
          if (inGroup.has(other)) return false;
          const otherObbs = getComponentMeshObbs(other);
          return obbs.some(function (a) {
            return otherObbs.some(function (b) {
              return obbsHaveMeaningfulOverlap(a, b);
            });
          });
        });
      });
    }

    function syncAssemblyWithScene() {
      if (!assemblyModel || !window.SimulationAssembly) return null;
      const objects = [];
      sceneApi.scene.traverse(function (object) {
        if (object.userData && object.userData.componentId && object.userData.componentType) objects.push(object);
      });
      const byComponentId = new Map();
      assemblyModel.getNodes().forEach(function (node) {
        if (node.componentId) byComponentId.set(node.componentId, node);
      });
      const liveIds = new Set();
      objects.forEach(function (object) {
        const data = object.userData;
        const componentId = String(data.componentId);
        liveIds.add(componentId);
        const existing = byComponentId.get(componentId);
        const nodeData = {
          name: data.missingComponent && existing
            ? existing.name
            : (data.displayName || data.componentType),
          type: data.componentType,
          componentId: componentId,
          transform: {
            position: object.position.toArray(),
            rotation: [object.rotation.x, object.rotation.y, object.rotation.z],
            scale: object.scale.toArray()
          },
          properties: data.missingComponent && existing
            ? cloneJsonValue(existing.properties || {})
            : { dimensions: Object.assign({}, data.dimensions || {}) },
          metadata: data.missingComponent && existing
            ? cloneJsonValue(existing.metadata || {})
            : { displayName: data.displayName || "", source: "scene-component" }
        };
        if (existing) {
          assemblyModel.updateNode(existing.id, nodeData);
        } else {
          assemblyModel.addNode(Object.assign({
            id: "component:" + componentId,
            parentId: null
          }, nodeData));
        }
      });
      assemblyModel.getNodes().forEach(function (node) {
        if (!node.componentId || liveIds.has(node.componentId)) return;
        assemblyModel.getNodes().filter(function (child) {
          return child.parentId === node.id;
        }).forEach(function (child) {
          assemblyModel.reparent(child.id, node.parentId || null);
        });
        assemblyModel.removeNode(node.id);
      });
      return assemblyModel.serialize();
    }

    function collectProjectData() {
      const components = [];
      sceneApi.scene.traverse(function (object) {
        if (!object.userData || !object.userData.componentId || !object.userData.componentType) return;
        components.push(serializeComponentObject(object));
      });
      return {
        format: "simulation-lab-project",
        dataVersion: 1,
        savedAt: new Date().toISOString(),
        components: components,
        assembly: syncAssemblyWithScene(),
        connections: window.SimulationConnectors ? window.SimulationConnectors.getConnections() : [],
        view: typeof sceneApi.getViewState === "function" ? sceneApi.getViewState() : null,
        editor: {
          snapEnabled: true, // Legacy fallback for projects saved before per-component snapping.
          manualStep: manualStep,
          movementScope: movementScope,
          rotationScope: rotationScope,
        }
      };
    }


    function historySignature(data) {
      return JSON.stringify({
        components: data.components,
        connections: data.connections,
        assembly: data.assembly
      });
    }
    function captureHistorySnapshot() {
      const data = JSON.parse(JSON.stringify(collectProjectData()));
      return {
        data: data,
        selectedId: selected && selected.userData ? String(selected.userData.componentId || "") : "",
        signature: historySignature(data)
      };
    }
    function updateHistoryButtons() {
      if (undoButton) undoButton.disabled = !undoStack.length;
      if (redoButton) redoButton.disabled = !redoStack.length;
      const centerButton = controlDock.querySelector("#manual-dock-center");
      if (centerButton) centerButton.disabled = !selected;
      renderDockVisibility();
    }
    function initializeHistory() {
      currentHistorySnapshot = captureHistorySnapshot();
      currentHistorySignature = currentHistorySnapshot.signature;
      undoStack.length = 0;
      redoStack.length = 0;
      historyReady = true;
      updateHistoryButtons();
    }
    // Central capture point: every scene-changing action already calls
    // scheduleSave()/persistNow() exactly when it finishes (body drag once
    // on release, menu controls, add/delete/duplicate, connect/disconnect,
    // assembly edits, property edits). Camera-only saves have an unchanged
    // signature and create no entry. Rapid slider bursts coalesce into one.
    function captureHistory() {
      if (!historyReady || applyingHistory || !currentHistorySnapshot) return;
      const next = captureHistorySnapshot();
      if (next.signature === currentHistorySignature) {
        currentHistorySnapshot.selectedId = next.selectedId;
        return;
      }
      const now = Date.now();
      if (now >= historyCoalesceUntil) {
        undoStack.push(currentHistorySnapshot);
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
        redoStack.length = 0;
      }
      historyCoalesceUntil = now + 400;
      currentHistorySnapshot = next;
      currentHistorySignature = next.signature;
      updateHistoryButtons();
    }
    function applyHistorySnapshot(snapshot) {
      if (!snapshot || !validateProjectData(snapshot.data).valid) return false;
      const data = JSON.parse(JSON.stringify(snapshot.data));
      applyingHistory = true;
      try {
        if (isolationOn) setIsolation(false);
        selectObject(null);
        const existing = new Map(getSceneComponents().map(function (object) {
          return [String(object.userData.componentId), object];
        }));
        const wantedIds = new Set(data.components.map(function (saved) { return String(saved.id); }));
        existing.forEach(function (object, id) {
          if (!wantedIds.has(id)) {
            sceneApi.scene.remove(object);
            disposeComponent(object);
            existing.delete(id);
          }
        });
        data.components.forEach(function (saved) {
          let object = existing.get(String(saved.id));
          const typeReturned = object && object.userData.missingComponent &&
            isKnownComponentType(saved.type, saved.customDefinition);
          if (object && (object.userData.componentType !== saved.type || typeReturned)) {
            sceneApi.scene.remove(object);
            disposeComponent(object);
            object = null;
          }
          if (!object) {
            object = createComponent(saved.type, THREE, saved.customDefinition, saved);
            sceneApi.scene.add(object);
          } else if (saved.type === "customFlangedSpool" && object.userData.customDefinition &&
              JSON.stringify(object.userData.customDefinition.parameters) !==
              JSON.stringify(saved.customDefinition && saved.customDefinition.parameters)) {
            sceneApi.scene.remove(object);
            disposeComponent(object);
            object = createComponent(saved.type, THREE, saved.customDefinition, saved);
            sceneApi.scene.add(object);
          }
          applySavedComponentData(object, saved, data.editor);
        });
        count = data.components.length;
        if (window.SimulationAssembly) {
          assemblyModel = data.assembly
            ? window.SimulationAssembly.create({ data: data.assembly })
            : window.SimulationAssembly.create({ name: "המכלול הראשי" });
        }
        if (window.SimulationConnectors) {
          window.SimulationConnectors.setConnections(data.connections, getSceneComponents());
        }
        // Re-seat flange faces exactly (legacy snapshots may hold gaps),
        // before the snapshot is recaptured: no extra undo step.
        reseatAllConnections();
        // Bounds guard: a restored snapshot can never place a component
        // outside the grid. Clamping happens before the current snapshot
        // is recaptured below, so it creates no extra undo step.
        clampAllComponentsToGrid();
        syncAssemblyWithScene();
        if (data.editor) {
          if (["single", "direct", "all"].includes(data.editor.movementScope)) {
            movementScope = data.editor.movementScope;
            movementScopeSelect.value = movementScope;
          }
          rotationScope = "all";
          if (Number.isFinite(data.editor.manualStep) && data.editor.manualStep > 0) {
            manualStep = Math.min(1, Math.max(0.01, data.editor.manualStep));
            controlDock.querySelectorAll("[data-step]").forEach(function (button) {
              button.setAttribute("aria-pressed", String(Number(button.dataset.step) === manualStep));
            });
          }
        }
        const restoredSelection = getSceneComponents().find(function (object) {
          return String(object.userData.componentId) === snapshot.selectedId;
        }) || null;
        selectObject(restoredSelection);
        refreshComponentManager();
        refreshAssemblyManager();
        refreshJointEditor();
        refreshManualDock();
        currentHistorySnapshot = captureHistorySnapshot();
        currentHistorySignature = currentHistorySnapshot.signature;
        historyCoalesceUntil = 0;
        return true;
      } finally {
        applyingHistory = false;
        updateHistoryButtons();
      }
    }
    function undoHistory() {
      if (!undoStack.length || applyingHistory) return;
      const target = undoStack[undoStack.length - 1];
      if (!validateProjectData(target.data).valid) return;
      undoStack.pop();
      redoStack.push(currentHistorySnapshot);
      if (redoStack.length > HISTORY_LIMIT) redoStack.shift();
      if (applyHistorySnapshot(target)) {
        const gridMessage = takeGridNotice();
        dockStatus.textContent = "הפעולה בוטלה." + (gridMessage ? " " + gridMessage : "");
        persistNow();
      }
      updateHistoryButtons();
    }
    function redoHistory() {
      if (!redoStack.length || applyingHistory) return;
      const target = redoStack[redoStack.length - 1];
      if (!validateProjectData(target.data).valid) return;
      redoStack.pop();
      undoStack.push(currentHistorySnapshot);
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      if (applyHistorySnapshot(target)) {
        const gridMessage = takeGridNotice();
        dockStatus.textContent = "הפעולה בוצעה שוב." + (gridMessage ? " " + gridMessage : "");
        persistNow();
      }
      updateHistoryButtons();
    }

    function persistNow(saveOptions) {
      captureHistory();
      if (!storageReady) {
        saveRequestedWhileLoading = true;
        return Promise.resolve(false);
      }
      if (!window.SimulationStorage) return Promise.resolve(false);
      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      const snapshot = collectProjectData();
      saveQueue = saveQueue.catch(function () {}).then(function () {
        return window.SimulationStorage.saveProject({
          id: STORAGE_PROJECT_ID,
          name: "הפרויקט הראשי",
          data: snapshot,
          skipBackup: !!(saveOptions && saveOptions.skipBackup)
        });
      });
      return saveQueue.then(function () {
        status.textContent = "השמירה המקומית הושלמה.";
        if (selected) dockStatus.textContent = "השמירה המקומית הושלמה.";
        return true;
      }).catch(function (error) {
        console.error("Local project save failed:", error);
        status.textContent = "השמירה המקומית נכשלה: " + (error.message || "שגיאה");
        if (selected) dockStatus.textContent = status.textContent;
        return false;
      });
    }

    function scheduleSave() {
      captureHistory();
      if (!storageReady) {
        saveRequestedWhileLoading = true;
        return;
      }
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(persistNow, 450);
    }

    function flushSaveRequestedWhileLoading() {
      if (!saveRequestedWhileLoading) return;
      saveRequestedWhileLoading = false;
      persistNow();
    }

    function validateProjectData(data) {
      const result = validateProjectDataPure(data);
      if (!result.valid) return result;
      if (data.assembly !== undefined && data.assembly !== null) {
        if (!window.SimulationAssembly || typeof window.SimulationAssembly.create !== "function") {
          return { valid: false, reason: "מודול המכלולים אינו זמין לטעינת נתוני ההרכבה." };
        }
        try {
          const candidateAssembly = window.SimulationAssembly.create({ data: data.assembly });
          const assemblyValidation = candidateAssembly.validate();
          const realErrors = assemblyValidation.errors.filter(function (error) {
            return error !== "המכלול ריק.";
          });
          if (realErrors.length) {
            return { valid: false, reason: "נתוני המכלול אינם תקינים: " + realErrors.join(" ") };
          }
          const linkedIds = new Set();
          candidateAssembly.getNodes().forEach(function (node) {
            if (!node.componentId) return;
            if (linkedIds.has(node.componentId)) throw new Error("רכיב מקושר יותר מפעם אחת למכלול.");
            linkedIds.add(node.componentId);
            if (!result.componentIds.has(node.componentId)) throw new Error("המכלול מפנה לרכיב שאינו קיים בפרויקט.");
          });
        } catch (assemblyError) {
          return { valid: false, reason: "נתוני המכלול אינם תקינים: " + (assemblyError.message || "שגיאה") };
        }
      }
      return { valid: true };
    }

    // Apply one saved record to a scene object (known type or missing
    // placeholder). The complete original record is retained on the
    // object so the next save reproduces it exactly.
    function applySavedComponentData(object, saved, editorFallback) {
      object.userData.componentId = saved.id;
      object.userData.preservedComponentData = cloneJsonValue(saved);
      // Keep a reused scene object (undo/redo) in exact sync with the
      // saved record: engineering present -> attach verbatim; absent ->
      // none is injected and any stale copy is dropped.
      if (Object.prototype.hasOwnProperty.call(saved, "engineering")) {
        attachEngineering(object, saved);
      } else {
        delete object.userData.engineering;
        delete object.userData.engineeringWarnings;
      }
      if (!object.userData.missingComponent) {
        object.userData.displayName = saved.name || object.userData.displayName;
      }
      object.position.fromArray(saved.position);
      object.rotation.order = saved.rotation[3] || "XYZ";
      object.rotation.set(saved.rotation[0], saved.rotation[1], saved.rotation[2]);
      object.scale.fromArray(saved.scale);
      if (saved.dimensions && Object.keys(saved.dimensions).length) {
        object.userData.dimensions = cloneJsonValue(saved.dimensions);
      }
      if (saved.baseDimensions && Object.keys(saved.baseDimensions).length) {
        object.userData.baseDimensions = cloneJsonValue(saved.baseDimensions);
      } else if (!object.userData.baseDimensions) {
        object.userData.baseDimensions = cloneJsonValue(object.userData.dimensions || {});
      }
      object.userData.transformSpace =
        saved.transformSpace === "global" || saved.transformSpace === "local"
          ? saved.transformSpace
          : (editorFallback && editorFallback.transformSpace === "global" ? "global" : "local");
      object.userData.snapEnabled = typeof saved.snapEnabled === "boolean"
        ? saved.snapEnabled
        : (editorFallback && typeof editorFallback.snapEnabled === "boolean"
          ? editorFallback.snapEnabled : true);
      object.updateMatrixWorld(true);
      return object;
    }
    function createFromSaved(saved) {
      return applySavedComponentData(
        createComponent(saved.type, THREE, saved.customDefinition, saved), saved, null);
    }

    async function restoreLocalProject() {
      if (!window.SimulationStorage) {
        storageFailed = true;
        storageFailureReason = "מערכת השמירה המקומית לא נטענה.";
        status.textContent = storageFailureReason + " היצירה נעולה כדי למנוע אובדן נתונים."
        return;
      }
      try {
        await window.SimulationStorage.open();
        if (window.SimulationStorage.requestPersistentStorage) {
          window.SimulationStorage.requestPersistentStorage().catch(function () {});
        }

        const record = await window.SimulationStorage.loadProject(STORAGE_PROJECT_ID);
        let data = record && record.data;
        let recoveredFromVersion = false;
        if (data && !validateProjectData(data).valid) {
          const backups = await window.SimulationStorage.loadVersions(STORAGE_PROJECT_ID);
          const validBackup = backups.find(function (backup) {
            return backup && validateProjectData(backup.data).valid;
          });
          if (!validBackup) {
            storageFailed = true;
            storageFailureReason = "השמירה הקיימת אינה תקינה ולא נמצאה גרסת שחזור תקינה.";
            status.textContent = storageFailureReason + " הנתונים המקוריים נשמרו ללא שינוי; היצירה נעולה כדי למנוע דריסה."
            return;
          }
          data = validBackup.data;
          recoveredFromVersion = true;
        }

        if (data && validateProjectData(data).valid) {
          if (window.SimulationAssembly) {
            assemblyModel = data.assembly
              ? window.SimulationAssembly.create({ data: data.assembly })
              : window.SimulationAssembly.create({ name: "המכלול הראשי" });
          }
          data.components.forEach(function (saved) {
            const object = createComponent(saved.type, THREE, saved.customDefinition, saved);
            applySavedComponentData(object, saved, data.editor);
            sceneApi.scene.add(object);
            count += 1;
          });
        }

        if (window.SimulationConnectors) {
          window.SimulationConnectors.setConnections(data && data.connections, getSceneComponents());
        }
        // Re-seat legacy connections face-to-face (whole side assemblies
        // shift; no adapter), then enforce the grid on whole assemblies.
        const loadReseat = data ? reseatAllConnections() : { reseated: 0, unseated: 0 };
        // Bounds guard: legacy components saved outside the grid are
        // shifted back inside as whole assemblies (flange contact kept).
        const loadGridClamp = data
          ? clampAllComponentsToGrid()
          : { shifted: false, oversize: false };
        const loadGridMessage = takeGridNotice();
        // Migrate older saved projects and ensure every live component has an assembly node.
        syncAssemblyWithScene();
        if (data && data.view && typeof sceneApi.setViewState === "function") {
          sceneApi.setViewState(data.view);
        }
        if (data && data.editor) {
          if (["single", "direct", "all"].includes(data.editor.movementScope)) {
            movementScope = data.editor.movementScope;
            movementScopeSelect.value = movementScope;
          }
          rotationScope = "all";
          if (Number.isFinite(data.editor.manualStep) && data.editor.manualStep > 0) {
            manualStep = Math.min(1, Math.max(0.01, data.editor.manualStep));
            controlDock.querySelectorAll("[data-step]").forEach(function (button) {
              button.setAttribute("aria-pressed", String(Number(button.dataset.step) === manualStep));
            });
          }
        }

        storageReady = true;
        if (recoveredFromVersion) {
          status.textContent = "השמירה הראשית לא הייתה תקינה. נטענה גרסת שחזור קודמת.";
          const restored = await persistNow({ skipBackup: true });
          if (!restored) status.textContent = "גרסת השחזור נטענה, אך לא הצלחנו לשמור אותה כפרויקט הראשי. השאר את האפליקציה פתוחה ונסה שוב.";
        } else if (loadGridClamp.shifted || loadReseat.reseated) {
          await persistNow();
          status.textContent = loadReseat.reseated
            ? "חיבורים ישנים הושבו פנים־אל־פנים בלי מתאם ונשמרו." +
              (loadGridMessage ? " " + loadGridMessage : "")
            : (loadGridMessage ||
              "רכיבים שהיו מחוץ לגריד הוחזרו לתוך הגריד ונשמרו.");
        } else {
          status.textContent = data ? "הפרויקט המקומי נטען בהצלחה." : "השמירה המקומית מוכנה.";
        }
        flushSaveRequestedWhileLoading();
      } catch (error) {
        storageFailed = true;
        storageFailureReason = error && error.message ? error.message : String(error || "שגיאה לא מזוהה");
        status.textContent = "לא ניתן לטעון את הפרויקט השמור: " + storageFailureReason + ". היצירה נעולה כדי למנוע דריסת נתונים."
        console.error("Local project restore failed:", error);
        // Never save an empty scene after a failed restore; preserve the existing database record.
      }
    }

    canvas.addEventListener("simulation:viewchange", scheduleSave);
    window.addEventListener("pagehide", persistNow);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") persistNow();
    });
    function isSnapEnabled(object) {
      return !!object && object.userData.snapEnabled !== false;
    }
    let gizmo = null;
    let assemblyBoundsBox = null;
    const gizmoHandles = [];
    // Fault 2 touch manipulation state.
    let bodyDragProxy = null;
    let centerlineGuide = null;
    let alignmentGuide = null;
    let alignmentAlignedLine = null;
    let alignmentBadge = null;
    let alignmentBadgeText = "";
    let selectedGhost = null;
    let selectedGhostEntries = [];
    let lastSelectionTap = null;
    let isolationOn = false;
    const isolationSavedMaterials = new Map();
    let radialMenu = null;
    let radialOpenedAt = 0;
    let longPressTimer = null;
    let longPressStart = null;
    // Ideas 2-5 are selectable test options: user toggles each on/off,
    // tries them, and later decides what becomes permanent. Default all on.
    const touchOptions = { sliders: true, radial: true, isolation: true };
    try {
      const savedTouchOptions = JSON.parse(window.localStorage.getItem("simulation-lab-touch-options") || "null");
      if (savedTouchOptions && typeof savedTouchOptions === "object") {
        Object.keys(touchOptions).forEach(function (key) {
          if (typeof savedTouchOptions[key] === "boolean") touchOptions[key] = savedTouchOptions[key];
        });
      }
    } catch (error) { /* storage unavailable: keep defaults */ }
    function saveTouchOptions() {
      try {
        window.localStorage.setItem("simulation-lab-touch-options", JSON.stringify(touchOptions));
      } catch (error) { /* storage unavailable: options still apply now */ }
    }
    const activeCanvasPointers = new Set();
    // Independent manual-control dock. Component-specific layouts can be added later.
    const controlDock = document.createElement("section");
    controlDock.id = "manual-control-dock";
    controlDock.dir = "rtl";
    controlDock.hidden = true;
    controlDock.setAttribute("aria-label", "לוח שליטה ידנית");
    controlDock.setAttribute("data-no-camera-gesture", "");
    controlDock.innerHTML =
      '<div class="manual-dock-header">' +
        '<span class="manual-dock-heading"><strong>שליטה ידנית</strong><span id="manual-selected-name">רכיב נבחר</span></span>' +
        '<button type="button" id="manual-dock-center" aria-label="מרכז את הרכיב הנבחר במסך">מרכז</button>' +
        '<div class="manual-dock-tabs" role="tablist" aria-label="מדורי שליטה">' +
          '<button type="button" role="tab" data-dock-tab="move" aria-selected="false">הזזה</button>' +
          '<button type="button" role="tab" data-dock-tab="rotate" aria-selected="false">סיבוב</button>' +
          '<button type="button" role="tab" data-dock-tab="size" aria-selected="false">גודל</button>' +
          '<button type="button" role="tab" data-dock-tab="connections" aria-selected="false">חיבורים</button>' +
          '<button type="button" role="tab" data-dock-tab="options" aria-selected="false">אפשרויות</button>' +
        '</div>' +
        '<button type="button" id="manual-dock-toggle" aria-expanded="false" aria-controls="manual-dock-content" aria-label="פתח או סגור את שורת הפעולה"><span class="manual-dock-chevron" aria-hidden="true">⌃</span></button>' +
        '<button type="button" id="manual-dock-close" aria-label="סגור תפריט">✕</button>' +
      '</div>' +
      '<div id="manual-dock-content">' +
        '<div class="manual-dock-panels">' +
          '<section class="manual-dock-panel" data-dock-panel="move" role="tabpanel">' +
            '<div class="manual-dpad">' +
              '<button type="button" data-move="z-" aria-label="קדימה">▲</button>' +
              '<button type="button" data-move="x-" aria-label="שמאלה">◀</button>' +
              '<button type="button" data-move="x+" aria-label="ימינה">▶</button>' +
              '<button type="button" data-move="z+" aria-label="אחורה">▼</button>' +
            '</div>' +
            '<small id="body-drag-hint">גרירת הרכיב מזיזה אותו בלבד. סיבוב, זווית וגודל — מהתפריט.</small>' +
            '<div class="manual-control-group"><strong>דיוק תנועה</strong><div class="manual-button-row manual-precision"><button type="button" data-step="0.01">1 ס"מ</button><button type="button" data-step="0.05" aria-pressed="true">5 ס"מ</button><button type="button" data-step="0.1">10 ס"מ</button><button type="button" data-step="0.25">25 ס"מ</button><button type="button" data-step="0.5">50 ס"מ</button><button type="button" data-step="1">1 מטר</button></div></div>' +
            '<label class="manual-scope-label">היקף הזזה<select id="movement-scope"><option value="single">רכיב בודד</option><option value="direct">מחוברים ישירות</option><option value="all">כל המערכת</option></select></label>' +
          '</section>' +
          '<section class="manual-dock-panel" data-dock-panel="rotate" role="tabpanel" hidden>' +
            '<div class="manual-control-group" id="rotation-controls">' +
              '<div class="rotation-main-row" dir="ltr">' +
                '<button type="button" data-rotate="-15" aria-label="סובב עם כיוון השעון 15 מעלות">↷ −15°</button>' +
                '<button type="button" data-rotate="-1" aria-label="סובב עם כיוון השעון מעלה אחת">−1°</button>' +
                '<button type="button" id="rotation-angle-value" aria-expanded="false" aria-controls="rotation-exact-editor" aria-label="זווית נוכחית. לחץ לבחירת זווית מדויקת">0°</button>' +
                '<button type="button" data-rotate="1" aria-label="סובב נגד כיוון השעון מעלה אחת">+1°</button>' +
                '<button type="button" data-rotate="15" aria-label="סובב נגד כיוון השעון 15 מעלות">+15° ↶</button>' +
              '</div>' +
              '<div class="rotation-preset-row" dir="ltr">' +
                '<button type="button" data-rotate-preset="0">0°</button><button type="button" data-rotate-preset="45">45°</button><button type="button" data-rotate-preset="90">90°</button><button type="button" data-rotate-preset="135">135°</button><button type="button" data-rotate-preset="180">180°</button><button type="button" data-rotate-preset="225">225°</button><button type="button" data-rotate-preset="270">270°</button><button type="button" data-rotate-preset="315">315°</button>' +
              '</div>' +
              '<div id="rotation-exact-editor" dir="ltr" hidden>' +
                '<label for="rotation-angle-number">זווית מדויקת</label>' +
                '<input id="rotation-angle-number" type="number" min="0" max="359" step="1" inputmode="numeric" value="0" aria-label="זווית מדויקת מ־0 עד 359 מעלות">' +
                '<input id="rotation-angle-range" type="range" min="0" max="359" step="1" value="0" aria-label="בחירת זווית מ־0 עד 359 מעלות">' +
              '</div>' +
              '<small id="rotation-note"></small></div>' +
          '</section>' +
          '<section class="manual-dock-panel" data-dock-panel="size" role="tabpanel" hidden>' +
            '<div id="pipe-controls" hidden>' +
              '<strong>בקרת צינור</strong>' +
              '<div class="pipe-control-row"><label for="pipe-length-range">אורך</label><button type="button" data-pipe-step="length:-0.1" aria-label="קצר">−</button><input id="pipe-length-range" type="range" min="0.4" max="6" step="0.05" value="2"><button type="button" data-pipe-step="length:0.1" aria-label="הארך">+</button><output id="pipe-length-value">2.00 מ׳</output></div>' +
              '<div class="pipe-control-row"><label for="pipe-diameter-range">קוטר</label><button type="button" data-pipe-step="diameter:-0.02" aria-label="הקטן קוטר">−</button><input id="pipe-diameter-range" type="range" min="0.1" max="0.8" step="0.01" value="0.26"><button type="button" data-pipe-step="diameter:0.02" aria-label="הגדל קוטר">+</button><output id="pipe-diameter-value">0.26 מ׳</output></div>' +
              '<small id="pipe-controls-note">אורך וקוטר משנים כאן בתפריט. גרירת הצינור בסצנה מזיזה אותו בלבד.</small>' +
            '</div>' +
            '<div class="manual-scale"><strong>גודל כללי</strong><button type="button" data-scale="down" aria-label="הקטן">−</button><input id="manual-scale-range" type="range" min="25" max="300" value="100"><button type="button" data-scale="up" aria-label="הגדל">+</button><output id="manual-scale-value">100%</output></div>' +
            '<div class="manual-control-group"><strong>הרמה / הנמכה של כל הרכיב</strong><div class="manual-button-row"><button type="button" data-lift="1">⬆ הרם</button><button type="button" data-lift="-1">⬇ הורד</button></div></div>' +
            '<div class="manual-control-group"><strong>ממד הגובה (מידע בלבד)</strong><div class="manual-button-row"><output id="manual-height-value">0.00</output><span>לשינוי ממד השתמש במאפייני הרכיב</span></div></div>' +
          '</section>' +
          '<section class="manual-dock-panel" data-dock-panel="connections" role="tabpanel" hidden></section>' +
          '<section class="manual-dock-panel" data-dock-panel="options" role="tabpanel" hidden>' +
            '<div class="manual-options-actions">' +
              '<button type="button" id="snap-toggle" aria-pressed="true">הצמדה פעילה</button>' +
              '<button type="button" id="isolation-toggle" aria-pressed="false">מצב בידוד</button>' +
              '<button type="button" id="duplicate-selected-component">שכפל רכיב</button>' +
              '<button type="button" id="delete-selected-component" class="manual-delete-button">מחק רכיב נבחר</button>' +
            '</div>' +
            '<div id="touch-options">' +
              '<strong>אפשרויות מגע (לבדיקה)</strong>' +
              '<small>הפעל או כבה כל אפשרות, נסה אותה, ובהמשך תחליט מה נשאר קבוע. הבחירה נשמרת במכשיר.</small>' +
              '<div class="touch-options-grid">' +
                '<button type="button" data-touch-option="sliders" aria-pressed="true"><span class="touch-option-name">2 · מחווני זווית/אורך/קוטר</span><span class="touch-option-state">פעיל</span></button>' +
                '<button type="button" data-touch-option="radial" aria-pressed="true"><span class="touch-option-name">4 · תפריט רדיאלי בלחיצה ארוכה</span><span class="touch-option-state">פעיל</span></button>' +
                '<button type="button" data-touch-option="isolation" aria-pressed="true"><span class="touch-option-name">5 · מצב בידוד</span><span class="touch-option-state">פעיל</span></button>' +
              '</div>' +
            '</div>' +
          '</section>' +
        '</div>' +
        '<p id="manual-dock-status" role="status">בחר רכיב כדי להתחיל לערוך.</p>' +
      '</div>';
    // Concept A: fixed slim bottom bar + exactly one compact action row
    // above it. The bar never follows the component or the camera, scene
    // interaction never opens/closes it, and menu touches never reach the
    // canvas (no camera move, no component drag from the menu).
    const manualDockCenter = controlDock.querySelector("#manual-dock-center");
    // Undo/redo live OUTSIDE the manual-control dock (user request): a
    // separate fixed floating control, always visible in the workspace
    // regardless of selection or menu open/closed/hidden state.
    const historyControls = document.createElement("section");
    historyControls.id = "history-controls";
    historyControls.dir = "rtl";
    historyControls.setAttribute("aria-label", "ביטול וחזרה");
    historyControls.setAttribute("data-no-camera-gesture", "");
    historyControls.innerHTML =
      '<button type="button" id="manual-dock-undo" aria-label="ביטול פעולה אחרונה" disabled>↩ ביטול</button>' +
      '<button type="button" id="manual-dock-redo" aria-label="חזרה על פעולה שבוטלה" disabled>↪ חזרה</button>';
    undoButton = historyControls.querySelector("#manual-dock-undo");
    redoButton = historyControls.querySelector("#manual-dock-redo");
    const manualDockToggle = controlDock.querySelector("#manual-dock-toggle");
    const manualDockClose = controlDock.querySelector("#manual-dock-close");
    const dockTabButtons = Array.from(controlDock.querySelectorAll("[data-dock-tab]"));
    const dockPanels = Array.from(controlDock.querySelectorAll("[data-dock-panel]"));
    let dockTab = "move";
    let dockOpen = false;
    // X hides the whole bar; a tiny fixed "תפריט" pill (or selecting a
    // component again) brings it back. Deselecting hides both.
    let dockHiddenByUser = false;
    const dockReopenPill = document.createElement("button");
    dockReopenPill.type = "button";
    dockReopenPill.id = "manual-dock-reopen";
    dockReopenPill.dir = "rtl";
    dockReopenPill.hidden = true;
    dockReopenPill.textContent = "תפריט";
    dockReopenPill.setAttribute("aria-label", "פתח תפריט");
    dockReopenPill.setAttribute("data-no-camera-gesture", "");
    function renderDockVisibility() {
      // Undo/redo are outside the dock and always visible, so the dock
      // itself only follows selection + the user's X close.
      controlDock.hidden = dockHiddenByUser || !selected;
      dockReopenPill.hidden = !dockHiddenByUser || !selected;
    }
    function saveDockState() {
      try {
        window.sessionStorage.setItem("simulation-lab-dock", JSON.stringify({
          open: dockOpen, tab: dockTab
        }));
      } catch (error) { /* session storage unavailable */ }
    }
    function renderDock() {
      controlDock.classList.toggle("is-collapsed", !dockOpen);
      manualDockToggle.setAttribute("aria-expanded", String(dockOpen));
      dockTabButtons.forEach(function (button) {
        button.setAttribute("aria-selected",
          String(dockOpen && button.getAttribute("data-dock-tab") === dockTab));
      });
      dockPanels.forEach(function (panel) {
        panel.hidden = panel.getAttribute("data-dock-panel") !== dockTab;
      });
    }
    function setDockOpen(open) { dockOpen = !!open; renderDock(); saveDockState(); }
    function setDockTab(tab, open) {
      if (!dockPanels.some(function (panel) { return panel.getAttribute("data-dock-panel") === tab; })) tab = "move";
      dockTab = tab;
      if (typeof open === "boolean") dockOpen = open;
      renderDock(); saveDockState();
    }
    renderDock();
    try {
      const savedDock = JSON.parse(window.sessionStorage.getItem("simulation-lab-dock") || "null");
      if (savedDock && typeof savedDock === "object") {
        setDockTab(savedDock.tab || "move", !!savedDock.open);
      }
    } catch (error) { /* keep slim-bar default */ }
    manualDockCenter.addEventListener("click", function () {
      if (!selected || typeof sceneApi.focusOn !== "function") return;
      sceneApi.focusOn(selected);
      const statusElement = controlDock.querySelector("#manual-dock-status");
      if (statusElement) statusElement.textContent = "הרכיב הנבחר מורכז במסך.";
    });
    undoButton.addEventListener("click", undoHistory);
    redoButton.addEventListener("click", redoHistory);
    manualDockToggle.addEventListener("click", function () { setDockOpen(!dockOpen); });
    manualDockClose.addEventListener("click", function () {
      dockHiddenByUser = true;
      setDockOpen(false);
      renderDockVisibility();
    });
    dockReopenPill.addEventListener("click", function () {
      dockHiddenByUser = false;
      renderDockVisibility();
    });
    dockTabButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        const tab = button.getAttribute("data-dock-tab");
        // Tapping the active tab closes the row; any other tab opens its row.
        if (dockOpen && dockTab === tab) setDockOpen(false);
        else setDockTab(tab, true);
      });
    });
    // Touch isolation: menu gestures stop here and never reach the canvas,
    // camera or component-drag handlers. Buttons/sliders/selects still work
    // because only propagation beyond the dock is stopped.
    ["pointerdown", "pointermove", "pointerup", "pointercancel",
     "touchstart", "touchmove", "touchend", "touchcancel",
     "mousedown", "mousemove", "mouseup", "wheel", "click", "dblclick",
     "contextmenu"].forEach(function (type) {
      controlDock.addEventListener(type, function (event) { event.stopPropagation(); },
        type === "wheel" || type.indexOf("touch") === 0 ? { passive: true } : false);
      dockReopenPill.addEventListener(type, function (event) { event.stopPropagation(); },
        type === "wheel" || type.indexOf("touch") === 0 ? { passive: true } : false);
      historyControls.addEventListener(type, function (event) { event.stopPropagation(); },
        type === "wheel" || type.indexOf("touch") === 0 ? { passive: true } : false);
    });
    workspace.appendChild(controlDock);
    workspace.appendChild(dockReopenPill);
    workspace.appendChild(historyControls);
    // Small fixed read-only alignment badge above the dock. It never
    // captures touch (pointer-events:none in CSS), never moves the
    // camera and never arranges anything: it only reports line/angle.
    alignmentBadge = document.createElement("div");
    alignmentBadge.id = "alignment-indicator";
    alignmentBadge.dir = "rtl";
    alignmentBadge.hidden = true;
    alignmentBadge.setAttribute("role", "status");
    alignmentBadge.setAttribute("aria-label", "חיווי יישור לקו ולגריד");
    workspace.appendChild(alignmentBadge);
    const connectionManager = document.createElement("section");
    connectionManager.id = "selected-component-connections";
    connectionManager.dir = "rtl";
    connectionManager.innerHTML = '<strong>חיבורים של הרכיב</strong><button type="button" id="reconnect-selected-component">חבר לנקודה פנויה</button><div id="reconnect-options"></div><div id="selected-connections-list"></div><small>בחיבור מחדש של קצה בודד, הרכיב אינו זז והחיבור הקיים נשמר.</small>';
    controlDock.querySelector('[data-dock-panel="connections"]').appendChild(connectionManager);
    const selectedConnectionsList = connectionManager.querySelector("#selected-connections-list");
    const reconnectOptions = connectionManager.querySelector("#reconnect-options");
    const reconnectButton = connectionManager.querySelector("#reconnect-selected-component");
    deleteButton = controlDock.querySelector("#delete-selected-component");
    let manualStep = 0.05;
    let movementScope = "single";
    let rotationScope = "all";
    const movementScopeSelect = controlDock.querySelector("#movement-scope");
    const rotationScopeSelect = null; // v42: connected assemblies always rotate as one unit.
    movementScopeSelect.addEventListener("change", function () {
      movementScope = ["single", "direct", "all"].includes(movementScopeSelect.value) ? movementScopeSelect.value : "single";
      dockStatus.textContent = "היקף ההזזה עודכן.";
      scheduleSave();
    });
    // No single-component rotation scope: it could break a flange connection.
    const selectedName = controlDock.querySelector("#manual-selected-name");
    const heightValue = controlDock.querySelector("#manual-height-value");
    const scaleRange = controlDock.querySelector("#manual-scale-range");
    const scaleValue = controlDock.querySelector("#manual-scale-value");
    const dockStatus = controlDock.querySelector("#manual-dock-status");
    const isolationToggle = controlDock.querySelector("#isolation-toggle");
    const pipeControls = controlDock.querySelector("#pipe-controls");
    const rotationAngleRange = controlDock.querySelector("#rotation-angle-range");
    const rotationAngleNumber = controlDock.querySelector("#rotation-angle-number");
    const rotationAngleValue = controlDock.querySelector("#rotation-angle-value");
    const rotationExactEditor = controlDock.querySelector("#rotation-exact-editor");
    const rotationNote = controlDock.querySelector("#rotation-note");
    const pipeLengthRange = controlDock.querySelector("#pipe-length-range");
    const pipeDiameterRange = controlDock.querySelector("#pipe-diameter-range");
    const pipeLengthValue = controlDock.querySelector("#pipe-length-value");
    const pipeDiameterValue = controlDock.querySelector("#pipe-diameter-value");
    const pipeControlsNote = controlDock.querySelector("#pipe-controls-note");
    const touchOptionButtons = Array.from(controlDock.querySelectorAll("[data-touch-option]"));
    const snapToggle = controlDock.querySelector("#snap-toggle");
    controlDock.querySelectorAll("[data-transform-space]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!selected) return;
        selected.userData.transformSpace = button.getAttribute("data-transform-space");
        controlDock.querySelectorAll("[data-transform-space]").forEach(function (item) {
          item.setAttribute("aria-pressed", String(item.getAttribute("data-transform-space") === getTransformSpace()));
        });
        updateGizmo();
        dockStatus.textContent = getTransformSpace() === "local" ? "מצב מקומי: הצירים מסתובבים יחד עם הרכיב." : "מצב גלובלי: הצירים נשארים בכיווני העולם.";
        scheduleSave();
      });
    });

    snapToggle.addEventListener("click", function () {
      if (!selected) return;
      selected.userData.snapEnabled = !isSnapEnabled(selected);
      const enabled = isSnapEnabled(selected);
      snapToggle.setAttribute("aria-pressed", String(enabled));
      snapToggle.textContent = enabled ? "הצמדה פעילה" : "הצמדה כבויה";
      dockStatus.textContent = enabled ? "הצמדה לנקודות חיבור הופעלה לרכיב הנבחר." : "הצמדה כבויה לרכיב הנבחר; תנועה חופשית.";
      scheduleSave();
    });

    reconnectButton.addEventListener("click", function () {
      if (!selected || !window.SimulationConnectors) return;
      if (isComponentConnected(selected)) {
        renderReconnectOptions();
        return;
      }
      if (!(selected.userData.connectorPorts || []).length) {
        dockStatus.textContent = "לרכיב הזה אין פורט זרימה — תמיכת צנרת רק תומכת בצינור ואינה מחברת זרימה.";
        return;
      }
      const match = findStraightAxisMatch();
      if (!match) {
        dockStatus.textContent = "לא נמצאה נקודת חיבור פנויה ותואמת בקרבת הרכיב. קרב אותו לקו החיבור ונסה שוב.";
        return;
      }
      if (match.boreMismatch) {
        dockStatus.textContent = boreMismatchMessage(match.boreMismatch);
        return;
      }
      const targetName = match.candidate.userData.displayName || "רכיב";
      const movingName = match.moving.userData.displayName || "רכיב";
      if (!window.confirm("לחבר את " + movingName + " אל " + targetName +
        "? הרכיב ייושר לאותו ציר ישר ובאותו גובה כמו נקודת החיבור.")) return;
      // Snapshot both sides: bounds clamping may shift the target
      // assembly too, and any failure must restore everyone.
      const assemblyBefore = captureGroupTransforms(
        boundsClosure([selected, match.candidate]));
      if (!alignFaceToFace(match, true)) {
        restoreGroupTransforms(assemblyBefore);
        dockStatus.textContent = "לא ניתן ליישר חיבור אמיתי על ציר ישר אחד בנקודה זו (ייתכן שהרכיב ירד מתחת לרצפה). לא נוצר חיבור.";
        return;
      }
      // Bounds guard: shift the whole would-be assembly inside as one
      // unit (flange faces stay touching); reject if larger than grid.
      const gridResult = clampObjectsToGrid([selected, match.candidate], {
        message: "המכלול המחובר הוזז כולו לתוך הגריד, בלי לשבור את מגע האוגנים."
      });
      if (!gridResult.fits) {
        restoreGroupTransforms(assemblyBefore);
        takeGridNotice();
        dockStatus.textContent = "אי אפשר לחבר כאן: המכלול המחובר גדול מהגריד (20×20 מ׳), ולכן החיבור בוטל.";
        return;
      }
      const gridMessage = takeGridNotice();
      const collides = gridResult.shifted
        ? groupCollidesWithExternal(gridResult.group)
        : hasExternalComponentCollision(match.moving, match.candidate);
      if (collides) {
        restoreGroupTransforms(assemblyBefore);
        dockStatus.textContent = "החיבור בוטל: המסלול יוצר התנגשות ברכיב אחר.";
        return;
      }
      if (!window.SimulationConnectors.registerConnection(match.moving, match)) {
        restoreGroupTransforms(assemblyBefore);
        dockStatus.textContent = "החיבור לא נוצר. ייתכן שנקודת החיבור כבר תפוסה.";
        return;
      }
      dockStatus.textContent = "החיבור נוצר על ציר ישר אחד: האוגנים צמודים באותו קו ובאותו גובה, בלי מתאם." +
        (gridMessage ? " " + gridMessage : "");
      updateProperties();
      if (selectionBox) selectionBox.update();
      updateGizmo();
      refreshManualDock();
      persistNow();
    });

    function renderReconnectOptions() {
      if (!selected || !reconnectOptions || !window.SimulationConnectors) return;
      reconnectOptions.innerHTML = "";
      const connections = window.SimulationConnectors.getConnections();
      const componentId = String(selected.userData.componentId || "");
      const ports = selected.userData.connectorPorts || [];
      const freePorts = ports.filter(function (port) {
        return !connections.some(function (connection) {
          return (connection.a.componentId === componentId && connection.a.portId === port.id) ||
            (connection.b.componentId === componentId && connection.b.portId === port.id);
        });
      });
      if (!freePorts.length) {
        const note = document.createElement("small");
        note.textContent = "אין קצה פנוי ברכיב הזה.";
        reconnectOptions.appendChild(note);
        return;
      }
      const heading = document.createElement("small");
      heading.textContent = "בחר את הקצה המנותק שברצונך לחבר:";
      reconnectOptions.appendChild(heading);
      freePorts.forEach(function (sourcePort, sourceIndex) {
        const sourceButton = document.createElement("button");
        sourceButton.type = "button";
        sourceButton.textContent = "בחר קצה " + (sourceIndex + 1);
        sourceButton.style.cssText = "padding:8px;border:1px solid #438cbd;border-radius:8px;background:#18364a;color:#fff;text-align:right;";
        sourceButton.addEventListener("click", function () {
          reconnectOptions.querySelectorAll("[data-reconnect-target]").forEach(function (node) { node.remove(); });
          // The component must not move (its other end is connected), so
          // only an endpoint already touching face-to-face on the same
          // axis can be registered. Near or angled is not a connection.
          const matches = window.SimulationConnectors.findMatchesForPort(
            selected, sourcePort.id, sceneApi.scene, THREE, 0.15
          ).filter(function (match) {
            return faceToFaceState(selected, match.sourcePort, match.candidate, match.targetPort).ok &&
              !boreMismatch(selected, match.sourcePort, match.candidate, match.targetPort);
          });
          if (!matches.length) {
            const note = document.createElement("small");
            note.dataset.reconnectTarget = "true";
            note.textContent = "לא נמצא קצה שצמוד ממש פנים־אל־פנים ובאותו ציר. קרב את הקצה עד מגע מלא של האוגנים ונסה שוב. הקצה המחובר לא יוזז.";
            reconnectOptions.appendChild(note);
            return;
          }
          matches.forEach(function (match) {
            const targetButton = document.createElement("button");
            targetButton.type = "button";
            targetButton.dataset.reconnectTarget = "true";
            const targetName = match.candidate.userData.displayName || "רכיב";
            targetButton.textContent = "חבר אל " + targetName + " – נקודה " + (match.targetPortIndex + 1);
            targetButton.style.cssText = "padding:8px;border:1px solid #438cbd;border-radius:8px;background:#18364a;color:#fff;text-align:right;";
            targetButton.addEventListener("click", function () {
              const message = "לחבר את הקצה המנותק אל " + targetName +
                "? הקצה שכבר מחובר יישאר במקומו והצינור לא יזוז.";
              if (!window.confirm(message)) return;
              if (!faceToFaceState(selected, match.sourcePort, match.candidate, match.targetPort).ok) {
                dockStatus.textContent = "הקצה כבר אינו צמוד פנים־אל־פנים, ולכן לא נוצר חיבור.";
                renderReconnectOptions();
                return;
              }
              matchFlangePair(selected, match.sourcePort, match.candidate, match.targetPort, THREE);
              if (!window.SimulationConnectors.registerConnection(selected, match)) {
                resetFlange(selected, match.sourcePort);
                resetFlange(match.candidate, match.targetPort);
                dockStatus.textContent = "החיבור לא נוצר. ייתכן שנקודת החיבור כבר נתפסה.";
                renderReconnectOptions();
                return;
              }
              dockStatus.textContent = "הקצה המנותק חובר. הקצה הקודם נשאר במקומו.";
              reconnectOptions.innerHTML = "";
              refreshManualDock();
              persistNow();
            });
            reconnectOptions.appendChild(targetButton);
          });
        });
        reconnectOptions.appendChild(sourceButton);
      });
    }

    function refreshConnectionManager() {
      if (!selectedConnectionsList) return;
      selectedConnectionsList.innerHTML = "";
      const selectedId = selected && selected.userData ? String(selected.userData.componentId || "") : "";
      const allConnections = window.SimulationConnectors
        ? window.SimulationConnectors.getConnections()
        : [];
      const related = allConnections.filter(function (connection) {
        return connection.a.componentId === selectedId || connection.b.componentId === selectedId;
      });
      if (!related.length) {
        const empty = document.createElement("small");
        empty.textContent = "אין חיבורים פעילים לרכיב הנבחר.";
        selectedConnectionsList.appendChild(empty);
        return;
      }
      const componentsById = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      related.forEach(function (connection) {
        const otherId = connection.a.componentId === selectedId
          ? connection.b.componentId
          : connection.a.componentId;
        const other = componentsById.get(otherId);
        const otherName = other && other.userData.displayName
          ? other.userData.displayName
          : "רכיב";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "נתק חיבור אל " + otherName;
        button.setAttribute("aria-label", "נתק את החיבור אל " + otherName);
        button.style.cssText = "padding:9px;border:1px solid #a56b45;border-radius:8px;background:#3a2a20;color:#fff;text-align:right;";
        button.addEventListener("click", function () {
          if (!window.confirm("לנתק את החיבור אל " + otherName + "? הרכיבים והצינור לא יימחקו.")) return;
          if (!window.SimulationConnectors.removeConnection(connection.id)) {
            dockStatus.textContent = "החיבור כבר אינו קיים.";
            refreshConnectionManager();
            return;
          }
          resetConnectionFlanges(connection);
          dockStatus.textContent = "החיבור נותק. הרכיבים והצינור נשארו במקומם.";
          scheduleSave();
          refreshConnectionManager();
          refreshManualDock();
        });
        selectedConnectionsList.appendChild(button);
      });
    }

    function refreshManualDock() {
      updateHistoryButtons();
      if (!selected) return;
      selectedName.textContent = selected.userData.displayName || "רכיב";
      refreshConnectionManager();
      reconnectOptions.innerHTML = "";
      reconnectButton.textContent = isComponentConnected(selected) ? "בחר קצה מנותק לחיבור" : "חבר רכיב מנותק";
      deleteButton.textContent = "מחק " + (selected.userData.displayName || "רכיב");
      const snapEnabledForSelected = isSnapEnabled(selected);
      snapToggle.setAttribute("aria-pressed", String(snapEnabledForSelected));
      snapToggle.textContent = snapEnabledForSelected ? "הצמדה פעילה" : "הצמדה כבויה";
      controlDock.querySelectorAll("[data-transform-space]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.getAttribute("data-transform-space") === getTransformSpace()));
      });
      selected.updateMatrixWorld(true);
      const selectedBounds = new THREE.Box3().setFromObject(selected);
      heightValue.textContent = Math.max(0, selectedBounds.max.y - selectedBounds.min.y).toFixed(2);
      const percent = Math.round(((selected.scale.x + selected.scale.y + selected.scale.z) / 3) * 100);
      scaleRange.value = String(Math.max(25, Math.min(300, percent)));
      scaleValue.textContent = percent + "%";
      isolationToggle.hidden = !touchOptions.isolation;
      isolationToggle.setAttribute("aria-pressed", String(isolationOn));
      isolationToggle.textContent = isolationOn ? "בטל בידוד" : "מצב בידוד";
      syncTouchOptionButtons();
      syncRotationControls();
      syncPipeControls();
    }
    // Keep the complete component above the workspace floor after every transform.
    function enforceFloorClearance(object) {
      if (!object) return;
      // Lifting one side of a connection would open a gap at the flange
      // faces while the connection stays registered: never do that.
      // Group moves keep the whole assembly above the floor together.
      if (isComponentConnected(object)) return;
      object.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(object);
      if (Number.isFinite(bounds.min.y) && bounds.min.y < 0) {
        object.position.y -= bounds.min.y;
        object.updateMatrixWorld(true);
      }
    }

    // Oriented-box (OBB) collision guard. Axis-aligned boxes around rotated
    // flanges/pipes are far larger than the parts, so diagonal face-to-face
    // contact looked like centimetres of overlap and fitting was rejected.
    // OBBs follow each mesh, and flange faces that merely touch share only
    // a plane: zero overlap depth, not a collision.
    const COLLISION_OVERLAP_EPSILON = 0.002;

    function getComponentMeshObbs(component) {
      const obbs = [];
      if (!component) return obbs;
      component.updateMatrixWorld(true);
      component.traverse(function (node) {
        if (!node.isMesh || node.isInstancedMesh || !node.visible || !node.geometry) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox;
        if (!box || box.isEmpty()) return;
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3()).applyMatrix4(node.matrixWorld);
        const e = node.matrixWorld.elements;
        const axes = [], half = [];
        const sizes = [size.x, size.y, size.z];
        for (let i = 0; i < 3; i += 1) {
          const axis = new THREE.Vector3(e[i * 4], e[i * 4 + 1], e[i * 4 + 2]);
          const scale = axis.length();
          if (!Number.isFinite(scale) || scale < 0.000001) return;
          axes.push(axis.multiplyScalar(1 / scale));
          half.push(sizes[i] / 2 * scale);
        }
        if (Number.isFinite(center.x) && Number.isFinite(center.y) && Number.isFinite(center.z)) {
          obbs.push({ center: center, axes: axes, half: half });
        }
      });
      return obbs;
    }

    function obbsHaveMeaningfulOverlap(a, b) {
      const delta = b.center.clone().sub(a.center);
      const candidates = a.axes.concat(b.axes);
      a.axes.forEach(function (axisA) {
        b.axes.forEach(function (axisB) {
          const cross = new THREE.Vector3().crossVectors(axisA, axisB);
          if (cross.lengthSq() > 0.000001) candidates.push(cross.normalize());
        });
      });
      for (let i = 0; i < candidates.length; i += 1) {
        const axis = candidates[i];
        let radiusA = 0, radiusB = 0;
        for (let j = 0; j < 3; j += 1) {
          radiusA += a.half[j] * Math.abs(a.axes[j].dot(axis));
          radiusB += b.half[j] * Math.abs(b.axes[j].dot(axis));
        }
        const overlap = radiusA + radiusB - Math.abs(delta.dot(axis));
        if (overlap <= COLLISION_OVERLAP_EPSILON) return false; // separated / just touching
      }
      return true;
    }

    function hasExternalComponentCollision(movingComponent, allowedMatingComponent) {
      if (!movingComponent) return true;
      sceneApi.scene.updateMatrixWorld(true);
      const movingObbs = getComponentMeshObbs(movingComponent);
      if (!movingObbs.length) return true;

      const otherComponents = getSceneComponents();
      for (let i = 0; i < otherComponents.length; i += 1) {
        const other = otherComponents[i];
        // The mating component is excluded: flange contact with its port
        // must never block the approach.
        if (other === movingComponent || other === allowedMatingComponent) continue;
        const otherObbs = getComponentMeshObbs(other);
        for (let a = 0; a < movingObbs.length; a += 1) {
          for (let b = 0; b < otherObbs.length; b += 1) {
            if (obbsHaveMeaningfulOverlap(movingObbs[a], otherObbs[b])) return true;
          }
        }
      }
      return false;
    }


    // ---- Real face-to-face connections ----
    // Every port sits exactly on the outer face of its flange, so a real
    // connection means: port points coincident (flange faces touching, no
    // gap, no penetration), axes anti-parallel and coaxial. Anything else
    // is not registered as a connection.
    const FACE_DISTANCE_TOLERANCE = 0.003; // 3 mm
    const FACE_AXIS_DOT = -0.9995; // within ~1.8 degrees of anti-parallel

    function portWorldState(object, port) {
      // Measure the actual flange face (group origin on the mating
      // plane), not just the abstract port point.
      const state = worldFlangeState(object, port, THREE);
      return { position: state.position, axis: state.axis };
    }
    function faceToFaceState(object, sourcePort, candidate, targetPort) {
      const source = portWorldState(object, sourcePort);
      const target = portWorldState(candidate, targetPort);
      const distance = source.position.distanceTo(target.position);
      const axisDot = source.axis.dot(target.axis);
      return {
        ok: distance <= FACE_DISTANCE_TOLERANCE && axisDot <= FACE_AXIS_DOT,
        distance: distance,
        axisDot: axisDot
      };
    }
    // Real-size rule for custom parts: when either side is a custom
    // part, flange bores must match. Different diameters need a
    // suitable transition the user places; the app never adapts a
    // flange silently to hide it. Placeholder pairs keep saved data.
    const BORE_MATCH_TOLERANCE = 0.012; // 12 mm
    function boreMismatch(objectA, portA, objectB, portB) {
      const aNew = objectA.userData.componentType === "customFlangedSpool";
      const bNew = objectB.userData.componentType === "customFlangedSpool";
      if (!aNew && !bNew) return null;
      const boreA = worldFlangeState(objectA, portA, THREE).boreDiameter;
      const boreB = worldFlangeState(objectB, portB, THREE).boreDiameter;
      if (Math.abs(boreA - boreB) <= BORE_MATCH_TOLERANCE) return null;
      return { boreA: boreA, boreB: boreB };
    }
    function boreMismatchMessage(mismatch) {
      return "הקטרים אינם שווים (" + Math.round(mismatch.boreA * 1000) +
        " מ״מ מול " + Math.round(mismatch.boreB * 1000) +
        " מ״מ). במציאות צריך מעבר קוטר מתאים בין הרכיבים — חבר דרך מעבר קוטר מתאים שתבנה, או שנה גודל רכיב מהתפריט. לא נוצר חיבור ולא שונה קוטר אוטומטית.";
    }
    function componentBelowFloor(object) {
      object.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(object);
      return Number.isFinite(bounds.min.y) && bounds.min.y < -0.002;
    }
    // Align the selected component onto a match and prove the result
    // is a real face-to-face contact above the floor. A selected pipe
    // also adapts its diameter to the target port (never an adapter
    // component), exactly as before the cleanup.
    function alignFaceToFace(match, adaptDiameter) {
      const moving = match && (match.moving || selected);
      if (!moving || !match || !window.SimulationConnectors) return false;
      if (adaptDiameter && moving.userData.componentType === "pipe" &&
          match.candidate.userData.componentType !== "customFlangedSpool") {
        const diameter = targetPortDiameter(match.candidate, match.targetPort);
        moving.scale.y = diameter / 0.26;
        moving.scale.z = diameter / 0.26;
        moving.updateMatrixWorld(true);
        if (moving === selected) updateDimensionReadout();
      }
      // Full 3D alignment onto the target axis line: rotation to
      // anti-parallel plus translation including lift/lower, so the
      // moving port lands exactly on the target port's straight line
      // and height. Manual drag stays move-only; only this explicit
      // menu action aligns.
      const targetState = portWorldState(match.candidate, match.targetPort);
      if (!alignPortToAxis(moving, match.sourcePort,
        targetState.position, targetState.axis, THREE)) return false;
      if (componentBelowFloor(moving)) return false;
      if (!faceToFaceState(moving, match.sourcePort, match.candidate, match.targetPort).ok) {
        return false;
      }
      // Direct flange-to-flange contact: equal OD, bolts in phase,
      // no adapter/sleeve/gasket object between the two components.
      matchFlangePair(moving, match.sourcePort, match.candidate, match.targetPort, THREE);
      return true;
    }
    // Menu-connect match search on the straight-axis rule: score by
    // distance from the target port's axis LINE, allow a generous
    // axial gap, and move only the selected component.
    function findStraightAxisMatch() {
      if (!selected || !window.SimulationConnectors) return null;
      const connections = window.SimulationConnectors.getConnections();
      const occupied = new Set();
      connections.forEach(function (connection) {
        occupied.add(String(connection.a.componentId) + "|" + connection.a.portId);
        occupied.add(String(connection.b.componentId) + "|" + connection.b.portId);
      });
      function freePorts(object) {
        return (object.userData.connectorPorts || []).filter(function (port) {
          return !occupied.has(String(object.userData.componentId) + "|" + port.id);
        });
      }
      let best = null;
      let bestMismatch = null;
      getSceneComponents().forEach(function (other) {
        if (other === selected) return;
        const orientations = [];
        if (selected.userData.componentType === "pipe" ||
            other.userData.componentType !== "pipe" ||
            isComponentConnected(other)) {
          orientations.push({ moving: selected, target: other });
        } else {
          // Selected tank/valve/pump, free pipe nearby: move the pipe.
          orientations.push({ moving: other, target: selected });
        }
        orientations.forEach(function (orientation) {
          if (isComponentConnected(orientation.moving)) return;
          freePorts(orientation.moving).forEach(function (sourcePort) {
            const sourceState = portWorldState(orientation.moving, sourcePort);
            freePorts(orientation.target).forEach(function (targetPort) {
              if (!window.SimulationConnectors.areCompatible(sourcePort, targetPort)) return;
              const targetState = portWorldState(orientation.target, targetPort);
              const metrics = axisMatchMetrics(
                sourceState.position, targetState.position, targetState.axis);
              if (metrics.axial < -0.35 || metrics.axial > 4.0 ||
                  metrics.lateral > 3.0) return;
              const mismatch = boreMismatch(
                orientation.moving, sourcePort, orientation.target, targetPort);
              if (mismatch) {
                if (!bestMismatch || metrics.score < bestMismatch.score) {
                  bestMismatch = { score: metrics.score, mismatch: mismatch };
                }
                return;
              }
              let score = metrics.score;
              // A vertical (bottom) port would stand the part upright:
              // possible, but never preferred over a side port.
              if (Math.abs(targetState.axis.y) > 0.9) score += 0.75;
              if (!best || score < best.score) {
                best = {
                  moving: orientation.moving,
                  candidate: orientation.target,
                  sourcePort: sourcePort,
                  targetPort: targetPort,
                  targetPosition: targetState.position,
                  targetAxis: targetState.axis,
                  distance: metrics.distance,
                  axial: metrics.axial,
                  lateral: metrics.lateral,
                  score: score
                };
              }
            });
          });
        });
      });
      if (!best && bestMismatch) {
        return { boreMismatch: bestMismatch.mismatch };
      }
      return best;
    }
    // Scaling (general / height / dimensions / pipe sliders), connected
    // or not: the scaled component is the anchor, connected neighbours
    // follow so every flange pair stays touching on the same straight
    // axis. If following would push a neighbour below the floor, leave
    // a connection unseated, or exceed the grid, the whole change is
    // rejected and restored with a Hebrew explanation.
    function applyScaleChange(mutate, successMessage) {
      if (!selected) return false;
      const closureBefore = captureGroupTransforms(boundsClosure([selected]));
      const result = guardedGridTransform([selected], function () {
        mutate();
        selected.updateMatrixWorld(true);
        reseatAllConnections(selected, { liftAboveFloor: false });
      }, { oversizeMessage: "אי אפשר לשנות גודל כך: המכלול המחובר יחרוג מהגריד (20×20 מ׳), ולכן השינוי בוטל." });
      if (!result.ok) {
        takeGridNotice();
        refreshManualDock();
        dockStatus.textContent = result.message;
        return false;
      }
      const closure = boundsClosure([selected]);
      const belowFloor = closure.some(function (object) {
        return componentBelowFloor(object);
      });
      // Only connections inside the scaled closure can block the change;
      // a legacy unseated loop elsewhere must not lock scaling.
      let unseated = 0;
      if (window.SimulationConnectors) {
        reseatAllConnections(selected, { liftAboveFloor: false });
        const closureIds = new Set(closure.map(function (object) {
          return String(object.userData.componentId);
        }));
        const byId = new Map(getSceneComponents().map(function (object) {
          return [String(object.userData.componentId), object];
        }));
        window.SimulationConnectors.getConnections().forEach(function (connection) {
          if (!closureIds.has(String(connection.a.componentId)) ||
              !closureIds.has(String(connection.b.componentId))) return;
          const objectA = byId.get(String(connection.a.componentId));
          const objectB = byId.get(String(connection.b.componentId));
          const portA = (objectA.userData.connectorPorts || []).find(function (port) {
            return port.id === connection.a.portId;
          });
          const portB = (objectB.userData.connectorPorts || []).find(function (port) {
            return port.id === connection.b.portId;
          });
          if (portA && portB &&
              !faceToFaceState(objectA, portA, objectB, portB).ok) unseated += 1;
        });
      }
      if (belowFloor || unseated > 0) {
        restoreGroupTransforms(closureBefore);
        updateDimensionReadout();
        refreshManualDock();
        dockStatus.textContent = belowFloor
          ? "אי אפשר לשנות גודל כך: רכיב מחובר ירד מתחת לרצפה כדי להישאר על אותו ציר, ולכן השינוי בוטל."
          : "אי אפשר לשנות גודל כך: לא ניתן לשמור את כל החיבורים צמודים על אותו ציר, ולכן השינוי בוטל.";
        return false;
      }
      applyManualChange(successMessage);
      return true;
    }
    function captureComponentTransform(object) {
      return {
        position: object.position.clone(),
        quaternion: object.quaternion.clone(),
        scale: object.scale.clone()
      };
    }

    function restoreComponentTransform(object, snapshot) {
      if (!object || !snapshot) return;
      object.position.copy(snapshot.position);
      object.quaternion.copy(snapshot.quaternion);
      object.scale.copy(snapshot.scale);
      object.updateMatrixWorld(true);
      enforceFloorClearance(object);
    }

    function isComponentConnected(object) {
      return !!(object && window.SimulationConnectors &&
        window.SimulationConnectors.isComponentConnected(object.userData.componentId));
    }

    function rejectConnectedEdit() {
      dockStatus.textContent = "שינוי גודל של רכיב מחובר בנפרד אינו זמין כרגע.";
      return false;
    }

    function getTransformTargets(scope) {
      if (!selected) return [];
      if (activeAssemblyId && assemblyModel) {
        const componentIds = new Set();
        const pending = [activeAssemblyId];
        while (pending.length) {
          const parentId = pending.shift();
          assemblyModel.getNodes().filter(function (node) { return node.parentId === parentId; }).forEach(function (node) {
            if (node.componentId) componentIds.add(String(node.componentId));
            else pending.push(node.id);
          });
        }
        const members = getSceneComponents().filter(function (object) {
          return componentIds.has(String(object.userData.componentId));
        });
        return members.length ? members : [selected];
      }
      if (scope === "single" || !window.SimulationConnectors) return [selected];
      const items = getSceneComponents();
      const byId = new Map(items.map(function (item) { return [String(item.userData.componentId), item]; }));
      const start = String(selected.userData.componentId);
      const adjacency = new Map();
      window.SimulationConnectors.getConnections().forEach(function (connection) {
        const a = String(connection.a.componentId), b = String(connection.b.componentId);
        if (!adjacency.has(a)) adjacency.set(a, new Set());
        if (!adjacency.has(b)) adjacency.set(b, new Set());
        adjacency.get(a).add(b); adjacency.get(b).add(a);
      });
      if (scope === "direct") return [selected].concat(Array.from(adjacency.get(start) || []).map(function (id) { return byId.get(id); }).filter(Boolean));
      const seen = new Set([start]), queue = [start];
      while (queue.length) (adjacency.get(queue.shift()) || new Set()).forEach(function (id) {
        if (!seen.has(id)) { seen.add(id); queue.push(id); }
      });
      return Array.from(seen).map(function (id) { return byId.get(id); }).filter(Boolean);
    }

    function keepTransformGroupAboveFloor(objects) {
      sceneApi.scene.updateMatrixWorld(true);
      let lowest = Infinity;
      objects.forEach(function (object) {
        object.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(object);
        if (Number.isFinite(bounds.min.y)) lowest = Math.min(lowest, bounds.min.y);
      });
      if (Number.isFinite(lowest) && lowest < 0) objects.forEach(function (object) {
        object.position.y -= lowest;
        object.updateMatrixWorld(true);
      });
    }

    function moveTransformGroup(objects, delta) {
      // Bounds guard: clamp the delta per axis against the moving
      // group's full footprint, so arrows/position edits stop at the
      // grid edge and slide along it instead of escaping.
      const clamped = gridClampDelta(
        gridFootprintBounds(objects, THREE), delta, GRID_HALF);
      const applied = new THREE.Vector3(clamped.x, delta.y, clamped.z);
      objects.forEach(function (object) { object.position.add(applied); });
      keepTransformGroupAboveFloor(objects);
      if (clamped.hit) {
        gridNotice("הגעת לגבול הגריד — הרכיב נשאר בתוך הגריד.");
      }
      return clamped;
    }

    function rotateTransformGroup(objects, radians) {
      if (!selected || !objects.length) return;
      // Rotate around the selected component itself, so it stays in place
      // while every connected neighbour follows as one rigid unit.
      const pivot = selected.position.clone();
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), radians);
      objects.forEach(function (object) {
        object.position.sub(pivot).applyQuaternion(rotation).add(pivot);
        object.quaternion.premultiply(rotation);
        object.updateMatrixWorld(true);
      });
      keepTransformGroupAboveFloor(objects);
    }

    function applyManualChange(message) {
      if (!selected) return;
      enforceFloorClearance(selected);
      // Final safety net for every menu edit: the selected assembly can
      // never be left outside the grid, whatever path produced the edit.
      const gridClamp = clampObjectsToGrid([selected], { notify: false });
      if (gridClamp.shifted) {
        gridNotice("הגעת לגבול הגריד — הרכיב נשאר בתוך הגריד.");
      }
      updateProperties();
      if (selectionBox) selectionBox.update();
      updateGizmo();
      refreshManualDock();
      const gridMessage = takeGridNotice();
      dockStatus.textContent = gridMessage ? message + " " + gridMessage : message;
      scheduleSave();
    }
    // Manual movement is translation only: never auto-rotate, resize or
    // re-angle on drop/nudge. A connection is registered only when the
    // flanges already meet exactly face-to-face; alignment (angle and
    // diameter) is a menu action via the connect button.
    function registerExactFaceConnection() {
      if (!selected || !isSnapEnabled(selected) || !window.SimulationConnectors ||
          isComponentConnected(selected)) return "";
      const ports = selected.userData.connectorPorts || [];
      for (let i = 0; i < ports.length; i += 1) {
        const matches = window.SimulationConnectors.findMatchesForPort(
          selected, ports[i].id, sceneApi.scene, THREE, FACE_DISTANCE_TOLERANCE
        );
        for (let j = 0; j < matches.length; j += 1) {
          const match = matches[j];
          if (!faceToFaceState(selected, match.sourcePort, match.candidate, match.targetPort).ok) continue;
          const mismatch = boreMismatch(selected, match.sourcePort, match.candidate, match.targetPort);
          if (mismatch) return boreMismatchMessage(mismatch);
          const sourceFlange = worldFlangeState(selected, match.sourcePort, THREE);
          const targetFlange = worldFlangeState(match.candidate, match.targetPort, THREE);
          if (!flangeOuterDiametersEqual(
              sourceFlange.outerDiameter, targetFlange.outerDiameter)) {
            return "האוגנים צמודים על אותו ציר, אבל קטרי האוגן אינם שווים. גרירה אינה משנה גודל; ליישור ולהתאמת קוטר השתמש בחיבור מהתפריט.";
          }
          if (componentBelowFloor(selected)) return "";
          if (hasExternalComponentCollision(selected, match.candidate)) return "";
          // Deliberately no matchFlangePair here: a drag/nudge release
          // must never resize a flange. Diameter adaptation is reserved
          // for the explicit menu-connect action.
          if (window.SimulationConnectors.registerConnection(selected, match)) {
            scheduleSave();
            return "האוגנים כבר צמודים פנים־אל־פנים באותו ציר, והחיבור נרשם בלי לשנות זווית או גודל.";
          }
          return "";
        }
      }
      return "";
    }
    function tryConnectAfterNudge() {
      return registerExactFaceConnection();
    }

    controlDock.querySelectorAll("[data-move]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!selected) return;
        const direction = button.getAttribute("data-move");
        // Arrows move straight on the grid, never diagonal ("crooked"):
        // pick, among ±X/±Z, the single world axis whose projected screen
        // best matches the arrow (right/left/forward/back on screen).
        const arrowTarget = direction === "x+" ? { x: 1, y: 0 }
          : direction === "x-" ? { x: -1, y: 0 }
          : direction === "z-" ? { x: 0, y: 1 } : { x: 0, y: -1 };
        const originScreen = selected.position.clone().project(sceneApi.camera);
        let bestAxis = null, bestScore = -Infinity;
        [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
         new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)].forEach(function (axis) {
          const endScreen = selected.position.clone().add(axis).project(sceneApi.camera);
          const sx = endScreen.x - originScreen.x;
          const sy = endScreen.y - originScreen.y;
          const length = Math.hypot(sx, sy) || 1;
          const score = (sx / length) * arrowTarget.x + (sy / length) * arrowTarget.y;
          if (score > bestScore) { bestScore = score; bestAxis = axis; }
        });
        const delta = bestAxis.multiplyScalar(manualStep);
        moveTransformGroup(getTransformTargets(movementScope), delta);
        const connectionMessage = movementScope === "single"
          ? tryConnectAfterNudge()
          : "";
        applyManualChange(connectionMessage || (movementScope === "single"
          ? "המיקום עודכן."
          : "הרכיבים בקבוצה הוזזו יחד."));
      });
    });
    controlDock.querySelectorAll("[data-lift]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!selected) return;
        const direction = Number(button.dataset.lift);
        moveTransformGroup(getTransformTargets(movementScope), new THREE.Vector3(0, direction * manualStep, 0));
        applyManualChange(direction > 0 ? "הרכיב או הקבוצה הורמו." : "הרכיב או הקבוצה הונמכו.");
      });
    });
    controlDock.querySelectorAll("[data-height]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!selected) return;

        // Change the component's vertical size while keeping its base on the floor.
        // Connected neighbours follow the new port height on the same axis.
        selected.updateMatrixWorld(true);
        const beforeBounds = new THREE.Box3().setFromObject(selected);
        const currentHeight = beforeBounds.max.y - beforeBounds.min.y;
        const currentScaleY = Math.max(0.0001, Math.abs(selected.scale.y));
        const baseHeight = currentHeight / currentScaleY;
        if (!Number.isFinite(baseHeight) || baseHeight <= 0) return;

        const direction = Number(button.dataset.height);
        const nextScaleY = THREE.MathUtils.clamp(
          selected.scale.y + (direction * manualStep / baseHeight),
          0.05,
          20
        );
        applyScaleChange(function () {
          selected.scale.y = nextScaleY;
          selected.updateMatrixWorld(true);
          const afterBounds = new THREE.Box3().setFromObject(selected);
          if (Number.isFinite(afterBounds.min.y)) {
            selected.position.y -= afterBounds.min.y;
          }
        }, "גובה הרכיב עודכן; הבסיס נשאר צמוד לרצפה והמחוברים נשארו על אותו ציר.");
      });
    });
    // ---- Rotation / angle choice: ONE angle definition, 0°–359° ----
    // Positive angle = counter-clockwise viewed from above (↶), matching
    // a positive rotation about +Y. Every control and message below uses
    // this same 0–359 value; there are no negative angles in the menu.
    function selectedYawDegrees() {
      if (!selected) return 0;
      const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(selected.quaternion);
      if (Math.hypot(axis.x, axis.z) < 0.000001) {
        return normalizeDegrees360(THREE.MathUtils.radToDeg(selected.rotation.y));
      }
      return normalizeDegrees360(
        THREE.MathUtils.radToDeg(Math.atan2(-axis.z, axis.x)));
    }
    function rotationTargets() {
      if (!selected) return [];
      if (activeAssemblyId) return getTransformTargets("all");
      // Default and only behaviour: the whole connected assembly rotates
      // as one unit, so a flange connection can never be broken by
      // rotating one member alone. Unconnected = just itself.
      return boundsClosure([selected]);
    }
    function syncRotationControls() {
      if (!rotationAngleRange || !selected) return;
      const yaw = selectedYawDegrees();
      const whole = Math.round(yaw) % 360;
      rotationAngleValue.textContent = formatAngleDegrees(yaw);
      rotationAngleRange.value = String(whole);
      if (document.activeElement !== rotationAngleNumber) {
        rotationAngleNumber.value = String(whole);
      }
      controlDock.querySelectorAll("[data-rotate-preset]").forEach(function (button) {
        button.setAttribute("aria-pressed",
          String(Number(button.dataset.rotatePreset) === whole &&
            Math.abs(shortestAngleDelta(yaw, whole)) < 0.05));
      });
      const connected = rotationTargets().length > 1;
      rotationNote.textContent = connected
        ? "הרכיב מחובר: כל המכלול מסתובב יחד סביב הרכיב הנבחר, כדי לא לשבור חיבורים."
        : "";
    }
    function applyRotationDelta(deltaDegrees) {
      if (!selected) return;
      const targets = rotationTargets();
      const result = guardedGridTransform(targets, function () {
        rotateTransformGroup(targets, THREE.MathUtils.degToRad(deltaDegrees));
      }, { oversizeMessage: "אי אפשר לסובב כך: המכלול גדול מהגריד (20×20 מ׳) בזווית הזו, ולכן הסיבוב בוטל." });
      if (!result.ok) {
        takeGridNotice();
        refreshManualDock();
        dockStatus.textContent = result.message;
        return;
      }
      applyManualChange("הזווית: " + formatAngleDegrees(selectedYawDegrees()) + ".");
    }
    function applyAbsoluteYaw(targetDegrees) {
      if (!selected) return;
      const target = normalizeDegrees360(Math.round(Number(targetDegrees)));
      const delta = shortestAngleDelta(target, selectedYawDegrees());
      const targets = rotationTargets();
      const result = guardedGridTransform(targets, function () {
        rotateTransformGroup(targets, THREE.MathUtils.degToRad(delta));
      }, { oversizeMessage: "אי אפשר לסובב כך: המכלול גדול מהגריד (20×20 מ׳) בזווית הזו, ולכן הסיבוב בוטל." });
      if (!result.ok) {
        takeGridNotice();
        refreshManualDock();
        dockStatus.textContent = result.message;
        return;
      }
      applyManualChange("הזווית: " + formatAngleDegrees(selectedYawDegrees()) + ".");
    }
    controlDock.querySelectorAll("[data-rotate]").forEach(function (button) {
      button.addEventListener("click", function () {
        applyRotationDelta(Number(button.dataset.rotate));
      });
    });
    controlDock.querySelectorAll("[data-rotate-preset]").forEach(function (button) {
      button.addEventListener("click", function () {
        applyAbsoluteYaw(Number(button.dataset.rotatePreset));
      });
    });
    rotationAngleValue.addEventListener("click", function () {
      const open = rotationExactEditor.hidden;
      rotationExactEditor.hidden = !open;
      rotationAngleValue.setAttribute("aria-expanded", String(open));
      if (open) syncRotationControls();
    });
    rotationAngleRange.addEventListener("input", function () {
      applyAbsoluteYaw(Number(rotationAngleRange.value));
    });
    rotationAngleNumber.addEventListener("change", function () {
      const value = Number(rotationAngleNumber.value);
      if (!Number.isFinite(value)) { syncRotationControls(); return; }
      applyAbsoluteYaw(value);
    });
    rotationAngleNumber.addEventListener("keydown", function (event) {
      if (event.key === "Enter") rotationAngleNumber.blur();
    });
    controlDock.querySelectorAll("[data-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        manualStep = Number(button.dataset.step);
        controlDock.querySelectorAll("[data-step]").forEach(function (item) {
          item.setAttribute("aria-pressed", String(item === button));
        });
        dockStatus.textContent = "דיוק התנועה עודכן.";
        scheduleSave();
      });
    });
    controlDock.querySelectorAll("[data-scale]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!selected) return;
        const factor = button.dataset.scale === "up" ? 1.05 : 0.95;
        applyScaleChange(function () {
          selected.scale.multiplyScalar(factor);
          updateDimensionReadout();
        }, "גודל הרכיב עודכן; רכיבים מחוברים עקבו ונשארו על אותו ציר ישר.");
      });
    });
    scaleRange.addEventListener("input", function () {
      if (!selected) return;
      const target = Number(scaleRange.value) / 100;
      const current = (selected.scale.x + selected.scale.y + selected.scale.z) / 3;
      const factor = target / Math.max(0.001, current);
      applyScaleChange(function () {
        selected.scale.multiplyScalar(factor);
        updateDimensionReadout();
      }, "גודל הרכיב עודכן; רכיבים מחוברים עקבו ונשארו על אותו ציר ישר.");
    });


    // ---- Fault 2 (idea 2): pipe sliders / steppers ----
    function isPipeSelected() {
      return !!(selected && selected.userData.componentType === "pipe");
    }
    function pipeYawDegrees() {
      return selectedYawDegrees();
    }
    function pipeLengthMeters() { return 2 * selected.scale.x; }
    function pipeDiameterMeters() { return 0.26 * ((selected.scale.y + selected.scale.z) / 2); }
    function syncPipeControls() {
      if (!pipeControls) return;
      const show = isPipeSelected() && touchOptions.sliders;
      pipeControls.hidden = !show;
      if (!show) return;
      const connected = isComponentConnected(selected) || !!activeAssemblyId;
      pipeLengthRange.value = String(THREE.MathUtils.clamp(pipeLengthMeters(), 0.4, 6));
      pipeLengthValue.textContent = pipeLengthMeters().toFixed(2) + " מ׳";
      pipeDiameterRange.value = String(THREE.MathUtils.clamp(pipeDiameterMeters(), 0.1, 0.8));
      pipeDiameterValue.textContent = pipeDiameterMeters().toFixed(2) + " מ׳";
      [pipeLengthRange, pipeDiameterRange].forEach(function (input) {
        input.disabled = !!activeAssemblyId;
      });
      controlDock.querySelectorAll("[data-pipe-step]").forEach(function (button) {
        button.disabled = !!activeAssemblyId;
      });
      pipeControlsNote.textContent = connected
        ? "הצינור מחובר: שינוי אורך או קוטר יזיז את הרכיבים המחוברים איתו, והאוגנים יישארו צמודים על אותו ציר."
        : "אורך וקוטר משנים כאן בתפריט. גרירת הצינור בסצנה מזיזה אותו בלבד.";
    }
    function applyPipeControl(kind, value) {
      if (!isPipeSelected() || !touchOptions.sliders) return;
      if (activeAssemblyId) {
        rejectConnectedEdit();
        syncPipeControls();
        return;
      }
      applyScaleChange(function () {
        if (kind === "length") {
          selected.scale.x = THREE.MathUtils.clamp(value, 0.4, 6) / 2;
        } else if (kind === "diameter") {
          const scale = THREE.MathUtils.clamp(value, 0.1, 0.8) / 0.26;
          selected.scale.y = scale;
          selected.scale.z = scale;
        }
        updateDimensionReadout();
      }, kind === "length"
        ? "אורך הצינור: " + pipeLengthMeters().toFixed(2) + " מ׳. המחוברים נשארו על אותו ציר."
        : "קוטר הצינור: " + pipeDiameterMeters().toFixed(2) + " מ׳. המחוברים נשארו על אותו ציר.");
    }
    pipeLengthRange.addEventListener("input", function () { applyPipeControl("length", Number(pipeLengthRange.value)); });
    pipeDiameterRange.addEventListener("input", function () { applyPipeControl("diameter", Number(pipeDiameterRange.value)); });
    controlDock.querySelectorAll("[data-pipe-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!isPipeSelected()) return;
        const parts = button.getAttribute("data-pipe-step").split(":");
        const kind = parts[0], step = Number(parts[1]);
        const current = kind === "length" ? pipeLengthMeters() : pipeDiameterMeters();
        applyPipeControl(kind, current + step);
      });
    });

    // Actual flange bore diameter at the target port (world scale
    // included); the pipe adapts its own diameter to it, no adapter.
    function targetPortDiameter(candidate, port) {
      const value = port
        ? worldFlangeState(candidate, port, THREE).boreDiameter
        : 0.26 * Math.max(0.05, candidate.scale.y);
      return THREE.MathUtils.clamp(value, 0.08, 1.2);
    }
    // ---- Fault 2 (idea 5): isolation mode ----
    function restoreIsolationMaterials() {
      isolationSavedMaterials.forEach(function (original, mesh) {
        const current = mesh.material;
        mesh.material = original;
        if (current && current !== original) {
          (Array.isArray(current) ? current : [current]).forEach(function (m) {
            if (!(Array.isArray(original) ? original : [original]).includes(m)) m.dispose();
          });
        }
      });
      isolationSavedMaterials.clear();
    }
    function applyIsolation() {
      restoreIsolationMaterials();
      if (!isolationOn || !selected) return;
      getSceneComponents().forEach(function (object) {
        if (object === selected) return;
        object.traverse(function (node) {
          if (!node.isMesh || !node.material) return;
          if (!isolationSavedMaterials.has(node)) {
            isolationSavedMaterials.set(node, node.material);
          }
          const dim = function (material) {
            const clone = material.clone();
            clone.transparent = true;
            clone.opacity = 0.16;
            clone.depthWrite = false;
            return clone;
          };
          node.material = Array.isArray(node.material)
            ? node.material.map(dim) : dim(node.material);
        });
      });
    }
    function setIsolation(on) {
      if (on && !touchOptions.isolation) return;
      isolationOn = !!on;
      applyIsolation();
      isolationToggle.setAttribute("aria-pressed", String(isolationOn));
      isolationToggle.textContent = isolationOn ? "בטל בידוד" : "מצב בידוד";
      if (isolationOn && selected && typeof sceneApi.focusOn === "function") {
        sceneApi.focusOn(selected);
      }
      updateGizmo();
      dockStatus.textContent = isolationOn
        ? "מצב בידוד פעיל: שאר הרכיבים מעומעמים והמצלמה ממוקדת ברכיב הנבחר."
        : "מצב הבידוד בוטל.";
    }
    isolationToggle.addEventListener("click", function () {
      if (!selected || !touchOptions.isolation) return;
      setIsolation(!isolationOn);
    });

    // ---- Long-press radial menu: only actions not duplicated in dock tabs ----
    function duplicateSelectedComponent() {
      if (!selected || !storageReady) return;
      const source = selected;
      const copy = createComponent(source.userData.componentType, THREE,
        source.userData.customDefinition,
        source.userData.preservedComponentData
          ? cloneJsonValue(source.userData.preservedComponentData) : undefined);
      copy.userData.componentId = source.userData.componentType + "-" +
        Date.now() + "-" + Math.floor(Math.random() * 10000);
      copy.position.copy(source.position).add(new THREE.Vector3(0.7, 0, 0.7));
      copy.quaternion.copy(source.quaternion);
      copy.scale.copy(source.scale);
      copy.userData.dimensions = Object.assign({}, source.userData.dimensions || {});
      copy.userData.baseDimensions = Object.assign({}, source.userData.baseDimensions || source.userData.dimensions || {});
      copy.userData.transformSpace = source.userData.transformSpace;
      copy.userData.snapEnabled = source.userData.snapEnabled;
      copy.userData.displayName = source.userData.displayName;
      if (Object.prototype.hasOwnProperty.call(source.userData, "engineering")) {
        copy.userData.engineering = cloneJsonValue(source.userData.engineering);
        // The copy is a new instance: its engineering identity follows
        // the copy's own component id, never the source's.
        if (copy.userData.engineering &&
            typeof copy.userData.engineering === "object" &&
            copy.userData.engineering.identity &&
            typeof copy.userData.engineering.identity === "object") {
          copy.userData.engineering.identity.componentId = copy.userData.componentId;
        }
      } else if (!source.userData.preservedComponentData &&
          copy.userData.engineering && copy.userData.engineering.identity) {
        copy.userData.engineering.identity.componentId = copy.userData.componentId;
      }
      if (source.userData.missingComponent) {
        copy.userData.originalDisplayName = source.userData.originalDisplayName;
        copy.userData.placeholderLabel = source.userData.placeholderLabel;
      }
      sceneApi.scene.add(copy);
      count += 1;
      enforceFloorClearance(copy);
      // Bounds guard: a copy near the edge is shifted back inside.
      clampObjectsToGrid([copy], {
        centerIfOversize: true,
        message: "העותק הוזז לתוך הגריד — אין מקום מחוץ לגבול."
      });
      const gridMessage = takeGridNotice();
      selectObject(copy);
      dockStatus.textContent = (copy.userData.displayName || "הרכיב") + " שוכפל. החיבורים לא הועתקו." +
        (gridMessage ? " " + gridMessage : "");
      persistNow();
      refreshComponentManager();
    }
    controlDock.querySelector("#duplicate-selected-component")
      .addEventListener("click", duplicateSelectedComponent);
    function closeRadialMenu() {
      if (radialMenu) radialMenu.hidden = true;
      if (!dragState) window.__simulationComponentDragging = false;
    }
    function radialAction(action) {
      closeRadialMenu();
      if (!selected) return;
      if (action === "duplicate") {
        duplicateSelectedComponent();
      } else if (action === "isolation") {
        if (touchOptions.isolation) setIsolation(!isolationOn);
        else dockStatus.textContent = "מצב בידוד כבוי באפשרויות המגע.";
      } else if (action === "delete") {
        deleteSelectedComponent();
      }
    }
    function buildRadialMenu() {
      radialMenu = document.createElement("div");
      radialMenu.id = "radial-menu";
      radialMenu.dir = "rtl";
      radialMenu.hidden = true;
      radialMenu.setAttribute("aria-label", "תפריט פעולות מהיר");
      [["duplicate", "שכפל"], ["isolation", "בידוד"],
       ["delete", "מחק"]].forEach(function (item) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = item[1];
        button.setAttribute("data-radial-action", item[0]);
        button.addEventListener("click", function () {
          // Ignore the click produced by lifting the long-press finger.
          if (Date.now() - radialOpenedAt < 500) return;
          radialAction(item[0]);
        });
        radialMenu.appendChild(button);
      });
      workspace.appendChild(radialMenu);
      document.addEventListener("pointerdown", function (event) {
        if (!radialMenu || radialMenu.hidden) return;
        if (radialMenu.contains(event.target)) return;
        closeRadialMenu();
        event.preventDefault();
        event.stopPropagation();
      }, true);
    }
    buildRadialMenu();
    function openRadialMenu(clientX, clientY) {
      if (!selected || !radialMenu || !touchOptions.radial) return;
      const rect = workspace.getBoundingClientRect();
      const x = THREE.MathUtils.clamp(clientX - rect.left, 88, Math.max(88, rect.width - 88));
      const y = THREE.MathUtils.clamp(clientY - rect.top, 88, Math.max(88, rect.height - 88));
      radialMenu.style.left = x + "px";
      radialMenu.style.top = y + "px";
      radialMenu.hidden = false;
      radialOpenedAt = Date.now();
      window.__simulationComponentDragging = true;
      dockStatus.textContent = "תפריט מהיר: בחר פעולה, או גע מחוץ לתפריט כדי לסגור.";
    }
    function cancelLongPress() {
      if (longPressTimer) window.clearTimeout(longPressTimer);
      longPressTimer = null;
      longPressStart = null;
    }
    canvas.addEventListener("pointerdown", function (event) {
      if (window.__simulationBuilderOpen) return;
      activeCanvasPointers.add(event.pointerId);
      if (activeCanvasPointers.size > 1) { cancelLongPress(); return; }
      if (!selected || !touchOptions.radial || (event.button !== undefined && event.button !== 0)) return;
      if (dragState && dragState.mode !== "freeMove") return;
      const targets = [];
      selected.traverse(function (node) { if (node.isMesh) targets.push(node); });
      if (!makeRay(event).intersectObjects(targets, false).length) return;
      longPressStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      longPressTimer = window.setTimeout(function () {
        const start = longPressStart;
        cancelLongPress();
        if (!start || !selected) return;
        if (dragState && dragState.mode !== "freeMove") return;
        if (dragState) {
          dragState.groupTransforms.forEach(function (item) {
            item.object.position.copy(item.position);
            item.object.updateMatrixWorld(true);
          });
          enforceMoveOnlyLock(dragState.moveOnlyLock);
          dragState = null;
        }
        openRadialMenu(start.x, start.y);
      }, 500);
    }, true);
    canvas.addEventListener("pointermove", function (event) {
      if (!longPressStart || event.pointerId !== longPressStart.pointerId) return;
      if (Math.hypot(event.clientX - longPressStart.x, event.clientY - longPressStart.y) > 10) {
        cancelLongPress();
      }
    }, true);
    ["pointerup", "pointercancel"].forEach(function (type) {
      canvas.addEventListener(type, function (event) {
        activeCanvasPointers.delete(event.pointerId);
        if (longPressStart && event.pointerId === longPressStart.pointerId) cancelLongPress();
      }, true);
    });

    // ---- Touch options 2-5: selectable test toggles, immediate effect ----
    const touchOptionLabels = {
      sliders: "2 · מחווני זווית/אורך/קוטר",
      radial: "4 · תפריט רדיאלי בלחיצה ארוכה",
      isolation: "5 · מצב בידוד"
    };
    function syncTouchOptionButtons() {
      touchOptionButtons.forEach(function (button) {
        const key = button.getAttribute("data-touch-option");
        const on = !!touchOptions[key];
        button.setAttribute("aria-pressed", String(on));
        const state = button.querySelector(".touch-option-state");
        if (state) state.textContent = on ? "פעיל" : "כבוי";
      });
    }
    function applyTouchOption(key) {
      const on = !!touchOptions[key];
      if (key === "sliders") {
        syncPipeControls();
      } else if (key === "radial") {
        if (!on) { cancelLongPress(); closeRadialMenu(); }
      } else if (key === "isolation") {
        if (!on && isolationOn) setIsolation(false);
        isolationToggle.hidden = !on;
        if (selected) updateGizmo();
      }
      syncTouchOptionButtons();
      dockStatus.textContent = "אפשרות " + touchOptionLabels[key] + (on ? " הופעלה." : " כובתה.") +
        " הבחירה נשמרה במכשיר.";
    }
    touchOptionButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        const key = button.getAttribute("data-touch-option");
        if (!Object.prototype.hasOwnProperty.call(touchOptions, key)) return;
        touchOptions[key] = !touchOptions[key];
        saveTouchOptions();
        applyTouchOption(key);
      });
    });
    isolationToggle.hidden = !touchOptions.isolation;
    syncTouchOptionButtons();

    function disposeGizmo() {
      if (alignmentBadge) {
        alignmentBadge.hidden = true;
        alignmentBadgeText = "";
      }
      [alignmentGuide, alignmentAlignedLine].forEach(function (line) {
        if (!line) return;
        sceneApi.scene.remove(line);
        line.geometry.dispose();
        line.material.dispose();
      });
      alignmentGuide = null;
      alignmentAlignedLine = null;
      if (centerlineGuide) {
        sceneApi.scene.remove(centerlineGuide);
        centerlineGuide.geometry.dispose();
        centerlineGuide.material.dispose();
        centerlineGuide = null;
      }
      if (bodyDragProxy) {
        sceneApi.scene.remove(bodyDragProxy);
        bodyDragProxy.geometry.dispose();
        bodyDragProxy.material.dispose();
        bodyDragProxy = null;
      }
      if (selectedGhost) {
        sceneApi.scene.remove(selectedGhost);
        // Ghost clones share the component geometry: dispose only materials.
        selectedGhost.traverse(function (node) {
          if (node.material) node.material.dispose();
        });
        selectedGhost = null;
        selectedGhostEntries = [];
      }
      if (!gizmo) return;
      sceneApi.scene.remove(gizmo);
      gizmo.traverse(function (node) {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          if (Array.isArray(node.material)) node.material.forEach(function (m) { m.dispose(); });
          else node.material.dispose();
        }
      });
      gizmo = null;
      gizmoHandles.length = 0;
    }
    function getActiveAssemblyObjects() {
      return activeAssemblyId ? getTransformTargets("single") : [];
    }
    function getActiveTransformBounds() {
      const objects = getActiveAssemblyObjects();
      const bounds = new THREE.Box3();
      if (!objects.length) return { bounds: bounds.setFromObject(selected), objects: [selected] };
      bounds.makeEmpty();
      objects.forEach(function (object) {
        object.updateMatrixWorld(true);
        bounds.union(new THREE.Box3().setFromObject(object));
      });
      return { bounds: bounds, objects: objects };
    }
    function updateAssemblyBoundsBox() {
      if (!activeAssemblyId || !selected) {
        if (assemblyBoundsBox) {
          sceneApi.scene.remove(assemblyBoundsBox);
          assemblyBoundsBox.geometry.dispose();
          assemblyBoundsBox.material.dispose();
          assemblyBoundsBox = null;
        }
        return;
      }
      const data = getActiveTransformBounds();
      if (!assemblyBoundsBox) {
        assemblyBoundsBox = new THREE.Box3Helper(data.bounds.clone(), 0xffd166);
        assemblyBoundsBox.material.depthTest = true;
        assemblyBoundsBox.material.transparent = true;
        assemblyBoundsBox.material.opacity = 0.35;
        assemblyBoundsBox.renderOrder = 18;
        sceneApi.scene.add(assemblyBoundsBox);
      } else {
        assemblyBoundsBox.box.copy(data.bounds);
      }
      assemblyBoundsBox.updateMatrixWorld(true);
    }
    // X-ray ghost of the selected component: fragments render only where
    // something in front occludes them (GreaterDepth), so a pipe moved
    // behind the tank stays visible as a faint shape through the tank,
    // while its visible parts look normal. Static, no animation.
    function buildSelectedGhost() {
      if (!selected) return;
      selectedGhost = new THREE.Group();
      selectedGhostEntries = [];
      const ghostMaterial = new THREE.MeshBasicMaterial({
        color: 0xffd166, transparent: true, opacity: 0.28,
        depthTest: true, depthFunc: THREE.GreaterDepth, depthWrite: false
      });
      selected.traverse(function (node) {
        if (!node.isMesh || node.isInstancedMesh || !node.geometry) return;
        const clone = new THREE.Mesh(node.geometry, ghostMaterial);
        clone.matrixAutoUpdate = false;
        clone.renderOrder = 22;
        clone.userData = { selectedGhost: true };
        selectedGhost.add(clone);
        selectedGhostEntries.push({ source: node, clone: clone });
      });
      sceneApi.scene.add(selectedGhost);
      updateSelectedGhost();
    }
    function updateSelectedGhost() {
      if (!selectedGhost || !selected) return;
      selected.updateMatrixWorld(true);
      selectedGhostEntries.forEach(function (entry) {
        entry.clone.matrix.copy(entry.source.matrixWorld);
        entry.clone.matrixWorldNeedsUpdate = true;
      });
    }
    function updateBodyDragProxy() {
      if (!bodyDragProxy || !selected) return;
      selected.updateMatrixWorld(true);
      const inverse = new THREE.Matrix4().copy(selected.matrixWorld).invert();
      const local = new THREE.Box3();
      local.makeEmpty();
      selected.traverse(function (node) {
        if (!node.isMesh || node.isInstancedMesh || !node.geometry) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const bb = node.geometry.boundingBox;
        if (!bb) return;
        [bb.min.x, bb.max.x].forEach(function (x) {
          [bb.min.y, bb.max.y].forEach(function (y) {
            [bb.min.z, bb.max.z].forEach(function (z) {
              local.expandByPoint(new THREE.Vector3(x, y, z)
                .applyMatrix4(node.matrixWorld).applyMatrix4(inverse));
            });
          });
        });
      });
      if (local.isEmpty()) { bodyDragProxy.visible = false; return; }
      const center = local.getCenter(new THREE.Vector3());
      const size = local.getSize(new THREE.Vector3());
      const worldCenter = center.clone().applyMatrix4(selected.matrixWorld);
      const rect = canvas.getBoundingClientRect();
      const distance = sceneApi.camera.position.distanceTo(worldCenter);
      const worldPerPixel = (2 * Math.tan(THREE.MathUtils.degToRad(sceneApi.camera.fov / 2)) * distance) /
        Math.max(1, rect.height);
      const pad = 34 * worldPerPixel;
      bodyDragProxy.position.copy(worldCenter);
      selected.getWorldQuaternion(bodyDragProxy.quaternion);
      bodyDragProxy.scale.set(
        Math.abs(size.x * selected.scale.x) + 2 * pad,
        Math.abs(size.y * selected.scale.y) + 2 * pad,
        Math.abs(size.z * selected.scale.z) + 2 * pad);
      bodyDragProxy.visible = true;
    }
    function updateCenterlineGuide() {
      if (!centerlineGuide || !selected) return;
      const points = centerlineGuidePoints(selected, THREE);
      centerlineGuide.geometry.dispose();
      centerlineGuide.geometry = new THREE.BufferGeometry()
        .setFromPoints(points);
      centerlineGuide.visible = points.length > 0;
    }
    // Read-only alignment feedback: thin static floor lines through the
    // selected centre along grid X/Z, a green centre-to-centre segment
    // when another component shares the line (within 2 cm), and the
    // fixed badge text. This function only reads positions/angle; it
    // never writes position, quaternion or scale, and there is no snap.
    function updateAlignmentIndicator() {
      if (!selected || !alignmentGuide || !alignmentAlignedLine) return;
      const closure = new Set(boundsClosure([selected]));
      const others = getSceneComponents()
        .filter(function (object) { return object !== selected && !closure.has(object); })
        .map(function (object) {
          return {
            name: object.userData.displayName || "רכיב",
            x: object.position.x,
            z: object.position.z
          };
        });
      const state = alignmentIndicatorState(
        { x: selected.position.x, z: selected.position.z },
        others,
        selectedYawDegrees());
      const y = 0.02;
      const cx = selected.position.x;
      const cz = selected.position.z;
      alignmentGuide.geometry.dispose();
      alignmentGuide.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-GRID_HALF_SIZE, y, cz),
        new THREE.Vector3(GRID_HALF_SIZE, y, cz),
        new THREE.Vector3(cx, y, -GRID_HALF_SIZE),
        new THREE.Vector3(cx, y, GRID_HALF_SIZE)
      ]);
      alignmentGuide.visible = true;
      if (state.line && state.line.aligned) {
        alignmentAlignedLine.geometry.dispose();
        alignmentAlignedLine.geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(cx, y + 0.01, cz),
          new THREE.Vector3(state.line.x, y + 0.01, state.line.z)
        ]);
        alignmentAlignedLine.visible = true;
      } else {
        alignmentAlignedLine.visible = false;
      }
      if (alignmentBadge) {
        alignmentBadge.hidden = false;
        alignmentBadge.classList.toggle("is-aligned",
          !!(state.line && state.line.aligned));
        alignmentBadge.classList.toggle("is-grid-straight",
          state.angle.straightWithGrid);
        if (alignmentBadgeText !== state.text) {
          alignmentBadgeText = state.text;
          alignmentBadge.textContent = state.text;
        }
      }
    }
    function updateGizmo() {
      // No RGB axis gizmo and no pipe-end handles: touch on the component
      // only translates it (body drag); rotation, angle and scaling live
      // in the dock. Only the body-drag proxy, outlines and the subtle
      // static centreline guide update here.
      if (!selected) return;
      updateBodyDragProxy();
      updateCenterlineGuide();
      updateAlignmentIndicator();
      updateSelectedGhost();
      if (selectionBox) selectionBox.visible = !activeAssemblyId;
      updateAssemblyBoundsBox();
    }
    function buildGizmo() {
      disposeGizmo();
      if (!selected) return;
      // Empty group kept for dispose/update compatibility. The red/green/
      // blue rings, axis lines, move spheres and scale cubes were removed
      // at the user's request: they hid the component and stole touches.
      gizmo = new THREE.Group();
      sceneApi.scene.add(gizmo);
      bodyDragProxy = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false })
      );
      bodyDragProxy.renderOrder = 18;
      bodyDragProxy.userData = { bodyDragProxy: true };
      sceneApi.scene.add(bodyDragProxy);
      // One thin straight centreline through each port of the selected
      // component, so the connection line/height is visible before
      // connecting. Static (Reduce Motion safe), never raycast, hidden
      // on deselect via disposeGizmo.
      centerlineGuide = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({
          color: 0x9fd8ff, transparent: true, opacity: 0.55,
          depthTest: false
        }));
      centerlineGuide.renderOrder = 20;
      centerlineGuide.raycast = function () {};
      centerlineGuide.userData = { centerlineGuide: true };
      sceneApi.scene.add(centerlineGuide);
      // Alignment feedback lines (read-only, static, never raycast):
      // pale blue cross through the selected centre along grid X/Z on
      // the floor, plus a green centre-to-centre segment when another
      // component is on the same line. No snap, no auto-arrange.
      alignmentGuide = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({
          color: 0x6fb7ff, transparent: true, opacity: 0.35,
          depthTest: true
        }));
      alignmentGuide.renderOrder = 19;
      alignmentGuide.raycast = function () {};
      alignmentGuide.userData = { alignmentGuide: true };
      sceneApi.scene.add(alignmentGuide);
      alignmentAlignedLine = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({
          color: 0x35e07a, transparent: true, opacity: 0.95,
          depthTest: false
        }));
      alignmentAlignedLine.renderOrder = 21;
      alignmentAlignedLine.raycast = function () {};
      alignmentAlignedLine.userData = { alignmentAlignedLine: true };
      alignmentAlignedLine.visible = false;
      sceneApi.scene.add(alignmentAlignedLine);
      buildSelectedGhost();
      updateGizmo();
    }
    function updateDimensionReadout() {
      if (!selected || !selected.userData.baseDimensions) return;
      // Never rewrite a missing component's preserved dimensions.
      if (selected.userData.missingComponent) return;
      const base = selected.userData.baseDimensions;
      const dims = selected.userData.dimensions || {};
      const scale = selected.scale;
      Object.keys(base).forEach(function (key) {
        if (key === "unit") return;
        let factor = 1;
        if (key === "height") factor = scale.y;
        else if (key === "width") factor = scale.z;
        else if (key === "diameter" || key === "nominalDiameter") factor = Math.max(scale.y, scale.z);
        else if (key === "length") factor = scale.x;
        dims[key] = Number((base[key] * factor).toFixed(3));
      });
      selected.userData.dimensions = dims;
    }
    function makeRay(event) {
      const rect = canvas.getBoundingClientRect();
      const point = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(point, sceneApi.camera);
      return ray;
    }

    function finalizeSnapping() {
      // Translation only: leave the component exactly where it was
      // dropped. Register a connection only if the flanges already meet
      // exactly face-to-face; otherwise the user aligns angle/size in
      // the menu and connects from the connections tab.
      enforceFloorClearance(selected);
      const exactMessage = registerExactFaceConnection();
      if (exactMessage) return exactMessage;
      if (hasExternalComponentCollision(selected, null)) {
        return "הרכיב נשאר במקום ששוחרר. שים לב: הוא חופף רכיב אחר — הזז אותו מעט, או יישר זווית וגודל בתפריט וחבר מלשונית החיבורים.";
      }
      return "הרכיב נשאר במקום ששוחרר. גרירה מזיזה בלבד; ליישור זווית וגודל וחיבור השתמש בתפריט.";
    }

    // All components under a screen point, front to back. Used so a pipe
    // hidden behind the tank can still be selected: repeated taps on the
    // same spot cycle through the stack.
    function componentsAtPoint(event) {
      const targets = [];
      sceneApi.scene.traverse(function (node) {
        if (node.isMesh && node.userData.parentComponent) targets.push(node);
      });
      const ordered = [];
      makeRay(event).intersectObjects(targets, false).forEach(function (hit) {
        const object = hit.object.userData.parentComponent;
        if (!ordered.includes(object)) ordered.push(object);
      });
      return ordered;
    }
    function selectionTapHint(candidates) {
      if (candidates.length > 1) {
        dockStatus.textContent = "יש רכיב נוסף מאחור באותו מקום — לחץ שוב באותו מקום לבחירת הרכיב שמאחור.";
      }
    }
    function rememberSelectionTap(event, candidates) {
      lastSelectionTap = {
        x: event.clientX, y: event.clientY, time: Date.now(),
        ids: candidates.map(function (o) { return String(o.userData.componentId); })
      };
    }
    // Cycle to the next component behind the currently selected one at
    // this point. Returns true when selection changed.
    function cycleSelectionAtPoint(event) {
      const candidates = componentsAtPoint(event);
      if (!candidates.length || !selected) return false;
      const index = candidates.indexOf(selected);
      // Tap landed on the padded body proxy but not the mesh itself:
      // the front component under the finger is the intended selection.
      if (index < 0) {
        selectObject(candidates[0]);
        rememberSelectionTap(event, candidates);
        selectionTapHint(candidates);
        return true;
      }
      if (candidates.length < 2) return false;
      const next = candidates[(index + 1) % candidates.length];
      selectObject(next);
      rememberSelectionTap(event, candidates);
      selectionTapHint(candidates);
      return true;
    }

    function selectedScreenEdgeHit(event) {
      if (!selected) return false;
      selected.updateMatrixWorld(true);
      sceneApi.camera.updateMatrixWorld(true);
      const rect = canvas.getBoundingClientRect();
      const cameraDirection = sceneApi.camera.getWorldDirection(new THREE.Vector3());
      const points = [];
      selected.traverse(function (node) {
        if (!node.isMesh || !node.visible || !node.geometry) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const bb = node.geometry.boundingBox;
        if (!bb || bb.isEmpty()) return;
        [bb.min.x, bb.max.x].forEach(function (x) {
          [bb.min.y, bb.max.y].forEach(function (y) {
            [bb.min.z, bb.max.z].forEach(function (z) {
              const world = new THREE.Vector3(x, y, z).applyMatrix4(node.matrixWorld);
              if (world.clone().sub(sceneApi.camera.position).dot(cameraDirection) <= 0) return;
              const projected = world.project(sceneApi.camera);
              if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return;
              points.push({
                x: rect.left + (projected.x + 1) / 2 * rect.width,
                y: rect.top + (1 - projected.y) / 2 * rect.height
              });
            });
          });
        });
      });
      return screenPointNearHull(
        { x: event.clientX, y: event.clientY }, points, MOVE_ONLY_EDGE_MARGIN_PX);
    }
    function refreshLockedJointRelativeMatrices(lock) {
      if (!assemblyModel || !lock || !lock.length) return;
      const byComponentId = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      const nodeById = new Map(assemblyModel.getNodes().map(function (node) {
        return [node.id, node];
      }));
      assemblyModel.getJoints().forEach(function (joint) {
        if (joint.type !== "fixed" || !joint.properties ||
            joint.properties.solver !== "fixed-rigid-v1") return;
        const nodeA = nodeById.get(joint.a), nodeB = nodeById.get(joint.b);
        const objectA = nodeA && byComponentId.get(String(nodeA.componentId));
        const objectB = nodeB && byComponentId.get(String(nodeB.componentId));
        if (!objectA || !objectB || !moveOnlyLockHas(lock, objectB)) return;
        sceneApi.scene.updateMatrixWorld(true);
        const relative = new THREE.Matrix4().copy(objectA.matrixWorld)
          .invert().multiply(objectB.matrixWorld);
        assemblyModel.updateJoint(joint.id, {
          properties: Object.assign({}, joint.properties, {
            relativeMatrix: relative.toArray()
          })
        });
      });
    }
    function onTransformDown(event) {
      if (window.__simulationBuilderOpen) return;
      if (event.button !== undefined && event.button !== 0) return;
      if (dragState) return; // a second finger never rewrites the active drag
      const ray = makeRay(event);
      // Occlusion-proof grab: the selected component's body proxy is
      // raycast first (capture phase), so dragging its screen position
      // works even with the tank in front of it. The 36 px screen hull
      // claims its edge/margin before the camera can orbit.
      let selectedHit = false;
      if (selected) {
        updateBodyDragProxy(); // current camera distance, not a stale pad
        const bodyTargets = [];
        selected.traverse(function (node) { if (node.isMesh) bodyTargets.push(node); });
        selectedHit = !!((bodyDragProxy && bodyDragProxy.visible &&
            ray.intersectObject(bodyDragProxy, false)[0]) ||
          ray.intersectObjects(bodyTargets, false)[0] ||
          selectedScreenEdgeHit(event));
      }
      // Touching a different, unselected component selects it and starts
      // the drag in the same gesture. Before v41 only the already
      // selected component could be dragged; touching another one orbited
      // the camera instead, so it appeared to escape from the finger.
      let selectionChangedOnDown = false;
      if (!selectedHit) {
        const candidates = componentsAtPoint(event);
        if (!candidates.length) return; // empty scene: camera orbit
        if (candidates[0] !== selected) {
          selectObject(candidates[0]);
          selectionChangedOnDown = true;
        }
      }
      if (!selected) return;
      // A connected assembly always moves as one unit, even when the
      // movement scope is "single": dragging one member must not tear
      // flange faces apart while the connection stays registered.
      const movementTargets = boundsClosure(getTransformTargets(movementScope));
      const selectedBounds = new THREE.Box3().setFromObject(selected);
      const selectedCenter = selectedBounds.isEmpty()
        ? selected.position.clone()
        : selectedBounds.getCenter(new THREE.Vector3());
      const rect = canvas.getBoundingClientRect();
      const distance = Math.max(0.1,
        sceneApi.camera.position.distanceTo(selectedCenter));
      const metersPerPixel = 2 *
        Math.tan(THREE.MathUtils.degToRad(sceneApi.camera.fov / 2)) *
        distance / Math.max(1, rect.height);
      dragState = {
        pointerId: event.pointerId, mode: "freeMove",
        startClient: { x: event.clientX, y: event.clientY },
        // Relative mapping captured once: no plane intersection, no grab
        // offset, and no movement at all on pointerdown.
        dragBasis: stableDragBasis(sceneApi.camera, THREE),
        metersPerPixel: metersPerPixel,
        selectionChangedOnDown: selectionChangedOnDown,
        startPosition: selected.position.clone(),
        groupTransforms: movementTargets.map(function (object) {
          return { object: object, position: object.position.clone() };
        }),
        // Lock the dragged group plus its whole connected closure:
        // scale/quaternion (component and flange) cannot change.
        moveOnlyLock: captureMoveOnlyLock(boundsClosure(movementTargets)),
        startBounds: null
      };
      dragState.startBounds = gridFootprintBounds(
        dragState.groupTransforms.map(function (item) { return item.object; }), THREE);
      dragState.initialTransform = captureComponentTransform(selected);
      window.__simulationComponentDragging = true;
      pointerStart = null;
      try { canvas.setPointerCapture(event.pointerId); } catch (error) {}
      event.preventDefault();
      event.stopPropagation();
    }
    function onTransformMove(event) {
      if (!dragState || dragState.pointerId !== event.pointerId || !selected) return;
      enforceMoveOnlyLock(dragState.moveOnlyLock);
      if (dragState.mode === "freeMove") {
        const mapped = stableDragDelta(dragState.startClient,
          { x: event.clientX, y: event.clientY },
          dragState.dragBasis, dragState.metersPerPixel);
        const desiredDelta = new THREE.Vector3(mapped.x, 0, mapped.z);
        // Bounds guard, live: clamp the total delta per axis against the
        // group's full footprint at drag start, so the component stops
        // at the grid edge and slides along it, never escaping. Because
        // the delta is recomputed from the start point, reversing the
        // finger at the edge responds immediately (no dead travel).
        const clamped = gridClampDelta(dragState.startBounds, desiredDelta, GRID_HALF);
        const delta = new THREE.Vector3(clamped.x, 0, clamped.z);
        // Translation only: positions move, quaternion and scale never
        // change during a manual drag.
        dragState.groupTransforms.forEach(function (item) { item.object.position.copy(item.position).add(delta); });
        keepTransformGroupAboveFloor(dragState.groupTransforms.map(function (item) { return item.object; }));
        if (clamped.hit) {
          gridNotice("הגעת לגבול הגריד — הרכיב נשאר בתוך הגריד.");
        }
      }
      enforceFloorClearance(selected);
      enforceMoveOnlyLock(dragState.moveOnlyLock);
      updateProperties();
      if (selectionBox) selectionBox.update();
      updateGizmo();
      refreshManualDock();
      event.preventDefault();
      event.stopPropagation();
    }
    function onTransformUp(event) {
      if (!dragState || dragState.pointerId !== event.pointerId) return;
      const completedDrag = dragState;
      const completedMode = completedDrag.mode;
      dragState = null;
      // A tap without dragging is selection, not a move: never snap or
      // connect on a plain tap. If another component is stacked behind
      // the selected one at this spot (pipe behind tank), cycle to it.
      const tapMoved = completedDrag.startClient
        ? Math.hypot(event.clientX - completedDrag.startClient.x,
            event.clientY - completedDrag.startClient.y)
        : 99;
      if (tapMoved <= 7) {
        takeGridNotice();
        window.__simulationComponentDragging = false;
        completedDrag.groupTransforms.forEach(function (item) {
          item.object.position.copy(item.position);
          item.object.updateMatrixWorld(true);
        });
        enforceMoveOnlyLock(completedDrag.moveOnlyLock);
        if (completedMode === "freeMove" &&
            !completedDrag.selectionChangedOnDown &&
            cycleSelectionAtPoint(event)) return;
        const candidates = componentsAtPoint(event);
        rememberSelectionTap(event, candidates);
        selectionTapHint(candidates);
        updateProperties();
        refreshManualDock();
        return;
      }
      // Safety net: the dragged group is clamped inside as a unit even
      // if a joint solver moved a partner during the drag.
      enforceMoveOnlyLock(completedDrag.moveOnlyLock);
      const gridClamp = clampObjectsToGrid(
        completedDrag.groupTransforms.map(function (item) { return item.object; }),
        { notify: false });
      if (gridClamp.shifted) {
        gridNotice("הגעת לגבול הגריד — הרכיב נשאר בתוך הגריד.");
      }
      const snapMessage = movementScope === "single" && !activeAssemblyId && !isComponentConnected(selected)
        ? finalizeSnapping()
        : "ההזזה הסתיימה. הקשרים הקיימים נשמרו.";
      enforceFloorClearance(selected);
      enforceMoveOnlyLock(completedDrag.moveOnlyLock);
      refreshLockedJointRelativeMatrices(completedDrag.moveOnlyLock);
      enforceMoveOnlyLock(completedDrag.moveOnlyLock);
      window.__simulationComponentDragging = false;
      const gridMessage = takeGridNotice();
      dockStatus.textContent = gridMessage
        ? snapMessage + " " + gridMessage : snapMessage;
      updateProperties();
      refreshManualDock();
      scheduleSave();
    }
    canvas.addEventListener("pointerdown", onTransformDown, true);
    canvas.addEventListener("pointermove", onTransformMove, true);
    canvas.addEventListener("pointerup", onTransformUp, true);
    canvas.addEventListener("pointercancel", onTransformUp, true);

    function showLibrary(show) {
      if (show) {
        manager.hidden = true;
        assemblyPanel.hidden = true;
      }
      panel.hidden = !show;
      if (componentsButton) componentsButton.setAttribute("aria-pressed", String(show));
    }
    function showProperties(show) { properties.hidden = true; }
    function updateProperties() {
      if (!selected) return;
      nameLabel.textContent = selected.userData.displayName || "רכיב";
      deleteButton.textContent = "מחק " + (selected.userData.displayName || "רכיב");
      properties.querySelector('[data-position="x"]').value = selected.position.x.toFixed(2);
      properties.querySelector('[data-position="y"]').value = selected.position.y.toFixed(2);
      properties.querySelector('[data-position="z"]').value = selected.position.z.toFixed(2);
      updateDimensionReadout();
      const dims = selected.userData.dimensions || {};
      const dimensionBox = properties.querySelector("#component-dimensions");
      dimensionBox.innerHTML = "";
      Object.keys(dims).filter(function (key) {
        return key !== "unit" && Number.isFinite(dims[key]);
      }).forEach(function (key) {
        const label = document.createElement("label");
        label.textContent = ({ height: "גובה", width: "רוחב", diameter: "קוטר", nominalDiameter: "קוטר נומינלי", length: "אורך" }[key] || key);
        const input = document.createElement("input");
        input.type = "number";
        input.step = "0.01";
        input.min = "0.01";
        input.value = Number(dims[key]).toFixed(2);
        input.setAttribute("data-dimension", key);
        label.appendChild(input);
        dimensionBox.appendChild(label);
      });
      const detail = Object.keys(dims).filter(function (key) { return key !== "unit"; })
        .map(function (key) { return key + ": " + dims[key] + " " + (dims.unit || ""); }).join(" · ");
      hint.textContent = detail ? "ניתן לערוך מידות כאן." : "ניתן לשנות מיקום.";
    }
    function disposeComponent(object) {
      object.traverse(function (node) {
        if (!node.isMesh) return;
        if (node.geometry) node.geometry.dispose();
        if (Array.isArray(node.material)) {
          node.material.forEach(function (material) { material.dispose(); });
        } else if (node.material) {
          node.material.dispose();
        }
      });
    }

    function deleteSelectedComponent() {
      if (!selected || !selected.userData.componentId) return;
      const object = selected;
      const objectName = object.userData.displayName || "הרכיב";
      if (!window.confirm("האם למחוק את " + objectName + " מהסצנה?")) return;
      selectObject(null);
      resetFlangesForComponent(object.userData.componentId);
      if (window.SimulationConnectors) {
        window.SimulationConnectors.removeComponentConnections(object.userData.componentId);
      }
      sceneApi.scene.remove(object);
      disposeComponent(object);
      status.textContent = objectName + " נמחק מהסצנה.";
      showLibrary(true);
      scheduleSave();
    }

    deleteButton.addEventListener("click", deleteSelectedComponent);

    function getSceneComponents() {
      const items = [];
      sceneApi.scene.traverse(function (object) {
        if (object.userData && object.userData.componentId && object.userData.componentType) items.push(object);
      });
      return items;
    }

    function refreshComponentManager() {
      if (!managerList) return;
      const items = getSceneComponents();
      managerList.innerHTML = "";
      if (!items.length) {
        const empty = document.createElement("p");
        empty.textContent = "אין רכיבים בסצנה כרגע.";
        managerList.appendChild(empty);
      }
      items.forEach(function (object, index) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #344454;border-radius:10px;background:#18232e;";
        const choose = document.createElement("button");
        choose.type = "button";
        choose.textContent = (index + 1) + ". " + (object.userData.displayName || "רכיב");
        choose.style.cssText = "flex:1;min-width:0;padding:10px;text-align:right;border:0;border-radius:8px;background:#263747;color:#fff;";
        choose.addEventListener("click", function () {
          activeAssemblyId = null;
          selectObject(object);
          manager.hidden = true;
          managerStatus.textContent = "הרכיב נבחר בסצנה.";
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "מחק";
        remove.setAttribute("aria-label", "מחק " + (object.userData.displayName || "רכיב"));
        remove.style.cssText = "padding:10px;border:1px solid #a94444;border-radius:8px;background:#4b2025;color:white;";
        remove.addEventListener("click", function () {
          if (!window.confirm("למחוק את " + (object.userData.displayName || "הרכיב") + "?")) return;
          if (selected === object) selectObject(null);
          resetFlangesForComponent(object.userData.componentId);
          if (window.SimulationConnectors) {
            window.SimulationConnectors.removeComponentConnections(object.userData.componentId);
          }
          sceneApi.scene.remove(object);
          disposeComponent(object);
          scheduleSave();
          refreshComponentManager();
          managerStatus.textContent = "הרכיב נמחק.";
        });
        row.appendChild(choose);
        row.appendChild(remove);
        managerList.appendChild(row);
      });
      managerStatus.textContent = items.length + " רכיבים בסצנה.";
    }

    function refreshAssemblyManager() {
      if (!assemblyTree || !assemblyModel) return;
      syncAssemblyWithScene();
      const nodes = assemblyModel.getNodes();
      const componentObjects = new Map(getSceneComponents().map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      const nodesByParent = new Map();
      nodes.forEach(function (node) {
        const key = node.parentId || "";
        if (!nodesByParent.has(key)) nodesByParent.set(key, []);
        nodesByParent.get(key).push(node);
      });
      assemblyTree.innerHTML = "";
      function renderBranch(parentId, depth) {
        (nodesByParent.get(parentId || "") || []).forEach(function (node) {
          const row = document.createElement("div");
          row.style.cssText = "display:flex;align-items:center;gap:7px;padding:8px;border:1px solid #344454;border-radius:10px;background:" + (node.type === "assembly" ? "#202f40" : "#17232f") + ";margin-right:" + Math.min(depth * 14, 42) + "px;";
          if (node.type === "assembly") {
            const selectGroup = document.createElement("button");
            selectGroup.type = "button";
            selectGroup.textContent = (activeAssemblyId === node.id ? "✓ " : "▣ ") + node.name;
            selectGroup.style.cssText = "flex:1;min-width:0;padding:7px;text-align:right;border:0;border-radius:7px;background:transparent;color:#fff;font-weight:700;";
            selectGroup.addEventListener("click", function () {
              const descendants = [];
              const pending = [node.id];
              while (pending.length) {
                const parentId = pending.shift();
                assemblyModel.getNodes().filter(function (child) { return child.parentId === parentId; }).forEach(function (child) {
                  if (child.componentId) descendants.push(child);
                  else pending.push(child.id);
                });
              }
              const representative = descendants.map(function (child) { return componentObjects.get(child.componentId); }).find(Boolean);
              if (!representative) {
                assemblyStatus.textContent = "בתת־המכלול אין כרגע רכיבים זמינים בסצנה.";
                return;
              }
              activeAssemblyId = node.id;
              selectObject(representative);
              activeAssemblyId = node.id;
              assemblyStatus.textContent = "נבחר המכלול " + node.name + ". הזזה וסיבוב יחולו על כל " + descendants.length + " הרכיבים שבתוכו. גרור טבעת צבעונית לסיבוב סביב הציר המתאים.";
              refreshAssemblyManager();
            });
            row.appendChild(selectGroup);
            const dismantle = document.createElement("button");
            dismantle.type = "button";
            dismantle.textContent = "פירוק קבוצה";
            dismantle.style.cssText = "padding:7px;border:1px solid #8a7046;border-radius:8px;background:#3b3020;color:#fff;";
            dismantle.addEventListener("click", function () {
              if (activeAssemblyId === node.id) activeAssemblyId = null;
              const children = assemblyModel.getNodes().filter(function (child) { return child.parentId === node.id; });
              children.forEach(function (child) { assemblyModel.reparent(child.id, node.parentId || null); });
              assemblyModel.removeNode(node.id);
              scheduleSave();
              refreshAssemblyManager();
              assemblyStatus.textContent = "תת־המכלול פורק; הרכיבים נשארו בסצנה.";
            });
            row.appendChild(dismantle);
          } else if (node.componentId) {
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.dataset.componentId = String(node.componentId);
            checkbox.checked = checkedAssemblyComponents.has(node.componentId);
            checkbox.setAttribute("aria-label", "סמן " + node.name);
            function syncCheckedAssemblyComponents() {
              checkedAssemblyComponents.clear();
              assemblyTree.querySelectorAll('input[type="checkbox"][data-component-id]:checked').forEach(function (input) {
                checkedAssemblyComponents.add(input.dataset.componentId);
              });
              createAssemblyGroupButton.disabled = checkedAssemblyComponents.size < 2;
              createAssemblyGroupButton.textContent = checkedAssemblyComponents.size < 2 ?
                "סמן שני רכיבים כדי ליצור תת־מכלול" :
                "צור תת־מכלול (" + checkedAssemblyComponents.size + " רכיבים מסומנים)";
              assemblyStatus.textContent = checkedAssemblyComponents.size +
                " רכיבים מסומנים. ניתן ליצור מהם תת־מכלול.";
            }
            checkbox.addEventListener("click", syncCheckedAssemblyComponents);
            checkbox.addEventListener("change", syncCheckedAssemblyComponents);
            const choose = document.createElement("button");
            choose.type = "button";
            choose.textContent = node.name;
            choose.style.cssText = "flex:1;min-width:0;padding:7px;text-align:right;border:0;border-radius:7px;background:transparent;color:#fff;";
            choose.addEventListener("click", function () {
              const object = componentObjects.get(node.componentId);
              if (object) {
                activeAssemblyId = null;
                selectObject(object);
                assemblyStatus.textContent = "נבחר רכיב בודד. פעולות שינוי יחולו עליו בהתאם להיקף שנבחר.";
                refreshAssemblyManager();
              }
            });
            row.appendChild(checkbox);
            row.appendChild(choose);
          } else {
            const label = document.createElement("span");
            label.textContent = node.name;
            row.appendChild(label);
          }
          assemblyTree.appendChild(row);
          renderBranch(node.id, depth + 1);
        });
      }
      renderBranch(null, 0);
      if (!nodes.length) {
        const empty = document.createElement("p");
        empty.textContent = "עדיין אין רכיבים במבנה. הוסף רכיבים דרך ספריית הרכיבים.";
        assemblyTree.appendChild(empty);
      }
      createAssemblyGroupButton.disabled = checkedAssemblyComponents.size < 2;
      assemblyStatus.textContent = nodes.length + " פריטים במבנה; " +
        nodes.filter(function (node) { return node.type === "assembly"; }).length + " תתי־מכלולים.";
    }

    openAssemblyButton.addEventListener("click", function () {
      showLibrary(false);
      manager.hidden = true;
      assemblyPanel.hidden = false;
      refreshAssemblyManager();
      refreshJointEditor();
    });
    assemblyPanel.querySelector("#close-assembly-manager").addEventListener("click", function () {
      assemblyPanel.hidden = true;
    });
    function refreshJointEditor() {
      if (!assemblyModel || !jointPartA || !jointPartB || !jointList) return;
      const objects = getSceneComponents();
      [jointPartA, jointPartB].forEach(function (select) {
        const previous = select.value;
        select.innerHTML = '<option value="">בחר רכיב</option>';
        objects.forEach(function (object) {
          const option = document.createElement("option");
          option.value = String(object.userData.componentId);
          option.textContent = (object.userData.displayName || object.userData.componentType) +
            " · " + String(object.userData.componentId).slice(-8);
          select.appendChild(option);
        });
        if (objects.some(function (object) { return String(object.userData.componentId) === previous; })) {
          select.value = previous;
        }
      });
      jointList.innerHTML = "";
      assemblyModel.getJoints().forEach(function (joint) {
        const aNode = assemblyModel.getNode(joint.a);
        const bNode = assemblyModel.getNode(joint.b);
        const aObject = objects.find(function (object) { return aNode && object.userData.componentId === aNode.componentId; });
        const bObject = objects.find(function (object) { return bNode && object.userData.componentId === bNode.componentId; });
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px;border:1px solid #344454;border-radius:8px";
        const label = document.createElement("span");
        label.textContent = (aObject ? aObject.userData.displayName : "רכיב") + " ↔ " +
          (bObject ? bObject.userData.displayName : "רכיב") + " · קשיח";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "הסר";
        remove.addEventListener("click", function () {
          if (!window.confirm("להסיר את המפרק? הרכיבים יישארו במקומם ויוכלו לנוע בנפרד.")) return;
          assemblyModel.removeJoint(joint.id);
          scheduleSave();
          refreshJointEditor();
          assemblyStatus.textContent = "המפרק הוסר.";
        });
        row.appendChild(label);
        row.appendChild(remove);
        jointList.appendChild(row);
      });
    }

    createFixedJointButton.addEventListener("click", function () {
      if (!assemblyModel) return;
      const idA = jointPartA.value, idB = jointPartB.value;
      if (!idA || !idB || idA === idB) {
        assemblyStatus.textContent = "בחר שני רכיבים שונים.";
        return;
      }
      const objects = getSceneComponents();
      const objectA = objects.find(function (object) { return String(object.userData.componentId) === idA; });
      const objectB = objects.find(function (object) { return String(object.userData.componentId) === idB; });
      if (!objectA || !objectB) {
        assemblyStatus.textContent = "אחד הרכיבים כבר אינו קיים בסצנה.";
        refreshJointEditor();
        return;
      }
      const nodeA = assemblyModel.getNodes().find(function (node) { return node.componentId === idA; });
      const nodeB = assemblyModel.getNodes().find(function (node) { return node.componentId === idB; });
      if (!nodeA || !nodeB) {
        assemblyStatus.textContent = "לא ניתן לקשר את הרכיבים למבנה המכלול.";
        return;
      }
      const alreadyJoined = assemblyModel.getJoints().some(function (joint) {
        return joint.type === "fixed" &&
          ((joint.a === nodeA.id && joint.b === nodeB.id) || (joint.a === nodeB.id && joint.b === nodeA.id));
      });
      if (alreadyJoined) {
        assemblyStatus.textContent = "כבר קיים מפרק קשיח בין הרכיבים האלה.";
        return;
      }
      sceneApi.scene.updateMatrixWorld(true);
      const relative = new THREE.Matrix4().copy(objectA.matrixWorld).invert().multiply(objectB.matrixWorld);
      assemblyModel.addJoint({
        name: "מפרק קשיח",
        type: "fixed",
        a: nodeA.id,
        b: nodeB.id,
        anchorA: [0, 0, 0],
        anchorB: [0, 0, 0],
        axis: [0, 1, 0],
        locked: true,
        properties: { solver: "fixed-rigid-v1", relativeMatrix: relative.toArray() }
      });
      scheduleSave();
      refreshJointEditor();
      assemblyStatus.textContent = "המפרק הקשיח נוצר. מעכשיו הרכיב השני יישאר מחובר בתנועה ובסיבוב.";
    });

    createAssemblyGroupButton.addEventListener("click", function () {
      checkedAssemblyComponents.clear();
      assemblyTree.querySelectorAll('input[type="checkbox"][data-component-id]:checked').forEach(function (input) {
        checkedAssemblyComponents.add(input.dataset.componentId);
      });
      if (!assemblyModel) {
        assemblyStatus.textContent = "מודל המכלולים אינו זמין.";
        return;
      }
      const selectedIds = Array.from(checkedAssemblyComponents);
      if (selectedIds.length < 2) {
        assemblyStatus.textContent = "יש לסמן לפחות שני רכיבים.";
        return;
      }
      const liveIds = new Set(getSceneComponents().map(function (object) {
        return String(object.userData.componentId);
      }));
      const validIds = selectedIds.filter(function (id) { return liveIds.has(id); });
      if (validIds.length < 2) {
        assemblyStatus.textContent = "לא נמצאו שני רכיבים תקינים לבחירה.";
        return;
      }
      activeAssemblyId = null;
      const name = assemblyGroupName.value.trim() || "תת־מכלול חדש";
      const groupId = "assembly-group-" + Date.now() + "-" + Math.floor(Math.random() * 100000);
      assemblyModel.addNode({ id: groupId, name: name, type: "assembly", parentId: null });
      validIds.forEach(function (componentId) {
        const node = assemblyModel.getNodes().find(function (item) { return item.componentId === componentId; });
        if (node) assemblyModel.reparent(node.id, groupId);
      });
      checkedAssemblyComponents.clear();
      assemblyGroupName.value = "";
      scheduleSave();
      refreshAssemblyManager();
      assemblyStatus.textContent = "נוצר תת־מכלול: " + name + ". מיקום הרכיבים בסצנה לא השתנה.";
    });

    openManagerButton.addEventListener("click", function () {
      showLibrary(false);
      assemblyPanel.hidden = true;
      manager.hidden = false;
      refreshComponentManager();
    });
    manager.querySelector("#close-component-manager").addEventListener("click", function () {
      manager.hidden = true;
    });
    manager.querySelector("#delete-all-components").addEventListener("click", function () {
      const items = getSceneComponents();
      if (!items.length) {
        managerStatus.textContent = "אין רכיבים למחיקה.";
        return;
      }
      if (!window.confirm("למחוק את כל " + items.length + " הרכיבים מהסצנה? פעולה זו תישמר ולא ניתן לבטל אותה.")) return;
      selectObject(null);
      if (window.SimulationConnectors) window.SimulationConnectors.clearConnections();
      items.forEach(function (object) {
        sceneApi.scene.remove(object);
        disposeComponent(object);
      });
      scheduleSave();
      refreshComponentManager();
      managerStatus.textContent = "כל הרכיבים נמחקו מהסצנה.";
    });

    function selectObject(object) {
      // Any ordinary component selection exits whole-assembly transform mode.
      // Assembly-row selection explicitly restores its assembly id after this call.
      activeAssemblyId = null;
      if (selectionBox) {
        sceneApi.scene.remove(selectionBox);
        selectionBox.geometry.dispose();
        selectionBox.material.dispose();
        selectionBox = null;
      }
      if (assemblyBoundsBox) {
        sceneApi.scene.remove(assemblyBoundsBox);
        assemblyBoundsBox.geometry.dispose();
        assemblyBoundsBox.material.dispose();
        assemblyBoundsBox = null;
      }
      disposeGizmo();
      closeRadialMenu();
      // A new selection brings the bar back after a full X close;
      // deselecting resets the flag (both bar and pill stay hidden).
      if (!object || object !== selected) dockHiddenByUser = false;
      selected = object || null;
      if (typeof sceneApi.setCameraFocusObject === "function") {
        sceneApi.setCameraFocusObject(selected);
      }
      if (!selected) {
        if (isolationOn) setIsolation(false);
        showProperties(false);
        refreshManualDock();
        return;
      }
      if (isolationOn) applyIsolation();
      selected.userData.baseDimensions = Object.assign({}, selected.userData.baseDimensions || selected.userData.dimensions || {});
      buildGizmo();
      selectionBox = new THREE.BoxHelper(selected, 0x75c5ff);
      // Outline stays visible through occluders (e.g. pipe behind tank).
      selectionBox.material.depthTest = false;
      selectionBox.material.transparent = true;
      selectionBox.material.opacity = 0.5;
      selectionBox.renderOrder = 21;
      sceneApi.scene.add(selectionBox);
      updateProperties();
      refreshManualDock();
      if (isComponentConnected(selected)) {
        dockStatus.textContent = "הרכיב מחובר; שינוי גודל יזיז את המחוברים איתו על אותו ציר ישר.";
      }
      showProperties(true);
      refreshComponentManager();
    }

    if (componentsButton) componentsButton.addEventListener("click", function () { showLibrary(true); });
    closeLibrary.addEventListener("click", function () { showLibrary(false); });

    panel.querySelectorAll("[data-component]").forEach(function (button) {
      button.addEventListener("click", function () {
        if (!storageReady) {
          status.textContent = storageFailed
            ? "השמירה המקומית אינה זמינה: " + (storageFailureReason || "סיבת התקלה לא זוהתה") + ". לא ניתן ליצור רכיבים עד לפתרון התקלה."
            : "הפרויקט עדיין נטען. המתן לסיום טעינת השמירה לפני יצירת רכיבים.";
          return;
        }
        const type = button.getAttribute("data-component");
        const object = createComponent(type, window.THREE);
        count += 1;
        const viewTarget = typeof sceneApi.getViewTarget === "function"
          ? sceneApi.getViewTarget()
          : new THREE.Vector3(0, 0, 0);
        const placementIndex = Math.max(0, count - 1);
        const placementOffset = placementIndex === 0 ? 0 : 0.9 + ((placementIndex - 1) % 3) * 0.75;
        object.position.set(
          viewTarget.x + (placementIndex % 2 ? placementOffset : -placementOffset),
          0,
          viewTarget.z + (placementIndex % 2 ? -placementOffset : placementOffset)
        );
        sceneApi.scene.add(object);
        enforceFloorClearance(object);
        // Bounds guard: spawn follows the camera target, which may sit
        // outside the grid; the new component is shifted back inside.
        clampObjectsToGrid([object], {
          centerIfOversize: true,
          message: "הרכיב החדש הוזז לתוך הגריד."
        });
        const gridMessage = takeGridNotice();
        status.textContent = object.userData.displayName + " נוסף למרכז אזור העבודה.";
        selectObject(object);
        showLibrary(false);
        if (typeof sceneApi.focusOn === "function") sceneApi.focusOn(object);
        // Persist newly created components immediately instead of waiting for the debounce.
        status.textContent = gridMessage || "שומר את הפרויקט...";
        if (selected) dockStatus.textContent = gridMessage || "שומר את הפרויקט...";
        persistNow();
        refreshComponentManager();
      });
    });

    function onCanvasPointerDown(event) {
      if (window.__simulationBuilderOpen) return;
      if (dragState) return;
      pointerStart = { x: event.clientX, y: event.clientY };
    }
    function onCanvasPointerUp(event) {
      if (window.__simulationBuilderOpen) { pointerStart = null; return; }
      if (!pointerStart) return;
      const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
      pointerStart = null;
      if (moved > 7 || dragState) return;
      const candidates = componentsAtPoint(event);
      activeAssemblyId = null;
      if (!candidates.length) {
        lastSelectionTap = null;
        selectObject(null);
        return;
      }
      // Repeated tap on the same spot cycles front-to-back through the
      // stack, so a component hidden behind another stays selectable.
      const ids = candidates.map(function (o) { return String(o.userData.componentId); });
      const repeat = lastSelectionTap && selected &&
        Date.now() - lastSelectionTap.time < 3000 &&
        Math.hypot(event.clientX - lastSelectionTap.x, event.clientY - lastSelectionTap.y) < 40 &&
        ids.join("|") === lastSelectionTap.ids.join("|") &&
        candidates.includes(selected);
      const chosen = repeat
        ? candidates[(candidates.indexOf(selected) + 1) % candidates.length]
        : candidates[0];
      selectObject(chosen);
      rememberSelectionTap(event, candidates);
      selectionTapHint(candidates);
    }
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    canvas.addEventListener("pointerup", onCanvasPointerUp);

    properties.querySelectorAll("[data-position]").forEach(function (input) {
      input.addEventListener("change", function () {
        if (!selected) return;
        const axis = input.getAttribute("data-position");
        const value = Number(input.value);
        if (!Number.isFinite(value)) return updateProperties();
        const delta = new THREE.Vector3();
        delta[axis] = value - selected.position[axis];
        moveTransformGroup(getTransformTargets(movementScope), delta);
        const gridMessage = takeGridNotice();
        if (gridMessage) dockStatus.textContent = gridMessage;
        enforceFloorClearance(selected);
        if (selectionBox) selectionBox.update();
        updateGizmo();
        scheduleSave();
      });
    });
    properties.addEventListener("change", function (event) {
      const input = event.target.closest("[data-dimension]");
      if (!input || !selected) return;
      const key = input.getAttribute("data-dimension");
      const value = Number(input.value);
      const base = selected.userData.baseDimensions || {};
      if (!Number.isFinite(value) || value <= 0 || !base[key]) return updateProperties();
      const factor = value / base[key];
      const changed = applyScaleChange(function () {
        if (key === "height") selected.scale.y = factor;
        else if (key === "width") selected.scale.z = factor;
        else if (key === "length") selected.scale.x = factor;
        else if (key === "diameter" || key === "nominalDiameter") {
          selected.scale.y = factor;
          selected.scale.z = factor;
        }
        updateDimensionReadout();
      }, "מידת הרכיב עודכנה; רכיבים מחוברים עקבו ונשארו על אותו ציר ישר.");
      if (!changed) updateProperties();
    });

    function solveFixedJoints() {
      if (!assemblyModel) return;
      const objects = getSceneComponents();
      const byComponentId = new Map(objects.map(function (object) {
        return [String(object.userData.componentId), object];
      }));
      const nodes = assemblyModel.getNodes();
      const nodeById = new Map(nodes.map(function (node) { return [node.id, node]; }));
      const jointObjects = [];
      sceneApi.scene.updateMatrixWorld(true);
      assemblyModel.getJoints().forEach(function (joint) {
        if (joint.type !== "fixed" || !joint.properties ||
            joint.properties.solver !== "fixed-rigid-v1" ||
            !Array.isArray(joint.properties.relativeMatrix) ||
            joint.properties.relativeMatrix.length !== 16) return;
        const nodeA = nodeById.get(joint.a), nodeB = nodeById.get(joint.b);
        const objectA = nodeA && byComponentId.get(String(nodeA.componentId));
        const objectB = nodeB && byComponentId.get(String(nodeB.componentId));
        if (!objectA || !objectB) return;
        objectA.updateMatrixWorld(true);
        const relative = new THREE.Matrix4().fromArray(joint.properties.relativeMatrix);
        const desiredWorld = new THREE.Matrix4().multiplyMatrices(objectA.matrixWorld, relative);
        const solvedPosition = new THREE.Vector3();
        const solvedQuaternion = new THREE.Quaternion();
        const solvedScale = new THREE.Vector3();
        desiredWorld.decompose(solvedPosition, solvedQuaternion, solvedScale);
        objectB.position.copy(solvedPosition);
        // A fixed joint may carry position/orientation, but it must never
        // resize the partner component. During a manual drag its
        // quaternion is locked too; only position may follow.
        if (!dragState || !moveOnlyLockHas(dragState.moveOnlyLock, objectB)) {
          objectB.quaternion.copy(solvedQuaternion);
        }
        objectB.updateMatrixWorld(true);
        jointObjects.push(objectA, objectB);
      });
      // Bounds guard: a solved joint partner can never sit outside the
      // grid; the whole closure shifts as one unit, preserving the
      // relative transform the solver just applied.
      if (jointObjects.length) {
        clampObjectsToGrid(jointObjects, { notify: false });
        takeGridNotice();
      }
    }

    const originalRender = sceneApi.renderer.render.bind(sceneApi.renderer);
    sceneApi.renderer.render = function (scene, camera) {
      // Keep the selected component above the floor before solving its attached parts.
      if (selected) enforceFloorClearance(selected);
      // Apply rigid constraints last so floor correction cannot break a joint.
      solveFixedJoints();
      if (dragState) enforceMoveOnlyLock(dragState.moveOnlyLock);
      if (selectionBox) selectionBox.update();
      if (gizmo) updateGizmo();
      else updateAssemblyBoundsBox();
      return originalRender(scene, camera);
    };

    // Builder hook (v45): the parametric builder module adds a custom
    // part through the exact same spawn path as a library card, so
    // grid bounds, selection, history and saving behave identically.
    window.SimulationComponentsBuilderHook = {
      isReady: function () { return storageReady; },
      failureReason: function () { return storageFailed ? storageFailureReason : ""; },
      addCustom: function (definition) {
        if (!storageReady) return null;
        const object = createComponent("customFlangedSpool", THREE, definition);
        count += 1;
        const viewTarget = typeof sceneApi.getViewTarget === "function"
          ? sceneApi.getViewTarget() : new THREE.Vector3(0, 0, 0);
        object.position.set(viewTarget.x, 0, viewTarget.z);
        sceneApi.scene.add(object);
        enforceFloorClearance(object);
        clampObjectsToGrid([object], {
          centerIfOversize: true,
          message: "הרכיב החדש הוזז לתוך הגריד."
        });
        const gridMessage = takeGridNotice();
        selectObject(object);
        showLibrary(false);
        if (typeof sceneApi.focusOn === "function") sceneApi.focusOn(object);
        dockStatus.textContent = gridMessage ||
          (object.userData.displayName + " נוסף לסצנה. גרור וסדר בעצמך.");
        persistNow();
        refreshComponentManager();
        return object;
      }
    };

    restoreLocalProject().then(function () {
      refreshJointEditor();
      initializeHistory();
    });
  }

  window.SimulationComponents = {
    catalog: CATALOG,
    initialize: initialize,
    // Exposed for Node geometry tests of the real flange connection.
    _flanges: {
      createComponent: createComponent,
      ports: COMPONENT_PORTS,
      odRatio: FLANGE_OD_RATIO,
      thickness: FLANGE_THICKNESS,
      boltCount: FLANGE_BOLT_COUNT,
      groupFor: flangeGroupFor,
      worldState: worldFlangeState,
      matchPair: matchFlangePair,
      reset: resetFlange
    },
    // Exposed for Node tests of the straight-axis alignment.
    _axisAlign: {
      metrics: axisMatchMetrics,
      alignPortToAxis: alignPortToAxis,
      centerlinePoints: centerlineGuidePoints
    },
    // Exposed for Node math tests of the grid bounds guard.
    _moveOnlyLock: {
      edgeMarginPx: MOVE_ONLY_EDGE_MARGIN_PX,
      convexHull: convexHull2D,
      screenPointNearHull: screenPointNearHull,
      flangeOuterDiametersEqual: flangeOuterDiametersEqual,
      capture: captureMoveOnlyLock,
      enforce: enforceMoveOnlyLock,
      has: moveOnlyLockHas
    },
    _angleMenu: {
      normalize360: normalizeDegrees360,
      shortestDelta: shortestAngleDelta,
      format: formatAngleDegrees
    },
    _library: {
      catalog: CATALOG
    },
    _alignment: {
      toleranceM: ALIGNMENT_TOLERANCE_M,
      nearM: ALIGNMENT_NEAR_M,
      state: alignmentIndicatorState
    },
    _stableDrag: {
      deadzonePx: STABLE_DRAG_DEADZONE_PX,
      minVerticalSine: STABLE_DRAG_MIN_VERTICAL_SINE,
      basis: stableDragBasis,
      delta: stableDragDelta
    },
    _missingComponent: {
      isKnownType: isKnownComponentType,
      createPlaceholder: createMissingComponentPlaceholder,
      createComponent: createComponent,
      serialize: serializeComponentObject,
      validateProjectData: validateProjectDataPure,
      preservedPorts: preservedPortsFromSaved
    },
    // Exposed for Node tests of stage 1b engineering attachment/diagnosis.
    _engineering: {
      createBuiltinEngineering: createBuiltinEngineering,
      engineeringPortFor: engineeringPortFor,
      diagnoseComponentConnection: diagnoseComponentConnection,
      attachEngineering: attachEngineering
    },
    _gridBounds: {
      halfSize: GRID_HALF_SIZE,
      footprintBounds: gridFootprintBounds,
      shiftForBounds: gridShiftForBounds,
      clampDelta: gridClampDelta
    }
  };
})();