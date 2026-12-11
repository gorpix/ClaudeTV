/*
 * Online subtitles for movies and episodes (like Plex's subtitle search).
 *
 *  - Providers: OpenSubtitles.com REST API (free API key; downloads per day are limited,
 *    more when you also enter an OpenSubtitles username/password). More providers can be added
 *    to PROVIDERS with the same { search(ctx), fetch(result) } shape.
 *  - Search uses the IMDb ID from the ratings match when there is one (much more accurate),
 *    otherwise the cleaned title + year.
 *  - Subtitles are drawn by the app as an overlay synced to the player clock, so they work the
 *    same on the TV and in a PC browser, and timing can be nudged with Yellow/Blue.
 *  - The chosen subtitle is cached per title (last 8), so it comes back automatically.
 */
(function () {
  var $ = App.$;
  var UA = 'TVIPTV v1.0';

  /* ------------------------------------------------------------------ parsing */
  function toSec(h, m, s, ms) { return (+h) * 3600 + (+m) * 60 + (+s) + (+ms) / 1000; }
  var TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;

  /* SRT and WebVTT -> [{s, e, t}] sorted by start time (seconds). */
  function parse(text) {
    var blocks = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
    var cues = [];
    blocks.forEach(function (b) {
      var lines = b.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var m = TIME.exec(lines[i]);
        if (!m) continue;
        var ms1 = (m[4] + '00').slice(0, 3), ms2 = (m[8] + '00').slice(0, 3);
        var txt = lines.slice(i + 1).join('\n')
          .replace(/\{\\[^}]*\}/g, '')                 // ASS-style {\an8}
          .replace(/<(?!\/?[ibu]>)[^>]+>/gi, '')        // keep only <i> <b> <u>
          .trim();
        if (txt) cues.push({ s: toSec(m[1] || 0, m[2], m[3], ms1), e: toSec(m[5] || 0, m[6], m[7], ms2), t: txt });
        break;
      }
    });
    cues.sort(function (a, b) { return a.s - b.s; });
    return cues;
  }

  /* Old subtitles are often not UTF-8. Try UTF-8 strictly, then the usual legacy code page. */
  var CODEPAGE = {
    sl: 'windows-1250', hr: 'windows-1250', bs: 'windows-1250', sr: 'windows-1250', cs: 'windows-1250', sk: 'windows-1250',
    pl: 'windows-1250', hu: 'windows-1250', ro: 'windows-1250',
    ru: 'windows-1251', uk: 'windows-1251', bg: 'windows-1251', mk: 'windows-1251',
    el: 'windows-1253', tr: 'windows-1254', he: 'windows-1255', ar: 'windows-1256', fa: 'windows-1256',
    et: 'windows-1257', lv: 'windows-1257', lt: 'windows-1257', vi: 'windows-1258'
  };
  function decode(buf, lang) {
    var u8 = new Uint8Array(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* not UTF-8 */ }
    var cp = CODEPAGE[(lang || '').slice(0, 2).toLowerCase()] || 'windows-1252';
    try { return new TextDecoder(cp).decode(u8); } catch (e) { return new TextDecoder('windows-1252').decode(u8); }
  }

  /* ------------------------------------------------------------------ OpenSubtitles */
  var osAuth = null; // { token, base }

  function osBase() {
    var s = App.Store.settings();
    if (osAuth && osAuth.base) return osAuth.base;
    return s.osBase || 'https://api.opensubtitles.com/api/v1';
  }
  function osHeaders(json) {
    var h = { 'Api-Key': App.Store.settings().osKey.trim(), 'Accept': 'application/json', 'X-User-Agent': UA };
    if (json) h['Content-Type'] = 'application/json';
    if (osAuth && osAuth.token) h['Authorization'] = 'Bearer ' + osAuth.token;
    return h;
  }
  function osError(err) {
    var msg = err.body && (err.body.message || (err.body.errors && err.body.errors.join(', ')));
    if (err.status === 401 || err.status === 403) msg = msg || 'API key rejected';
    var e = new Error('OpenSubtitles: ' + (msg || err.message));
    e.status = err.status;
    return e;
  }

  function osLogin() {
    var s = App.Store.settings();
    if (osAuth || !s.osUser || !s.osPass) return Promise.resolve();
    var base = s.osBase || 'https://api.opensubtitles.com/api/v1';
    return App.request('POST', base + '/login', {
      type: 'json', headers: osHeaders(true), body: JSON.stringify({ username: s.osUser.trim(), password: s.osPass })
    }).then(function (r) {
      // VIP accounts get a different API host back.
      osAuth = { token: r.token, base: r.base_url && !s.osBase ? 'https://' + r.base_url + '/api/v1' : base };
    }).catch(function (err) {
      osAuth = { token: null, base: base };   // keep working anonymously
      App.OSD.toast('OpenSubtitles login failed, continuing without it: ' + osError(err).message, true);
    });
  }

  var OpenSubtitles = {
    name: 'OpenSubtitles',
    enabled: function () { return !!App.Store.settings().osKey.trim(); },

    search: function (ctx, langs) {
      // The API wants parameters in alphabetical order and IMDb ids without "tt"/leading zeros.
      var p = {};
      var num = function (id) { return String(parseInt(String(id).replace(/^tt/i, ''), 10)); };
      if (ctx.type === 'episode') {
        if (ctx.parentImdbId) p.parent_imdb_id = num(ctx.parentImdbId); else p.query = ctx.title.toLowerCase();
        p.season_number = ctx.season; p.episode_number = ctx.episode; p.type = 'episode';
      } else {
        if (ctx.imdbId) p.imdb_id = num(ctx.imdbId); else { p.query = ctx.title.toLowerCase(); if (ctx.year) p.year = ctx.year; }
        p.type = 'movie';
      }
      p.languages = langs.slice().sort().join(',');
      p.order_by = 'download_count';
      var qs = Object.keys(p).sort().map(function (k) { return k + '=' + encodeURIComponent(p[k]); }).join('&');
      return osLogin().then(function () {
        return App.request('GET', osBase() + '/subtitles?' + qs, { type: 'json', headers: osHeaders(false), timeout: 20000 });
      }).catch(function (err) { throw osError(err); }).then(function (r) {
        var out = [];
        (r.data || []).forEach(function (d) {
          var a = d.attributes || {}, f = (a.files || [])[0];
          if (!f) return;
          out.push({
            provider: 'OpenSubtitles', id: 'os:' + f.file_id, fileId: f.file_id,
            lang: a.language || '', label: a.release || f.file_name || ('Subtitle ' + f.file_id),
            downloads: a.download_count || 0, hi: !!a.hearing_impaired, trusted: !!a.from_trusted,
            machine: !!(a.ai_translated || a.machine_translated)
          });
        });
        return out;
      });
    },

    fetch: function (res) {
      return osLogin().then(function () {
        return App.request('POST', osBase() + '/download', {
          type: 'json', headers: osHeaders(true), body: JSON.stringify({ file_id: res.fileId, sub_format: 'srt' })
        });
      }).catch(function (err) { throw osError(err); }).then(function (r) {
        if (!r.link) throw new Error('OpenSubtitles: ' + (r.message || 'no download link'));
        if (typeof r.remaining === 'number') OpenSubtitles.remaining = r.remaining;
        return App.http(r.link, 'arraybuffer', 30000);
      });
    }
  };

  var PROVIDERS = [OpenSubtitles];

  /* ------------------------------------------------------------------ cache */
  function cacheGet(key) { return App.Store.get('subcache', {})[key] || null; }
  function cachePut(key, entry) {
    var c = App.Store.get('subcache', {});
    entry.at = Date.now();
    c[key] = entry;
    var keys = Object.keys(c).sort(function (a, b) { return c[b].at - c[a].at; });
    keys.slice(8).forEach(function (k) { delete c[k]; });
    if (!App.Store.set('subcache', c)) { // localStorage full: keep only this one
      var one = {}; one[key] = entry; App.Store.set('subcache', one);
    }
  }
  function cacheDrop(key) { var c = App.Store.get('subcache', {}); delete c[key]; App.Store.set('subcache', c); }

  /* ------------------------------------------------------------------ overlay renderer */
  var cues = [], label = '', offset = 0, timer = null, lastIdx = -2, mediaKey = null;

  function find(t) {
    var lo = 0, hi = cues.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cues[mid].e < t) lo = mid + 1;
      else if (cues[mid].s > t) hi = mid - 1;
      else return mid;
    }
    return -1;
  }
  function render() {
    var t = App.Player.time() + offset;
    var i = find(t);
    if (i === lastIdx) return;
    lastIdx = i;
    var el = $('#subs');
    if (i < 0) { el.innerHTML = ''; return; }
    var safe = App.esc(cues[i].t).replace(/&lt;(\/?[ibu])&gt;/gi, '<$1>').replace(/\n/g, '<br>');
    el.innerHTML = '<span>' + safe + '</span>';
  }

  function langs() {
    var l = (App.Store.settings().subLangs || 'en').toLowerCase().split(/[\s,]+/).filter(Boolean);
    return l.length ? l : ['en'];
  }

  App.Subs = {
    parse: parse, decode: decode, providers: PROVIDERS,

    enabled: function () { return PROVIDERS.some(function (p) { return p.enabled(); }); },
    active: function () { return cues.length ? label : ''; },
    offset: function () { return offset; },

    /* Search every enabled provider; preferred languages first, then trusted, then most downloaded. */
    search: function (ctx) {
      var want = langs();
      var ps = PROVIDERS.filter(function (p) { return p.enabled(); });
      var errors = [];
      return Promise.all(ps.map(function (p) {
        return p.search(ctx, want).catch(function (e) { errors.push(e.message); return []; });
      })).then(function (lists) {
        var all = [].concat.apply([], lists);
        var rank = function (r) { var i = want.indexOf(r.lang.slice(0, 2).toLowerCase()); return i < 0 ? 99 : i; };
        all.sort(function (a, b) {
          return rank(a) - rank(b) || (b.trusted - a.trusted) || (a.machine - b.machine) || (b.downloads - a.downloads);
        });
        return { results: all.slice(0, 60), errors: errors };
      });
    },

    /* Download, decode, parse, show, and remember for this title. */
    choose: function (res, key) {
      var p = PROVIDERS.filter(function (x) { return x.name === res.provider; })[0];
      return p.fetch(res).then(function (buf) {
        var text = decode(buf, res.lang);
        var parsed = parse(text);
        if (!parsed.length) throw new Error('That subtitle file was empty or not SRT/VTT');
        var lbl = langName(res.lang) + ' · ' + res.provider;
        App.Subs.attach(parsed, lbl, key, 0);
        if (key) cachePut(key, { label: lbl, text: text, offset: 0 });
        return lbl;
      });
    },

    /* Called when playback starts: bring back the subtitle chosen last time for this title. */
    restore: function (key) {
      var c = key && cacheGet(key);
      if (!c) return false;
      App.Subs.attach(parse(c.text), c.label, key, c.offset || 0);
      return true;
    },

    attach: function (list, lbl, key, off) {
      cues = list; label = lbl; offset = off || 0; lastIdx = -2; mediaKey = key || null;
      $('#subs').className = 'size-' + (App.Store.settings().subSize || 'medium');
      clearInterval(timer);
      timer = setInterval(render, 150);
      render();
    },

    off: function (forget) {
      if (forget && mediaKey) cacheDrop(mediaKey);
      App.Subs.detach();
    },
    detach: function () {
      clearInterval(timer); timer = null;
      cues = []; label = ''; lastIdx = -2; mediaKey = null;
      $('#subs').innerHTML = '';
    },

    nudge: function (delta) {
      offset = Math.round((offset + delta) * 100) / 100;
      lastIdx = -2; render();
      if (mediaKey) { var c = cacheGet(mediaKey); if (c) { c.offset = offset; cachePut(mediaKey, c); } }
      return offset;
    }
  };

  var NAMES = { en: 'English', sl: 'Slovenian', hr: 'Croatian', sr: 'Serbian', bs: 'Bosnian', de: 'German', fr: 'French',
    es: 'Spanish', it: 'Italian', pt: 'Portuguese', 'pt-br': 'Portuguese (BR)', nl: 'Dutch', pl: 'Polish', cs: 'Czech',
    sk: 'Slovak', hu: 'Hungarian', ro: 'Romanian', ru: 'Russian', uk: 'Ukrainian', bg: 'Bulgarian', mk: 'Macedonian',
    el: 'Greek', tr: 'Turkish', ar: 'Arabic', he: 'Hebrew', fa: 'Persian', sv: 'Swedish', no: 'Norwegian', da: 'Danish',
    fi: 'Finnish', et: 'Estonian', lv: 'Latvian', lt: 'Lithuanian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', vi: 'Vietnamese' };
  function langName(code) { code = (code || '').toLowerCase(); return NAMES[code] || NAMES[code.slice(0, 2)] || code.toUpperCase(); }
  App.Subs.langName = langName;
})();
