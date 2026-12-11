# ClaudeTV

An IPTV player for Samsung Tizen TVs (2017 and newer, Tizen 3.0+). Built and tested on a 2019 RU8000 (Tizen 5.0).

**Beta.** An unofficial hobby project, not affiliated with Anthropic or Samsung.

![Channel list with preview and guide](docs/channel-list.jpg)

| Info banner (OK) | Details and stream stats (OK again) |
|---|---|
| ![Info banner](docs/info-banner.jpg) | ![Details and stream stats](docs/details-stats.jpg) |

![Programme guide](docs/guide.png)

## Features

- **Free TV built in:** thousands of free channels from iptv-org, Free-TV and free ad-supported services (Xumo, Local Now, Vizio, LG Channels, TCL), checked to play, grouped by country, with hand-picked Top groups
- **Your provider:** M3U playlist URL or Xtream Codes login
- **Live TV:** fast list for 10,000+ channels, preview window, info banner with stream stats, channel numbers, search, favourites
- **Guide:** now/next and a full grid, from XMLTV, Xtream, or free guides for the free channels
- **Ratings:** IMDb, Rotten Tomatoes and Metacritic from OMDb, on shows, films and series
- **Movies and Series** (Xtream): posters, seasons, resume, online subtitles from OpenSubtitles
- **USB recording** (experimental)

### Some of the free English-language channels

![CNN, BBC News, Sky News, ESPN, Cinemax, Paramount, Starz, Discovery, Animal Planet, History, Love Nature, HGTV, Comedy Central, MTV, Food Network, Disney Channel, AMC Thrillers, Cartoon Network](docs/channels.png)

These are public free streams found by iptv-org, Free-TV and APSATTV, so the line-up changes as streams come and go. Screenshots were taken on a PC with the app's test server.

## Install

1. Download `ClaudeTV.wgt` from [Releases](../../releases).
2. On the TV: **Apps**, type **1 2 3 4 5** on the remote, turn **Developer mode** on with your PC's IP, then restart the TV.
3. Install the `.wgt` with Apps2Samsung (signs it for your TV automatically), or with Tizen Studio and a Samsung certificate (`.\build.ps1 -TvIp <tv-ip>`).

The app appears in **Apps** as **ClaudeTV**. If it disappears after a TV update, turn Developer mode back on and reinstall.

## Setup

Everything is in the app's **Settings** tab. To avoid typing with the remote, fill in `js/defaults.js` before building instead:

| Setting | |
|---|---|
| `m3uUrl`, or `xtServer` + `xtUser` + `xtPass` | your provider (optional; free channels work without one) |
| `omdbKey` | ratings, free key at [omdbapi.com](https://www.omdbapi.com/apikey.aspx); activate it from OMDb's email |
| `osKey` (+ `osUser`, `osPass`) | subtitles, from [opensubtitles.com/consumers](https://www.opensubtitles.com/consumers) |
| `audioLangs`, `subLangs` | preferred languages, e.g. `"en,hr"` |

## Remote

| Button | Channel list | Watching | Movie/episode |
|---|---|---|---|
| ▲▼ / CH | Move / page | Change channel | Seek ±5 min |
| ◀▶ | Groups / channels | Info | Seek ±10 s |
| OK | Watch | Info, then details and stats | Pause / play |
| Back | Tab bar | Back to list | Stop (position saved) |
| 0–9 | Channel number | Channel number | |
| Red | Favourite | Favourite | |
| Green | Record | Record | Audio & subtitles |
| Yellow | Previous channel | Previous channel | Subtitles earlier |
| Blue | Search | Audio & subtitles | Subtitles later |

On the slim Smart Remote, numbers and colour keys are on the **123** pad.

## Build from source

```powershell
python tools\pack.py
```
writes `build\ClaudeTV.wgt`. Refresh the free channels first if you like (about 10 minutes; run it on your home network so geo-blocked channels are dropped):
```powershell
python tools\check_free_channels.py
```
```powershell
python tools\tag_channels.py
```
Top groups and guide matches are edited in `tools/curated.py`. The icon comes from `tools/make_icon.py`.

**Test on a PC:** `python test\mock_server.py`, then open <http://127.0.0.1:8090/index.html?test=xtream> (also `?test=m3u`, `?test=big`). Keyboard: arrows, Enter, Backspace, `r g y b` for colour keys.

## Troubleshooting

| Problem | Fix |
|---|---|
| A free channel doesn't play | Free streams come and go. Channels that fail twice hide themselves; Settings shows them again. |
| Guide times off by whole hours | Settings > Guide offset |
| No ratings | Check the OMDb key in Settings and that it was activated from OMDb's email. |
| Provider stream won't start | Try Settings > Live format: HLS. |

## Credits and licences

ClaudeTV is MIT licensed (see `LICENSE`). Bundled and used:

- [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0) and [dash.js](https://github.com/Dash-Industry-Forum/dash.js) (BSD 3-Clause), in `js/`
- Channel lists: [iptv-org/iptv](https://github.com/iptv-org/iptv), [Free-TV/iptv](https://github.com/Free-TV/iptv), and [APSATTV](https://www.apsattv.com)'s lists of free ad-supported services. Guides: [iptv-epg.org](https://iptv-epg.org), [epg.pw](https://epg.pw), [i.mjh.nz](https://i.mjh.nz)
- Ratings: [OMDb](https://www.omdbapi.com/). Subtitles: [OpenSubtitles](https://www.opensubtitles.com/)
- Channel logos belong to their broadcasters. The app hosts no streams; it links to public ones.
