/* Camera controller: orbit, touch gestures, view state, reset and joystick navigation. */
(function () {
  "use strict";

  function createCamera(options) {
    const THREE = options.THREE;
    const canvas = options.canvas;
    const workspace = options.workspace;
    const renderer = options.renderer;
    const initialPosition = options.initialPosition.clone();
    const MIN_RADIUS = 2.3;
    const MAX_RADIUS = 32;
    const camera = new THREE.PerspectiveCamera(60, 1, 0.03, 120);
    camera.position.copy(initialPosition);
    camera.lookAt(0, 0, 0);

    const target = new THREE.Vector3(0, 0, 0);
    let radius = initialPosition.length();
    let theta = Math.atan2(initialPosition.x, initialPosition.z);
    let phi = Math.acos(initialPosition.y / radius);
    const pointers = new Map();
    let previousX = 0;
    let previousY = 0;
    let previousDistance = 0;
    let wasPinching = false;
    let touchPinching = false;
    let previousTouchDistance = 0;
    let focusObject = null;
    let zoomGestureStarted = false;

    function objectBounds(object) {
      if (!object) return null;
      object.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(object);
      return bounds.isEmpty() ? null : bounds;
    }

    function fitDistance(bounds, margin) {
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const verticalFov = THREE.MathUtils.degToRad(camera.fov);
      const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * Math.max(camera.aspect || 1, 0.2));
      const limitingFov = Math.min(verticalFov, horizontalFov);
      return sphere.radius / Math.sin(limitingFov / 2) * (margin || 1);
    }

    function clampTarget() {
      target.x = THREE.MathUtils.clamp(target.x, -14, 14);
      target.y = THREE.MathUtils.clamp(target.y, 0, 7);
      target.z = THREE.MathUtils.clamp(target.z, -14, 14);
    }

    function zoomBy(rawFactor) {
      if (!Number.isFinite(rawFactor) || rawFactor <= 0) return;
      const factor = THREE.MathUtils.clamp(rawFactor, 0.72, 1.38);
      const bounds = objectBounds(focusObject);
      if (bounds) {
        // Pinch/wheel zoom is anchored to the selected component, not to a
        // stale orbit target. Move most of the way on the first zoom step,
        // then keep following its centre so it cannot leave the frame.
        const center = bounds.getCenter(new THREE.Vector3());
        const zoomingIn = factor < 1;
        const amount = zoomGestureStarted
          ? (zoomingIn ? 0.38 : 0.2)
          : (zoomingIn ? 0.72 : 0.35);
        target.lerp(center, amount);
        zoomGestureStarted = true;
      }
      const dynamicMin = bounds
        ? Math.max(MIN_RADIUS, Math.min(7, fitDistance(bounds, 1) * 0.68))
        : MIN_RADIUS;
      radius = THREE.MathUtils.clamp(radius * factor, dynamicMin, MAX_RADIUS);
      clampTarget();
      updateCamera();
    }

    function beginZoomGesture() { zoomGestureStarted = false; }
    function endZoomGesture() { zoomGestureStarted = false; }

    function updateCamera() {
      phi = THREE.MathUtils.clamp(phi, 0.12, Math.PI / 2 - 0.025);
      clampTarget();
      radius = THREE.MathUtils.clamp(radius, MIN_RADIUS, MAX_RADIUS);
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      if (typeof updateFocusIndicator === "function") updateFocusIndicator();
    }

    function resize() {
      const rect = workspace.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width || workspace.clientWidth));
      const height = Math.max(1, Math.round(rect.height || workspace.clientHeight));
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }

    let resizeFrame = 0;
    function scheduleResize() {
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
      // iOS reports intermediate dimensions while the device is rotating.
      resizeFrame = window.requestAnimationFrame(function () {
        resizeFrame = window.requestAnimationFrame(function () {
          resizeFrame = 0;
          resize();
          clampJoystickPosition();
        });
      });
    }

    const resizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(scheduleResize)
      : null;
    if (resizeObserver) resizeObserver.observe(workspace);

    function onPointerDown(event) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        previousX = event.clientX;
        previousY = event.clientY;
      } else if (pointers.size === 2) {
        wasPinching = true;
        beginZoomGesture();
        const points = Array.from(pointers.values());
        previousDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      }
      try { canvas.setPointerCapture(event.pointerId); } catch (error) {}
    }

    function onPointerMove(event) {
      if (touchPinching) return;
      if (window.__simulationComponentDragging) return;
      if (window.SimulationComponents && window.SimulationComponents.isDragging &&
          window.SimulationComponents.isDragging()) return;
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (pointers.size === 1) {
        if (wasPinching) {
          previousX = event.clientX;
          previousY = event.clientY;
          return;
        }
        theta -= (event.clientX - previousX) * 0.008;
        phi -= (event.clientY - previousY) * 0.008;
        previousX = event.clientX;
        previousY = event.clientY;
        updateCamera();
      } else if (pointers.size === 2) {
        const points = Array.from(pointers.values());
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (previousDistance > 0 && distance > 0) {
          zoomBy(previousDistance / distance);
        }
        previousDistance = distance;
      }
    }

    function onPointerUp(event) {
      pointers.delete(event.pointerId);
      previousDistance = 0;
      if (pointers.size === 1) {
        const remaining = pointers.values().next().value;
        previousX = remaining.x;
        previousY = remaining.y;
      } else if (pointers.size === 0) {
        wasPinching = false;
        endZoomGesture();
      }
      canvas.dispatchEvent(new CustomEvent("simulation:viewchange"));
    }

    // Listen at the full workspace so a second finger can start outside the canvas
    // when an overlay or browser hit-testing changes the original event target.
    function isCameraGestureSurface(event) {
      const targetElement = event.target instanceof Element ? event.target : null;
      if (!targetElement || !workspace.contains(targetElement)) return false;
      // Do not hijack touches that begin on actual controls or draggable overlays.
      if (targetElement.closest(
        "button, input, select, textarea, a, [role='button'], #camera-joystick-controls, #component-library, #component-builder, #manual-controls, #manual-control-dock, #object-properties, #component-manager, #assembly-manager, #selected-component-connections, [role='dialog'], [role='menu'], [aria-modal='true'], [data-no-camera-gesture]"
      )) return false;
      return true;
    }

    function onWorkspacePointerDown(event) {
      if (window.__simulationBuilderOpen) return;
      if (window.__simulationComponentDragging) return;
      if (window.SimulationComponents && window.SimulationComponents.isDragging &&
          window.SimulationComponents.isDragging()) return;
      if (!isCameraGestureSurface(event)) return;
      onPointerDown(event);
      try { workspace.setPointerCapture(event.pointerId); } catch (error) {}
    }

    function onWorkspacePointerMove(event) {
      if (!pointers.has(event.pointerId)) return;
      onPointerMove(event);
    }

    function onWorkspacePointerUp(event) {
      if (!pointers.has(event.pointerId)) return;
      onPointerUp(event);
    }

    workspace.addEventListener("pointerdown", onWorkspacePointerDown, true);
    workspace.addEventListener("pointermove", onWorkspacePointerMove, true);
    workspace.addEventListener("pointerup", onWorkspacePointerUp, true);
    workspace.addEventListener("pointercancel", onWorkspacePointerUp, true);

    // Use native Touch Events for two-finger pinch on iOS Safari.
    // Pointer Events remain responsible for mouse/pen orbit and component interactions.
    function isAllowedCameraTouch(touch) {
      const touchTarget = touch && touch.target instanceof Element ? touch.target : null;
      if (!touchTarget || !workspace.contains(touchTarget)) return false;
      return !touchTarget.closest(
        "button, input, select, textarea, a, [role='button'], #camera-joystick-controls, #component-library, #component-builder, #manual-controls, #manual-control-dock, #object-properties, #component-manager, #assembly-manager, #selected-component-connections, [role='dialog'], [role='menu'], [aria-modal='true'], [data-no-camera-gesture]"
      );
    }

    function getTouchDistance(touches) {
      const first = touches[0];
      const second = touches[1];
      return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    }

    function onTouchStart(event) {
      if (window.__simulationBuilderOpen) return;
      if (window.__simulationComponentDragging) return;
      if (window.SimulationComponents && window.SimulationComponents.isDragging &&
          window.SimulationComponents.isDragging()) return;
      if (event.touches.length !== 2) return;
      if (!isAllowedCameraTouch(event.touches[0]) || !isAllowedCameraTouch(event.touches[1])) return;
      touchPinching = true;
      beginZoomGesture();
      previousTouchDistance = getTouchDistance(event.touches);
      pointers.clear();
      event.preventDefault();
    }

    function onTouchMove(event) {
      if (window.__simulationBuilderOpen) return;
      if (window.__simulationComponentDragging) return;
      if (window.SimulationComponents && window.SimulationComponents.isDragging &&
          window.SimulationComponents.isDragging()) return;
      if (!touchPinching || event.touches.length < 2) return;
      if (!isAllowedCameraTouch(event.touches[0]) || !isAllowedCameraTouch(event.touches[1])) return;
      const distance = getTouchDistance(event.touches);
      if (previousTouchDistance > 0 && distance > 0) {
        zoomBy(previousTouchDistance / distance);
        canvas.dispatchEvent(new CustomEvent("simulation:viewchange"));
      }
      previousTouchDistance = distance;
      event.preventDefault();
    }

    function onTouchEnd(event) {
      if (!touchPinching) return;
      if (event.touches.length < 2) {
        touchPinching = false;
        previousTouchDistance = 0;
        endZoomGesture();
        pointers.clear();
      }
    }

    workspace.addEventListener("touchstart", onTouchStart, { capture: true, passive: false });
    workspace.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    workspace.addEventListener("touchend", onTouchEnd, true);
    workspace.addEventListener("touchcancel", onTouchEnd, true);

    function onWheel(event) {
      if (window.__simulationBuilderOpen) return;
      if (!isCameraGestureSurface(event)) return;
      if (window.__simulationComponentDragging) return;
      if (window.SimulationComponents && window.SimulationComponents.isDragging &&
          window.SimulationComponents.isDragging()) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? workspace.clientHeight : 1;
      zoomBy(Math.exp(event.deltaY * unit * 0.0015));
      endZoomGesture();
      canvas.dispatchEvent(new CustomEvent("simulation:viewchange"));
    }
    workspace.addEventListener("wheel", onWheel, { capture: true, passive: false });
    window.addEventListener("resize", scheduleResize);
    window.addEventListener("orientationchange", scheduleResize);
    window.addEventListener("pageshow", scheduleResize);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", scheduleResize, { passive: true });

    // A separate joystick overlay keeps camera gestures and component controls independent.
    const joystickRoot = document.createElement("section");
    joystickRoot.id = "camera-joystick-controls";
    joystickRoot.setAttribute("aria-label", "שליטה במצלמה");
    joystickRoot.innerHTML =
      '<button type="button" id="camera-joystick-toggle" aria-expanded="false">הצג ג\'ויסטיק</button>' +
      '<div id="camera-joystick-panel" hidden>' +
        '<div id="camera-joystick-drag" aria-label="גרור כדי להזיז את הג\'ויסטיק">גרור להזזה</div>' +
        '<div id="camera-joystick-pad" role="application" aria-label="ג\'ויסטיק: ימינה ושמאלה לסיבוב, קדימה ואחורה לתנועה">' +
          '<div id="camera-joystick-thumb"></div>' +
        '</div>' +
        '<button type="button" id="camera-joystick-reset">איפוס מצלמה</button>' +
      '</div>';
    workspace.appendChild(joystickRoot);

    const joystickToggle = joystickRoot.querySelector("#camera-joystick-toggle");
    const joystickPanel = joystickRoot.querySelector("#camera-joystick-panel");
    const joystickPad = joystickRoot.querySelector("#camera-joystick-pad");
    const joystickThumb = joystickRoot.querySelector("#camera-joystick-thumb");
    const joystickDrag = joystickRoot.querySelector("#camera-joystick-drag");
    const joystickReset = joystickRoot.querySelector("#camera-joystick-reset");
    let joystickPointerId = null;
    let joystickX = 0;
    let joystickY = 0;
    let joystickFrame = 0;
    let joystickLastTime = 0;
    let dragPointerId = null;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let joystickWasDragged = false;

    function clampJoystickPosition() {
      if (!joystickWasDragged) return;
      const bounds = workspace.getBoundingClientRect();
      const rootRect = joystickRoot.getBoundingClientRect();
      const maxLeft = Math.max(8, bounds.width - rootRect.width - 8);
      const maxTop = Math.max(8, bounds.height - rootRect.height - 8);
      const currentLeft = Number.parseFloat(joystickRoot.style.left) || 8;
      const currentTop = Number.parseFloat(joystickRoot.style.top) || 8;
      const left = Math.min(maxLeft, Math.max(8, currentLeft));
      const top = Math.min(maxTop, Math.max(8, currentTop));
      joystickRoot.style.left = left + "px";
      joystickRoot.style.top = top + "px";
      joystickRoot.style.right = "auto";
      joystickRoot.style.bottom = "auto";
    }

    function stopJoystick() {
      joystickPointerId = null;
      joystickX = 0;
      joystickY = 0;
      joystickLastTime = 0;
      if (joystickFrame) window.cancelAnimationFrame(joystickFrame);
      joystickFrame = 0;
      joystickThumb.style.transform = "translate(0px, 0px)";
    }

    function joystickTick(time) {
      joystickFrame = 0;
      if (window.__simulationBuilderOpen) { stopJoystick(); return; }
      if (joystickPointerId === null || document.visibilityState === "hidden") return;
      const delta = joystickLastTime ? Math.min((time - joystickLastTime) / 1000, 0.05) : 0;
      joystickLastTime = time;

      // Horizontal input strafes sideways without rotating the camera.
      // Vertical input moves forward and backward relative to the current view.
      const sideways = joystickX * 3.2 * delta;
      const forward = -joystickY * 3.2 * delta;
      target.x += Math.cos(theta) * sideways - Math.sin(theta) * forward;
      target.z += -Math.sin(theta) * sideways - Math.cos(theta) * forward;
      clampTarget();
      if (joystickX !== 0 || joystickY !== 0) updateCamera();
      joystickFrame = window.requestAnimationFrame(joystickTick);
    }

    function updateJoystickPosition(event) {
      const rect = joystickPad.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const maxRadius = Math.max(1, rect.width * 0.34);
      let dx = event.clientX - centerX;
      let dy = event.clientY - centerY;
      const distance = Math.hypot(dx, dy);
      if (distance > maxRadius) {
        dx = dx / distance * maxRadius;
        dy = dy / distance * maxRadius;
      }
      // Ignore tiny finger drift independently on each axis.
      const normalizedX = dx / maxRadius;
      const normalizedY = dy / maxRadius;
      const deadZone = 0.14;
      joystickX = Math.abs(normalizedX) < deadZone
        ? 0
        : Math.sign(normalizedX) * (Math.abs(normalizedX) - deadZone) / (1 - deadZone);
      joystickY = Math.abs(normalizedY) < deadZone
        ? 0
        : Math.sign(normalizedY) * (Math.abs(normalizedY) - deadZone) / (1 - deadZone);
      joystickThumb.style.transform = "translate(" + dx + "px, " + dy + "px)";
    }

    function onJoystickDown(event) {
      if (window.__simulationBuilderOpen) return;
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      joystickPointerId = event.pointerId;
      try { joystickPad.setPointerCapture(event.pointerId); } catch (error) {}
      updateJoystickPosition(event);
      if (!joystickFrame) joystickFrame = window.requestAnimationFrame(joystickTick);
    }

    function onJoystickMove(event) {
      if (event.pointerId !== joystickPointerId) return;
      event.preventDefault();
      event.stopPropagation();
      updateJoystickPosition(event);
    }

    function onJoystickUp(event) {
      if (event.pointerId !== joystickPointerId) return;
      event.preventDefault();
      event.stopPropagation();
      stopJoystick();
    }

    function onToggleJoystick() {
      const show = joystickPanel.hidden;
      joystickPanel.hidden = !show;
      joystickToggle.textContent = show ? "הסתר ג\'ויסטיק" : "הצג ג\'ויסטיק";
      joystickToggle.setAttribute("aria-expanded", String(show));
      if (!show) stopJoystick();
    }

    function onDragStart(event) {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      dragPointerId = event.pointerId;
      const rect = joystickRoot.getBoundingClientRect();
      dragOffsetX = event.clientX - rect.left;
      dragOffsetY = event.clientY - rect.top;
      try { joystickDrag.setPointerCapture(event.pointerId); } catch (error) {}
    }

    function onDragMove(event) {
      if (event.pointerId !== dragPointerId) return;
      event.preventDefault();
      const bounds = workspace.getBoundingClientRect();
      const rootRect = joystickRoot.getBoundingClientRect();
      const maxLeft = Math.max(8, bounds.width - rootRect.width - 8);
      const maxTop = Math.max(8, bounds.height - rootRect.height - 8);
      const requestedLeft = event.clientX - bounds.left - dragOffsetX;
      const requestedTop = event.clientY - bounds.top - dragOffsetY;
      const left = Math.min(maxLeft, Math.max(8, requestedLeft));
      const top = Math.min(maxTop, Math.max(8, requestedTop));
      joystickWasDragged = true;
      joystickRoot.style.left = left + "px";
      joystickRoot.style.top = top + "px";
      joystickRoot.style.right = "auto";
      joystickRoot.style.bottom = "auto";
    }

    function onDragEnd(event) {
      if (event.pointerId === dragPointerId) dragPointerId = null;
    }

    function onJoystickReset(event) {
      if (window.__simulationBuilderOpen) return;
      event.preventDefault();
      event.stopPropagation();
      reset();
    }

    joystickToggle.addEventListener("click", onToggleJoystick);
    joystickPad.addEventListener("pointerdown", onJoystickDown);
    joystickPad.addEventListener("pointermove", onJoystickMove);
    joystickPad.addEventListener("pointerup", onJoystickUp);
    joystickPad.addEventListener("pointercancel", onJoystickUp);
    joystickDrag.addEventListener("pointerdown", onDragStart);
    joystickDrag.addEventListener("pointermove", onDragMove);
    joystickDrag.addEventListener("pointerup", onDragEnd);
    joystickDrag.addEventListener("pointercancel", onDragEnd);
    joystickReset.addEventListener("click", onJoystickReset);

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") stopJoystick();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    function focusOn(object) {
      const bounds = objectBounds(object);
      if (!bounds) return;
      focusObject = object;
      bounds.getCenter(target);
      clampTarget();
      phi = THREE.MathUtils.clamp(phi, 0.55, 1.25);
      radius = THREE.MathUtils.clamp(fitDistance(bounds, 1.18), 2.8, 18);
      endZoomGesture();
      updateCamera();
      updateFocusIndicator();
      canvas.dispatchEvent(new CustomEvent("simulation:viewchange"));
    }

    function setFocusObject(object) {
      focusObject = object || null;
      endZoomGesture();
      updateFocusIndicator();
    }

    // Edge indicator: if the selected component centre leaves the frame
    // (zoom, orbit, joystick or a drag), a small arrow button at the
    // nearest edge points toward it and centres it when tapped.
    const focusIndicator = document.createElement("button");
    focusIndicator.type = "button";
    focusIndicator.id = "camera-focus-indicator";
    focusIndicator.hidden = true;
    focusIndicator.setAttribute("aria-label", "מרכז את הרכיב הנבחר");
    focusIndicator.setAttribute("data-no-camera-gesture", "");
    focusIndicator.innerHTML = '<span aria-hidden="true">➤</span>';
    workspace.appendChild(focusIndicator);
    ["pointerdown", "pointermove", "pointerup", "pointercancel",
     "touchstart", "touchmove", "touchend", "touchcancel",
     "mousedown", "mousemove", "mouseup", "wheel", "dblclick", "contextmenu"]
      .forEach(function (type) {
        focusIndicator.addEventListener(type, function (event) { event.stopPropagation(); },
          type === "wheel" || type.indexOf("touch") === 0 ? { passive: true } : false);
      });
    focusIndicator.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (focusObject) focusOn(focusObject);
    });

    function updateFocusIndicator() {
      const bounds = objectBounds(focusObject);
      if (!bounds) { focusIndicator.hidden = true; return; }
      const center = bounds.getCenter(new THREE.Vector3());
      const cameraSpace = center.clone().applyMatrix4(camera.matrixWorldInverse);
      const projected = center.clone().project(camera);
      const behind = cameraSpace.z > -camera.near;
      const outside = behind || Math.abs(projected.x) > 0.92 || Math.abs(projected.y) > 0.88;
      if (!outside) { focusIndicator.hidden = true; return; }
      let directionX = behind ? -cameraSpace.x : projected.x;
      let directionY = behind ? cameraSpace.y : -projected.y;
      if (Math.hypot(directionX, directionY) < 0.001) { directionX = 0; directionY = 1; }
      const rect = workspace.getBoundingClientRect();
      const marginX = 36;
      const marginTop = 82;
      const marginBottom = 82;
      const x = THREE.MathUtils.clamp(
        (projected.x * 0.5 + 0.5) * rect.width, marginX, Math.max(marginX, rect.width - marginX));
      const y = THREE.MathUtils.clamp(
        (-projected.y * 0.5 + 0.5) * rect.height, marginTop, Math.max(marginTop, rect.height - marginBottom));
      focusIndicator.style.left = x + "px";
      focusIndicator.style.top = y + "px";
      const angle = Math.atan2(directionY, directionX);
      focusIndicator.querySelector("span").style.transform = "rotate(" + angle + "rad)";
      focusIndicator.hidden = false;
    }

    function getViewState() {
      return { target: target.toArray(), theta: theta, phi: phi, radius: radius };
    }

    function setViewState(state) {
      if (!state || typeof state !== "object") return;
      if (Array.isArray(state.target) && state.target.length >= 3) target.fromArray(state.target);
      if (Number.isFinite(state.theta)) theta = state.theta;
      if (Number.isFinite(state.phi)) phi = state.phi;
      if (Number.isFinite(state.radius)) radius = state.radius;
      updateCamera();
    }

    function reset() {
      target.set(0, 0, 0);
      radius = initialPosition.length();
      theta = Math.atan2(initialPosition.x, initialPosition.z);
      phi = Math.acos(initialPosition.y / initialPosition.length());
      updateCamera();
      canvas.dispatchEvent(new CustomEvent("simulation:viewchange"));
    }

    resize();
    updateCamera();

    return {
      camera: camera,
      resize: resize,
      focusOn: focusOn,
      setFocusObject: setFocusObject,
      updateFocusIndicator: updateFocusIndicator,
      getTarget: function () { return target.clone(); },
      reset: reset,
      getViewState: getViewState,
      setViewState: setViewState,
      dispose: function () {
        stopJoystick();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        joystickToggle.removeEventListener("click", onToggleJoystick);
        joystickPad.removeEventListener("pointerdown", onJoystickDown);
        joystickPad.removeEventListener("pointermove", onJoystickMove);
        joystickPad.removeEventListener("pointerup", onJoystickUp);
        joystickPad.removeEventListener("pointercancel", onJoystickUp);
        joystickDrag.removeEventListener("pointerdown", onDragStart);
        joystickDrag.removeEventListener("pointermove", onDragMove);
        joystickDrag.removeEventListener("pointerup", onDragEnd);
        joystickDrag.removeEventListener("pointercancel", onDragEnd);
        joystickReset.removeEventListener("click", onJoystickReset);
        if (joystickRoot.parentNode) joystickRoot.parentNode.removeChild(joystickRoot);
        window.removeEventListener("resize", scheduleResize);
        window.removeEventListener("orientationchange", scheduleResize);
        window.removeEventListener("pageshow", scheduleResize);
        if (window.visualViewport) window.visualViewport.removeEventListener("resize", scheduleResize);
        if (resizeObserver) resizeObserver.disconnect();
        if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
        workspace.removeEventListener("pointerdown", onWorkspacePointerDown, true);
        workspace.removeEventListener("pointermove", onWorkspacePointerMove, true);
        workspace.removeEventListener("pointerup", onWorkspacePointerUp, true);
        workspace.removeEventListener("pointercancel", onWorkspacePointerUp, true);
        workspace.removeEventListener("touchstart", onTouchStart, true);
        workspace.removeEventListener("touchmove", onTouchMove, true);
        workspace.removeEventListener("touchend", onTouchEnd, true);
        workspace.removeEventListener("touchcancel", onTouchEnd, true);
        workspace.removeEventListener("wheel", onWheel, true);
        if (focusIndicator.parentNode) focusIndicator.parentNode.removeChild(focusIndicator);
        focusObject = null;
        touchPinching = false;
        previousTouchDistance = 0;
        endZoomGesture();
        pointers.clear();
      }
    };
  }

  window.SimulationCamera = { create: createCamera };
})();