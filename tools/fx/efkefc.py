#!/usr/bin/env python3
"""Read Effekseer .efkefc files (the container the editor saves: editor XML + the compiled effect).
  python3 tools/fx/efkefc.py xml  file.efkefc             print the editor XML (the same content as an .efkproj)
  python3 tools/fx/efkefc.py check source.efkproj saved.efkefc
      compare a project written by make_effects.py with what the editor read from it and saved again:
      every value in the source must come back unchanged. A value that is missing was not understood by the editor
      (a wrong element name, or a value equal to the default that should not have been written).
The container layout is 'EFKE', a version, then chunks (4 letter id, size, data); the EDIT chunk is zlib-compressed and holds
the XML as a table of names, a table of values and a tree of indices."""
import struct, sys, zlib
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape


def chunks(b):
    if b[:4] != b'EFKE':
        raise ValueError('not an efkefc file')
    p = 8; out = {}
    while p + 8 <= len(b):
        cid = b[p:p + 4].decode('ascii', 'replace'); n = struct.unpack_from('<I', b, p + 4)[0]; out[cid] = b[p + 8:p + 8 + n]; p += 8 + n
    return out


def edit_xml(b):
    d = zlib.decompress(chunks(b)['EDIT']); pos = [0]

    def i16():
        v = struct.unpack_from('<h', d, pos[0])[0]; pos[0] += 2; return v

    def i32():
        v = struct.unpack_from('<i', d, pos[0])[0]; pos[0] += 4; return v

    def text():
        n = struct.unpack_from('<H', d, pos[0])[0]; pos[0] += 2; v = d[pos[0]:pos[0] + n].decode('utf-8'); pos[0] += n; return v

    def table():
        t = {}
        for _ in range(i16()):
            name = text(); t[i16()] = name
        return t

    keys = table(); vals = table(); out = []

    def walk(ind):
        for _ in range(i16()):
            name = keys[i16()]; v = vals[i16()] if i32() else None
            if i32():
                out.append('%s<%s>' % (ind, name)); walk(ind + '  '); out.append('%s</%s>' % (ind, name))
            elif v is not None:
                out.append('%s<%s>%s</%s>' % (ind, name, escape(v), name))
            else:
                out.append('%s<%s />' % (ind, name))

    walk('')
    return '<?xml version="1.0" encoding="utf-8"?>\n' + '\n'.join(out) + '\n'


def leaves(el, path, out):
    kids = list(el)
    if not kids:
        if el.text is not None and el.text.strip() != '':
            out.append((path, el.text.strip()))
        return
    seen = {}
    for k in kids:
        i = seen.get(k.tag, 0); seen[k.tag] = i + 1
        # children of <Children> are a list (all called Node): keep their order in the path
        leaves(k, path + '/' + k.tag + ('[%d]' % i if k.tag == 'Node' else ''), out)


def same(a, b):
    if a == b:
        return True
    try:
        fa, fb = float(a), float(b)
        return abs(fa - fb) <= 1e-5 * max(1.0, abs(fa), abs(fb))
    except ValueError:
        return a.replace('\\', '/').lower() == b.replace('\\', '/').lower()


def check(src_path, saved_path):
    src = ET.fromstring(open(src_path, encoding='utf-8-sig').read())
    got = ET.fromstring(edit_xml(open(saved_path, 'rb').read()))
    a = []; leaves(src, '', a); b = []; leaves(got, '', b); bd = dict(b)
    skip = ('/ToolVersion', '/Version', '/StartFrame', '/EndFrame', '/IsLoop')
    bad = []
    for path, v in a:
        if path in skip:
            continue
        if path not in bd:
            bad.append('lost      %s = %s' % (path, v))
        elif not same(v, bd[path]):
            bad.append('changed   %s = %s -> %s' % (path, v, bd[path]))
    return bad, len(a)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == 'xml':
        sys.stdout.write(edit_xml(open(sys.argv[2], 'rb').read()))
    elif len(sys.argv) == 4 and sys.argv[1] == 'check':
        bad, n = check(sys.argv[2], sys.argv[3])
        for line in bad:
            print('  ' + line)
        sys.exit(1 if bad else 0)
    else:
        sys.stderr.write(__doc__); sys.exit(2)
