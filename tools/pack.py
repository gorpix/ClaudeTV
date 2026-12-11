"""Packs the app into build/ClaudeTV.wgt (unsigned; Apps2Samsung signs it on install).
Uses forward slashes inside the zip: PowerShell 5.1's Compress-Archive writes backslashes,
which the TV reads as part of the file name, so css/ and js/ go missing."""
import os, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ITEMS = ["config.xml", "index.html", "icon.png", "css", "js", "logos", "free/free-tv.m3u"]
out = os.path.join(ROOT, "build", "ClaudeTV.wgt")
os.makedirs(os.path.dirname(out), exist_ok=True)
n = 0
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for item in ITEMS:
        p = os.path.join(ROOT, item)
        files = [p] if os.path.isfile(p) else [os.path.join(d, f) for d, _, fs in os.walk(p) for f in fs]
        for f in files:
            z.write(f, os.path.relpath(f, ROOT).replace(os.sep, "/")); n += 1
print("Wrote", out, n, "files,", os.path.getsize(out), "bytes")
