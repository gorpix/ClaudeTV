/*
 * Now/next guide data from two possible sources:
 *  - XMLTV file (M3U url-tvg header, or the EPG URL setting). Parsed with regexes in slices,
 *    keeping only playlist channels and a now-2h..now+14h window, because a DOM parse of a
 *    50-100 MB guide would exhaust the TV's memory.
 *  - Xtream get_short_epg, fetched per channel on demand and cached for a few minutes.
 */
(function () {
  var progs = {};        // xmltv channel id (lowercase) -> [{s,e,t,d}] sorted
  var chKey = {};        // our channel.id -> xmltv id (lowercase)
  var shortCache = {};   // streamId -> {at, list}
  var status = 'No guide';
  var listeners = [];
  var offsetMs = 0;
  var reloadTimer = null;

  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unxml(s) {
    if (s.indexOf('<![CDATA[') >= 0) s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, function (m, e) {
      if (e.charAt(0) === '#') {
        var n = e.charAt(1).toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isNaN(n) ? m : String.fromCharCode(n);
      }
      return ENT[e.toLowerCase()] || m;
    }).trim();
  }

  /* "20240101203000 +0100" -> ms since epoch */
  function xmltvTime(s) {
    var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s || '');
    if (!m) return 0;
    var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7]) {
      var sign = m[7].charAt(0) === '-' ? -1 : 1;
      t -= sign * (parseInt(m[7].slice(1, 3), 10) * 60 + parseInt(m[7].slice(3, 5), 10)) * 60000;
    }
    return t;
  }

  function attr(src, name) {
    var m = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"').exec(src);
    return m ? m[1] : '';
  }

  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  function parseXmltv(text, channels) {
    // Which xmltv ids do we need? By tvg-id first, then by display-name for channels without one.
    var wantId = {}, wantName = {};
    channels.forEach(function (c) {
      if (c.epgId) wantId[c.epgId.toLowerCase()] = true;
      else if (c.epgName) wantName[c.epgName.toLowerCase()] = c;
    });

    var nameToId = {};
    if (Object.keys(wantName).length) {
      var cre = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/g, cm;
      while ((cm = cre.exec(text))) {
        var id = attr(cm[1], 'id').toLowerCase();
        var dre = /<display-name[^>]*>([\s\S]*?)<\/display-name>/g, dm;
        while ((dm = dre.exec(cm[2]))) {
          var nm = unxml(dm[1]).toLowerCase();
          if (wantName[nm] && !nameToId[nm]) { nameToId[nm] = id; wantId[id] = true; }
        }
      }
    }
    var keys = {};
    channels.forEach(function (c) {
      var k = c.epgId ? c.epgId.toLowerCase() : nameToId[(c.epgName || '').toLowerCase()];
      if (k) keys[c.id] = k;
    });

    var now = Date.now(), from = now - 2 * 3600000, to = now + 14 * 3600000;
    var out = {};
    var re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
    var count = 0;

    return new Promise(function (resolve) {
      (function slice() {
        var m, n = 0;
        while (n++ < 1500 && (m = re.exec(text))) {
          var ch = attr(m[1], 'channel').toLowerCase();
          if (!wantId[ch]) continue;
          var s = xmltvTime(attr(m[1], 'start')) + offsetMs;
          var e = xmltvTime(attr(m[1], 'stop')) + offsetMs;
          if (!s || e < from || s > to) continue;
          var tm = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2]);
          var dm = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2]);
          (out[ch] = out[ch] || []).push({ s: s, e: e || s + 1800000, t: tm ? unxml(tm[1]) : '', d: dm ? unxml(dm[1]) : '' });
          count++;
        }
        if (m) { setTimeout(slice, 0); return; }
        Object.keys(out).forEach(function (k) { out[k].sort(function (a, b) { return a.s - b.s; }); });
        resolve({ progs: out, keys: keys, count: count });
      })();
    });
  }

  /* ---- Free channels: one guide file per country (iptv-epg.org), loaded only when needed ----
   * A country file is 20-70 MB, so it is read as a stream: each finished <programme> is checked and
   * thrown away unless it belongs to one of our channels. Only the kept part (a few KB) is stored,
   * in localStorage, so the TV downloads each country at most every 12 hours. */
  var free = {};          // src -> { state: 'loading'|'done'|'failed', progs: {id: [..]}, err, at, until }
  var freeWant = {};      // src -> { guide id (lowercase): true }
  var freeBase = '';      // e.g. https://iptv-epg.org/files/epg-{src}.xml
  var freeSrc = {};       // other guides by key: { 'plu-us': 'https://i.mjh.nz/PlutoTV/us.xml' }
  var freeShift = {};     // minutes to add to a guide's times (epg.pw labels local times as UTC; measured on the PC)
  var freeQueue = [], freeBusy = false, freeWaiters = {};
  var testBase = /[?&]epgbase=([^&]+)/.exec(location.search);

  function freeOn() { return !!(freeBase || Object.keys(freeSrc).length) && App.Store.settings().freeGuide !== 'off'; }
  function srcUrl(src) { return freeSrc[src] || freeBase.replace('{src}', src); }
  function srcLabel(src) {
    if (src === 'pw-us') return 'US, a large file: first time can take a few minutes';
    var m = /^(plu|sam|pw)-(\w+)$/.exec(src);
    if (!m) return src.toUpperCase();
    return (m[1] === 'plu' ? 'Pluto TV ' : m[1] === 'sam' ? 'Samsung TV Plus ' : '') + m[2].toUpperCase();
  }
  function freeRef(ch) {
    var i = ch.freeEpg ? ch.freeEpg.indexOf(':') : -1;
    return i > 0 ? { src: ch.freeEpg.slice(0, i), id: ch.freeEpg.slice(i + 1).toLowerCase() } : null;
  }

  function freeCached(src) {
    var c = App.Store.get('epgsrc:' + src, null), now = Date.now();
    if (!c || !c.progs || now - c.at > 9 * 3600000 || c.until - now < 3 * 3600000) return null;
    return c;
  }

  /* Hands decoded text to onText piece by piece. fetch() streams on the TV's Chrome 63; XHR is the fallback. */
  function streamText(url, onText) {
    function viaXhr() { return App.http(url, 'text', 240000).then(function (t) { onText(t); }); }
    if (!window.fetch || !window.TextDecoder) return viaXhr();
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (!r.body || !r.body.getReader) return r.text().then(function (t) { onText(t); });
      var rd = r.body.getReader(), dec = new TextDecoder('utf-8');
      return (function pump() {
        return rd.read().then(function (x) {
          if (x.done) { onText(dec.decode()); return; }
          onText(dec.decode(x.value, { stream: true }));
          return pump();
        });
      })();
    }, function () { return viaXhr(); });   // a network-level refusal of fetch: try XHR once
  }

  /* localStorage holds ~5 MB (characters) on the TV. The guide cache stays under GUIDE_BUDGET so settings,
     favourites and ratings always have room: drop the oldest stored countries first, then store. */
  var GUIDE_BUDGET = 3000000;
  function guideUsage(except) {
    var n = 0;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k.indexOf('epgsrc:') >= 0 && k !== except) n += (localStorage.getItem(k) || '').length;
    }
    return n;
  }
  function storeFree(src, rec) {
    var me = 'iptv.epgsrc:' + src, size = JSON.stringify(rec).length;
    if (size > GUIDE_BUDGET) return;                       // too big to cache: keep it in memory only
    while (guideUsage(me) + size > GUIDE_BUDGET) {
      var drop = null, dropAt = Infinity;
      for (var j = 0; j < localStorage.length; j++) {
        var kk = localStorage.key(j);
        if (kk.indexOf('epgsrc:') < 0 || kk === me) continue;
        var a = 0;
        try { a = JSON.parse(localStorage.getItem(kk)).at || 0; } catch (e3) {}
        if (a < dropAt) { dropAt = a; drop = kk; }
      }
      if (!drop) break;
      localStorage.removeItem(drop);
    }
    for (var tries = 0; tries < 6; tries++) {
      if (App.Store.set('epgsrc:' + src, rec)) return;   // false = storage full
      var oldest = null, oldAt = Infinity;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf('epgsrc:') < 0 || k.slice(-src.length - 7) === 'epgsrc:' + src) continue;
        try { var at = JSON.parse(localStorage.getItem(k)).at; if (at < oldAt) { oldAt = at; oldest = k; } } catch (e2) { oldest = k; break; }
      }
      if (!oldest) return;           // nothing left to drop: keep this one in memory only
      localStorage.removeItem(oldest);
    }
  }

  /* Long descriptions: cut at the last word break before n characters. */
  function clip(s, n) {
    if (s.length <= n) return s;
    s = s.slice(0, n);
    var sp = s.lastIndexOf(' ');
    return (sp > n * 0.7 ? s.slice(0, sp) : s).replace(/[\s,;:.\-–]+$/, '') + '…';
  }
  function loadFree(src) {
    var want = freeWant[src] || {};
    var now = Date.now(), from = now - 3600000, until = now + 12 * 3600000;   // ~12 h keeps storage small
    var out = {}, buf = '', count = 0, shift = offsetMs + (freeShift[src] || 0);
    function take(el) {
      var tagEnd = el.indexOf('>');
      var head = el.slice(0, tagEnd);
      var ch = attr(head, 'channel').toLowerCase();
      if (!want[ch]) return;
      var st = xmltvTime(attr(head, 'start')) + shift, en = xmltvTime(attr(head, 'stop')) + shift;
      if (!st || en < from || st > until) return;
      var tm = /<title[^>]*>([\s\S]*?)<\/title>/.exec(el), dm = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(el);
      var d = dm ? unxml(dm[1]) : '';
      (out[ch] = out[ch] || []).push({ s: st, e: en || st + 1800000, t: tm ? unxml(tm[1]) : '', d: clip(d, 420) });
      count++;
    }
    var url = testBase && !freeSrc[src] ? decodeURIComponent(testBase[1]).replace('{src}', src) : srcUrl(src);
    return streamText(url, function (text) {
      buf += text;
      var pos = 0;
      for (;;) {
        var a = buf.indexOf('<programme', pos);
        if (a < 0) { pos = Math.max(pos, buf.length - 12); break; }
        var b = buf.indexOf('</programme>', a);
        if (b < 0) { pos = a; break; }
        take(buf.slice(a, b));
        pos = b + 12;
      }
      buf = buf.slice(pos);
    }).then(function () {
      Object.keys(out).forEach(function (k) { out[k].sort(function (x, y) { return x.s - y.s; }); });
      var rec = { at: now, until: until, progs: out };
      storeFree(src, rec);
      return { state: 'done', progs: out, count: count, at: now, until: until };
    });
  }

  function pumpFree() {
    if (freeBusy || !freeQueue.length) return;
    var src = freeQueue.shift();
    freeBusy = true;
    loadFree(src).then(function (r) { free[src] = r; }, function (err) {
      free[src] = { state: 'failed', err: err.message, at: Date.now() };
    }).then(function () {
      freeBusy = false;
      (freeWaiters[src] || []).forEach(function (fn) { fn(); });
      delete freeWaiters[src];
      notify();
      pumpFree();
    });
  }

  /* Make sure a country's guide is loaded or on its way. Newest request first; at most 3 waiting. */
  function wantFree(src) {
    var f = free[src];
    if (f && (f.state === 'done' || f.state === 'loading')) return;
    if (f && f.state === 'failed' && Date.now() - f.at < 15 * 60000) return;
    var c = freeCached(src);
    if (c) { free[src] = { state: 'done', progs: c.progs, at: c.at, until: c.until }; notify(); return; }
    free[src] = { state: 'loading' };
    var i = freeQueue.indexOf(src);
    if (i >= 0) freeQueue.splice(i, 1);
    freeQueue.unshift(src);
    while (freeQueue.length > 3) { var old = freeQueue.pop(); delete free[old]; }
    notify();
    pumpFree();
  }

  function freeGet(ch, now) {
    var r = freeRef(ch);
    if (!r || !freeOn()) return null;
    var f = free[r.src];
    if (!f) {
      // Not loaded this session: a stored copy is cheap to use without a request (checked once).
      var c = freeCached(r.src);
      f = free[r.src] = c ? { state: 'done', progs: c.progs, at: c.at, until: c.until } : { state: '' };
    }
    if (!f.progs) return null;
    return pick(f.progs[r.id], now);
  }

  function pick(list, now) {
    if (!list || !list.length) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].e > now && list[i].s <= now) return { now: list[i], next: list[i + 1] || null };
      if (list[i].s > now) return { now: null, next: list[i] };
    }
    return null;
  }

  App.EPG = {
    onUpdate: function (fn) { listeners.push(fn); },
    status: function () { return status; },

    /* What to say for a channel that has no programme showing. */
    statusFor: function (ch) {
      var r = !chKey[ch.id] && freeRef(ch);
      if (!r) return ch.free ? 'No guide for this channel' : status;
      if (!freeOn()) return 'Free channel guide is off (Settings)';
      var f = free[r.src];
      if (!f || f.state === 'loading') return 'Loading guide (' + srcLabel(r.src) + ')…';
      if (f.state === 'failed') return 'Guide failed: ' + f.err;
      return 'Nothing listed right now';
    },

    /* Start loading a guide for this channel list (non-blocking). */
    init: function (channels, settings, playlistEpgUrl, freeInfo) {
      progs = {}; chKey = {}; shortCache = {};
      freeBase = (freeInfo && freeInfo.base) || '';
      freeSrc = {}; freeShift = {};
      ((freeInfo && freeInfo.src) || '').split(';').forEach(function (kv) {
        var i = kv.indexOf('=');
        if (i <= 0) return;
        var key = kv.slice(0, i).trim(), val = kv.slice(i + 1).trim();
        var sh = /@(-?\d+)$/.exec(val);           // "url@-480": times run 8 h late
        if (sh) { freeShift[key] = +sh[1] * 60000; val = val.slice(0, sh.index); }
        freeSrc[key] = val;
      });
      freeWant = {};
      channels.forEach(function (c) { var r = freeRef(c); if (r) (freeWant[r.src] = freeWant[r.src] || {})[r.id] = true; });
      offsetMs = (parseInt(settings.epgOffsetMin, 10) || 0) * 60000;
      clearTimeout(reloadTimer);
      var url = (settings.epgUrl || '').trim() || playlistEpgUrl || '';
      if (!url) {
        status = settings.source === 'xtream' ? 'Provider guide (per channel)' : 'No guide URL';
        notify();
        return;
      }
      if (/\.gz(\?|$)/i.test(url)) {
        status = 'Guide is gzipped (.gz); the TV cannot unpack it. Use a plain .xml URL.';
        notify();
        return;
      }
      status = 'Loading guide…';
      notify();
      App.http(url, 'text', 180000).then(function (text) {
        status = 'Parsing guide…';
        notify();
        return parseXmltv(text, channels);
      }).then(function (r) {
        progs = r.progs; chKey = r.keys;
        status = 'Guide: ' + Object.keys(r.keys).length + ' channels, ' + r.count + ' programmes';
        notify();
        // Refresh every 6 hours so the window keeps moving.
        reloadTimer = setTimeout(function () { App.EPG.init(channels, settings, playlistEpgUrl, freeInfo); }, 6 * 3600000);
      }).catch(function (err) {
        status = 'Guide failed: ' + err.message;
        notify();
      });
    },

    /* Synchronous: XMLTV data or a cached short EPG. */
    get: function (ch) {
      var now = Date.now();
      var k = chKey[ch.id];
      if (k) return pick(progs[k], now);
      if (ch.freeEpg) return freeGet(ch, now);
      var c = ch.streamId != null && shortCache[ch.streamId];
      return c ? pick(c.list, now) : null;
    },

    /* Synchronous: the channel's whole programme list [{s,e,t,d}] (what's loaded so far), for the guide grid. */
    list: function (ch) {
      var k = chKey[ch.id];
      if (k) return progs[k] || [];
      if (ch.freeEpg) {
        if (!freeOn()) return [];
        freeGet(ch, Date.now());                     // picks up a stored copy if this source isn't loaded yet
        var r = freeRef(ch), f = r && free[r.src];
        return f && f.progs && f.progs[r.id] || [];
      }
      var c = ch.streamId != null && shortCache[ch.streamId];
      return c ? c.list : [];
    },

    /* Async: fetches the Xtream short EPG when XMLTV doesn't cover this channel. */
    fetch: function (ch) {
      var have = App.EPG.get(ch);
      var fr = !chKey[ch.id] && freeRef(ch);
      if (fr && freeOn()) {
        if (have || (free[fr.src] && free[fr.src].state !== 'loading' && free[fr.src].state)) {
          if (!have) wantFree(fr.src);   // a failed load is retried after 15 minutes
          return Promise.resolve(App.EPG.get(ch));
        }
        return new Promise(function (resolve) {
          (freeWaiters[fr.src] = freeWaiters[fr.src] || []).push(function () { resolve(App.EPG.get(ch)); });
          wantFree(fr.src);
          if (free[fr.src] && free[fr.src].state !== 'loading') {   // answered from the stored copy
            freeWaiters[fr.src] = []; resolve(App.EPG.get(ch));
          }
        });
      }
      if (have || chKey[ch.id] || ch.streamId == null || App.Store.settings().source !== 'xtream') return Promise.resolve(have);
      var c = shortCache[ch.streamId];
      if (c && Date.now() - c.at < 5 * 60000) return Promise.resolve(pick(c.list, Date.now()));
      return App.Xtream.shortEpg(ch.streamId).then(function (list) {
        shortCache[ch.streamId] = { at: Date.now(), list: list };
        return pick(list, Date.now());
      }).catch(function () { return null; });
    },

    progress: function (p) {
      if (!p) return 0;
      return Math.max(0, Math.min(1, (Date.now() - p.s) / (p.e - p.s)));
    }
  };
})();
