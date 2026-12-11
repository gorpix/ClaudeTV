"""Match free channels to programme-guide entries on iptv-epg.org.

iptv-epg.org publishes one plain-XML guide per country (epg-hr.xml, epg-gb.xml, ...). The files are
big (HR 22 MB, GB 71 MB), so here on the PC we read only the top of each one, the <channel> list that
comes before the programmes, and work out which guide entry belongs to which of our channels.
The TV later downloads a country's file only when you browse a channel that needs it.

Used by tag_channels.py; the channel lists are cached in free/epg-channels.json for a week.
"""
import json
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SITE = "https://iptv-epg.org/"
BASE = "https://iptv-epg.org/files/epg-{src}.xml"
CACHE = Path(__file__).resolve().parent.parent / "free" / "epg-channels.json"
UA = "Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36"

# Free streaming services publish their own small guides (i.mjh.nz, plain XML, per region).
# Their stream links carry the service's channel id, so these match exactly, not by name.
MJH = "https://i.mjh.nz/{svc}/{region}.xml"
EXTRA_REGIONS = {
    "plu": ("PlutoTV", "us gb ca de fr it es br mx ar cl dk no se".split()),
    "sam": ("SamsungTVPlus", "us gb ca de at ch fr it es in kr".split()),
    # epg.pw: much smaller than iptv-epg.org for these two (US 164 MB vs 508 MB, UK 20 MB vs 71 MB).
    "pw": ("epg.pw", ["us", "gb"]),
}
PW = "https://epg.pw/xmltv/epg_{region}.xml"
BIG_OK = {"pw-us"}   # over the size cap, but the only US cable guide the TV can manage (slowly)
FEED_WEST = re.compile(r"\(pacific\)|\bpacific\b|\bwest\b", re.I)
PLUTO_ID = re.compile(r"(?:jmp2\.uk/plu-|pluto\.tv/(?:[^\s\"]*?/)?(?:channels?|channel)/)([0-9a-f]{24})")
STVP_ID = re.compile(r"jmp2\.uk/stvp-([A-Za-z0-9]+)")

CHAN = re.compile(r'<channel\b[^>]*\bid="([^"]*)"[^>]*>(.*?)</channel>', re.S)
DNAME = re.compile(r"<display-name[^>]*>(.*?)</display-name>", re.S)
PREFIX = re.compile(r"^[A-Z]{2,3}\s*[-:|]\s*")          # "HR - HRT 1" -> "HRT 1"
MAX_CHANNELS = 1000   # ~80 MB of guide; the US file (12,600 channels, ~500 MB) is far too big for the TV
NOISE = re.compile(r"\b(hd|fhd|uhd|4k|sd|tv|channel|east|west)\b")


def norm(name):
    """Comparable form of a channel name: 'HR - HRT 1 HD' -> 'hrt1'."""
    s = PREFIX.sub("", name.strip()).lower().replace("&amp;", "&").replace("&", "and")
    s = NOISE.sub(" ", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def pw_key(name):
    """'The Travel Channel HD (Pacific)' / 'Cinemax (United States) West' -> 'travelchannel' / 'cinemax'."""
    s = re.sub(r"\([^)]*\)", " ", name)
    s = re.sub(r"^\s*the\s+", "", s, flags=re.I)
    s = re.sub(r"\b(pacific|us|usa)\b", " ", s, flags=re.I)
    return norm(s)


def stem(tvg_id):
    """'HRT1.hr@HD' -> ('hrt1.hr', 'hrt1', 'hr')."""
    base = tvg_id.split("@")[0].strip().lower()
    st, _, cc = base.rpartition(".")
    return base, st or base, cc if st else ""


def countries():
    try:
        req = urllib.request.Request(SITE, headers={"User-Agent": UA})
        html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
        found = sorted(set(re.findall(r"epg-([a-z]{2})\.xml", html)))
        if found:
            return found
    except Exception as e:
        print(f"  could not list guide countries ({e}); using the built-in list")
    return ("al am ar at au ba be bg bo br bs by ca ch cl co cr cw cz de dk do ec es fi fr gb ge gr gt hk hn "
            "hr hu id il in is it jm lt lu lv me mk mt mx my ni nl no nz pa pe pl pt py ro rs ru se sg sv th "
            "tr tt tw us uy ve za").split()


def source_url(src):
    if "-" in src:                                     # "plu-us" -> i.mjh.nz/PlutoTV/us.xml
        kind, region = src.split("-", 1)
        if kind == "pw":
            return PW.format(region=region.upper())
        return MJH.format(svc=EXTRA_REGIONS[kind][0], region=region)
    return BASE.format(src=src)


def head_channels(src):
    """Stream one guide file until its first <programme> and return [(id, [names])]."""
    req = urllib.request.Request(source_url(src), headers={"User-Agent": UA})
    buf = b""
    with urllib.request.urlopen(req, timeout=60) as r:
        while True:
            chunk = r.read(65536)
            if not chunk:
                break
            buf += chunk
            if b"<programme" in buf[-70000:]:
                break
    text = buf.decode("utf-8", "replace")
    text = text[: text.find("<programme")] if "<programme" in text else text
    return [(cid, [d.strip() for d in DNAME.findall(body)]) for cid, body in CHAN.findall(text)]


def load(refresh=False, offline=False):
    if CACHE.exists() and not refresh:
        data = json.loads(CACHE.read_text(encoding="utf-8"))
        if (offline or time.time() - data.get("at", 0) < 7 * 86400) and data.get("v") == 2:
            return data["countries"]
    if offline:
        return {}
    srcs = countries() + [f"{k}-{r}" for k, (_, regions) in EXTRA_REGIONS.items() for r in regions]
    print(f"Reading the channel lists of {len(srcs)} guide files (iptv-epg.org, i.mjh.nz)...", flush=True)
    out = {}

    def one(src):
        try:
            return src, head_channels(src)
        except Exception as e:
            print(f"  {src}: {e}")
            return src, []

    with ThreadPoolExecutor(8) as ex:
        for src, chans in ex.map(one, srcs):
            if chans:
                out[src] = chans
    CACHE.write_text(json.dumps({"v": 2, "at": time.time(), "countries": out}), encoding="utf-8")
    return out


class Matcher:
    """Find (src, guide id) for a channel from its tvg-id and name."""

    def __init__(self, guides):
        self.exists = set(guides)                    # countries with a guide, even one too big to use
        usable = {src: ch for src, ch in guides.items() if len(ch) <= MAX_CHANNELS or src in BIG_OK}
        self.size = {src: len(ch) for src, ch in usable.items()}
        self.by_id, self.by_stem, self.by_name = {}, {}, {}
        self.ids = {src: {cid for cid, _ in ch} for src, ch in usable.items() if "-" in src}
        # epg.pw names carry the feed: "Starz Encore (Pacific)", "HBO East". Key them by name without
        # the feed part, and remember which feed each entry is, so West streams get the West schedule.
        self.pw = {}
        for src, chans in usable.items():
            if not src.startswith("pw-"):
                continue
            for cid, names in chans:
                for n in names[:1]:
                    k = pw_key(n)
                    if k:
                        self.pw.setdefault((src, k), {}).setdefault("w" if FEED_WEST.search(n) else "e", cid)
        for src, chans in usable.items():
            if src.startswith("pw-"):
                continue
            if "-" in src:                               # service guides: matched by id / own-region name only
                for cid, names in chans:
                    for n in names:
                        if norm(n):
                            self.by_name.setdefault((src, norm(n)), cid)
                continue
            for cid, names in chans:
                base, st, _ = stem(cid)
                self.by_id.setdefault(base, []).append((src, cid))
                if len(st) >= 6:                 # short stems ("tv1", "nova") collide across countries
                    self.by_stem.setdefault(st, []).append((src, cid))
                for n in names:
                    k = norm(n)
                    if k:
                        self.by_name.setdefault((src, k), cid)

    def _service(self, kind, cid, cc):
        hits = [(src, cid) for src in self.size if src.startswith(kind + "-") and cid in self.ids[src]]
        if not hits:
            return None
        own = [h for h in hits if h[0] == f"{kind}-{cc}"]
        return min(own or hits, key=lambda h: self.size[h[0]])

    def _best(self, hits, cc):
        own = [h for h in hits if h[0] == cc or (cc == "uk" and h[0] == "gb")]
        return min(own or hits, key=lambda h: self.size[h[0]])   # smallest file = quickest on the TV

    def _pw(self, cc, name):
        src = "pw-" + ("gb" if cc == "uk" else cc)
        feeds = self.pw.get((src, pw_key(name)))
        if not feeds:
            return None
        want = "w" if FEED_WEST.search(name) else "e"
        return src, feeds.get(want) or feeds.get("e") or next(iter(feeds.values()))

    def match(self, tvg_id, name, url="", logo=""):
        base, st, cc = stem(tvg_id or "")
        m = PLUTO_ID.search(url) or PLUTO_ID.search(logo)
        if m:
            return self._service("plu", m.group(1), cc)
        m = STVP_ID.search(url)
        if m:
            return self._service("sam", m.group(1), cc)
        if cc in ("uk", "gb"):
            hit = self._pw(cc, name)
            if hit:
                return hit
        if base and base in self.by_id:
            return self._best(self.by_id[base], cc)
        src = "gb" if cc == "uk" else cc
        if src in self.size:
            k = norm(name)
            if k and (src, k) in self.by_name:
                return src, self.by_name[(src, k)]
        # Another country's listing of the same brand is often a different feed (CBeebies NZ is not
        # CBeebies Poland), so borrow one only when the channel's own country has no guide at all.
        if st and st in self.by_stem and src not in self.exists:
            return self._best(self.by_stem[st], cc)
        k = norm(name)                                   # e.g. "CBS News 24/7" in Samsung TV Plus US
        for kind in ("sam", "plu"):
            cid = k and self.by_name.get((f"{kind}-{cc}", k))
            if cid:
                return f"{kind}-{cc}", cid
        if cc == "us":
            return self._pw(cc, name)
        return None


# ---- epg.pw clock check ----------------------------------------------------------------------
# epg.pw labels every time "+0000", but its files are not really UTC, and not consistently off
# (in Dec 2026 the US file ran 8 h late and the UK file 8 h early). So each build compares one
# channel with a trusted listing of the same feed and measures the shift. A source whose shift
# can't be confirmed is left out: no guide is better than one that is hours wrong.
PW_ANCHORS = {
    "pw-us": ("CNN HD", "ca", "CNN.ca"),           # Canada carries the US CNN feed
    "pw-gb": ("BBC One West HD", "gb", "BBCOne.uk"),
}
PROG = re.compile(r'<programme\b([^>]*)>(.*?)</programme>', re.S)
TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.S)


def _attr(head, name):
    m = re.search(name + r'="([^"]*)"', head)
    return m.group(1) if m else ""


def _utc_minutes(stamp):
    m = re.match(r"(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\d*\s*([+-]\d{4})?", stamp)
    if not m:
        return None
    from datetime import datetime, timezone
    t = datetime(*map(int, m.groups()[:5]), tzinfo=timezone.utc).timestamp() / 60
    off = m.group(6) or "+0000"
    return t - (1 if off[0] == "+" else -1) * (int(off[1:3]) * 60 + int(off[3:5]))


def listings(src, cid):
    """[(utc minute as labelled, normalised title)] for one channel, read as a stream."""
    req = urllib.request.Request(source_url(src), headers={"User-Agent": UA})
    out, buf = [], ""
    want = f'channel="{cid}"'
    with urllib.request.urlopen(req, timeout=120) as r:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            buf += chunk.decode("utf-8", "replace")
            last = 0
            for m in PROG.finditer(buf):
                last = m.end()
                if want in m.group(1):
                    t = TITLE.search(m.group(2))
                    st = _utc_minutes(_attr(m.group(1), "start"))
                    if t and st is not None:
                        out.append((st, re.sub(r"[^a-z0-9]", "", t.group(1).lower())))
            buf = buf[last:] if last else buf[-200000:]
    return out


def pw_shifts(names_by_src):
    """{'pw-us': minutes to add} for the epg.pw files whose clock could be confirmed."""
    shifts = {}
    for src, (pw_name, ref_src, ref_id) in PW_ANCHORS.items():
        pw_id = next((cid for cid, n in names_by_src.get(src, []) if n and n[0] == pw_name), None)
        if not pw_id:
            print(f"  {src}: anchor channel '{pw_name}' not found; leaving this guide out")
            continue
        try:
            a, b = listings(src, pw_id), set(listings(ref_src, ref_id))
        except Exception as e:
            print(f"  {src}: clock check failed ({e}); leaving this guide out")
            continue
        best = max(range(-28 * 30, 29 * 30, 30), key=lambda sh: sum((t + sh, ti) in b for t, ti in a))
        hits = sum((t + best, ti) in b for t, ti in a)
        if hits >= 5:
            shifts[src] = best
            print(f"  {src}: times are {-best / 60:+.1f} h off; correcting ({hits} programmes agree with {ref_src}:{ref_id})")
        else:
            print(f"  {src}: only {hits} programmes agree with {ref_src}:{ref_id}; leaving this guide out")
    return shifts
