/*
 * Audio & subtitle tracks built into the stream (dual-audio channels, MKV films with several languages).
 *  - Live TV fullscreen: Blue opens this as its own panel.
 *  - Movies/Series: the Green subtitle panel lists these rows above the online (OpenSubtitles) results.
 * Built-in subtitle text arrives from the player (AVPlay onsubtitlechange) and is drawn in #subs.
 */
(function () {
  var $ = App.$, esc = App.esc;
  var TM = App.TrackMenu = { open: false, vl: null, onClose: null };
  var builtInOn = false, hideTimer = null;

  function langName(l, raw) {
    if (!l) return raw ? String(raw).toUpperCase() : 'Unknown language';
    return App.Subs.langName(l);
  }

  /* Rows for the current stream: a heading, then the tracks. Empty if the stream has nothing to choose. */
  TM.items = function () {
    var t = App.Player.refreshTracks() || App.Player.trackInfo();
    var out = [];
    if (!t) return out;
    if (t.audio.length > 1) {
      out.push({ head: 'Audio' });
      t.audio.forEach(function (a) { out.push({ kind: 'audio', t: a, on: a.index === t.curAudio }); });
    }
    if (t.text.length) {
      out.push({ head: 'Built-in subtitles' });
      out.push({ kind: 'text', t: null, on: t.curText < 0 });
      t.text.forEach(function (x) { out.push({ kind: 'text', t: x, on: x.index === t.curText }); });
    }
    return out;
  };

  TM.renderRow = function (r) {
    if (r.head) return '<div class="sm-row sm-head">' + esc(r.head) + '</div>';
    var mark = r.on ? '<span class="sm-on">●</span>' : '<span class="sm-on"></span>';
    if (r.kind === 'text' && !r.t) return '<div class="sm-row">' + mark + 'Off</div>';
    return '<div class="sm-row">' + mark + '<span class="sm-lang">' + esc(langName(r.t.lang, r.t.raw)) + '</span>' +
      esc(r.t.info || '') + '<span class="sm-meta">Track ' + (r.t.index + 1) + '</span></div>';
  };

  /* Returns a toast text when the row was a track row (handled), else null. */
  TM.choose = function (r) {
    if (!r || r.head) return r && r.head ? '' : null;
    if (r.kind === 'audio') {
      return App.Player.selectAudio(r.t.index) ? 'Audio: ' + langName(r.t.lang, r.t.raw) : 'This TV could not switch the audio track';
    }
    if (r.kind === 'text') {
      if (!r.t) { TM.builtIn(false); App.Player.selectText(-1); return 'Built-in subtitles off'; }
      App.Subs.off(false);                      // one subtitle source at a time
      if (!App.Player.selectText(r.t.index)) return 'This TV could not show that subtitle track';
      TM.builtIn(true);
      return 'Subtitles: ' + langName(r.t.lang, r.t.raw) + ' (built-in)';
    }
    return null;
  };

  TM.builtIn = function (on) {
    builtInOn = on;
    if (!on) { clearTimeout(hideTimer); if (!App.Subs.active()) $('#subs').innerHTML = ''; }
    else $('#subs').className = 'size-' + (App.Store.settings().subSize || 'medium');
  };

  /* ---- the standalone panel (live TV) ---- */
  TM.show = function (onClose) {
    var items = TM.items();
    var box = $('#subs-menu');
    box.innerHTML = '<div class="sm-title">Audio &amp; subtitles</div><div id="sm-status" class="sm-status"></div><div id="sm-list"></div>';
    box.classList.remove('hidden');
    TM.open = true;
    TM.onClose = onClose || null;
    TM.vl = new App.VList($('#sm-list'), { height: 880, rowH: 80, padTop: 0, empty: '\u00a0', render: TM.renderRow });
    var first = 0;
    for (var i = 0; i < items.length; i++) if (items[i].on) { first = i; break; }
    TM.vl.setItems(items, first);
    TM.vl.setActive(true);
    var t = App.Player.trackInfo();
    $('#sm-status').textContent = !t ? 'Start playing a channel first.' :
      !items.length ? 'This channel has one audio track and no built-in subtitles.' :
      (t.stub ? 'Browser preview: shows the tracks the channel list reports; switching only works on the TV.' : '');
  };

  TM.close = function () {
    if (!TM.open) return;
    TM.open = false;
    $('#subs-menu').classList.add('hidden');
    $('#subs-menu').innerHTML = '';
    if (TM.onClose) TM.onClose();
  };

  TM.key = function (k) {
    switch (k.name) {
      case 'up': TM.vl.move('up'); return true;
      case 'down': TM.vl.move('down'); return true;
      case 'back': case 'blue': TM.close(); return true;
      case 'ok':
        var msg = TM.choose(TM.vl.item());
        if (msg) { TM.close(); App.OSD.toast(msg); }
        return true;
    }
    return true;
  };

  /* Built-in subtitle text from the player. */
  App.Player.on('subtitle', function (s) {
    if (!builtInOn) return;
    clearTimeout(hideTimer);
    var el = $('#subs');
    if (!s || !s.text) { el.innerHTML = ''; return; }
    var safe = esc(String(s.text)).replace(/&lt;(\/?[ibu])&gt;/gi, '<$1>').replace(/&lt;br\s*\/?&gt;/gi, '<br>').replace(/\n/g, '<br>');
    el.innerHTML = '<span>' + safe + '</span>';
    if (s.ms > 0) hideTimer = setTimeout(function () { el.innerHTML = ''; }, s.ms);
  });
  App.Player.on('state', function (st) { if (st === 'idle' || st === 'loading') TM.builtIn(false); });

  App.Player.on('audiochange', function (a) {
    if (a.auto) App.OSD.toast('Audio: ' + langName(a.lang) + ' (preferred language)');
  });
})();
