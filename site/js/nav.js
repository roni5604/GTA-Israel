// nav.js -> window.NAV: Recast Navigation (recastnavigation/recastnavigation): navigation mesh and path finding for people.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.NAV = ENG.register('nav', { ready: false });
  ENG.setStatus('nav', 'off');
})();
