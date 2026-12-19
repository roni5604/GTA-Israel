// phys.js -> window.PHYS: Jolt Physics (jrouwe/JoltPhysics): rigid bodies for props, debris and ragdolls.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.PHYS = ENG.register('phys', { ready: false });
  ENG.setStatus('phys', 'off');
})();
