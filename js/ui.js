/* Basic navigation state for the app shell. */
(function () {
  "use strict";

  function initializeNavigation() {
    const buttons = Array.from(document.querySelectorAll("#bottom-nav button"));
    if (!buttons.length) return;

    buttons.forEach(function (button, index) {
      button.setAttribute("aria-pressed", index === 0 ? "true" : "false");
      button.addEventListener("click", function () {
        buttons.forEach(function (item) {
          item.setAttribute("aria-pressed", item === button ? "true" : "false");
        });
      });
    });
  }

  window.SimulationUI = {
    initialize: initializeNavigation
  };
})();
