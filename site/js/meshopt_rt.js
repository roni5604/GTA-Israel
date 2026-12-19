// meshopt_rt.js -> window.MOPT: meshoptimizer (zeux/meshoptimizer): compressed models and optimised geometry.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.MOPT = ENG.register('meshopt', { ready: false });
  ENG.setStatus('meshopt', 'off');
})();
