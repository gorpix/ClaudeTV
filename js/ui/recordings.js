/* Recordings tab: .ts files in <USB>/IPTV, played back through AVPlay. */
(function () {
  var $ = App.$, esc = App.esc;
  var R = App.Recordings = { id: 'recordings', vl: null, items: [], msg: '' };

  R.init = function () {
    R.vl = new App.VList($('#rec-list'), {
      height: 900, rowH: 80, title: 'Recordings', empty: '',
      render: function (f) {
        return '<div class="rec-row">' + esc(f.name.replace(/\.ts$/i, '').replace(/_/g, ' ')) + '<span class="sz">' + App.fmtSize(f.size) + '</span></div>';
      }
    });
  };

  R.show = function () {
    $('#screen-recordings').classList.add('active');
    R.load();
    R.hints();
  };
  R.hide = function () { $('#screen-recordings').classList.remove('active'); R.vl.setActive(false); };
  R.enter = function () { R.vl.setActive(true); };
  R.setActive = function (on) { R.vl.setActive(on); };
  R.hints = function () {
    var k = App.OSD.key;
    App.OSD.hints(k('', 'OK', 'Play') + k('red', '', 'Delete') + k('green', '', 'Refresh') + k('', 'Back', 'Tabs'));
  };

  R.info = function () {
    var h = '<b style="color:#e8edf5">USB recording (experimental)</b><br><br>' +
      'While watching a channel, press <b style="color:#2e9a4a">Green</b> to start or stop recording. ' +
      'Files are saved to the <b>IPTV</b> folder on the USB drive.<br><br>' +
      'Recording uses a second connection to your provider. If your plan allows only one, playback may stop.<br><br>' +
      'Recording runs only while this app is open.<br><br>';
    if (App.Recorder.active()) h += '<b style="color:#e5484d">Now recording:</b><br>' + esc(App.Recorder.statusText()) + '<br><br>';
    if (App.Recorder.driveLabel()) h += 'Drive: ' + esc(App.Recorder.driveLabel()) + '<br>';
    if (R.msg) h += '<br>' + esc(R.msg);
    $('#rec-info').innerHTML = h;
  };

  R.load = function () {
    R.vl.o.empty = 'Loading…';
    R.vl.setItems([], 0);
    App.Recorder.list().then(function (files) {
      R.items = files;
      R.msg = files.length + ' recording' + (files.length === 1 ? '' : 's');
      R.vl.o.empty = 'No recordings yet.';
      R.vl.setItems(files, 0);
      R.info();
    }).catch(function (err) {
      R.msg = err.message;
      R.vl.o.empty = err.message;
      R.vl.setItems([], 0);
      R.info();
    });
    R.info();
  };

  R.key = function (k) {
    var f = R.vl.item();
    switch (k.name) {
      case 'up': return R.vl.move('up');
      case 'down': R.vl.move('down'); return true;
      case 'chup': R.vl.move('pgup'); return true;
      case 'chdown': R.vl.move('pgdn'); return true;
      case 'green': R.load(); return true;
      case 'ok': case 'play':
        if (f) {
          var r = App.Store.resume('r:' + f.name);
          App.VodPlayer.play({ key: 'r:' + f.name, title: f.name, url: f.uri, startAt: r ? r.pos : 0, item: null });
        }
        return true;
      case 'red':
        if (!f) return true;
        App.OSD.confirm('Delete ' + f.name + '? This cannot be undone.', ['Delete', 'Cancel']).then(function (b) {
          if (b !== 0) return;
          App.Recorder.remove(f.path).then(function () { App.OSD.toast('Deleted'); R.load(); })
            .catch(function (e) { App.OSD.toast('Delete failed: ' + (e.message || e.name), true); });
        });
        return true;
      case 'back': return false;
    }
    return true;
  };
})();
