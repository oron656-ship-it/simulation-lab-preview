/* Connections are direct flange-to-flange contact only.
   No sleeve, coupling, adapter or any extra object is ever drawn
   between two components: the two component flanges touch each other.
   This module remains as a no-op so older entry points stay harmless. */
(function () {
  "use strict";

  function create() {
    return { update: function () {}, dispose: function () {} };
  }

  window.SimulationConnectionVisuals = { create: create };
})();
