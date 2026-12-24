/* Parametric custom components (stage 1: flanged spool).
   Pure definition + geometry builder, shared by the scene, the builder
   preview and Node tests. No adapter is ever invented here: a custom
   spool is a real straight pipe with two real flanges, placed and
   connected by the user like every other component. */
(function (root) {
  "use strict";

  const TYPE = "customFlangedSpool";
  const TEMPLATE = "flanged-spool";
  const FLANGE_OD_RATIO = 1.55;
  const FLANGE_THICKNESS = 0.07;
  const FLANGE_BOLT_COUNT = 8;
  // Nominal bore/outside diameter per DN, aligned with the existing
  // library (tank DN200 bore 0.21, pipe/pump/fittings DN250 bore 0.26,
  // valve DN300 bore 0.32) so same-DN parts mate face to face.
  const DN_TABLE = {
    100: { bore: 0.11 },
    150: { bore: 0.16 },
    200: { bore: 0.21 },
    250: { bore: 0.26 },
    300: { bore: 0.32 }
  };
  // Open port architecture: a definition carries an arbitrary ports[]
  // array (practically unlimited, bounded only by device capability).
  // Stage 1's spool template generates two, but geometry, connection
  // and physics all iterate the array - nothing hard-codes "two".
  // Future templates (including a user-built custom adapter, placed by
  // the user like any real fitting - never auto-created) register here.
  const TEMPLATE_REGISTRY = {
    "flanged-spool": { implemented: true, generatesPorts: true },
    "custom-adapter": { implemented: false, planned: true, autoCreate: false }
  };
  const LIMITS = {
    lengthM: { min: 0.3, max: 6 },
    wallThicknessMm: { min: 2, max: 40 }
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function validateParameters(parameters) {
    const p = parameters || {};
    const errors = [];
    const length = Number(p.lengthM);
    const dn = Number(p.nominalDiameter);
    const wall = Number(p.wallThicknessMm);
    if (!Number.isFinite(length) || length < LIMITS.lengthM.min || length > LIMITS.lengthM.max) {
      errors.push("האורך חייב להיות בין " + LIMITS.lengthM.min + " ל־" + LIMITS.lengthM.max + " מטר.");
    }
    if (!DN_TABLE[dn]) {
      errors.push("יש לבחור DN מהרשימה: " + Object.keys(DN_TABLE).join(", ") + ".");
    }
    if (!Number.isFinite(wall) || wall < LIMITS.wallThicknessMm.min || wall > LIMITS.wallThicknessMm.max) {
      errors.push("עובי הדופן חייב להיות בין " + LIMITS.wallThicknessMm.min + " ל־" + LIMITS.wallThicknessMm.max + " מ״מ.");
    }
    if (DN_TABLE[dn] && Number.isFinite(wall) && wall / 1000 * 2 >= DN_TABLE[dn].bore) {
      errors.push("עובי הדופן גדול מדי לקוטר שנבחר.");
    }
    return { valid: errors.length === 0, errors: errors };
  }

  function derived(parameters) {
    const dn = Number(parameters.nominalDiameter);
    const bore = DN_TABLE[dn].bore;
    const length = Number(parameters.lengthM);
    const wallM = Number(parameters.wallThicknessMm) / 1000;
    const flangeOd = bore * FLANGE_OD_RATIO;
    // Flange rim rests on the floor; small DN bolt circles protrude a
    // hair beyond the rim, so lift by that amount too.
    const centerlineY = Math.max(flangeOd / 2, flangeOd * 0.44 + 0.011) + 0.001;
    const innerDiameter = Math.max(0.01, bore - wallM * 2);
    // Approximate steel mass/volume: pipe wall + two flange discs.
    const pipeWallArea = Math.PI / 4 * (bore * bore - innerDiameter * innerDiameter);
    const pipeVolume = pipeWallArea * Math.max(0, length - FLANGE_THICKNESS * 2);
    const flangeVolume = Math.PI / 4 *
      (flangeOd * flangeOd - innerDiameter * innerDiameter) * FLANGE_THICKNESS * 2;
    const steelVolume = pipeVolume + flangeVolume;
    const fluidVolume = Math.PI / 4 * innerDiameter * innerDiameter * length;
    return {
      nominalDiameter: dn,
      boreDiameter: bore,
      outerDiameter: bore,
      innerDiameter: innerDiameter,
      flangeOuterDiameter: flangeOd,
      flangeThickness: FLANGE_THICKNESS,
      centerlineY: centerlineY,
      steelVolumeM3: steelVolume,
      fluidVolumeM3: fluidVolume,
      massKg: steelVolume * 7850
    };
  }

  function validatePort(port) {
    if (!port || typeof port !== "object") return false;
    const vec = function (v) {
      return Array.isArray(v) && v.length === 3 &&
        v.every(function (n) { return Number.isFinite(Number(n)); });
    };
    if (!vec(port.position) || !vec(port.axis)) return false;
    const axisLength = Math.hypot(port.axis[0], port.axis[1], port.axis[2]);
    if (!(axisLength > 0.5 && axisLength < 1.5)) return false;
    if (!DN_TABLE[Number(port.nominalDiameter)]) return false;
    if (typeof port.system !== "string" || !port.system) return false;
    if (typeof port.interfaceType !== "string" || !port.interfaceType) return false;
    return true;
  }
  function sanitizePorts(ports) {
    return ports.map(function (port, index) {
      const dn = Number(port.nominalDiameter);
      const bore = DN_TABLE[dn].bore;
      const axisLength = Math.hypot(port.axis[0], port.axis[1], port.axis[2]) || 1;
      return {
        id: String(port.id || (TYPE + "-fluid-" + index)).slice(0, 120),
        role: String(port.role || (index === 0 ? "inlet" : "outlet")).slice(0, 40),
        system: String(port.system).slice(0, 40),
        interfaceType: String(port.interfaceType).slice(0, 40),
        nominalDiameter: dn,
        sizeVerified: true,
        strictNominal: port.strictNominal !== false,
        gender: ["male", "female", "neutral"].includes(port.gender) ? port.gender : "neutral",
        position: port.position.map(Number),
        axis: port.axis.map(function (n) { return Number(n) / axisLength; }),
        flangeBoreDiameter: bore,
        flangeOuterDiameter: bore * FLANGE_OD_RATIO,
        flangeThickness: FLANGE_THICKNESS,
        engagementDepth: 0,
        visibleInterface: true
      };
    });
  }

  function portsFor(parameters) {
    const d = derived(parameters);
    const half = Number(parameters.lengthM) / 2;
    return [-1, 1].map(function (side, index) {
      return {
        id: TYPE + "-fluid-" + index,
        role: index === 0 ? "inlet" : "outlet",
        system: "fluid",
        interfaceType: "flange",
        nominalDiameter: d.nominalDiameter,
        sizeVerified: true,
        strictNominal: true,
        gender: "neutral",
        position: [side * half, d.centerlineY, 0],
        axis: [side, 0, 0],
        flangeBoreDiameter: d.boreDiameter,
        flangeOuterDiameter: d.flangeOuterDiameter,
        flangeThickness: d.flangeThickness,
        engagementDepth: 0,
        visibleInterface: true
      };
    });
  }

  function createDefinition(input) {
    const data = input || {};
    const parameters = {
      lengthM: Number(data.lengthM),
      nominalDiameter: Number(data.nominalDiameter),
      wallThicknessMm: Number(data.wallThicknessMm)
    };
    const validation = validateParameters(parameters);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    const name = String(data.name || "").trim();
    if (!name) throw new Error("יש לתת שם לרכיב.");
    const now = new Date().toISOString();
    const d = derived(parameters);
    const ports = Array.isArray(data.ports) && data.ports.length &&
        data.ports.every(validatePort)
      ? sanitizePorts(data.ports) : portsFor(parameters);
    return {
      schemaVersion: 1,
      id: String(data.id || ("custom-" + Date.now().toString(36) + "-" +
        Math.random().toString(36).slice(2, 9))),
      name: name.slice(0, 80),
      category: String(data.category || "הרכיבים שלי").trim().slice(0, 60) || "הרכיבים שלי",
      description: String(data.description || "").trim().slice(0, 240),
      version: Number.isFinite(Number(data.version)) && Number(data.version) > 0
        ? Math.floor(Number(data.version)) : 1,
      createdAt: data.createdAt || now,
      updatedAt: now,
      kind: "parametric",
      template: TEMPLATE,
      parameters: parameters,
      ports: ports,
      // Future custom adapters: data structure only in stage 1. An
      // adapter is a real component the user designs and places; the
      // app never creates one automatically to close a gap.
      connectionAdapters: Array.isArray(data.connectionAdapters)
        ? data.connectionAdapters.slice(0, 50) : [],
      futureAdapterSupport: {
        planned: true, template: "custom-adapter", autoCreate: false
      },
      physics: {
        material: "carbon-steel",
        massKg: Math.round(d.massKg * 10) / 10,
        steelVolumeM3: d.steelVolumeM3,
        fluidVolumeM3: d.fluidVolumeM3,
        innerDiameterM: d.innerDiameter,
        inlets: ports.filter(function (port) { return port.role === "inlet"; })
          .map(function (port) { return port.id; }),
        outlets: ports.filter(function (port) { return port.role === "outlet"; })
          .map(function (port) { return port.id; }),
        electrical: null,
        thermal: null,
        motionLimits: null
      }
    };
  }

  function validateDefinition(definition) {
    if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
      return { valid: false, errors: ["הגדרת הרכיב חסרה."] };
    }
    if (definition.schemaVersion !== 1 || definition.template !== TEMPLATE ||
        typeof definition.id !== "string" || !definition.id || definition.id.length > 200 ||
        typeof definition.name !== "string" || !definition.name.trim()) {
      return { valid: false, errors: ["הגדרת הרכיב אינה תקינה."] };
    }
    const parameterValidation = validateParameters(definition.parameters);
    if (!parameterValidation.valid) return parameterValidation;
    if (definition.ports !== undefined &&
        (!Array.isArray(definition.ports) || !definition.ports.length ||
         definition.ports.length > 1000 || !definition.ports.every(validatePort))) {
      return { valid: false, errors: ["מערך נקודות החיבור אינו תקין."] };
    }
    return { valid: true, errors: [] };
  }

  // Rebuild a clean definition from stored data (ports/physics are
  // always re-derived from parameters, never trusted from storage).
  function normalizeDefinition(definition) {
    const validation = validateDefinition(definition);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    return createDefinition({
      id: definition.id,
      name: definition.name,
      category: definition.category,
      description: definition.description,
      version: definition.version,
      createdAt: definition.createdAt,
      lengthM: definition.parameters.lengthM,
      nominalDiameter: definition.parameters.nominalDiameter,
      wallThicknessMm: definition.parameters.wallThicknessMm,
      ports: definition.ports,
      connectionAdapters: definition.connectionAdapters
    });
  }

  function build(definitionInput, THREE) {
    const definition = normalizeDefinition(definitionInput);
    const p = definition.parameters;
    const d = derived(p);
    const group = new THREE.Group();
    group.userData.componentType = TYPE;
    group.userData.transformSpace = "local";
    group.userData.snapEnabled = true;
    group.userData.componentId = TYPE + "-" + Date.now() + "-" +
      Math.floor(Math.random() * 10000);
    group.userData.customId = definition.id;
    group.userData.customDefinition = clone(definition);
    group.userData.displayName = definition.name;
    group.userData.dimensions = {
      length: p.lengthM, diameter: d.outerDiameter, unit: "m"
    };
    group.userData.baseDimensions = Object.assign({}, group.userData.dimensions);

    const metal = new THREE.MeshStandardMaterial({ color: 0x8296a8, metalness: 0.62, roughness: 0.34 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x278bd2, metalness: 0.35, roughness: 0.4 });
    const flangeSteel = new THREE.MeshStandardMaterial({ color: 0x5d6f80, metalness: 0.78, roughness: 0.34 });
    const gasketMaterial = new THREE.MeshStandardMaterial({ color: 0x161d24, metalness: 0.15, roughness: 0.85 });
    const boltMaterial = new THREE.MeshStandardMaterial({ color: 0x333f4c, metalness: 0.8, roughness: 0.38 });
    const boreMaterial = new THREE.MeshStandardMaterial({ color: 0x0b1118, metalness: 0.2, roughness: 0.9 });

    function part(geometry, material, x, y, z) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x || 0, y || 0, z || 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    }

    // Straight barrel between the two flange backs; geometry is rebuilt
    // from the parameters on every build, never distorted by scale.
    const barrelLength = Math.max(0.02, p.lengthM - FLANGE_THICKNESS * 2);
    const barrel = part(
      new THREE.CylinderGeometry(d.outerDiameter / 2, d.outerDiameter / 2, barrelLength, 28),
      metal, 0, d.centerlineY, 0);
    barrel.rotation.z = Math.PI / 2;
    barrel.name = "custom-spool-barrel";
    // Inner bore cue at each end (recessed, behind the flange face).
    [-1, 1].forEach(function (side) {
      const inner = part(
        new THREE.CylinderGeometry(d.innerDiameter / 2, d.innerDiameter / 2, 0.006, 24),
        boreMaterial, side * (p.lengthM / 2 - FLANGE_THICKNESS + 0.004), d.centerlineY, 0);
      inner.rotation.z = Math.PI / 2;
    });

    // One real flange per port, mating face exactly on the port point,
    // disc and integral bolts extending only backward (as v39/v44).
    definition.ports.forEach(function (port, index) {
      const flange = new THREE.Group();
      flange.name = "flange-" + TYPE + "-" + index;
      flange.userData.flangePortId = port.id;
      flange.userData.flangeBoreDiameter = port.flangeBoreDiameter;
      flange.userData.flangeOuterDiameter = port.flangeOuterDiameter;
      flange.userData.flangeThickness = FLANGE_THICKNESS;
      flange.position.fromArray(port.position);
      flange.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3().fromArray(port.axis).normalize());
      function flangePart(geometry, material, z, partName) {
        geometry.rotateX(Math.PI / 2);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.z = z;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.flangePart = partName;
        flange.add(mesh);
        return mesh;
      }
      flangePart(
        new THREE.CylinderGeometry(port.flangeOuterDiameter / 2, port.flangeOuterDiameter / 2, FLANGE_THICKNESS, 36),
        [flangeSteel, gasketMaterial, flangeSteel],
        -FLANGE_THICKNESS / 2, "disc");
      flangePart(
        new THREE.CylinderGeometry(Math.min(d.innerDiameter, port.flangeBoreDiameter) / 2, Math.min(d.innerDiameter, port.flangeBoreDiameter) / 2, 0.004, 28),
        boreMaterial, -0.003, "bore");
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(port.flangeOuterDiameter / 2 - 0.004, 0.0035, 8, 40), accent);
      ring.position.z = -FLANGE_THICKNESS + 0.007;
      ring.userData.flangePart = "accent-ring";
      flange.add(ring);
      const boltLength = FLANGE_THICKNESS + 0.02;
      const boltGeometry = new THREE.CylinderGeometry(0.011, 0.011, boltLength, 6);
      boltGeometry.rotateX(Math.PI / 2);
      boltGeometry.translate(0, 0, -boltLength / 2);
      const bolts = new THREE.InstancedMesh(boltGeometry, boltMaterial, FLANGE_BOLT_COUNT);
      bolts.userData.flangePart = "bolts";
      const boltCircleRadius = port.flangeOuterDiameter * 0.44;
      const boltMatrix = new THREE.Matrix4();
      for (let i = 0; i < FLANGE_BOLT_COUNT; i += 1) {
        const angle = (i / FLANGE_BOLT_COUNT) * Math.PI * 2;
        boltMatrix.makeTranslation(
          Math.cos(angle) * boltCircleRadius,
          Math.sin(angle) * boltCircleRadius, 0);
        bolts.setMatrixAt(i, boltMatrix);
      }
      bolts.instanceMatrix.needsUpdate = true;
      bolts.castShadow = true;
      flange.add(bolts);
      group.add(flange);
    });

    group.userData.snapPoints = definition.ports.map(function (port) {
      return {
        x: port.position[0], y: port.position[1], z: port.position[2],
        dx: port.axis[0], dy: port.axis[1], dz: port.axis[2],
        bore: port.flangeBoreDiameter, dn: port.nominalDiameter, kind: port.system
      };
    });
    group.userData.connectorPorts = clone(definition.ports);
    group.traverse(function (child) {
      if (child.isMesh) child.userData.parentComponent = group;
    });
    group.updateMatrixWorld(true);
    return group;
  }

  const api = {
    TYPE: TYPE,
    TEMPLATE: TEMPLATE,
    DN_OPTIONS: Object.keys(DN_TABLE).map(Number),
    TEMPLATE_REGISTRY: TEMPLATE_REGISTRY,
    validatePort: validatePort,
    LIMITS: LIMITS,
    validateParameters: validateParameters,
    validateDefinition: validateDefinition,
    createDefinition: createDefinition,
    normalizeDefinition: normalizeDefinition,
    derived: derived,
    portsFor: portsFor,
    build: build
  };
  root.SimulationCustomComponents = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
