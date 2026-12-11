/* Everything the app remembers between launches, kept in localStorage (a few MB on the TV). */
(function () {
  var P = 'iptv.';

  function get(key, fallback) {
    try {
      var v = localStorage.getItem(P + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  /* Guide data is only a cache (it can be downloaded again); everything else is the user's. */
  function dropOldestGuide() {
    var oldest = null, oldAt = Infinity;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k.indexOf(P + 'epgsrc:') !== 0) continue;
      var at = 0;
      try { at = JSON.parse(localStorage.getItem(k)).at || 0; } catch (e) {}
      if (at < oldAt) { oldAt = at; oldest = k; }
    }
    if (oldest) localStorage.removeItem(oldest);
    return !!oldest;
  }
  function set(key, val) {
    var s = JSON.stringify(val);
    for (;;) {
      try { localStorage.setItem(P + key, s); return true; }
      catch (e) {                    // storage full: settings, favourites etc. push old guide data out
        if (key.indexOf('epgsrc:') === 0 || !dropOldestGuide()) return false;
      }
    }
  }

  var BLANK = { source: 'm3u', m3uUrl: '', xtServer: '', xtUser: '', xtPass: '', xtFormat: 'ts', epgUrl: '', epgOffsetMin: 0,
    omdbKey: '', posterRatings: 'on', omdbBase: '',
    subLangs: 'en', osKey: '', osUser: '', osPass: '', subSize: 'medium', osBase: '', freeTv: 'on', audioLangs: 'en', freeGuide: 'on', quality: 'best' };

  App.Store = {
    get: get, set: set,

    defaults: function () {
      return Object.assign({}, BLANK, window.APP_DEFAULTS || {});
    },

    /* Saved settings win over the defaults file. */
    settings: function () {
      if (App.testSettings) return Object.assign({}, BLANK, App.testSettings);
      var saved = get('settings', null);
      return Object.assign(App.Store.defaults(), saved || {});
    },
    saveSettings: function (s) { set('settings', s); },
    resetSettings: function () { try { localStorage.removeItem(P + 'settings'); } catch (e) {} },

    isConfigured: function (s) {
      s = s || App.Store.settings();
      return s.source === 'xtream' ? !!(s.xtServer && s.xtUser && s.xtPass) : !!s.m3uUrl;
    },

    /* ---- favorites: map of channel.id -> true ---- */
    _fav: null,
    favs: function () {
      if (!App.Store._fav) App.Store._fav = get('favs', {});
      return App.Store._fav;
    },
    isFav: function (id) { return !!App.Store.favs()[id]; },
    toggleFav: function (id) {
      var f = App.Store.favs();
      if (f[id]) delete f[id]; else f[id] = Date.now();
      set('favs', f);
      return !!f[id];
    },

    /* ---- VOD resume positions: key -> {pos, dur, t, item} ---- */
    resume: function (key) { return get('resume', {})[key] || null; },
    allResume: function () { return get('resume', {}); },
    saveResume: function (key, pos, dur, item) {
      var r = get('resume', {});
      // Near the end counts as finished.
      if (!dur || pos > dur - 60 || pos < 30) delete r[key];
      else r[key] = { pos: pos, dur: dur, t: Date.now(), item: item };
      // Keep the newest 150 only.
      var keys = Object.keys(r);
      if (keys.length > 150) {
        keys.sort(function (a, b) { return r[a].t - r[b].t; });
        keys.slice(0, keys.length - 150).forEach(function (k) { delete r[k]; });
      }
      set('resume', r);
    }
  };
})();
