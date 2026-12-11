"""
Local test server for the ClaudeTV app (PC browser testing only).

    python test/mock_server.py            -> http://127.0.0.1:8090/index.html?test=m3u
                                             http://127.0.0.1:8090/index.html?test=xtream
                                             http://127.0.0.1:8090/index.html?test=big

Serves the app files, plus fake provider endpoints:
  /test/sample.m3u     static sample playlist (public test streams)
  /test/big.m3u        generated 10,000-channel playlist (virtual list stress test)
  /test/epg.xml        generated XMLTV around the current time for ids ch1..ch10000
  /player_api.php      fake Xtream Codes API (live, VOD, series, short EPG)
  /live|movie|series/  redirect to public test videos
  /poster/<n>.svg      generated poster images
"""
import base64
import json
import os
import random
import sys
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090

# Public test streams (checked Dec 2026). The VOD endpoints use HLS because those have real durations for seek tests.
HLS = [
    "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
    "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8",
]
MP4 = HLS + [
    "https://media.w3.org/2010/05/sintel/trailer.mp4",
    "https://media.w3.org/2010/05/bunny/trailer.mp4",
]

SHOWS = ["Morning News", "Weather Update", "Cooking Hour", "Nature Planet", "Late Night Talk", "Football Live",
         "Documentary: Oceans", "Retro Movie", "Kids Cartoons", "Business Today", "Travel Diaries", "Music Charts",
         "Science Now", "Quiz Night", "Drama Series", "Tech Review"]

LIVE_CATS = ["News", "Sports", "Movies", "Kids", "Documentary", "Music"]
VOD_CATS = ["Action", "Comedy", "Drama", "Sci-Fi", "Animation"]
SERIES_CATS = ["Crime", "Fantasy", "Sitcoms", "Reality"]
rnd = random.Random(42)


def slot_start(now, minutes=30):
    return int(now // (minutes * 60) * minutes * 60)


def programmes(chan_index, now):
    """30-60 min shows from 2h ago to 14h ahead, deterministic per channel."""
    r = random.Random(chan_index)
    t = slot_start(now) - 7200
    out = []
    while t < now + 14 * 3600:
        dur = r.choice([1800, 1800, 3600])
        out.append((t, t + dur, r.choice(SHOWS)))
        t += dur
    return out


def xmltv_time(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y%m%d%H%M%S +0000")


def live_streams():
    out = []
    n = 1
    for ci, cat in enumerate(LIVE_CATS):
        for i in range(10):
            out.append({"num": n, "name": f"{cat} {i + 1}", "stream_id": 1000 + n, "stream_icon": f"/poster/{n}.svg",
                        "epg_channel_id": f"ch{n}", "category_id": str(ci + 1)})
            n += 1
    return out


def vod_streams():
    out = []
    n = 1
    pre = ["", "EN - ", "|UK| ", "[EN] "]
    suf = ["", " [4K]", " FHD", ""]
    for ci, cat in enumerate(VOD_CATS):
        for i in range(30):
            # Messy names like real providers, to exercise the ratings title matcher.
            name = "Unknown Film XYZ" if i == 29 else f"{pre[n % 4]}{cat} Movie {i + 1} ({2000 + n % 24}){suf[n % 4]}"
            out.append({"stream_id": 5000 + n, "name": name, "stream_icon": f"/poster/{100 + n}.svg",
                        "rating": round(5 + (n % 50) / 10, 1), "category_id": str(ci + 1), "container_extension": "mp4"})
            n += 1
    return out


def series_list():
    out = []
    n = 1
    for ci, cat in enumerate(SERIES_CATS):
        for i in range(12):
            out.append({"series_id": 8000 + n, "name": f"{cat} Show {i + 1}", "cover": f"/poster/{300 + n}.svg",
                        "plot": f"A gripping {cat.lower()} series, season after season.", "genre": cat, "rating": "7.8",
                        "releaseDate": f"{2010 + n % 14}-01-01", "category_id": str(ci + 1)})
            n += 1
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        # Never let the browser cache app files while testing edits.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s\n" % (fmt % args))

    def send_body(self, body, ctype):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def redirect(self, url):
        self.send_response(302)
        self.send_header("Location", url)
        self.end_headers()

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        p = u.path

        if p == "/test/epg.xml":
            return self.send_body(self.epg(int(q.get("n", 100))), "application/xml; charset=utf-8")
        if p == "/test/big.m3u":
            return self.send_body(self.big(), "audio/x-mpegurl; charset=utf-8")
        if p.startswith("/os/"):
            return self.opensubs_get(p, q)
        if p.rstrip("/") == "/omdb":
            return self.send_body(json.dumps(self.omdb(q)), "application/json")
        if p == "/player_api.php":
            return self.send_body(json.dumps(self.xtream(q)), "application/json")
        if p.startswith("/live/"):
            sid = int(p.rsplit("/", 1)[1].split(".")[0])
            return self.redirect(HLS[sid % len(HLS)] if p.endswith(".m3u8") else MP4[sid % len(MP4)])
        if p.startswith("/movie/") or p.startswith("/series/"):
            sid = int(p.rsplit("/", 1)[1].split(".")[0])
            return self.redirect(HLS[sid % len(HLS)])
        if p.startswith("/poster/"):
            return self.send_body(self.poster(int(p.rsplit("/", 1)[1].split(".")[0])), "image/svg+xml")
        return super().do_GET()

    # ---------- generated content ----------
    def epg(self, n):
        now = time.time()
        parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="mock">']
        for i in range(1, n + 1):
            parts.append(f'<channel id="ch{i}"><display-name>Channel {i}</display-name></channel>')
        for i in range(1, n + 1):
            for s, e, title in programmes(i, now):
                parts.append(f'<programme start="{xmltv_time(s)}" stop="{xmltv_time(e)}" channel="ch{i}">'
                             f'<title lang="en">{title}</title><desc lang="en">Episode guide text for {title} &amp; friends.</desc></programme>')
        parts.append("</tv>")
        return "\n".join(parts)

    def big(self):
        lines = ['#EXTM3U url-tvg="/test/epg.xml?n=10000"']
        for i in range(1, 10001):
            g = f"Group {(i - 1) // 250 + 1:02d}"
            lines.append(f'#EXTINF:-1 tvg-id="ch{i}" tvg-name="Channel {i}" tvg-logo="/poster/{i % 400}.svg" group-title="{g}",Channel {i}')
            lines.append(MP4[i % len(MP4)])
        return "\n".join(lines)

    def poster(self, n):
        hue = (n * 47) % 360
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300" viewBox="0 0 200 300">'
                f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl({hue},60%,45%)"/>'
                f'<stop offset="1" stop-color="hsl({(hue + 60) % 360},60%,20%)"/></linearGradient></defs>'
                f'<rect width="200" height="300" fill="url(#g)"/>'
                f'<text x="100" y="165" font-family="Arial" font-size="56" font-weight="bold" fill="white" text-anchor="middle">{n}</text></svg>')

    # ---------- fake OpenSubtitles (same shapes as api.opensubtitles.com/api/v1) ----------
    def send_json(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def opensubs_get(self, p, q):
        if p.startswith("/os/file/"):
            fid, lang = p.rsplit("/", 1)[1].split(".")[0].split("-")
            lines = []
            for n in range(1, 300):
                s, e = n * 3, n * 3 + 2.5
                ts = lambda x: f"{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{int(x % 60):02d},{int(x * 1000 % 1000):03d}"
                text = (f"Čestitke! Šola, žaba in čaj ({n})" if lang == "sl" else f"<i>Subtitle line {n}</i>\nfile {fid}")
                lines.append(f"{n}\n{ts(s)} --> {ts(e)}\n{text}\n")
            body = "\n".join(lines)
            # Slovenian is served in Windows-1250 on purpose: tests the app's encoding fallback.
            return self.send_body(body.encode("cp1250" if lang == "sl" else "utf-8"), "application/x-subrip")
        if self.headers.get("Api-Key") != "test":
            return self.send_json({"message": "You cannot consume this service"}, 403)
        if p == "/os/api/v1/subtitles":
            langs = q.get("languages", "en").split(",")
            data = []
            r = random.Random(json.dumps(q, sort_keys=True))
            for i in range(10):
                lang = langs[i % len(langs)]
                fid = 700000 + r.randint(0, 49999) * 2 + (1 if lang == "sl" else 0)  # odd id = Slovenian file
                title = q.get("query") or f"imdb {q.get('imdb_id') or q.get('parent_imdb_id')}"
                ep = f".S{int(q['season_number']):02d}E{int(q['episode_number']):02d}" if q.get("season_number") else ""
                data.append({"id": str(fid), "type": "subtitle", "attributes": {
                    "language": lang, "download_count": r.randint(50, 90000), "hearing_impaired": i == 3,
                    "from_trusted": i % 4 == 0, "ai_translated": i == 7, "machine_translated": False,
                    "release": f"{title}{ep}.1080p.WEB-DL.x264-GRP{i}",
                    "files": [{"file_id": fid, "file_name": f"{title}{ep}.{lang}.srt"}]}})
            return self.send_json({"total_count": len(data), "data": data})
        return self.send_json({"message": "not found"}, 404)

    def do_POST(self):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if not u.path.startswith("/os/api/v1/"):
            return self.send_json({"message": "not found"}, 404)
        if self.headers.get("Api-Key") != "test":
            return self.send_json({"message": "You cannot consume this service"}, 403)
        if u.path.endswith("/login"):
            if body.get("username") == "demo" and body.get("password") == "demo":
                return self.send_json({"token": "tok123", "base_url": self.headers["Host"]})
            return self.send_json({"message": "Invalid username/password"}, 401)
        if u.path.endswith("/download"):
            fid = body.get("file_id")
            # The fake search puts 'sl' results on odd positions; derive language from the id so the file matches.
            lang = "sl" if int(fid) % 2 else "en"
            return self.send_json({"link": f"http://{self.headers['Host']}/os/file/{fid}-{lang}.srt",
                                   "file_name": f"{fid}.srt", "requests": 1, "remaining": 19})
        return self.send_json({"message": "not found"}, 404)

    def omdb(self, q):
        """Fake OMDb: same response shape as www.omdbapi.com."""
        self.server.omdb_calls = getattr(self.server, "omdb_calls", 0) + 1
        if q.get("apikey") != "test":
            return {"Response": "False", "Error": "Invalid API key!"}
        imdb_id, t = q.get("i", ""), q.get("t", "")
        if imdb_id:
            seed, title, year = imdb_id, "Fixed Match " + imdb_id, "1999"
        elif not t or "Unknown" in t:
            return {"Response": "False", "Error": "Movie not found!"}
        else:
            seed, title, year = t + q.get("type", ""), t, q.get("y") or "2010"
        r = random.Random(seed)
        imdb, rt, mc = round(r.uniform(4.5, 9.3), 1), r.randint(8, 100), r.randint(20, 95)
        ratings = [{"Source": "Internet Movie Database", "Value": f"{imdb}/10"}]
        if r.random() > 0.15:
            ratings.append({"Source": "Rotten Tomatoes", "Value": f"{rt}%"})
        ratings.append({"Source": "Metacritic", "Value": f"{mc}/100"})
        return {"Title": title, "Year": year, "imdbRating": str(imdb), "imdbVotes": f"{r.randint(1000, 2500000):,}",
                "imdbID": imdb_id or f"tt{r.randint(1000000, 9999999)}", "Type": q.get("type", "movie"),
                "Ratings": ratings, "Metascore": str(mc), "Response": "True"}

    def xtream(self, q):
        if q.get("username") != "demo" or q.get("password") != "demo":
            return {"user_info": {"auth": 0}}
        a = q.get("action", "")
        now = time.time()
        if a == "":
            return {"user_info": {"auth": 1, "status": "Active", "exp_date": str(int(now + 90 * 86400)),
                                  "max_connections": "2", "active_cons": "0", "username": "demo"},
                    "server_info": {"url": "127.0.0.1", "port": str(PORT)}}
        if a == "get_live_categories":
            return [{"category_id": str(i + 1), "category_name": c} for i, c in enumerate(LIVE_CATS)]
        if a == "get_live_streams":
            return live_streams()
        if a == "get_vod_categories":
            return [{"category_id": str(i + 1), "category_name": c} for i, c in enumerate(VOD_CATS)]
        if a == "get_vod_streams":
            c = q.get("category_id")
            return [v for v in vod_streams() if not c or v["category_id"] == c]
        if a == "get_vod_info":
            vid = int(q.get("vod_id", 0))
            return {"info": {"plot": "An entertaining test movie. Somebody must save the day, and they do, mostly.",
                             "cast": "Alex Example, Sam Sample, Jo Placeholder", "director": "D. Rector",
                             "genre": "Test", "releasedate": "2021-05-01", "duration": "01:45:00", "rating": "7.1",
                             "movie_image": f"/poster/{vid % 400}.svg", "backdrop_path": []},
                    "movie_data": {"stream_id": vid}}
        if a == "get_series_categories":
            return [{"category_id": str(i + 1), "category_name": c} for i, c in enumerate(SERIES_CATS)]
        if a == "get_series":
            c = q.get("category_id")
            return [s for s in series_list() if not c or s["category_id"] == c]
        if a == "get_series_info":
            sid = int(q.get("series_id", 0))
            r = random.Random(sid)
            eps = {}
            for season in range(1, r.randint(2, 4)):
                eps[str(season)] = [{"id": str(sid * 100 + season * 20 + e), "episode_num": e, "season": season,
                                     "title": f"Chapter {e}", "container_extension": "mp4",
                                     "info": {"plot": "Things happen.", "duration": "00:42:00", "duration_secs": 2520}}
                                    for e in range(1, r.randint(6, 11))]
            return {"info": {"name": f"Series {sid}", "plot": "A long-running test series with cliffhangers.",
                             "cast": "Pat Tester", "genre": "Test", "rating": "8.0", "cover": f"/poster/{sid % 400}.svg"},
                    "episodes": eps}
        if a == "get_short_epg":
            sid = int(q.get("stream_id", 0))
            idx = sid - 1000
            progs = [p for p in programmes(idx, now) if p[1] > now][: int(q.get("limit", 3))]
            enc = lambda s: base64.b64encode(s.encode()).decode()
            return {"epg_listings": [{"title": enc(t), "description": enc(f"About {t}."),
                                      "start_timestamp": str(s), "stop_timestamp": str(e)} for s, e, t in progs]}
        return []


if __name__ == "__main__":
    print(f"Serving {ROOT} on http://127.0.0.1:{PORT}/index.html?test=m3u", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
