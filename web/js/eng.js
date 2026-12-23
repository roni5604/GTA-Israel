// eng.js -> window.ENG: the small layer that connects the game (index.html) to the engine libraries in web/lib/.
// The game emits events and asks single "takeover" handlers; each library module (phys, fx, nav, anim, surface, post, dig...)
// listens and plugs itself in. A module that fails to load changes nothing: the game keeps its built-in behaviour.
// See docs/libs_interface.md for the list of events, handlers and the game context.
(function () {
  'use strict';
  var L = {}, q = new URLSearchParams(location.search);
  var off = {}, saved = {};
  try { saved = JSON.parse(localStorage.getItem('am_libs') || '{}') || {}; } catch (_) {}
  (q.get('off') || '').split(',').forEach(function (k) { if (k) off[k.trim()] = true; });
  var onlyQ = q.get('only'), only = onlyQ == null ? null : onlyQ.split(',').map(function (s) { return s.trim(); });
  var TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  var ENG = {
    TOUCH: TOUCH,
    // 'low': phones and weak GPUs (cheap paths only). 'high': desktop. Can be forced with ?tier=low|high
    tier: q.get('tier') || saved.tier || (TOUCH ? 'low' : 'high'),
    debug: q.has('libdebug'),
    base: 'lib/',            // vendored third-party builds live in web/lib/<name>/
    game: null,              // the game context, set by index.html just before 'init'
    mods: {},                // name -> module object (set by register)
    status: {},              // name -> 'off' | 'loading' | 'ready' | 'failed: ...'
    h: {},                   // takeover handlers: one provider each, see the interface doc
    items: {},               // weapon id -> function (weapon): what a 'tool' or 'throw' item does when used (the shovel, the grenade)
    // is a module allowed to run? (?off=phys,fx  or  ?only=fx  or the saved settings of the options screen)
    enabled: function (name) { if (off[name]) return false; if (only) return only.indexOf(name) >= 0; return saved[name] !== false; },
    setEnabled: function (name, v) { saved[name] = !!v; try { localStorage.setItem('am_libs', JSON.stringify(saved)); } catch (_) {} },
    setTier: function (t) { saved.tier = t; try { localStorage.setItem('am_libs', JSON.stringify(saved)); } catch (_) {} },
    on: function (ev, fn) { (L[ev] || (L[ev] = [])).push(fn); return fn; },
    off: function (ev, fn) { var a = L[ev]; if (a) { var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
    // a listener that throws is reported once and removed, so one broken module cannot stop the game loop
    emit: function (ev, a, b, c, d, e, f) {
      var arr = L[ev]; if (!arr) return;
      for (var i = 0; i < arr.length; i++) {
        try { arr[i](a, b, c, d, e, f); }
        catch (e) { console.error('[eng] listener of "' + ev + '" failed and was removed:', e); arr.splice(i--, 1); }
      }
    },
    // call a takeover handler if a module installed one. Returns its result, or undefined (the game then does its own thing)
    take: function (name, a, b, c, d, e, g) {
      var f = ENG.h[name]; if (!f) return undefined;
      try { return f(a, b, c, d, e, g); } catch (err) { console.error('[eng] handler "' + name + '" failed and was removed:', err); delete ENG.h[name]; return undefined; }
    },
    register: function (name, mod) { ENG.mods[name] = mod; if (!ENG.status[name]) ENG.status[name] = ENG.enabled(name) ? 'loading' : 'off'; return mod; },
    setStatus: function (name, s) { ENG.status[name] = s; if (ENG.debug) console.info('[eng]', name, s); ENG.emit('status', name, s); },
    loadScript: function (src) {
      return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.async = true; s.onload = function () { res(); }; s.onerror = function () { rej(new Error('script failed: ' + src)); }; document.head.appendChild(s); });
    },
    // a file as 'json' or 'arrayBuffer'. A dropped connection, a file cut off in the middle or a busy server is tried again three times;
    // a file that is not there (4xx) fails at once
    load: function (url, as) {
      var wait = [400, 1200, 3000], n = 0;
      function once() {
        return fetch(url).then(function (r) {
          if (r.ok) return r[as || 'json']();
          var e = new Error(url + ': HTTP ' + r.status); e.final = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429; throw e;
        }).catch(function (e) { if (e.final || n >= wait.length) throw e; return new Promise(function (res) { setTimeout(res, wait[n++]); }).then(once); });
      }
      return once();
    },
    // ES module build of a library: resolves to its namespace object
    loadModule: function (src) { return import(new URL(src, document.baseURI).href); },
    // run a module's async start without ever letting it break the game; records the status
    start: function (name, fn) {
      if (!ENG.enabled(name)) { ENG.setStatus(name, 'off'); return Promise.resolve(false); }
      ENG.setStatus(name, 'loading');
      return Promise.resolve().then(fn).then(function () { ENG.setStatus(name, 'ready'); return true; },
        function (e) { console.warn('[eng] ' + name + ' not available:', e && e.message || e); ENG.setStatus(name, 'failed: ' + (e && e.message || e)); return false; });
    },
    // async preparation that must finish before the world is built (decoders, textures, animation data). Each gets the boot context.
    pre: [],
    before: function (fn) { ENG.pre.push(fn); },
    runBefore: function (ctx, ms) {
      var all = Promise.all(ENG.pre.map(function (fn) { return Promise.resolve().then(function () { return fn(ctx); }).catch(function (e) { console.warn('[eng] preparation failed:', e && e.message || e); }); }));
      return Promise.race([all, new Promise(function (res) { setTimeout(res, ms || 12000); })]);
    },
    // small deterministic random for modules (never Math.random for anything that must repeat)
    rng: function (seed) { var s = seed >>> 0 || 1; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  };
  window.ENG = ENG;
})();
