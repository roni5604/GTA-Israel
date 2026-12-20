#!/usr/bin/env node
// Model compression pipeline: assets/models (untouched sources) -> web/models (what the game ships).
// gltfpack (zeux/meshoptimizer, MIT) packs every glTF/GLB with meshopt compression (EXT_meshopt_compression) and
// quantised attributes; textures and every other file are copied byte for byte. The game finds things by name, so the
// script then proves, by numbers, that nothing the game relies on changed: node names and hierarchy, mesh and material
// names, skins, clip names, clip durations, animation curves, vertex positions, UVs, normals and skin weights.
//
//   cd tools && npm install
//   node tools/optimize_models.mjs                 pack assets/models -> web/models, then check
//   node tools/optimize_models.mjs --check         only check web/models against assets/models
//   node tools/optimize_models.mjs --out DIR       pack into another folder
//   node tools/optimize_models.mjs --json FILE     also write the report as JSON
//
// See docs/libs/meshopt.md for the reasons behind the flags.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { pack } from 'gltfpack';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const SRC = path.resolve(arg('--src') || path.join(ROOT, 'assets/models')), OUT = path.resolve(arg('--out') || path.join(ROOT, 'web/models'));
const CHECK_ONLY = argv.includes('--check'), VERBOSE = argv.includes('-v');

// ---------- what to do with each model ----------
// Shared flags:
//   -cc   meshopt compression with the stream filters (EXT_meshopt_compression, the variant three.js r128 reads)
//   -kn   keep every named node (the game looks bones up by name and attaches hair, weapons and chains to them)
//   -km   keep named materials apart (the animal loader tints materials by name)
//   -vpf  positions stay floating point: no dequantisation nodes or matrices, and the game reads body positions in metres
//   -vtf  texture coordinates stay floating point: no KHR_texture_transform added to materials
//   -vp 16  16 bits of position mantissa (about 0.01 mm on a 2 m body)
//   -tr   textures are referenced, never re-encoded or embedded (the script copies them as they are)
// Animation flags are chosen per file: the resampling rate is the source frame rate when every key sits on that grid
// (so no key moves and no clip changes length), otherwise resampling is switched off (-af 0).
const BASE = ['-cc', '-kn', '-km', '-vpf', '-vtf', '-vp', '16', '-tr'];
const RULES = [
  // The animation library is played on OTHER skeletons (male.gltf, female.gltf), whose rest pose is not the library's.
  // gltfpack drops tracks that only repeat the library's own rest pose (two thirds of all tracks: the JSON goes from 1.45 MB to 0.43 MB).
  // On another skeleton those tracks matter, so the list of them is written to asset.extras.restTracks and js/meshopt_rt.js
  // puts them back as one-key tracks when the file is loaded. The mannequin mesh is never drawn by the game: removed.
  { match: /^q\/ual1\.glb$/, flags: ['-ar', '16'], stripMeshes: true, restTracks: true },
  { match: /^q\/(male|female)\.gltf$/, flags: [] },
  { match: /^animals\/.*\.glb$/, flags: ['-ar', '16'] },
  { match: /^character-.*\.glb$/, flags: ['-ar', '16'] }
];
// tolerances of the check
const TOL = { pos: 0.0002, uv: 0.001, normalDeg: 2.5, weight: 0.012, duration: 0.0011, animT: 0.0005, animRdeg: 0.12, animS: 0.002 };

// ---------- small glTF reader (JSON + buffers, meshopt-compressed views decoded) ----------
const GLB_MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
function parseGlb(buf) {
  let json = null, bin = null, o = 12;
  while (o < buf.length) { const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4), chunk = buf.subarray(o + 8, o + 8 + len); if (type === CHUNK_JSON) json = JSON.parse(chunk.toString('utf8')); else if (type === CHUNK_BIN) bin = chunk; o += 8 + len; }
  return { json, bin };
}
function buildGlb(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
  let bn = bin || Buffer.alloc(0); if (bn.length % 4) bn = Buffer.concat([bn, Buffer.alloc(4 - bn.length % 4)]);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8), parts = [head, jh, js];
  jh.writeUInt32LE(js.length, 0); jh.writeUInt32LE(CHUNK_JSON, 4);
  if (bn.length) { bh.writeUInt32LE(bn.length, 0); bh.writeUInt32LE(CHUNK_BIN, 4); parts.push(bh, bn); }
  const total = parts.reduce((a, p) => a + p.length, 0); head.writeUInt32LE(GLB_MAGIC, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  return Buffer.concat(parts);
}
const isGlb = buf => buf.length > 12 && buf.readUInt32LE(0) === GLB_MAGIC;
function loadGltf(file) {
  const buf = fs.readFileSync(file); let json, bin = null;
  if (isGlb(buf)) ({ json, bin } = parseGlb(buf)); else json = JSON.parse(buf.toString('utf8'));
  return openGltf(json, bin, path.dirname(file), file);
}
function openGltf(json, bin, dir, file) {
  const buffers = (json.buffers || []).map(b => { if (!b.uri) return bin; if (b.uri.startsWith('data:')) return Buffer.from(b.uri.slice(b.uri.indexOf(',') + 1), 'base64'); return fs.readFileSync(path.join(dir, decodeURIComponent(b.uri))); });
  const files = [file].concat((json.buffers || []).filter(b => b.uri && !b.uri.startsWith('data:')).map(b => path.join(dir, decodeURIComponent(b.uri))));
  const views = new Map();
  function view(i) {
    if (views.has(i)) return views.get(i);
    const bv = json.bufferViews[i], ext = bv.extensions && (bv.extensions.EXT_meshopt_compression || bv.extensions.KHR_meshopt_compression); let out;
    if (ext) { const src = buffers[ext.buffer]; out = new Uint8Array(ext.count * ext.byteStride); MeshoptDecoder.decodeGltfBuffer(out, ext.count, ext.byteStride, new Uint8Array(src.buffer, src.byteOffset + (ext.byteOffset || 0), ext.byteLength), ext.mode, ext.filter); }
    else { const src = buffers[bv.buffer]; out = new Uint8Array(src.buffer, src.byteOffset + (bv.byteOffset || 0), bv.byteLength); }
    views.set(i, out); return out;
  }
  const CT = { 5120: [Int8Array, 1, 127], 5121: [Uint8Array, 1, 255], 5122: [Int16Array, 2, 32767], 5123: [Uint16Array, 2, 65535], 5125: [Uint32Array, 4, 1], 5126: [Float32Array, 4, 1] }, NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  // accessor -> { n (components), count, a (Float64Array; normalised integers are converted when norm is true) }
  function accessor(i, norm = true) {
    const acc = json.accessors[i]; if (acc.sparse) throw new Error('sparse accessors are not supported by this check');
    const [Typ, size, max] = CT[acc.componentType], n = NC[acc.type], bv = json.bufferViews[acc.bufferView], data = view(acc.bufferView), stride = bv.byteStride || size * n, off = acc.byteOffset || 0;
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength), a = new Float64Array(acc.count * n), get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[acc.componentType];
    for (let k = 0; k < acc.count; k++) for (let c = 0; c < n; c++) { let v = dv[get](off + k * stride + c * size, true); if (acc.normalized && norm) v = Math.max(v / max, -1); a[k * n + c] = v; }
    return { n, count: acc.count, a };
  }
  return { file, json, accessor, files };
}

// ---------- matrices (column-major, as in glTF) ----------
const mul = (a, b) => { const o = new Float64Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
function trs(n) {
  if (n.matrix) return Float64Array.from(n.matrix);
  const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], [x, y, z, w] = q;
  return Float64Array.from([(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1]);
}
function worldMatrices(json) {
  const parent = new Array(json.nodes.length).fill(-1); json.nodes.forEach((n, i) => (n.children || []).forEach(c => parent[c] = i));
  const W = new Array(json.nodes.length), get = i => W[i] || (W[i] = parent[i] < 0 ? trs(json.nodes[i]) : mul(get(parent[i]), trs(json.nodes[i])));
  json.nodes.forEach((_, i) => get(i)); return { W, parent };
}

// ---------- what the game sees of a model: named nodes, meshes in bind pose, clips ----------
function describe(g) {
  const j = g.json, { W, parent } = worldMatrices(j), name = i => j.nodes[i].name || '#' + i;
  const nodes = new Map(); j.nodes.forEach((n, i) => { if (n.name) nodes.set(n.name, { parent: parent[i] >= 0 ? (j.nodes[parent[i]].name || null) : null, t: n.translation || [0, 0, 0], r: n.rotation || [0, 0, 0, 1], s: n.scale || [1, 1, 1], matrix: n.matrix || null, mesh: n.mesh != null, meshName: n.mesh != null ? j.meshes[n.mesh].name || null : null, skin: n.skin != null }); });
  // meshes: grouped by the nearest named node above the mesh and by material name; world-space vertices in bind pose
  const groups = new Map();
  j.nodes.forEach((n, ni) => {
    if (n.mesh == null) return; let owner = ni; while (owner >= 0 && !j.nodes[owner].name) owner = parent[owner];
    const skin = n.skin != null ? j.skins[n.skin] : null, ibm = skin && skin.inverseBindMatrices != null ? g.accessor(skin.inverseBindMatrices).a : null;
    const JM = skin ? skin.joints.map((jn, k) => ibm ? mul(W[jn], ibm.subarray(k * 16, k * 16 + 16)) : W[jn]) : null, JN = skin ? skin.joints.map(name) : null;
    for (const p of j.meshes[n.mesh].primitives) {
      const mat = p.material != null ? j.materials[p.material] : null, key = (owner >= 0 ? name(owner) : '?') + ' | ' + (mat ? mat.name || '?' : '-');
      let G = groups.get(key); if (!G) groups.set(key, G = { tris: 0, verts: 0, P: [], N: [], U: [], Wt: [], attrs: new Set(), skinned: !!skin });
      const pos = g.accessor(p.attributes.POSITION), nor = p.attributes.NORMAL != null ? g.accessor(p.attributes.NORMAL) : null, uv = p.attributes.TEXCOORD_0 != null ? g.accessor(p.attributes.TEXCOORD_0) : null;
      const jt = skin && p.attributes.JOINTS_0 != null ? g.accessor(p.attributes.JOINTS_0, false) : null, wt = skin && p.attributes.WEIGHTS_0 != null ? g.accessor(p.attributes.WEIGHTS_0) : null;
      for (const a in p.attributes) G.attrs.add(a);
      const tt = mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture && mat.pbrMetallicRoughness.baseColorTexture.extensions && mat.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform;
      G.tris += (p.indices != null ? j.accessors[p.indices].count : pos.count) / 3; G.verts += pos.count;
      for (let v = 0; v < pos.count; v++) {
        const x = pos.a[v * 3], y = pos.a[v * 3 + 1], z = pos.a[v * 3 + 2], nx = nor ? nor.a[v * 3] : 0, ny = nor ? nor.a[v * 3 + 1] : 0, nz = nor ? nor.a[v * 3 + 2] : 0; let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0; const wmap = {};
        const add = (M, w) => { px += w * (M[0] * x + M[4] * y + M[8] * z + M[12]); py += w * (M[1] * x + M[5] * y + M[9] * z + M[13]); pz += w * (M[2] * x + M[6] * y + M[10] * z + M[14]); qx += w * (M[0] * nx + M[4] * ny + M[8] * nz); qy += w * (M[1] * nx + M[5] * ny + M[9] * nz); qz += w * (M[2] * nx + M[6] * ny + M[10] * nz); };
        if (jt && wt) { let sum = 0; for (let k = 0; k < 4; k++) sum += wt.a[v * 4 + k]; for (let k = 0; k < 4; k++) { const w = wt.a[v * 4 + k] / (sum || 1); if (w > 0) { add(JM[jt.a[v * 4 + k]], w); const nm = JN[jt.a[v * 4 + k]]; wmap[nm] = (wmap[nm] || 0) + w; } } }
        else add(W[ni], 1);
        const l = Math.hypot(qx, qy, qz) || 1; G.P.push(px, py, pz); G.N.push(qx / l, qy / l, qz / l);
        if (uv) { let u = uv.a[v * 2], w = uv.a[v * 2 + 1]; if (tt) { const s = tt.scale || [1, 1], o = tt.offset || [0, 0]; u = u * s[0] + o[0]; w = w * s[1] + o[1]; } G.U.push(u, w); } else G.U.push(0, 0);
        G.Wt.push(wmap);
      }
    }
  });
  const skins = (j.skins || []).map(s => s.joints.map(name));
  const clips = (j.animations || []).map(a => {
    const tracks = new Map(); let dur = 0;
    for (const c of a.channels) { const s = a.samplers[c.sampler], t = g.accessor(s.input), v = g.accessor(s.output); dur = Math.max(dur, t.a[t.count - 1]); tracks.set(name(c.target.node) + '/' + c.target.path, { t: t.a, v: v.a, n: v.n, interp: s.interpolation || 'LINEAR', node: c.target.node, path: c.target.path }); }
    return { name: a.name, duration: dur, tracks };
  });
  return { nodes, groups, skins, clips, materials: (j.materials || []).map(m => m.name), ext: j.extensionsRequired || [] };
}
// value of a track at time t (LINEAR or STEP; rotations are slerped)
function sample(tr, t) {
  const T = tr.t, n = tr.n, V = tr.v; let i = 0; if (t <= T[0] || T.length === 1) return Array.from(V.subarray(0, n)); if (t >= T[T.length - 1]) return Array.from(V.subarray((T.length - 1) * n, T.length * n));
  let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; } i = lo;
  const a = V.subarray(i * n, i * n + n), b = V.subarray(i * n + n, i * n + 2 * n), f = tr.interp === 'STEP' ? 0 : (t - T[i]) / ((T[i + 1] - T[i]) || 1);
  if (tr.path !== 'rotation') return Array.from(a, (x, k) => x + (b[k] - x) * f);
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const sg = d < 0 ? -1 : 1; d = Math.min(1, Math.abs(d)); const th = Math.acos(d), st = Math.sin(th);
  const ka = st < 1e-6 ? 1 - f : Math.sin((1 - f) * th) / st, kb = (st < 1e-6 ? f : Math.sin(f * th) / st) * sg; return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb, a[3] * ka + b[3] * kb];
}
const quatDeg = (a, b) => { const la = Math.hypot(...a) || 1, lb = Math.hypot(...b) || 1; return 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) / (la * lb))) * 180 / Math.PI; };
const pathErr = (pth, a, b) => pth === 'rotation' ? quatDeg(a, b) : pth === 'scale' ? Math.max(...a.map((x, k) => Math.abs(x - b[k]) / Math.max(Math.abs(x), Math.abs(b[k]), 1e-9))) : Math.hypot(...a.map((x, k) => x - b[k]));
const UNIT = { translation: 'animT', rotation: 'animRdeg', scale: 'animS' };

// ---------- the check: is the packed model the same model, as far as the game can tell? ----------
function compare(rel, srcFile, outFile, rule) {
  const S = describe(loadGltf(srcFile)), O = describe(loadGltf(outFile)), fail = [], note = [], m = { pos: 0, uv: 0, normalDeg: 0, weight: 0, duration: 0, animT: 0, animRdeg: 0, animS: 0, restT: 0, restRdeg: 0, restS: 0 };
  // nodes: same names, same parents, same rest transforms
  for (const [nm, a] of S.nodes) {
    const b = O.nodes.get(nm); if (!b) { fail.push('node missing: ' + nm); continue; }
    if (a.parent !== b.parent) fail.push('node ' + nm + ' has another parent: ' + b.parent + ' (was ' + a.parent + ')');
    if (a.matrix || b.matrix) { if (JSON.stringify(a.matrix) !== JSON.stringify(b.matrix)) note.push('node ' + nm + ': matrix form changed'); continue; }
    const dt = Math.hypot(a.t[0] - b.t[0], a.t[1] - b.t[1], a.t[2] - b.t[2]), dr = quatDeg(a.r, b.r), ds = Math.max(...a.s.map((x, k) => Math.abs(x - b.s[k])));
    if (dt > 1e-5 || dr > 0.01 || ds > 1e-5) fail.push('node ' + nm + ' rest transform moved: ' + dt.toExponential(2) + ' m, ' + dr.toFixed(3) + ' deg');
    if (!rule.stripMeshes && (a.mesh !== b.mesh || a.skin !== b.skin)) fail.push('node ' + nm + ': mesh or skin attachment changed');
    if (!rule.stripMeshes && a.meshName !== b.meshName) fail.push('node ' + nm + ': mesh name ' + b.meshName + ' (was ' + a.meshName + ')');
  }
  for (const nm of O.nodes.keys()) if (!S.nodes.has(nm)) note.push('new node: ' + nm);
  // skins: the same bones (the game maps weights to bones by name)
  if (!rule.stripMeshes) { const js = s => JSON.stringify(s.map(a => a.slice().sort()).sort()); if (js(S.skins.filter((s, i) => S.skins.findIndex(q => JSON.stringify(q) === JSON.stringify(s)) === i)) !== js(O.skins.filter((s, i) => O.skins.findIndex(q => JSON.stringify(q) === JSON.stringify(s)) === i))) fail.push('skin joints differ'); }
  // materials by name
  if (!rule.stripMeshes) for (const nm of new Set(S.materials)) if (!O.materials.includes(nm)) fail.push('material missing: ' + nm);
  // meshes: same groups, same triangle counts, every source vertex has a packed twin (position, normal, UV, weights) and the other way round
  let tris = 0, vs = 0, vo = 0;
  if (!rule.stripMeshes) {
    for (const [key, a] of S.groups) {
      const b = O.groups.get(key); if (!b) { fail.push('mesh group missing: ' + key); continue; }
      tris += a.tris; vs += a.verts; vo += b.verts; if (a.tris !== b.tris) fail.push('triangle count of ' + key + ': ' + a.tris + ' -> ' + b.tris);
      for (const at of ['NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) if (a.attrs.has(at) !== b.attrs.has(at)) fail.push(key + ': attribute ' + at + (b.attrs.has(at) ? ' appeared' : ' is gone'));
      for (const [A, B, both] of [[a, b, true], [b, a, false]]) {
        const order = Array.from({ length: B.P.length / 3 }, (_, i) => i).sort((p, q) => B.P[p * 3] - B.P[q * 3]), xs = order.map(i => B.P[i * 3]);
        for (let v = 0; v < A.P.length / 3; v++) {
          const x = A.P[v * 3], y = A.P[v * 3 + 1], z = A.P[v * 3 + 2]; let lo = 0, hi = xs.length; while (lo < hi) { const md = (lo + hi) >> 1; if (xs[md] < x) lo = md + 1; else hi = md; }
          let best = Infinity; const near = [];
          for (let dir = -1; dir <= 1; dir += 2) for (let k = dir < 0 ? lo - 1 : lo; k >= 0 && k < xs.length; k += dir) { const dx = Math.abs(xs[k] - x); if (dx > best + 2e-5) break; const i = order[k], d = Math.hypot(dx, B.P[i * 3 + 1] - y, B.P[i * 3 + 2] - z); if (d < best) best = d; if (d <= best + 2e-5) near.push([i, d]); }
          m.pos = Math.max(m.pos, best); if (!both) continue;
          // among the twins at this position (seams have several), take the one whose normal and UV fit best
          let e = Infinity, bu = 0, bn = 0, bw = 0;
          for (const [i, d] of near) { if (d > best + 2e-5) continue; const du = Math.hypot(B.U[i * 2] - A.U[v * 2], B.U[i * 2 + 1] - A.U[v * 2 + 1]), dn = Math.acos(Math.min(1, A.N[v * 3] * B.N[i * 3] + A.N[v * 3 + 1] * B.N[i * 3 + 1] + A.N[v * 3 + 2] * B.N[i * 3 + 2])) * 180 / Math.PI;
            let dw = 0; const wa = A.Wt[v], wb = B.Wt[i]; for (const k in wa) dw = Math.max(dw, Math.abs(wa[k] - (wb[k] || 0))); for (const k in wb) dw = Math.max(dw, Math.abs(wb[k] - (wa[k] || 0)));
            const sc = du / TOL.uv + dn / TOL.normalDeg + dw / TOL.weight; if (sc < e) { e = sc; bu = du; bn = dn; bw = dw; } }
          m.uv = Math.max(m.uv, bu); m.normalDeg = Math.max(m.normalDeg, bn); m.weight = Math.max(m.weight, bw);
        }
      }
    }
    for (const key of O.groups.keys()) if (!S.groups.has(key)) fail.push('new mesh group: ' + key);
  }
  // clips: same names in the same order, same lengths, same curves
  if (S.clips.map(c => c.name).join('|') !== O.clips.map(c => c.name).join('|')) fail.push('clip names differ: ' + O.clips.map(c => c.name).join(',') + ' (was ' + S.clips.map(c => c.name).join(',') + ')');
  let tracksS = 0, tracksO = 0, dropped = new Set();
  S.clips.forEach((a, ci) => {
    const b = O.clips[ci]; if (!b || b.name !== a.name) return; m.duration = Math.max(m.duration, Math.abs(a.duration - b.duration)); tracksS += a.tracks.size; tracksO += b.tracks.size;
    for (const k of b.tracks.keys()) if (!a.tracks.has(k)) fail.push('clip ' + a.name + ': new track ' + k);
    for (const [k, ta] of a.tracks) {
      const tb = b.tracks.get(k);
      if (tb) { const times = new Set(ta.t); for (let q = 0; q + 1 < ta.t.length; q++) times.add((ta.t[q] + ta.t[q + 1]) / 2); for (const t of times) { const e = pathErr(ta.path, sample(ta, t), sample(tb, t)); m[UNIT[ta.path]] = Math.max(m[UNIT[ta.path]], e); } }
      else {            // a dropped track is fine only when it repeats the rest pose of its node, in every clip (the bone then simply stays at rest)
        dropped.add(k); const nd = S.nodes.get(k.slice(0, k.lastIndexOf('/'))), rest = ta.path === 'translation' ? nd.t : ta.path === 'rotation' ? nd.r : nd.s, key = { translation: 'restT', rotation: 'restRdeg', scale: 'restS' }[ta.path];
        for (let q = 0; q < ta.t.length; q++) m[key] = Math.max(m[key], pathErr(ta.path, Array.from(ta.v.subarray(q * ta.n, q * ta.n + ta.n)), rest));
      }
    }
  });
  for (const k in TOL) if (m[k] > TOL[k]) fail.push(k + ' error ' + m[k].toPrecision(3) + ' is above the tolerance ' + TOL[k]);
  if (m.restT > TOL.animT || m.restRdeg > 0.25 || m.restS > TOL.animS) fail.push('a dropped track is not the rest pose: ' + m.restT.toExponential(2) + ' m, ' + m.restRdeg.toFixed(3) + ' deg, ' + m.restS.toExponential(2));
  if (dropped.size && rule.restTracks) {            // the runtime puts these back: the list in the file must cover them
    const g = loadGltf(outFile).json, rt = g.asset && g.asset.extras && g.asset.extras.restTracks, have = new Set(); if (rt) for (const p of ['translation', 'rotation', 'scale']) for (const nm of rt[p] || []) have.add(nm + '/' + p);
    for (const k of dropped) if (!have.has(k)) { fail.push('asset.extras.restTracks does not list ' + k); break; }
    for (const c of S.clips) for (const k of have) if (!c.tracks.has(k)) { fail.push('restTracks lists ' + k + ', which clip ' + c.name + ' never had'); break; }
  }
  return { fail, note, m, tris, vertsSrc: vs, vertsOut: vo, clips: S.clips.length, tracksSrc: tracksS, tracksOut: tracksO, dropped: dropped.size, ext: O.ext };
}

// ---------- packing ----------
// Resampling rate for a file: the lowest frame rate whose grid holds every key of the file (then resampling moves nothing and
// every clip keeps its length), or 0 = no resampling when the keys sit on no common grid (the Kenney punches are 31.2 Hz).
function animRate(g) {
  const times = new Set(); for (const a of g.json.animations || []) for (const s of a.samplers) for (const t of g.accessor(s.input).a) times.add(t);
  if (!times.size) return 30;
  return [24, 25, 30, 48, 50, 60].find(r => { for (const t of times) if (Math.abs(t * r - Math.round(t * r)) > 2e-3) return false; return true; }) || 0;
}
// Without resampling gltfpack keeps one key of every constant track, so a clip that only holds a pose (sit, aim) would lose its length.
// The game scales playback by clip length: give such a clip its end time back by storing the first track with two equal keys.
function repairDurations(buf, src) {
  const { json, bin } = parseGlb(buf), g = openGltf(json, bin, '.', ''), add = [], srcEnd = new Map(); let fixed = 0, off = bin.length + (4 - bin.length % 4) % 4;
  for (const a of src.json.animations || []) srcEnd.set(a.name, Math.max(...a.samplers.map(s => { const t = src.accessor(s.input).a; return t[t.length - 1]; })));
  const push = (floats, type, minmax) => { const b = Buffer.from(Float32Array.from(floats).buffer); json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: b.length }); json.accessors.push(Object.assign({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: 2, type }, minmax)); add.push(b); off += b.length; return json.accessors.length - 1; };
  for (const a of json.animations || []) {
    const end = Math.max(...a.samplers.map(s => { const t = g.accessor(s.input).a; return t[t.length - 1]; })), want = srcEnd.get(a.name); if (!(want - end > 1e-4)) continue;
    const s = a.samplers[a.channels[0].sampler], t0 = g.accessor(s.input).a[0], v = g.accessor(s.output); if (g.accessor(s.input).count !== 1) throw new Error('repairDurations: clip ' + a.name + ' is shorter than its source but its first track is not constant');
    const val = Array.from(v.a.subarray(0, v.n)); s.input = push([t0, want], 'SCALAR', { min: [t0], max: [want] }); s.output = push(val.concat(val), v.n === 4 ? 'VEC4' : 'VEC3', {}); fixed++;
  }
  if (!fixed) return buf;
  if (json.buffers[0].uri || (json.buffers[0].extensions && json.buffers[0].extensions.EXT_meshopt_compression)) throw new Error('repairDurations: buffer 0 is not the GLB buffer');
  const nb = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4)].concat(add)); json.buffers[0].byteLength = nb.length; return buildGlb(json, nb);
}
// gltfpack writes meshes without names; three.js names the objects of a multi-primitive mesh after the mesh, so give
// every packed mesh the name of the source mesh hanging on the node of the same name.
function restoreMeshNames(d, src) {
  const glb = isGlb(d), { json, bin } = glb ? parseGlb(d) : { json: JSON.parse(d.toString('utf8')), bin: null }, byNode = new Map(); let n = 0;
  for (const nd of src.json.nodes || []) if (nd.name && nd.mesh != null && src.json.meshes[nd.mesh].name) byNode.set(nd.name, src.json.meshes[nd.mesh].name);
  for (const nd of json.nodes || []) { const nm = nd.mesh != null && byNode.get(nd.name); if (nm && json.meshes[nd.mesh].name !== nm) { json.meshes[nd.mesh].name = nm; n++; } }
  return !n ? d : glb ? buildGlb(json, bin) : Buffer.from(JSON.stringify(json));
}
async function packOne(rel, rule) {
  const src = path.join(SRC, rel), out = path.join(OUT, rel), g = loadGltf(src), rate = animRate(g);
  const flags = BASE.concat(rule.flags, ['-af', String(rate)]); if (rule.keepConst) flags.push('-ac');
  let input = fs.readFileSync(src), restTracks = null;
  if (rule.stripMeshes || rule.restTracks) {
    const glb = isGlb(input) ? parseGlb(input) : { json: JSON.parse(input.toString('utf8')), bin: null }, j = glb.json;
    if (rule.restTracks) {            // every (node, path) that the source animates, in every clip: the game relies on all of them
      restTracks = { translation: [], rotation: [], scale: [] }; const seen = new Set();
      for (const a of j.animations) for (const c of a.channels) { const k = c.target.node + '/' + c.target.path; if (!seen.has(k) && restTracks[c.target.path]) { seen.add(k); restTracks[c.target.path].push(j.nodes[c.target.node].name); } }
      for (const a of j.animations) { const mine = new Set(a.channels.map(c => c.target.node + '/' + c.target.path)); for (const k of seen) if (!mine.has(k)) throw new Error(rel + ': clip ' + a.name + ' does not animate ' + k + ', so restTracks cannot be used for this file'); }
    }
    if (rule.stripMeshes) { for (const n of j.nodes) { delete n.mesh; delete n.skin; } delete j.meshes; delete j.skins; delete j.materials; delete j.textures; delete j.images; delete j.samplers; }
    input = isGlb(input) ? buildGlb(j, glb.bin) : Buffer.from(JSON.stringify(j));
  }
  const written = new Map(), vin = path.join(path.dirname(src), '__in__' + path.basename(src)), vout = path.join(path.dirname(out), path.basename(out));
  const log = await pack(['-i', vin, '-o', vout].concat(flags), { read: p => (path.resolve(p) === path.resolve(vin) ? input : fs.readFileSync(p)), write: (p, data) => { written.set(path.resolve(p), Buffer.from(data)); } });
  if (VERBOSE && log.trim()) console.log(log.trim());
  for (const [p, data] of written) {
    let d = data;
    if (path.resolve(p) === path.resolve(vout) && restTracks) { const glb = parseGlb(d); glb.json.asset.extras = Object.assign({}, glb.json.asset.extras, { restTracks }); d = buildGlb(glb.json, glb.bin); }
    if (path.resolve(p) === path.resolve(vout) && rate === 0 && isGlb(d)) d = repairDurations(d, g);
    if (path.resolve(p) === path.resolve(vout) && !rule.stripMeshes) d = restoreMeshNames(d, g);
    fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d);
  }
  // buffers of the source that the packed file no longer uses (gltfpack names its buffer after the output file)
  const now = new Set(loadGltf(out).files.map(f => path.resolve(f)));
  for (const f of g.files.slice(1)) { const o = path.resolve(path.join(OUT, path.relative(SRC, f))); if (!now.has(o) && fs.existsSync(o)) fs.unlinkSync(o); }
  return { flags: flags.join(' '), rate };
}

// ---------- main ----------
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const size = files => files.reduce((a, f) => a + fs.statSync(f).size, 0), gz = files => files.reduce((a, f) => a + zlib.gzipSync(fs.readFileSync(f), { level: 9 }).length, 0), kb = n => (n / 1024).toFixed(1);
await MeshoptDecoder.ready;
const all = walk(SRC).map(f => path.relative(SRC, f).split(path.sep).join('/')).sort(), models = all.filter(f => /\.(gltf|glb)$/i.test(f));
const srcBuffers = new Set(); for (const mdl of models) for (const f of loadGltf(path.join(SRC, mdl)).files.slice(1)) srcBuffers.add(path.relative(SRC, f).split(path.sep).join('/'));
const rows = []; let bad = 0, copied = 0;
for (const rel of models) {
  const rule = RULES.find(r => r.match.test(rel)); if (!rule) { console.error('no rule for ' + rel + ': add one to RULES'); bad++; continue; }
  let info = null; if (!CHECK_ONLY) info = await packOne(rel, rule);
  const srcFiles = loadGltf(path.join(SRC, rel)).files; if (!fs.existsSync(path.join(OUT, rel))) { console.error('missing: ' + path.join(OUT, rel)); bad++; continue; }
  const outFiles = loadGltf(path.join(OUT, rel)).files, c = compare(rel, path.join(SRC, rel), path.join(OUT, rel), rule);
  rows.push({ file: rel, flags: info && info.flags, srcBytes: size(srcFiles), outBytes: size(outFiles), srcGzip: gz(srcFiles), outGzip: gz(outFiles), ...c });
  if (c.fail.length) bad++;
}
if (!CHECK_ONLY) for (const rel of all) {            // textures and anything else: byte for byte
  if (models.includes(rel) || srcBuffers.has(rel)) continue; const a = path.join(SRC, rel), b = path.join(OUT, rel);
  if (!fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b))) { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); copied++; }
}
for (const rel of all) if (!models.includes(rel) && !srcBuffers.has(rel)) { const b = path.join(OUT, rel); if (!fs.existsSync(b) || !fs.readFileSync(path.join(SRC, rel)).equals(fs.readFileSync(b))) { console.error('not an exact copy: ' + rel); bad++; } }

const pad = (s, n) => String(s).padEnd(n), padL = (s, n) => String(s).padStart(n);
console.log('\n' + pad('model', 28) + padL('source KB', 10) + padL('packed KB', 10) + padL('ratio', 7) + padL('src gz', 8) + padL('out gz', 8) + padL('tris', 7) + padL('verts', 13) + padL('clips', 6) + padL('tracks', 12));
let ts = 0, to = 0, tgs = 0, tgo = 0;
for (const r of rows) { ts += r.srcBytes; to += r.outBytes; tgs += r.srcGzip; tgo += r.outGzip; console.log(pad(r.file, 28) + padL(kb(r.srcBytes), 10) + padL(kb(r.outBytes), 10) + padL((r.outBytes / r.srcBytes * 100).toFixed(0) + '%', 7) + padL(kb(r.srcGzip), 8) + padL(kb(r.outGzip), 8) + padL(r.tris, 7) + padL(r.vertsSrc + '>' + r.vertsOut, 13) + padL(r.clips, 6) + padL(r.tracksSrc + '>' + r.tracksOut, 12)); }
console.log(pad('TOTAL (models, no textures)', 28) + padL(kb(ts), 10) + padL(kb(to), 10) + padL((to / ts * 100).toFixed(0) + '%', 7) + padL(kb(tgs), 8) + padL(kb(tgo), 8));
console.log('\nlargest difference between source and packed (tolerance in brackets)');
console.log(pad('model', 28) + padL('pos mm', 9) + padL('uv', 9) + padL('normal°', 9) + padL('weight', 8) + padL('clip ms', 9) + padL('anim mm', 9) + padL('anim °', 8) + padL('scale', 9) + '  result');
for (const r of rows) console.log(pad(r.file, 28) + padL((r.m.pos * 1000).toFixed(3), 9) + padL(r.m.uv.toFixed(5), 9) + padL(r.m.normalDeg.toFixed(2), 9) + padL(r.m.weight.toFixed(4), 8) + padL((r.m.duration * 1000).toFixed(2), 9) + padL((r.m.animT * 1000).toFixed(3), 9) + padL(r.m.animRdeg.toFixed(3), 8) + padL(r.m.animS.toExponential(1), 9) + '  ' + (r.fail.length ? 'FAIL' : 'ok') + (r.dropped ? ' (' + r.dropped + ' rest-pose track kinds dropped' + (RULES.find(q => q.match.test(r.file)).restTracks ? ', restored at load' : '') + ')' : ''));
console.log(pad('tolerance', 28) + padL('[' + TOL.pos * 1000 + ']', 9) + padL('[' + TOL.uv + ']', 9) + padL('[' + TOL.normalDeg + ']', 9) + padL('[' + TOL.weight + ']', 8) + padL('[' + TOL.duration * 1000 + ']', 9) + padL('[' + TOL.animT * 1000 + ']', 9) + padL('[' + TOL.animRdeg + ']', 8) + padL('[' + TOL.animS + ']', 9));
for (const r of rows) { for (const f of r.fail) console.log('FAIL ' + r.file + ': ' + f); if (VERBOSE) for (const n of r.note) console.log('note ' + r.file + ': ' + n); }
if (!CHECK_ONLY) console.log('\n' + copied + ' other files copied unchanged (textures)');
if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(rows.map(r => ({ ...r, note: undefined })), null, 1));
console.log(bad ? '\n' + bad + ' PROBLEM(S)' : '\nall models: same names, same clips, differences inside the tolerances');
process.exit(bad ? 1 : 0);
