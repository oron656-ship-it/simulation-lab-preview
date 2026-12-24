/* Simulation Lab - Scene Engine
   Restored complete scene module. */
(function () {
  "use strict";

  function createScene(workspace) {
    const THREE = window.THREE;
    if (!THREE) throw new Error("Three.js לא נטען");
    if (!workspace) throw new Error("אזור העבודה לא נמצא");
    if (!window.SimulationAxes || typeof window.SimulationAxes.create !== "function") {
      throw new Error("js/axes.js לא נטען לפני js/scene.js");
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xc7d0d7);
    // No fog: engineering view stays sharp at every distance.

    const initialCamera = new THREE.Vector3(3, 3, 5);
    const canvas = document.createElement("canvas");
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    const isMobileDevice = (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
      (window.navigator && window.navigator.maxTouchPoints > 0);
    // Lower the render buffer on touch devices to protect mobile GPU memory.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.35 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    // Real-time soft shadows are expensive on iPhone Safari; keep them for desktop.
    renderer.shadowMap.enabled = !isMobileDevice;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    workspace.prepend(canvas);

    const cameraController = window.SimulationCamera.create({
      THREE: THREE,
      canvas: canvas,
      workspace: workspace,
      renderer: renderer,
      initialPosition: initialCamera
    });
    const camera = cameraController.camera;

    const hemisphere = new THREE.HemisphereLight(0xffffff, 0x9aa7b2, 1.65);
    scene.add(hemisphere);
    const ambient = new THREE.AmbientLight(0xffffff, 0.45);
    scene.add(ambient);
    const light = new THREE.DirectionalLight(0xffffff, 2.4);
    light.position.set(5, 9, 6);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = 30;
    light.shadow.bias = -0.0002;
    scene.add(light);
    const fillLight = new THREE.DirectionalLight(0xd7e9ff, 0.8);
    fillLight.position.set(-6, 4, -4);
    scene.add(fillLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0xd5dce1, roughness: 0.96, metalness: 0 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.015;
    floor.receiveShadow = true;
    scene.add(floor);

    // Work-area grid: 20 x 20 m (40 cells of 0.5 m), x/z in [-10, 10].
    // Components are blocked from leaving this rectangle (components.js).
    const GRID_SIZE = 20;
    const grid = new THREE.GridHelper(GRID_SIZE, 40, 0x7e8d98, 0xb2bdc5);
    grid.position.y = 0.006;
    scene.add(grid);

    const axes = window.SimulationAxes.create(THREE);
    scene.add(axes);

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const cubeMaterial = new THREE.MeshStandardMaterial({
      color: 0x3a8eef,
      metalness: 0.2,
      roughness: 0.3
    });
    const cube = new THREE.Mesh(geometry, cubeMaterial);
    cube.castShadow = true;
    cube.receiveShadow = true;
    cube.position.y = 0.5;
    scene.add(cube);

    // Scene animation state remains owned by the scene module.
    let running = false;
    let contextLost = false;
    let rotating = true;
    let lastTime = 0;
    let animationFrameId = 0;
    let balanceResetTimer = 0;
    let renderErrorReported = false;
    const renderUpdaters = new Set();
    const sceneDisposers = new Set();

    const runtimeStatus = document.createElement("div");
    runtimeStatus.setAttribute("role", "status");
    runtimeStatus.setAttribute("aria-live", "polite");
    runtimeStatus.style.cssText = "display:none;position:absolute;z-index:40;top:calc(env(safe-area-inset-top) + 12px);left:12px;right:12px;padding:12px;border:1px solid #d69b42;border-radius:12px;background:rgba(35,27,12,.96);color:#fff;text-align:center;font:14px/1.5 sans-serif;pointer-events:none;";
    runtimeStatus.textContent = "המערכת הגרפית מתאוששת. נא להמתין…";
    workspace.appendChild(runtimeStatus);

    function showRuntimeStatus(message) {
      runtimeStatus.textContent = message;
      runtimeStatus.style.display = "block";
    }

    function hideRuntimeStatus() {
      runtimeStatus.style.display = "none";
    }

    function isPageVisible() {
      return document.visibilityState !== "hidden";
    }

    function pauseAnimation() {
      running = false;
      if (animationFrameId) window.cancelAnimationFrame(animationFrameId);
      animationFrameId = 0;
      lastTime = 0;
    }

    function startAnimation() {
      if (running || contextLost || !isPageVisible()) return;
      running = true;
      animationFrameId = window.requestAnimationFrame(animate);
    }

    function onContextLost(event) {
      // Allow the browser and Three.js to restore the WebGL context.
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      contextLost = true;
      pauseAnimation();
      showRuntimeStatus("החיבור הגרפי אבד. ממתין להתאוששות של Safari…");
    }

    function onContextRestored() {
      contextLost = false;
      lastTime = 0;
      cameraController.resize();
      hideRuntimeStatus();
      startAnimation();
    }

    function onVisibilityChange() {
      if (!isPageVisible()) {
        pauseAnimation();
      } else {
        startAnimation();
      }
    }

    const rotationButton = document.getElementById("rotation-toggle");
    function onRotationClick() {
      rotating = !rotating;
      if (rotationButton) {
        rotationButton.textContent = rotating ? "עצור סיבוב" : "המשך סיבוב";
        rotationButton.setAttribute("aria-pressed", String(!rotating));
      }
    }
    if (rotationButton) rotationButton.addEventListener("click", onRotationClick);

    const balanceButton = document.getElementById("balance-toggle");
    function onBalanceClick() {
      cube.rotation.set(0, 0, 0);
      cameraController.reset();
      if (balanceButton) {
        balanceButton.textContent = "הקובייה מאוזנת";
        if (balanceResetTimer) window.clearTimeout(balanceResetTimer);
        balanceResetTimer = window.setTimeout(function () {
          balanceButton.textContent = "איזון הקובייה";
          balanceResetTimer = 0;
        }, 1200);
      }
    }
    if (balanceButton) balanceButton.addEventListener("click", onBalanceClick);

    function animate(time) {
      animationFrameId = 0;
      if (!running || contextLost || !isPageVisible()) return;
      try {
        const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0;
        lastTime = time;
        if (rotating) {
          // Keep the cube upright: rotate only around the vertical Y axis.
          cube.rotation.y += delta * 0.55;
        }
        renderUpdaters.forEach(function (updater) {
          try { updater(time, delta); }
          catch (error) { console.error("Scene render updater failed:", error); }
        });
        cameraController.updateFocusIndicator();
        renderer.render(scene, camera);
        if (running && !contextLost && isPageVisible()) {
          animationFrameId = window.requestAnimationFrame(animate);
        }
      } catch (error) {
        pauseAnimation();
        showRuntimeStatus("הרינדור נעצר עקב שגיאה. נסה לטעון מחדש את האפליקציה.");
        if (!renderErrorReported && typeof window.SimulationError === "function") {
          renderErrorReported = true;
          window.SimulationError("שגיאה בזמן רינדור תלת־ממדי: " + (error && error.message ? error.message : String(error)), error);
        }
      }
    }

    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", pauseAnimation);
    window.addEventListener("pageshow", onVisibilityChange);
    startAnimation();

    return {
      scene: scene,
      camera: camera,
      renderer: renderer,
      addUpdater: function (callback) {
        if (typeof callback !== "function") return function () {};
        renderUpdaters.add(callback);
        return function () { renderUpdaters.delete(callback); };
      },
      addDisposer: function (callback) {
        if (typeof callback !== "function") return function () {};
        sceneDisposers.add(callback);
        return function () { sceneDisposers.delete(callback); };
      },
      gridSize: GRID_SIZE,
      gridHalfSize: GRID_SIZE / 2,
      focusOn: function (object) { cameraController.focusOn(object); },
      setCameraFocusObject: function (object) { cameraController.setFocusObject(object); },
      getViewTarget: function () { return cameraController.getTarget(); },
      cube: cube,
      axes: axes,
      getViewState: function () {
        return Object.assign({}, cameraController.getViewState(), {
          cubeRotation: cube.rotation.toArray(),
          rotating: rotating
        });
      },
      setViewState: function (state) {
        if (!state || typeof state !== "object") return;
        cameraController.setViewState(state);
        if (Array.isArray(state.cubeRotation) && state.cubeRotation.length >= 3) {
          cube.rotation.set(state.cubeRotation[0], state.cubeRotation[1], state.cubeRotation[2]);
        }
        if (typeof state.rotating === "boolean") rotating = state.rotating;
        if (rotationButton) {
          rotationButton.textContent = rotating ? "עצור סיבוב" : "המשך סיבוב";
          rotationButton.setAttribute("aria-pressed", String(!rotating));
        }
      },
      dispose: function () {
        pauseAnimation();
        sceneDisposers.forEach(function (dispose) {
          try { dispose(); } catch (error) { console.error("Scene disposer failed:", error); }
        });
        sceneDisposers.clear();
        renderUpdaters.clear();
        canvas.removeEventListener("webglcontextlost", onContextLost, false);
        canvas.removeEventListener("webglcontextrestored", onContextRestored, false);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("pagehide", pauseAnimation);
        window.removeEventListener("pageshow", onVisibilityChange);
        if (balanceResetTimer) window.clearTimeout(balanceResetTimer);
        balanceResetTimer = 0;
        cameraController.dispose();
        if (rotationButton) rotationButton.removeEventListener("click", onRotationClick);
        if (balanceButton) balanceButton.removeEventListener("click", onBalanceClick);
        geometry.dispose();
        cubeMaterial.dispose();
        floor.geometry.dispose();
        floor.material.dispose();
        if (grid.geometry) grid.geometry.dispose();
        if (Array.isArray(grid.material)) grid.material.forEach(function (material) { material.dispose(); });
        else if (grid.material) grid.material.dispose();
        axes.userData.dispose();
        renderer.dispose();
        if (runtimeStatus.parentNode === workspace) workspace.removeChild(runtimeStatus);
        if (canvas.parentNode === workspace) workspace.removeChild(canvas);
      }
    };
  }

  window.SimulationScene = { create: createScene };
})();
