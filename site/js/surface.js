// surface.js -> window.SURF: surface materials: Material Maker textures and Terrain3D shading techniques.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.SURF = ENG.register('surface', { ready: false });
  ENG.setStatus('surface', 'off');
})();
