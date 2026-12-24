/* Parametric component builder UI (stage 1: flanged spool).
   Compact RTL panel, live real-3D preview (own Three.js renderer,
   rendered on demand - no animation loop, Reduce Motion safe),
   personal library backed by IndexedDB via SimulationStorage. */
(function () {
  "use strict";

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function initialize() {
    const workspace = document.getElementById("workspace");
    const library = document.getElementById("component-library");
    const custom = window.SimulationCustomComponents;
    if (!workspace || !library || !custom || document.getElementById("component-builder")) return;
    const THREE = window.THREE;

    // ---- "הרכיבים שלי" group inside the existing library ----
    const group = document.createElement("div");
    group.id = "my-components-group";
    group.innerHTML =
      '<h3 class="component-library-group">הרכיבים שלי</h3>' +
      '<button type="button" id="open-component-builder" class="builder-open-button">＋ צור רכיב</button>' +
      '<div id="my-components-list" class="component-library-grid"></div>' +
      '<p id="my-components-empty" class="builder-hint">עדיין לא יצרת רכיבים. לחץ "צור רכיב" כדי לבנות קטע צינור עם אוגנים לפי מידות.</p>';
    const libraryStatus = library.querySelector("#component-library-status");
    library.insertBefore(group, libraryStatus || null);

    // ---- Builder panel ----
    const panel = document.createElement("section");
    panel.id = "component-builder";
    panel.dir = "rtl";
    panel.hidden = true;
    panel.setAttribute("aria-label", "יצירת רכיב פרמטרי");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("data-no-camera-gesture", "");
    panel.innerHTML =
      '<div class="builder-header"><strong>צור רכיב · בלי כתיבה, רק בחירה</strong>' +
      '<button type="button" id="close-component-builder" class="builder-close-button" aria-label="סגור בונה רכיבים בלי לשמור">✕ סגור</button></div>' +
      '<p class="builder-visual-intro">בחר תבנית או הזז מחוונים. לא צריך לדעת מידות או זוויות, ולא צריך לכתוב כלום.</p>' +
      '<div class="builder-templates" aria-label="תבניות מוכנות">' +
      '<button type="button" data-builder-template="pump">קטע למשאבה DN250</button>' +
      '<button type="button" data-builder-template="tank">קטע למכל DN200</button>' +
      '<button type="button" data-builder-template="short">קטע קצר</button>' +
      '<button type="button" data-builder-template="long">קטע ארוך</button></div>' +
      '<div id="builder-preview-wrap"><canvas id="builder-preview" aria-label="תצוגה מקדימה תלת־ממדית"></canvas>' +
      '<small>גרור על התצוגה כדי לסובב רק את המודל</small></div>' +
      '<p id="builder-auto-name" role="status"></p>' +
      '<div class="builder-visual-fields">' +
      '<section class="builder-control"><div class="builder-control-title"><span>אורך</span><strong id="builder-length-value"></strong></div>' +
      '<div class="builder-stepper"><button type="button" data-length-step="-0.5" aria-label="קצר בחצי מטר">−0.5</button>' +
      '<button type="button" data-length-step="-0.1" aria-label="קצר בעשירית מטר">−</button>' +
      '<input id="builder-length" type="range" min="0.3" max="6" step="0.1" value="1.2" aria-label="אורך במטרים">' +
      '<button type="button" data-length-step="0.1" aria-label="הארך בעשירית מטר">+</button>' +
      '<button type="button" data-length-step="0.5" aria-label="הארך בחצי מטר">+0.5</button></div>' +
      '<small>קצר ← → ארוך. התצוגה מתעדכנת מיד.</small></section>' +
      '<section class="builder-control"><div class="builder-control-title"><span>קוטר חיבור</span><strong id="builder-dn-value"></strong></div>' +
      '<div class="builder-chips" id="builder-dn-chips">' +
      custom.DN_OPTIONS.map(function (dn) {
        return '<button type="button" data-builder-dn="' + dn + '" aria-pressed="false">DN' + dn + '</button>';
      }).join("") + '</div>' +
      '<small>DN250 מתאים למשאבה ולצינור · DN200 מתאים למכל</small></section>' +
      '<section class="builder-control"><div class="builder-control-title"><span>עובי דופן</span><strong id="builder-wall-value"></strong></div>' +
      '<div class="builder-chips"><button type="button" data-wall-preset="4">דק · 4 מ״מ</button>' +
      '<button type="button" data-wall-preset="8">רגיל · 8 מ״מ</button>' +
      '<button type="button" data-wall-preset="16">עבה · 16 מ״מ</button></div>' +
      '<div class="builder-stepper builder-stepper-small"><button type="button" data-wall-step="-1" aria-label="הפחת עובי">−</button>' +
      '<input id="builder-wall" type="range" min="2" max="40" step="1" value="8" aria-label="עובי דופן במילימטרים">' +
      '<button type="button" data-wall-step="1" aria-label="הוסף עובי">+</button></div></section>' +
      '<details class="builder-optional"><summary>שם ותיאור (אופציונלי, לא חובה)</summary>' +
      '<label>שם משלך, אם בא לך <input id="builder-name" type="text" maxlength="80" placeholder="ריק = שם אוטומטי"></label>' +
      '<label>תיאור קצר <input id="builder-description" type="text" maxlength="240" placeholder="אופציונלי"></label></details>' +
      '</div>' +
      '<p id="builder-summary" role="status"></p>' +
      '<div class="builder-actions">' +
      '<button type="button" id="builder-save">שמור בספרייה שלי</button>' +
      '<button type="button" id="builder-save-add">שמור והוסף לסצנה</button>' +
      '<button type="button" id="builder-cancel" class="builder-cancel-button">ביטול — סגור בלי לשמור</button>' +
      '</div>' +
      '<p id="builder-status" role="status"></p>';
    workspace.appendChild(panel);
    // Full touch isolation: nothing inside the builder (preview drag,
    // panel scroll, fields, pinch, wheel) may reach the scene/camera.
    // Camera handlers listen on #workspace in the capture phase, so the
    // panel is also marked role=dialog/aria-modal/data-no-camera-gesture
    // and camera.js excludes #component-builder explicitly; these bubble
    // listeners are the second barrier for every other scene handler.
    ["pointerdown", "pointermove", "pointerup", "pointercancel",
     "touchstart", "touchmove", "touchend", "touchcancel",
     "mousedown", "mousemove", "mouseup", "wheel", "dblclick",
     "contextmenu", "gesturestart", "gesturechange", "gestureend"]
      .forEach(function (type) {
        const options = { passive: true };
        panel.addEventListener(type, function (event) { event.stopPropagation(); }, options);
        group.addEventListener(type, function (event) { event.stopPropagation(); }, options);
      });

    // Opening the builder freezes scene camera + component dragging
    // (camera.js / components.js check this flag); closing restores
    // exactly the previous state - the camera is never moved here.
    function openBuilder() {
      window.__simulationBuilderOpen = true;
      panel.hidden = false;
      panel.scrollTop = 0;
    }
    function closeBuilder() {
      // Simple, explicit exit: closes without saving anything.
      if (document.activeElement && panel.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      panel.hidden = true;
      window.__simulationBuilderOpen = false;
    }

    const fields = {
      name: panel.querySelector("#builder-name"),
      length: panel.querySelector("#builder-length"),
      wall: panel.querySelector("#builder-wall"),
      description: panel.querySelector("#builder-description")
    };
    const builderState = { lengthM: 1.2, nominalDiameter: 250, wallThicknessMm: 8 };
    function autoName() {
      return "קטע צינור DN" + builderState.nominalDiameter + " · " +
        (Math.round(builderState.lengthM * 10) / 10) + " מ׳";
    }
    function syncVisualControls() {
      fields.length.value = builderState.lengthM;
      fields.wall.value = builderState.wallThicknessMm;
      panel.querySelector("#builder-length-value").textContent =
        (Math.round(builderState.lengthM * 10) / 10) + " מ׳";
      panel.querySelector("#builder-dn-value").textContent = "DN" + builderState.nominalDiameter;
      panel.querySelector("#builder-wall-value").textContent = builderState.wallThicknessMm + " מ״מ";
      panel.querySelector("#builder-auto-name").textContent =
        "שם אוטומטי: " + (fields.name.value.trim() || autoName());
      panel.querySelectorAll("[data-builder-dn]").forEach(function (button) {
        const selected = Number(button.getAttribute("data-builder-dn")) === builderState.nominalDiameter;
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", selected ? "true" : "false");
      });
      panel.querySelectorAll("[data-wall-preset]").forEach(function (button) {
        const selected = Number(button.getAttribute("data-wall-preset")) === builderState.wallThicknessMm;
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", selected ? "true" : "false");
      });
    }
    function setBuilderParameters(next) {
      if (next.lengthM != null) builderState.lengthM =
        Math.max(0.3, Math.min(6, Math.round(next.lengthM * 10) / 10));
      if (next.nominalDiameter != null) builderState.nominalDiameter = Number(next.nominalDiameter);
      if (next.wallThicknessMm != null) builderState.wallThicknessMm =
        Math.max(2, Math.min(40, Math.round(next.wallThicknessMm)));
      syncVisualControls();
      refreshPreview();
    }
    const summary = panel.querySelector("#builder-summary");
    const builderStatus = panel.querySelector("#builder-status");
    const listElement = group.querySelector("#my-components-list");
    const emptyElement = group.querySelector("#my-components-empty");
    let savedDefinitions = [];
    let editingDefinition = null; // saved component being edited as a new version

    // ---- Live 3D preview (rendered only when parameters change) ----
    let preview = null;
    function ensurePreview() {
      if (preview || !THREE) return preview;
      const canvas = panel.querySelector("#builder-preview");
      const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xdfeaf5, 0x24303c, 1.15));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(2.5, 3.5, 2.5);
      scene.add(key);
      const camera = new THREE.PerspectiveCamera(42, 1.6, 0.01, 100);
      preview = {
        canvas: canvas, renderer: renderer, scene: scene, camera: camera,
        object: null, yaw: -0.65, pitch: 0.42, distance: 2.6
      };
      let dragging = null;
      canvas.addEventListener("pointerdown", function (event) {
        event.preventDefault();
        event.stopPropagation();
        dragging = { x: event.clientX, y: event.clientY };
        try { canvas.setPointerCapture(event.pointerId); } catch (error) {}
      });
      canvas.addEventListener("pointermove", function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (!dragging) return;
        preview.yaw -= (event.clientX - dragging.x) * 0.01;
        preview.pitch = Math.max(-1.2, Math.min(1.2,
          preview.pitch + (event.clientY - dragging.y) * 0.01));
        dragging = { x: event.clientX, y: event.clientY };
        renderPreview();
      });
      ["pointerup", "pointercancel"].forEach(function (type) {
        canvas.addEventListener(type, function (event) {
          event.preventDefault();
          event.stopPropagation();
          dragging = null;
        });
      });
      ["touchstart", "touchmove", "touchend", "touchcancel", "wheel"]
        .forEach(function (type) {
          canvas.addEventListener(type, function (event) {
            event.preventDefault();
            event.stopPropagation();
          }, { passive: false });
        });
      return preview;
    }
    function renderPreview() {
      if (!preview) return;
      const width = preview.canvas.clientWidth || 320;
      const height = preview.canvas.clientHeight || 180;
      preview.renderer.setSize(width, height, false);
      preview.camera.aspect = width / height;
      preview.camera.updateProjectionMatrix();
      const targetY = preview.object
        ? preview.object.userData.connectorPorts[0].position[1] : 0.2;
      preview.camera.position.set(
        Math.sin(preview.yaw) * Math.cos(preview.pitch) * preview.distance,
        targetY + Math.sin(preview.pitch) * preview.distance,
        Math.cos(preview.yaw) * Math.cos(preview.pitch) * preview.distance);
      preview.camera.lookAt(0, targetY, 0);
      preview.renderer.render(preview.scene, preview.camera);
    }
    function disposeObject(object) {
      object.traverse(function (node) {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          (Array.isArray(node.material) ? node.material : [node.material])
            .forEach(function (material) { material.dispose(); });
        }
      });
    }
    function refreshPreview() {
      const parameters = readParameters();
      const validation = custom.validateParameters(parameters);
      if (!validation.valid) {
        summary.textContent = validation.errors.join(" ");
        return;
      }
      const d = custom.derived(parameters);
      summary.textContent = "DN" + d.nominalDiameter +
        " · אורך " + parameters.lengthM + " מ׳" +
        " · קוטר אוגן " + Math.round(d.flangeOuterDiameter * 1000) + " מ״מ" +
        " · מסה בקירוב " + (Math.round(d.massKg * 10) / 10) + " ק״ג" +
        " · נפח פנימי " + Math.round(d.fluidVolumeM3 * 1000) + " ליטר";
      if (!ensurePreview()) return;
      if (preview.object) {
        preview.scene.remove(preview.object);
        disposeObject(preview.object);
      }
      preview.object = custom.build(custom.createDefinition(Object.assign({
        name: fields.name.value.trim() || autoName()
      }, parameters)), THREE);
      preview.scene.add(preview.object);
      preview.distance = Math.max(1.1, parameters.lengthM * 1.35);
      renderPreview();
    }

    function readParameters() {
      return {
        lengthM: builderState.lengthM,
        nominalDiameter: builderState.nominalDiameter,
        wallThicknessMm: builderState.wallThicknessMm
      };
    }
    function readDefinition() {
      // Editing a saved component saves a NEW version under the same
      // id; scene instances keep their embedded definition copy, so
      // they never change when the library component is edited.
      const identity = editingDefinition ? {
        id: editingDefinition.id,
        version: (editingDefinition.version || 1) + 1,
        createdAt: editingDefinition.createdAt
      } : {};
      return custom.createDefinition(Object.assign(identity, {
        name: fields.name.value.trim() || autoName(),
        category: editingDefinition && editingDefinition.category
          ? editingDefinition.category : "הרכיבים שלי",
        description: fields.description.value
      }, readParameters()));
    }

    async function refreshLibrary() {
      if (!window.SimulationStorage || !window.SimulationStorage.listCustomComponents) return;
      try {
        savedDefinitions = await window.SimulationStorage.listCustomComponents();
      } catch (error) {
        savedDefinitions = [];
      }
      listElement.innerHTML = savedDefinitions.map(function (definition) {
        const p = definition.parameters || {};
        return '<div class="my-component-row">' +
          '<button type="button" class="component-card" data-custom-add="' + escapeHtml(definition.id) + '">' +
          '<span class="component-card-icon" aria-hidden="true">━</span>' +
          '<span><strong>' + escapeHtml(definition.name) + '</strong><small>' +
          escapeHtml(definition.category || "הרכיבים שלי") + ' · DN' + escapeHtml(p.nominalDiameter) +
          ' · ' + escapeHtml(p.lengthM) + ' מ׳ · גרסה ' + escapeHtml(definition.version || 1) + '</small></span></button>' +
          '<button type="button" class="my-component-edit" data-custom-edit="' +
          escapeHtml(definition.id) + '" aria-label="ערוך רכיב">✎</button>' +
          '<button type="button" class="my-component-delete" data-custom-delete="' +
          escapeHtml(definition.id) + '" aria-label="מחק מהספרייה">✕</button></div>';
      }).join("");
      emptyElement.hidden = savedDefinitions.length > 0;
    }

    listElement.addEventListener("click", async function (event) {
      const addButton = event.target.closest("[data-custom-add]");
      const editButton = event.target.closest("[data-custom-edit]");
      const deleteButton = event.target.closest("[data-custom-delete]");
      if (editButton) {
        const definition = savedDefinitions.find(function (item) {
          return item.id === editButton.getAttribute("data-custom-edit");
        });
        if (!definition) return;
        editingDefinition = JSON.parse(JSON.stringify(definition));
        fields.name.value = definition.name || "";
        fields.description.value = definition.description || "";
        builderState.lengthM = definition.parameters.lengthM;
        builderState.nominalDiameter = definition.parameters.nominalDiameter;
        builderState.wallThicknessMm = definition.parameters.wallThicknessMm;
        openBuilder();
        syncVisualControls();
        builderStatus.textContent = "עריכת \"" + definition.name + "\" (גרסה " +
          (definition.version || 1) + "). שמירה תיצור גרסה " +
          ((definition.version || 1) + 1) + "; מופעים שכבר בסצנה לא ישתנו.";
        refreshPreview();
        return;
      }
      if (deleteButton) {
        const definition = savedDefinitions.find(function (item) {
          return item.id === deleteButton.getAttribute("data-custom-delete");
        });
        if (!definition || !window.confirm("למחוק את \"" + definition.name +
            "\" מהספרייה שלי? מופעים שכבר בסצנה יישארו.")) return;
        await window.SimulationStorage.deleteCustomComponent(definition.id);
        await refreshLibrary();
        return;
      }
      if (!addButton) return;
      const definition = savedDefinitions.find(function (item) {
        return item.id === addButton.getAttribute("data-custom-add");
      });
      const hook = window.SimulationComponentsBuilderHook;
      if (!definition || !hook || !hook.isReady()) {
        window.alert("הפרויקט עדיין נטען. המתן רגע ונסה שוב.");
        return;
      }
      hook.addCustom(definition);
    });

    async function saveDefinition() {
      const definition = readDefinition();
      await window.SimulationStorage.saveCustomComponent(definition);
      await refreshLibrary();
      return definition;
    }

    panel.querySelector("#builder-save").addEventListener("click", async function () {
      try {
        const definition = await saveDefinition();
        builderStatus.textContent = "\"" + definition.name + "\" נשמר בספרייה שלי במכשיר (גרסה " +
          definition.version + "). מופעים קיימים בסצנה לא השתנו.";
        editingDefinition = JSON.parse(JSON.stringify(definition));
      } catch (error) {
        builderStatus.textContent = error.message || "השמירה נכשלה.";
      }
    });
    panel.querySelector("#builder-save-add").addEventListener("click", async function () {
      try {
        const hook = window.SimulationComponentsBuilderHook;
        if (!hook || !hook.isReady()) {
          builderStatus.textContent = "הפרויקט עדיין נטען. המתן רגע ונסה שוב.";
          return;
        }
        const definition = await saveDefinition();
        closeBuilder();
        hook.addCustom(definition);
      } catch (error) {
        builderStatus.textContent = error.message || "השמירה נכשלה.";
      }
    });

    group.querySelector("#open-component-builder").addEventListener("click", function () {
      editingDefinition = null;
      fields.name.value = "";
      fields.description.value = "";
      builderState.lengthM = 1.2;
      builderState.nominalDiameter = 250;
      builderState.wallThicknessMm = 8;
      openBuilder();
      syncVisualControls();
      builderStatus.textContent = "";
      refreshPreview();
    });
    panel.querySelector("#close-component-builder").addEventListener("click", closeBuilder);
    panel.querySelector("#builder-cancel").addEventListener("click", closeBuilder);
    fields.length.addEventListener("input", function () {
      setBuilderParameters({ lengthM: Number(fields.length.value) });
    });
    fields.wall.addEventListener("input", function () {
      setBuilderParameters({ wallThicknessMm: Number(fields.wall.value) });
    });
    fields.name.addEventListener("input", syncVisualControls);
    panel.querySelectorAll("[data-length-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        setBuilderParameters({ lengthM: builderState.lengthM +
          Number(button.getAttribute("data-length-step")) });
      });
    });
    panel.querySelectorAll("[data-wall-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        setBuilderParameters({ wallThicknessMm: builderState.wallThicknessMm +
          Number(button.getAttribute("data-wall-step")) });
      });
    });
    panel.querySelectorAll("[data-wall-preset]").forEach(function (button) {
      button.addEventListener("click", function () {
        setBuilderParameters({ wallThicknessMm: Number(button.getAttribute("data-wall-preset")) });
      });
    });
    panel.querySelectorAll("[data-builder-dn]").forEach(function (button) {
      button.addEventListener("click", function () {
        setBuilderParameters({ nominalDiameter: Number(button.getAttribute("data-builder-dn")) });
      });
    });
    const templates = {
      pump: { lengthM: 1.2, nominalDiameter: 250, wallThicknessMm: 8 },
      tank: { lengthM: 1.2, nominalDiameter: 200, wallThicknessMm: 8 },
      short: { lengthM: 0.5, nominalDiameter: 250, wallThicknessMm: 8 },
      long: { lengthM: 3, nominalDiameter: 250, wallThicknessMm: 8 }
    };
    panel.querySelectorAll("[data-builder-template]").forEach(function (button) {
      button.addEventListener("click", function () {
        fields.name.value = "";
        setBuilderParameters(templates[button.getAttribute("data-builder-template")]);
        builderStatus.textContent = "התבנית נבחרה. אפשר לשנות במחוונים או לשמור מיד.";
      });
    });
    syncVisualControls();

    refreshLibrary();
    // The library may open before IndexedDB is ready; refresh on open too.
    const componentsButton = Array.from(document.querySelectorAll("#bottom-nav button"))
      .find(function (button) { return button.textContent.trim() === "רכיבים"; });
    if (componentsButton) componentsButton.addEventListener("click", refreshLibrary);
  }

  window.SimulationBuilder = { initialize: initialize };
})();
