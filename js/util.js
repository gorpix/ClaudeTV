/* Shared helpers. Plain ES2017 for the Tizen 5.0 engine (~Chrome 63): no ?. or ?? anywhere. */
var App = window.App = window.App || {};

App.isTV = (typeof tizen !== 'undefined') &&
           (typeof webapis !== 'undefined') && !!webapis.avplay;

App.$ = function (sel, root) { return (root || document).querySelector(sel); };

App.esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};

App.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

App.fmtClock = function (d) {
  if (!(d instanceof Date)) d = new Date(d);
  return App.pad2(d.getHours()) + ':' + App.pad2(d.getMinutes());
};

App.fmtDur = function (sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return (h ? h + ':' + App.pad2(m) : m) + ':' + App.pad2(s);
};

App.fmtSize = function (bytes) {
  if (bytes > 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
  if (bytes > 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
  return Math.round(bytes / 1024) + ' KB';
};

App.debounce = function (fn, ms) {
  var t = null;
  var d = function () {
    var self = this, args = arguments;
    clearTimeout(t);
    t = setTimeout(function () { fn.apply(self, args); }, ms);
  };
  d.cancel = function () { clearTimeout(t); };
  return d;
};

/* base64 -> UTF-8 text (Xtream encodes EPG titles in base64). */
App.b64 = function (s) {
  if (!s) return '';
  try { return decodeURIComponent(escape(atob(s))); } catch (e) {
    try { return atob(s); } catch (e2) { return s; }
  }
};

/* Absolute URL from a possibly-relative one. */
App.resolveUrl = function (rel, base) {
  try { return new URL(rel, base).href; } catch (e) { return rel; }
};

/*
 * HTTP GET with a timeout. XMLHttpRequest instead of fetch because the TV engine has no
 * AbortController, so fetch can't be cancelled or timed out cleanly.
 * type: 'text' | 'json' | 'arraybuffer'
 */
App.http = function (url, type, timeoutMs) {
  return App.request('GET', url, { type: type, timeout: timeoutMs });
};

/* General request: opts { type, timeout, headers: {}, body: string } */
App.request = function (method, url, opts) {
  opts = opts || {};
  var type = opts.type, timeoutMs = opts.timeout;
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = timeoutMs || 30000;
    var h = opts.headers || {};
    Object.keys(h).forEach(function (k) { x.setRequestHeader(k, h[k]); });
    x.responseType = type === 'json' ? 'text' : (type || 'text');
    x.onload = function () {
      if (x.status >= 200 && x.status < 300 || (x.status === 0 && x.response)) {
        if (type === 'json') {
          try { resolve(JSON.parse(x.responseText)); }
          catch (e) { reject(new Error('Server sent invalid JSON')); }
        } else {
          resolve(x.response);
        }
      } else {
        var err = new Error('HTTP ' + x.status + ' from ' + App.hostOf(url));
        err.status = x.status;
        try { err.body = JSON.parse(x.responseText); } catch (e) { /* not JSON / not text */ }
        reject(err);
      }
    };
    x.onerror = function () { reject(new Error('Network error reaching ' + App.hostOf(url))); };
    x.ontimeout = function () { reject(new Error('Timed out reaching ' + App.hostOf(url))); };
    x.send(opts.body || null);
  });
};

App.hostOf = function (url) {
  var m = /^[a-z]+:\/\/([^\/?#]+)/i.exec(url || '');
  return m ? m[1] : url;
};

/* Keep the slow TV CPU responsive during long loops: process in slices, yield between. */
App.chunked = function (total, sliceSize, fn) {
  return new Promise(function (resolve) {
    var i = 0;
    (function step() {
      var end = Math.min(total, i + sliceSize);
      for (; i < end; i++) fn(i);
      if (i < total) setTimeout(step, 0); else resolve();
    })();
  });
};
