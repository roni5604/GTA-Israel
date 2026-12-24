#!/usr/bin/env python3
"""Make web/lib/three/three.min.js: three.js r128 (MIT) with one change, for speed.
r128 describes the vertex buffers of an InstancedMesh to the graphics driver again on every draw, although the vertex array object already
remembers them. The change: describe them again only when the instance buffers of that vertex array object are different ones.
Usage: python3 tools/patch_three.py <original three.min.js from cdnjs, r128> [readable build/three.js to patch the same way, for profiling]"""
import hashlib, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
def swap(s, a, b):
    if s.count(a) != 1: sys.exit('patch point found %d times: %s' % (s.count(a), a[:60]))
    return s.replace(a, b)
raw = pathlib.Path(sys.argv[1]).read_bytes()
if hashlib.sha256(raw).hexdigest() != '9274bbcec8d96168626c732b5d31c775aa8cfb7eaa0599bec0c175908a2c1ce2': sys.exit('not the expected three.js r128 file')
s = swap(raw.decode('utf-8'), '!0===r.isInstancedMesh&&(_=!0),',
  'if(!0===r.isInstancedMesh){const t=n.get(r.instanceMatrix),e=r.instanceColor?n.get(r.instanceColor):void 0,i=t&&t.buffer,s=e&&e.buffer;a&&c.im===i&&c.ic===s||(_=!0,c.im=i,c.ic=s)}')
s = swap(s, ' * SPDX-License-Identifier: MIT\n', ' * SPDX-License-Identifier: MIT\n * Changed for this game by tools/patch_three.py: instanced meshes keep their vertex array setup between draws.\n')
out = root / 'web/lib/three'; out.mkdir(parents=True, exist_ok=True); (out / 'three.min.js').write_text(s, encoding='utf-8')
if len(sys.argv) > 2:
    f = pathlib.Path(sys.argv[2]); d = f.read_text(encoding='utf-8')
    f.write_text(swap(d, 'if (object.isInstancedMesh === true) {\n\t\t\t\tupdateBuffers = true;', 'const im = object.isInstancedMesh === true && (attributes.get(object.instanceMatrix) || {}).buffer, ic = object.isInstancedMesh === true && object.instanceColor && (attributes.get(object.instanceColor) || {}).buffer;\n\t\t\tif (object.isInstancedMesh === true && !(vaoAvailable && currentState.im === im && currentState.ic === ic)) {\n\t\t\t\tcurrentState.im = im; currentState.ic = ic; updateBuffers = true;'), encoding='utf-8')
print('written', out / 'three.min.js')
