/* Movies and Series (Xtream VOD): category list + poster grid, details page, fullscreen player. */
(function () {
  var $ = App.$, esc = App.esc;

  function cssUrl(u) { return esc(String(u).replace(/'/g, '%27').replace(/\)/g, '%29').replace(/\(/g, '%28')); }

  function resumeFor(item) {
    if (item.kind === 'movie') return App.Store.resume('m:' + item.id);
    return null;
  }

  function cardHtml(item) {
    var r = resumeFor(item);
    var pct = r ? Math.round(r.pos / r.dur * 100) : 0;
    var rt = App.Ratings.peek(item);
    return '<div class="poster"' + (item.poster ? ' style="background-image:url(\'' + cssUrl(item.poster) + '\')"' : '') + '>' +
      (item.poster ? '' : esc(item.name)) +
      (rt ? '<div class="cr">' + App.Ratings.badges(rt, true) + '</div>' : '') + '</div>' +
      (pct ? '<div class="prog"><i style="width:' + pct + '%"></i></div>' : '') +
      '<div class="t">' + esc(item.name) + '</div>';
  }

  /* ================= category + grid screen ================= */
  function VodScreen(kind, title) {
    this.kind = kind; this.id = kind; this.title = title;
    this.reset();
  }

  VodScreen.prototype.reset = function () {
    this.cats = null; this.catIdx = 0; this.cache = {}; this.itemIdx = 0; this.col = 'cats'; this.query = '';
    this.loadSeq = 0;
    this.prefSeq = 0;
  };

  /* Look up ratings for the posters on screen (one request at a time, cached for 30 days). */
  VodScreen.prototype.prefetch = function () {
    if (!App.Ratings.enabled() || App.Store.settings().posterRatings === 'off' || !this.gl) return;
    var self = this, gl = this.gl;
    var start = gl.top * gl.cols, end = Math.min(gl.items.length, start + (gl.rows + 1) * gl.cols);
    var todo = gl.items.slice(start, end).filter(function (it) { return App.Ratings.peek(it) === undefined; });
    var seq = ++this.prefSeq;
    (function next() {
      if (seq !== self.prefSeq || !todo.length || App.current !== self) return;
      App.Ratings.get(todo.shift()).then(function () {
        if (seq === self.prefSeq) self.gl.refresh();
        next();
      }, function (err) {
        if (err && err.fatal) App.OSD.toast(err.message, true);   // bad key or daily limit: stop
        else next();
      });
    })();
  };

  VodScreen.prototype.show = function () {
    var self = this;
    $('#screen-vod').classList.add('active');
    this.cl = new App.VList($('#vod-cats'), {
      height: 900, rowH: 68, title: 'Categories', empty: 'Loading…',
      render: function (c) { return '<div class="grp">' + esc(c.name) + '</div>'; }
    });
    this.gl = new App.VList($('#vod-grid'), {
      height: 900, rowH: 372, cols: 6, colW: 238, cls: 'card', title: this.title, empty: 'Loading…',
      render: cardHtml
    });
    this.loadCatsDebounced = this.loadCatsDebounced || App.debounce(function () { self.loadItems(0); }, 200);
    this.prefetchD = this.prefetchD || App.debounce(function () { self.prefetch(); }, 600);
    if (this.cats) {
      this.cl.setItems(this.cats, this.catIdx);
      this.showItems(this.itemIdx);
    } else {
      App.Xtream.categories(this.kind === 'series' ? 'series' : 'vod').then(function (cats) {
        self.cats = [{ id: '__continue', name: self.kind === 'series' ? 'Continue watching' : 'Continue watching' }]
          .concat(cats.map(function (c) { return { id: c.category_id, name: c.category_name }; }));
        // Start on the first real category unless something is in progress.
        self.catIdx = self.continueItems().length ? 0 : Math.min(1, self.cats.length - 1);
        self.cl.setItems(self.cats, self.catIdx);
        self.loadItems(0);
      }).catch(function (err) {
        self.cl.o.empty = 'Could not load: ' + err.message;
        self.cl.setItems([], 0);
      });
    }
    this.hints();
  };

  VodScreen.prototype.hide = function () {
    $('#screen-vod').classList.remove('active');
    if (this.cl) { this.catIdx = this.cl.index; this.itemIdx = this.gl.index; }
  };

  VodScreen.prototype.enter = function () {
    if (!this.gl.items.length) this.col = 'cats';
    this.setActive(true);
  };
  VodScreen.prototype.setActive = function (on) {
    if (!this.cl) return;
    this.cl.setActive(on && this.col === 'cats');
    this.gl.setActive(on && this.col === 'grid');
  };

  VodScreen.prototype.hints = function () {
    var k = App.OSD.key;
    App.OSD.hints(k('', 'OK', 'Open') + k('', 'CH±', 'Page') + k('blue', '', 'Search this category') + k('', 'Back', 'Tabs'));
  };

  VodScreen.prototype.continueItems = function () {
    var all = App.Store.allResume(), seen = {}, out = [];
    var want = this.kind === 'series' ? 'e:' : 'm:';
    Object.keys(all).filter(function (k) { return k.indexOf(want) === 0 && all[k].item; })
      .sort(function (a, b) { return all[b].t - all[a].t; })
      .forEach(function (k) {
        var it = all[k].item;
        var id = it.kind + it.id;
        if (!seen[id]) { seen[id] = true; out.push(it); }
      });
    return out;
  };

  VodScreen.prototype.loadItems = function (index) {
    var self = this;
    var cat = this.cl.item();
    if (!cat) return;
    this.catIdx = this.cl.index;
    this.query = '';
    var seq = ++this.loadSeq;
    if (cat.id === '__continue') { this.cache[cat.id] = this.continueItems(); this.showItems(index); return; }
    if (this.cache[cat.id]) { this.showItems(index); return; }
    this.gl.setTitle(cat.name);
    this.gl.o.empty = 'Loading…';
    this.gl.setItems([], 0);
    App.Xtream.items(this.kind === 'series' ? 'series' : 'vod', cat.id).then(function (items) {
      self.cache[cat.id] = items;
      if (seq === self.loadSeq) self.showItems(index);
    }).catch(function (err) {
      if (seq !== self.loadSeq) return;
      self.gl.o.empty = 'Could not load: ' + err.message;
      self.gl.setItems([], 0);
    });
  };

  VodScreen.prototype.showItems = function (index) {
    var cat = this.cl.item();
    if (!cat) return;
    var items = this.cache[cat.id] || [];
    if (this.query) {
      var q = this.query.toLowerCase();
      items = items.filter(function (i) { return i.name.toLowerCase().indexOf(q) >= 0; });
    }
    this.gl.setTitle(cat.name + (this.query ? '  ·  "' + this.query + '"' : ''));
    this.gl.o.empty = cat.id === '__continue' ? 'Nothing in progress yet' : (this.query ? 'No matches' : 'This category is empty');
    this.gl.setItems(items, index || 0);
    this.prefetchD();
  };

  VodScreen.prototype.key = function (k) {
    var self = this;
    if (this.col === 'cats') {
      switch (k.name) {
        case 'up': if (!this.cl.move('up')) return false; this.loadCatsDebounced(); return true;
        case 'down': this.cl.move('down'); this.loadCatsDebounced(); return true;
        case 'chup': this.cl.move('pgup'); this.loadCatsDebounced(); return true;
        case 'chdown': this.cl.move('pgdn'); this.loadCatsDebounced(); return true;
        case 'right': case 'ok':
          this.loadCatsDebounced.cancel();
          // Load if the highlighted category isn't the one on screen (the debounced load may not have run yet).
          if (this.cl.index !== this.catIdx || !this.gl.items.length) this.loadItems(0);
          this.col = 'grid'; this.setActive(true); return true;
        case 'back': return false;
      }
      return true;
    }
    if (/^(up|down|chup|chdown)$/.test(k.name)) this.prefetchD();
    switch (k.name) {
      case 'up': return this.gl.move('up');
      case 'down': this.gl.move('down'); return true;
      case 'left': if (!this.gl.move('left')) { this.col = 'cats'; this.setActive(true); } return true;
      case 'right': this.gl.move('right'); return true;
      case 'chup': this.gl.move('pgup'); return true;
      case 'chdown': this.gl.move('pgdn'); return true;
      case 'ok': if (this.gl.item()) App.Details.open(this.gl.item()); return true;
      case 'blue':
        App.OSD.prompt('Search in ' + this.cl.item().name, this.query).then(function (q) {
          if (q == null) return;
          self.query = q; self.showItems(0);
        });
        return true;
      case 'back':
        if (this.query) { this.query = ''; this.showItems(0); return true; }
        this.col = 'cats'; this.setActive(true); return true;
    }
    return true;
  };

  /* ================= details ================= */
  var D = App.Details = { id: 'details', item: null, info: null, seasons: [], col: 'btns', btns: [], btn: 0, sl: null, el: null };

  D.open = function (item) {
    D.item = item; D.info = null; D.seasons = []; D.btn = 0;
    D.col = item.kind === 'series' ? 'episodes' : 'btns';
    App.push(D);
    var p = item.kind === 'series' ? App.Xtream.seriesInfo(item.id) : App.Xtream.movieInfo(item.id);
    p.then(function (r) {
      if (D.item !== item) return;
      if (item.kind === 'series') { D.info = r.info; D.seasons = r.seasons; } else D.info = r;
      D.render();
    }).catch(function (err) {
      App.OSD.toast('Could not load details: ' + err.message, true);
      D.info = {}; D.render();
    });
  };

  D.show = function () {
    $('#screen-details').classList.add('active');
    D.render();
  };
  D.hide = function () { $('#screen-details').classList.remove('active'); };
  D.enter = function () { D.paintFocus(); };
  D.setActive = function () {};

  D.hints = function () {
    var k = App.OSD.key;
    var fix = App.Ratings.enabled() ? k('yellow', '', 'Fix ratings match') : '';
    App.OSD.hints((D.item && D.item.kind === 'series'
      ? k('', '◀▶', 'Seasons / episodes') + k('', 'OK', 'Play episode')
      : k('', 'OK', 'Play')) + fix + k('', 'Back', 'Return'));
  };

  /* Ratings row: IMDb / RT / Metacritic badges plus what the title was matched to. */
  D.paintRatings = function (r, it) {
    if (D.item !== it) return;
    var box = $('#d-ratings');
    if (!box) return;
    if (r) {
      box.innerHTML = App.Ratings.badges(r) + '<span class="d-match">Matched: ' + esc(r.title) +
        (r.year ? ' (' + esc(r.year) + ')' : '') + (r.votes ? '  ·  ' + esc(r.votes) + ' IMDb votes' : '') + '</span>';
    } else {
      box.innerHTML = '<span class="d-match">No ratings found for "' + esc(App.Ratings.clean(it.name).title) + '". Press Yellow to fix the match.</span>';
    }
  };

  D.loadRatings = function () {
    var it = D.item, box = $('#d-ratings');
    if (!box) return;
    if (!App.Ratings.enabled()) {
      box.innerHTML = '<span class="d-match">Add a free OMDb key in Settings to see IMDb and Rotten Tomatoes ratings.</span>';
      return;
    }
    box.innerHTML = '<span class="d-match">Looking up ratings…</span>';
    var info = D.info || {};
    var year = info.releasedate || info.releaseDate || info.release_date || it.year || '';
    App.Ratings.get(it, { year: year }).then(function (r) { D.paintRatings(r, it); }, function (err) {
      if (D.item === it && $('#d-ratings')) $('#d-ratings').innerHTML = '<span class="d-match">Ratings unavailable: ' + esc(err.message) + '</span>';
    });
  };

  /* Plex-style Fix match: type the right title (+ year) or an IMDb id; empty undoes the fix. */
  D.fixMatch = function () {
    var it = D.item;
    if (!it || !App.Ratings.enabled()) return;
    var ov = App.Ratings.override(it);
    var q = App.Ratings.clean(it.name);
    var cur = ov ? (ov.imdbId || (ov.title + (ov.year ? ' ' + ov.year : ''))) : (q.title + (q.year ? ' ' + q.year : ''));
    App.OSD.prompt('Fix match: type the correct title and year (e.g. Dune 2021) or an IMDb ID (tt1160419). Leave empty to undo.', cur).then(function (text) {
      if (text == null) return;
      $('#d-ratings').innerHTML = '<span class="d-match">Looking up ratings…</span>';
      App.Ratings.fixMatch(it, text).then(function (r) {
        D.paintRatings(r, it);
        App.OSD.toast(r ? 'Matched to ' + r.title + (r.year ? ' (' + r.year + ')' : '') : 'Still no match', !r);
      }, function (err) { App.OSD.toast(err.message, true); });
    });
  };

  D.render = function () {
    var it = D.item, info = D.info || {};
    var poster = info.movie_image || info.cover || it.poster || '';
    var bg = (info.backdrop_path && info.backdrop_path[0]) || '';
    $('#details-bg').style.backgroundImage = bg ? "url('" + cssUrl(bg) + "')" : '';
    var meta = [info.releasedate || info.releaseDate || it.year || '', info.genre || it.genre || '',
      info.duration || '', (info.rating || it.rating) ? '★ ' + (info.rating || it.rating) : ''].filter(Boolean).join('   ·   ');
    var h = '<div class="d-poster"' + (poster ? ' style="background-image:url(\'' + cssUrl(poster) + '\')"' : '') + '></div>' +
      '<div class="d-main"><div class="d-title">' + esc(it.name) + '</div>' +
      '<div class="d-meta">' + esc(meta) + '</div>' +
      '<div class="d-ratings" id="d-ratings"></div>' +
      (D.info ? '<div class="d-plot"' + (it.kind === 'series' ? ' style="max-height:120px"' : '') + '>' + esc(info.plot || info.description || it.plot || '') + '</div>' : '<div class="d-plot">Loading…</div>') +
      (info.cast ? '<div class="d-cast">Cast: ' + esc(info.cast) + '</div>' : '');

    if (it.kind === 'movie') {
      var r = App.Store.resume('m:' + it.id);
      D.btns = r ? [{ label: 'Resume from ' + App.fmtDur(r.pos), at: r.pos }, { label: 'Play from start', at: 0 }] : [{ label: 'Play', at: 0 }];
      if (D.btn >= D.btns.length) D.btn = 0;
      h += '<div class="d-btns">' + D.btns.map(function (b, i) { return '<span class="btn" data-b="' + i + '">' + esc(b.label) + '</span>'; }).join('') + '</div></div>';
      $('#details-body').innerHTML = h;
    } else {
      h += '</div><div id="d-seasons" class="panel"></div><div id="d-episodes" class="panel"></div>';
      $('#details-body').innerHTML = h;
      var keepS = D.sl ? D.sl.index : 0, keepE = D.el ? D.el.index : 0;
      D.sl = new App.VList($('#d-seasons'), {
        height: 480, rowH: 70, title: 'Seasons', empty: D.info ? 'No seasons' : 'Loading…',
        render: function (s) { return '<div class="ep">Season ' + esc(s.num) + '<span class="dur">' + s.episodes.length + '</span></div>'; }
      });
      D.el = new App.VList($('#d-episodes'), {
        height: 480, rowH: 74, title: 'Episodes', empty: D.info ? 'No episodes' : 'Loading…',
        render: function (e) {
          var r = App.Store.resume('e:' + e.id);
          return '<div class="ep">' + (r ? '<span class="w">▶</span>' : '') + esc(e.num + '. ' + e.title) +
            '<span class="dur">' + (r ? App.fmtDur(r.pos) + ' / ' : '') + esc(e.durText || '') + '</span></div>';
        }
      });
      D.sl.setItems(D.seasons, Math.min(keepS, Math.max(0, D.seasons.length - 1)));
      D.fillEpisodes(keepE);
    }
    D.paintFocus();
    D.hints();
    // Look up only once the provider's details (with the release year) have arrived: better matches.
    if (D.info) D.loadRatings();
    else if ($('#d-ratings')) $('#d-ratings').innerHTML = '<span class="d-match">…</span>';
  };

  D.fillEpisodes = function (idx) {
    var s = D.sl.item();
    D.el.setItems(s ? s.episodes : [], idx || 0);
  };

  D.paintFocus = function () {
    if (D.item && D.item.kind === 'movie') {
      var b = document.querySelectorAll('#details-body .btn');
      for (var i = 0; i < b.length; i++) b[i].classList.toggle('focus', i === D.btn);
    } else if (D.sl) {
      D.sl.setActive(D.col === 'seasons');
      D.el.setActive(D.col === 'episodes');
    }
  };

  D.playEpisode = function (season, idx) {
    var e = season.episodes[idx];
    if (!e) return;
    var r = App.Store.resume('e:' + e.id);
    var it = D.item;
    App.VodPlayer.play({
      key: 'e:' + e.id,
      title: it.name + '  ·  S' + season.num + ' E' + e.num + '  ' + e.title,
      url: e.url,
      startAt: r ? r.pos : 0,
      item: { kind: 'series', id: it.id, name: it.name, poster: it.poster },
      ctx: { type: 'episode', item: it, season: season.num, episode: e.num },
      next: function () { return idx + 1 < season.episodes.length ? { season: season, idx: idx + 1 } : null; }
    });
  };

  D.key = function (k) {
    var it = D.item;
    if (!it) return false;
    if (k.name === 'yellow') { D.fixMatch(); return true; }
    if (it.kind === 'movie') {
      switch (k.name) {
        case 'left': if (D.btn > 0) D.btn--; D.paintFocus(); return true;
        case 'right': if (D.btn < D.btns.length - 1) D.btn++; D.paintFocus(); return true;
        case 'ok': case 'play': case 'playpause':
          var b = D.btns[D.btn];
          if (!b) return true;
          App.VodPlayer.play({ key: 'm:' + it.id, title: it.name, url: it.url, startAt: b.at,
            item: { kind: 'movie', id: it.id, name: it.name, poster: it.poster, url: it.url },
            ctx: { type: 'movie', item: it } });
          return true;
        case 'back': return false;
      }
      return true;
    }
    if (!D.sl) return k.name !== 'back';
    var list = D.col === 'seasons' ? D.sl : D.el;
    switch (k.name) {
      case 'up': list.move('up'); if (D.col === 'seasons') D.fillEpisodes(0); return true;
      case 'down': list.move('down'); if (D.col === 'seasons') D.fillEpisodes(0); return true;
      case 'chup': list.move('pgup'); if (D.col === 'seasons') D.fillEpisodes(0); return true;
      case 'chdown': list.move('pgdn'); if (D.col === 'seasons') D.fillEpisodes(0); return true;
      case 'left': D.col = 'seasons'; D.paintFocus(); return true;
      case 'right': D.col = 'episodes'; D.paintFocus(); return true;
      case 'ok': case 'play': case 'playpause':
        if (D.col === 'seasons') { D.col = 'episodes'; D.paintFocus(); return true; }
        if (D.sl.item()) D.playEpisode(D.sl.item(), D.el.index);
        return true;
      case 'back': return false;
    }
    return true;
  };

  /* ================= fullscreen VOD player ================= */
  var V = App.VodPlayer = { id: 'vodplayer', cur: null, seekTarget: null, osdTimer: null, lastSave: 0, lastTime: 0 };
  var applySeek = App.debounce(function () {
    if (V.seekTarget == null) return;
    App.Player.seekTo(V.seekTarget);
    V.lastTime = V.seekTarget;
    V.seekTarget = null;
    V.paintOsd();
  }, 700);

  function owns() { var c = App.Player.current(); return !!(c && c.opts.owner === 'vod'); }

  V.play = function (o) { V.cur = o; App.push(V); };

  V.start = function () {
    V.lastTime = V.cur.startAt || 0;
    V.lastSave = Date.now();
    App.Player.play(V.cur.url, { owner: 'vod', startAt: V.cur.startAt || 0, trackKey: V.cur.key });
    App.Subs.detach();
    if (App.Subs.restore(V.cur.key)) App.OSD.toast('Subtitles: ' + App.Subs.active());
    V.showOsd();
  };

  /* ---------- subtitle panel (Green) ---------- */
  var SM = { open: false, vl: null, items: [], tracks: [] };

  /* What to search for: IMDb id from the ratings match when known, else the cleaned title. */
  V.subCtx = function () {
    var c = V.cur && V.cur.ctx;
    if (!c) return null;
    var item = c.item, q = App.Ratings.clean(item.name), ov = App.Ratings.override(item), r = App.Ratings.peek(item);
    var title = (r && r.title) || (ov && ov.title) || q.title, year = (r && r.year) || (ov && ov.year) || q.year;
    if (c.type === 'episode') return { type: 'episode', parentImdbId: r && r.imdbId, title: title, year: year, season: c.season, episode: c.episode };
    return { type: 'movie', imdbId: r && r.imdbId, title: title, year: year };
  };

  function smStatus(t) { var s = $('#sm-status'); if (s) s.textContent = t; }

  V.openSubs = function () {
    var box = $('#subs-menu');
    box.innerHTML = '<div class="sm-title">Subtitles</div><div id="sm-status" class="sm-status"></div><div id="sm-list"></div>';
    box.classList.remove('hidden');
    $('#vod-osd').classList.add('hidden');
    SM.open = true;
    SM.vl = new App.VList($('#sm-list'), {
      height: 880, rowH: 80, padTop: 0, empty: '',
      render: function (r) {
        if (r.head || r.kind) return App.TrackMenu.renderRow(r);
        if (r.off) return '<div class="sm-row">' + (SM.tracks.length ? '<span class="sm-on"></span>' : '') + 'Off' + (App.Subs.active() ? '<span class="sm-meta">Now showing: ' + esc(App.Subs.active()) + '</span>' : '<span class="sm-meta">No subtitles</span>') + '</div>';
        var meta = [r.provider, r.downloads + ' downloads'];
        if (r.trusted) meta.push('trusted');
        if (r.hi) meta.push('hearing impaired');
        if (r.machine) meta.push('machine translated');
        return '<div class="sm-row"><span class="sm-lang">' + esc(App.Subs.langName(r.lang)) + '</span>' + esc(r.label) +
          '<span class="sm-meta">' + esc(meta.join('  ·  ')) + '</span></div>';
      }
    });
    // Tracks built into the file (audio languages, embedded subtitles) come first, then online search.
    SM.tracks = App.TrackMenu.items();
    if (SM.tracks.length) SM.tracks.push({ head: 'Online subtitles' });
    SM.items = SM.tracks.concat([{ off: true }]);
    SM.vl.setItems(SM.items, 0);
    SM.vl.setActive(true);
    if (!App.Subs.enabled()) { smStatus('Add a free OpenSubtitles API key in Settings to search for subtitles.'); return; }
    var ctx = V.subCtx();
    if (!ctx) { smStatus('Subtitle search works for movies and episodes.'); return; }
    smStatus('Searching for ' + ctx.title + (ctx.type === 'episode' ? ' S' + ctx.season + 'E' + ctx.episode : (ctx.year ? ' (' + ctx.year + ')' : '')) +
      (ctx.imdbId || ctx.parentImdbId ? ' by IMDb ID' : ' by title') + '…');
    App.Subs.search(ctx).then(function (r) {
      if (!SM.open) return;
      SM.items = SM.tracks.concat([{ off: true }]).concat(r.results);
      SM.vl.setItems(SM.items, SM.vl.index);
      smStatus(r.results.length ? r.results.length + ' subtitles found' : 'No subtitles found' + (r.errors.length ? '' : ' in your languages (Settings > Subtitle languages)'));
      if (r.errors.length) smStatus(r.errors.join(' · '));
    });
  };

  V.closeSubs = function () {
    SM.open = false;
    $('#subs-menu').classList.add('hidden');
    $('#subs-menu').innerHTML = '';
  };

  V.subsKey = function (k) {
    switch (k.name) {
      case 'up': SM.vl.move('up'); return true;
      case 'down': SM.vl.move('down'); return true;
      case 'chup': SM.vl.move('pgup'); return true;
      case 'chdown': SM.vl.move('pgdn'); return true;
      case 'back': case 'green': V.closeSubs(); return true;
      case 'ok':
        var r = SM.vl.item();
        if (!r) return true;
        if (r.head) return true;
        if (r.kind) { var msg = App.TrackMenu.choose(r); V.closeSubs(); if (msg) App.OSD.toast(msg); V.showOsd(); return true; }
        if (r.off) { App.Subs.off(true); V.closeSubs(); App.OSD.toast('Subtitles off'); return true; }
        smStatus('Downloading ' + r.label + '…');
        App.TrackMenu.builtIn(false);
        var tr = App.Player.trackInfo();
        if (tr && tr.curText >= 0) App.Player.selectText(-1);
        App.Subs.choose(r, V.cur.key).then(function (lbl) {
          V.closeSubs();
          App.OSD.toast('Subtitles: ' + lbl);
        }).catch(function (err) { smStatus(err.message); });
        return true;
    }
    return true;
  };

  V.show = function () {
    $('#stage').classList.add('fs');
    App.Player.fullscreen();
    V.start();
  };
  V.enter = function () {};
  V.setActive = function () {};
  V.hints = function () {};

  V.hide = function () {
    V.save();
    applySeek.cancel(); V.seekTarget = null;
    if (owns()) App.Player.stop();
    $('#stage').classList.remove('fs');
    $('#vod-osd').classList.add('hidden');
    App.OSD.spinner(false);
    App.Subs.detach();
    V.closeSubs();
  };

  V.save = function () {
    if (!V.cur) return;
    var d = App.Player.duration(), t = App.Player.time() || V.lastTime;
    if (d > 0 && t > 0) App.Store.saveResume(V.cur.key, t, d, V.cur.item);
  };

  V.showOsd = function () {
    V.paintOsd();
    $('#vod-osd').classList.remove('hidden');
    clearTimeout(V.osdTimer);
    V.osdTimer = setTimeout(function () {
      if (App.Player.state === 'playing' && V.seekTarget == null) $('#vod-osd').classList.add('hidden');
    }, 4000);
  };

  V.paintOsd = function () {
    if (!V.cur) return;
    var d = App.Player.duration();
    var t = V.seekTarget != null ? V.seekTarget : (App.Player.time() || V.lastTime);
    var pct = d ? Math.min(100, t / d * 100) : 0;
    var st = V.seekTarget != null ? 'Seeking to ' + App.fmtDur(V.seekTarget) : (App.Player.state === 'paused' ? '❚❚ Paused' : '');
    $('#vod-osd').innerHTML = '<div class="o-title">' + esc(V.cur.title) + '</div>' +
      '<div class="o-bar"><i style="width:' + pct + '%"></i><b style="left:' + pct + '%"></b></div>' +
      '<div class="o-times">' + App.fmtDur(t) + '<span>' + (d ? App.fmtDur(d) : '--:--') + '</span></div>' +
      '<div class="o-state">' + esc(st) + '</div>' +
      '<div class="o-keys"><span class="k green"></span>Subtitles' + (App.Subs.active() ? ': ' + esc(App.Subs.active()) : '') +
        (App.Subs.active() ? '<span class="k yellow" style="margin-left:24px"></span><span class="k blue" style="margin-left:6px"></span>Timing ' +
          (App.Subs.offset() > 0 ? '+' : '') + App.Subs.offset().toFixed(2) + ' s' : '') + '</div>';
  };

  V.seekBy = function (delta) {
    var d = App.Player.duration();
    if (!d) return;
    var base = V.seekTarget != null ? V.seekTarget : (App.Player.time() || V.lastTime);
    V.seekTarget = Math.max(0, Math.min(d - 5, base + delta));
    V.showOsd();
    applySeek();
  };

  V.key = function (k) {
    if (SM.open) return V.subsKey(k);
    switch (k.name) {
      case 'green': V.openSubs(); return true;
      case 'yellow': case 'blue':
        if (!App.Subs.active()) { App.OSD.toast('No subtitles on. Press Green to pick some.'); return true; }
        var off = App.Subs.nudge(k.name === 'yellow' ? -0.25 : 0.25);
        App.OSD.toast('Subtitle timing ' + (off > 0 ? '+' : '') + off.toFixed(2) + ' s (' + (off < 0 ? 'earlier' : off > 0 ? 'later' : 'original') + ')');
        V.showOsd();
        return true;
      case 'left': V.seekBy(-10); return true;
      case 'right': V.seekBy(10); return true;
      case 'rw': V.seekBy(-30); return true;
      case 'ff': V.seekBy(30); return true;
      case 'up': case 'chup': V.seekBy(300); return true;
      case 'down': case 'chdown': V.seekBy(-300); return true;
      case 'ok': case 'playpause': App.Player.togglePause(); V.showOsd(); return true;
      case 'play': App.Player.resume(); V.showOsd(); return true;
      case 'pause': App.Player.pause(); V.showOsd(); return true;
      case 'info': V.showOsd(); return true;
      case 'back': case 'stop': return false;   // App pops back to details (hide() saves position)
    }
    return true;
  };

  App.Player.on('time', function (t) {
    if (!owns() || App.current !== V) return;
    V.lastTime = t;
    if (!$('#vod-osd').classList.contains('hidden')) V.paintOsd();
    if (Date.now() - V.lastSave > 15000) { V.lastSave = Date.now(); V.save(); }
  });
  App.Player.on('buffer', function (p) {
    if (!owns() || App.current !== V) return;
    App.OSD.spinner(p < 100, p < 100 ? 'Buffering ' + p + '%' : '');
  });
  App.Player.on('state', function (s) {
    if (!owns() || App.current !== V) return;
    if (s === 'playing') App.OSD.spinner(false);
    if (!$('#vod-osd').classList.contains('hidden')) V.paintOsd();
  });
  App.Player.on('error', function (msg) {
    if (!owns() || App.current !== V) return;
    App.OSD.spinner(false);
    App.OSD.toast(msg, true);
    V.showOsd();
  });
  App.Player.on('ended', function () {
    if (!owns() || App.current !== V) return;
    App.Store.saveResume(V.cur.key, 0, 0);   // finished: forget position
    var nx = V.cur.next && V.cur.next();
    if (nx) {
      var e = nx.season.episodes[nx.idx];
      App.OSD.toast('Next: ' + e.title);
      if (App.Details.el) App.Details.el.setIndex(nx.idx);
      V.cur = null;
      App.Details.playEpisode(nx.season, nx.idx);   // replaces the player in place
      return;
    }
    V.cur = null;
    App.pop();
  });

  /* Playing the next episode while the player is already on top: swap instead of stacking. */
  var origPlay = V.play;
  V.play = function (o) {
    if (App.current === V) { V.cur = o; V.start(); return; }
    origPlay(o);
  };

  App.initVod = function () {
    App.Movies = new VodScreen('movie', 'Movies');
    App.Series = new VodScreen('series', 'Series');
  };
})();
