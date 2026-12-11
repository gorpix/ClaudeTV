/*
 * M3U / M3U Plus playlist parser.
 *   #EXTM3U url-tvg="http://guide.xml"
 *   #EXTINF:-1 tvg-id="bbc1.uk" tvg-name="BBC One" tvg-logo="http://..." group-title="UK",BBC One HD
 *   #EXTVLCOPT:http-user-agent=SomePlayer/1.0
 *   http://server/stream.ts
 */
(function () {
  var ATTR = /([\w-]+)\s*=\s*"([^"]*)"/g;

  /* Index of the first comma that isn't inside double quotes. */
  function titleComma(s) {
    var q = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 34) q = !q;          // "
      else if (c === 44 && !q) return i; // ,
    }
    return -1;
  }

  function parse(text) {
    var lines = text.split(/\r?\n/);
    var out = { epgUrl: '', channels: [], freeEpgBase: '', freeEpgSrc: '', listDate: '' };
    var cur = null, group = '', ua = '';
    var usedNums = {}, nextNum = 1, seenIds = {};

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      if (line.charAt(0) === '#') {
        if (line.indexOf('#EXTM3U') === 0) {
          var m = /(?:url-tvg|x-tvg-url)\s*=\s*"([^"]+)"/i.exec(line);
          if (m) out.epgUrl = m[1].split(',')[0].trim();
          var fb = /x-epg-base\s*=\s*"([^"]+)"/i.exec(line), ld = /x-list-date\s*=\s*"([^"]+)"/i.exec(line);
          if (fb) out.freeEpgBase = fb[1];
          var fs = /x-epg-src\s*=\s*"([^"]*)"/i.exec(line);
          if (fs) out.freeEpgSrc = fs[1];
          if (ld) out.listDate = ld[1];
        } else if (line.indexOf('#EXTINF') === 0) {
          var body = line.slice(line.indexOf(':') + 1);
          var cut = titleComma(body);
          var head = cut >= 0 ? body.slice(0, cut) : body;
          var name = cut >= 0 ? body.slice(cut + 1).trim() : '';
          var a = {};
          ATTR.lastIndex = 0;
          var am;
          while ((am = ATTR.exec(head))) a[am[1].toLowerCase()] = am[2];
          cur = {
            name: name || a['tvg-name'] || 'Channel',
            tvgId: a['tvg-id'] || '',
            tvgName: a['tvg-name'] || '',
            logo: a['tvg-logo'] || a['logo'] || '',
            group: a['group-title'] || '',
            chno: parseInt(a['tvg-chno'] || a['channel-number'] || '', 10),
            tags: App.Tags.fromAttrs(a),   // x-res / x-fps / x-lang / x-audio / x-subs (bundled free list)
            freeEpg: a['x-epg'] || '',     // "hr:HRT1.hr": country guide file and channel id (bundled free list)
            logoBg: a['x-logo-bg'] || '',  // "w": dark logo on a transparent background, draw it on white
            top: a['x-top'] === '1'        // hand-picked group of the bundled free list (News, Sport, ...)
          };
        } else if (line.indexOf('#EXTGRP:') === 0) {
          group = line.slice(8).trim();
        } else if (line.indexOf('#EXTVLCOPT:') === 0) {
          var o = /http-user-agent=(.+)$/i.exec(line);
          if (o) ua = o[1].trim();
        }
        continue;
      }

      // A URL line: closes the current entry (or stands alone in a bare playlist).
      var ch = cur || { name: line.split('/').pop(), tvgId: '', tvgName: '', logo: '', group: '', chno: NaN };
      var num = ch.chno > 0 && !usedNums[ch.chno] ? ch.chno : 0;
      if (!num) { while (usedNums[nextNum]) nextNum++; num = nextNum; }
      usedNums[num] = true;
      // The same stream often appears in several groups; IDs must stay unique (favorites, EPG mapping).
      var id = 'm:' + line;
      if (seenIds[id]) id += '#' + (++seenIds[id]); else seenIds[id] = 1;
      out.channels.push({
        id: id,
        num: num,
        name: ch.name,
        logo: ch.logo,
        group: ch.group || group || 'Other',
        epgId: ch.tvgId,
        epgName: ch.tvgName || ch.name,
        url: line,
        ua: ua,
        tags: ch.tags || null,
        freeEpg: ch.freeEpg || '',
        logoBg: ch.logoBg || '',
        top: !!ch.top
      });
      cur = null; group = ''; ua = '';
    }
    return out;
  }

  App.M3U = {
    parse: parse,
    load: function (url) {
      return App.http(url, 'text', 60000).then(function (text) {
        if (!/#EXT(M3U|INF)/.test(text.slice(0, 2000)) && !/^https?:/m.test(text.slice(0, 2000))) {
          throw new Error('That URL did not return an M3U playlist');
        }
        return parse(text);
      });
    }
  };
})();
