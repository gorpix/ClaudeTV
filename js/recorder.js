/*
 * EXPERIMENTAL: record a live channel to a USB drive.
 *
 * AVPlay never hands its video bytes to the app, so recording opens a SECOND connection to the
 * same stream and appends what arrives to a .ts file on the drive:
 *   - MPEG-TS URLs: fetch() streaming body, written chunk by chunk.
 *   - HLS (.m3u8): poll the playlist, download each new segment in order, append it.
 * MPEG-TS segments concatenate into a valid .ts file, so both paths produce the same format.
 *
 * Limits: runs only while the app is open; many providers allow one connection at a time;
 * encrypted HLS and fMP4 HLS can't be recorded.
 */
(function () {
  var hasFs = typeof tizen !== 'undefined' && !!tizen.filesystem;
  var rec = null;           // current recording
  var badgeTimer = null;
  var drive = null;         // { label } of the USB drive in use

  function fs() { return tizen.filesystem; }
  function newApi() { return hasFs && typeof fs().openFile === 'function'; }

  function safeName(s) { return String(s).replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_').slice(0, 40) || 'channel'; }
  function stamp(d) { return d.getFullYear() + '-' + App.pad2(d.getMonth() + 1) + '-' + App.pad2(d.getDate()) + '_' + App.pad2(d.getHours()) + App.pad2(d.getMinutes()); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function listDrives() {
    return new Promise(function (resolve, reject) {
      if (!hasFs) { reject(new Error('USB storage is only available on the TV')); return; }
      fs().listStorages(function (list) {
        resolve(list.filter(function (s) { return s.type === 'EXTERNAL' && s.state === 'MOUNTED'; }));
      }, function (e) { reject(new Error(e.message || e.name)); });
    });
  }

  function ensureDir(label) {
    var path = label + '/IPTV';
    if (newApi()) {
      try { if (!fs().isDirectory(path)) fs().createDirectory(path, true); } catch (e) {
        try { fs().createDirectory(path, true); } catch (e2) { /* exists */ }
      }
      return Promise.resolve(path);
    }
    return new Promise(function (resolve, reject) {
      fs().resolve(label, function (d) {
        try { d.createDirectory('IPTV'); } catch (e) { /* exists */ }
        resolve(path);
      }, function (e) { reject(new Error(e.message || e.name)); }, 'rw');
    });
  }

  /* A writer with one interface over the new (Tizen 5.0 FileHandle) and old (FileStream) APIs. */
  function openWriter(path) {
    if (newApi()) {
      var h = fs().openFile(path, 'w');
      return Promise.resolve({
        kind: 'FileHandle',
        write: function (u8) { h.writeData(u8); },
        close: function () { try { h.close(); } catch (e) {} }
      });
    }
    var dir = path.slice(0, path.lastIndexOf('/')), name = path.slice(path.lastIndexOf('/') + 1);
    return new Promise(function (resolve, reject) {
      fs().resolve(dir, function (d) {
        var f;
        try { f = d.createFile(name); } catch (e) { reject(new Error(e.message || e.name)); return; }
        f.openStream('w', function (st) {
          resolve({
            kind: 'FileStream (slow)',
            write: function (u8) { st.writeBytes(Array.prototype.slice.call(u8)); },
            close: function () { try { st.close(); } catch (e) {} }
          });
        }, function (e) { reject(new Error(e.message || e.name)); });
      }, function (e) { reject(new Error(e.message || e.name)); }, 'rw');
    });
  }

  function deletePath(path) {
    return new Promise(function (resolve, reject) {
      if (newApi()) { try { fs().deleteFile(path); resolve(); } catch (e) { reject(e); } return; }
      var dir = path.slice(0, path.lastIndexOf('/'));
      fs().resolve(dir, function (d) {
        d.deleteFile(d.fullPath + path.slice(path.lastIndexOf('/')), resolve, reject);
      }, reject, 'rw');
    });
  }

  function pickDrive() {
    if (drive) return Promise.resolve(drive);
    return listDrives().then(function (d) {
      if (!d.length) throw new Error('No USB drive found. Plug one into the TV.');
      drive = { label: d[0].label };
      return drive;
    });
  }

  /* ---------- the two download loops ---------- */
  function streamLoop(r, url) {
    return fetch(url).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      if (!resp.body || !resp.body.getReader) throw new Error('This TV can\'t stream downloads');
      r.reader = resp.body.getReader();
      var first = true;
      function pump() {
        return r.reader.read().then(function (res) {
          if (r.stopFlag) return;
          if (res.done) throw new Error('Stream ended');
          var u8 = res.value;
          if (first) {
            first = false;
            var head = String.fromCharCode.apply(null, u8.subarray(0, 7));
            if (head === '#EXTM3U') { r.reader.cancel(); return hlsLoop(r, resp.url || url); }
          }
          r.writer.write(u8);
          r.bytes += u8.length;
          return pump();
        });
      }
      return pump();
    });
  }

  async function hlsLoop(r, url) {
    var media = url;
    var txt = await App.http(media, 'text', 15000);
    if (/#EXT-X-STREAM-INF/.test(txt)) {   // master playlist: take the highest bandwidth variant
      var best = null, bw = -1, lines = txt.split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var m = /#EXT-X-STREAM-INF:.*?BANDWIDTH=(\d+)/.exec(lines[i]);
        if (m && lines[i + 1] && +m[1] > bw) { bw = +m[1]; best = lines[i + 1].trim(); }
      }
      if (!best) throw new Error('Empty HLS master playlist');
      media = App.resolveUrl(best, media);
      txt = await App.http(media, 'text', 15000);
    }
    var lastSeq = -1, fails = 0;
    while (!r.stopFlag) {
      if (/#EXT-X-KEY:(?!.*METHOD=NONE)/.test(txt)) throw new Error('Encrypted stream: can\'t be recorded');
      if (/#EXT-X-MAP/.test(txt)) throw new Error('fMP4 stream: can\'t be recorded');
      var seqM = /#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(txt);
      var seq = seqM ? +seqM[1] : 0;
      var tdM = /#EXT-X-TARGETDURATION:(\d+)/.exec(txt);
      var target = tdM ? +tdM[1] : 6;
      var segs = txt.split(/\r?\n/).filter(function (l) { return l && l.charAt(0) !== '#'; });
      if (lastSeq > seq + segs.length + 50) lastSeq = -1;  // sequence reset by the server
      for (var s = 0; s < segs.length && !r.stopFlag; s++) {
        var n = seq + s;
        if (n <= lastSeq) continue;
        var buf = await App.http(App.resolveUrl(segs[s].trim(), media), 'arraybuffer', 30000);
        if (r.stopFlag) break;
        var u8 = new Uint8Array(buf);
        r.writer.write(u8);
        r.bytes += u8.length;
        lastSeq = n;
      }
      if (/#EXT-X-ENDLIST/.test(txt)) throw new Error('Stream ended');
      await sleep(Math.max(1000, target * 500));
      try { txt = await App.http(media, 'text', 15000); fails = 0; }
      catch (e) { if (++fails > 5) throw e; await sleep(2000); }
    }
  }

  /* ---------- public API ---------- */
  var R = App.Recorder = {
    init: function () {
      document.addEventListener('visibilitychange', function () {
        // The TV suspends backgrounded apps; close the file cleanly rather than leave it half-written.
        if (document.hidden && rec) R.stop();
      });
    },
    active: function () { return !!rec; },
    isRecording: function (chId) { return !!(rec && rec.ch.id === chId); },
    statusText: function () {
      if (!rec) return '';
      return rec.ch.name + ' · ' + App.fmtDur((Date.now() - rec.started) / 1000) + ' · ' + App.fmtSize(rec.bytes);
    },

    toggle: function (ch) {
      if (rec && (!ch || rec.ch.id === ch.id)) { R.stop(); return; }
      if (!ch) { App.OSD.toast('Pick a channel to record', true); return; }
      if (rec) {
        App.OSD.confirm('Stop recording ' + rec.ch.name + ' and record ' + ch.name + ' instead?', ['Switch', 'Cancel']).then(function (b) {
          if (b === 0) { R.stop(); R.start(ch); }
        });
        return;
      }
      var acc = App.Xtream.account;
      if (acc && String(acc.max_connections) === '1') {
        App.OSD.confirm('Your account allows 1 connection. Recording opens a second one, so playback may stop. Record anyway?', ['Record', 'Cancel'])
          .then(function (b) { if (b === 0) R.start(ch); });
        return;
      }
      R.start(ch);
    },

    start: function (ch) {
      if (!hasFs) { App.OSD.toast('Recording only works on the TV (needs USB storage)', true); return; }
      var r = { ch: ch, bytes: 0, started: Date.now(), stopFlag: false, writer: null, reader: null, path: '' };
      rec = r;
      pickDrive().then(function (d) { return ensureDir(d.label); }).then(function (dir) {
        r.path = dir + '/' + safeName(ch.name) + '_' + stamp(new Date()) + '.ts';
        return openWriter(r.path);
      }).then(function (w) {
        r.writer = w;
        App.OSD.toast('● Recording ' + ch.name);
        R.badge();
        App.Live.cl.refresh();
        return /\.m3u8(\?|$)/i.test(ch.url) ? hlsLoop(r, ch.url) : streamLoop(r, ch.url);
      }).then(function () {
        if (rec === r) R.stop();
      }).catch(function (err) {
        if (r.stopFlag) return;
        App.OSD.toast('Recording stopped: ' + err.message, true, 7000);
        if (rec === r) R.stop(true);
      });
    },

    stop: function (quiet) {
      var r = rec;
      if (!r) return;
      rec = null;
      r.stopFlag = true;
      try { if (r.reader) r.reader.cancel(); } catch (e) {}
      if (r.writer) r.writer.close();
      clearInterval(badgeTimer);
      App.$('#rec-badge').classList.add('hidden');
      if (!quiet) App.OSD.toast('Saved ' + r.path.split('/').pop() + ' (' + App.fmtSize(r.bytes) + ')');
      if (r.bytes === 0 && r.path) deletePath(r.path).catch(function () {});
      if (App.Live.cl) App.Live.cl.refresh();
      if (App.Live.fs) App.Live.paintBanner();
    },
    stopAll: function () { R.stop(true); },

    badge: function () {
      var b = App.$('#rec-badge');
      b.classList.remove('hidden');
      var tick = function () { if (rec) b.textContent = '● REC  ' + R.statusText(); };
      tick();
      clearInterval(badgeTimer);
      badgeTimer = setInterval(tick, 1000);
    },

    /* Settings > "Test USB write": find a drive, write 2 MB, time it, delete it. */
    testUsb: function () {
      var t0, label, path, method;
      return listDrives().then(function (d) {
        if (!d.length) throw new Error('No USB drive found. Plug one in and try again.');
        label = d[0].label;
        drive = { label: label };
        return ensureDir(label);
      }).then(function (dir) {
        path = dir + '/write-test.bin';
        return openWriter(path);
      }).then(function (w) {
        method = w.kind;
        var chunk = new Uint8Array(256 * 1024);
        t0 = Date.now();
        for (var i = 0; i < 8; i++) w.write(chunk);
        w.close();
        var ms = Math.max(1, Date.now() - t0);
        return deletePath(path).catch(function () {}).then(function () {
          var mbs = 2 / (ms / 1000);
          return '<b style="color:#39d353">Write OK</b> on ' + App.esc(label) + '<br>2 MB in ' + ms + ' ms (' + mbs.toFixed(1) + ' MB/s) via ' + method +
            '<br>' + (mbs >= 2 ? 'Fast enough for HD recording.' : 'Slow: HD needs about 1 to 2 MB/s, so recordings may drop data.');
        });
      }).catch(function (err) {
        return '<b style="color:#e5484d">Failed</b>: ' + App.esc(err.message || err.name || String(err)) +
          (label ? '<br>Drive: ' + App.esc(label) : '');
      });
    },

    /* For the Recordings tab. */
    list: function () {
      return pickDrive().then(function (d) {
        return new Promise(function (resolve, reject) {
          fs().resolve(d.label + '/IPTV', function (dir) {
            dir.listFiles(function (files) {
              resolve(files.filter(function (f) { return f.isFile && /\.ts$/i.test(f.name); }).map(function (f) {
                return { name: f.name, size: f.fileSize, date: f.modified || f.created, uri: f.toURI(), path: d.label + '/IPTV/' + f.name };
              }).sort(function (a, b) { return (b.date || 0) - (a.date || 0); }));
            }, function (e) { reject(new Error(e.message || e.name)); });
          }, function () { resolve([]); }, 'r');
        });
      });
    },
    remove: deletePath,
    driveLabel: function () { return drive ? drive.label : ''; }
  };
})();
