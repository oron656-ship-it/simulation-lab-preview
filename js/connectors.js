/* Shared connector matching, connection registry, and alignment for scene components. */
(function () {
  "use strict";

  let connections = [];
  // Connections that cannot currently be resolved (missing component
  // type/port, or incompatible after a catalog change) are preserved
  // verbatim here instead of being dropped, so a later save never
  // loses them and they reactivate if the type returns.
  let unresolvedConnections = [];
  let sequence = 0;

  function cloneConnection(item) {
    return JSON.parse(JSON.stringify(item));
  }

  function getWorldPort(object, port, THREE) {
    object.updateMatrixWorld(true);
    const position = new THREE.Vector3().fromArray(port.position);
    object.localToWorld(position);
    const axis = new THREE.Vector3().fromArray(port.axis)
      .transformDirection(object.matrixWorld).normalize();
    return { position: position, axis: axis };
  }

  function areCompatible(a, b) {
    if (!a || !b || a.system !== b.system) return false;
    // Legacy ports say "generic-fluid"; custom parametric ports say
    // "flange". Both are the same physical flanged fluid interface.
    const fluidInterfaces = ["generic-fluid", "flange"];
    if (a.interfaceType && b.interfaceType && a.interfaceType !== b.interfaceType &&
        !(fluidInterfaces.includes(a.interfaceType) && fluidInterfaces.includes(b.interfaceType))) return false;
    if (a.gender !== "neutral" && b.gender !== "neutral" && a.gender === b.gender) return false;
    const da = Number(a.nominalDiameter);
    const db = Number(b.nominalDiameter);
    // Full-plant fittings (v44) and custom parametric parts (v45) are
    // real sized parts: they mate only at exactly the same nominal
    // diameter, even against a legacy component. A diameter change
    // needs a real reducer component placed by the user, never a
    // silent adaptation. Legacy tank/pipe/valve/pump pairs keep their
    // historical behaviour so saved projects still load unchanged.
    if (a.strictNominal || b.strictNominal) {
      return Number.isFinite(da) && da > 0 && da === db;
    }
    return true;
  }

  function isPortOccupied(componentId, portId) {
    return connections.concat(unresolvedConnections).some(function (connection) {
      return (connection.a.componentId === componentId && connection.a.portId === portId) ||
        (connection.b.componentId === componentId && connection.b.portId === portId);
    });
  }

  function findBestMatch(selected, scene, THREE, maxDistance) {
    const sourcePorts = selected && selected.userData && selected.userData.connectorPorts;
    if (!sourcePorts || !sourcePorts.length) return null;
    const selectedId = selected.userData.componentId;
    scene.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    let best = null;

    sourcePorts.forEach(function (sourcePort) {
      if (isPortOccupied(selectedId, sourcePort.id)) return;
      const sourceWorld = getWorldPort(selected, sourcePort, THREE);
      scene.traverse(function (candidate) {
        if (candidate === selected || !candidate.userData || !candidate.userData.connectorPorts) return;
        const candidateId = candidate.userData.componentId;
        candidate.userData.connectorPorts.forEach(function (targetPort) {
          if (isPortOccupied(candidateId, targetPort.id) || !areCompatible(sourcePort, targetPort)) return;
          const targetWorld = getWorldPort(candidate, targetPort, THREE);
          const distance = sourceWorld.position.distanceTo(targetWorld.position);
          if (distance <= maxDistance && (!best || distance < best.distance)) {
            best = {
              distance: distance,
              sourcePort: sourcePort,
              targetPort: targetPort,
              sourceAxis: sourceWorld.axis,
              targetAxis: targetWorld.axis,
              targetPosition: targetWorld.position,
              candidate: candidate
            };
          }
        });
      });
    });
    return best;
  }

  function findMatchesForPort(selected, sourcePortId, scene, THREE, maxDistance) {
    const sourcePorts = selected && selected.userData && selected.userData.connectorPorts;
    if (!sourcePorts || !sourcePorts.length || !scene) return [];
    const sourcePort = sourcePorts.find(function (port) { return port.id === sourcePortId; });
    const selectedId = selected.userData.componentId;
    if (!sourcePort || isPortOccupied(selectedId, sourcePort.id)) return [];
    scene.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    const sourceWorld = getWorldPort(selected, sourcePort, THREE);
    const matches = [];
    scene.traverse(function (candidate) {
      if (candidate === selected || !candidate.userData || !candidate.userData.connectorPorts) return;
      const candidateId = candidate.userData.componentId;
      candidate.userData.connectorPorts.forEach(function (targetPort, targetIndex) {
        if (isPortOccupied(candidateId, targetPort.id) || !areCompatible(sourcePort, targetPort)) return;
        const targetWorld = getWorldPort(candidate, targetPort, THREE);
        const distance = sourceWorld.position.distanceTo(targetWorld.position);
        const axisAlignment = sourceWorld.axis.dot(targetWorld.axis);
        // Reconnection must not move the component: only accept already aligned, nearby endpoints.
        if (distance <= maxDistance && axisAlignment <= -0.90) {
          matches.push({
            distance: distance,
            axisAlignment: axisAlignment,
            sourcePort: sourcePort,
            targetPort: targetPort,
            targetPortIndex: targetIndex,
            sourceAxis: sourceWorld.axis,
            targetAxis: targetWorld.axis,
            targetPosition: targetWorld.position,
            candidate: candidate
          });
        }
      });
    });
    matches.sort(function (a, b) { return a.distance - b.distance; });
    return matches;
  }

  function alignToMatch(selected, match, THREE) {
    if (!selected || !match) return false;
    const desiredAxis = match.targetAxis.clone().negate().normalize();
    const currentAxis = getWorldPort(selected, match.sourcePort, THREE).axis;
    const rotation = new THREE.Quaternion().setFromUnitVectors(currentAxis, desiredAxis);
    selected.quaternion.premultiply(rotation);
    selected.updateMatrixWorld(true);

    const sourceWorld = getWorldPort(selected, match.sourcePort, THREE).position;
    selected.position.add(match.targetPosition.clone().sub(sourceWorld));
    selected.updateMatrixWorld(true);
    return true;
  }

  function registerConnection(sourceObject, match) {
    if (!sourceObject || !match || !match.candidate) return false;
    const sourceId = sourceObject.userData && sourceObject.userData.componentId;
    const targetId = match.candidate.userData && match.candidate.userData.componentId;
    const sourcePortId = match.sourcePort && match.sourcePort.id;
    const targetPortId = match.targetPort && match.targetPort.id;
    if (!sourceId || !targetId || sourceId === targetId || !sourcePortId || !targetPortId) return false;
    if (isPortOccupied(sourceId, sourcePortId) || isPortOccupied(targetId, targetPortId)) return false;
    sequence += 1;
    connections.push({
      id: "connection-" + Date.now() + "-" + sequence,
      a: { componentId: String(sourceId), portId: String(sourcePortId) },
      b: { componentId: String(targetId), portId: String(targetPortId) }
    });
    return true;
  }

  function setConnections(savedConnections, sceneComponents) {
    const components = new Map();
    (sceneComponents || []).forEach(function (object) {
      if (object && object.userData && object.userData.componentId) {
        components.set(String(object.userData.componentId), object);
      }
    });
    const next = [];
    const unresolved = [];
    const occupied = new Set();
    (Array.isArray(savedConnections) ? savedConnections : []).forEach(function (item) {
      if (!item || !item.a || !item.b ||
          !item.a.componentId || !item.a.portId ||
          !item.b.componentId || !item.b.portId) {
        if (item && typeof item === "object") unresolved.push(cloneConnection(item));
        return;
      }
      const aObject = components.get(String(item.a.componentId));
      const bObject = components.get(String(item.b.componentId));
      const aPort = aObject && (aObject.userData.connectorPorts || [])
        .find(function (port) { return port.id === item.a.portId; });
      const bPort = bObject && (bObject.userData.connectorPorts || [])
        .find(function (port) { return port.id === item.b.portId; });
      const aKey = String(item.a.componentId) + "|" + String(item.a.portId);
      const bKey = String(item.b.componentId) + "|" + String(item.b.portId);
      if (!aObject || !bObject || aObject === bObject || !aPort || !bPort ||
          !areCompatible(aPort, bPort) || occupied.has(aKey) || occupied.has(bKey)) {
        unresolved.push(cloneConnection(item));
        occupied.add(aKey);
        occupied.add(bKey);
        return;
      }
      occupied.add(aKey);
      occupied.add(bKey);
      const restored = cloneConnection(item);
      restored.id = String(item.id || ("connection-restored-" + next.length));
      restored.a = { componentId: String(item.a.componentId), portId: String(item.a.portId) };
      restored.b = { componentId: String(item.b.componentId), portId: String(item.b.portId) };
      // Preserve any extra saved fields on the connection record.
      Object.keys(item).forEach(function (key) {
        if (key !== "id" && key !== "a" && key !== "b") restored[key] = cloneConnection(item[key]);
      });
      next.push(restored);
    });
    connections = next;
    unresolvedConnections = unresolved;
  }

  function getConnections() {
    return connections.concat(unresolvedConnections).map(cloneConnection);
  }

  function getUnresolvedConnections() {
    return unresolvedConnections.map(cloneConnection);
  }

  function isComponentConnected(componentId) {
    const id = String(componentId || "");
    return connections.concat(unresolvedConnections).some(function (item) {
      return item.a && item.b &&
        (String(item.a.componentId) === id || String(item.b.componentId) === id);
    });
  }

  function removeComponentConnections(componentId) {
    const id = String(componentId || "");
    const keep = function (item) {
      return !(item.a && item.b &&
        (String(item.a.componentId) === id || String(item.b.componentId) === id));
    };
    connections = connections.filter(keep);
    unresolvedConnections = unresolvedConnections.filter(keep);
  }

  function removeConnection(connectionId) {
    const id = String(connectionId || "");
    const before = connections.length + unresolvedConnections.length;
    connections = connections.filter(function (item) { return String(item.id) !== id; });
    unresolvedConnections = unresolvedConnections
      .filter(function (item) { return String(item.id) !== id; });
    return connections.length + unresolvedConnections.length !== before;
  }

  function clearConnections() {
    connections = [];
    unresolvedConnections = [];
  }

  window.SimulationConnectors = {
    findBestMatch: findBestMatch,
    findMatchesForPort: findMatchesForPort,
    alignToMatch: alignToMatch,
    areCompatible: areCompatible,
    registerConnection: registerConnection,
    setConnections: setConnections,
    getConnections: getConnections,
    getUnresolvedConnections: getUnresolvedConnections,
    removeConnection: removeConnection,
    isComponentConnected: isComponentConnected,
    removeComponentConnections: removeComponentConnections,
    clearConnections: clearConnections
  };
})();