/*
 * Channel tags: resolution, high frame rate, language, extra audio languages, subtitles.
 * Bundled free channels carry them in the playlist (x-res, x-fps, x-lang, x-audio, x-subs, written by
 * tools/tag_channels.py). While a channel plays on the TV, what the player itself reports wins, so
 * your provider's channels get tags too.
 */
(function () {
  var ISO3 = { eng: 'en', hrv: 'hr', scr: 'hr', srp: 'sr', scc: 'sr', bos: 'bs', slv: 'sl', hun: 'hu', ces: 'cs', cze: 'cs',
    slk: 'sk', slo: 'sk', pol: 'pl', ron: 'ro', rum: 'ro', bul: 'bg', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', ita: 'it',
    spa: 'es', por: 'pt', nld: 'nl', dut: 'nl', ell: 'el', gre: 'el', tur: 'tr', rus: 'ru', ukr: 'uk', ara: 'ar', heb: 'he',
    hin: 'hi', zho: 'zh', chi: 'zh', jpn: 'ja', kor: 'ko', swe: 'sv', nor: 'no', dan: 'da', fin: 'fi', cym: 'cy', wel: 'cy',
    mkd: 'mk', mac: 'mk', sqi: 'sq', alb: 'sq', cat: 'ca', fas: 'fa', per: 'fa' };
  var NONE = { und: 1, mis: 1, mul: 1, zxx: 1, qaa: 1, nar: 1, aud: 1, qad: 1 };

  /* "eng", "en-US", "English" -> "en"; unknown -> "" */
  function short(code) {
    var c = String(code || '').trim().toLowerCase().replace('_', '-').split('-')[0];
    if (!c || NONE[c]) return '';
    if (ISO3[c]) return ISO3[c];
    if (c.length === 2) return c;
    if (c === 'english') return 'en';
    if (c === 'croatian') return 'hr';
    return '';
  }

  function list(s) { return s ? String(s).split(',').map(function (x) { return x.trim(); }).filter(Boolean) : []; }

  function resLabel(h) {
    if (!h) return '';
    if (h >= 2000) return '4K';
    if (h >= 1400) return '1440p';
    if (h >= 1000) return '1080';
    if (h >= 700) return '720p';
    return 'SD';
  }

  var T = App.Tags = {
    short: short,

    /* From playlist attributes (m3u.js passes the raw x-* values). */
    fromAttrs: function (a) {
      if (!a['x-res'] && !a['x-fps'] && !a['x-lang'] && !a['x-audio'] && !a['x-subs']) return null;
      return {
        res: parseInt(a['x-res'], 10) || 0,
        interlaced: /i$/.test(a['x-res'] || ''),
        fps: parseFloat(a['x-fps']) || 0,
        lang: a['x-lang'] || '',
        audio: list(a['x-audio']),
        subs: list(a['x-subs'])
      };
    },

    /* What to show for a channel: playlist tags, overridden by the player's live track info when it's playing. */
    info: function (ch) {
      var t = ch && ch.tags ? ch.tags : {};
      var out = { res: t.res || 0, interlaced: !!t.interlaced, fps: t.fps || 0, lang: t.lang || '',
        audio: (t.audio || []).slice(), subs: (t.subs || []).slice(), curAudio: '' };
      var cur = App.Player.current(), tr = App.Player.trackInfo();
      if (ch && cur && cur.opts.meta === ch && tr) {
        // Show only what is really being decoded right now.
        if (tr.video && tr.video.h) {
          out.res = Math.min(tr.video.w || tr.video.h, tr.video.h);
          out.interlaced = false;
        }
        if (tr.video && tr.video.fps) out.fps = tr.video.fps;
        if (tr.audio.length) {
          out.audio = tr.audio.length > 1 ? tr.audio.map(function (a) { return a.lang || '?'; }) : [];
          var sel = tr.audio.filter(function (a) { return a.index === tr.curAudio; })[0];
          out.curAudio = sel ? sel.lang : '';
        }
        if (tr.text.length) out.subs = tr.text.map(function (x) { return x.lang || '?'; });
      }
      return out;
    },

    /* Small labels. Resolution colour-coded; "50 fps"; language; "RO/EN audio"; "SUB EN". */
    chips: function (ch) {
      var i = T.info(ch), h = '';
      var r = resLabel(i.res);
      if (r) {
        var lbl = r === '1080' ? (i.interlaced ? '1080i' : '1080p') : r === 'SD' ? i.res + 'p' : r;
        h += '<span class="tag res r' + (r === '4K' ? '4k' : r === '1440p' || r === '1080' ? 'fhd' : r === '720p' ? 'hd' : 'sd') + '">' + lbl + '</span>';
      }
      if (i.fps >= 48) h += '<span class="tag fps">' + Math.round(i.fps) + ' fps</span>';
      if (i.lang) h += '<span class="tag lang">' + App.esc(i.lang.toUpperCase()) + '</span>';
      if (i.audio.length > 1) {
        // A second track without a language is often audio description or a Dolby copy: count it, don't name it.
        var known = i.audio.filter(function (a, n) { return a && a !== '?' && i.audio.indexOf(a) === n; });
        h += '<span class="tag audio">' + (known.length > 1 ? known.map(function (a) {
          var u = App.esc(a.toUpperCase());
          return a === i.curAudio ? '<b>' + u + '</b>' : u;
        }).join('/') : i.audio.length) + ' audio</span>';
      }
      if (i.subs.length) h += '<span class="tag subs">SUB ' + App.esc(i.subs.slice(0, 3).join(' ').toUpperCase()) + '</span>';
      return h ? '<span class="tags">' + h + '</span>' : '';
    }
  };
})();
