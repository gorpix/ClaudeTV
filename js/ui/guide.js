/* TV guide: channels down the side, programmes as bars along a timeline, details below.
   Uses the Live tab's groups and guide data; the playing channel keeps running behind it. */
(function () {
  var $ = App.$, esc = App.esc;
  var ROWS = 8, ROW_H = 76, HEAD_H = 56, CH_W = 330, GRID_W = 1840 - CH_W - 30;
  var WINDOW = 150 * 60000;                 // 2.5 hours across the grid
  var PX = GRID_W / WINDOW;                 // pixels per millisecond
  var HALF = 30 * 60000;

  var G = App.Guide = {
    id: 'guide',
    gi: 0, chans: [], row: 0, top: 0,
    t0: 0, cursor: 0,                       // window start; the time the focus follows across rows
    open: false                             // details card expanded
  };

  function floor30(t) { return Math.floor(t / HALF) * HALF; }
  function dur(p) { return Math.round((p.e - p.s) / 60000) + ' min'; }

  /* The programme on a row that covers the cursor (or the nearest one after it). */
  function focusProg(list) {
    if (!list.length) return null;
    for (var i = 0; i < list.length; i++) if (list[i].e > G.cursor) return list[i];
    return list[list.length - 1];
  }
  function chList(i) { return G.chans[i] ? App.EPG.list(G.chans[i]) : []; }

  var ratingDebounced = App.debounce(function () {
    var ch = G.chans[G.row], p = focusProg(chList(G.row));
    if (!ch || !p) return;
    App.Ratings.program(p.t, ch).then(function (r) {
      if (r && focusProg(chList(G.row)) === p) { paintStrip(); if (G.open) paintCard(); }
    }).catch(function () {});
  }, 700);

  G.init = function () {
    G.el = $('#screen-guide');
    App.EPG.onUpdate(function () { if (App.current === G) G.draw(); });
    setInterval(function () { if (App.current === G) G.draw(); }, 60000);   // keep the "now" line moving
  };

  G.show = function () {
    G.el.classList.add('active');
    $('#stage').classList.add('see');
    var L = App.Live;
    if (L.playing && L.owns()) App.Player.fullscreen();   // the list shows it in the preview box; here it fills the screen
    G.gi = L.gl ? Math.max(0, L.gl.index) : 0;
    G.pickGroup(G.gi, L.playing);
    G.now();
    G.hints();
  };
  G.hide = function () {
    G.el.classList.remove('active');
    $('#stage').classList.remove('see');
    G.closeCard();
    App.Live.leaving(App.nextScreen);
  };
  G.enter = function () { G.active = true; G.draw(); };
  G.setActive = function (on) { G.active = on; G.draw(); };

  G.hints = function () {
    var k = App.OSD.key;
    App.OSD.hints(G.open ?
      k('', 'OK', 'Watch') + k('', 'Back', 'Close') :
      k('', 'OK', 'Details') + k('', '◀▶', 'Time') + k('', 'CH±', 'Page') + k('red', '', 'Previous group') +
      k('green', '', 'Next group') + k('yellow', '', 'Now') + k('', 'Back', 'Live TV'));
  };

  G.pickGroup = function (gi, keepCh) {
    var groups = App.Live.groups || [];
    if (!groups.length) { G.chans = []; G.draw(); return; }
    G.gi = (gi + groups.length) % groups.length;
    G.chans = groups[G.gi].items || [];
    var i = keepCh ? G.chans.indexOf(keepCh) : -1;
    G.row = Math.max(0, i);
    G.top = Math.max(0, Math.min(G.row - 2, G.chans.length - ROWS));
    G.chans.slice(G.top, G.top + ROWS).forEach(function (c) { App.EPG.fetch(c); });
    G.draw();
  };

  G.now = function () {
    G.cursor = Date.now();
    G.t0 = floor30(G.cursor);
    G.draw();
  };

  /* Scroll the window when the focused programme starts off-screen (or in its last 15 minutes). */
  function keepVisible(p) {
    if (p.s < G.t0) G.t0 = floor30(p.s);
    else if (p.s >= G.t0 + WINDOW - 15 * 60000) G.t0 = floor30(p.s) - HALF;
  }

  G.moveRow = function (d) {
    var n = G.chans.length;
    if (!n) return;
    G.row = Math.max(0, Math.min(n - 1, G.row + d));
    if (G.row < G.top) G.top = G.row;
    if (G.row >= G.top + ROWS) G.top = G.row - ROWS + 1;
    G.chans.slice(G.top, G.top + ROWS).forEach(function (c) { App.EPG.fetch(c); });
    G.draw();
  };

  G.moveTime = function (d) {
    var list = chList(G.row), p = focusProg(list), i = list.indexOf(p);
    var q = i < 0 ? null : list[i + d];
    if (q) {
      G.cursor = q.s;
      keepVisible(q);
    } else {                                   // no data (or end of it): just slide the window
      G.t0 += d * HALF;
      G.cursor = G.t0 + HALF;
    }
    G.draw();
  };

  /* ---- drawing ---- */
  G.draw = function () {
    if (!G.el || !G.el.classList.contains('active')) return;
    var now = Date.now(), t0 = G.t0, t1 = t0 + WINDOW;
    var groups = App.Live.groups || [];
    var h = '<div class="g-head"><div class="g-group">' + esc(groups[G.gi] ? groups[G.gi].name : 'No channels') +
      '<span class="n">' + (G.chans.length ? (G.row + 1) + ' / ' + G.chans.length : '') + '</span></div>';
    for (var t = t0; t < t1; t += HALF) {
      h += '<div class="g-tick" style="transform:translateX(' + Math.round((t - t0) * PX) + 'px)">' + App.fmtClock(t) + '</div>';
    }
    h += '</div><div class="g-rows">';
    if (!G.chans.length) h += '<div class="empty">No channels in this group</div>';
    for (var r = G.top; r < Math.min(G.chans.length, G.top + ROWS); r++) {
      var ch = G.chans[r], list = App.EPG.list(ch), sel = r === G.row;
      var fp = sel ? focusProg(list) : null;
      h += '<div class="g-row' + (sel ? ' sel' : '') + (App.Live.playing === ch ? ' playing' : '') + '" style="top:' + ((r - G.top) * ROW_H) + 'px">' +
        '<div class="g-ch"><span class="num">' + ch.num + '</span>' +
        (ch.logo ? '<span class="logo' + (ch.logoBg === 'w' ? ' lbg' : '') + '"><img src="' + esc(ch.logo) + '" onerror="this.style.display=\'none\';this.parentNode.classList.remove(\'lbg\')"></span>' : '') +
        '<span class="name">' + esc(ch.name) + '</span></div><div class="g-line">';
      var any = false;
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (p.e <= t0 || p.s >= t1) continue;
        any = true;
        var a = Math.max(p.s, t0), b = Math.min(p.e, t1);
        var x = Math.round((a - t0) * PX), w = Math.max(6, Math.round((b - a) * PX) - 4);
        h += '<div class="g-p' + (p === fp && G.active ? ' focus' : '') + (p.s <= now && p.e > now ? ' on' : p.e <= now ? ' past' : '') +
          '" style="left:' + x + 'px;width:' + w + 'px">' + (w > 60 ? '<b>' + esc(p.t) + '</b><i>' + App.fmtClock(p.s) + '</i>' : '') + '</div>';
      }
      if (!any) h += '<div class="g-p none' + (sel && G.active ? ' focus' : '') + '" style="left:0;width:' + (GRID_W - 4) + 'px"><i>' +
        esc(list.length ? 'Nothing in this time range' : App.EPG.statusFor(ch) || 'No guide for this channel') + '</i></div>';
      h += '</div></div>';
    }
    h += '</div>';
    if (now >= t0 && now < t1) h += '<div class="g-now" style="transform:translateX(' + Math.round(CH_W + 20 + (now - t0) * PX) + 'px)"></div>';
    h += '<div id="guide-strip"></div>';
    $('#guide-grid').innerHTML = h;
    paintStrip();
    ratingDebounced();
  };

  function ratingHtml(p, ch) {
    var r = App.Ratings.peekProgram(p.t, ch);
    return r ? '<span class="g-rate">' + App.Ratings.badges(r) + '</span>' : '';
  }

  function paintStrip() {
    var box = $('#guide-strip');
    if (!box) return;
    var ch = G.chans[G.row], p = ch && focusProg(App.EPG.list(ch));
    if (!p) { box.innerHTML = ch ? '<div class="g-st-t">' + esc(ch.name) + '</div>' : ''; return; }
    var r = App.Ratings.peekProgram(p.t, ch);
    box.innerHTML = '<div class="g-st-t">' + esc(p.t) + ratingHtml(p, ch) + '</div>' +
      '<div class="g-st-m">' + App.fmtClock(p.s) + ' – ' + App.fmtClock(p.e) + ' · ' + dur(p) + ' · ' + esc(ch.name) +
      (r && r.genre ? ' · ' + esc(r.genre) : '') + '</div>' +
      '<div class="g-st-d">' + esc((r && r.plot) || p.d || '') + '</div>';
  }

  /* ---- details card ---- */
  function paintCard() {
    var ch = G.chans[G.row], p = ch && focusProg(App.EPG.list(ch));
    var box = $('#guide-card');
    if (!p) { box.innerHTML = '<div class="gc-t">' + esc(ch ? ch.name : '') + '</div><div class="gc-d">No programme information.</div>'; return; }
    var r = App.Ratings.peekProgram(p.t, ch), now = Date.now();
    var onNow = p.s <= now && p.e > now;
    box.innerHTML = (r && r.poster ? '<img class="gc-poster" src="' + esc(r.poster) + '" onerror="this.style.display=\'none\'">' : '') +
      '<div class="gc-body"><div class="gc-t">' + esc(p.t) + '</div>' +
      '<div class="gc-m">' + esc(ch.num + '  ' + ch.name) + ' · ' + App.fmtClock(p.s) + ' – ' + App.fmtClock(p.e) + ' · ' + dur(p) +
      (onNow ? ' · <span class="gc-live">ON NOW</span>' : '') + '</div>' +
      (r ? '<div class="gc-r">' + App.Ratings.badges(r) + (r.year ? '<span class="gc-y">' + esc(r.year) + '</span>' : '') +
        (r.genre ? '<span class="gc-y">' + esc(r.genre) + '</span>' : '') + (r.runtime ? '<span class="gc-y">' + esc(r.runtime) + '</span>' : '') + '</div>' : '') +
      (r && r.plot ? '<div class="gc-d">' + esc(r.plot) + '</div>' : '') +
      (p.d && !(r && r.plot) ? '<div class="gc-d">' + esc(p.d) + '</div>' : '') +   // OMDb's plot replaces the channel's text
      (r && r.actors ? '<div class="gc-a">With ' + esc(r.actors) + '</div>' : '') +
      (!r && !App.Ratings.enabled() ? '<div class="gc-a">Add an OMDb key in Settings to see IMDb and Rotten Tomatoes ratings here.</div>' : '') +
      '<div class="gc-k">' + (onNow ? 'OK: watch ' + esc(ch.name) : 'Starts ' + App.fmtClock(p.s) + ' · OK: watch ' + esc(ch.name) + ' now') + '</div></div>';
  }
  G.openCard = function () {
    G.open = true;
    $('#guide-card').classList.remove('hidden');
    paintCard();
    G.hints();
    var ch = G.chans[G.row], p = focusProg(chList(G.row));
    if (p) App.Ratings.program(p.t, ch).then(function () { if (G.open) paintCard(); }).catch(function () {});
  };
  G.closeCard = function () {
    if (!G.open) return;
    G.open = false;
    $('#guide-card').classList.add('hidden');
    G.hints();
  };

  /* ---- keys ---- */
  G.key = function (k) {
    if (G.open) {
      if (k.name === 'ok') { G.closeCard(); App.Live.watch(G.chans[G.row], G.gi); return true; }
      if (k.name === 'back' || k.name === 'info') { G.closeCard(); return true; }
      return true;
    }
    switch (k.name) {
      case 'up': if (G.row === 0) return false; G.moveRow(-1); return true;
      case 'down': G.moveRow(1); return true;
      case 'chup': G.moveRow(-ROWS); return true;
      case 'chdown': G.moveRow(ROWS); return true;
      case 'left': G.moveTime(-1); return true;
      case 'right': G.moveTime(1); return true;
      case 'ok': case 'info': if (G.chans.length) G.openCard(); return true;
      case 'red': G.pickGroup(G.gi - 1); return true;
      case 'green': G.pickGroup(G.gi + 1); return true;
      case 'yellow': G.now(); return true;
      case 'play': if (G.chans[G.row]) App.Live.watch(G.chans[G.row], G.gi); return true;
      // Back to the channel that's playing, as from the channel list. Nothing playing: App's usual Back.
      case 'back': if (App.Live.playing && App.Live.owns()) { App.Live.watch(App.Live.playing, G.gi); return true; } return false;
    }
    return false;
  };
})();
