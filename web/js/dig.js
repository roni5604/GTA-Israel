// dig.js -> window.DIG: runtime terrain editing in the style of Voxel Tools (Zylann/godot_voxel).
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.DIG = ENG.register('dig', { ready: false });
  ENG.setStatus('dig', 'off');
})();
