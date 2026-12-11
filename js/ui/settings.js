/* Settings form. Arrows move between rows; OK on a text field opens the TV keyboard. */
(function () {
  var $ = App.$, esc = App.esc;

  var OFFSETS = [];
  for (var h = -12; h <= 12; h++) OFFSETS.push([h * 60, (h > 0 ? '+' : '') + h + ' h']);

  var ROWS = [
    { type: 'choice', key: 'freeTv', label: 'Free TV channels', opts: [['on', 'On'], ['off', 'Off']] },
    { type: 'choice', key: 'freeGuide', label: 'Free channel guide', opts: [['on', 'On'], ['off', 'Off']] },
    { type: 'choice', key: 'source', label: 'Your provider', opts: [['m3u', 'M3U playlist'], ['xtream', 'Xtream login']] },
    { type: 'text', key: 'm3uUrl', label: 'Playlist URL', when: 'm3u' },
    { type: 'text', key: 'xtServer', label: 'Server', when: 'xtream' },
    { type: 'text', key: 'xtUser', label: 'Username', when: 'xtream' },
    { type: 'password', key: 'xtPass', label: 'Password', when: 'xtream' },
    { type: 'choice', key: 'xtFormat', label: 'Live format', when: 'xtream', opts: [['ts', 'MPEG-TS'], ['m3u8', 'HLS']] },
    { type: 'choice', key: 'quality', label: 'Stream quality', opts: [['best', 'Start at best'], ['lock', 'Best only'], ['auto', 'Automatic']] },
    { type: 'text', key: 'audioLangs', label: 'Preferred audio' },
    { type: 'text', key: 'epgUrl', label: 'Guide URL' },
    { type: 'cycle', key: 'epgOffsetMin', label: 'Guide offset', opts: OFFSETS },
    { type: 'text', key: 'omdbKey', label: 'OMDb key (ratings)' },   // guide and info box too, not only VOD
    { type: 'choice', key: 'posterRatings', label: 'Poster ratings', when: 'xtream', opts: [['on', 'On'], ['off', 'Off']] },
    { type: 'text', key: 'subLangs', label: 'Subtitle languages', when: 'xtream' },
    { type: 'text', key: 'osKey', label: 'OpenSubtitles key', when: 'xtream' },
    { type: 'text', key: 'osUser', label: 'OpenSubtitles user', when: 'xtream' },
    { type: 'password', key: 'osPass', label: 'OpenSubtitles pass', when: 'xtream' },
    { type: 'choice', key: 'subSize', label: 'Subtitle size', when: 'xtream', opts: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
    { type: 'sep' },
    { type: 'button', label: 'Save and reload', act: 'save' },
    { type: 'button', label: 'Reset to defaults file', act: 'reset' },
    { type: 'button', label: 'Show hidden channels', act: 'unhide' },
    { type: 'button', label: 'Measure UI frame rate', act: 'fps' },
    { type: 'button', label: 'Test USB write (for recording)', act: 'usb' }
  ];

  var S = App.Settings = { id: 'settings', title: 'Settings', el: null, draft: null, rows: [], focus: 0, active: false, usbReport: '' };

  S.init = function () { S.el = $('#screen-settings'); };

  S.show = function () {
    S.el.classList.add('active');
    S.draft = App.Store.settings();
    S.render();
    S.info();
    S.hints();
  };
  S.hints = function () {
    var k = App.OSD.key;
    App.OSD.hints(k('', '▲▼', 'Move') + k('', 'OK', 'Edit / press') + k('', '◀▶', 'Change option') + k('', 'Back', 'Tabs'));
  };
  S.hide = function () { S.el.classList.remove('active'); S.active = false; S.paint(); };
  S.enter = function () { S.active = true; S.focus = 0; S.paint(); };

  S.render = function () {
    S.rows = ROWS.filter(function (r) { return !r.when || r.when === S.draft.source; });
    var h = '';
    S.rows.forEach(function (r, i) {
      if (r.type === 'sep') { h += '<div class="s-sep"></div>'; return; }
      h += '<div class="s-row" data-i="' + i + '">';
      if (r.type === 'button') {
        h += '<span class="btn">' + esc(r.label) + '</span>';
      } else {
        h += '<label>' + esc(r.label) + '</label>';
        if (r.type === 'text' || r.type === 'password') {
          h += '<input type="' + (r.type === 'password' ? 'password' : 'text') + '" data-key="' + r.key + '" value="' + esc(S.draft[r.key] || '') + '" autocomplete="off" spellcheck="false">';
        } else if (r.type === 'choice') {
          r.opts.forEach(function (o) { h += '<span class="opt' + (String(S.draft[r.key]) === o[0] ? ' on' : '') + '">' + esc(o[1]) + '</span>'; });
        } else if (r.type === 'cycle') {
          var cur = r.opts.filter(function (o) { return String(o[0]) === String(S.draft[r.key] || 0); })[0] || r.opts[12];
          h += '<span class="opt on">◀  ' + esc(cur[1]) + '  ▶</span>';
        }
      }
      h += '</div>';
    });
    $('#settings-form').innerHTML = h;
    S.paint();
  };

  S.paint = function () {
    var els = document.querySelectorAll('#settings-form .s-row');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('focus', S.active && +els[i].getAttribute('data-i') === S.focus);
    // The form is taller than the screen now: keep the focused row in view.
    var form = $('#settings-form'), f = form.querySelector('.s-row.focus');
    if (f) {
      var top = f.offsetTop - 20, bottom = f.offsetTop + f.offsetHeight + 20;
      if (top < form.scrollTop) form.scrollTop = top;
      else if (bottom > form.scrollTop + form.clientHeight) form.scrollTop = bottom - form.clientHeight;
    } else if (!S.active) form.scrollTop = 0;
  };

  S.info = function () {
    var s = App.Store.settings();
    var acc = App.Xtream.account;
    var h = '<b>Status</b><br>' + esc(App.Live.status || 'Not loaded') + '<br>' + esc(App.EPG.status()) + '<br><br>';
    if (s.source === 'xtream' && acc) {
      var exp = acc.exp_date ? new Date(parseInt(acc.exp_date, 10) * 1000) : null;
      h += '<b>Xtream account</b><br>Status: ' + esc(acc.status || '') +
        '<br>Expires: ' + (exp ? exp.toLocaleDateString() : 'never') +
        '<br>Connections: ' + esc(acc.active_cons || 0) + ' of ' + esc(acc.max_connections || '?') + ' in use<br><br>';
    }
    if (App.Recorder && App.Recorder.active()) h += '<b>Recording</b><br>' + esc(App.Recorder.statusText()) + '<br><br>';
    if (S.usbReport) h += '<b>USB test</b><br>' + S.usbReport + '<br><br>';
    if (S.fpsReport) h += '<b>UI frame rate</b><br>' + esc(S.fpsReport) + '<br><br>';
    var hid = App.Live.hiddenCount ? App.Live.hiddenCount() : 0;
    if (hid) h += '<b>Hidden channels</b><br>' + hid + ' free ' + (hid === 1 ? 'channel' : 'channels') + ' you chose to hide after failing twice ' + (hid === 1 ? 'is' : 'are') + ' hidden until the next list refresh.<br><br>';
    h += '<b>Stream quality</b><br><i>Start at best</i> skips the blurry first seconds. <i>Best only</i> also stops a stream from dropping ' +
      'to lower quality; on a slow connection that means pauses instead of blur. <i>Automatic</i> lets the player decide.<br><br>';
    h += '<b>Tip</b><br>Fill in <b>js/defaults.js</b> on your PC before building, so you don\'t have to type URLs with the remote. ' +
      'Values saved here win over that file.<br><br>' +
      '<b>Ratings</b><br>IMDb, Rotten Tomatoes and Metacritic scores come from OMDb. Get a free key (1,000 lookups a day) at omdbapi.com/apikey.aspx. ' +
      'Poster ratings fetch scores for the posters on screen; turn them off to save lookups.<br><br>' +
      '<b>Subtitles</b><br>Press Green while a movie plays. Needs a free OpenSubtitles API key (opensubtitles.com/consumers). ' +
      'Languages: codes in order of preference, e.g. en,sl. Logging in raises the daily download limit.<br><br>' +
      '<b>Audio</b><br>Some channels and films carry several languages. Preferred audio picks one automatically (codes in order, e.g. en,hr). ' +
      'Change it while watching: Blue in live TV, Green in movies. Your choice is remembered per channel.<br><br>' +
      '<b>Guide</b><br>Plain .xml XMLTV only (the TV can\'t unpack .gz). With Xtream, leave it empty to use the provider\'s guide.<br><br>' +
      'ClaudeTV ' + (App.version || '');
    $('#settings-info').innerHTML = h;
  };

  function readInputs() {
    var ins = document.querySelectorAll('#settings-form input');
    for (var i = 0; i < ins.length; i++) S.draft[ins[i].getAttribute('data-key')] = ins[i].value.trim();
  }

  S.key = function (k) {
    var r = S.rows[S.focus];
    var input = document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : null;
    if (input) {
      if (k.name === 'imedone' || k.name === 'ok' || k.name === 'imecancel' || k.name === 'back') { input.blur(); readInputs(); }
      return true;
    }
    switch (k.name) {
      case 'up':
        do { S.focus--; } while (S.focus >= 0 && S.rows[S.focus].type === 'sep');
        if (S.focus < 0) { S.focus = 0; S.active = false; S.paint(); return false; }
        S.paint(); return true;
      case 'down':
        var f = S.focus;
        do { f++; } while (f < S.rows.length && S.rows[f].type === 'sep');
        if (f < S.rows.length) S.focus = f;
        S.paint(); return true;
      case 'left': case 'right':
        if (r.type === 'choice' || r.type === 'cycle') {
          readInputs();
          var i = 0;
          r.opts.forEach(function (o, j) { if (String(o[0]) === String(S.draft[r.key] || 0)) i = j; });
          i = (i + (k.name === 'right' ? 1 : -1) + r.opts.length) % r.opts.length;
          S.draft[r.key] = r.type === 'cycle' ? r.opts[i][0] : r.opts[i][0];
          var keep = r.key;
          S.render();
          S.rows.forEach(function (x, j) { if (x.key === keep) S.focus = j; });
          S.paint();
        }
        return true;
      case 'ok':
        if (r.type === 'text' || r.type === 'password') {
          var el = document.querySelector('#settings-form .s-row[data-i="' + S.focus + '"] input');
          if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {} }
        } else if (r.type === 'choice' || r.type === 'cycle') {
          S.key({ name: 'right' });
        } else if (r.type === 'button') {
          S.action(r.act);
        }
        return true;
      case 'back':
        S.active = false; S.paint(); return false;
    }
    return true;
  };

  S.action = function (act) {
    readInputs();
    if (act === 'save') {
      if (!App.Store.isConfigured(S.draft) && S.draft.freeTv === 'off') {
        App.OSD.toast(S.draft.source === 'xtream' ? 'Enter server, username and password (or turn Free TV on)' : 'Enter a playlist URL (or turn Free TV on)', true);
        return;
      }
      App.Store.saveSettings(S.draft);
      App.reload();
    } else if (act === 'reset') {
      App.OSD.confirm('Forget the settings saved on this TV and use js/defaults.js again?', ['Reset', 'Cancel']).then(function (b) {
        if (b !== 0) return;
        App.Store.resetSettings();
        S.draft = App.Store.settings();
        S.render();
        App.OSD.toast('Defaults restored. Choose "Save and reload" to apply.');
      });
    } else if (act === 'unhide') {
      var n = App.Live.hiddenCount ? App.Live.hiddenCount() : 0;
      if (!n) { App.OSD.toast('No channels are hidden.'); return; }
      App.Store.set('dead', null);
      App.OSD.toast(n + (n === 1 ? ' channel' : ' channels') + ' back in the list.');
      App.reload();
    } else if (act === 'fps') {
      // Counts how often the browser paints for 3 s: that is the frame rate any animation here can reach.
      S.fpsReport = 'Measuring…';
      S.info();
      var frames = 0, t0 = 0, gaps = [];
      var tick = function (t) {
        if (!t0) t0 = t; else { frames++; gaps.push(t - (tick.last || t)); }
        tick.last = t;
        if (t - t0 < 3000) { requestAnimationFrame(tick); return; }
        gaps.sort(function (a, b) { return a - b; });
        var med = gaps[Math.floor(gaps.length / 2)] || 0;
        S.fpsReport = Math.round(frames * 1000 / (t - t0)) + ' frames per second (typical frame ' + med.toFixed(1) + ' ms).';
        S.info();
      };
      requestAnimationFrame(tick);
    } else if (act === 'usb') {
      if (!App.Recorder) return;
      S.usbReport = 'Testing…';
      S.info();
      App.Recorder.testUsb().then(function (rep) { S.usbReport = rep; S.info(); });
    }
  };
})();
