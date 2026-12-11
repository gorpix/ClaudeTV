"""Bundles Wikimedia-hosted channel logos into the app (logos/<hash>.png).

The TV asks Wikimedia for dozens of logos at once when a group opens, and Wikimedia answers
bursts with "429 Too Many Requests", so those logos stay blank. Fetching each one once here,
politely (2 at a time, a descriptive user agent, retries), and shipping a small copy fixes that.

    python tools/logo_local.py            # download new logos, rewrite free/free-tv.m3u
    python tools/logo_local.py --offline  # only rewrite, from what is already downloaded
"""
import hashlib
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "logos"
CACHE = ROOT / "free" / "logo-local.json"
M3U = ROOT / "free" / "free-tv.m3u"
UA = "ClaudeTVLogoBundle/1.0 (personal TV app build script; downloads each logo once)"
BOX = (200, 150)        # biggest place a logo is drawn: the channel banner (css #banner .b-logo img)
THUMB = 330             # one of Wikimedia's standard thumbnail widths (others are rendered on demand, rate-limited harder)
WIKI = re.compile(r"^https?://upload\.wikimedia\.org/(wikipedia/[^/]+)/(?:thumb/)?([0-9a-f]/[0-9a-f]{2})/([^/]+)")


def is_wiki(url):
    return bool(WIKI.match(url or ""))


def thumb_url(url):
    """Wikimedia's ready-made PNG/JPG thumbnail of the original file (SVGs come back as PNG)."""
    m = WIKI.match(url)
    site, h, name = m.groups()
    ext = "" if not name.lower().endswith((".svg", ".tif", ".tiff", ".webp")) else ".png"
    return f"https://upload.wikimedia.org/{site}/thumb/{h}/{name}/{THUMB}px-{name}{ext}"


def original_url(url):
    m = WIKI.match(url)
    site, h, name = m.groups()
    return f"https://upload.wikimedia.org/{site}/{h}/{name}"


def get(url):
    for wait in (3, 8, 20, 45, 0):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read(5_000_000)
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503) and wait:
                time.sleep(wait)
                continue
            return None
        except Exception:
            if wait:
                time.sleep(wait)
                continue
            return None
    return None


def one(url):
    """-> file name in logos/, or '' if it could not be fetched as a bitmap."""
    base = hashlib.sha1(url.encode()).hexdigest()[:14]
    name = base + ".png"
    OUT.mkdir(exist_ok=True)
    # Fetch the exact address the list uses first: Wikimedia already has it stored, so it comes
    # back at once. New thumbnail sizes must be drawn on request, and those are throttled hard.
    is_svg = "/thumb/" not in url and url.lower().endswith(".svg")
    data = get(url)
    if is_svg and data and len(data) <= 150_000:
        (OUT / (base + ".svg")).write_bytes(data)     # the TV's browser draws SVG in <img> itself
        return base + ".svg"
    if is_svg:
        data = get(thumb_url(url))                    # huge SVG: use Wikimedia's bitmap instead
    if not data:
        return ""
    try:
        im = Image.open(io.BytesIO(data))
        im = im.convert("RGBA")
        im.thumbnail(BOX, Image.LANCZOS)
        im.save(OUT / name, optimize=True)
        return name
    except Exception:
        return ""


def load(urls, fetch=True):
    """{wikimedia logo url: 'logos/<file>.png'} for every logo that is bundled."""
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    want = sorted({u for u in urls if is_wiki(u)})
    todo = [u for u in want if not cache.get(u) or not (OUT / cache[u]).exists()]
    if fetch and todo:
        OUT.mkdir(exist_ok=True)
        print(f"Bundling {len(todo)} Wikimedia logos (of {len(want)})...", flush=True)
        done = 0
        ok = 0
        with ThreadPoolExecutor(2) as ex:
            futs = {ex.submit(one, u): u for u in todo}
            for fut in as_completed(futs):
                f = fut.result()
                cache[futs[fut]] = f
                done += 1
                ok += bool(f)
                if done % 25 == 0 or done == len(todo):
                    print(f"  {done}/{len(todo)}  bundled: {ok}", flush=True)
                    CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True), encoding="utf-8")
        CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True), encoding="utf-8")
    return {u: "logos/" + cache[u] for u in want if cache.get(u) and (OUT / cache[u]).exists()}


def rewrite(path=M3U, fetch=True):
    text = path.read_text(encoding="utf-8")
    urls = re.findall(r'tvg-logo="([^"]+)"', text)
    local = load(urls, fetch)
    n = 0

    def sub(m):
        nonlocal n
        new = local.get(m.group(1))
        if new:
            n += 1
            return f'tvg-logo="{new}"'
        return m.group(0)

    path.write_text(re.sub(r'tvg-logo="([^"]+)"', sub, text), encoding="utf-8")
    left = sum(1 for u in urls if is_wiki(u)) - n
    print(f"Logos: {n} entries now use a bundled copy; {left} Wikimedia entries still remote.")


if __name__ == "__main__":
    rewrite(fetch="--offline" not in sys.argv)
