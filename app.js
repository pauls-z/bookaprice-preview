// The rules of the list: distance, order, typical price and quick picks. Used twice, by
// scripts/build.js for the page as it is first shown and by src/app.js in the browser, so that both
// always agree. No page access in here.
//
// A row is { name, b, at, p }:
//   b   booking: 0 = call or write, 1 = book online, 2 = choose a free time online
//   at  addresses: [lat, lon, exact (1 or 0), text]
//   p   prices by option: { steel: [value, comparable (1 or 0)] }; a missing option = no price for it
var Logic = (function () {
  'use strict';
  var FIRST_PHONE = 6, FIRST_DESKTOP = 10; // rows shown before "Show more"

  // Straight-line distance in km.
  function km(aLat, aLon, bLat, bLon) {
    var rad = Math.PI / 180;
    var x = Math.pow(Math.sin((bLat - aLat) * rad / 2), 2)
      + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.pow(Math.sin((bLon - aLon) * rad / 2), 2);
    return 12742 * Math.asin(Math.sqrt(x));
  }
  // The address nearest to a place: { km, at } or null when none is known.
  function nearest(row, place) {
    if (!place || !row.at || !row.at.length) return null;
    return row.at.map(function (a) { return { km: km(place.lat, place.lon, a[0], a[1]), at: a }; })
      .sort(function (a, b) { return a.km - b.km; })[0];
  }
  function price(row, opt) { return row.p[opt] ? row.p[opt][0] : null; }
  function comparable(row, opt) { return row.p[opt] && row.p[opt][1] ? row.p[opt][0] : null; }
  function median(list) {
    if (!list.length) return null;
    var s = list.slice().sort(function (a, b) { return a - b; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function stats(rows, opt) {
    var v = rows.map(function (r) { return comparable(r, opt); }).filter(function (x) { return x !== null; });
    return { n: v.length, low: v.length ? Math.min.apply(null, v) : null, typical: v.length >= 5 ? Math.round(median(v) * 100) / 100 : null };
  }
  function far(row, place) { var n = nearest(row, place); return n ? n.km : Infinity; }
  function by(a, b) { return a === b ? 0 : a < b ? -1 : 1; }

  // The rows in the chosen order. Price: comparable prices first, then prices in another unit, then
  // rows without a price for this option. Equal prices: the nearer one first.
  function order(rows, s) {
    var rank = function (r) { return comparable(r, s.opt) !== null ? 0 : price(r, s.opt) !== null ? 1 : 2; };
    var cheap = function (a, b) {
      return rank(a) - rank(b) || by(price(a, s.opt) || 0, price(b, s.opt) || 0) || by(far(a, s.place), far(b, s.place)) || a.name.localeCompare(b.name, 'lv');
    };
    return rows.slice().sort(function (a, b) {
      if (s.sort === 'near') return by(far(a, s.place), far(b, s.place)) || cheap(a, b);
      if (s.sort === 'online') return b.b - a.b || cheap(a, b);
      return cheap(a, b);
    });
  }
  function matches(row, f) { return !(f.online && row.b < 1) && !(f.slots && row.b < 2); }

  // Quick picks, worked out only from price, distance and booking type. One provider can win in
  // several ways; it then gets one card with all its reasons.
  function picks(rows, s) {
    var priced = order(rows.filter(function (r) { return comparable(r, s.opt) !== null; }), { opt: s.opt, place: s.place, sort: 'price' });
    if (priced.length < 4) return [];
    var won = [];
    var add = function (row, why) {
      if (!row) return;
      var had = won.filter(function (w) { return w.row === row; })[0];
      if (had) had.why.push(why); else won.push({ row: row, why: [why] });
    };
    if (s.place) {
      add(order(priced, { opt: s.opt, place: s.place, sort: 'near' }).filter(function (r) { return r.at.length; })[0], 'near');
      add(priced.filter(function (r) { return far(r, s.place) <= 5; })[0], 'cheap5');
    } else add(priced[0], 'cheap');
    var timed = priced.filter(function (r) { return r.b === 2; })[0];
    if (timed) add(timed, 'slots'); else add(priced.filter(function (r) { return r.b === 1; })[0], 'online');
    return won.length > 1 ? won : []; // a single pick would only repeat the first row
  }

  // One quick pick as HTML. c = { opt, place, lang, T (texts), esc }.
  var ICON = ['phone', 'form', 'time'], BOOK = ['contact', 'online', 'slots'];
  function pickHtml(w, c) {
    var r = w.row, n = nearest(r, c.place), text = { near: 'pickNear', cheap5: 'pickCheap5', cheap: 'pickCheap', slots: 'pickSlots', online: 'pickOnline' };
    var why = w.why.map(function (k) { return c.T[text[k]]; }), first = why[0].split(' ')[0] + ' ';
    // "Cheapest within 5 km + with a choice of times": the shared first word is said once.
    return '<a class="pick" href="#r' + r.i + '"><span class="why">' + why.map(function (l, i) { return '<span>' + c.esc(i && l.indexOf(first) === 0 ? l.slice(first.length) : l) + '</span>'; }).join('')
      + '</span><b class="name">' + c.esc(r.name) + '</b><span class="meta"><b>' + c.esc(r.t[c.opt]) + '</b>' + (n ? '<span>' + c.esc(kmText(n, c.lang)) + '</span>' : '')
      + '<span class="bk"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-' + ICON[r.b] + '"/></svg><span>' + c.esc(c.T.booking[BOOK[r.b]]) + '</span></span></span></a>';
  }

  // "Show more": which rows wait behind the button, for phones and for wider screens.
  function late(i, total) { return { phone: total > FIRST_PHONE + 2 && i >= FIRST_PHONE, desktop: total > FIRST_DESKTOP + 2 && i >= FIRST_DESKTOP }; }

  function kmText(n, lang) {
    var t = n.km >= 9.95 ? String(Math.round(n.km)) : Math.max(n.km, 0.1).toFixed(1);
    return (n.at[2] ? '' : '≈ ') + (lang === 'lv' ? t.replace('.', ',') : t) + ' km';
  }
  // Latvian says "21 sniedzējs" but "22 sniedzēji"; English only "1 provider".
  function plural(n, lang) { return lang === 'lv' ? n % 10 === 1 && n % 100 !== 11 : n === 1; }
  function fill(s, v) { return s.replace(/\{(\w+)\}/g, function (_, k) { return k in v ? v[k] : '{' + k + '}'; }); }
  // Letters without marks, for searching: "Āgenskalns" is found by "agens".
  function plain(s) { return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

  return { km: km, nearest: nearest, price: price, comparable: comparable, stats: stats, order: order, matches: matches, picks: picks, pickHtml: pickHtml, late: late, kmText: kmText, plural: plural, fill: fill, plain: plain };
})();
if (typeof module !== 'undefined') module.exports = Logic;
// Page behaviour. The pages work without it; this adds sorting, filters, distances from another
// place, the map and the search on the home page. Built into app.js after src/logic.js.
(function () {
  'use strict';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var fill = Logic.fill;

  // ---------- Home page: search ----------
  var search = $('#search');
  if (search) {
    var q = $('#q'), tiles = $$('.tile');
    // "riepas" also finds "riepu": Latvian endings are cut from longer words.
    var stem = function (w) { return w.length > 6 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w; };
    // Second try, only when nothing was found: any Latvian ending, so "zobi" finds "zobu".
    var root = function (w) { return w.replace(/^(.{3,}?)(?:iem|[aeiu]m|[aeiou]s|[ae]i|ie|[aeiousm])$/, '$1'); };
    var having = function (words) {
      return tiles.filter(function (t) {
        var have = ' ' + t.dataset.words;
        return words.every(function (w) { return have.indexOf(' ' + w) >= 0; });
      });
    };
    var find = function () {
      var words = Logic.plain(q.value).split(/[^a-z0-9]+/).filter(Boolean);
      var hits = having(words.map(stem));
      if (!hits.length) hits = having(words.map(root));
      var none = words.length > 0 && !hits.length;
      tiles.forEach(function (t) { t.hidden = !none && hits.indexOf(t) < 0; });
      $$('.group').forEach(function (g) { g.hidden = !$('.tile:not([hidden])', g); });
      $('#nomatch').hidden = !none;
      var was = document.body.classList.contains('searching'), now = words.length > 0 && !none;
      document.body.classList.toggle('searching', now);
      // on phones the results go right under the field, above the on-screen keyboard
      if (now && !was && matchMedia('(max-width: 899px)').matches) search.scrollIntoView({ block: 'start' });
      return words.length && !none ? hits : [];
    };
    q.addEventListener('input', find);
    search.addEventListener('submit', function (e) {
      e.preventDefault();
      var hits = find();
      if (hits.length === 1) location.href = hits[0].href;
      else if (hits.length) hits[0].focus();
      else q.focus();
    });
    find(); // the browser may bring back the text when you return to the page
  }

  // ---------- Service page ----------
  var box = $('#data');
  if (!box) return;
  var D = JSON.parse(box.textContent), T = D.T, rows = D.rows;
  var listEl = $('#list'), li = rows.map(function (r) { return document.getElementById('r' + r.i); });
  var priced = rows.slice(0, D.nPriced), bare = rows.slice(D.nPriced);
  var places = D.places.map(function (p) { return { id: p[0], name: p[1], lat: p[2], lon: p[3] }; });
  var state = { opt: D.opts[0], sort: 'price', place: places[0] || null, online: false, slots: false, open: false, view: 'list' };
  var KEY = 'place';

  function remember(id) { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch (e) { /* storage is off */ } }
  function recalled() {
    try {
      var id = localStorage.getItem(KEY);
      if (id === 'off') return null;
      return places.filter(function (p) { return p.id === id; })[0] || places[0];
    } catch (e) { return places[0]; }
  }

  function placeText(r) {
    var n = Logic.nearest(r, state.place), el = li[r.i];
    if (D.visit) return;
    $('.dist', el).textContent = n ? Logic.kmText(n, D.lang) : '';
    if (r.n) $('.addr', el).textContent = n ? fill(T.branchesNear, { n: r.n, a: n.at[3] }) : fill(T.branches, { n: r.n });
  }

  function render() {
    var shown = Logic.order(priced, state).filter(function (r) { return Logic.matches(r, state); });
    var bareShown = bare.filter(function (r) { return Logic.matches(r, state); });
    var filtered = state.online || state.slots;
    rows.forEach(placeText);

    // the list, with the request note kept after the fourth row
    if (listEl) {
      var ask = $('#ask');
      priced.forEach(function (r) { li[r.i].hidden = shown.indexOf(r) < 0; });
      shown.forEach(function (r, i) {
        var l = state.open ? {} : Logic.late(i, shown.length), el = li[r.i];
        el.classList.toggle('late-phone', Boolean(l.phone));
        el.classList.toggle('late-wide', Boolean(l.desktop));
        listEl.appendChild(el);
        if (ask && i === Math.min(3, shown.length - 1)) listEl.appendChild(ask);
      });
      var hiddenBy = function (k) { return state.open ? 0 : shown.filter(function (r, i) { return Logic.late(i, shown.length)[k]; }).length; };
      var phone = hiddenBy('phone'), wide = hiddenBy('desktop'), more = $('#more');
      more.hidden = !phone && !wide;
      more.classList.toggle('phone-only', phone > 0 && !wide);
      $('.on-phone', more).textContent = fill(T.showMore, { n: phone });
      $('.on-wide', more).textContent = fill(T.showMore, { n: wide });
      $('#table').hidden = !shown.length;
    }
    if (bare.length) {
      Logic.order(bare, { opt: state.opt, place: state.place, sort: state.sort === 'price' ? 'near' : state.sort }).forEach(function (r) { $('#bare').appendChild(li[r.i]); });
      bare.forEach(function (r) { li[r.i].hidden = bareShown.indexOf(r) < 0; });
      $('#none').hidden = !bareShown.length;
    }
    $('#nomatch').hidden = shown.length + bareShown.length > 0;

    // prices for the chosen option
    $$('[data-opt]').forEach(function (el) { el.classList.toggle('on', el.dataset.opt === state.opt); });
    $$('[data-set-opt]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.setOpt === state.opt)); });

    // quick picks
    var won = Logic.picks(priced, state);
    $('#quick').hidden = !won.length;
    $('#picks').innerHTML = won.map(function (w) { return Logic.pickHtml(w, { opt: state.opt, place: state.place, lang: D.lang, T: T, esc: esc }); }).join('');

    // controls
    var withPrice = shown.filter(function (r) { return Logic.price(r, state.opt) !== null; }).length;
    $('#count').textContent = filtered ? fill(T.countShown, { n: shown.length + bareShown.length, m: rows.length }) : fill(T.countAll, { n: withPrice, m: rows.length });
    $$('[data-filter]').forEach(function (b) { b.setAttribute('aria-pressed', String(state[b.dataset.filter])); });
    var sort = $('#sort');
    sort.value = state.sort;
    if (!D.visit) {
      var name = state.place && state.place.name;
      $('#sort option[value=near]').disabled = !state.place;
      $('.chip.place').classList.toggle('on', Boolean(state.place));
      $('#place span').textContent = name || T.placeChoose;
      $('#place').setAttribute('aria-label', name ? fill(T.placeChange, { place: name }) : T.placeChoose);
      $('#place-clear').hidden = !state.place;
      var from = $('.from-place');
      from.textContent = name ? fill(T.fromPlace, { place: name }) : '';
      $('#dist-head').textContent = name ? T.colDistance : '';
      $$('[data-place]').forEach(function (b) { b.setAttribute('aria-pressed', String(places[b.dataset.place] === state.place)); });
      $$('[data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.view === state.view)); });
      $('#list-view').hidden = state.view !== 'list';
      $('#map-view').hidden = state.view !== 'map';
      if (state.view === 'map') MapView.draw(shown.concat(bareShown));
    }
  }
  function set(change) {
    for (var k in change) state[k] = change[k];
    if (!state.place && state.sort === 'near') state.sort = 'price';
    render();
  }

  $$('[data-set-opt]').forEach(function (b) { b.addEventListener('click', function () { set({ opt: b.dataset.setOpt }); }); });
  $$('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      var c = {}; c[b.dataset.filter] = !state[b.dataset.filter];
      set(c);
    });
  });
  $('#sort').addEventListener('change', function () { set({ sort: this.value }); });
  $('#clear').addEventListener('click', function () { set({ online: false, slots: false }); });
  if ($('#more')) {
    $('#more').addEventListener('click', function () {
      var first = $$('.row:not([hidden])', listEl).filter(function (el) { return !el.offsetParent; })[0];
      set({ open: true });
      if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); }
    });
  }

  // "How we know" opens the panel inside the row (or inside the card on the map).
  function toggle(a, open) {
    var row = a.closest('.row');
    var now = open === undefined ? !row.classList.contains('open') : open;
    row.classList.toggle('open', now);
    a.setAttribute('aria-expanded', String(now));
  }
  $$('a.how').forEach(function (a) { a.setAttribute('role', 'button'); a.setAttribute('aria-expanded', 'false'); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a.how');
    if (a) { e.preventDefault(); toggle(a); return; }
    var pick = e.target.closest('a.pick');
    if (pick) { e.preventDefault(); go(Number(pick.getAttribute('href').slice(2))); return; }
    // a list of phone numbers closes when you press elsewhere
    $$('details.call[open]').forEach(function (d) { if (!d.contains(e.target)) d.open = false; });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === ' ' && e.target.matches && e.target.matches('a.how')) { e.preventDefault(); toggle(e.target); }
    if (e.key === 'Escape') $$('details.call[open]').forEach(function (d) { d.open = false; $('summary', d).focus(); });
  });
  // From a quick pick to its row, whatever is filtered or folded away.
  function go(i) {
    var r = rows[i];
    set({ view: 'list', open: state.open || !li[i].offsetParent, online: state.online && Logic.matches(r, { online: true }), slots: state.slots && Logic.matches(r, { slots: true }) });
    var el = li[i];
    el.tabIndex = -1;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
    el.classList.remove('flash');
    void el.offsetWidth; // restarts the highlight
    el.classList.add('flash');
  }

  // ---------- Place picker ----------
  if (!D.visit) {
    var dlg = $('#places'), note = $('#geo-note'), find2 = $('#place-search');
    var filterAreas = function () {
      var w = Logic.plain(find2.value.trim()), any = false;
      $$('[data-place]').forEach(function (b) {
        var hit = w ? Logic.plain(b.textContent).indexOf(w) >= 0 : !b.classList.contains('extra');
        b.hidden = !hit;
        any = any || hit;
      });
      $('#place-none').hidden = any;
    };
    $('#place').addEventListener('click', function () {
      find2.value = ''; filterAreas();
      note.textContent = T.placeGeoNote; note.classList.remove('warn');
      dlg.showModal();
    });
    $('#place-clear').addEventListener('click', function () { remember('off'); set({ place: null }); $('#place').focus(); });
    find2.addEventListener('input', filterAreas);
    find2.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var hit = $('[data-place]:not([hidden])');
      if (hit && find2.value.trim()) hit.click();
    });
    $$('[data-place]').forEach(function (b) {
      b.addEventListener('click', function () { var p = places[b.dataset.place]; remember(p.id); dlg.close(); set({ place: p }); });
    });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    $('#geo').addEventListener('click', function () {
      var failed = function () { note.textContent = T.placeFailed; note.classList.add('warn'); };
      if (!navigator.geolocation) return failed();
      note.textContent = T.placeWait; note.classList.remove('warn');
      navigator.geolocation.getCurrentPosition(function (pos) {
        // used on this page only: never sent and never stored
        dlg.close();
        set({ place: { id: 'me', name: T.placeMe, lat: pos.coords.latitude, lon: pos.coords.longitude } });
      }, failed, { timeout: 10000, maximumAge: 300000 });
    });
    $$('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        set({ view: b.dataset.view });
        if (state.view === 'map') $('.tools').scrollIntoView({ block: 'start' });
        var other = $('[data-view="' + (state.view === 'map' ? 'list' : 'map') + '"]');
        if (b.offsetParent === null) other.focus(); // on phones only the other button is visible
      });
    });
  }

  // ---------- Map ----------
  var MapView = (function () {
    var map, layer, here, sel = null, drawn = [], loading, moving = false;
    function load() {
      if (!loading) {
        loading = new Promise(function (ok, no) {
          var css = document.createElement('link'), js = document.createElement('script');
          css.rel = 'stylesheet'; css.href = D.base + '/vendor/leaflet/leaflet.css';
          js.src = D.base + '/vendor/leaflet/leaflet.js';
          css.onload = function () { document.head.appendChild(js); };
          js.onload = ok; js.onerror = css.onerror = no;
          document.head.appendChild(css);
        });
      }
      return loading;
    }
    function start() {
      map = L.map('map', { zoomControl: false, scrollWheelZoom: false });
      L.control.zoom({ position: 'topright' }).addTo(map);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
      map.attributionControl.setPrefix(false);
      if (matchMedia('(max-width: 899px)').matches) map.attributionControl.setPosition('topleft'); // the card covers the bottom
      map.on('focus click', function () { map.scrollWheelZoom.enable(); });
      map.on('zoomend', pins);
      layer = L.layerGroup().addTo(map);
    }
    // One pin per address, with its price. Where pins would cover each other, the cheaper one keeps
    // its label and the others become dots; zooming in opens them again.
    function pins() {
      if (moving) return;
      layer.clearLayers();
      var taken = [], list = drawn.slice().sort(function (a, b) {
        return (b === sel) - (a === sel) || (a.v === null) - (b.v === null) || a.v - b.v;
      });
      list.forEach(function (d) {
        var c = map.latLngToLayerPoint([d.at[0], d.at[1]]), w = d.text ? d.text.length * 8 + 26 : 0;
        var hit = !d.text || taken.some(function (o) { return Math.abs(o.x - c.x) < (o.w + w) / 2 + 2 && Math.abs(o.y - c.y) < 36; });
        var dot = hit && d !== sel;
        if (!dot) taken.push({ x: c.x, y: c.y, w: w || 40 });
        var label = dot || !d.text ? '' : esc(d.text);
        var m = L.marker([d.at[0], d.at[1]], {
          icon: L.divIcon({ className: 'pin' + (label ? '' : ' dot') + (d.v === null ? ' grey' : '') + (d === sel ? ' sel' : ''), html: '<span>' + label + '</span>', iconSize: null }),
          keyboard: true, riseOnHover: true, zIndexOffset: d === sel ? 2000 : dot ? 0 : 1000,
        }).addTo(layer).on('click', function () { choose(d); });
        var el = m.getElement();
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', d.r.name + ', ' + d.at[3] + ', ' + (d.text || T.noPriceShort));
        if (d === sel) el.setAttribute('aria-current', 'true');
      });
    }
    // The card under the map is a copy of the provider's row, for the chosen address.
    function choose(d) {
      sel = d;
      pins();
      var copy = li[d.r.i].cloneNode(true), card = $('#map-card');
      copy.removeAttribute('id'); copy.hidden = false;
      copy.classList.remove('late-phone', 'late-wide', 'flash', 'open');
      copy.classList.add('row');
      $$('[id]', copy).forEach(function (el) { el.removeAttribute('id'); });
      var n = Logic.nearest({ at: [d.at] }, state.place);
      $('.dist', copy).textContent = n ? Logic.kmText(n, D.lang) : '';
      $('.addr', copy).textContent = d.at[3];
      card.innerHTML = '';
      var ul = document.createElement('div');
      ul.className = 'table visit'; ul.appendChild(copy);
      card.appendChild(ul);
      var focus = $('.pin.sel');
      if (focus) focus.focus({ preventScroll: true });
      map.panInside([d.at[0], d.at[1]], { paddingTopLeft: [60, 60], paddingBottomRight: [60, card.offsetHeight + 40] });
    }
    function draw(shown) {
      var info = $('#map-note');
      if (!map) info.textContent = T.mapWait;
      load().then(function () {
        if (state.view !== 'map') return;
        var fresh = !map;
        if (fresh) start();
        map.invalidateSize();
        var kept = sel;
        sel = null; drawn = [];
        shown.forEach(function (r) {
          r.at.forEach(function (at) {
            var d = { r: r, at: at, v: Logic.price(r, state.opt), text: r.t[state.opt] || '' };
            if (kept && kept.r === r && kept.at === at) sel = d;
            drawn.push(d);
          });
        });
        var key = JSON.stringify([state.place && [state.place.lat, state.place.lon], state.online, state.slots]);
        if (fresh || draw.key !== key) {
          draw.key = key;
          var near = drawn.filter(function (d) { return state.place && Logic.km(state.place.lat, state.place.lon, d.at[0], d.at[1]) <= 7; });
          var use = near.length >= 3 ? near : drawn;
          moving = true;
          if (use.length) map.fitBounds(use.map(function (d) { return [d.at[0], d.at[1]]; }), { padding: [44, 36], maxZoom: 14, animate: false });
          else map.setView([places[0].lat, places[0].lon], 11);
          moving = false;
        }
        if (here) here.remove();
        here = null;
        if (state.place) {
          here = L.circleMarker([state.place.lat, state.place.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1c3703', fillOpacity: 1, interactive: false })
            .bindTooltip(esc(state.place.name), { permanent: true, direction: 'bottom', offset: [0, 6], className: 'here' }).addTo(map);
        }
        if (sel) choose(sel); else { pins(); $('#map-card').innerHTML = drawn.length ? '<p class="hint">' + esc(T.mapHint) + '</p>' : ''; }
        var missing = shown.filter(function (r) { return !r.at.length; }).map(function (r) { return r.name; });
        info.textContent = missing.length ? fill(T.mapMissing, { names: missing.join(', ') }) : '';
      }).catch(function (e) { loading = null; info.textContent = T.mapFailed; if (e instanceof Error) console.error(e); });
    }
    return { draw: draw };
  })();

  if (!D.visit) state.place = recalled();
  // Coming back with the browser's Back button keeps what the page looked like only if we draw it again.
  render();
  if (/^#w\d+$/.test(location.hash)) { var a = $('a.how[href="' + location.hash + '"]'); if (a) { go(Number(location.hash.slice(2))); toggle(a, true); } }
})();
