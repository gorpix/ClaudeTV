/*
 * Xtream Codes API client (player_api.php).
 * Stream URLs:  {server}/live/{user}/{pass}/{id}.ts
 *               {server}/movie/{user}/{pass}/{id}.{ext}
 *               {server}/series/{user}/{pass}/{episodeId}.{ext}
 */
(function () {
  function cfg() {
    var s = App.Store.settings();
    var base = (s.xtServer || '').trim().replace(/\/+$/, '');
    if (base && !/^https?:\/\//i.test(base)) base = 'http://' + base;
    return { base: base, user: encodeURIComponent(s.xtUser.trim()), pass: encodeURIComponent(s.xtPass.trim()), fmt: s.xtFormat || 'ts' };
  }

  function api(action, extra) {
    var c = cfg();
    var url = c.base + '/player_api.php?username=' + c.user + '&password=' + c.pass +
      (action ? '&action=' + action : '') + (extra || '');
    return App.http(url, 'json', 60000);
  }

  function asArray(x) {
    if (Array.isArray(x)) return x;
    if (x && typeof x === 'object') return Object.keys(x).map(function (k) { return x[k]; });
    return [];
  }

  function catMap(cats) {
    var m = {};
    asArray(cats).forEach(function (c) { m[String(c.category_id)] = c.category_name; });
    return m;
  }

  App.Xtream = {
    account: null,

    login: function () {
      return api('').then(function (r) {
        if (!r || !r.user_info || String(r.user_info.auth) !== '1') throw new Error('Xtream login rejected: check server, username and password');
        App.Xtream.account = r.user_info;
        return r.user_info;
      });
    },

    loadLive: function () {
      var c = cfg();
      return App.Xtream.login().then(function () {
        return Promise.all([api('get_live_categories'), api('get_live_streams')]);
      }).then(function (res) {
        var cats = catMap(res[0]);
        var order = asArray(res[0]).map(function (x) { return x.category_name; });
        var used = {}, next = 1;
        var channels = asArray(res[1]).map(function (s) {
          var n = parseInt(s.num, 10);
          if (!(n > 0) || used[n]) { while (used[next]) next++; n = next; }
          used[n] = true;
          return {
            id: 'x:' + s.stream_id,
            streamId: s.stream_id,
            num: n,
            name: s.name || 'Channel',
            logo: s.stream_icon || '',
            group: cats[String(s.category_id)] || 'Other',
            epgId: s.epg_channel_id || '',
            epgName: s.name,
            url: c.base + '/live/' + c.user + '/' + c.pass + '/' + s.stream_id + '.' + c.fmt,
            ua: ''
          };
        });
        channels.sort(function (a, b) { return a.num - b.num; });
        return { channels: channels, groupOrder: order, epgUrl: '' };
      });
    },

    categories: function (kind) { // 'vod' | 'series'
      return api(kind === 'series' ? 'get_series_categories' : 'get_vod_categories').then(asArray);
    },

    items: function (kind, categoryId) {
      var c = cfg();
      var action = kind === 'series' ? 'get_series' : 'get_vod_streams';
      return api(action, categoryId != null ? '&category_id=' + encodeURIComponent(categoryId) : '').then(function (list) {
        return asArray(list).map(function (v) {
          if (kind === 'series') {
            return { kind: 'series', id: v.series_id, name: v.name, poster: v.cover || '', rating: v.rating || '',
              plot: v.plot || '', genre: v.genre || '', year: (v.releaseDate || v.release_date || '').slice(0, 4) };
          }
          return { kind: 'movie', id: v.stream_id, name: v.name, poster: v.stream_icon || '', rating: v.rating || '',
            ext: v.container_extension || 'mp4',
            url: c.base + '/movie/' + c.user + '/' + c.pass + '/' + v.stream_id + '.' + (v.container_extension || 'mp4') };
        });
      });
    },

    movieInfo: function (id) {
      return api('get_vod_info', '&vod_id=' + id).then(function (r) { return (r && r.info) || {}; });
    },

    seriesInfo: function (id) {
      var c = cfg();
      return api('get_series_info', '&series_id=' + id).then(function (r) {
        r = r || {};
        var seasons = [];
        var eps = r.episodes || {};
        var byNum = {};
        if (Array.isArray(eps)) { // some panels send a flat array (or an array of arrays)
          eps.forEach(function (e) {
            (Array.isArray(e) ? e : [e]).forEach(function (x) { (byNum[x.season] = byNum[x.season] || []).push(x); });
          });
        } else {
          Object.keys(eps).forEach(function (k) { byNum[k] = asArray(eps[k]); });
        }
        Object.keys(byNum).sort(function (a, b) { return a - b; }).forEach(function (k) {
          seasons.push({
            num: k,
            episodes: byNum[k].map(function (e) {
              var info = e.info || {};
              var ext = e.container_extension || 'mp4';
              return { id: e.id, num: e.episode_num, title: e.title || ('Episode ' + e.episode_num), plot: info.plot || '',
                dur: info.duration_secs || 0, durText: info.duration || '',
                url: c.base + '/series/' + c.user + '/' + c.pass + '/' + e.id + '.' + ext };
            }).sort(function (a, b) { return a.num - b.num; })
          });
        });
        return { info: r.info || {}, seasons: seasons };
      });
    },

    /* Now/next for one channel. Titles come base64-encoded. */
    shortEpg: function (streamId) {
      return api('get_short_epg', '&stream_id=' + streamId + '&limit=3').then(function (r) {
        return asArray(r && r.epg_listings).map(function (p) {
          return {
            s: parseInt(p.start_timestamp, 10) * 1000,
            e: parseInt(p.stop_timestamp || p.end_timestamp, 10) * 1000,
            t: App.b64(p.title),
            d: App.b64(p.description)
          };
        }).filter(function (p) { return p.s && p.e; });
      });
    }
  };
})();
