/* Live TV: groups | channels | preview + now/next, and fullscreen with banner. */
(function () {
  var $ = App.$, esc = App.esc;

  /* While browsing, the playing channel shows in the preview box at the top of the side panel
     (#preview-frame, a transparent hole in the UI). Resting on a channel for a moment tunes it there. */
  var PREVIEW = { x: 1200, y: 120, w: 680, h: 383 };   // #live-side's top 680 x 383, in screen pixels
  function toPreview() { App.Player.setRect(PREVIEW.x, PREVIEW.y, PREVIEW.w, PREVIEW.h); }

  var L = App.Live = {
    id: 'live', title: 'Live TV',
    el: null,
    all: [], byNum: {}, groups: [],
    gl: null, cl: null,
    col: 'channels',
    fs: false,
    playing: null, prevCh: null,
    zapList: [], zapIdx: 0, pending: null,
    searchQ: '',
    loaded: false,
    status: ''
  };

  var bannerTimer = null;
  var zapDebounced = App.debounce(function () { if (L.pending) L.tune(L.pending, true); }, 450);
  var groupDebounced = App.debounce(function () { L.fillChannels(0); }, 120);
  var previewDebounced = App.debounce(function () {
    var ch = L.cl.item();
    if (L.fs || App.current !== L || L.col !== 'channels' || !ch) return;
    if (!L.playing || L.playing.id !== ch.id || App.Player.state === 'error') L.tune(ch, false);
  }, 900);
  var sideDebounced = App.debounce(function () { L.updateSide(true); previewDebounced(); }, 250);

  function rowHtml(ch) {
    var epg = App.EPG.get(ch);
    var now = epg && epg.now ? epg.now.t : '';
    var rec = App.Recorder && App.Recorder.isRecording(ch.id);
    return '<div class="ch"><span class="num">' + ch.num + '</span>' +
      '<span class="logo' + (ch.logo && ch.logoBg === 'w' ? ' lbg' : '') + '">' + (ch.logo ? '<img src="' + esc(ch.logo) + '" onerror="this.style.display=\'none\';this.parentNode.classList.remove(\'lbg\')">' : '') + '</span>' +
      '<div class="txt"><div class="name">' + esc(ch.name) + '</div>' + (now || ch.tags ? '<div class="now">' + App.Tags.chips(ch) + esc(now) + '</div>' : '') + '</div>' +
      (rec ? '<span class="star" style="color:#e5484d">●</span>' : '') +
      (App.Store.isFav(ch.id) ? '<span class="star">★</span>' : '') +
      (L.playing && L.playing.id === ch.id ? '<span class="playing"></span>' : '') + '</div>';
  }

  var SHOWS = '24/7 · ';   // group-title prefix of the single-show channels (tools/tag_channels.py)

  L.init = function () {
    L.el = $('#screen-live');
    L.gl = new App.VList($('#live-groups'), {
      height: 900, rowH: 68, title: 'Groups', empty: 'No groups',
      render: function (g) {
        return '<div class="grp' + (g.sub ? ' sub' : '') + (g.folder ? ' folder' + (L.showsOpen ? ' open' : '') : '') + '">' +
          (g.sub ? '' : App.Icons.group(g)) + '<span class="gn">' + esc(g.name) + '</span><span class="n">' + g.items.length + '</span></div>';
      }
    });
    L.cl = new App.VList($('#live-channels'), {
      height: 900, rowH: 80, title: 'Channels', empty: 'No channels in this group',
      render: rowHtml
    });
    App.Player.on('buffer', function (p) {
      if (!L.owns()) return;
      var txt = p < 100 ? 'Buffering ' + p + '%' : '';
      if (L.fs) App.OSD.spinner(p < 100, txt);
      $('#preview-msg').textContent = txt;
      L.paintBannerStatus(txt);
    });
    App.Player.on('state', function (s) {
      if (!L.owns()) return;
      if (s === 'playing') { App.OSD.spinner(false); $('#preview-msg').textContent = ''; L.paintBannerStatus(''); noteOk(L.playing); }
    });
    App.Player.on('tracks', function () {
      if (!L.owns()) return;
      L.cl.refresh();
      if (L.fs && !$('#banner').classList.contains('hidden')) L.paintBanner();
      else if (!L.fs) L.updateSide(false);
    });
    App.Player.on('error', function (msg) {
      if (!L.owns()) return;
      App.OSD.spinner(false);
      $('#preview-msg').textContent = msg;
      App.OSD.toast((L.playing ? L.playing.name + ': ' : '') + msg, true);
      noteFail(L.playing);
    });
    App.EPG.onUpdate(function () {
      if (L.cl) L.cl.refresh();
      L.updateSide(false);
      if (L.fs) L.paintBanner();
    });
    setInterval(function () { if (App.current === L) { L.updateSide(false); if (L.fs && !$('#banner').classList.contains('hidden')) L.paintBanner(); } }, 30000);
  };

  /* ---- Dead free channels ----
   * When a free channel fails to play on two separate tries, the app asks whether to hide it. Hidden ones stay
   * hidden until the free list is rebuilt (its date changes) or you choose Settings > Show hidden channels;
   * "Keep" stops the question for that channel until the next list. One success clears its count. */
  function deadStore() {
    var d = App.Store.get('dead', null);
    if (!d || d.date !== (L.freeDate || '')) d = { date: L.freeDate || '', n: {} };
    d.keep = d.keep || {};
    return d;
  }
  L.isDead = function (id) { return (deadStore().n[id] || 0) >= 2; };
  L.hiddenCount = function () {
    var n = deadStore().n;
    return Object.keys(n).filter(function (k) { return n[k] >= 2; }).length;
  };
  function noteFail(ch) {
    // Only on the TV: a PC browser blocks many working streams (CORS), which would hide them wrongly.
    if (!App.isTV && !/[?&]testdead=1/.test(location.search)) return;
    if (!ch || !ch.free || navigator.onLine === false) return;   // no network: not the channel's fault
    var d = deadStore();
    if (d.keep[ch.id] || d.n[ch.id] >= 2) return;
    if ((d.n[ch.id] || 0) < 1) { d.n[ch.id] = 1; App.Store.set('dead', d); return; }
    if (App.OSD.isOpen()) return;                  // another question is up: ask on the next failure
    App.OSD.confirm(ch.name + ' failed to play twice. Hide it from the channel list?', ['Hide', 'Keep']).then(function (b) {
      var d = deadStore();
      if (b === 0) { d.n[ch.id] = 2; App.Store.set('dead', d); hideNow(ch); }
      else { delete d.n[ch.id]; d.keep[ch.id] = 1; App.Store.set('dead', d); }   // Keep, or Back
    });
  }
  function noteOk(ch) {
    if (!ch || !ch.free) return;
    var d = deadStore();
    if (d.n[ch.id]) { delete d.n[ch.id]; App.Store.set('dead', d); }
  }
  function hideNow(ch) {
    var done = [];
    [L.all].concat(L.groups.map(function (g) { return g.items; })).forEach(function (arr) {
      if (done.indexOf(arr) >= 0) return;          // "All channels" shares its array with L.all
      done.push(arr);
      var i = arr.indexOf(ch);
      if (i >= 0) arr.splice(i, 1);
    });
    delete L.byNum[ch.num];
    if (!L.fs) {
      var g = L.gl.item();
      if (g) L.cl.setItems(g.items, Math.min(L.cl.index, g.items.length - 1));
      L.gl.refresh();
    }
    App.OSD.toast(ch.name + ' is now hidden. Settings > Show hidden channels brings it back.', true, 6000);
  }

  L.owns = function () { var c = App.Player.current(); return !!(c && c.opts.owner === 'live'); };

  /* ---- loading ---- */
  L.load = function () {
    var s = App.Store.settings();
    L.loaded = false;
    App.OSD.spinner(true, 'Loading channels…');
    var hasProv = App.Store.isConfigured(s), useFree = s.freeTv !== 'off';
    var prov = !hasProv ? Promise.resolve(null) : (s.source === 'xtream' ? App.Xtream.loadLive() : App.M3U.load(s.m3uUrl));
    // The bundled free list must never block your provider's channels: failures just leave it out.
    var free = useFree ? App.M3U.load(App.FREE_URL).catch(function (e) { console.warn('free list', e); return null; }) : Promise.resolve(null);
    return Promise.all([prov, free]).then(function (r) {
      var res = r[0] || { channels: [], groupOrder: [], epgUrl: '' };
      L.freeDate = r[1] ? r[1].listDate : '';
      if (r[1]) L.addFree(res, r[1].channels, hasProv);
      if (!res.channels.length) throw new Error(useFree ? 'No channels loaded. Check your network connection.' : 'No channels: add a playlist in Settings.');
      L.all = res.channels;
      L.byNum = {};
      L.all.forEach(function (c) { L.byNum[c.num] = c; });
      L.groupOrder = res.groupOrder;
      L.showsOpen = (App.Store.get('liveGroup', '') || '').indexOf('g:' + SHOWS) === 0;  // reopen the folder for a saved genre
      L.buildGroups(res.groupOrder);
      L.loaded = true;
      L.status = L.all.length + ' channels' + (L.freeCount && useFree ? ' (' + L.freeCount + ' free)' : '');
      App.EPG.init(L.all, s, res.epgUrl, r[1] ? { base: r[1].freeEpgBase, src: r[1].freeEpgSrc, date: r[1].listDate } : null);
      var saved = App.Store.get('liveGroup', null);
      var gi = 0;
      if (saved) L.groups.forEach(function (g, i) { if (g.key === saved) gi = i; });
      L.gl.setItems(L.groups, gi);
      L.fillChannels(0);
      App.OSD.spinner(false);
      return L.all.length;
    }).catch(function (err) {
      App.OSD.spinner(false);
      L.status = 'Failed: ' + err.message;
      throw err;
    });
  };

  /* Append the bundled free channels (iptv-org + Free-TV, already sorted by country). */
  L.addFree = function (res, free, hasProv) {
    var max = 0;
    res.channels.forEach(function (c) { if (c.num > max) max = c.num; });
    var base = max ? (Math.floor(max / 1000) + 1) * 1000 : 0;   // e.g. provider ends at 437 -> free starts at 1000
    // Numbers by group, like a TV's channel blocks: Croatian from 1, Regional from the next ten (two digits),
    // then every group starts on the next hundred (News 100, Business 200, ...).
    var SMALL = { 'Croatian': 1, 'Regional': 1 };
    var group = null, n = 0;
    free.forEach(function (c) {
      if (c.group !== group) {
        group = c.group;
        n = SMALL[group] ? (n ? Math.ceil((n + 1) / 10) * 10 : 1) : (Math.floor(n / 100) + 1) * 100;
      } else n++;
      c.num = base + n;              // numbered before hiding, so hidden channels don't shift the rest
      c.free = true;
      if (L.isDead(c.id)) return;
      if (hasProv && !c.top) c.group = 'Free · ' + c.group;
      res.channels.push(c);
    });
    L.freeCount = free.length;
  };

  L.buildGroups = function (order) {
    var map = {}, names = [];
    L.all.forEach(function (c) {
      if (!map[c.group]) { map[c.group] = []; names.push(c.group); }
      map[c.group].push(c);
    });
    if (order && order.length) {
      // Explicit tie-break by first appearance: the TV's engine (Chrome 63) doesn't sort stably,
      // so groups the provider doesn't rank (e.g. the free countries) would otherwise get shuffled.
      var rank = {};
      order.forEach(function (n, i) { rank[n] = i; });
      names.forEach(function (n, i) { if (rank[n] == null) rank[n] = 1e6 + i; });
      names.sort(function (a, b) { return rank[a] - rank[b]; });
    }
    var favs = L.all.filter(function (c) { return App.Store.isFav(c.id); });
    L.groups = [{ key: '__all', name: 'All channels', items: L.all }, { key: '__fav', name: 'Favorites', items: favs }];
    if (L.searchQ) L.groups.unshift(L.searchGroup(L.searchQ));
    // "24/7 · Comedy", "24/7 · Crime", ...: single-show channels, folded into one "24/7 Shows" row that lists
    // them all; OK on it unfolds the genres underneath (L.toggleShows).
    var shows = null;
    names.forEach(function (n) {
      var items = map[n];
      if (n.indexOf(SHOWS) === 0) {
        if (!shows) { shows = { key: '__247', name: '24/7 Shows', folder: true, items: [], subs: [] }; L.groups.push(shows); }
        var sub = { key: 'g:' + n, name: n.slice(SHOWS.length), sub: true, items: items };
        shows.subs.push(sub);
        shows.items = shows.items.concat(items);
        if (L.showsOpen) L.groups.push(sub);
        return;
      }
      // free country groups (not hand-picked) get a globe icon
      var country = items[0].free && !items[0].top;
      L.groups.push({ key: 'g:' + n, name: n, items: items, country: country });
    });
  };

  /* Unfold or fold the 24/7 genres, keeping focus on the folder row. */
  L.toggleShows = function (open) {
    L.showsOpen = open == null ? !L.showsOpen : open;
    L.buildGroups(L.groupOrder);
    var at = 0;
    L.groups.forEach(function (g, i) { if (g.key === '__247') at = i; });
    L.gl.setItems(L.groups, at);
    L.fillChannels(0);
  };

  L.searchGroup = function (q) {
    var ql = q.toLowerCase();
    return { key: '__search', name: 'Search: ' + q, items: L.all.filter(function (c) { return c.name.toLowerCase().indexOf(ql) >= 0; }) };
  };

  L.fillChannels = function (index) {
    var g = L.gl.item();
    if (!g) { L.cl.setItems([], 0); return; }
    L.cl.setTitle(g.name);
    L.cl.setItems(g.items, index);
    App.Store.set('liveGroup', g.key);
    L.updateSide(true);
  };

  L.refreshFavGroup = function () {
    var cur = L.gl.item(), idx = L.cl.index;
    for (var i = 0; i < L.groups.length; i++) {
      if (L.groups[i].key === '__fav') L.groups[i].items = L.all.filter(function (c) { return App.Store.isFav(c.id); });
    }
    L.gl.refresh();
    if (cur && cur.key === '__fav') L.fillChannels(Math.min(idx, cur.items.length - 1)); else L.cl.refresh();
  };

  /* ---- screen lifecycle (called by App) ---- */
  L.show = function () {
    L.el.classList.add('active');
    if (L.playing && L.owns() && !L.fs && !L.goingFs) toPreview();
    L.hints();
  };
  L.hide = function () {
    L.el.classList.remove('active');
    previewDebounced.cancel();
    L.setActive(false);
    L.leaving(App.nextScreen);
  };
  /* Leaving the Live tab: the guide keeps the channel running behind it; anything else stops it. */
  L.leaving = function (next) {
    if (next === App.Guide || next === L) return;
    if (L.owns()) App.Player.stop();
    L.playing = null;
    $('#preview-msg').textContent = '';
  };
  /* Watch a channel full screen from elsewhere (the guide): selects it in the list, in group gi if given. */
  L.watch = function (ch, gi) {
    if (!ch) return;
    // Straight to full screen: hide the UI at once (no fade) and keep the picture full size while the tab
    // switches, so the channel list doesn't flash up for a moment.
    var st = $('#stage');
    st.classList.add('instant'); st.classList.add('fs');
    L.goingFs = true;
    App.showTab(App.tabIndexOf(L), true);
    var order = [];
    if (gi != null && L.groups[gi]) order.push(gi);
    for (var g = 0; g < L.groups.length; g++) if (g !== gi) order.push(g);
    if (L.cl.items.indexOf(ch) < 0) {
      for (var j = 0; j < order.length; j++) {
        if (L.groups[order[j]].items.indexOf(ch) >= 0) { L.gl.setIndex(order[j]); L.fillChannels(0); break; }
      }
    }
    var idx = L.cl.items.indexOf(ch);
    if (idx >= 0) L.cl.setIndex(idx);
    L.col = 'channels'; L.setActive(true);
    L.tune(ch, true);
    L.goingFs = false;
    setTimeout(function () { st.classList.remove('instant'); }, 60);
  };
  L.enter = function () { L.col = 'channels'; L.setActive(true); };
  L.setActive = function (on) {
    L.gl.setActive(on && L.col === 'groups');
    L.cl.setActive(on && L.col === 'channels');
  };

  L.hints = function () {
    var k = App.OSD.key;
    if (L.fs) {
      App.OSD.hints(k('', '▲▼', 'Channel') + k('', 'OK', 'Info') + k('red', '', 'Favorite') + k('green', '', 'Record') + k('yellow', '', 'Previous') +
        k('blue', '', 'Audio & subtitles') + k('', 'Back', 'List'));
    } else {
      App.OSD.hints(k('', 'OK', 'Watch') + k('', 'CH±', 'Page') + k('', '0-9', 'Number') + k('red', '', 'Favorite') + k('green', '', 'Record') +
        k('yellow', '', 'Previous channel') + k('blue', '', 'Search'));
    }
  };

  /* ---- side panel (preview + now/next for the focused channel) ---- */
  L.updateSide = function (fetch) {
    var ch = L.cl && L.cl.item();
    var box = $('#live-epg');
    if (!ch) { box.innerHTML = '<div class="empty">' + esc(L.loaded ? 'No channel selected' : L.status) + '</div>'; return; }
    var paint = function (epg) {
      if (L.cl.item() !== ch) return;
      var h = '<div class="epg-ch">' + ch.num + '  ' + esc(ch.name) + '</div>' + App.Tags.chips(ch);
      if (epg && epg.now) {
        var r = App.Ratings.peekProgram(epg.now.t, ch), plot = (r && r.plot) || epg.now.d;   // OMDb's plot replaces the channel's text
        h += '<div class="epg-label">Now</div><div class="epg-title">' + esc(epg.now.t) + '</div>' +
          '<div class="epg-time">' + App.fmtClock(epg.now.s) + ' – ' + App.fmtClock(epg.now.e) + '</div>' +
          '<div class="bar"><i style="width:' + Math.round(App.EPG.progress(epg.now) * 100) + '%"></i></div>' +
          (r ? '<div class="epg-r">' + App.Ratings.badges(r) + (r.year ? '<span class="gc-y">' + esc(r.year) + '</span>' : '') + '</div>' : '') +
          (plot ? '<div class="epg-desc">' + esc(plot) + '</div>' : '');
      }
      if (epg && epg.next) {
        h += '<div class="epg-label">Next</div><div class="epg-title">' + esc(epg.next.t) + '</div>' +
          '<div class="epg-time">' + App.fmtClock(epg.next.s) + ' – ' + App.fmtClock(epg.next.e) + '</div>';
      }
      if (!epg || (!epg.now && !epg.next)) h += '<div class="epg-time" style="margin-top:20px">' + esc(App.EPG.statusFor(ch)) + '</div>';
      h += '<div class="epg-time" style="margin-top:26px">' + esc(ch.group) + '</div>';
      box.innerHTML = h;
    };
    // Ratings for what's on now: looked up only once you rest on a channel (fetch), then cached.
    var rate = function (epg) {
      if (!epg || !epg.now || App.Ratings.peekProgram(epg.now.t, ch) !== undefined) return;
      App.Ratings.program(epg.now.t, ch).then(function (r) { if (r) paint(App.EPG.get(ch)); }).catch(function () {});
    };
    paint(App.EPG.get(ch));
    if (fetch) {
      rate(App.EPG.get(ch));
      App.EPG.fetch(ch).then(function (e) { if (e) { paint(e); L.cl.refresh(); rate(e); } });
    }
  };

  /* ---- playback ---- */
  L.tune = function (ch, fullscreen) {
    if (!ch) return;
    L.pending = null;
    var same = L.playing && L.playing.id === ch.id && L.owns() && App.Player.state !== 'error';
    // "Previous channel" and resume-on-start follow what you watched full screen, not what you browsed past.
    if (fullscreen) {
      if (L.watched && L.watched.id !== ch.id) L.prevCh = L.watched;
      L.watched = ch;
      App.Store.set('lastCh', ch.id);
    }
    if (!same) {
      L.playing = ch;
      App.Player.play(ch.url, { live: true, ua: ch.ua, owner: 'live', meta: ch, trackKey: ch.id });
    }
    if (fullscreen) L.enterFs(); else toPreview();
    L.cl.refresh();
    if (L.fs) L.showBanner();
    App.EPG.fetch(ch).then(function () { if (L.fs) L.paintBanner(); });
  };

  L.enterFs = function () {
    L.fs = true;
    var list = L.cl.items;
    var i = list.indexOf(L.playing);
    if (i < 0) { list = L.all; i = list.indexOf(L.playing); }
    L.zapList = list; L.zapIdx = Math.max(0, i);
    $('#stage').classList.add('fs');
    App.Player.fullscreen();
    L.hints();
  };

  L.exitFs = function () {
    App.TrackMenu.close();
    L.fs = false;
    zapDebounced.cancel();
    L.pending = null;
    $('#stage').classList.remove('fs');
    L.hideBanner();
    App.OSD.spinner(false);
    toPreview();
    if (L.playing) {
      var i = L.cl.items.indexOf(L.playing);
      if (i >= 0) L.cl.setIndex(i);
    }
    L.updateSide(true);
    L.hints();
  };

  L.zap = function (delta) {
    var n = L.zapList.length;
    if (!n) return;
    L.zapIdx = (L.zapIdx + delta + n) % n;
    L.pending = L.zapList[L.zapIdx];
    L.showBanner(L.pending);
    App.EPG.fetch(L.pending).then(function () { if (L.fs) L.paintBanner(L.pending || L.playing); });
    zapDebounced();
  };

  L.tuneNumber = function (n) {
    var ch = L.byNum[n];
    if (!ch) { App.OSD.toast('No channel ' + n, true); return; }
    if (L.cl.items.indexOf(ch) < 0) { L.gl.setIndex(0); L.fillChannels(0); }
    L.cl.setIndex(L.cl.items.indexOf(ch));
    L.tune(ch, true);
  };

  L.toggleFav = function (ch) {
    if (!ch) return;
    var on = App.Store.toggleFav(ch.id);
    App.OSD.toast(on ? '★ Added to favorites' : 'Removed from favorites');
    L.refreshFavGroup();
    if (L.fs) L.paintBanner();
  };

  /* ---- banner ---- */
  L.showBanner = function (ch) {
    var b = $('#banner');
    if (b.classList.contains('hidden')) L.bannerAt = Date.now();
    L.paintBanner(ch);
    b.classList.remove('hidden');
    clearTimeout(bannerTimer);
    if (!L.statsOpen) bannerTimer = setTimeout(L.hideBanner, 5000);
  };
  L.hideBanner = function () {
    $('#banner').classList.add('hidden');
    L.toggleStats(false);
  };
  /* OK: the full info box, programme description and stream stats together; stays up until OK or Back.
     The description comes from OMDb (plot, cast, ratings) when the programme matches a film or series. */
  L.showFull = function () {
    L.statsOpen = true;            // before painting, so the description block is drawn and the box doesn't time out
    L.showBanner();
    L.toggleStats(true);
    var ch = L.playing, epg = ch && App.EPG.get(ch), now = epg && epg.now;
    if (now && App.Ratings.peekProgram(now.t, ch) === undefined) {
      App.Ratings.program(now.t, ch).then(function (r) { if (r && L.statsOpen && L.playing === ch) L.paintBanner(); }).catch(function () {});
    }
  };
  function descHtml(now) {
    if (!now) return '';
    var r = App.Ratings.peekProgram(now.t, L.playing);
    var plot = (r && r.plot) || now.d || '';
    if (!r && !plot) return '';
    return '<div id="b-desc">' +
      (r ? '<div class="b-r">' + App.Ratings.badges(r, true) + (r.year ? '<span class="gc-y">' + esc(r.year) + '</span>' : '') +
        (r.genre ? '<span class="gc-y">' + esc(r.genre) + '</span>' : '') + '</div>' : '') +
      (plot ? '<div class="b-plot">' + esc(plot) + '</div>' : '') +
      (r && r.actors ? '<div class="b-cast">With ' + esc(r.actors) + '</div>' : '') + '</div>';
  }

  /* ---- stats panel inside the info box (OK while it's up) ---- */
  var statsTimer = null;
  function kbps(b) { return b >= 1e6 ? (b / 1e6).toFixed(b >= 1e7 ? 0 : 1) + ' Mbit/s' : Math.round(b / 1000) + ' kbit/s'; }
  function codecName(c) {
    c = String(c || '');
    var l = c.toLowerCase();
    if (/^avc|h\.?264/.test(l)) {
      var prof = { '42': 'Baseline', '4d': 'Main', '58': 'Extended', '64': 'High' }[l.slice(5, 7)] || '';
      return 'H.264' + (prof ? ' ' + prof : '');
    }
    if (/^(hev|hvc)|hevc|h\.?265/.test(l)) return 'HEVC';
    if (/^av01/.test(l)) return 'AV1';
    if (/^vp0?9/.test(l)) return 'VP9';
    if (/mp4a\.40\.(2|02)$/.test(l)) return 'AAC-LC';
    if (/mp4a\.40\.(5|29)$/.test(l)) return 'HE-AAC';
    if (/^mp4a|^aac/.test(l)) return 'AAC';
    if (/ec-?3|eac3/.test(l)) return 'E-AC-3';
    if (/ac-?3/.test(l)) return 'AC-3';
    if (/mp3|mpga|mp4a\.6b/.test(l)) return 'MP3';
    if (/mpeg2|mp2v/.test(l)) return 'MPEG-2';
    return c.toUpperCase();
  }
  /* Compact stats: one line per row (label, value), bitrates folded into the Video and Audio lines. */
  function paintStats() {
    var box = $('#b-stats');
    if (!box) return;
    var s = App.Player.stats();
    if (!s) { box.innerHTML = ''; return; }
    var rows = [];
    var add = function (k, v, wide) { if (v) rows.push('<div' + (wide ? ' class="w"' : '') + '><span>' + k + '</span>' + esc(String(v)) + '</div>'); };
    var j = function (a) { return a.filter(Boolean).join(' · '); };
    add('Video', j([codecName(s.vcodec), s.w && s.h ? s.w + '×' + s.h : '', s.fps ? (Math.round(s.fps * 100) / 100) + ' fps' : '',
      s.vbr ? kbps(s.vbr) : '']));
    var ch = s.ach ? (s.ach === 6 ? '5.1' : s.ach === 2 ? 'stereo' : s.ach === 1 ? 'mono' : s.ach + ' ch') : '';
    add('Audio', j([codecName(s.acodec), ch, s.arate ? (s.arate / 1000) + ' kHz' : '', s.abr ? kbps(s.abr) : 'bitrate n/a', s.alang]));
    add('Network', j([s.bw ? kbps(s.bw) : '', s.buffer != null && s.buffer >= 0 ? s.buffer.toFixed(1) + ' s buffered' : '']));
    add('Quality', j([s.level ? 'level ' + s.level : '', s.frames ? s.dropped + ' of ' + s.frames + ' frames dropped' : '']));
    add('Stream', j([s.format, s.engine, s.host]), true);
    box.innerHTML = rows.join('');
  }
  L.toggleStats = function (on) {
    L.statsOpen = on == null ? !L.statsOpen : on;
    var b = $('#banner');
    b.classList.toggle('stats', !!L.statsOpen);
    clearInterval(statsTimer);
    clearTimeout(bannerTimer);
    if (L.statsOpen) { paintStats(); statsTimer = setInterval(paintStats, 1000); }
    else if (on == null && !b.classList.contains('hidden')) bannerTimer = setTimeout(L.hideBanner, 5000);
    var h = $('#b-hint'); if (h) h.innerHTML = statsHint();
  };
  function statsHint() { return '<span class="k">OK</span>' + (L.statsOpen ? 'Close' : 'Details and stats'); }

  L.paintBanner = function (ch) {
    ch = ch || L.pending || L.playing;
    if (!ch) return;
    var epg = App.EPG.get(ch);
    var rec = App.Recorder && App.Recorder.isRecording(ch.id);
    var now = epg && epg.now, next = epg && epg.next;
    $('#banner').innerHTML =
      '<div class="b-logo' + (ch.logo && ch.logoBg === 'w' ? ' lbg' : '') + '">' + (ch.logo ? '<img src="' + esc(ch.logo) + '" onerror="this.style.display=\'none\';this.parentNode.classList.remove(\'lbg\')">' : '') + '</div>' +
      '<div class="b-main"><div class="b-head"><span class="num">' + ch.num + '</span>' + esc(ch.name) +
        (App.Store.isFav(ch.id) ? '<span class="star">★</span>' : '') + '</div>' +
        '<div class="b-tags">' + App.Tags.chips(ch) + '</div>' +
        (now ? '<div class="b-now">' + App.fmtClock(now.s) + '–' + App.fmtClock(now.e) + '  ' + esc(now.t) + '</div>' +
               '<div class="bar" style="width:70%"><i style="width:' + Math.round(App.EPG.progress(now) * 100) + '%"></i></div>'
             : '<div class="b-now" style="color:#9a9a9a">' + esc(ch.group) + '</div>') +
        (next ? '<div class="b-next">Next ' + App.fmtClock(next.s) + '  ' + esc(next.t) + '</div>' : '') +
      '</div>' +
      '<div class="b-side"><div class="clock">' + App.fmtClock(new Date()) + '</div>' +
        (rec ? '<div class="b-status rec">● REC</div>' : '') +
        '<div class="b-status" id="b-status"></div><div id="b-hint">' + statsHint() + '</div></div>' +
        (L.statsOpen ? descHtml(now) : '') + '<div id="b-stats"></div>';
    if (L.statsOpen) paintStats();
  };

  L.paintBannerStatus = function (txt) { var s = $('#b-status'); if (s) s.textContent = txt; };

  /* ---- keys ---- */
  L.key = function (k) {
    if (App.TrackMenu.open) return App.TrackMenu.key(k);
    if (k.name === 'digit') { App.OSD.numDigit(k.digit, L.tuneNumber); return true; }
    if (k.name === 'ok' && App.OSD.numActive()) { App.OSD.numCommit(); return true; }
    return L.fs ? L.fsKey(k) : L.listKey(k);
  };

  L.fsKey = function (k) {
    switch (k.name) {
      case 'up': case 'chup': L.zap(1); return true;
      case 'down': case 'chdown': L.zap(-1); return true;
      case 'ok':                                   // 1st OK: the standard info box; 2nd: + show details and stats; 3rd: close.
        if (L.statsOpen) L.hideBanner();
        else if (!$('#banner').classList.contains('hidden')) L.showFull();
        else L.showBanner();
        return true;
      case 'info': case 'left': case 'right':
        if ($('#banner').classList.contains('hidden')) L.showBanner(); else L.hideBanner();
        return true;
      case 'back':
        if (!$('#banner').classList.contains('hidden')) { L.hideBanner(); return true; }
        L.exitFs(); return true;
      case 'stop': App.Player.stop(); L.playing = null; L.exitFs(); L.cl.refresh(); return true;
      case 'red': L.toggleFav(L.playing); return true;
      case 'green': case 'rec': if (App.Recorder) App.Recorder.toggle(L.playing); return true;
      case 'yellow': case 'prevch': if (L.prevCh) L.tune(L.prevCh, true); return true;
      case 'blue': L.hideBanner(); App.TrackMenu.show(); return true;
    }
    return true; // swallow everything else in fullscreen
  };

  L.listKey = function (k) {
    var list = L.col === 'groups' ? L.gl : L.cl;
    switch (k.name) {
      case 'up':
        if (!list.move('up')) return false; // top edge: let App move focus to the tabs
        if (L.col === 'groups') groupDebounced(); else sideDebounced();
        return true;
      case 'down':
        list.move('down');
        if (L.col === 'groups') groupDebounced(); else sideDebounced();
        return true;
      case 'chup': list.move('pgup'); if (L.col === 'groups') groupDebounced(); else sideDebounced(); return true;
      case 'chdown': list.move('pgdn'); if (L.col === 'groups') groupDebounced(); else sideDebounced(); return true;
      case 'left':
        if (L.col === 'channels') { L.col = 'groups'; L.setActive(true); }
        else if (L.gl.item() && L.gl.item().sub) L.toggleShows(false);   // from a genre: back up to the folded folder
        return true;
      case 'right': if (L.col === 'groups') { groupDebounced.cancel(); L.fillChannels(0); L.col = 'channels'; L.setActive(true); } return true;
      case 'ok':
        if (L.col === 'groups' && L.gl.item() && L.gl.item().folder) { groupDebounced.cancel(); L.toggleShows(); }
        else if (L.col === 'groups') { groupDebounced.cancel(); L.fillChannels(0); L.col = 'channels'; L.setActive(true); }
        else { previewDebounced.cancel(); L.tune(L.cl.item(), true); }
        return true;
      case 'red': L.toggleFav(L.cl.item()); return true;
      case 'green': case 'rec': if (App.Recorder) App.Recorder.toggle(L.playing || L.cl.item()); return true;
      case 'yellow': case 'prevch': if (L.prevCh) L.tune(L.prevCh, true); return true;
      case 'blue': L.search(); return true;
      case 'back':
        if (L.col === 'channels' && L.searchQ && L.gl.item() && L.gl.item().key === '__search') { L.clearSearch(); return true; }
        // Back to the channel that's playing, like closing a TV's channel list. Nothing playing: App asks to exit.
        if (L.playing && L.owns()) { previewDebounced.cancel(); L.tune(L.playing, true); return true; }
        return false;
    }
    return false;
  };

  L.search = function () {
    App.OSD.prompt('Search channels by name', L.searchQ).then(function (q) {
      if (q == null) return;
      if (!q) { L.clearSearch(); return; }
      L.searchQ = q;
      if (L.groups[0].key === '__search') L.groups[0] = L.searchGroup(q); else L.groups.unshift(L.searchGroup(q));
      L.gl.setItems(L.groups, 0);
      L.fillChannels(0);
      L.col = 'channels'; L.setActive(true);
      if (!L.groups[0].items.length) App.OSD.toast('No channels match "' + q + '"', true);
    });
  };
  L.clearSearch = function () {
    L.searchQ = '';
    if (L.groups[0] && L.groups[0].key === '__search') L.groups.shift();
    L.gl.setItems(L.groups, 0);
    L.fillChannels(0);
  };

  /* Resume the last channel fullscreen, like a normal TV. */
  L.autostart = function () {
    var id = App.Store.get('lastCh', null);
    if (!id) return false;
    for (var i = 0; i < L.all.length; i++) {
      if (L.all[i].id === id) {
        var ch = L.all[i];
        var idx = L.cl.items.indexOf(ch);
        if (idx < 0) { L.gl.setIndex(0); L.fillChannels(0); idx = L.cl.items.indexOf(ch); }
        L.cl.setIndex(idx);
        L.tune(ch, true);
        return true;
      }
    }
    return false;
  };
})();
