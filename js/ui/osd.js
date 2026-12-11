/* Toasts, spinner, modal dialogs, channel-number entry, key hints, clock. */
(function () {
  var $ = App.$;
  var toastTimer = null, numTimer = null;
  var numBuf = '', numCb = null;
  var dlg = null;   // { buttons, focus, input, resolve }

  App.OSD = {
    toast: function (msg, isErr, ms) {
      var t = $('#toast');
      t.textContent = msg;
      t.className = isErr ? 'err' : '';
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.className = 'hidden'; }, ms || (isErr ? 5000 : 2500));
    },

    spinner: function (on, text) {
      $('#spinner').classList.toggle('hidden', !on);
      $('#spinner-text').textContent = text || '';
    },

    hints: function (html) { $('#hints').innerHTML = html; },
    key: function (cls, label, text) { return '<span class="k ' + cls + '">' + label + '</span>' + text; },

    /* ---- channel number entry ---- */
    numActive: function () { return !!numBuf; },
    numDigit: function (d, cb) {
      if (numBuf.length >= 5) numBuf = '';
      numBuf += String(d);
      numCb = cb;
      var el = $('#numentry');
      el.innerHTML = App.esc(numBuf) + '<div class="sub">channel</div>';
      el.classList.remove('hidden');
      clearTimeout(numTimer);
      numTimer = setTimeout(App.OSD.numCommit, 1600);
    },
    numCommit: function () {
      clearTimeout(numTimer);
      var n = parseInt(numBuf, 10), cb = numCb;
      numBuf = ''; numCb = null;
      $('#numentry').classList.add('hidden');
      if (cb && n >= 0) cb(n);
    },

    /* ---- modal dialog ---- */
    isOpen: function () { return !!dlg; },

    confirm: function (msg, buttons) {
      return App.OSD._open(msg, buttons || ['OK', 'Cancel'], null);
    },
    prompt: function (msg, value) {
      return App.OSD._open(msg, ['OK', 'Cancel'], value || '').then(function (r) {
        return r.button === 0 ? r.value : null;
      });
    },

    _open: function (msg, buttons, inputValue) {
      return new Promise(function (resolve) {
        var box = $('#dialog');
        box.innerHTML = '<div class="box"><div class="msg">' + App.esc(msg) + '</div>' +
          (inputValue != null ? '<input type="text" id="dlg-input">' : '') +
          '<div>' + buttons.map(function (b, i) { return '<span class="btn" data-i="' + i + '">' + App.esc(b) + '</span>'; }).join('') + '</div></div>';
        box.classList.remove('hidden');
        var input = $('#dlg-input');
        if (input) input.value = inputValue;
        dlg = { buttons: buttons, focus: input ? -1 : 0, input: input, resolve: resolve };
        App.OSD._paint();
      });
    },

    _paint: function () {
      var btns = document.querySelectorAll('#dialog .btn');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('focus', dlg.focus === i);
      if (dlg.input) dlg.input.classList.toggle('focus', dlg.focus === -1);
    },

    _close: function (button) {
      var d = dlg;
      dlg = null;
      $('#dialog').classList.add('hidden');
      d.resolve(d.input ? { button: button, value: d.input.value.trim() } : button);
    },

    /* Called by App's key router while a dialog is open. */
    dialogKey: function (k) {
      if (!dlg) return false;
      var typing = dlg.input && document.activeElement === dlg.input;
      if (typing) {
        if (k.name === 'imedone' || k.name === 'ok') { dlg.input.blur(); dlg.focus = 0; App.OSD._paint(); }
        else if (k.name === 'imecancel' || k.name === 'back') { dlg.input.blur(); App.OSD._paint(); }
        return true;
      }
      switch (k.name) {
        case 'left': if (dlg.focus > 0) dlg.focus--; break;
        case 'right': if (dlg.focus >= 0 && dlg.focus < dlg.buttons.length - 1) dlg.focus++; break;
        case 'up': if (dlg.input) dlg.focus = -1; break;
        case 'down': if (dlg.focus === -1) dlg.focus = 0; break;
        case 'ok':
          if (dlg.focus === -1) { dlg.input.focus(); return true; }
          App.OSD._close(dlg.focus); return true;
        case 'back': App.OSD._close(-1); return true;
      }
      App.OSD._paint();
      return true;
    },

    startClock: function () {
      var tick = function () { $('#clock').textContent = App.fmtClock(new Date()); };
      tick();
      setInterval(tick, 10000);
    }
  };
})();
