/* Group icons: 24-unit line drawings with one soft-filled shape (duotone), drawn in the text colour.
   Each has one short movement that plays when its row gets focus (css/app.css, .gi .a-*).
   Chrome 63 has no transform-box, so every moving part names its pivot in viewBox units (transform-origin). */
(function () {
  var SHIELD = 'M4 3h16v11c0 4.4-3.6 7.2-8 8.3-4.4-1.1-8-3.9-8-8.3z';
  // Croatian šahovnica: 5 x 5 fields, the first (top left) filled, cut to the shield.
  var fields = '';
  for (var r = 0; r < 5; r++) for (var c = 0; c < 5; c++) {
    if ((r + c) % 2 === 0) fields += '<rect x="' + (4 + 3.2 * c) + '" y="' + (3 + 3.86 * r).toFixed(2) + '" width="3.2" height="3.86"/>';
  }
  var O = function (x, y) { return ' style="transform-origin:' + x + 'px ' + y + 'px"'; };

  var ICONS = {
    all: '<rect x="3" y="3" width="7.5" height="7.5" rx="2" class="f a-pop"' + O(6.75, 6.75) + '/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/>' +
      '<rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
    fav: '<path class="f a-pop"' + O(12, 12) + ' d="M12 2.5l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.35l-5.8 3.05 1.1-6.45-4.7-4.6 6.5-.95z"/>',
    search: '<g class="a-pop"' + O(10.5, 10.5) + '><circle cx="10.5" cy="10.5" r="6.5" class="f"/><path d="M15.5 15.5L21 21"/></g>',
    hr: '<clipPath id="gi-shield"><path d="' + SHIELD + '"/></clipPath><g class="a-pop"' + O(12, 12) + '>' +
      '<g class="s" clip-path="url(#gi-shield)">' + fields + '</g><path d="' + SHIELD + '"/></g>',
    regional: '<g class="a-bob"><path class="f" d="M12 22s-7.5-6.4-7.5-12.5a7.5 7.5 0 0 1 15 0C19.5 15.6 12 22 12 22z"/>' +
      '<circle class="s" cx="12" cy="9.5" r="2.6"/></g>',
    country: '<g class="a-spin"' + O(12, 12) + '><circle cx="12" cy="12" r="9" class="f"/><ellipse cx="12" cy="12" rx="4" ry="9"/></g><path d="M3 12h18"/>',
    news: '<circle class="s a-pop"' + O(12, 12) + ' cx="12" cy="12" r="2.4"/><path class="a-p1"' + O(12, 12) + ' d="M8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8"/>' +
      '<path class="a-p2"' + O(12, 12) + ' d="M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"/>',
    business: '<path class="f a-fade" style="stroke:none" d="M3 21v-6l5.5-5 4 3.5L21 5v16z"/><path class="a-draw" d="M3 15l5.5-5 4 3.5L21 5M15.5 5H21v5.5"/>',
    sport: '<g class="a-bob"><path class="f" d="M7 3h10v6.5a5 5 0 0 1-10 0z"/>' +
      '<path d="M7 5.5H4.2v1.3a3.3 3.3 0 0 0 3.3 3.3M17 5.5h2.8v1.3a3.3 3.3 0 0 1-3.3 3.3M12 14.5V18M8 21.5h8M9.5 18h5"/></g>',
    kino: '<rect class="f" x="3" y="10" width="18" height="11.5" rx="2"/><path class="a-clap"' + O(3, 10) + ' d="M3 10l17.2-4.6-.9-3.3L2.1 6.7z"/>',
    series: '<rect x="2.5" y="6.5" width="19" height="14.5" rx="2.5"/><path d="M8 2l4 4.5 4-4.5"/>' +
      '<rect class="f a-flick" style="stroke:none" x="5.5" y="9.5" width="13" height="8.5" rx="1"/>',
    shows: '<path class="a-spin"' + O(12, 12) + ' d="M20.5 12a8.5 8.5 0 1 1-2.5-6M20.5 2.5v4.2h-4.2"/><path class="s a-pop"' + O(12, 12) + ' d="M10 8.5l5.5 3.5-5.5 3.5z"/>',
    docs: '<circle class="s a-rise" cx="17.5" cy="6" r="2.5"/><path class="f" d="M1.5 20.5l7-10.5 4.5 6 3-3.8 6.5 8.3z"/>',
    kids: '<g class="a-tilt"' + O(12, 21) + '><path class="f" d="M5 9.2A2.9 2.9 0 1 1 8.3 5.9M15.7 5.9A2.9 2.9 0 1 1 19 9.2"/><circle cx="12" cy="13" r="8"/>' +
      '<circle class="s" cx="9.3" cy="12" r="1.1"/><circle class="s" cx="14.7" cy="12" r="1.1"/><ellipse class="f" cx="12" cy="16.2" rx="3.2" ry="2.3"/></g>',
    anime: '<g class="a-pop"' + O(12, 12) + '><path class="f" d="M2.5 4.5c4 1.6 15 1.6 19 0v3c-4 1.2-15 1.2-19 0z"/>' +
      '<path d="M4.5 11h15M7 7.8V21M17 7.8V21M12 7.8V11"/></g>',
    music: '<g class="a-bob"><path d="M9 18V5.5l11-2.5V16"/><circle class="f" cx="6" cy="18" r="3"/><circle class="f" cx="17" cy="16" r="3"/></g>',
    life: '<path class="f" d="M4 10h12.5v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16.5 11.5H18a2.75 2.75 0 0 1 0 5.5h-1.5"/>' +
      '<path class="a-st" d="M8.5 2.8c-1.2 1.5 1.2 2.4 0 4.2"/><path class="a-st2" d="M12.5 2.8c-1.2 1.5 1.2 2.4 0 4.2"/>'
  };

  var BY_NAME = {
    'All channels': 'all', 'Favorites': 'fav', 'Croatian': 'hr', 'Regional': 'regional', 'News': 'news',
    'Business': 'business', 'Sport': 'sport', 'Kino': 'kino', 'Series & Entertainment': 'series',
    '24/7 Shows': 'shows', 'Documentary': 'docs', 'Kids': 'kids', 'Anime': 'anime', 'Music': 'music', 'Lifestyle': 'life'
  };

  /* Icon for a Live TV group: by its key (__all, __fav, __search, __247), its name, or a globe for a free
     country group. Groups from the user's own provider get none (an empty slot keeps names aligned). */
  function group(g) {
    var id = g.key === '__all' ? 'all' : g.key === '__fav' ? 'fav' : g.key === '__search' ? 'search' : g.key === '__247' ? 'shows'
      : BY_NAME[g.name.replace(/^Free · /, '')] || (g.country ? 'country' : '');
    return '<svg class="gi" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[id] || '') + '</svg>';
  }

  App.Icons = { group: group };
})();
