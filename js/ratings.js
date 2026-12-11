/*
 * IMDb / Rotten Tomatoes / Metacritic ratings via OMDb (https://www.omdbapi.com, free key: 1,000 lookups/day).
 *
 * Matching: IPTV names look like "EN - The Matrix (1999) [4K]" or "|UK| Dune Part Two 2024 MULTI".
 * clean() reduces that to { title: "The Matrix", year: "1999" }. A result is only accepted when its
 * year is within 1 of ours, so "Dune (2021)" never picks up "Dune (1984)".
 * Results are cached in localStorage for 30 days (misses for 7) to save quota.
 */
(function () {
  var TTL = 30 * 86400000, MISS_TTL = 7 * 86400000, MAX = 3000;
  var cache = null, inflight = {}, saveTimer = null;

  var QUALITY = /\b(4k|uhd|fhd|hd|sd|hq|hevc|h\.?26[45]|x26[45]|10bit|hdr10?\+?|dolby\s?vision|dv|1080p|720p|2160p|480p|multi|multisub|sub(bed|s)?|dub(bed)?|vostfr|vf|vo|cam|ts|webrip|web-?dl|bluray|brrip|dvdrip|imax|extended|remastered|uncut|director'?s cut)\b/gi;
  var PREFIX = /^\s*(?:[|\[(]?\s*(?:[a-z]{2,3}|4k|vod|movie|netflix|nf|amzn|hbo|dsnp|atvp)\s*[|\])]\s*|(?:[a-z]{2,3}|4k)\s*[-:|]\s+|(?:4k|uhd|fhd|hd)\s*[-:|]\s*)+/i;

  function clean(name) {
    var s = String(name || '');
    if (s.indexOf(' ') < 0) s = s.replace(/[._]+/g, ' ');   // scene style: The.Dark.Knight.2008.1080p
    s = s.replace(PREFIX, '');
    var year = '';
    var ym = /[(\[]\s*((?:19|20)\d{2})\s*[)\]]/.exec(s) || /(?:^|\s|-)((?:19|20)\d{2})(?:\s|$|[^\d])(?!.*(?:19|20)\d{2})/.exec(s);
    if (ym) { year = ym[1]; s = s.replace(ym[0], ' '); }
    s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ');
    s = s.replace(QUALITY, ' ');
    s = s.replace(/_+/g, ' ').replace(/\s+[-:|]+\s*$/, '').replace(/^\s*[-:|]+\s*/, '').replace(/\s+/g, ' ').trim();
    return { title: s, year: year };
  }

  function load() {
    if (!cache) cache = App.Store.get('ratings', {});
    return cache;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var c = load(), keys = Object.keys(c);
      if (keys.length > MAX) {
        keys.sort(function (a, b) { return c[a].at - c[b].at; });
        keys.slice(0, keys.length - MAX).forEach(function (k) { delete c[k]; });
      }
      App.Store.set('ratings', c);
    }, 500);
  }

  function idKey(item) { return 'id:' + item.kind + ':' + item.id; }
  function titleKey(kind, q) { return 't:' + kind + ':' + q.title.toLowerCase() + ':' + (q.year || ''); }

  function fresh(e) { return e && (Date.now() - e.at) < (e.r ? TTL : MISS_TTL); }

  function parse(j) {
    if (!j || j.Response !== 'True') return null;
    var r = { imdb: '', votes: '', imdbId: j.imdbID || '', rt: null, mc: null, title: j.Title || '', year: (j.Year || '').slice(0, 4) };
    if (j.imdbRating && j.imdbRating !== 'N/A') r.imdb = j.imdbRating;
    if (j.imdbVotes && j.imdbVotes !== 'N/A') r.votes = j.imdbVotes;
    (j.Ratings || []).forEach(function (x) {
      if (x.Source === 'Rotten Tomatoes') r.rt = parseInt(x.Value, 10);
      if (x.Source === 'Metacritic') r.mc = parseInt(x.Value, 10);
    });
    if (r.mc == null && j.Metascore && j.Metascore !== 'N/A') r.mc = parseInt(j.Metascore, 10);
    // Extra details for the TV guide's info card (kept short: the cache lives in localStorage).
    var na = function (v) { return v && v !== 'N/A' ? String(v) : ''; };
    r.plot = sentences(na(j.Plot), 600); r.poster = na(j.Poster); r.genre = na(j.Genre);
    r.type = na(j.Type); r.runtime = na(j.Runtime); r.actors = na(j.Actors).split(', ').slice(0, 3).join(', ');
    return r;
  }

  /* Whole sentences up to n characters (full OMDb plots can run long). */
  function sentences(s, n) {
    if (s.length <= n) return s;
    var cut = s.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return end > n * 0.4 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
  }

  function cfg() {
    var s = App.Store.settings();
    return { key: (s.omdbKey || '').trim(), base: s.omdbBase || 'https://www.omdbapi.com/' };
  }

  var TOMATO = '<svg viewBox="0 0 24 24"><path fill="#fa320a" d="M12 6.2c5.4 0 9.6 3.6 9.6 8.5 0 4.8-4.2 8.3-9.6 8.3S2.4 19.5 2.4 14.7c0-4.9 4.2-8.5 9.6-8.5z"/>' +
    '<path fill="#ff7b5c" d="M6.3 12.2c.9-1.6 2.6-2.6 4.4-2.8-.3.6-1 1-1.8 1.4-.9.4-1.8.9-2.6 1.4z"/>' +
    '<path fill="#00912d" d="M12 8.4C10 8.4 7.5 7.6 6.4 6.2c1.9-.5 3.7-.2 5 .9-.2-1.6-1-2.9-2.3-3.6l1.2-.8c1 .6 1.6 1.5 1.9 2.5.5-1.2 1.6-2 3-2.2-.3 1.2-1.1 2.2-2.2 2.8 1.6-.6 3.3-.6 4.9.2C16.8 7.6 14.2 8.4 12 8.4z"/></svg>';
  var SPLAT = '<svg viewBox="0 0 24 24"><path fill="#0ac855" d="M12 2.6l1.9 4 3.9-2.4-.7 4.5 4.6.4-3.4 3 3.6 2.8-4.6.7 1.2 4.4-4-2.3L12 21.8l-1.5-4.1-4 2.3 1.2-4.4-4.6-.7 3.6-2.8-3.4-3 4.6-.4-.7-4.5 3.9 2.4z"/></svg>';
  var warned = false;
  function omdb(params) {
    var c = cfg();
    var url = c.base + '?apikey=' + encodeURIComponent(c.key) + params;
    function bad(msg) {               // bad key / daily limit: say so once per session, then stay quiet
      var e = new Error(msg);
      e.fatal = true;
      if (!warned) { warned = true; App.OSD.toast(msg, true); }
      throw e;
    }
    return App.http(url, 'json', 15000).then(function (j) {
      if (j && j.Response === 'False' && /invalid api key|limit reached/i.test(j.Error || '')) bad('OMDb: ' + j.Error);
      return j;
    }, function (err) {
      // OMDb answers a bad key with HTTP 401, which App.http rejects before the body is read.
      if (/HTTP 401/.test(err && err.message || '')) bad('OMDb rejected the key. Check it in Settings, or click the activation link in OMDb\'s email.');
      throw err;
    });
  }

  /* Title search with year tolerance: exact year, then no year (accepting +-1). */
  function lookup(kind, q) {
    var type = kind === 'series' ? 'series' : 'movie';
    var base = '&type=' + type + '&t=' + encodeURIComponent(q.title);
    return omdb(base + (q.year ? '&y=' + q.year : '')).then(function (j) {
      var r = parse(j);
      if (r || !q.year) return r;
      return omdb(base).then(function (j2) {
        var r2 = parse(j2);
        if (r2 && r2.year && Math.abs(+r2.year - +q.year) > 1) return null;
        return r2;
      });
    });
  }

  /* TV guide titles: "Film: Inception", "Friends (S03E04)", "Vijesti". Only exact title matches count,
     and news/sport/weather-style programmes are never looked up (they'd match some random film). */
  var SKIP = /\b(news|vijesti|dnevnik|weather|vrijeme|live|uživo|sport|teleshop|shop|tagesschau|journal|novosti|magazin|kviz|quiz)\b/i;
  function normT(t) {
    return String(t || '').toLowerCase().replace(/&/g, ' and ').replace(/^the\s+/, '').replace(/^[a-z]+ [a-z]+['\u2019]s\s+(?=\S)/, '')
      .replace(/[^a-z0-9\u00c0-\u024f]+/g, '');
  }
  /* A 24/7 channel shows one series all day: its name is the show to look up, whatever the episode is called. */
  function showOf(ch) { return ch && /24\/7 · /.test(ch.group || '') ? ch.name : ''; }
  function progKey(title, ch) { var s = showOf(ch); return s ? 'p2:ch:' + normT(s) : 'p2:' + normT(title); }
  function progQueries(title) {
    var t = String(title || '').replace(/\s*\((?:s\d+\s*e\d+|r|hd|\d+\/\d+)\)\s*/gi, ' ').replace(/\bS\d{1,2}\s*E\d{1,3}\b/gi, ' ').trim();
    t = t.replace(/^(film|movie|serija|series|dokumentarac|documentary|premiere|premijera)\s*[:\-]\s*/i, '');
    var out = [], q = clean(t);
    if (q.title && q.title.length > 2) out.push(q);
    var colon = t.split(/\s*[:\-–]\s+/);
    if (colon.length > 1) { var q2 = clean(colon[0]); if (q2.title && q2.title.length > 2) out.push(q2); }
    return out;
  }

  App.Ratings = {
    clean: clean,

    /* Guide programme -> ratings + plot/poster, or null. Cached like everything else here. */
    program: function (title, ch) {
      if (!App.Ratings.enabled()) return Promise.resolve(null);
      var show = showOf(ch);
      if (!show && SKIP.test(title || '')) return Promise.resolve(null);
      var qs = show ? [clean(show)] : progQueries(title);
      if (!qs.length) return Promise.resolve(null);
      var c = load(), key = progKey(title, ch);
      if (fresh(c[key])) return Promise.resolve(c[key].r);
      if (inflight[key]) return inflight[key];
      var i = 0;
      function next() {
        if (i >= qs.length) return Promise.resolve(null);
        var q = qs[i++];
        return omdb('&plot=full&t=' + encodeURIComponent(q.title) + (q.year ? '&y=' + q.year : '')).then(function (j) {
          var r = parse(j);
          return r && normT(r.title) === normT(q.title) ? r : next();
        });
      }
      var p = next().then(function (r) {
        c[key] = { r: r, at: Date.now() }; save(); delete inflight[key]; return r;
      }, function (err) { delete inflight[key]; throw err; });
      inflight[key] = p;
      return p;
    },
    peekProgram: function (title, ch) {
      var e = load()[progKey(title, ch)];
      return fresh(e) ? e.r : undefined;
    },
    enabled: function () { return !!cfg().key; },

    /* Synchronous cache check (for poster badges). undefined = never looked up. */
    peek: function (item) {
      var c = load(), e = c[idKey(item)];
      if (fresh(e)) return e.r;
      e = c[titleKey(item.kind, clean(item.name))];
      return fresh(e) ? e.r : undefined;
    },

    /* hint: { year } from the provider's details page, improves matching. */
    get: function (item, hint) {
      if (!App.Ratings.enabled()) return Promise.resolve(null);
      var c = load(), ik = idKey(item);
      var ov = (App.Store.get('rmatch', {}))[ik];
      if (!ov && fresh(c[ik])) return Promise.resolve(c[ik].r);
      var q = clean(item.name);
      if (!q.year && hint && hint.year) q.year = String(hint.year).slice(0, 4);
      var tk = titleKey(item.kind, q);
      if (!ov && fresh(c[tk])) { c[ik] = c[tk]; return Promise.resolve(c[tk].r); }
      var flightKey = ov ? ik + ':ov' : tk;
      if (inflight[flightKey]) return inflight[flightKey];

      var p;
      if (ov && ov.imdbId) p = omdb('&i=' + encodeURIComponent(ov.imdbId)).then(parse);
      else if (ov) p = lookup(item.kind, { title: ov.title, year: ov.year });
      else p = lookup(item.kind, q);

      p = p.then(function (r) {
        var e = { r: r, at: Date.now() };
        c[ik] = e;
        if (!ov) c[tk] = e;
        save();
        delete inflight[flightKey];
        return r;
      }, function (err) {
        delete inflight[flightKey];
        throw err;
      });
      inflight[flightKey] = p;
      return p;
    },

    /* Plex-style "Fix match": user types a title (optionally with a year) or an IMDb id (tt1234567). */
    fixMatch: function (item, text) {
      var m = App.Store.get('rmatch', {});
      var ik = idKey(item);
      text = (text || '').trim();
      if (!text) delete m[ik];
      else if (/^tt\d{5,}$/i.test(text)) m[ik] = { imdbId: text.toLowerCase() };
      else { var q = clean(text); m[ik] = { title: q.title, year: q.year }; }
      App.Store.set('rmatch', m);
      delete load()[ik];
      return App.Ratings.get(item);
    },
    override: function (item) { return (App.Store.get('rmatch', {}))[idKey(item)] || null; },

    /* Small HTML badges, shared by details page and posters. */
    /* The sites' own marks: IMDb's yellow logo box, RT's tomato (60%+) or green splat, the Metascore in a circle. */
    badges: function (r) {
      if (!r) return '';
      var h = '';
      if (r.imdb) h += '<span class="rb imdb"><b>IMDb</b>' + App.esc(r.imdb) + '</span>';
      if (r.rt != null && !isNaN(r.rt)) h += '<span class="rb rt">' + (r.rt >= 60 ? TOMATO : SPLAT) + r.rt + '%</span>';
      if (r.mc != null && !isNaN(r.mc)) h += '<span class="rb mc ' + (r.mc >= 61 ? 'good' : r.mc >= 40 ? 'mixed' : 'bad') + '">' + r.mc + '</span>';
      return h;
    }
  };
})();
