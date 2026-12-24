/* Simulation Lab — hierarchical assembly and mechanical joint foundation.
   Pure data model: no DOM, renderer, or physics dependency. */
(function () {
  "use strict";

  const SCHEMA_VERSION = 1;
  const JOINT_TYPES = Object.freeze([
    "fixed", "revolute", "prismatic", "universal", "telescopic", "flexible", "custom"
  ]);

  function makeId(prefix) {
    const random = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    return prefix + "-" + random;
  }

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function finiteVector(value, fallback) {
    const source = Array.isArray(value) ? value : fallback;
    if (!Array.isArray(source) || source.length !== 3 || !source.every(Number.isFinite)) {
      throw new TypeError("וקטור חייב להכיל שלושה מספרים תקינים.");
    }
    return source.slice();
  }

  function normalizeNode(input) {
    if (!input || typeof input !== "object") throw new TypeError("נתוני חלק לא תקינים.");
    const id = String(input.id || makeId("part"));
    return {
      id: id,
      name: String(input.name || "חלק חדש"),
      type: String(input.type || "part"),
      parentId: input.parentId == null ? null : String(input.parentId),
      componentId: input.componentId == null ? null : String(input.componentId),
      transform: {
        position: finiteVector(input.transform && input.transform.position, [0, 0, 0]),
        rotation: finiteVector(input.transform && input.transform.rotation, [0, 0, 0]),
        scale: finiteVector(input.transform && input.transform.scale, [1, 1, 1])
      },
      properties: clone(input.properties || {}),
      metadata: clone(input.metadata || {})
    };
  }

  function normalizeJoint(input) {
    if (!input || typeof input !== "object") throw new TypeError("נתוני מפרק לא תקינים.");
    const type = String(input.type || "fixed");
    if (JOINT_TYPES.indexOf(type) < 0) throw new TypeError("סוג מפרק לא מוכר: " + type);
    const axis = finiteVector(input.axis, [0, 1, 0]);
    const magnitude = Math.hypot(axis[0], axis[1], axis[2]);
    if (magnitude < 1e-8) throw new TypeError("ציר מפרק אינו יכול להיות אפס.");
    const limits = input.limits || {};
    return {
      id: String(input.id || makeId("joint")),
      name: String(input.name || "מפרק חדש"),
      type: type,
      a: String(input.a || ""),
      b: String(input.b || ""),
      anchorA: finiteVector(input.anchorA, [0, 0, 0]),
      anchorB: finiteVector(input.anchorB, [0, 0, 0]),
      axis: axis.map(function (n) { return n / magnitude; }),
      limits: {
        min: Number.isFinite(limits.min) ? limits.min : null,
        max: Number.isFinite(limits.max) ? limits.max : null,
        maxVelocity: Number.isFinite(limits.maxVelocity) ? Math.max(0, limits.maxVelocity) : null,
        maxAcceleration: Number.isFinite(limits.maxAcceleration) ? Math.max(0, limits.maxAcceleration) : null
      },
      locked: input.locked === true,
      properties: clone(input.properties || {})
    };
  }

  function create(options) {
    const source = options || {};
    const nodes = new Map();
    const joints = new Map();
    const assembly = {
      id: String(source.id || makeId("assembly")),
      name: String(source.name || "מכלול חדש"),
      rootId: null,
      schemaVersion: SCHEMA_VERSION
    };

    function getNode(id) { return nodes.get(String(id)) || null; }
    function getJoint(id) { return joints.get(String(id)) || null; }

    function hasAncestor(candidateId, possibleAncestorId) {
      let current = getNode(candidateId);
      const visited = new Set();
      while (current && current.parentId) {
        if (current.parentId === possibleAncestorId) return true;
        if (visited.has(current.parentId)) return true;
        visited.add(current.parentId);
        current = getNode(current.parentId);
      }
      return false;
    }

    function addNode(input) {
      const node = normalizeNode(input);
      if (nodes.has(node.id)) throw new Error("מזהה חלק כבר קיים: " + node.id);
      if (node.parentId && !nodes.has(node.parentId)) throw new Error("חלק האב לא נמצא.");
      nodes.set(node.id, node);
      if (!node.parentId && !assembly.rootId) assembly.rootId = node.id;
      return clone(node);
    }

    function updateNode(id, patch) {
      const current = getNode(id);
      if (!current) throw new Error("החלק לא נמצא.");
      const next = normalizeNode(Object.assign({}, current, patch || {}, {
        id: current.id,
        transform: Object.assign({}, current.transform, patch && patch.transform || {})
      }));
      if (next.parentId !== current.parentId) reparent(id, next.parentId);
      nodes.set(current.id, next);
      return clone(next);
    }

    function reparent(id, parentId) {
      const node = getNode(id);
      if (!node) throw new Error("החלק לא נמצא.");
      const nextParent = parentId == null ? null : String(parentId);
      if (nextParent === node.id) throw new Error("חלק אינו יכול להיות אב של עצמו.");
      if (nextParent && !getNode(nextParent)) throw new Error("חלק האב לא נמצא.");
      if (nextParent && hasAncestor(nextParent, node.id)) throw new Error("הפעולה תיצור מעגל במבנה ההרכבה.");
      node.parentId = nextParent;
      if (assembly.rootId === node.id && nextParent) assembly.rootId = null;
      if (!nextParent && !assembly.rootId) assembly.rootId = node.id;
      return clone(node);
    }

    function removeNode(id, options) {
      const node = getNode(id);
      if (!node) return false;
      const removeChildren = !!(options && options.recursive);
      const children = Array.from(nodes.values()).filter(function (item) { return item.parentId === node.id; });
      if (children.length && !removeChildren) throw new Error("לחלק יש תתי-חלקים; יש להסירם במפורש או להעבירם לאב אחר.");
      children.forEach(function (child) { removeNode(child.id, { recursive: true }); });
      Array.from(joints.values()).forEach(function (joint) {
        if (joint.a === node.id || joint.b === node.id) joints.delete(joint.id);
      });
      nodes.delete(node.id);
      if (assembly.rootId === node.id) {
        const root = Array.from(nodes.values()).find(function (item) { return !item.parentId; });
        assembly.rootId = root ? root.id : null;
      }
      return true;
    }

    function addJoint(input) {
      const joint = normalizeJoint(input);
      if (joints.has(joint.id)) throw new Error("מזהה מפרק כבר קיים.");
      if (!getNode(joint.a) || !getNode(joint.b)) throw new Error("שני חלקי המפרק חייבים להיות קיימים.");
      if (joint.a === joint.b) throw new Error("מפרק חייב לחבר שני חלקים שונים.");
      joints.set(joint.id, joint);
      return clone(joint);
    }

    function updateJoint(id, patch) {
      const current = getJoint(id);
      if (!current) throw new Error("המפרק לא נמצא.");
      joints.set(current.id, normalizeJoint(Object.assign({}, current, patch || {}, { id: current.id })));
      return clone(joints.get(current.id));
    }

    function removeJoint(id) { return joints.delete(String(id)); }

    function validate() {
      const errors = [];
      const warnings = [];
      if (!nodes.size) errors.push("המכלול ריק.");
      if (assembly.rootId && !getNode(assembly.rootId)) errors.push("חלק השורש אינו קיים.");
      nodes.forEach(function (node) {
        if (node.parentId && !getNode(node.parentId)) errors.push("חלק האב חסר עבור " + node.name + ".");
        if (node.parentId && hasAncestor(node.parentId, node.id)) errors.push("זוהה מעגל במבנה של " + node.name + ".");
      });
      joints.forEach(function (joint) {
        if (!getNode(joint.a) || !getNode(joint.b)) errors.push("המפרק " + joint.name + " מפנה לחלק חסר.");
        if (joint.limits.min !== null && joint.limits.max !== null && joint.limits.min > joint.limits.max) {
          errors.push("טווח התנועה של " + joint.name + " אינו תקין.");
        }
        if (joint.type === "custom" && !joint.properties.definition) {
          warnings.push("המפרק המותאם " + joint.name + " עדיין דורש הגדרת התנהגות.");
        }
      });
      if (nodes.size && !assembly.rootId) warnings.push("לא הוגדר חלק שורש יחיד למכלול.");
      return { valid: errors.length === 0, errors: errors, warnings: warnings };
    }

    function serialize() {
      return {
        schemaVersion: SCHEMA_VERSION,
        id: assembly.id,
        name: assembly.name,
        rootId: assembly.rootId,
        nodes: Array.from(nodes.values()).map(clone),
        joints: Array.from(joints.values()).map(clone)
      };
    }

    function load(data) {
      if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.joints)) {
        throw new TypeError("קובץ מכלול אינו תקין.");
      }
      nodes.clear();
      joints.clear();
      assembly.id = String(data.id || assembly.id);
      assembly.name = String(data.name || assembly.name);
      assembly.rootId = data.rootId == null ? null : String(data.rootId);
      data.nodes.forEach(function (item) {
        const node = normalizeNode(item);
        if (nodes.has(node.id)) throw new Error("מזהה חלק כפול בקובץ.");
        nodes.set(node.id, node);
      });
      data.joints.forEach(function (item) {
        const joint = normalizeJoint(item);
        if (joints.has(joint.id)) throw new Error("מזהה מפרק כפול בקובץ.");
        joints.set(joint.id, joint);
      });
      const result = validate();
      if (!result.valid) throw new Error(result.errors.join(" "));
      return result;
    }

    if (source.data) load(source.data);
    return Object.freeze({
      getInfo: function () { return clone(assembly); },
      getNode: getNode,
      getJoint: getJoint,
      getNodes: function () { return Array.from(nodes.values()).map(clone); },
      getJoints: function () { return Array.from(joints.values()).map(clone); },
      addNode: addNode,
      updateNode: updateNode,
      reparent: reparent,
      removeNode: removeNode,
      addJoint: addJoint,
      updateJoint: updateJoint,
      removeJoint: removeJoint,
      validate: validate,
      serialize: serialize,
      load: load
    });
  }

  window.SimulationAssembly = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    jointTypes: JOINT_TYPES.slice(),
    create: create
  });
})();