// fx.js -> window.FX: Effekseer (effekseer/Effekseer): particle effects.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.FX = ENG.register('fx', { ready: false });
  ENG.setStatus('fx', 'off');
})();
