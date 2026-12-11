/*
 * Remote control -> logical key names.
 * Arrows, OK and Back always reach the app. Everything else (digits, CH+/-, color and media keys)
 * must be registered with tizen.tvinputdevice first, or the TV keeps them for itself.
 */
(function () {
  var TV_CODES = {
    37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back',
    427: 'chup', 428: 'chdown',
    403: 'red', 404: 'green', 405: 'yellow', 406: 'blue',
    10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop',
    417: 'ff', 412: 'rw', 416: 'rec', 457: 'info', 458: 'guide',
    10073: 'chlist', 10190: 'prevch', 10182: 'exit',
    65376: 'imedone', 65385: 'imecancel'
  };

  // PC keyboard stand-ins for testing in a desktop browser.
  var PC_KEYS = {
    'Backspace': 'back', 'Escape': 'back', 'PageUp': 'chup', 'PageDown': 'chdown',
    'r': 'red', 'g': 'green', 'y': 'yellow', 'b': 'blue', ' ': 'playpause',
    'i': 'info', 's': 'stop', ']': 'ff', '[': 'rw', 'p': 'prevch', 'e': 'rec'
  };

  var WANTED = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
    'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
    'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
    'MediaRecord', 'Info', 'Guide', 'ChannelList', 'PreviousChannel'];

  App.Keys = {
    register: function () {
      if (typeof tizen === 'undefined' || !tizen.tvinputdevice) return;
      var supported = {};
      try {
        tizen.tvinputdevice.getSupportedKeys().forEach(function (k) { supported[k.name] = true; });
      } catch (e) { /* older firmware: try them all */ }
      WANTED.forEach(function (name) {
        if (Object.keys(supported).length && !supported[name]) return;
        try { tizen.tvinputdevice.registerKey(name); } catch (e) { /* key not on this model */ }
      });
    },

    /* KeyboardEvent -> { name, digit } or null */
    translate: function (ev) {
      var code = ev.keyCode;
      if (code >= 48 && code <= 57 && !ev.ctrlKey && !ev.altKey) return { name: 'digit', digit: code - 48 };
      if (code >= 96 && code <= 105) return { name: 'digit', digit: code - 96 };  // PC numpad
      var name = TV_CODES[code];
      if (!name && !App.isTV) {
        name = PC_KEYS[ev.key];
        if (!name && ev.key && ev.key.length === 1) name = PC_KEYS[ev.key.toLowerCase()];
      }
      return name ? { name: name } : null;
    }
  };
})();
