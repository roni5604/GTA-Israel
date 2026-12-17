#!/usr/bin/env python3
"""Build the standalone website into site/ from web/index.html (which is written as an HTML fragment).
Usage: python tools/build_site.py   then serve site/ with any static host (Vercel uses vercel.json)."""
import pathlib, shutil
root = pathlib.Path(__file__).resolve().parent.parent
src = (root / "web" / "index.html").read_text(encoding="utf-8")
cut = src.index('<canvas id="game">')
head, body = src[:cut], src[cut:]
html = ('<!doctype html>\n<html lang="he" dir="rtl">\n<head>\n'
        '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">\n'
        '<meta name="theme-color" content="#14171c">\n<link rel="apple-touch-icon" href="img/icon-180.png">\n<link rel="icon" type="image/png" sizes="32x32" href="img/icon-32.png">\n<link rel="icon" type="image/png" sizes="192x192" href="img/icon-192.png">\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="apple-mobile-web-app-title" content="GTA ישראל">\n<meta property="og:title" content="GTA אלפי מנשה">\n<meta property="og:image" content="https://gta-israel.vercel.app/img/cover.jpg">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<style>html{background:#14171c}</style>\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n'
        '<style>*{box-sizing:border-box}body{margin:0;font-size:14px}img{max-width:100%}</style>\n'
        + head + '</head>\n<body>\n' + body + '\n</body>\n</html>\n')
import sys
out = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / "site"; out.mkdir(parents=True, exist_ok=True)            # optional: another output folder
(out / "index.html").write_text(html, encoding="utf-8")
shutil.copy(root / "web" / "world.json", out / "world.json")
shutil.copy(root / "web" / "manifest.webmanifest", out / "manifest.webmanifest")
shutil.rmtree(out / "models", ignore_errors=True); shutil.copytree(root / "web" / "models", out / "models")
shutil.rmtree(out / "img", ignore_errors=True); shutil.copytree(root / "web" / "img", out / "img")
if (root / "web" / "worlds").exists(): shutil.rmtree(out / "worlds", ignore_errors=True); shutil.copytree(root / "web" / "worlds", out / "worlds")
if (root / "web" / "js").exists(): shutil.rmtree(out / "js", ignore_errors=True); shutil.copytree(root / "web" / "js", out / "js")
print("site built:", sum(f.stat().st_size for f in out.rglob("*") if f.is_file()) // 1024, "KB")
