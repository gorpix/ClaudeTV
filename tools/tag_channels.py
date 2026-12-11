"""
Turns free/working.m3u (from check_free_channels.py) into the list the app bundles, free/free-tv.m3u:

  1. Probes every stream once (cached in free/probe.json) for:
       - resolution: HLS master playlist RESOLUTION=, else the H.264/HEVC sequence parameter set (SPS)
         inside a video segment, else the "(1080p)" label in the name
       - frame rate: HLS FRAME-RATE=, else frame timestamps (PTS) in the segment, else the SPS timing info
       - bitrate: segment size / segment duration, else the playlist's declared BANDWIDTH
       - audio tracks + languages: HLS audio renditions, DASH audio sets, or the MPEG-TS program map
       - subtitle tracks: HLS/DASH subtitle tracks, DVB/teletext subtitles and ATSC captions in the program map
  2. Puts the channels named in tools/curated.py into "<category>" groups (marked x-top="1") at the start,
     and every other channel into its country group.
  3. Writes tags the app shows next to each channel:
       x-res="1080" x-fps="50" x-lang="hr" x-audio="hu,en" x-subs="en"

    python tools\\tag_channels.py              probe new streams, then build (about 5-8 minutes the first time)
    python tools\\tag_channels.py --reprobe    probe everything again
    python tools\\tag_channels.py --no-probe   only rebuild from the cache (after editing curated.py)

Also writes free/top-channels.md: the Top channels with their tags, and what's missing.
"""
import json
import re
import ssl
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_free_channels import TV_UA, ATTR, parse  # noqa: E402
from curated import CURATED, EPG_ALIAS, MERGE, MERGE_MOVE, SHOWS  # noqa: E402
PICKS = CURATED + [("24/7 · " + genre, names) for genre, names in SHOWS]   # 24/7 genres: see curated.SHOWS
import epg_match  # noqa: E402
import logo_bg  # noqa: E402
import logo_local  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FREE = ROOT / "free"
LANG_URL = "https://iptv-org.github.io/iptv/index.language.m3u"
CAT_URL = "https://iptv-org.github.io/iptv/index.category.m3u"
WORKERS = 64
TIMEOUT = 10
DEADLINE = 20
SEG_BYTES = 200_000          # program map + a keyframe's SPS + a few frames' timestamps
CTX = ssl.create_default_context()
LABEL = re.compile(r"\s*\((\d{3,4})[pi]\)")
MARKS = re.compile(r"\s*[ⓈⒼⓎ]")

# iptv-org language names -> short codes the app shows
LANG_CODE = {
    "English": "en", "Croatian": "hr", "Serbian": "sr", "Bosnian": "bs", "Slovenian": "sl", "Montenegrin": "me",
    "Macedonian": "mk", "Albanian": "sq", "Hungarian": "hu", "Czech": "cs", "Slovak": "sk", "Polish": "pl",
    "Romanian": "ro", "Bulgarian": "bg", "German": "de", "French": "fr", "Italian": "it", "Spanish": "es",
    "Portuguese": "pt", "Dutch": "nl", "Greek": "el", "Turkish": "tr", "Russian": "ru", "Ukrainian": "uk",
    "Arabic": "ar", "Persian": "fa", "Hebrew": "he", "Hindi": "hi", "Urdu": "ur", "Bengali": "bn", "Tamil": "ta",
    "Chinese": "zh", "Japanese": "ja", "Korean": "ko", "Vietnamese": "vi", "Thai": "th", "Indonesian": "id",
    "Malay": "ms", "Swedish": "sv", "Norwegian": "no", "Danish": "da", "Finnish": "fi", "Icelandic": "is",
    "Estonian": "et", "Latvian": "lv", "Lithuanian": "lt", "Georgian": "ka", "Armenian": "hy", "Azerbaijani": "az",
    "Kazakh": "kk", "Mongolian": "mn", "Catalan": "ca", "Basque": "eu", "Galician": "gl", "Welsh": "cy",
    "Irish": "ga", "Filipino": "tl", "Tagalog": "tl", "Swahili": "sw", "Amharic": "am", "Somali": "so",
    "Pashto": "ps", "Dari (Parsi)": "fa", "Kurdish": "ku", "Letzeburgesch": "lb", "Maltese": "mt", "Belarusian": "be",
}
COUNTRY_LANG = {"Croatia": "hr", "United Kingdom": "en", "United States": "en", "Ireland": "en",
                "Australia": "en", "New Zealand": "en"}
# ISO 639-2 codes found inside streams -> short codes
ISO3 = {"eng": "en", "hrv": "hr", "scr": "hr", "srp": "sr", "scc": "sr", "bos": "bs", "slv": "sl", "hun": "hu",
        "ces": "cs", "cze": "cs", "slk": "sk", "slo": "sk", "pol": "pl", "ron": "ro", "rum": "ro", "bul": "bg",
        "deu": "de", "ger": "de", "fra": "fr", "fre": "fr", "ita": "it", "spa": "es", "por": "pt", "nld": "nl",
        "dut": "nl", "ell": "el", "gre": "el", "tur": "tr", "rus": "ru", "ukr": "uk", "ara": "ar", "heb": "he",
        "hin": "hi", "zho": "zh", "chi": "zh", "jpn": "ja", "kor": "ko", "swe": "sv", "nor": "no", "dan": "da",
        "fin": "fi", "cym": "cy", "wel": "cy", "mkd": "mk", "mac": "mk", "sqi": "sq", "alb": "sq", "cat": "ca",
        "fas": "fa", "per": "fa", "kat": "ka", "geo": "ka", "est": "et", "lav": "lv", "lit": "lt"}
EN_CODES = {"en"}


def short_lang(code):
    c = (code or "").strip().lower().replace("_", "-").split("-")[0]
    if c in ("", "und", "mis", "mul", "zxx", "qaa", "?", "nar", "aud", "qad"):
        return ""
    return ISO3.get(c, c if len(c) == 2 else "")


def fetch(url, ua, limit):
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=TIMEOUT, context=CTX) as r:
        buf, end = bytearray(), time.time() + DEADLINE
        while len(buf) < limit and time.time() < end:
            chunk = r.read1(min(65536, limit - len(buf)))
            if not chunk:
                break
            buf += chunk
        return r.geturl(), bytes(buf), r.headers.get("Content-Length")


def m3u_map(url):
    """url -> set of group-titles, from an iptv-org index playlist (an entry repeats per group)."""
    _, data, _ = fetch(url, TV_UA, 64 << 20)
    out = defaultdict(set)
    for e in parse(data.decode("utf-8", "replace")):
        g = e.get("group-title", "")
        if g and g != "Undefined":
            for part in g.split(";"):
                out[e["url"]].add(part.strip())
    return out


# ---------- H.264 / HEVC sequence parameter sets ----------

class Bits:
    def __init__(self, b):
        self.b, self.i = b, 0

    def u(self, n):
        v = 0
        for _ in range(n):
            byte = self.b[self.i >> 3] if (self.i >> 3) < len(self.b) else 0
            v = (v << 1) | ((byte >> (7 - (self.i & 7))) & 1)
            self.i += 1
        return v

    def ue(self):
        z = 0
        while self.u(1) == 0:
            z += 1
            if z > 31:
                raise ValueError("bad exp-golomb")
        return (1 << z) - 1 + self.u(z)

    def se(self):
        k = self.ue()
        return (k + 1) // 2 if k & 1 else -(k // 2)


def sps_info(nal):
    """H.264 SPS -> (width, height, interlaced, fps or None)."""
    r = Bits(nal[1:].replace(b"\x00\x00\x03", b"\x00\x00"))   # undo emulation prevention
    profile = r.u(8); r.u(8); r.u(8); r.ue()
    chroma = 1
    if profile in (100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135):
        chroma = r.ue()
        if chroma == 3:
            r.u(1)
        r.ue(); r.ue(); r.u(1)
        if r.u(1):
            for i in range(8 if chroma != 3 else 12):
                if r.u(1):
                    last, nxt = 8, 8
                    for _ in range(16 if i < 6 else 64):
                        if nxt:
                            nxt = (last + r.se() + 256) % 256
                        last = nxt or last
    r.ue()
    poc = r.ue()
    if poc == 0:
        r.ue()
    elif poc == 1:
        r.u(1); r.se(); r.se()
        for _ in range(r.ue()):
            r.se()
    r.ue(); r.u(1)
    w_mbs, h_units = r.ue() + 1, r.ue() + 1
    frame_mbs_only = r.u(1)
    if not frame_mbs_only:
        r.u(1)
    r.u(1)
    w, h = w_mbs * 16, (2 - frame_mbs_only) * h_units * 16
    if r.u(1):
        cl, cr, ct, cb = r.ue(), r.ue(), r.ue(), r.ue()
        w -= (cl + cr) * (2 if chroma in (1, 2) else 1)
        h -= (ct + cb) * (2 if chroma == 1 else 1) * (2 - frame_mbs_only)
    fps = None
    if r.u(1):                                  # VUI: skip to the timing info
        if r.u(1) and r.u(8) == 255:
            r.u(32)
        if r.u(1):
            r.u(1)
        if r.u(1):
            r.u(4)
            if r.u(1):
                r.u(24)
        if r.u(1):
            r.ue(); r.ue()
        if r.u(1):
            units, scale = r.u(32), r.u(32)
            if units:
                f = scale / (2 * units)
                if 10 <= f <= 120:
                    fps = round(f, 2)
    return w, h, not frame_mbs_only, fps


def hevc_info(nal):
    r = Bits(nal[2:].replace(b"\x00\x00\x03", b"\x00\x00"))
    r.u(4)
    max_sub = r.u(3)
    r.u(1)
    r.u(96)
    flags = [(r.u(1), r.u(1)) for _ in range(max_sub)]
    if max_sub:
        for _ in range(max_sub, 8):
            r.u(2)
    for p, l in flags:
        if p:
            r.u(88)
        if l:
            r.u(8)
    r.ue()
    chroma = r.ue()
    if chroma == 3:
        r.u(1)
    w, h = r.ue(), r.ue()
    if r.u(1):
        cl, cr, ct, cb = r.ue(), r.ue(), r.ue(), r.ue()
        w -= (cl + cr) * (2 if chroma in (1, 2) else 1)
        h -= (ct + cb) * (2 if chroma == 1 else 1)
    return w, h, False, None


# ---------- MPEG-TS ----------

AUDIO_TYPES = {0x03, 0x04, 0x0F, 0x11, 0x81, 0x87}
AUDIO_DESCS = {0x6A, 0x7A, 0x7B, 0x7C}        # AC-3, E-AC-3, DTS, AAC (stream_type 0x06 carries them)


def lang_of(code):
    return code.decode("latin-1", "replace").strip("\x00 ").lower()


def ts_scan(data):
    out = {"size": None, "subs": [], "cc": False, "fps": None, "audio": []}
    start = data.find(b"\x47")
    while start >= 0 and start + 376 < len(data) and not (data[start + 188] == 0x47 and data[start + 376] == 0x47):
        start = data.find(b"\x47", start + 1)
    if start < 0:
        return out
    pmt_pids, video, vtype, pes, pts, pmt_done = set(), None, None, bytearray(), [], False
    for off in range(start, len(data) - 187, 188):
        p = data[off:off + 188]
        if p[0] != 0x47:
            continue
        pid = ((p[1] & 0x1F) << 8) | p[2]
        pusi = p[1] & 0x40
        afc = (p[3] >> 4) & 3
        i = 4
        if afc in (2, 3):
            i += 1 + p[4]
        if afc == 2 or i >= 188:
            continue
        pay = p[i:]
        if pid == 0 and pusi:
            sec = pay[1 + pay[0]:]
            n = ((sec[1] & 0x0F) << 8 | sec[2]) + 3
            for j in range(8, min(n, len(sec)) - 4, 4):
                if sec[j] << 8 | sec[j + 1]:
                    pmt_pids.add(((sec[j + 2] & 0x1F) << 8) | sec[j + 3])
        elif pid in pmt_pids and pusi and not pmt_done:
            pmt_done = True
            sec = pay[1 + pay[0]:]
            n = min(((sec[1] & 0x0F) << 8 | sec[2]) + 3, len(sec)) - 4
            j = 12 + (((sec[10] & 0x0F) << 8) | sec[11])
            while j + 5 <= n:
                st, epid = sec[j], ((sec[j + 1] & 0x1F) << 8) | sec[j + 2]
                el = ((sec[j + 3] & 0x0F) << 8) | sec[j + 4]
                d, dend = j + 5, min(j + 5 + el, len(sec))
                lang, is_audio = "", st in AUDIO_TYPES
                while d + 2 <= dend:
                    tag, ln = sec[d], sec[d + 1]
                    body = sec[d + 2:d + 2 + ln]
                    if tag == 0x0A and len(body) >= 3:   # ISO 639 language
                        lang = lang_of(body[:3])
                    elif tag in AUDIO_DESCS and st == 0x06:
                        is_audio = True
                    elif tag == 0x59:
                        for k in range(0, len(body) - 7, 8):
                            out["subs"].append(("dvb", lang_of(body[k:k + 3])))
                    elif tag == 0x56:
                        for k in range(0, len(body) - 4, 5):
                            if (body[k + 3] >> 3) in (2, 5):
                                out["subs"].append(("teletext", lang_of(body[k:k + 3])))
                    elif tag == 0x86 and body:
                        for k in range(1, len(body) - 5, 6):
                            out["subs"].append(("cc", lang_of(body[k:k + 3])))
                    d += 2 + ln
                if is_audio:
                    out["audio"].append(lang or "und")
                if st in (0x1B, 0x24) and video is None:
                    video, vtype = epid, st
                j = dend
        elif pid == video and video is not None:
            if pusi and len(pay) > 13 and pay[:3] == b"\x00\x00\x01":
                if pay[7] & 0x80:
                    q = pay[9:14]
                    pts.append(((q[0] >> 1) & 7) << 30 | q[1] << 22 | (q[2] >> 1) << 15 | q[3] << 7 | q[4] >> 1)
                pay = pay[9 + pay[8]:]
            pes += pay
    if video is None:
        return out
    pts = sorted(set(pts))
    gaps = sorted(b - a for a, b in zip(pts, pts[1:]) if 0 < b - a < 90000)
    if len(gaps) >= 4:
        out["fps"] = round(90000 / gaps[len(gaps) // 2], 2)
    b = bytes(pes)
    for m in re.finditer(b"\x00\x00\x01", b):
        k = m.end()
        if k >= len(b):
            break
        if vtype == 0x1B:
            t = b[k] & 0x1F
            if t == 7 and out["size"] is None:
                try:
                    out["size"] = sps_info(b[k:k + 300])
                except Exception:  # noqa: BLE001
                    pass
            elif t == 6 and b"GA94" in b[k:k + 40]:
                out["cc"] = True
        else:
            t = (b[k] >> 1) & 0x3F
            if t == 33 and out["size"] is None:
                try:
                    out["size"] = hevc_info(b[k:k + 300])
                except Exception:  # noqa: BLE001
                    pass
            elif t in (39, 40) and b"GA94" in b[k:k + 40]:
                out["cc"] = True
    return out


# ---------- probing one stream ----------

def media_attrs(line):
    return {k.upper(): v for k, v in ATTR.findall(line)}


def probe(url, ua, label_h):
    res = {"height": None, "how": "", "subs": [], "cc": False, "err": "", "interlaced": False,
           "fps": None, "fps_how": "", "mbps": None, "mbps_how": "", "audio": [], "audio_how": ""}
    try:
        final, data, _ = fetch(url, ua, 2 << 20)
    except Exception as e:  # noqa: BLE001
        res["err"] = type(e).__name__
        return res
    text = data.decode("utf-8", "replace")
    head = data.lstrip(b"\xef\xbb\xbf \t\r\n")[:1]
    if head == b"<" and "<MPD" in text:                     # DASH
        hs = [int(h) for h in re.findall(r'\bheight="(\d+)"', text)]
        if hs:
            res.update(height=max(hs), how="mpd")
        bws = [int(b) for b in re.findall(r'<Representation[^>]*\bbandwidth="(\d+)"', text)]
        if bws:
            res.update(mbps=round(max(bws) / 1e6, 2), mbps_how="declared")
        fr = re.findall(r'frameRate="(\d+)(?:/(\d+))?"', text)
        if fr:
            res.update(fps=round(max(int(a) / int(b or 1) for a, b in fr), 2), fps_how="declared")
        for a in re.finditer(r"<AdaptationSet[^>]*>", text):
            tag = a.group(0)
            lm = re.search(r'\blang="([^"]+)"', tag)
            lang = (lm.group(1) if lm else "und").lower()
            if 'contentType="audio"' in tag or 'mimeType="audio' in tag:
                res["audio"].append(lang)
            elif 'contentType="text"' in tag or "text/vtt" in tag or "ttml" in tag:
                res["subs"].append(("dash", lang))
        res["audio_how"] = "mpd"
        return res
    if head != b"#":
        return res
    lines = [l.strip() for l in text.splitlines()]
    if "#EXT-X-STREAM-INF" in text:
        best, best_bw, heights, best_attrs, audio = None, -1, [], "", {}
        for i, l in enumerate(lines):
            if l.startswith("#EXT-X-MEDIA:"):
                a = media_attrs(l)
                t = a.get("TYPE")
                if t in ("SUBTITLES", "CLOSED-CAPTIONS"):
                    res["subs"].append(("hls-subs" if t == "SUBTITLES" else "hls-cc",
                                        (a.get("LANGUAGE") or a.get("NAME") or "?").lower()))
                elif t == "AUDIO":
                    # several groups usually repeat the same tracks at different bitrates: key by language/name
                    key = (a.get("LANGUAGE") or a.get("NAME") or "und").lower()
                    audio[key] = 1
            elif l.startswith("#EXT-X-STREAM-INF") and i + 1 < len(lines):
                rm = re.search(r"RESOLUTION=(\d+)x(\d+)", l)
                if rm:
                    heights.append(min(int(rm.group(1)), int(rm.group(2))))   # vertical video: use the short side
                bw = int(re.search(r"BANDWIDTH=(\d+)", l).group(1)) if "BANDWIDTH=" in l else 0
                if bw > best_bw and lines[i + 1] and not lines[i + 1].startswith("#"):
                    best, best_bw, best_attrs = urljoin(final, lines[i + 1]), bw, l
        if audio:
            res.update(audio=list(audio), audio_how="playlist")
        if heights:
            res.update(height=max(heights), how="playlist")
        am = re.search(r"AVERAGE-BANDWIDTH=(\d+)", best_attrs) or re.search(r"[:,]BANDWIDTH=(\d+)", best_attrs)
        if am:
            res.update(mbps=round(int(am.group(1)) / 1e6, 2), mbps_how="declared")
        fm = re.search(r"FRAME-RATE=([\d.]+)", best_attrs)
        if fm:
            res.update(fps=round(float(fm.group(1)), 2), fps_how="declared")
        if not best:
            return res
        try:
            final, data, _ = fetch(best, ua, 2 << 20)
        except Exception:  # noqa: BLE001
            return res
        lines = [l.strip() for l in data.decode("utf-8", "replace").splitlines()]
    segs = [l for l in lines if l and not l.startswith("#")]
    if not segs:
        if label_h and not res["height"]:
            res.update(height=label_h, how="label")
        return res
    last = max(i for i, l in enumerate(lines) if l == segs[-1])
    dur, brange = None, None
    for l in reversed(lines[:last]):
        if l.startswith("#EXTINF:") and dur is None:
            try:
                dur = float(l[8:].split(",")[0])
            except ValueError:
                pass
        elif l.startswith("#EXT-X-BYTERANGE:") and brange is None:
            brange = int(l[17:].split("@")[0])
        elif l and not l.startswith("#"):
            break
    try:
        _, seg, clen = fetch(urljoin(final, segs[-1]), ua, SEG_BYTES)
    except Exception:  # noqa: BLE001
        if label_h and not res["height"]:
            res.update(height=label_h, how="label")
        return res
    size = brange or (int(clen) if clen and clen.isdigit() else None)
    if size and dur and dur > 0.5:
        res.update(mbps=round(size * 8 / dur / 1e6, 2), mbps_how="measured")
    try:
        ts = ts_scan(seg)
    except Exception:  # noqa: BLE001
        ts = None
    if ts:
        res["subs"] += ts["subs"]
        res["cc"] = ts["cc"]
        if ts["audio"] and not res["audio"]:
            res.update(audio=ts["audio"], audio_how="ts")
        if ts["size"] and ts["size"][1] > 0:
            w, h, inter, vfps = ts["size"]
            res["interlaced"] = inter
            # The SPS is the real encoded picture size; the playlist's RESOLUTION is only a claim.
            res.update(height=min(w, h) if w else h, how="sps")
            if not res["fps"] and vfps:
                res.update(fps=vfps, fps_how="sps")
        if ts["fps"] and res["fps_how"] in ("", "sps"):
            res.update(fps=ts["fps"], fps_how="measured")
    if not res["height"] and label_h:
        res.update(height=label_h, how="label")
    return res


def safe_probe(url, ua, label_h):
    try:
        return probe(url, ua, label_h)
    except Exception as e:  # noqa: BLE001
        return {"err": "probe_" + type(e).__name__}


# ---------- build ----------

FEED_TAG = re.compile(r"(\s+\((Sweden|Germany|United States|Canada)\))?(\s+(CA|DK|NO|US|UK|GB|SD))?$")


def base_name(name):
    return MARKS.sub("", LABEL.sub("", name)).strip()


def show_name(name):
    """A 24/7 channel's name as shown: just the show ("NCIS CA" -> "NCIS", "The First 48 by A&E" -> "The First 48")."""
    shown = base_name(name)
    shown = re.sub(r"^(Pluto TV|MTV|A&E|BBC|PBS)\s+|\s+by (A&E|History|DUST)$", "", FEED_TAG.sub("", shown)) or shown
    return shown


def az_key(name):
    """Alphabetical, ignoring a leading "The" (as TV listings do)."""
    return re.sub(r"^the\s+", "", name.casefold())


def main():
    args = set(sys.argv[1:])
    src = FREE / "working.m3u"
    if not src.exists():
        sys.exit("free/working.m3u is missing: run tools/check_free_channels.py first")
    chans = parse(src.read_text(encoding="utf-8"))
    cache_file = FREE / "probe.json"
    cache = {} if "--reprobe" in args or not cache_file.exists() else json.loads(cache_file.read_text(encoding="utf-8"))

    by_url = {}
    for c in chans:
        lm = LABEL.search(c["name"])
        c["label_h"] = int(lm.group(1)) if lm else None
        by_url.setdefault(c["url"], c)

    todo = [u for u in by_url if u not in cache]
    if todo and "--no-probe" not in args:
        print(f"Probing {len(todo)} streams for resolution, frame rate, bitrate and tracks ({WORKERS} at a time)...", flush=True)
        t0, done = time.time(), 0
        with ThreadPoolExecutor(WORKERS) as ex:
            futs = {ex.submit(safe_probe, u, by_url[u].get("ua") or TV_UA, by_url[u]["label_h"]): u for u in todo}
            for f in as_completed(futs):
                cache[futs[f]] = f.result()
                done += 1
                if done % 250 == 0 or done == len(todo):
                    el = time.time() - t0
                    print(f"  {done:5d}/{len(todo)}  elapsed {el / 60:4.1f} min  remaining ~ {el / done * (len(todo) - done) / 60:4.1f} min", flush=True)
                if done % 1000 == 0:
                    cache_file.write_text(json.dumps(cache), encoding="utf-8")
        cache_file.write_text(json.dumps(cache), encoding="utf-8")

    print("Downloading iptv-org language and category lists...", flush=True)
    langs, cats = m3u_map(LANG_URL), m3u_map(CAT_URL)

    def tags(c):
        p = cache.get(c["url"], {})
        h = p.get("height") if p.get("how") in ("sps", "playlist", "mpd") else None
        L = [LANG_CODE.get(x, "") for x in sorted(langs.get(c["url"], ()))]
        L = [x for x in L if x]
        lang = L[0] if len(L) == 1 else ""
        if not lang and not L:
            lang = COUNTRY_LANG.get(c.get("group-title", ""), "")
        if len(L) > 1:                             # multilingual channel: prefer English, then Croatian
            lang = "en" if "en" in L else ("hr" if "hr" in L else L[0])
        audio = []
        for a in p.get("audio") or []:
            s = short_lang(a) or "?"
            if s not in audio:
                audio.append(s)
        if len(audio) < 2:
            audio = []
        subs = []
        for _, s in p.get("subs") or []:
            s = short_lang(s)
            if s and s not in subs:
                subs.append(s)
        return {"res": h, "fps": p.get("fps"), "interlaced": p.get("interlaced"), "lang": lang,
                "audio": audio, "subs": subs, "mbps": p.get("mbps")}

    guides = epg_match.load(refresh="--reprobe" in args)
    matcher = epg_match.Matcher(guides) if guides else None
    clock = FREE / "epg-clock.json"           # measured shifts, reused for a day (the check downloads ~330 MB)
    old = json.loads(clock.read_text(encoding="utf-8")) if clock.exists() else {}
    if old and time.time() - old.get("at", 0) < 86400 and "--reprobe" not in args:
        shifts = old["shifts"]
    else:
        print("Checking the epg.pw clocks (about 3 minutes)...", flush=True)
        shifts = epg_match.pw_shifts(guides) if guides else {}
        clock.write_text(json.dumps({"at": time.time(), "shifts": shifts}), encoding="utf-8")

    def guide(c):
        g = EPG_ALIAS.get(base_name(c["name"]))
        if not g and matcher:
            m = matcher.match(c.get("tvg-id", ""), base_name(c["name"]), c["url"], c.get("tvg-logo", ""))
            g = f"{m[0]}:{m[1]}" if m else ""
        if g.startswith("pw-") and g.split(":")[0] not in shifts:
            return ""                                   # clock unconfirmed: no guide rather than a wrong one
        return g

    logos = logo_bg.load([c.get("tvg-logo", "") for c in chans], fetch="--no-probe" not in args)

    def quality(c):
        p = cache.get(c["url"], {})
        return ((p.get("height") or c["label_h"] or 0), p.get("mbps") or 0)

    # curated groups: pick the best working feed for each wanted name
    by_base = defaultdict(list)
    for c in chans:
        by_base[base_name(c["name"]).lower()].append(c)
    used, top, missing, picked = set(), [], [], set()
    for cat, names in PICKS:
        for want in names:
            options = [c for n in (want if isinstance(want, list) else [want]) for c in by_base.get(n.lower(), [])]
            options = [c for c in options if c["url"] not in used]
            if not options:
                missing.append(want if isinstance(want, str) else " / ".join(want))
                continue
            best = max(options, key=quality)
            used.add(best["url"])
            picked.add(best["url"])
            top.append((cat, best))
        for c in chans:                            # merged group: the rest of its countries' channels
            if c.get("group-title", "") in MERGE.get(cat, ()) and base_name(c["name"]) in MERGE_MOVE:
                c["group-title"] = MERGE_MOVE[base_name(c["name"])]   # other language: its own country group instead
                continue
            if c.get("group-title", "") in MERGE.get(cat, ()) and c["url"] not in used:
                used.add(c["url"])
                top.append((cat, c))
    # Within each Top group: popularity order, with a lift for better pictures. Above 1080p moves a
    # channel up 6 places, 50/60 fps (progressive, 720p or better) up 3. Picks stay ahead of a merged group's extras.
    def lift(c):
        t = tags(c)
        hd = (t["res"] or 0) >= 720
        return (6 if (t["res"] or 0) > 1080 else 0) + (3 if hd and (t["fps"] or 0) >= 48 and not t["interlaced"] else 0)
    order = {}
    for i, (g, c) in enumerate(top):
        order[c["url"]] = (g, (i if c["url"] in picked else 100000 + i) - (lift(c) if c["url"] in picked else 0), i)
    groups_in_order = list(dict.fromkeys(g for g, _ in top))
    # 24/7 genres: A-Z by show name. Other Top groups: the order above.
    top.sort(key=lambda gc: (groups_in_order.index(gc[0]),) + (
        (az_key(show_name(gc[1]["name"])),) if gc[0].startswith("24/7 · ") else order[gc[1]["url"]][1:]))
    rest = [(c.get("group-title", "") or "International", c) for c in chans if c["url"] not in used]

    extra = sorted({g.split(":")[0] for g in map(guide, chans) if g and "-" in g.split(":")[0]})
    extra_attr = ";".join(f"{x}={epg_match.source_url(x)}" + (f"@{shifts[x]}" if shifts.get(x) else "") for x in extra)
    out = [f'#EXTM3U x-epg-base="{epg_match.BASE}" x-epg-src="{extra_attr}" x-list-date="{datetime.now():%Y-%m-%d}"',
           f"# Free channels from iptv-org/iptv, Free-TV/iptv and APSATTV's FAST lists, checked {datetime.now():%Y-%m-%d}. "
           "Top groups: tools/curated.py. Tags: tools/tag_channels.py"]
    seen, n_guide = set(), 0
    curated_groups = {cat for cat, _ in PICKS if cat not in MERGE}
    for group, c in top + rest:
        key = (group, c["url"])
        if key in seen:
            continue
        seen.add(key)
        t = tags(c)
        attrs = "".join(f' {k}="{c[k]}"' for k in ("tvg-id", "tvg-logo") if c.get(k))
        attrs += f' group-title="{group}"'
        if group in curated_groups:
            attrs += ' x-top="1"'   # hand-picked group: the app keeps its name without "Free ·"
        if t["res"]:
            attrs += f' x-res="{t["res"]}{"i" if t["interlaced"] else ""}"'
        if t["fps"]:
            attrs += f' x-fps="{round(t["fps"])}"'
        if t["lang"]:
            attrs += f' x-lang="{t["lang"]}"'
        if t["audio"]:
            attrs += f' x-audio="{",".join(t["audio"])}"'
        if t["subs"]:
            attrs += f' x-subs="{",".join(t["subs"])}"'
        if logos.get(c.get("tvg-logo", "")) == "w":
            attrs += ' x-logo-bg="w"'
        g = guide(c)
        if g:
            attrs += f' x-epg="{g}"'
            n_guide += 1
        shown = base_name(c['name'])
        if group.startswith("24/7 · "):   # one show per channel: drop feed tags ("NCIS CA", "Medium (Sweden)")
            shown = show_name(c["name"])
        out.append(f"#EXTINF:-1{attrs},{shown}")
        if c.get("ua"):
            out.append(f"#EXTVLCOPT:http-user-agent={c['ua']}")
        out.append(c["url"])
    (FREE / "free-tv.m3u").write_text("\n".join(out) + "\n", encoding="utf-8")
    # Wikimedia rate-limits the TV, so its logos ship inside the app (logos/).
    logo_local.rewrite(FREE / "free-tv.m3u", fetch="--no-probe" not in args)

    # summary
    n_top = len(top)
    all_tags = [tags(c) for c in by_url.values()]
    print(f"\nWrote free/free-tv.m3u: {n_top} channels in {len(PICKS)} hand-picked groups, "
          f"{len(seen) - n_top} more by country.")
    print(f"Resolution known for {sum(1 for t in all_tags if t['res'])}/{len(all_tags)} streams, "
          f"frame rate for {sum(1 for t in all_tags if t['fps'])}, "
          f"multiple audio languages on {sum(1 for t in all_tags if t['audio'])}, "
          f"subtitle tracks on {sum(1 for t in all_tags if t['subs'])}.")
    files = Counter(guide(c).split(":")[0] for _, c in top if guide(c))
    print(f"Guide matched for {n_guide}/{len(seen)} entries, {sum(files.values())}/{len(top)} Top channels "
          f"(from {len(files)} country files: {', '.join(f'{k} {v}' for k, v in files.most_common())}).")
    if missing:
        print(f"Not in the working list (skipped): {', '.join(missing)}")

    md = [f"# Top channels and their tags, {datetime.now():%Y-%m-%d %H:%M}", "",
          "| Group | Channel | Res | fps | Mbps | Lang | Audio tracks | Subtitles | Guide |", "|---|---|---:|---:|---:|---|---|---|---|"]
    for group, c in top:
        t = tags(c)
        md.append(f"| {group[6:]} | {base_name(c['name'])} | {t['res'] or '?'}{'i' if t['interlaced'] else ''} | "
                  f"{round(t['fps']) if t['fps'] else '?'} | {t['mbps'] or '?'} | {t['lang'] or '-'} | "
                  f"{', '.join(t['audio']) or '-'} | {', '.join(t['subs']) or '-'} | {guide(c) or '-'} |")
    if missing:
        md += ["", "Not working at the last check: " + ", ".join(missing)]
    (FREE / "top-channels.md").write_text("\n".join(md) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
