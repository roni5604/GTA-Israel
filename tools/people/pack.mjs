#!/usr/bin/env node
// Built people (build.py) -> web/models/people/: people.bin (geometry of everybody, three levels of detail, meshopt-compressed), <name>.webp colour and <name>_n.webp relief atlases, *_s.webp half-size colour for phones.
// node tools/people/pack.mjs <built folder> <web/models/people> [--gallery]        (npm install in tools/ first)
import fs from 'fs'; import path from 'path';
import { createRequire } from 'module'; const req = createRequire(new URL('../package.json', import.meta.url));
const { MeshoptEncoder: E } = await import(req.resolve('meshoptimizer/encoder')); const { MeshoptSimplifier: S } = await import(req.resolve('meshoptimizer/simplifier')); await E.ready; await S.ready; S.useExperimentalFeatures = true;
const [src, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const LEVELS = [{ err: 0.002, max: 9000 }, { err: 0.006, max: 3800 }, { err: 0.02, max: 1300 }], HERO = [{ err: 0.0007, max: 16000 }, LEVELS[1], LEVELS[2]];
const files = fs.readdirSync(src).filter(f => f.endsWith('.json') && f !== 'people.json').sort(), head = { version: 1, people: {} }, chunks = []; let off = 0;
// triangles in an order that suits the graphics card and keeps neighbours together in the file
const order = w => { const a = new Uint32Array(w), used = [], m = new Map(), c = a.map(i => { let k = m.get(i); if (k === undefined) { k = used.length; m.set(i, k); used.push(i); } return k; }), [re] = E.reorderMesh(c, true, true), back = new Uint32Array(used.length); re.forEach((n, o) => { if (n !== 0xffffffff) back[n] = used[o]; }); return c.map(i => back[i]); };
const put = u8 => { const pad = (4 - u8.length % 4) % 4, r = [off, u8.length]; chunks.push(Buffer.from(u8), Buffer.alloc(pad)); off += u8.length + pad; return r; };
for (const f of files) {
  const h = JSON.parse(fs.readFileSync(path.join(src, f))), raw = fs.readFileSync(path.join(src, h.name + '.raw')), get = (k, T) => { const [o, l] = h.arrays[k]; return new T(raw.buffer.slice(raw.byteOffset + o, raw.byteOffset + o + l)); };
  const P = get('P', Float32Array), N = get('N', Float32Array), U = get('U', Float32Array), J = get('J', Uint8Array), W = get('W', Float32Array), R = get('R', Float32Array), SL = get('S', Uint8Array), I = get('I', Uint32Array), T = get('T', Uint8Array), n = h.n;
  const at = new Float32Array(n * 5); for (let i = 0; i < n; i++) { at.set(N.subarray(i * 3, i * 3 + 3), i * 5); at.set(U.subarray(i * 2, i * 2 + 2), i * 5 + 3); }
  const solid = [], hair = []; for (let t = 0; t < T.length; t++) (T[t] ? hair : solid).push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]);
  const lods = (/^hero/.test(h.name) ? HERO : LEVELS).map((L, k) => {
    const red = (a, max, err) => { if (!a.length) return a; const [r] = S.simplifyWithAttributes(new Uint32Array(a), P, 3, at, 5, [0.35, 0.35, 0.35, 1.2, 1.2], null, Math.min(a.length, max * 3), err, k ? ['ErrorAbsolute', 'Prune'] : ['ErrorAbsolute']); return Array.from(r); };
    const s = red(solid, L.max, L.err); let q = red(hair, L.max * 0.22, L.err * 3); if (k === 2 && s.length > L.max * 3.5) s.length = s.length; const w = s.slice(); for (let i = 0; i < q.length; i += 3) w.push(q[i], q[i + 1], q[i + 2]); return w.length ? order(w) : new Uint32Array(0);
  });
  // vertices of the far levels come first, so that they stay together in memory
  const map = new Int32Array(n).fill(-1), list = []; for (const l of [lods[2], lods[1], lods[0]]) for (const i of l) if (map[i] < 0) { map[i] = list.length; list.push(i); }
  const c = list.length, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const i of list) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i * 3 + k]); hi[k] = Math.max(hi[k], P[i * 3 + k]); }
  const cut = (v, b) => Math.min(65535, Math.round(v * 65535 / b) * b);            // the last bits are noise: without them the file packs much better
  const pos = new Uint16Array(c * 4), nor = new Int8Array(c * 4), uv = new Uint16Array(c * 2), jo = new Uint8Array(c * 4), we = new Uint8Array(c * 4);
  list.forEach((i, v) => {
    for (let k = 0; k < 3; k++) { pos[v * 4 + k] = cut((P[i * 3 + k] - lo[k]) / (hi[k] - lo[k]), 4); nor[v * 4 + k] = Math.round(N[i * 3 + k] * 42) * 3; } pos[v * 4 + 3] = SL[i]; nor[v * 4 + 3] = Math.round(R[i] * 127);
    uv[v * 2] = cut(U[i * 2], 8); uv[v * 2 + 1] = cut(U[i * 2 + 1], 8); let s = 0, b = 0; for (let k = 0; k < 4; k++) { jo[v * 4 + k] = J[i * 4 + k]; we[v * 4 + k] = Math.round(W[i * 4 + k] * 255); s += we[v * 4 + k]; if (we[v * 4 + k] > we[v * 4 + b]) b = k; } we[v * 4 + b] += 255 - s;
  });
  const vb = (a, stride) => put(E.encodeVertexBuffer(new Uint8Array(a.buffer), c, stride)), o = { n: c, lo: lo.map(x => +x.toFixed(5)), hi: hi.map(x => +x.toFixed(5)), pos: vb(pos, 8), nor: vb(nor, 4), uv: vb(uv, 4), jo: vb(jo, 4), we: vb(we, 4), joints: h.joints.flat(), ibm: h.ibm.flat(2), scale: h.scale, height: h.height, parts: h.parts, lods: [] };
  for (const l of lods) { const r = E.reorderMesh ? l.map(i => map[i]) : l, a = Uint32Array.from(r); o.lods.push([a.length, ...put(E.encodeIndexBuffer(new Uint8Array(a.buffer), a.length, 4))]); }
  if (fs.existsSync(path.join(src, h.name + '.meta'))) o.meta = JSON.parse(fs.readFileSync(path.join(src, h.name + '.meta')));
  head.bones = h.bones; head.people[h.name] = o; console.log(h.name, c, 'vertices, triangles', o.lods.map(l => l[0] / 3).join(' / '));
}
const G = JSON.parse(fs.readFileSync(path.join(src, 'skeleton.rest')));      // parents and rest rotations, the same for everybody
Object.assign(head, G); const js = Buffer.from(JSON.stringify(head)), pre = Buffer.alloc(12); pre.write('PEOP', 0); pre.writeUInt32LE(js.length, 4); pre.writeUInt32LE((12 + js.length + 3) & ~3, 8);
fs.writeFileSync(path.join(out, 'people.bin'), Buffer.concat([pre, js, Buffer.alloc((4 - (12 + js.length) % 4) % 4), ...chunks])); console.log('people.bin', fs.statSync(path.join(out, 'people.bin')).size);
