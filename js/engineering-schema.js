/* Stage 1a/1b: optional engineering schema for components.
   Pure data + validation + diagnosis only: no DOM, no Three.js, no
   geometry changes, no simulation engine, no adapter creation, and
   no connection blocking. Stage 1b adds a legacy engineering record
   for newly created built-ins and a non-blocking compatibility
   diagnosis. A component record MAY carry an `engineering` field;
   old records without it stay valid and are never migrated or given
   defaults.
   Unknown fields are preserved (forward compatibility) with a warning.
   Simulation results must NOT live inside `engineering` (they belong
   to a separate project-level results area); validation rejects them
   as a schema error, but the load path still preserves the original
   record verbatim with a warning instead of invalidating a project. */
(function (root) {
  "use strict";

  const SCHEMA_VERSION = 1;
  const RELIABILITY_LEVELS = ["verified", "estimated", "user-defined", "unknown", "legacy"];
  const FLOW_DIRECTIONS = ["in", "out", "bidirectional", "none"];
  // Known systems are documentation only: `system` is an open string,
  // new domains may be added without a schema change.
  const KNOWN_SYSTEMS = ["fluid", "gas", "electrical", "mechanical",
    "control", "communication", "thermal"];
  const KNOWN_TOP_LEVEL = ["schemaVersion", "identity", "parameters",
    "properties", "ports", "operatingState", "calculationModel",
    "derived", "geometry", "metadata"];
  const KNOWN_PORT_FIELDS = ["id", "role", "system", "interfaceType",
    "flowDirection", "position", "axis", "dimensions", "nominalDiameter",
    "flange", "thread", "material", "pressureRating", "temperature",
    "electrical", "mechanical", "reliability", "source", "notes"];

  // Adapter library PLANNING catalog only (stage 1a creates no adapters).
  // An adapter, when built in a later approved stage, is a full
  // engineering component with its own ports on both sides.
  const ADAPTER_CATEGORIES = [
    { id: "piping-fluid-gas", nameHe: "צנרת, נוזלים וגזים", items: [
      "reducer", "expander", "diameter-transition", "flange-type-transition",
      "flange-to-thread", "thread-to-pipe", "flexible-hose-adapter",
      "material-transition", "standard-transition"] },
    { id: "direction-structure", nameHe: "כיוון ומבנה", items: [
      "angular-adapter", "offset-adapter", "round-to-rectangular",
      "rectangular-to-round", "cross-section-transition", "manifold",
      "flow-splitter", "special-structure-inlet-outlet"] },
    { id: "mechanical", nameHe: "מכניקה", items: [
      "shaft-adapter", "rigid-coupling", "flexible-coupling",
      "motor-adapter", "gearbox-adapter", "bearing-adapter",
      "mounting-plate", "motion-adapter"] },
    { id: "electrical-control", nameHe: "חשמל ובקרה", items: [
      "connector-adapter", "cable-adapter", "sensor-adapter",
      "signal-adapter", "communication-adapter", "control-interface-adapter",
      "voltage-interface-adapter"] },
    { id: "thermal", nameHe: "תרמיקה", items: [
      "heat-exchanger-connection", "temperature-sensor-adapter",
      "heating-cooling-transition", "thermal-insulation-adapter"] }
  ];

  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function issue(list, path, code, messageHe) {
    list.push({ path: path, code: code, messageHe: messageHe });
  }

  function validateParameter(param, path) {
    const errors = [], warnings = [];
    const at = path || "parameter";
    if (!isPlainObject(param)) {
      issue(errors, at, "parameter-not-object", "פרמטר חייב להיות אובייקט.");
      return { ok: false, errors: errors, warnings: warnings };
    }
    if (param.value !== undefined && param.value !== null &&
        typeof param.value === "number" && !Number.isFinite(param.value)) {
      issue(errors, at + ".value", "value-not-finite", "ערך מספרי חייב להיות סופי.");
    }
    if (param.unit !== undefined && param.unit !== null && typeof param.unit !== "string") {
      issue(errors, at + ".unit", "unit-not-string", "יחידה חייבת להיות מחרוזת.");
    }
    ["min", "max"].forEach(function (k) {
      if (param[k] !== undefined && param[k] !== null && !Number.isFinite(param[k])) {
        issue(errors, at + "." + k, "bound-not-finite", "גבול חייב להיות מספר סופי.");
      }
    });
    if (Number.isFinite(param.min) && Number.isFinite(param.max) && param.min > param.max) {
      issue(errors, at, "min-greater-than-max", "מינימום גדול ממקסימום.");
    }
    if (Number.isFinite(param.value)) {
      if (Number.isFinite(param.min) && param.value < param.min) {
        issue(errors, at + ".value", "value-below-min", "הערך מתחת למינימום המוצהר.");
      }
      if (Number.isFinite(param.max) && param.value > param.max) {
        issue(errors, at + ".value", "value-above-max", "הערך מעל המקסימום המוצהר.");
      }
    }
    if (param.reliability !== undefined &&
        RELIABILITY_LEVELS.indexOf(param.reliability) === -1) {
      issue(errors, at + ".reliability", "bad-reliability",
        "אמינות חייבת להיות אחת מ: " + RELIABILITY_LEVELS.join(", ") + ".");
    }
    if (param.editable !== undefined && typeof param.editable !== "boolean") {
      issue(errors, at + ".editable", "editable-not-boolean", "editable חייב להיות בוליאני.");
    }
    if (param.value === undefined || param.value === null) {
      if (param.reliability !== "unknown") {
        issue(warnings, at + ".value", "value-missing",
          "אין ערך; יש לסמן reliability: unknown אם הנתון אינו ידוע.");
      }
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function validateVec3(v, path, errors, labelHe) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) {
      issue(errors, path, "bad-vec3", labelHe + " חייב להיות מערך של 3 מספרים סופיים.");
      return false;
    }
    return true;
  }

  function validatePort(port, path) {
    const errors = [], warnings = [];
    const at = path || "port";
    if (!isPlainObject(port)) {
      issue(errors, at, "port-not-object", "פורט חייב להיות אובייקט.");
      return { ok: false, errors: errors, warnings: warnings };
    }
    if (typeof port.id !== "string" || !port.id) {
      issue(errors, at + ".id", "port-id-missing", "לפורט חייב להיות מזהה יציב.");
    }
    ["role", "system", "interfaceType", "material", "source"].forEach(function (k) {
      if (port[k] !== undefined && port[k] !== null && typeof port[k] !== "string") {
        issue(errors, at + "." + k, "not-string", k + " חייב להיות מחרוזת.");
      }
    });
    if (port.flowDirection !== undefined &&
        FLOW_DIRECTIONS.indexOf(port.flowDirection) === -1) {
      issue(errors, at + ".flowDirection", "bad-flow-direction",
        "כיוון זרימה חייב להיות אחד מ: " + FLOW_DIRECTIONS.join(", ") + ".");
    }
    if (port.position !== undefined) validateVec3(port.position, at + ".position", errors, "מיקום");
    if (port.axis !== undefined &&
        validateVec3(port.axis, at + ".axis", errors, "ציר") &&
        !port.axis.some(function (v) { return Math.abs(v) > 1e-12; })) {
      issue(errors, at + ".axis", "axis-zero", "ציר הפורט אינו יכול להיות אפס.");
    }
    // No closed DN list: any positive finite nominal diameter is allowed.
    if (port.nominalDiameter !== undefined && port.nominalDiameter !== null &&
        (!Number.isFinite(port.nominalDiameter) || port.nominalDiameter <= 0)) {
      issue(errors, at + ".nominalDiameter", "bad-nominal-diameter",
        "DN חייב להיות מספר חיובי (אין רשימת גדלים סגורה).");
    }
    if (port.dimensions !== undefined) {
      if (!isPlainObject(port.dimensions)) {
        issue(errors, at + ".dimensions", "dimensions-not-object", "מידות חייבות להיות אובייקט.");
      } else {
        Object.keys(port.dimensions).forEach(function (k) {
          const v = port.dimensions[k];
          if (v !== null && v !== undefined && typeof v === "number" &&
              (!Number.isFinite(v) || v <= 0)) {
            issue(errors, at + ".dimensions." + k, "bad-dimension",
              "מידה מספרית חייבת להיות חיובית וסופית.");
          }
        });
      }
    }
    ["flange", "thread", "pressureRating", "temperature", "electrical", "mechanical"]
      .forEach(function (k) {
        if (port[k] !== undefined && port[k] !== null && !isPlainObject(port[k])) {
          issue(errors, at + "." + k, "not-object", k + " חייב להיות אובייקט או null.");
        }
      });
    if (isPlainObject(port.pressureRating) && port.pressureRating.pn !== undefined &&
        port.pressureRating.pn !== null &&
        (!Number.isFinite(port.pressureRating.pn) || port.pressureRating.pn < 0)) {
      issue(errors, at + ".pressureRating.pn", "bad-pn", "PN חייב להיות מספר אי־שלילי.");
    }
    if (isPlainObject(port.electrical)) {
      ["voltage", "current"].forEach(function (k) {
        const v = port.electrical[k];
        if (v !== undefined && v !== null && !Number.isFinite(v)) {
          issue(errors, at + ".electrical." + k, "bad-electrical",
            k + " חייב להיות מספר סופי.");
        }
      });
    }
    if (port.reliability !== undefined &&
        RELIABILITY_LEVELS.indexOf(port.reliability) === -1) {
      issue(errors, at + ".reliability", "bad-reliability", "אמינות פורט לא תקינה.");
    }
    Object.keys(port).forEach(function (k) {
      if (KNOWN_PORT_FIELDS.indexOf(k) === -1) {
        issue(warnings, at + "." + k, "unknown-field",
          "שדה לא מוכר נשמר לתאימות עתידית: " + k);
      }
    });
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function validateEngineering(eng) {
    const errors = [], warnings = [];
    // Optional field: absence is valid (old components keep loading).
    if (eng === undefined || eng === null) {
      return { ok: true, errors: errors, warnings: warnings, present: false };
    }
    if (!isPlainObject(eng)) {
      issue(errors, "engineering", "not-object", "engineering חייב להיות אובייקט.");
      return { ok: false, errors: errors, warnings: warnings, present: true };
    }
    if (eng.simulationResults !== undefined) {
      issue(errors, "engineering.simulationResults", "results-inside-engineering",
        "תוצאות סימולציה אינן נשמרות בתוך נתוני הרכיב.");
    }
    if (!Number.isInteger(eng.schemaVersion) || eng.schemaVersion < 1) {
      issue(errors, "engineering.schemaVersion", "bad-schema-version",
        "schemaVersion חייב להיות מספר שלם חיובי.");
    } else if (eng.schemaVersion > SCHEMA_VERSION) {
      issue(warnings, "engineering.schemaVersion", "newer-schema",
        "גרסת סכמה חדשה מהנתמכת; הנתונים נשמרים כמו שהם.");
    }
    if (eng.identity !== undefined) {
      if (!isPlainObject(eng.identity)) {
        issue(errors, "engineering.identity", "identity-not-object", "identity חייב להיות אובייקט.");
      } else {
        ["componentId", "type", "name", "description", "manufacturer",
         "model", "source"].forEach(function (k) {
          const v = eng.identity[k];
          if (v !== undefined && v !== null && typeof v !== "string") {
            issue(errors, "engineering.identity." + k, "not-string", k + " חייב להיות מחרוזת.");
          }
        });
        if (eng.identity.reliability !== undefined &&
            RELIABILITY_LEVELS.indexOf(eng.identity.reliability) === -1) {
          issue(errors, "engineering.identity.reliability", "bad-reliability", "אמינות לא תקינה.");
        }
      }
    }
    ["parameters", "properties"].forEach(function (section) {
      if (eng[section] === undefined) return;
      if (!isPlainObject(eng[section])) {
        issue(errors, "engineering." + section, "not-object", section + " חייב להיות אובייקט.");
        return;
      }
      Object.keys(eng[section]).forEach(function (name) {
        const value = eng[section][name];
        // Flexible: a property may be a parameter object or a plain
        // value (e.g. material name). Parameter objects are validated.
        if (isPlainObject(value) &&
            ("value" in value || "unit" in value || "reliability" in value)) {
          const r = validateParameter(value, "engineering." + section + "." + name);
          errors.push.apply(errors, r.errors);
          warnings.push.apply(warnings, r.warnings);
        }
      });
    });
    if (eng.ports !== undefined) {
      if (!Array.isArray(eng.ports)) {
        issue(errors, "engineering.ports", "ports-not-array", "ports חייב להיות מערך.");
      } else {
        const seen = new Set();
        eng.ports.forEach(function (port, i) {
          const r = validatePort(port, "engineering.ports[" + i + "]");
          errors.push.apply(errors, r.errors);
          warnings.push.apply(warnings, r.warnings);
          if (port && typeof port.id === "string") {
            if (seen.has(port.id)) {
              issue(errors, "engineering.ports[" + i + "].id", "duplicate-port-id",
                "מזהה פורט כפול: " + port.id);
            }
            seen.add(port.id);
          }
        });
      }
    }
    Object.keys(eng).forEach(function (k) {
      if (KNOWN_TOP_LEVEL.indexOf(k) === -1 && k !== "simulationResults") {
        issue(warnings, "engineering." + k, "unknown-field",
          "שדה לא מוכר נשמר לתאימות עתידית: " + k);
      }
    });
    return { ok: errors.length === 0, errors: errors, warnings: warnings, present: true };
  }

  // Pure compatibility check (planning/validation only; NOT wired to
  // connectors or UI in stage 1a). Never adds an adapter automatically:
  // it reports mismatches, explains them, and suggests solutions for
  // the user's explicit approval.
  function checkPortCompatibility(a, b) {
    const mismatches = [], warnings = [];
    function mismatch(field, va, vb, severity, explanationHe, solutions) {
      mismatches.push({ field: field, a: va == null ? null : va,
        b: vb == null ? null : vb, severity: severity,
        explanationHe: explanationHe, suggestedSolutions: solutions || [] });
    }
    if (!isPlainObject(a) || !isPlainObject(b)) {
      return { compatible: false, mismatches: [{ field: "port", a: null, b: null,
        severity: "error", explanationHe: "שני הפורטים חייבים להיות אובייקטים.",
        suggestedSolutions: [] }], warnings: warnings,
        requiresUserApproval: true, autoAdapterAdded: false };
    }
    if (a.system && b.system && a.system !== b.system) {
      mismatch("system", a.system, b.system, "error",
        "מערכות שונות אינן מתחברות ישירות.",
        ["adapter:direction-structure/special-structure-inlet-outlet",
         "בחירת פורט מאותה מערכת"]);
    }
    const fluidEq = { "generic-fluid": "flange", "flange": "flange" };
    const ia = fluidEq[a.interfaceType] || a.interfaceType;
    const ib = fluidEq[b.interfaceType] || b.interfaceType;
    if (ia && ib && ia !== ib) {
      mismatch("interfaceType", a.interfaceType, b.interfaceType, "error",
        "סוגי ממשק שונים אינם מתאימים פיזית.",
        ["adapter:piping-fluid-gas/flange-to-thread",
         "adapter:electrical-control/connector-adapter",
         "adapter:mechanical/rigid-coupling"]);
    }
    const fa = a.flowDirection, fb = b.flowDirection;
    if ((fa === "in" && fb === "in") || (fa === "out" && fb === "out")) {
      mismatch("flowDirection", fa, fb, "error",
        "שני פורטים באותו כיוון זרימה אינם יוצרים נתיב זרימה תקין.",
        ["חיבור יציאה לכניסה", "adapter:direction-structure/manifold"]);
    }
    if (Number.isFinite(a.nominalDiameter) && Number.isFinite(b.nominalDiameter) &&
        a.nominalDiameter !== b.nominalDiameter) {
      mismatch("nominalDiameter", a.nominalDiameter, b.nominalDiameter, "error",
        "קטרים נומינליים שונים אינם מתאימים פנים־אל־פנים.",
        ["adapter:piping-fluid-gas/reducer",
         "adapter:piping-fluid-gas/expander",
         "adapter:piping-fluid-gas/diameter-transition"]);
    }
    const da = isPlainObject(a.dimensions) ? a.dimensions.boreDiameter : undefined;
    const db = isPlainObject(b.dimensions) ? b.dimensions.boreDiameter : undefined;
    if (Number.isFinite(da) && Number.isFinite(db) && Math.abs(da - db) > 1e-9) {
      mismatch("dimensions.boreDiameter", da, db, "warning",
        "קדחי הפורטים שונים; ייווצר מעבר קוטר חד.",
        ["adapter:piping-fluid-gas/diameter-transition"]);
    }
    const fla = isPlainObject(a.flange) ? a.flange : {};
    const flb = isPlainObject(b.flange) ? b.flange : {};
    if (fla.standard && flb.standard && fla.standard !== flb.standard) {
      mismatch("flange.standard", fla.standard, flb.standard, "error",
        "תקני אוגן שונים עלולים לא להתאים בברגים ובפנים.",
        ["adapter:piping-fluid-gas/standard-transition",
         "adapter:piping-fluid-gas/flange-type-transition"]);
    }
    if (fla.type && flb.type && fla.type !== flb.type) {
      mismatch("flange.type", fla.type, flb.type, "warning",
        "סוגי אוגן שונים; נדרשת בדיקת פנים ואטם.",
        ["adapter:piping-fluid-gas/flange-type-transition"]);
    }
    const tha = isPlainObject(a.thread) ? a.thread : {};
    const thb = isPlainObject(b.thread) ? b.thread : {};
    if ((tha.type || thb.type) && tha.type !== thb.type) {
      mismatch("thread.type", tha.type || null, thb.type || null, "error",
        "סוגי הברגה שונים אינם מתברגים זה בזה.",
        ["adapter:piping-fluid-gas/flange-to-thread",
         "adapter:piping-fluid-gas/thread-to-pipe"]);
    }
    const pna = isPlainObject(a.pressureRating) ? a.pressureRating.pn : undefined;
    const pnb = isPlainObject(b.pressureRating) ? b.pressureRating.pn : undefined;
    if (Number.isFinite(pna) && Number.isFinite(pnb) && pna !== pnb) {
      warnings.push({ field: "pressureRating.pn", a: pna, b: pnb,
        explanationHe: "דירוגי לחץ שונים; הדירוג הנמוך קובע את גבול המערכת." });
    }
    if (a.material && b.material && a.material !== b.material) {
      warnings.push({ field: "material", a: a.material, b: b.material,
        explanationHe: "חומרים שונים; לבדוק קורוזיה גלוונית והתאמת אטם.",
        suggestedSolutions: ["adapter:piping-fluid-gas/material-transition"] });
    }
    const ea = isPlainObject(a.electrical) ? a.electrical : {};
    const eb = isPlainObject(b.electrical) ? b.electrical : {};
    if (Number.isFinite(ea.voltage) && Number.isFinite(eb.voltage) &&
        ea.voltage !== eb.voltage) {
      mismatch("electrical.voltage", ea.voltage, eb.voltage, "error",
        "מתחים שונים אינם מתחברים ישירות.",
        ["adapter:electrical-control/voltage-interface-adapter"]);
    }
    const hasError = mismatches.some(function (m) { return m.severity === "error"; });
    return { compatible: !hasError, mismatches: mismatches, warnings: warnings,
      requiresUserApproval: true, autoAdapterAdded: false };
  }

  // ---- Stage 1b: legacy engineering record for built-in components ----
  // Built ONLY for a newly created built-in (tank/pipe/valve/pump) from
  // the geometry/port data the code already has. Every value taken from
  // that geometry is reliability "legacy"; everything the code does not
  // know is null + reliability "unknown". No example/manufacturer values
  // are copied, and no simulation results are stored. Old saved records
  // without `engineering` are never passed through here (no migration).
  //
  // Port-role decisions (documented, deliberately conservative):
  // - pipe: both ends "unknown" + bidirectional. A straight segment is
  //   symmetric; inlet/outlet depend on installation, not on the part.
  // - valve: both ends "unknown" + bidirectional. The code defines no
  //   valve type and no flow arrow, so direction is not certain.
  // - tank side ports: "unknown" + bidirectional (generic side nozzles;
  //   fill/outlet/vent are not distinguished in the code).
  // - tank bottom port: role "bottom-outlet" (the geometry code builds
  //   a bottom outlet, face down) but flowDirection "bidirectional":
  //   drain-only behaviour is not enforced or certain.
  // - pump: both ports "unknown" + bidirectional. Suction/discharge are
  //   not verified against the modelled body/motor layout, so they are
  //   not asserted. No electrical/shaft ports exist in the geometry, so
  //   none are invented here.
  const BUILTIN_PORT_ROLES = {
    tank: [
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "bottom-outlet", flowDirection: "bidirectional" }
    ],
    pipe: [
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" }
    ],
    valve: [
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" }
    ],
    pump: [
      { role: "unknown", flowDirection: "bidirectional" },
      { role: "unknown", flowDirection: "bidirectional" }
    ]
  };
  function legacyParam(value, unit) {
    return { value: value, unit: unit, min: null, max: null,
      source: "legacy-geometry", reliability: "legacy", editable: false };
  }
  function unknownParam(unit) {
    return { value: null, unit: unit || null, min: null, max: null,
      source: null, reliability: "unknown", editable: false };
  }
  // input: { type, componentId, name, description, dimensions, ports }
  // ports are the live connectorPorts (id/system/interfaceType/DN/
  // position/axis/flange sizes); each becomes an independent engineering
  // port copy -- ids, positions, axes and DN are copied unchanged.
  function createLegacyEngineering(input) {
    const data = isPlainObject(input) ? input : {};
    const type = typeof data.type === "string" ? data.type : "unknown";
    const roles = BUILTIN_PORT_ROLES[type] || [];
    const parameters = {};
    const dims = isPlainObject(data.dimensions) ? data.dimensions : {};
    Object.keys(dims).forEach(function (key) {
      if (key !== "unit" && Number.isFinite(dims[key])) {
        parameters[key] = legacyParam(dims[key], dims.unit || "m");
      }
    });
    const properties = {
      material: unknownParam(null),
      mass: unknownParam("kg"),
      wallThickness: unknownParam("m"),
      maxPressure: unknownParam("bar"),
      maxTemperature: unknownParam("degC"),
      pressureRatingPn: unknownParam("bar")
    };
    if (type === "tank") {
      properties.internalVolume = unknownParam("m3");
      properties.level = unknownParam("m");
    } else if (type === "pipe") {
      properties.innerDiameter = unknownParam("m");
      properties.roughness = unknownParam("m");
    } else if (type === "valve") {
      properties.valveType = unknownParam(null);
      properties.opening = unknownParam("ratio");
      properties.flowCoefficientKv = unknownParam("m3/h");
    } else if (type === "pump") {
      properties.ratedSpeed = unknownParam("rpm");
      properties.motorRatedPower = unknownParam("kW");
      properties.efficiency = unknownParam("ratio");
    }
    const ports = (Array.isArray(data.ports) ? data.ports : []).map(function (port, index) {
      const decision = roles[index] || { role: "unknown", flowDirection: "bidirectional" };
      return {
        id: String(port.id),
        role: decision.role,
        system: port.system || "fluid",
        interfaceType: port.interfaceType || "generic-fluid",
        flowDirection: decision.flowDirection,
        position: Array.isArray(port.position) ? port.position.slice() : null,
        axis: Array.isArray(port.axis) ? port.axis.slice() : null,
        nominalDiameter: port.nominalDiameter != null ? port.nominalDiameter : null,
        dimensions: {
          boreDiameter: Number.isFinite(port.flangeBoreDiameter)
            ? port.flangeBoreDiameter : null,
          flangeOuterDiameter: Number.isFinite(port.flangeOuterDiameter)
            ? port.flangeOuterDiameter : null,
          flangeThickness: Number.isFinite(port.flangeThickness)
            ? port.flangeThickness : null
        },
        flange: { type: null, standard: null },
        thread: null,
        material: null,
        pressureRating: { pn: null, unit: "bar" },
        temperature: { value: null, unit: "degC", reliability: "unknown" },
        reliability: "legacy",
        source: "legacy-geometry",
        notes: "תפקיד הפורט: " + decision.role +
          " (החלטת שלב 1ב מתועדת; לא נטען תפקיד שאינו ודאי מהקוד)."
      };
    });
    return {
      schemaVersion: SCHEMA_VERSION,
      identity: {
        componentId: typeof data.componentId === "string" ? data.componentId : null,
        type: type,
        name: typeof data.name === "string" ? data.name : null,
        description: typeof data.description === "string" ? data.description : null,
        manufacturer: null,
        model: null,
        source: "legacy-builtin-geometry",
        reliability: "legacy"
      },
      parameters: parameters,
      properties: properties,
      ports: ports,
      operatingState: { status: "unknown" },
      calculationModel: { type: null, modelVersion: null, status: "not-implemented" },
      derived: {},
      geometry: {
        recipe: "builtin-" + type + "-legacy",
        derivedFromParameters: false,
        note: "הגאומטריה הקיימת לא שונתה בשלב 1ב; שינוי מידה עדיין ב־Scale."
      },
      metadata: {
        definitionId: "builtin-" + type,
        definitionVersion: 1,
        stage: "1b",
        dataQuality: "legacy-geometry; unknown fields are explicitly unknown",
        portRolePolicy: "role asserted only when certain from code; otherwise unknown"
      }
    };
  }

  // ---- Stage 1b: connection diagnosis (diagnosis only) ----
  // Each port keeps its own independent definition (type, dimensions,
  // standard, direction, role). The diagnosis presents both sides, the
  // differences and possible solutions. It NEVER blocks an existing
  // connection, never adds an adapter automatically and never changes a
  // component: the user decides. Adapter selection/creation/library is
  // a future approved stage; the choices are only described here.
  const ADAPTER_WORKFLOW_PLAN = {
    implemented: false,
    stage: "future-approved-stage",
    userChoices: [
      "choose-existing-adapter-from-library",
      "choose-suggested-adapter",
      "create-custom-adapter",
      "edit-adapter-as-new-version",
      "connect-without-adapter",
      "cancel"
    ],
    customAdapterFields: {
      sideA: ["interfaceType", "diameter", "dimensions", "standard", "shape", "position"],
      sideB: ["interfaceType", "diameter", "dimensions", "standard", "shape", "position"],
      body: ["length", "shape", "angle", "diameterChange", "crossSectionChange",
        "material", "wallThickness", "portCount", "editableGeometry3d"]
    },
    library: ["search", "edit", "duplicate", "versions"],
    principleHe: "המשתמש הוא המתכנן ומקבל ההחלטות; המערכת מזהה, מציגה ומציעה בלבד."
  };
  function portSideSummary(port) {
    if (!isPlainObject(port)) return null;
    return {
      id: port.id != null ? String(port.id) : null,
      role: port.role || "unknown",
      system: port.system || null,
      interfaceType: port.interfaceType || null,
      flowDirection: port.flowDirection || null,
      nominalDiameter: port.nominalDiameter != null ? port.nominalDiameter : null,
      dimensions: isPlainObject(port.dimensions)
        ? JSON.parse(JSON.stringify(port.dimensions)) : null,
      flange: isPlainObject(port.flange)
        ? { type: port.flange.type || null, standard: port.flange.standard || null }
        : null,
      thread: isPlainObject(port.thread)
        ? { type: port.thread.type || null } : null,
      material: port.material || null,
      pressureRating: isPlainObject(port.pressureRating)
        ? { pn: port.pressureRating.pn != null ? port.pressureRating.pn : null,
            unit: port.pressureRating.unit || null }
        : null,
      electrical: isPlainObject(port.electrical)
        ? { voltage: port.electrical.voltage != null ? port.electrical.voltage : null,
            current: port.electrical.current != null ? port.electrical.current : null }
        : null,
      reliability: port.reliability || "unknown"
    };
  }
  // context: { existingConnection: boolean }
  // Existing connection -> status "existing-unverified": it stays active
  // exactly as saved; the diagnosis only reports whether it is also
  // engineering-verified. New attempt -> "new-checked": checked and
  // explained, still not blocked by this stage; the user decides.
  function diagnosePortCompatibility(a, b, context) {
    const existing = !!(context && context.existingConnection);
    const check = checkPortCompatibility(a, b);
    const warnings = check.warnings.slice();
    [a, b].forEach(function (port, side) {
      if (!isPlainObject(port)) return;
      if (port.nominalDiameter == null) {
        warnings.push({ field: "nominalDiameter", side: side === 0 ? "a" : "b",
          explanationHe: "הקוטר הנומינלי אינו ידוע בצד זה; לא ניתן לאמת התאמת מידות." });
      }
      if (!port.role || port.role === "unknown") {
        warnings.push({ field: "role", side: side === 0 ? "a" : "b",
          explanationHe: "תפקיד הפורט אינו ידוע; כיוון הזרימה לא אומת הנדסית." });
      }
      if (isPlainObject(port.flange) && !port.flange.standard) {
        warnings.push({ field: "flange.standard", side: side === 0 ? "a" : "b",
          explanationHe: "תקן האוגן אינו ידוע בצד זה." });
      }
    });
    const solutions = [];
    check.mismatches.forEach(function (m) {
      (m.suggestedSolutions || []).forEach(function (s) {
        if (solutions.indexOf(s) === -1) solutions.push(s);
      });
    });
    return {
      status: existing ? "existing-unverified" : "new-checked",
      existingConnection: existing,
      engineeringCompatible: check.compatible,
      // Stage 1b is diagnosis only: nothing is blocked, existing or new.
      blocking: false,
      connectionKeptActive: existing ? true : null,
      sides: { a: portSideSummary(a), b: portSideSummary(b) },
      differences: check.mismatches,
      warnings: warnings,
      suggestedSolutions: solutions,
      adapterOptions: ADAPTER_WORKFLOW_PLAN,
      requiresUserApproval: true,
      autoAdapterAdded: false,
      explanationHe: existing
        ? (check.compatible
          ? "חיבור קיים: נשאר פעיל כפי שנשמר; לא נמצאה אי־התאמה הנדסית ידועה, אך נתונים חסרים עדיין אינם מאומתים."
          : "חיבור קיים שאינו מאומת הנדסית: נשאר פעיל ולא נחסם; האי־התאמות מוצגות להחלטתך, בלי הוספת מתאם אוטומטית.")
        : (check.compatible
          ? "חיבור חדש נבדק: לא נמצאה אי־התאמה הנדסית ידועה. ההחלטה לחבר היא שלך."
          : "חיבור חדש נבדק ונמצאה אי־התאמה: היא מוסברת עם פתרונות אפשריים. לא נוסף מתאם ולא שונה רכיב; ההחלטה שלך.")
    };
  }

  // ---- Examples (data examples only; NOT manufacturer data) ----
  function exampleParam(value, unit, min, max) {
    return { value: value, unit: unit, min: min, max: max,
      source: "example", reliability: "estimated", editable: true };
  }
  const EXAMPLES = {
    pump: {
      schemaVersion: 1,
      identity: { componentId: "example-pump-1", type: "pump",
        name: "משאבה (דוגמה)", description: "דוגמת מבנה בלבד",
        manufacturer: null, model: null, source: "example", reliability: "estimated" },
      parameters: {
        ratedSpeed: exampleParam(2900, "rpm", 0, 3600),
        motorRatedPower: exampleParam(55, "kW", 0, 500)
      },
      properties: {
        material: { value: null, unit: null, source: "example", reliability: "unknown" },
        maxPressure: exampleParam(null, "bar", 0, 100)
      },
      ports: [
        { id: "pump-suction", role: "suction", system: "fluid",
          interfaceType: "flange", flowDirection: "in",
          position: [-1.13, 0.42, 0], axis: [-1, 0, 0], nominalDiameter: 100,
          dimensions: { boreDiameter: 0.11 },
          flange: { type: "weld-neck", standard: "example-standard" },
          pressureRating: { pn: 16, unit: "bar" }, reliability: "estimated", source: "example" },
        { id: "pump-discharge", role: "discharge", system: "fluid",
          interfaceType: "flange", flowDirection: "out",
          position: [0.72, 0.42, 0], axis: [1, 0, 0], nominalDiameter: 80,
          dimensions: { boreDiameter: 0.09 },
          flange: { type: "weld-neck", standard: "example-standard" },
          pressureRating: { pn: 16, unit: "bar" }, reliability: "estimated", source: "example" },
        { id: "pump-power", role: "power-in", system: "electrical",
          interfaceType: "terminal-box", flowDirection: "in",
          position: [-0.62, 0.9, 0], axis: [0, 1, 0],
          electrical: { voltage: 400, current: 100 }, reliability: "estimated", source: "example" },
        { id: "pump-shaft", role: "shaft", system: "mechanical",
          interfaceType: "shaft-coupling", flowDirection: "none",
          position: [-0.3, 0.42, 0], axis: [-1, 0, 0],
          dimensions: { shaftDiameter: 0.05 },
          mechanical: { maxTorqueNm: 200 }, reliability: "estimated", source: "example" }
      ],
      operatingState: { running: false },
      calculationModel: { type: "centrifugal-pump-curve", modelVersion: 1,
        note: "דוגמה בלבד; אין מנוע חישוב בשלב 1א" },
      metadata: { dataQuality: "example-only" }
    },
    tank: {
      schemaVersion: 1,
      identity: { componentId: "example-tank-1", type: "tank",
        name: "מכל (דוגמה)", manufacturer: null, model: null,
        source: "example", reliability: "estimated" },
      parameters: {
        outerDiameter: exampleParam(1.24, "m", 0.3, 10),
        overallHeight: exampleParam(2.18, "m", 0.5, 15),
        wallThickness: exampleParam(0.008, "m", 0.001, 0.1)
      },
      properties: { maxPressure: exampleParam(null, "bar", 0, 100) },
      ports: [
        { id: "tank-fill", role: "fill-inlet", system: "fluid", interfaceType: "flange",
          flowDirection: "in", position: [0.8775, 1.8, 0], axis: [1, 0, 0],
          nominalDiameter: 100, reliability: "estimated", source: "example" },
        { id: "tank-outlet", role: "outlet", system: "fluid", interfaceType: "flange",
          flowDirection: "out", position: [-0.8775, 0.6, 0], axis: [-1, 0, 0],
          nominalDiameter: 150, reliability: "estimated", source: "example" },
        { id: "tank-overflow", role: "overflow", system: "fluid", interfaceType: "flange",
          flowDirection: "out", position: [0, 2.0, 0.8775], axis: [0, 0, 1],
          nominalDiameter: 80, reliability: "estimated", source: "example" },
        { id: "tank-vent", role: "vent", system: "gas", interfaceType: "flange",
          flowDirection: "bidirectional", position: [0, 2.18, 0], axis: [0, 1, 0],
          nominalDiameter: 50, reliability: "estimated", source: "example" },
        { id: "tank-level", role: "level-measurement", system: "control",
          interfaceType: "sensor-thread", flowDirection: "none",
          position: [0.5, 2.18, 0], axis: [0, 1, 0],
          thread: { type: "example-thread" }, reliability: "estimated", source: "example" },
        { id: "tank-drain", role: "bottom-drain", system: "fluid", interfaceType: "flange",
          flowDirection: "out", position: [0, 0, 0], axis: [0, -1, 0],
          nominalDiameter: 65, reliability: "estimated", source: "example" }
      ],
      operatingState: { level: exampleParam(0.8, "m", 0, 2) },
      calculationModel: { type: "vertical-cylindrical-tank", modelVersion: 1,
        note: "דוגמה בלבד; אין חישוב נפח/מפלס בשלב 1א" },
      metadata: { dataQuality: "example-only" }
    },
    // Same type, different port configuration (no uniform template).
    tankVariant: {
      schemaVersion: 1,
      identity: { componentId: "example-tank-2", type: "tank",
        name: "מכל קטן (דוגמה)", source: "example", reliability: "estimated" },
      parameters: { outerDiameter: exampleParam(0.8, "m", 0.3, 10) },
      ports: [
        { id: "tank-fill", role: "fill-inlet", system: "fluid", interfaceType: "thread",
          flowDirection: "in", position: [0.4, 1.2, 0], axis: [1, 0, 0],
          thread: { type: "example-thread" }, reliability: "estimated", source: "example" },
        { id: "tank-outlet", role: "outlet", system: "fluid", interfaceType: "flange",
          flowDirection: "out", position: [0, 0, 0], axis: [0, -1, 0],
          nominalDiameter: 50, reliability: "estimated", source: "example" }
      ],
      metadata: { dataQuality: "example-only" }
    },
    // Multi-domain adapter as DATA example only; not created in scene.
    adapter: {
      schemaVersion: 1,
      identity: { componentId: "example-adapter-1", type: "adapter",
        name: "מתאם מעבר קוטר ואוגן־הברגה (דוגמה)",
        source: "example", reliability: "estimated" },
      parameters: { length: exampleParam(0.35, "m", 0.05, 2),
        angle: exampleParam(0, "deg", 0, 90) },
      properties: { pressureRating: exampleParam(16, "bar", 0, 100) },
      ports: [
        { id: "adapter-side-a", role: "side-a", system: "fluid",
          interfaceType: "flange", flowDirection: "bidirectional",
          position: [-0.175, 0, 0], axis: [-1, 0, 0], nominalDiameter: 250,
          flange: { type: "weld-neck", standard: "example-standard" },
          reliability: "estimated", source: "example" },
        { id: "adapter-side-b", role: "side-b", system: "fluid",
          interfaceType: "thread", flowDirection: "bidirectional",
          position: [0.175, 0, 0], axis: [1, 0, 0], nominalDiameter: 200,
          thread: { type: "example-thread" },
          reliability: "estimated", source: "example" }
      ],
      metadata: { dataQuality: "example-only", adapterCategory: "piping-fluid-gas" }
    }
  };

  const api = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    RELIABILITY_LEVELS: RELIABILITY_LEVELS,
    FLOW_DIRECTIONS: FLOW_DIRECTIONS,
    KNOWN_SYSTEMS: KNOWN_SYSTEMS,
    ADAPTER_CATEGORIES: ADAPTER_CATEGORIES,
    EXAMPLES: EXAMPLES,
    validateEngineering: validateEngineering,
    validateParameter: validateParameter,
    validatePort: validatePort,
    checkPortCompatibility: checkPortCompatibility,
    createLegacyEngineering: createLegacyEngineering,
    diagnosePortCompatibility: diagnosePortCompatibility,
    BUILTIN_PORT_ROLES: BUILTIN_PORT_ROLES,
    ADAPTER_WORKFLOW_PLAN: ADAPTER_WORKFLOW_PLAN
  };
  root.SimulationEngineeringSchema = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
