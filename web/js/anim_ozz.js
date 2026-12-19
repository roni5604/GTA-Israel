// anim_ozz.js -> window.OZZANIM: ozz-animation (guillaumeblanc/ozz-animation): skeletal animation sampling and blending in WebAssembly.
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.OZZANIM = ENG.register('anim', { ready: false });
  ENG.setStatus('anim', 'off');
})();
