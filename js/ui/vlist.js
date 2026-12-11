/*
 * Virtualized list/grid. Only the rows that fit on screen exist as elements; scrolling
 * re-fills that small pool with different items. A 10,000-channel playlist therefore costs
 * the same to draw as a 12-channel one, which matters on a TV CPU.
 *
 * new App.VList(hostEl, { height, rowH, cols, colW, cls, title, empty, render(item, i) -> html })
 */
(function () {
  function VList(host, o) {
    this.o = o;
    this.items = [];
    this.index = 0;
    this.top = 0;          // first visible row
    this.active = false;
    this.cols = o.cols || 1;

    host.innerHTML = '';
    var titleH = 0;
    if (o.title != null) {
      this.titleEl = document.createElement('div');
      this.titleEl.className = 'col-title';
      this.titleEl.textContent = o.title;
      this.countEl = document.createElement('span');
      this.countEl.className = 'vl-count';
      host.appendChild(this.titleEl);
      host.appendChild(this.countEl);
      titleH = 56;
    }
    var padTop = o.padTop != null ? o.padTop : 10;
    this.box = document.createElement('div');
    this.box.className = 'vl';
    this.box.style.top = (titleH + padTop) + 'px';
    host.appendChild(this.box);

    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'empty hidden';
    this.box.appendChild(this.emptyEl);

    // Single-column lists: one highlight bar that slides to the focused row (transform only, so the
    // TV's GPU animates it without repainting the rows).
    if (this.cols === 1) {
      this.hl = document.createElement('div');
      this.hl.className = 'vl-hl';
      this.hl.style.height = (o.rowH - 4) + 'px';
      this.box.appendChild(this.hl);
      this.box.classList.add('hl');
    }

    var avail = o.height - titleH - padTop;
    this.rows = Math.max(1, Math.floor(avail / o.rowH));
    this.pool = [];
    for (var r = 0; r < this.rows; r++) {
      for (var c = 0; c < this.cols; c++) {
        var el = document.createElement('div');
        el.className = (o.cls || 'vl-row');
        el.style.top = (r * o.rowH) + 'px';
        if (this.cols > 1) el.style.left = (c * o.colW + 10) + 'px';
        else el.style.height = (o.rowH - 4) + 'px';
        el._i = -1;
        this.box.appendChild(el);
        this.pool.push(el);
      }
    }
  }

  VList.prototype.setTitle = function (t) { if (this.titleEl) this.titleEl.textContent = t; };

  VList.prototype.setItems = function (items, index) {
    this.items = items || [];
    this.index = Math.max(0, Math.min(index || 0, this.items.length - 1));
    this.top = -1;
    this.pool.forEach(function (el) { el._i = -1; });
    this._scroll();
    this.draw(true);
  };

  VList.prototype.item = function () { return this.items[this.index]; };

  VList.prototype.setActive = function (a) {
    this.active = a;
    if (a) this.box.classList.add('active'); else this.box.classList.remove('active');
  };

  VList.prototype._scroll = function () {
    var row = Math.floor(this.index / this.cols);
    if (this.top < 0) this.top = Math.max(0, row - Math.floor(this.rows / 2));
    if (row < this.top) this.top = row;
    if (row >= this.top + this.rows) this.top = row - this.rows + 1;
    var maxTop = Math.max(0, Math.ceil(this.items.length / this.cols) - this.rows);
    if (this.top > maxTop) this.top = maxTop;
  };

  /* Redraw. Only slots whose item changed get new HTML; focus changes just toggle a class. */
  VList.prototype.draw = function (force) {
    var empty = !this.items.length;
    this.emptyEl.textContent = this.o.empty || 'Nothing here';
    this.emptyEl.classList.toggle('hidden', !empty);
    for (var s = 0; s < this.pool.length; s++) {
      var el = this.pool[s];
      var i = this.top * this.cols + s;
      if (i >= this.items.length) {
        if (el._i !== -2) { el.style.display = 'none'; el._i = -2; }
        continue;
      }
      if (force || el._i !== i) {
        el.innerHTML = this.o.render(this.items[i], i);
        el.style.display = '';
        el._i = i;
      }
      if (i === this.index) el.classList.add('sel'); else el.classList.remove('sel');
    }
    if (this.hl) {
      var slot = this.index - this.top;
      this.hl.style.display = empty || slot < 0 || slot >= this.rows ? 'none' : '';
      this.hl.style.transform = 'translateY(' + (slot * this.o.rowH) + 'px)';
    }
    if (this.countEl) this.countEl.textContent = empty ? '' : (this.index + 1) + ' / ' + this.items.length;
  };

  VList.prototype.setIndex = function (i) {
    if (!this.items.length) return;
    this.index = Math.max(0, Math.min(i, this.items.length - 1));
    this._scroll();
    this.draw();
  };

  /* Returns false at an edge so the caller can move focus elsewhere. */
  VList.prototype.move = function (dir) {
    var n = this.items.length, i = this.index, c = this.cols;
    if (!n) return false;
    var j = i;
    if (dir === 'up') j = i - c;
    else if (dir === 'down') j = i + c < n ? i + c : (Math.floor(i / c) < Math.floor((n - 1) / c) ? n - 1 : i);
    else if (dir === 'left') j = (i % c === 0) ? -1 : i - 1;
    else if (dir === 'right') j = (i % c === c - 1 || i + 1 >= n) ? -1 : i + 1;
    else if (dir === 'pgup') j = Math.max(0, i - this.rows * c);
    else if (dir === 'pgdn') j = Math.min(n - 1, i + this.rows * c);
    if (j < 0 || j >= n || j === i) return false;
    this.setIndex(j);
    return true;
  };

  /* Re-render visible rows (e.g. after a favorite toggle or EPG update). */
  VList.prototype.refresh = function () { this.draw(true); };

  App.VList = VList;
})();
