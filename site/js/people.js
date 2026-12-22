// people.js -> window.PEOPLE: the realistic people of the game (built offline by tools/people from CC0 MakeHuman data).
// people.bin holds everybody's geometry in three levels of detail; each person has one colour and one relief atlas, so a figure is one draw call.
// The bones carry the names and rest rotations of the Universal Animation Library, but their lengths are the person's own:
// clips turn the bones, and only the pelvis is moved, scaled to the leg length (model.rt, see js/anim_ozz.js).
(function () {
  'use strict';
  var T3 = window.THREE, P = window.PEOPLE = { ready: false, models: {}, list: [], lodAt: window.ENG && ENG.tier === 'low' ? [3, 14] : [8, 22], base: 'models/people/' }, LOW = window.ENG && ENG.tier === 'low';
  if (window.ENG) ENG.register('people', P);
  var WHITE = 0xffffff, TEX = {};
  function tex(url, srgb, fallback) {
    if (TEX[url]) return TEX[url];
    var c = document.createElement('canvas'); c.width = c.height = 2; var x = c.getContext('2d'); x.fillStyle = fallback; x.fillRect(0, 0, 2, 2);            // a plain colour until the picture arrives
    var t = TEX[url] = new T3.Texture(c); t.needsUpdate = true; if (srgb) t.encoding = T3.sRGBEncoding; t.generateMipmaps = true; t.minFilter = T3.LinearMipmapLinearFilter; t.anisotropy = LOW ? 2 : 6;
    t.loaded = new Promise(function (res) { t.fetch = function () { t.fetch = null; var im = new Image(); im.decoding = 'async'; im.onload = function () { t.image = im; t.needsUpdate = true; res(true); }; im.onerror = function () { console.warn('[people] missing texture', url); res(false); }; im.src = url; }; });
    return t;
  }
  // slots: 1 top, 2 bottom, 3 hair and brows, 4 skin. The atlas is neutral there and the figure's own colours multiply it
  function tint(sh, U) {
    sh.uniforms.uTint = U;
    sh.vertexShader = 'attribute vec2 aPR; varying vec2 vPR;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vPR = vec2(aPR.x, aPR.y);');
    sh.fragmentShader = 'uniform vec3 uTint[5]; varying vec2 vPR;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n { int sl = int(vPR.x + 0.5); vec3 tn = sl == 1 ? uTint[1] : sl == 2 ? uTint[2] : sl == 3 ? uTint[3] : sl == 4 ? uTint[4] : vec3(1.0); diffuseColor.rgb *= tn; }')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vPR.y, 0.05, 1.0);')
      // hair cards look the same from both sides
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#if defined(STANDARD) && defined(DOUBLE_SIDED)\n if (vPR.x > 2.5 && vPR.x < 3.5) { normal *= faceDirection; geometryNormal = normal; }\n#endif').replace(/\( gl_FrontFacing \)/g, '( gl_FrontFacing || ( vPR.x > 2.5 && vPR.x < 3.5 ) )')
      // light passes a little way through skin and hair: soft, slightly red shadow edges
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0 && defined(STANDARD)\n if (vPR.x > 2.5) { float nl = dot(normal, directionalLights[0].direction); float wr = smoothstep(-0.45, 0.25, nl) - smoothstep(-0.05, 0.6, nl); reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(0.16, 0.055, 0.03) * wr; }\n#endif');
  }
  var col = function (h) { return new T3.Color(h == null ? WHITE : h).convertSRGBToLinear(); };
  P.material = function (M, c) {
    c = c || {}; var d = M.meta.colors || {}, U = { value: [col(), col(c.top != null ? c.top : d.top), col(c.bottom != null ? c.bottom : d.bottom), col(c.hair != null ? c.hair : d.hair), col(c.skin != null ? c.skin : WHITE)] }, o = { map: M.map, skinning: true, alphaTest: 0.42, side: T3.DoubleSide, shadowSide: T3.DoubleSide }, m;
    if (LOW) m = new T3.MeshLambertMaterial(o); else { o.normalMap = M.nor; o.roughness = 1; o.metalness = 0; m = new T3.MeshStandardMaterial(o); m.normalScale.set(0.9, 0.9); }
    m.onBeforeCompile = function (sh) { tint(sh, U); }; m.customProgramCacheKey = function () { return 'people'; }; m.tint = U.value; m.person = M; return m;
  };
  P.recolor = function (m, slot, hex) { m.tint[slot].copy(col(hex)); };
  async function decode(buf) {
    var D = (await ENG.loadModule(ENG.base + 'meshopt/meshopt_decoder.mjs')).MeshoptDecoder; await D.ready;
    var dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x504f4550) throw new Error('not a people file'); var H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, dv.getUint32(4, true)))), B = dv.getUint32(8, true);
    var part = function (r, n, st, mode) { var o = new Uint8Array(n * st); D.decodeGltfBuffer(o, n, st, new Uint8Array(buf, B + r[0], r[1]), mode); return o; };
    for (var name in H.people) {
      var h = H.people[name], n = h.n, p16 = new Uint16Array(part(h.pos, n, 8, 'ATTRIBUTES').buffer), n8 = new Int8Array(part(h.nor, n, 4, 'ATTRIBUTES').buffer), uv = new Uint16Array(part(h.uv, n, 4, 'ATTRIBUTES').buffer), jo = part(h.jo, n, 4, 'ATTRIBUTES'), we = part(h.we, n, 4, 'ATTRIBUTES');
      var pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), pr = new Float32Array(n * 2), i, k;
      for (i = 0; i < n; i++) { for (k = 0; k < 3; k++) { pos[i * 3 + k] = h.lo[k] + p16[i * 4 + k] / 65535 * (h.hi[k] - h.lo[k]); nor[i * 4 + k] = n8[i * 4 + k]; } pr[i * 2] = p16[i * 4 + 3]; pr[i * 2 + 1] = n8[i * 4 + 3] / 127; }
      var A = { position: new T3.BufferAttribute(pos, 3), normal: new T3.InterleavedBufferAttribute(new T3.InterleavedBuffer(nor, 4), 3, 0, true), uv: new T3.BufferAttribute(uv, 2, true), skinIndex: new T3.BufferAttribute(jo, 4), skinWeight: new T3.BufferAttribute(we, 4, true), aPR: new T3.BufferAttribute(pr, 2) };
      var lods = h.lods.map(function (l) { var ix = new Uint32Array(part([l[1], l[2]], l[0], 4, 'TRIANGLES').buffer), g = new T3.BufferGeometry(); for (var a in A) g.setAttribute(a, A[a]); g.setIndex(new T3.BufferAttribute(n < 65536 ? Uint16Array.from(ix) : ix, 1)); g.boundingSphere = new T3.Sphere(new T3.Vector3(0, h.height / 2, 0), h.height); g.boundingBox = new T3.Box3(new T3.Vector3().fromArray(h.lo), new T3.Vector3().fromArray(h.hi)); return g; });
      P.models[name] = model(name, h, H, lods); P.list.push(name);
    }
  }
  function model(name, h, H, lods) {
    var root = new T3.Bone(), scene = new T3.Group(), by = { root: root }, bones = [], inv = [], i, k; root.name = 'root'; root.position.fromArray(H.root.t); root.quaternion.fromArray(H.root.q); scene.add(root);
    for (i = 0; i < H.bones.length; i++) { var b = new T3.Bone(); b.name = H.bones[i]; b.position.fromArray(h.joints, i * 3); b.quaternion.fromArray(H.quat[i]); by[H.parent[i]].add(b); by[b.name] = b; bones.push(b); var e = h.ibm.slice(i * 12, i * 12 + 12), m = new T3.Matrix4(); m.set(e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7], e[8], e[9], e[10], e[11], 0, 0, 0, 1); inv.push(m); }
    var M = { name: name, scene: scene, kind: 'q', real: true, scale: 1, hand: 'hand_r', lods: lods, meta: h.meta || {}, height: h.height, rt: { bone: 'pelvis', scale: h.scale }, clips: {} };
    M.load = function () { if (M.map) return M; var bg = M.meta.avg || '#8a6f5c'; M.map = tex(P.base + name + (LOW ? '_s' : '') + '.webp', true, bg); if (!LOW) M.nor = tex(P.base + name + '_n.webp', false, '#8080ff'); return M; };
    M.load(); var body = new T3.SkinnedMesh(lods[0], P.material(M)); body.name = 'BODY'; body.bind(new T3.Skeleton(bones, inv), new T3.Matrix4()); body.frustumCulled = false; scene.add(body); return M;
  }
  // the clips for three's own mixer (when the ozz module is off): bone lengths stay the person's, the pelvis follows the leg length
  P.setClips = function (clips) {
    var ozz = false, k; for (k in clips) { ozz = clips[k].ozz >= 0; break; } var base = {};
    if (!ozz) for (k in clips) { var c = clips[k]; base[k] = { d: c.duration, keep: c.tracks.filter(function (t) { return /quaternion$/.test(t.name) && !/leaf/.test(t.name); }), pel: c.tracks.filter(function (t) { return /pelvis\.position$/.test(t.name); })[0] }; }
    P.list.forEach(function (n) { var M = P.models[n], o = M.clips = {}; for (var k in clips) { if (ozz) { o[k] = clips[k]; continue; } var b = base[k], tr = b.keep.slice(); if (b.pel) tr.push(new T3.VectorKeyframeTrack(b.pel.name, b.pel.times, Float32Array.from(b.pel.values, function (v) { return v * M.rt.scale; }))); o[k] = new T3.AnimationClip(k, b.d, tr); } });
  };
  P.want = function (M) { if (M.asked) return M; M.asked = true; [M.map, M.nor].forEach(function (t) { if (t && t.fetch) t.fetch(); }); return M; };            // pictures are fetched when a person first comes near
  P.setLod = function (u, d, hero) { if (d < 70 && !u.person.asked) P.want(u.person); if (hero) d *= LOW ? 0.25 : 0.4; var L = u.lods, a = P.lodAt, k = d < a[0] ? 0 : d < a[1] ? 1 : 2; if (k !== u.lod) { if (u.lod != null && Math.abs(d - a[Math.min(k, u.lod)]) < 0.8) return; u.lod = k; u.body.geometry = L[k]; } };
  P.load = async function (first) {
    var r = await fetch(P.base + 'people.bin'); if (!r.ok) throw new Error('people.bin: HTTP ' + r.status); await decode(await r.arrayBuffer()); P.ready = true;
    await Promise.all((first || []).filter(function (n) { return P.models[n]; }).map(function (n) { return P.want(P.models[n]).map.loaded; }));
    var rest = P.list.slice(), next = function () { var n = rest.shift(); if (n) P.want(P.models[n]).map.loaded.then(function () { setTimeout(next, 60); }); }; setTimeout(function () { next(); next(); }, 6000);            // everybody else quietly, once the game runs
    ENG.setStatus('people', 'ready'); return P;
  };
})();
