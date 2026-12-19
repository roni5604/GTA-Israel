// post.js -> window.POST: rendering techniques ported from Wicked Engine (turanszkij/WickedEngine).
// Placeholder: the module is not written yet. See docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  window.POST = ENG.register('post', { ready: false });
  ENG.setStatus('post', 'off');
})();
