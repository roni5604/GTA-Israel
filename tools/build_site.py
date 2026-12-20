#!/usr/bin/env python3
"""Build the standalone website into site/ from web/index.html (which is written as an HTML fragment).
Usage: python tools/build_site.py [output folder] [source folder]   (defaults: site/ and web/)
Then serve the output with any static host (Vercel uses vercel.json)."""
import pathlib, shutil, sys
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / "site"
web = pathlib.Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else root / "web"
out.mkdir(parents=True, exist_ok=True)
src = (web / "index.html").read_text(encoding="utf-8")
cut = src.index('<canvas id="game">')
head, body = src[:cut], src[cut:]
html = ('<!doctype html>\n<html lang="he" dir="rtl">\n<head>\n'
        '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">\n'
        '<meta name="theme-color" content="#14171c">\n<link rel="apple-touch-icon" href="img/icon-180.png">\n<link rel="icon" type="image/png" sizes="32x32" href="img/icon-32.png">\n<link rel="icon" type="image/png" sizes="192x192" href="img/icon-192.png">\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="apple-mobile-web-app-title" content="GTA ישראל">\n<meta property="og:title" content="GTA אלפי מנשה">\n<meta property="og:image" content="https://gta-israel.vercel.app/img/cover.jpg">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<style>html{background:#14171c}</style>\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n'
        '<style>*{box-sizing:border-box}body{margin:0;font-size:14px}img{max-width:100%}</style>\n'
        + head + '</head>\n<body>\n' + body + '\n</body>\n</html>\n')
(out / "index.html").write_text(html, encoding="utf-8")
# everything next to index.html ships: world files, models, images, js modules, lib/ (vendored engine libraries), fx/, tex/
for f in web.iterdir():
    if f.name == "index.html" or f.name.startswith("."):
        continue
    if f.is_dir():
        shutil.rmtree(out / f.name, ignore_errors=True)
        shutil.copytree(f, out / f.name)
    else:
        shutil.copy(f, out / f.name)
print("site built:", sum(f.stat().st_size for f in out.rglob("*") if f.is_file()) // 1024, "KB")
