/*
 * One player API over two backends:
 *  - Samsung AVPlay on the TV (hardware decoding, HLS + MPEG-TS + MP4/MKV).
 *  - <video> in a desktop browser, only so the UI can be tested on a PC.
 *
 * AVPlay renders on a video plane BEHIND the web page, at a rectangle given in 1920x1080
 * coordinates; the page must be transparent over that rectangle.
 */
(function () {
  /* AVPlay (Samsung's native player) can't open https:// on this TV: its media stack fails the
     secure connection after 30 s (tested on a 2019 RU8002), while the browser's own <video> plays
     the same address fine. So start() picks per stream: AVPlay for http://, <video> for https://.
     `av` is the engine for the current stream; null means <video>. */
  var AVP = App.isTV ? webapis.avplay : null;
  var av = AVP;
  /* hls.js 1.7 (js/hls.min.js; 1.6+ needed for HEVC-in-MPEG-TS 4K channels) fetches https:// streams with the page's own network code and feeds
     them to <video> through Media Source Extensions, which works where the TV's native stack hangs. */
  var hls = null;
  /* dash.js (js/dash.all.min.js) does the same for DASH (.mpd) streams, e.g. HRT on Croatian Telekom's CDN. */
  var dash = null;
  /* Measured bitrates for hls.js: it splits each segment into audio and video before appending them to the
     decoder, so bytes per type over the last few segments / their duration = the real audio and video rates
     (HLS playlists only announce one combined, peak figure per quality level). */
  var meter = null;
  function resetMeter() { meter = { audio: { sn: [], seg: {} }, video: { sn: [], seg: {} } }; }
  function meterAdd(d) {
    if (!meter || !d.frag || !d.data || !d.frag.duration || d.frag.sn === 'initSegment') return;
    var m = meter[d.type];
    if (!m) return;                       // 'audiovideo' (still muxed): can't tell them apart
    var sn = d.frag.sn;
    if (!m.seg[sn]) { m.seg[sn] = { b: 0, d: d.frag.duration }; m.sn.push(sn); if (m.sn.length > 6) delete m.seg[m.sn.shift()]; }
    m.seg[sn].b += d.data.byteLength;
  }
  function meterRate(type) {
    var m = meter && meter[type], b = 0, t = 0;
    if (!m) return 0;
    m.sn.forEach(function (sn) { b += m.seg[sn].b; t += m.seg[sn].d; });
    return t >= 2 ? b * 8 / t : 0;
  }
  function dropHls() {
    meter = null;
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    if (dash) { try { dash.reset(); } catch (e) {} dash = null; }
  }
  var video = null, objEl = null;
  var token = 0;             // increments on every play(); stale async callbacks compare against it
  var rect = { x: 0, y: 0, w: 1920, h: 1080 };
  var handlers = {};
  var cur = null;            // { url, opts }
  var retries = 0;
  var suspended = false;
  var tracks = null;         // { video:{w,h,fps}, audio:[{index,lang,info}], text:[...], curAudio, curText, stub }

  /* extra_info is JSON on most firmware, but some send {key:"value"} without quoted keys. */
  function extra(s) {
    try { return JSON.parse(s); } catch (e) {}
    var o = {}, re = /"?([\w]+)"?\s*:\s*"([^"]*)"/g, m;
    while ((m = re.exec(String(s || '')))) o[m[1]] = m[2];
    return o;
  }

  function readTracks() {
    if (!av) return;
    var t = { video: null, audio: [], text: [], curAudio: -1, curText: -1 };
    try {
      (av.getTotalTrackInfo() || []).forEach(function (x) {
        var e = extra(x.extra_info), idx = Number(x.index);
        if (x.type === 'VIDEO' && !t.video) {
          t.video = { w: +(e.Width || e.width) || 0, h: +(e.Height || e.height) || 0,
            fps: +(e.fps || e.framerate || e.Framerate || e.frame_rate) || 0 };
        } else if (x.type === 'AUDIO') {
          var ch = +e.channels || 0;
          t.audio.push({ index: idx, lang: App.Tags.short(e.language || e.track_lang), raw: e.language || e.track_lang || '',
            info: [(e.fourCC || '').toUpperCase(), ch ? (ch > 2 ? (ch === 6 ? '5.1' : ch + ' ch') : ch === 1 ? 'mono' : 'stereo') : ''].filter(Boolean).join(' ') });
        } else if (x.type === 'TEXT') {
          t.text.push({ index: idx, lang: App.Tags.short(e.track_lang || e.language), raw: e.track_lang || e.language || '', info: e.subtitle_type || '' });
        }
      });
    } catch (e) { console.warn('track info', e); }
    try {
      (av.getCurrentStreamInfo() || []).forEach(function (x) {
        if (x.type === 'VIDEO') {
          // The variant really being decoded right now (getTotalTrackInfo may list the top one).
          var v = extra(x.extra_info), w = +(v.Width || v.width) || 0, h = +(v.Height || v.height) || 0;
          if (h) t.video = { w: w, h: h, fps: +(v.fps || v.framerate || v.Framerate || v.frame_rate) || (t.video && t.video.fps) || 0 };
        }
        if (x.type === 'AUDIO') t.curAudio = Number(x.index);
        if (x.type === 'TEXT') t.curText = tracks && tracks.curText >= 0 ? tracks.curText : -1;
      });
    } catch (e) {}
    if (tracks && tracks.curText >= 0) t.curText = tracks.curText;
    tracks = t;
  }

  /* PC browser: no real track access, so mirror the playlist's tags so the menus can be tested. */
  function stubTracks() {
    var m = cur && cur.opts.meta, tg = m && m.tags;
    var t = { video: null, audio: [], text: [], curAudio: -1, curText: -1, stub: true };
    if (video && video.videoHeight) t.video = { w: video.videoWidth, h: video.videoHeight, fps: tg && tg.fps || 0 };
    if (App.isTV) { tracks = t; return; }   // TV <video>: real picture size only, no made-up tracks
    (tg && tg.audio || []).forEach(function (l, i) { t.audio.push({ index: i, lang: l, raw: l, info: '' }); });
    if (t.audio.length) t.curAudio = 0;
    (tg && tg.subs || []).forEach(function (l, i) { t.text.push({ index: i, lang: l, raw: l, info: '' }); });
    if (tracks && tracks.stub && tracks.curAudio >= 0 && tracks.curAudio < t.audio.length) t.curAudio = tracks.curAudio;
    tracks = t;
  }

  /* Switch to the language you asked for: this channel/title's last choice, else Settings > Preferred audio. */
  function preferAudio() {
    if (!tracks || tracks.audio.length < 2) return;
    var key = cur && cur.opts.trackKey;
    var want = [];
    var mine = key && App.Store.get('aud:' + key, null);
    if (mine) want.push(mine);
    String(App.Store.settings().audioLangs || '').toLowerCase().split(/[\s,]+/).forEach(function (l) { if (l) want.push(App.Tags.short(l) || l); });
    for (var i = 0; i < want.length; i++) {
      var hit = tracks.audio.filter(function (a) { return a.lang === want[i]; })[0];
      if (hit) {
        if (hit.index !== tracks.curAudio) P.selectAudio(hit.index, true);
        return;
      }
    }
  }

  /* Adaptive streams step up or down in quality: re-read the real picture size every 8 s while playing. */
  var watchTimer = null;
  function videoKey(t) { return t && t.video ? t.video.w + 'x' + t.video.h + '@' + t.video.fps : ''; }
  function watchVideo(myToken) {
    clearInterval(watchTimer);
    watchTimer = setInterval(function () {
      if (myToken !== token) { clearInterval(watchTimer); return; }
      if (P.state !== 'playing' || !tracks) return;
      var before = videoKey(tracks);
      if (av) readTracks(); else stubTracks();
      if (videoKey(tracks) !== before) emit('tracks', tracks);
    }, 8000);
  }

  function tracksReady(myToken) {
    if (myToken !== token) return;
    if (av) readTracks(); else stubTracks();
    preferAudio();
    emit('tracks', tracks);
  }

  function emit(name, a) { (handlers[name] || []).forEach(function (fn) { try { fn(a); } catch (e) { console.error(e); } }); }
  function setState(s) { P.state = s; emit('state', s); }

  /* AVPlay's letterbox mode shows no picture in a window smaller than the screen (tested on the RU8002):
     the preview box (already 16:9) uses full-screen mode, which fills the given rectangle; true full screen
     keeps letterbox so 4:3 and odd-shaped streams aren't stretched. */
  function avMode(r) {
    var full = r.w >= 1920 && r.h >= 1080;
    try { av.setDisplayMethod(full ? 'PLAYER_DISPLAY_MODE_LETTER_BOX' : 'PLAYER_DISPLAY_MODE_FULL_SCREEN'); } catch (e) {}
  }
  function applyRect() {
    var r = rect;
    if (objEl) { objEl.style.left = r.x + 'px'; objEl.style.top = r.y + 'px'; objEl.style.width = r.w + 'px'; objEl.style.height = r.h + 'px'; }
    if (video) { video.style.left = r.x + 'px'; video.style.top = r.y + 'px'; video.style.width = r.w + 'px'; video.style.height = r.h + 'px'; }
    if (av) {
      try { if (av.getState() !== 'NONE') { avMode(r); av.setDisplayRect(r.x, r.y, r.w, r.h); } } catch (e) { /* not open yet */ }
    }
  }

  function closeAv() {
    if (!AVP) return;
    try { AVP.stop(); } catch (e) {}
    try { AVP.close(); } catch (e) {}
  }

  function avErrorText(type) {
    var map = {
      PLAYER_ERROR_CONNECTION_FAILED: 'Could not connect to the stream',
      PLAYER_ERROR_INVALID_URI: 'Invalid stream address',
      PLAYER_ERROR_NOT_SUPPORTED_FILE: 'Stream format not supported',
      PLAYER_ERROR_NOT_SUPPORTED_FORMAT: 'Stream format not supported',
      PLAYER_ERROR_STREAMING_PLAYER: 'Stream stopped responding'
    };
    return map[type] || ('Playback error: ' + type);
  }

  /* ---- Stream quality (Settings > Stream quality) ----
   * auto: the player's own choice (starts low, steps up).
   * best: ask AVPlay to start at the highest bitrate instead of ramping up.
   * lock: play only the top variant. An HLS "master" playlist lists the same channel at several
   *       qualities; we read it and hand the player the best one's own playlist, so it cannot step down.
   *       Skipped when the master also lists separate audio or subtitle tracks (playing one variant
   *       alone would lose them); then it behaves like "best". */
  function qualityMode() { return App.Store.settings().quality || 'best'; }

  function topVariant(url) {
    if (!/\.m3u8?(\?|$)/i.test(url)) return Promise.resolve('');
    return App.http(url, 'text', 4000).then(function (text) {
      if (text.indexOf('#EXT-X-STREAM-INF') < 0) return '';                  // already a single quality
      if (/#EXT-X-MEDIA:[^\n]*TYPE=(AUDIO|SUBTITLES)/i.test(text)) return '';  // keep its extra tracks
      var lines = text.split(/\r?\n/), best = null;
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
        var bw = +((/[:,]BANDWIDTH=(\d+)/.exec(lines[i]) || [])[1] || 0);
        var h = +((/RESOLUTION=\d+x(\d+)/.exec(lines[i]) || [])[1] || 0);
        var j = i + 1;
        while (j < lines.length && (!lines[j].trim() || lines[j].charAt(0) === '#')) j++;
        if (j < lines.length && (!best || h > best.h || (h === best.h && bw > best.bw))) best = { bw: bw, h: h, uri: lines[j].trim() };
      }
      return best ? new URL(best.uri, url).href : '';
    }).catch(function () { return ''; });
  }

  function failed(myToken, msg) {
    if (myToken !== token) return;
    // A locked top variant that won't play (some servers check the session): fall back to the full playlist.
    if (cur && cur.playUrl) {
      cur.playUrl = '';
      setTimeout(function () { if (myToken === token) start(myToken); }, 0);
      return;
    }
    // Live streams often blip; retry twice before giving up.
    if (cur && cur.opts.live && retries < 2) {
      retries++;
      emit('buffer', 0);
      setTimeout(function () { if (myToken === token) start(myToken); }, 2000);
      return;
    }
    setState('error');
    emit('error', msg);
  }

  function start(myToken) {
    var url = cur.playUrl || cur.url, o = cur.opts;
    setState('loading');
    emit('buffer', 0);

    av = AVP && !/^https:/i.test(url) ? AVP : null;
    dropHls();
    if (App.isTV) {
      closeAv();
      video.style.display = av ? '' : 'block';
      if (av) { video.removeAttribute('src'); try { video.load(); } catch (e) {} }
    }

    if (av) {
      try {
        av.open(url);
        av.setListener({
          onbufferingstart: function () { if (myToken === token) emit('buffer', 0); },
          onbufferingprogress: function (p) { if (myToken === token) emit('buffer', p); },
          onbufferingcomplete: function () { if (myToken === token) emit('buffer', 100); },
          oncurrentplaytime: function (ms) { if (myToken === token) emit('time', ms / 1000); },
          onstreamcompleted: function () { if (myToken === token) { setState('ended'); emit('ended'); } },
          onerror: function (type) { failed(myToken, avErrorText(type)); },
          onsubtitlechange: function (duration, text) { if (myToken === token) emit('subtitle', { text: text, ms: +duration || 0 }); },
          onevent: function () {}
        });
        if (o.ua) { try { av.setStreamingProperty('USER_AGENT', o.ua); } catch (e) {} }
        // Must be set while the player is IDLE (after open, before prepare). Ignored by non-adaptive streams.
        if (qualityMode() !== 'auto') { try { av.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST'); } catch (e) {} }
        avMode(rect);
        av.setDisplayRect(rect.x, rect.y, rect.w, rect.h);
        av.prepareAsync(function () {
          if (myToken !== token) return;
          try {
            av.play();
            retries = 0;
            setState('playing');
            // Track lists are complete once playback runs; HLS can add renditions a moment later.
            tracksReady(myToken);
            setTimeout(function () { tracksReady(myToken); }, 2500);
            watchVideo(myToken);
            if (o.startAt > 0) av.seekTo(Math.floor(o.startAt * 1000), function () {}, function () {});
          } catch (e) { failed(myToken, 'Could not start playback'); }
        }, function (err) {
          failed(myToken, avErrorText(err && err.name ? err.name : String(err)));
        });
      } catch (e) {
        failed(myToken, 'Player error: ' + (e.message || e.name || e));
      }
      return;
    }

    // <video>: https:// streams on the TV, everything on a PC browser
    video.onplaying = function () {
      if (myToken !== token) return;
      retries = 0; setState('playing'); emit('buffer', 100);
      if (!tracks || tracks.token !== myToken) { tracksReady(myToken); if (tracks) tracks.token = myToken; watchVideo(myToken); }
    };
    video.onresize = function () {      // the browser switched to another quality level
      if (myToken !== token || !tracks) return;
      var keep = tracks.token; stubTracks(); tracks.token = keep; emit('tracks', tracks);
    };
    video.onwaiting = function () { if (myToken === token) emit('buffer', 0); };
    video.ontimeupdate = function () { if (myToken === token) emit('time', video.currentTime); };
    video.onended = function () { if (myToken === token) { setState('ended'); emit('ended'); } };
    video.onerror = function () {
      if (myToken !== token || hls || dash) return;   // hls.js reports its own errors (and recovers some)
      var isHls = /\.m3u8(\?|$)/i.test(url) || /\.ts(\?|$)/i.test(url);
      if (App.isTV) { failed(myToken, 'Playback error (dead link or unsupported format)'); return; }
      failed(myToken, isHls ? 'Can\'t play here: dead link, or a format only the TV plays' : 'Playback error (dead link or unsupported format)');
    };
    video.onloadedmetadata = function () {
      if (myToken === token && o.startAt > 0) { try { video.currentTime = o.startAt; } catch (e) {} }
    };
    var useDash = App.isTV && window.dashjs && /\.mpd(\?|$)/i.test(url);
    var useHls = !useDash && App.isTV && window.Hls && Hls.isSupported() && !/\.(mp4|m4v|mkv|webm|mov|avi)(\?|$)/i.test(url);
    if (useDash) {
      dash = dashjs.MediaPlayer().create();
      var best = qualityMode() !== 'auto';
      dash.updateSettings({ debug: { logLevel: dashjs.Debug.LOG_LEVEL_WARNING },
        streaming: { abr: { initialBitrate: { video: best ? 100000 : -1 } } } });   // kbps: "very high" = start at the top
      dash.on(dashjs.MediaPlayer.events.ERROR, function (e) {
        if (myToken !== token) return;
        var err = e && e.error || {};
        failed(myToken, 'Stream error (DASH' + (err.code ? ' ' + err.code : '') + ')');
      });
      dash.initialize(video, url, true);
    } else if (useHls) {
      var recovered = false;
      hls = new Hls({ enableWorker: true, liveSyncDurationCount: 3, maxBufferLength: 30, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2 });
      resetMeter();
      hls.on(Hls.Events.BUFFER_APPENDING, function (ev, d) { meterAdd(d); });
      hls.on(Hls.Events.MANIFEST_PARSED, function (ev, d) {
        if (myToken !== token) return;
        // Settings > Stream quality: start at the top level instead of hls.js's bandwidth guess.
        if (qualityMode() !== 'auto' && d.levels && d.levels.length > 1) hls.nextLevel = d.levels.length - 1;
      });
      hls.on(Hls.Events.ERROR, function (ev, d) {
        if (myToken !== token || !d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
        failed(myToken, d.type === Hls.ErrorTypes.NETWORK_ERROR ? 'Could not connect to the stream' : 'Stream format not supported (' + d.details + ')');
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      video.src = url;
    }
    var pr = video.play();
    if (pr && pr.catch) pr.catch(function () {});
  }

  var P = App.Player = {
    state: 'idle',

    init: function () {
      objEl = document.getElementById('avplayer');
      video = document.getElementById('html5player');
      if (!App.isTV) {
        objEl.style.display = 'none';
        // PC testing: start muted. Add ?sound=1 to the URL to hear it.
        video.muted = !/[?&]sound=1/.test(location.search);
      }
      applyRect();
      // When the user switches to another TV app, free the decoder; take it back on return.
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) P.suspend(); else P.restore();
      });
    },

    on: function (name, fn) { (handlers[name] = handlers[name] || []).push(fn); },

    current: function () { return cur; },

    /* opts: { live: bool, ua: string, startAt: seconds, meta: anything } */
    play: function (url, opts) {
      token++;
      retries = 0;
      tracks = null;
      cur = { url: url, opts: opts || {}, playUrl: '' };
      if (qualityMode() !== 'lock') { start(token); return; }
      var myToken = token;
      setState('loading');
      emit('buffer', 0);
      topVariant(url).then(function (v) {
        if (myToken !== token) return;
        cur.playUrl = v;
        start(myToken);
      });
    },

    /* Live numbers for the info box's stats panel. Fields are left out when the engine doesn't say. */
    stats: function () {
      if (!cur) return null;
      var url = P.playingUrl();
      var s = { format: /\.mpd(\?|$)/i.test(url) ? 'DASH' : /\.m3u8(\?|$)/i.test(url) ? 'HLS' : /\.ts(\?|$)/i.test(url) ? 'MPEG-TS' : '',
        host: App.hostOf(url) };
      var num = function (v) { v = +v; return isNaN(v) ? 0 : v; };
      if (av) {
        s.engine = 'Samsung AVPlay';
        try {
          (av.getCurrentStreamInfo() || []).forEach(function (x) {
            var e = extra(x.extra_info);
            if (x.type === 'VIDEO') {
              s.vcodec = e.fourCC || e.codec; s.w = num(e.Width || e.width); s.h = num(e.Height || e.height);
              s.fps = num(e.fps || e.framerate || e.Framerate || e.frame_rate); s.vbr = num(e.Bit_rate || e.bitrate || e.Bitrate);
            } else if (x.type === 'AUDIO') {
              s.acodec = e.fourCC || e.codec; s.ach = num(e.channels); s.arate = num(e.sample_rate || e.samplerate);
              s.abr = num(e.bit_rate || e.Bit_rate || e.bitrate); s.alang = e.language || '';
            }
          });
        } catch (e) {}
        try { s.bw = num(av.getStreamingProperty('CURRENT_BANDWIDTH')); } catch (e) {}
      } else {
        s.engine = hls ? 'hls.js ' + Hls.version : dash ? 'dash.js ' + dashjs.Version : 'HTML5 video';
        s.w = video.videoWidth; s.h = video.videoHeight;
        if (hls) {
          var lv = hls.levels && hls.levels[hls.currentLevel];
          if (lv) {
            s.vbr = lv.bitrate; s.vcodec = lv.videoCodec; s.acodec = lv.audioCodec; s.fps = num(lv.frameRate);
            s.level = (hls.currentLevel + 1) + ' of ' + hls.levels.length;
          }
          var mv = meterRate('video'), ma = meterRate('audio');
          if (mv) { s.vbr = mv; s.measured = true; }
          if (ma) s.abr = ma;
          s.bw = num(hls.bandwidthEstimate);
        }
        if (dash) {
          try {
            var vq = dash.getQualityFor('video'), vl = dash.getBitrateInfoListFor('video') || [];
            if (vl[vq]) { s.vbr = vl[vq].bitrate; s.level = (vq + 1) + ' of ' + vl.length; }
            var aq = dash.getQualityFor('audio'), al = dash.getBitrateInfoListFor('audio') || [];
            if (al[aq]) s.abr = al[aq].bitrate;
            s.bw = num(dash.getAverageThroughput('video')) * 1000;
            var vt = dash.getCurrentTrackFor('video'), at = dash.getCurrentTrackFor('audio');
            var codec = function (t) { return t && t.codec ? String(t.codec).replace(/^.*codecs="?([^";]+)"?.*$/, '$1') : ''; };
            s.vcodec = codec(vt); s.acodec = codec(at);
          } catch (e) {}
        }
        try {
          var q = video.getVideoPlaybackQuality && video.getVideoPlaybackQuality();
          if (q) { s.dropped = q.droppedVideoFrames; s.frames = q.totalVideoFrames; }
        } catch (e) {}
        try { if (video.buffered.length) s.buffer = video.buffered.end(video.buffered.length - 1) - video.currentTime; } catch (e) {}
      }
      if (!s.fps && tracks && tracks.video) s.fps = tracks.video.fps;
      return s;
    },

    /* Which address is really playing (the locked top variant, or the original). */
    playingUrl: function () { return cur ? (cur.playUrl || cur.url) : ''; },

    stop: function () {
      token++;
      cur = null;
      tracks = null;
      emit('subtitle', null);
      closeAv();
      dropHls();
      if (video) { video.removeAttribute('src'); try { video.load(); } catch (e) {} }
      setState('idle');
    },

    pause: function () {
      try { if (av) av.pause(); else video.pause(); setState('paused'); } catch (e) {}
    },
    resume: function () {
      try { if (av) av.play(); else video.play(); setState('playing'); } catch (e) {}
    },
    togglePause: function () { if (P.state === 'paused') P.resume(); else if (P.state === 'playing') P.pause(); },

    time: function () {
      try { return av ? av.getCurrentTime() / 1000 : video.currentTime || 0; } catch (e) { return 0; }
    },
    duration: function () {
      try {
        var d = av ? av.getDuration() / 1000 : video.duration;
        return isFinite(d) && d > 0 ? d : 0;
      } catch (e) { return 0; }
    },
    seekTo: function (sec) {
      sec = Math.max(0, sec);
      emit('buffer', 0);
      try {
        if (av) av.seekTo(Math.floor(sec * 1000), function () { emit('buffer', 100); }, function () { emit('buffer', 100); });
        else video.currentTime = sec;
      } catch (e) {}
    },

    /* Audio/subtitle tracks of what's playing (null until it plays). */
    trackInfo: function () { return tracks; },
    refreshTracks: function () { if (av && cur && (P.state === 'playing' || P.state === 'paused')) readTracks(); return tracks; },

    selectAudio: function (index, auto) {
      if (!tracks) return false;
      try { if (av) av.setSelectTrack('AUDIO', index); } catch (e) { console.warn('audio track', e); return false; }
      tracks.curAudio = index;
      var a = tracks.audio.filter(function (x) { return x.index === index; })[0];
      if (!auto && a && a.lang && cur && cur.opts.trackKey) App.Store.set('aud:' + cur.opts.trackKey, a.lang);
      emit('tracks', tracks);
      if (a) emit('audiochange', { lang: a.lang, auto: !!auto });
      return true;
    },

    /* index < 0 turns built-in subtitles off. */
    selectText: function (index) {
      if (!tracks) return false;
      try {
        if (av) {
          if (index < 0) av.setSilentSubtitle(true);
          else { av.setSilentSubtitle(false); av.setSelectTrack('TEXT', index); }
        }
      } catch (e) { console.warn('text track', e); return false; }
      tracks.curText = index;
      if (index < 0) emit('subtitle', null);
      emit('tracks', tracks);
      return true;
    },

    setRect: function (x, y, w, h) { rect = { x: x, y: y, w: w, h: h }; applyRect(); },
    fullscreen: function () { P.setRect(0, 0, 1920, 1080); },

    suspend: function () {
      if (!cur || suspended) return;
      suspended = true;
      if (av) { try { av.suspend(); } catch (e) {} } else if (video) video.pause();
    },
    restore: function () {
      if (!suspended) return;
      suspended = false;
      if (!cur) return;
      if (av) {
        try { av.restore(); } catch (e) { var c = cur; P.play(c.url, c.opts); }
      } else if (video) { var pr = video.play(); if (pr && pr.catch) pr.catch(function () {}); }
    }
  };
})();
