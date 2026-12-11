"""
Builds free/working.m3u: the channels from iptv-org/iptv, Free-TV/iptv and APSATTV's lists of free
ad-supported services (Local Now, Xumo, Vizio, LG Channels, TCL) that actually play,
grouped and sorted by country. Run it on a PC on the same network as the TV (geo-blocking and
ISP blocks then match what the TV sees). Re-run before a rebuild to refresh the list.

    python tools/check_free_channels.py            (about 5-15 minutes)

A channel counts as working when:
  - HLS (.m3u8): the playlist loads AND a video segment from it downloads
    (many dead channels still serve a playlist whose segments 404)
  - DASH (.mpd): the manifest loads and is a real MPD
  - direct streams (.ts/.flv/.mp4): video bytes arrive
Requests use a Tizen TV User-Agent (or the channel's own, which the app also sends) and no Referer,
because Samsung's player can't send one.
"""
import json
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse

SOURCES = [
    ("iptv-org", "https://iptv-org.github.io/iptv/index.country.m3u"),
    ("Free-TV", "https://raw.githubusercontent.com/Free-TV/iptv/master/playlist.m3u8"),
    # Free ad-supported TV services, as collected by APSATTV. Mostly US; a country code in the name
    # ("(GB)", ".MX", "-AU") marks other regions. Checked like the rest, so region-locked ones drop out.
    ("Local Now", "https://www.apsattv.com/localnow.m3u"),
    ("Xumo", "https://www.apsattv.com/xumo.m3u"),
    ("Vizio", "https://www.apsattv.com/vizio.m3u"),
    ("LG Channels", "https://www.apsattv.com/lg.m3u"),
    ("TCL", "https://www.apsattv.com/tcl.m3u"),
]
FAST = {"Local Now", "Xumo", "Vizio", "LG Channels", "TCL"}
FAST_CC = {
    "US": "United States", "GB": "United Kingdom", "UK": "United Kingdom", "IE": "Ireland", "CA": "Canada",
    "AU": "Australia", "NZ": "New Zealand", "DE": "Germany", "AT": "Austria", "CH": "Switzerland",
    "FR": "France", "BE": "Belgium", "NL": "Netherlands", "ES": "Spain", "PT": "Portugal", "IT": "Italy",
    "FI": "Finland", "SE": "Sweden", "NO": "Norway", "DK": "Denmark", "MX": "Mexico", "BR": "Brazil",
    "AR": "Argentina", "CL": "Chile", "CO": "Colombia", "PE": "Peru", "IN": "India", "SA": "Saudi Arabia",
    "KR": "South Korea", "JP": "Japan",
}
FAST_TAGS = re.compile(r"\s*-\s*TCL\b.*$|\s*\(Geo\)|\s+Geo\b|\s+(?:other\s+)?alt\b.*$", re.I)
FAST_CODE = re.compile(r"\s*(?:\(([A-Z]{2})\)|\.([A-Z]{2})|-([A-Z]{2}))\s*$")
# Skipped from every source: channels sold on being free ("Xumo Free Kids TV", "24 Hour Free Movies"; not
# Freeform or Free Speech TV) and filler movie loops.
SKIP = re.compile(r"\bfree\b(?!\s+speech)|great american romcoms|holiday movie favorites", re.I)


def fast_entry(e):
    """Tidy a FAST-service entry: country from a code in its name, feed tags removed.
    Returns False when nothing of the name is left."""
    name = FAST_TAGS.sub("", e["name"]).strip()
    m = FAST_CODE.search(name)
    cc = next((g for g in m.groups() if g), None) if m else None
    if cc and cc in FAST_CC:
        name = name[:m.start()].strip()
    e["name"] = name
    e["country"] = FAST_CC.get(cc, "United States")
    return bool(name)


def name_key(name):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\(\d{3,4}[pi]\)|\[[^\]]*\]", "", name.lower()))
TV_UA = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36"
TIMEOUT = 10      # per network operation
DEADLINE = 15     # total seconds reading one response
WORKERS = 96
OUT_DIR = Path(__file__).resolve().parent.parent / "free"

# Free-TV group names -> iptv-org country names. Non-country groups go to "International".
GROUP_MAP = {
    "UK": "United Kingdom", "USA": "United States", "Korea": "South Korea", "Trinidad": "Trinidad and Tobago",
    "日本 / Japan": "Japan", "VOD Italy": "Italy", "Turkey": "Turkiye", "Macau": "Macao",
}
NON_COUNTRY = {"Business", "News", "News (AR)", "News (ES)", "Music (EN)", "Documentaries (AR)",
               "Documentaries (EN)", "Weather", "VOD Movies (EN)", "Undefined", ""}
UNSUPPORTED_HOSTS = ("youtube.com", "youtu.be", "twitch.tv", "dailymotion.com", "dai.ly")
TAGS = re.compile(r"\s*\[(Geo-blocked|Not 24/7)\]", re.I)
ATTR = re.compile(r'([\w-]+)\s*=\s*"([^"]*)"')
CTX = ssl.create_default_context()
BOM_WS = b"\xef\xbb\xbf \t\r\n"   # UTF-8 byte-order mark + whitespace, stripped before sniffing content


def get(url, ua, limit, rng=None):
    """Read up to `limit` bytes, but never for longer than DEADLINE seconds, and stop after the
    first 4 KB of anything that isn't a playlist/manifest: a low-bitrate live stream would
    otherwise trickle data forever without ever hitting the socket timeout."""
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "*/*"})
    if rng:
        req.add_header("Range", rng)
    with urllib.request.urlopen(req, timeout=TIMEOUT, context=CTX) as r:
        buf, end = bytearray(), time.time() + DEADLINE
        while len(buf) < limit and time.time() < end:
            chunk = r.read1(min(65536, limit - len(buf)))
            if not chunk:
                break
            buf += chunk
            if len(buf) >= 4096 and not buf.lstrip(BOM_WS)[:1] in (b"#", b"<"):
                break
        return r.geturl(), bytes(buf)


def parse(text):
    out, cur, ua, ref = [], None, "", ""
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF"):
            body = line.split(":", 1)[1]
            q, cut = False, -1
            for i, c in enumerate(body):
                if c == '"':
                    q = not q
                elif c == "," and not q:
                    cut = i
                    break
            head, name = (body[:cut], body[cut + 1:].strip()) if cut >= 0 else (body, "")
            cur = {k.lower(): v for k, v in ATTR.findall(head)}
            cur["name"] = name or cur.get("tvg-name", "Channel")
        elif line.startswith("#EXTVLCOPT:http-user-agent="):
            ua = line.split("=", 1)[1].strip()
        elif line.startswith("#EXTVLCOPT:http-referrer="):
            ref = line.split("=", 1)[1].strip()
        elif not line.startswith("#") and cur is not None:
            cur.update(url=line, ua=ua, referrer=ref)
            out.append(cur)
            cur, ua, ref = None, "", ""
    return out


def check_hls(url, text, ua, depth=0):
    lines = [l.strip() for l in text.splitlines()]
    if "#EXT-X-STREAM-INF" in text:
        variants = [urljoin(url, lines[i + 1]) for i, l in enumerate(lines)
                    if l.startswith("#EXT-X-STREAM-INF") and i + 1 < len(lines) and lines[i + 1] and not lines[i + 1].startswith("#")]
        if not variants or depth > 2:
            return "bad_playlist"
        last = "bad_playlist"
        for v in variants[:2]:
            try:
                final, data = get(v, ua, 1 << 20)
            except Exception as e:  # noqa: BLE001
                last = reason(e)
                continue
            last = check_hls(final, data.decode("utf-8", "replace"), ua, depth + 1)
            if last == "ok":
                return "ok"
        return last
    segs = [l for l in lines if l and not l.startswith("#")]
    if not segs:
        return "no_segments"
    seg = urljoin(url, segs[-1])  # newest segment (live edge)
    try:
        _, data = get(seg, ua, 4096, "bytes=0-4095")
    except Exception as e:  # noqa: BLE001
        return "segment_" + reason(e)
    return "ok" if len(data) >= 188 else "segment_empty"


def reason(e):
    if isinstance(e, urllib.error.HTTPError):
        return f"http_{e.code}"
    r = getattr(e, "reason", e)
    if isinstance(r, (socket.timeout, TimeoutError)) or "timed out" in str(r):
        return "timeout"
    if isinstance(r, ssl.SSLError) or "SSL" in str(r) or "CERTIFICATE" in str(r).upper():
        return "ssl"
    if isinstance(r, socket.gaierror):
        return "dns"
    if isinstance(r, ConnectionRefusedError):
        return "refused"
    return "network"


def check(url, ua):
    host = (urlparse(url).hostname or "").lower()
    if any(host == h or host.endswith("." + h) for h in UNSUPPORTED_HOSTS):
        return "unsupported_site", 0
    if not url.lower().startswith(("http://", "https://")):
        return "unsupported_scheme", 0
    t0 = time.time()
    try:
        final, head = get(url, ua or TV_UA, 1 << 20)
    except Exception as e:  # noqa: BLE001
        return reason(e), 0
    if head.lstrip(BOM_WS)[:7] == b"#EXTM3U":
        res = check_hls(final, head.lstrip(BOM_WS).decode("utf-8", "replace"), ua or TV_UA)
    elif b"<MPD" in head[:4096]:
        res = "ok"
    elif head[:1] == b"\x47" or head[:3] == b"FLV" or b"ftyp" in head[:16]:
        res = "ok"
    elif len(head) > 1024 and b"<html" not in head[:2048].lower():
        res = "ok"
    else:
        res = "bad_content"
    return res, round(time.time() - t0, 2)


def main():
    entries = []
    for name, url in SOURCES:
        print(f"Downloading {name} playlist...", flush=True)
        _, data = get(url, TV_UA, 50 << 20)
        items = parse(data.decode("utf-8", "replace"))
        for it in items:
            it["source"] = name
        print(f"  {len(items)} entries", flush=True)
        entries += items

    iptv_countries = {e.get("group-title", "") for e in entries if e["source"] == "iptv-org"}
    entries = [e for e in entries if (e["source"] not in FAST or fast_entry(e)) and not SKIP.search(e["name"])]
    for e in entries:
        if e["source"] in FAST:
            continue
        g = (e.get("group-title") or "").split(";")[0].strip()
        if e["source"] == "Free-TV":
            g = GROUP_MAP.get(g, g)
            if g in NON_COUNTRY:
                g = "International"
        e["country"] = g or "International"
        e["name"] = TAGS.sub("", e["name"]).strip()

    unmatched = sorted({e["country"] for e in entries if e["source"] == "Free-TV"} - iptv_countries)
    if unmatched:
        print("Free-TV groups with no iptv-org country of the same name (kept as-is):", ", ".join(unmatched), flush=True)

    urls = {}
    for e in entries:
        urls.setdefault(e["url"], e.get("ua", ""))
    if "--limit" in sys.argv:  # smoke test: check only the first N links, write to free/test-run/
        n = int(sys.argv[sys.argv.index("--limit") + 1])
        urls = dict(list(urls.items())[:n])
        entries = [e for e in entries if e["url"] in urls]
        global OUT_DIR
        OUT_DIR = OUT_DIR / "test-run"
    total = len(urls)
    print(f"\nChecking {total} unique stream links with {WORKERS} parallel requests (timeout {TIMEOUT}s)...\n", flush=True)

    results, done, ok, t0 = {}, 0, 0, time.time()
    with ThreadPoolExecutor(WORKERS) as pool:
        futs = {pool.submit(check, u, ua): u for u, ua in urls.items()}
        for f in as_completed(futs):
            u = futs[f]
            try:
                results[u] = f.result()
            except Exception as e:  # noqa: BLE001
                results[u] = ("error_" + type(e).__name__, 0)
            done += 1
            ok += results[u][0] == "ok"
            if done % 250 == 0 or done == total:
                el = time.time() - t0
                eta = el / done * (total - done)
                print(f"  {done:>6}/{total}  working {ok:>5} ({ok / done:5.1%})  elapsed {el / 60:4.1f} min  remaining ~{eta / 60:4.1f} min", flush=True)

    # Build the playlist: working only, one entry per (country, url), sorted by country then name.
    # A FAST-service channel is skipped when a working channel of the same name is already in that
    # country (the same channel is often on several services, and in iptv-org too).
    seen, keep, names = set(), [], set()
    for e in sorted(entries, key=lambda e: e["source"] in FAST):
        if results[e["url"]][0] != "ok":
            continue
        k = (e["country"], e["url"])
        nk = (e["country"], name_key(e["name"]))
        if k in seen or (e["source"] in FAST and nk in names):
            continue
        seen.add(k)
        names.add(nk)
        keep.append(e)
    keep.sort(key=lambda e: (e["country"] == "International", e["country"].casefold(), e["name"].casefold()))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    lines = ["#EXTM3U", f"# Working channels from iptv-org/iptv, Free-TV/iptv and APSATTV's FAST lists, checked {stamp}"]
    for e in keep:
        attrs = []
        if e.get("tvg-id"):
            attrs.append(f'tvg-id="{e["tvg-id"]}"')
        if e.get("tvg-logo"):
            attrs.append(f'tvg-logo="{e["tvg-logo"]}"')
        attrs.append(f'group-title="{e["country"]}"')
        lines.append(f'#EXTINF:-1 {" ".join(attrs)},{e["name"]}')
        if e.get("ua"):
            lines.append(f'#EXTVLCOPT:http-user-agent={e["ua"]}')
        lines.append(e["url"])
    (OUT_DIR / "working.m3u").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Report
    per = {}
    for e in entries:
        c = per.setdefault(e["country"], {"total": set(), "ok": set()})
        c["total"].add(e["url"])
        if results[e["url"]][0] == "ok":
            c["ok"].add(e["url"])
    reasons = {}
    for r, _ in results.values():
        reasons[r] = reasons.get(r, 0) + 1
    src = {}
    for e in entries:
        s = src.setdefault(e["source"], {"total": set(), "ok": set()})
        s["total"].add(e["url"])
        if results[e["url"]][0] == "ok":
            s["ok"].add(e["url"])
    ref_fail = sum(1 for e in entries if e.get("referrer") and results[e["url"]][0] != "ok")

    rep = [f"# Free channel check, {stamp}", "",
           f"Checked **{total}** unique links from this PC's network. **{ok}** work ({ok / total:.0%}).",
           f"The app's list has **{len(keep)}** entries (a channel listed under several countries appears in each).", "",
           "| Source | Working | Links |", "|---|---:|---:|"]
    for s, v in src.items():
        rep.append(f"| {s} | {len(v['ok'])} | {len(v['total'])} |")
    rep += ["", "## Why links failed", "", "| Reason | Links |", "|---|---:|"]
    for r, n in sorted(reasons.items(), key=lambda x: -x[1]):
        if r != "ok":
            rep.append(f"| {r} | {n} |")
    rep += ["", f"{ref_fail} failed links are marked as needing an HTTP Referer, which the TV's player can't send.", "",
            "## By country", "", "| Country | Working | Links |", "|---|---:|---:|"]
    for c in sorted(per, key=lambda c: (c == "International", c.casefold())):
        rep.append(f"| {c} | {len(per[c]['ok'])} | {len(per[c]['total'])} |")
    (OUT_DIR / "check-report.md").write_text("\n".join(rep) + "\n", encoding="utf-8")
    (OUT_DIR / "check-results.json").write_text(json.dumps({u: r for u, r in results.items()}, indent=0), encoding="utf-8")

    print(f"\nDone in {(time.time() - t0) / 60:.1f} min: {ok} of {total} links work.")
    print(f"Wrote {OUT_DIR / 'working.m3u'} ({len(keep)} entries) and check-report.md")


if __name__ == "__main__":
    sys.exit(main())
