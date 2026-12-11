"""Which channel logos need a white tile behind them?

Only dark logos on a transparent background: on the app's dark panels they all but vanish.
The TV can't inspect images from other sites (browsers block reading their pixels), so here on the
PC we download each logo once and measure it:
  clear: share of see-through pixels (a logo with its own background has none)
  low:   share of the visible artwork with under 3:1 contrast against the panel colour #121926
         (3:1 is the WCAG minimum for graphics; black, navy and dark blue fall below it)
A logo gets a tile when clear >= 3% and low >= 50%. The measurements are cached in free/logo-bg.json,
so the thresholds below can be changed without downloading every logo again.
SVG files can't be drawn here; their colours are read from the file instead (no colours = black).
"""
import io
import threading
import json
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image

CACHE = Path(__file__).resolve().parent.parent / "free" / "logo-bg.json"
UA = "Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36"
# Wikimedia asks automated tools to say what they are, and throttles bursts: name the tool, go 2 at a time.
WIKI_UA = "ClaudeTVLogoCheck/1.0 (personal TV app build script; one request per logo)"
WIKI_SLOTS = threading.Semaphore(2)
PANEL = (0x12, 0x19, 0x26)
MIN_CLEAR, MIN_LOW, MIN_CONTRAST = 0.03, 0.5, 3.0


def _lin(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def lum(r, g, b):
    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)


PANEL_L = lum(*PANEL)


def low_contrast(r, g, b):
    return (lum(r, g, b) + 0.05) / (PANEL_L + 0.05) < MIN_CONTRAST


NAMED = {"black": (0, 0, 0), "white": (255, 255, 255), "red": (255, 0, 0), "blue": (0, 0, 255),
         "navy": (0, 0, 128), "green": (0, 128, 0), "gray": (128, 128, 128), "grey": (128, 128, 128)}


def svg_colours(text):
    out = []
    for m in re.finditer(r"(?:fill|stroke|stop-color)\s*[:=]\s*\"?\s*(#[0-9a-fA-F]{3,6}\b|rgb\([^)]*\)|[a-z]+)", text):
        v = m.group(1).lower()
        if v.startswith("#"):
            h = v[1:]
            if len(h) == 3:
                h = "".join(ch * 2 for ch in h)
            if len(h) == 6:
                out.append(tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)))
        elif v.startswith("rgb"):
            nums = [int(float(x)) for x in re.findall(r"[\d.]+", v)[:3]]
            if len(nums) == 3:
                out.append(tuple(nums))
        elif v in NAMED:
            out.append(NAMED[v])
    return out


def measure(data):
    head = data[:2000].lower()
    if b"<svg" in head:
        cols = svg_colours(data.decode("utf-8", "replace")) or [(0, 0, 0)]   # SVG draws black by default
        return {"k": "svg", "clear": 1.0, "low": sum(low_contrast(*c) for c in cols) / len(cols)}
    im = Image.open(io.BytesIO(data))
    im.seek(0)
    if im.mode not in ("RGBA", "LA", "PA") and "transparency" not in im.info:
        return {"k": "opaque"}
    im = im.convert("RGBA")
    im.thumbnail((96, 96))
    px = list(im.getdata())
    solid = [p for p in px if p[3] >= 128]
    return {"k": "img", "clear": round(1 - len(solid) / len(px), 3),
            "low": round(sum(low_contrast(*p[:3]) for p in solid) / len(solid), 3) if solid else 0}


def needs_tile(m):
    return m.get("k") in ("img", "svg") and m.get("clear", 0) >= MIN_CLEAR and m.get("low", 0) >= MIN_LOW


def is_wiki(url):
    return "wikimedia.org" in url or "wikipedia.org" in url


def one(url):
    if is_wiki(url):
        with WIKI_SLOTS:
            return _one(url, WIKI_UA)
    return _one(url, UA)


def _one(url, ua):
    for wait in (2, 5, 12, 0):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": ua})
            with urllib.request.urlopen(req, timeout=20) as r:
                # The timeout covers each wait, not the whole download: cap the total too, or a server
                # that trickles bytes holds this worker forever.
                data, t0 = b"", time.time()
                while len(data) < 3_000_000:
                    chunk = r.read(65536)
                    if not chunk:
                        break
                    data += chunk
                    if time.time() - t0 > 30:
                        return {"k": "err"}
                return measure(data)
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503) and wait:      # rate limited (Wikimedia does this to bursts): wait, retry
                time.sleep(wait)
                continue
            return {"k": "err"}
        except Exception:
            return {"k": "err"}      # unreachable or unreadable: leave it alone
    return {"k": "err"}


def load(urls, fetch=True):
    """{logo url: 'w' if it needs a white tile else ''}"""
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    # New logos, plus Wikimedia ones that failed before (rate limiting, not dead links).
    todo = [u for u in set(urls) if u and (u not in cache or (cache[u].get("k") == "err" and is_wiki(u)))]
    if todo and fetch:
        print(f"Checking {len(todo)} logos for dark artwork on transparent backgrounds (32 at a time)...", flush=True)
        t0, done = time.time(), 0
        with ThreadPoolExecutor(32) as ex:
            futs = {ex.submit(one, u): u for u in todo}
            for f in as_completed(futs):
                cache[futs[f]] = f.result()
                done += 1
                if done % 500 == 0 or done == len(todo):
                    CACHE.write_text(json.dumps(cache), encoding="utf-8")   # an interrupted run keeps its progress
                    el = time.time() - t0
                    print(f"  {done:5d}/{len(todo)}  elapsed {el / 60:4.1f} min  remaining ~ {el / done * (len(todo) - done) / 60:4.1f} min", flush=True)
        CACHE.write_text(json.dumps(cache), encoding="utf-8")
    return {u: "w" if needs_tile(m) else "" for u, m in cache.items()}
