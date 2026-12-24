/* Application entry point. */
(function () {
  "use strict";

  function startApplication() {
    try {
      const workspace = document.getElementById("workspace");
      if (!workspace) throw new Error("לא נמצא אזור העבודה.");
      if (!window.THREE || !window.THREE.WebGLRenderer) {
        throw new Error("מנוע התלת־ממד Three.js לא נטען. בדוק את קובץ js/vendor/three.min.js.");
      }
      if (!window.SimulationScene || typeof window.SimulationScene.create !== "function") {
        throw new Error("מודול הסצנה לא נטען או שאינו תקין.");
      }
      if (window.SimulationUI) window.SimulationUI.initialize();
      const sceneApi = window.SimulationScene.create(workspace);
      if (!sceneApi || !sceneApi.renderer || !sceneApi.scene || !sceneApi.camera) {
        throw new Error("יצירת סביבת התלת־ממד נכשלה: חסרים רכיבי סצנה, מצלמה או Renderer.");
      }
      if (window.SimulationConnectionVisuals) window.SimulationConnectionVisuals.create(sceneApi);
      if (window.SimulationComponents) window.SimulationComponents.initialize(sceneApi);
      if (window.SimulationBuilder) window.SimulationBuilder.initialize();
    } catch (error) {
      console.error("Simulation Lab startup failed:", error);
      if (typeof window.SimulationError === "function") {
        window.SimulationError("הפעלת מעבדת ההדמיות נכשלה: " + (error && error.message ? error.message : String(error)), error);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startApplication, { once: true });
  } else {
    startApplication();
  }
})();