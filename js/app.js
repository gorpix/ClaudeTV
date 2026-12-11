/* Boot, tab bar, screen stack and key routing. */
(function () {
  var $ = App.$;
  App.version = '1.0.0';
  App.FREE_URL = 'free/free-tv.m3u';   // bundled list written by tools/check_free_channels.py

  App.tabs = [];        // [{ label, screen }]
  App.tabIdx = 0;
  App.inTabs = false;   // focus on the tab bar?
  App.current = null;   // screen being shown
  App.stack = [];       // pushed sub-screens (details, VOD player)

  /* ---- PC testing helpers ---- */
  function fitStage() {
    if (App.isTV) return;
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    $('#stage').style.transform = 'scale(' + s + ')';
  }
  function testMode() {
    if (App.isTV) return;
    var m = /[?&]test=(\w+)/.exec(location.search);
    if (!m) return;
    var o = location.origin;
    if (m[1] === 'xtream') App.testSettings = { source: 'xtream', xtServer: o, xtUser: 'demo', xtPass: 'demo', xtFormat: 'm3u8',
      omdbKey: 'test', omdbBase: o + '/omdb/', posterRatings: 'on',
      osKey: 'test', osBase: o + '/os/api/v1', subLangs: 'en,sl', subSize: 'medium' };
    else if (m[1] === 'big') App.testSettings = { source: 'm3u', m3uUrl: o + '/test/big.m3u', epgUrl: o + '/test/epg.xml?n=10000' };
    else App.testSettings = { source: 'm3u', m3uUrl: o + '/test/sample.m3u', epgUrl: o + '/test/epg.xml' };
  }

  /* ---- tabs ---- */
  App.buildTabs = function () {
    var xt = App.Store.settings().source === 'xtream';
    App.tabs = [{ label: 'Live TV', screen: App.Live }, { label: 'Guide', screen: App.Guide }];
    if (xt) {
      App.tabs.push({ label: 'Movies', screen: App.Movies });
      App.tabs.push({ label: 'Series', screen: App.Series });
    }
    App.tabs.push({ label: 'Recordings', screen: App.Recordings });
    App.tabs.push({ label: 'Settings', screen: App.Settings });
    App.paintTabs();
  };

  App.paintTabs = function () {
    $('#tablist').innerHTML = App.tabs.map(function (t, i) {
      return '<span class="tab' + (i === App.tabIdx ? ' current' : '') + (i === App.tabIdx && App.inTabs ? ' focus' : '') + '">' + App.esc(t.label) + '</span>';
    }).join('');
  };

  App.showTab = function (i, enter) {
    while (App.stack.length) { App.current.hide(); App.current = App.stack.pop(); }
    var next = App.tabs[i].screen;
    App.nextScreen = next;                     // lets Live keep its channel playing behind the guide
    if (App.current && App.current !== next) App.current.hide();
    App.tabIdx = i;
    App.current = next;
    next.show();
    App.inTabs = !enter;
    if (enter && next.enter) next.enter();
    App.paintTabs();
    if (App.inTabs) App.tabHints();
  };

  App.tabIndexOf = function (screen) {
    for (var i = 0; i < App.tabs.length; i++) if (App.tabs[i].screen === screen) return i;
    return 0;
  };

  App.focusTabs = function () {
    App.inTabs = true;
    if (App.current.setActive) App.current.setActive(false);
    App.paintTabs();
    App.tabHints();
  };

  App.tabHints = function () {
    var k = App.OSD.key;
    App.OSD.hints(k('', '◀▶', 'Switch tab') + k('', '▼ / OK', 'Open') + k('', 'Back', 'Exit'));
  };

  /* ---- sub-screen stack ---- */
  App.push = function (screen) {
    App.current.hide();
    App.stack.push(App.current);
    App.current = screen;
    screen.show();
    if (screen.enter) screen.enter();
  };
  App.pop = function () {
    if (!App.stack.length) return;
    App.current.hide();
    App.current = App.stack.pop();
    App.current.show();
    if (App.current.enter) App.current.enter();
  };

  /* ---- keys ---- */
  App.handle = function (k) {
    if (App.OSD.isOpen()) { App.OSD.dialogKey(k); return; }
    if (k.name === 'exit') { App.exit(); return; }
    // Guide / Channel List key (on the small remote: pressing the CH rocker in): open the guide, again to go back.
    if ((k.name === 'guide' || k.name === 'chlist') && App.Live.loaded && !App.stack.length) {
      if (App.current === App.Guide) {
        if (App.Live.playing) App.Live.watch(App.Live.playing, App.Guide.gi); else App.showTab(App.tabIndexOf(App.Live), true);
      } else {
        if (App.Live.fs) App.Live.exitFs();
        App.showTab(App.tabIndexOf(App.Guide), true);
      }
      return;
    }

    if (App.inTabs) {
      switch (k.name) {
        case 'left': if (App.tabIdx > 0) App.showTab(App.tabIdx - 1, false); return;
        case 'right': if (App.tabIdx < App.tabs.length - 1) App.showTab(App.tabIdx + 1, false); return;
        case 'down': case 'ok':
          App.inTabs = false; App.paintTabs();
          if (App.current.enter) App.current.enter();
          if (App.current.hints) App.current.hints();
          return;
        case 'back': App.confirmExit(); return;
        case 'digit':
          if (App.Live.loaded) { App.showTab(0, true); App.Live.key(k); }
          return;
      }
      return;
    }

    var handled = App.current.key(k);
    if (handled) return;
    if (k.name === 'back' && App.stack.length) { App.pop(); return; }
    if (k.name === 'back' || k.name === 'up') App.focusTabs();
  };

  document.addEventListener('keydown', function (ev) {
    var input = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (input && !App.isTV && ev.key === 'Backspace') return;   // PC: Backspace edits text
    var k = App.Keys.translate(ev);
    if (!k) return;
    if (input && ['ok', 'back', 'imedone', 'imecancel'].indexOf(k.name) < 0) return; // let typing through
    ev.preventDefault();
    try { App.handle(k); } catch (e) { console.error(e); App.OSD.toast('Error: ' + e.message, true); }
  });

  /* ---- exit / reload ---- */
  App.confirmExit = function () {
    var rec = App.Recorder && App.Recorder.active();
    App.OSD.confirm(rec ? 'A recording is running. Exit and stop it?' : 'Exit ClaudeTV?', ['Exit', 'Cancel']).then(function (b) {
      if (b === 0) App.exit();
    });
  };
  App.exit = function () {
    try { if (App.Recorder) App.Recorder.stopAll(); } catch (e) {}
    try { App.Player.stop(); } catch (e) {}
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { App.OSD.toast('Exit (only works on the TV)'); }
  };

  App.reload = function () {
    if (App.Live.fs) App.Live.exitFs();
    App.Player.stop();
    App.Live.playing = null;
    App.Xtream.account = null;
    if (App.Movies) App.Movies.reset();
    if (App.Series) App.Series.reset();
    App.buildTabs();
    App.Live.load().then(function (n) {
      App.OSD.toast('Loaded ' + n + ' channels');
      App.showTab(0, true);
    }).catch(function (err) {
      App.OSD.toast(err.message, true, 8000);
      App.showTab(App.tabIndexOf(App.Settings), true);
    });
  };

  /* ---- boot ---- */
  function boot() {
    if (!App.isTV) {
      document.body.classList.add('pc');
      fitStage();
      window.addEventListener('resize', fitStage);
      testMode();
    }
    App.Keys.register();
    App.Player.init();
    App.OSD.startClock();
    App.Live.init();
    App.Guide.init();
    if (App.initVod) App.initVod();
    App.Recordings.init();
    App.Settings.init();
    if (App.Recorder) App.Recorder.init();
    App.buildTabs();

    var configured = App.Store.isConfigured();
    if (!configured && App.Store.settings().freeTv === 'off') {
      App.showTab(App.tabIndexOf(App.Settings), true);
      App.OSD.toast('Welcome! Enter your playlist or Xtream login to start.', false, 6000);
      return;
    }
    App.showTab(0, false);
    App.Live.load().then(function () {
      App.showTab(0, true);
      if (!configured) App.OSD.toast('Showing free channels by country. Add your own provider in Settings.', false, 6000);
      App.Live.autostart();
    }).catch(function (err) {
      App.OSD.toast(err.message, true, 8000);
      App.showTab(App.tabIndexOf(App.Settings), true);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
