// The rules of the list: distance, order, typical price and quick picks. Used twice, by
// scripts/build.js for the page as it is first shown and by src/app.js in the browser, so that both
// always agree. No page access in here.
//
// A row is { name, b, at, p }:
//   b   booking: 0 = call or write, 1 = book online, 2 = choose a free time online
//   at  addresses: [lat, lon, exact (1 or 0), text, opening hours of a branch as in h]
//   p   prices by option: { steel: [value, comparable (1 or 0), highest] }; a missing option = no price for it.
//       highest = the most it can cost; 0 for a price that starts "from"
//   h   opening hours, Monday first: [[540, 1200], …] in minutes, [] = closed, null = not known
//   g   Google's rating: [stars, number of ratings]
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

  // Google's rating for sorting: g = [stars, number of ratings]. Few ratings say little, so those rows come after.
  function stars(r) { return !r.g ? 0 : r.g[1] < 10 ? r.g[0] / 10 : r.g[0]; }

  // Well rated: enough people, and a high mark.
  function rated(r, least, people) { return Boolean(r.g) && r.g[0] >= least && r.g[1] >= people; }
  // A price next to the typical one: low, middle or high. Up to 15 % either way is "middle".
  function level(value, typical) { return value <= typical * 0.85 ? 'low' : value >= typical * 1.15 ? 'high' : 'mid'; }

  // "Is my price fair?": a price somebody was offered, next to the comparable ones. Null when there are too few.
  function fair(rows, opt, value) {
    var s = stats(rows, opt);
    if (s.typical === null || !(value > 0)) return null;
    return { n: s.n, cheaper: rows.filter(function (r) { var c = comparable(r, opt); return c !== null && c < value; }).length, level: level(value, s.typical) };
  }

  // ---------- Opening hours ----------
  // The time in Latvia, wherever the visitor is: { day: 0 = Monday, min, holiday(days from today) }.
  function clock(date) {
    var p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Riga', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(date).forEach(function (x) { p[x.type] = Number(x.value); });
    var at = Date.UTC(p.year, p.month - 1, p.day);
    return { day: (new Date(at).getUTCDay() + 6) % 7, min: p.hour * 60 + p.minute, holiday: function (n) { return holiday(new Date(at + (n || 0) * 864e5)); } };
  }
  // Latvian public holidays, when published hours often do not hold.
  function holiday(d) {
    var y = d.getUTCFullYear(), md = (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
    if ([101, 501, 504, 623, 624, 1118, 1224, 1225, 1226, 1231].indexOf(md) >= 0) return true;
    // 4 May and 18 November on a weekend: the next Monday is off
    if (d.getUTCDay() === 1 && [505, 506, 1119, 1120].indexOf(md) >= 0) return true;
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, e = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    var l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - e - c % 4) % 7, m = Math.floor((a + 11 * e + 22 * l) / 451), n = e + l - 7 * m + 114;
    var days = Math.round((d.getTime() - Date.UTC(y, Math.floor(n / 31) - 1, n % 31 + 1)) / 864e5); // from Easter Sunday
    return days === -2 || days === 0 || days === 1;
  }
  function hm(min) { return Math.floor(min / 60) + ':' + ('0' + min % 60).slice(-2); }
  function hoursText(day) { return day.map(function (x) { return hm(x[0]) + '–' + hm(x[1]); }).join(', '); }
  // A chain has hours by address, as the fifth item of "at"; those of the nearest address count.
  function hoursOf(r, place) { var n = r.h ? null : nearest(r, place); return r.h || (n && n.at[4]) || null; }
  // What to say about a row now: { open, k: text key, t: time, d: day } or null when today's hours are not known.
  function status(h, now) {
    var today = h && h[now.day];
    if (!today) return null;
    if (h.every(function (d) { return d && d.length === 1 && d[0][0] === 0 && d[0][1] === 1440; })) return { open: true, k: 'always' };
    if (now.holiday(0)) return today.length ? { open: false, k: 'usual', t: hoursText(today) } : null;
    var i, x;
    for (i = 0; i < today.length; i++) {
      x = today[i];
      if (now.min >= x[0] && now.min < x[1]) return x[0] === 0 && x[1] === 1440 ? { open: true, k: 'always' } : { open: true, k: 'until', t: hm(x[1]) };
      if (now.min < x[0]) return { open: false, k: 'today', t: hm(x[0]) };
    }
    for (i = 1; i < 8; i++) {
      x = h[(now.day + i) % 7];
      if (!x || now.holiday(i)) break;
      if (x.length) return { open: false, k: i === 1 ? 'tomorrow' : 'on', t: hm(x[0][0]), d: (now.day + i) % 7 };
    }
    return { open: false, k: 'closed' };
  }

  // The rows in the chosen order. Price: comparable prices first, then prices in another unit, then
  // rows without a price for this option. Equal prices: the nearer one first.
  function order(rows, s) {
    var rank = function (r) { return comparable(r, s.opt) !== null ? 0 : price(r, s.opt) !== null ? 1 : 2; };
    var cheap = function (a, b) {
      return rank(a) - rank(b) || by(price(a, s.opt) || 0, price(b, s.opt) || 0) || by(far(a, s.place), far(b, s.place)) || a.name.localeCompare(b.name, 'lv');
    };
    return rows.slice().sort(function (a, b) {
      // no price for the chosen option: after those that have one
      if (s.sort !== 'price' && (price(a, s.opt) === null) !== (price(b, s.opt) === null)) return price(a, s.opt) === null ? 1 : -1;
      if (s.sort === 'near') return by(far(a, s.place), far(b, s.place)) || cheap(a, b);
      if (s.sort === 'rating') return by(stars(b), stars(a)) || by(b.g ? b.g[1] : 0, a.g ? a.g[1] : 0) || cheap(a, b);
      if (s.sort === 'online') return b.b - a.b || cheap(a, b);
      return cheap(a, b);
    });
  }
  // f.facts: ids of facts that a row must all have ("No appointment needed").
  function matches(row, f) {
    return !(f.online && row.b < 1) && !(f.slots && row.b < 2) && !(f.top && !rated(row, 4.5, 10))
      && !(f.now && !(status(hoursOf(row, f.place), f.clock) || {}).open)
      && (f.facts || []).every(function (id) { return (row.f || []).indexOf(id) >= 0; });
  }

  // Quick picks, worked out only from price, distance, booking type and Google's rating. A pick must not
  // cost more than the typical price: the nearest place at twice the price helps nobody. One provider can win in
  // several ways; it then gets one card with all its reasons.
  // Only rows that pass the visitor's filters can win; the typical price stays that of all rows.
  function picks(rows, s) {
    var priced = order(rows.filter(function (r) { return comparable(r, s.opt) !== null && matches(r, s); }), { opt: s.opt, place: s.place, sort: 'price' });
    if (priced.length < 4) return [];
    var typical = stats(rows, s.opt).typical, won = [];
    var close = function (r) { return !s.place || far(r, s.place) <= 5; };
    // The highest price is known and not above the typical one.
    var fair = function (r) { var top = r.p[s.opt][2]; return typical === null || (top > 0 && top <= typical); };
    // The lowest price of a wide range ("20–70 €") does not make a place cheap.
    var cheap = priced.filter(function (r) { var top = r.p[s.opt][2]; return typical === null || (top || r.p[s.opt][0]) <= typical; });
    var add = function (row, why) {
      if (!row) return;
      var had = won.filter(function (w) { return w.row === row; })[0];
      if (had) had.why.push(why); else won.push({ row: row, why: [why] });
    };
    if (typical !== null) add(priced.filter(function (r) { return rated(r, 4.7, 20) && fair(r) && close(r); })[0], 'good');
    if (s.place) {
      add(order(priced.filter(fair), { opt: s.opt, place: s.place, sort: 'near' }).filter(function (r) { return r.at.length; })[0], 'near');
      add(cheap.filter(close)[0], 'cheap5');
    } else add(cheap[0], 'cheap');
    var timed = cheap.filter(function (r) { return r.b === 2; })[0];
    if (timed) add(timed, 'slots'); else add(cheap.filter(function (r) { return r.b === 1; })[0], 'online');
    return won.length > 1 ? won : []; // a single pick would only repeat the first row
  }

  // One quick pick as HTML. c = { opt, place, lang, T (texts), esc }.
  var ICON = ['phone', 'form', 'time'], BOOK = ['contact', 'online', 'slots'];
  function pickHtml(w, c) {
    var r = w.row, n = nearest(r, c.place), text = { good: c.place ? 'pickGood5' : 'pickGood', near: 'pickNear', cheap5: 'pickCheap5', cheap: 'pickCheap', slots: 'pickSlots', online: 'pickOnline' };
    var why = w.why.map(function (k) { return c.T[text[k]]; }), first = why[0].split(' ')[0] + ' ';
    var mark = r.g ? '<span class="mark"><span aria-hidden="true">★</span> ' + (c.lang === 'lv' ? r.g[0].toFixed(1).replace('.', ',') : r.g[0].toFixed(1)) + ' Google</span>' : '';
    // "Cheapest within 5 km + with a choice of times": the shared first word is said once.
    return '<a class="pick" href="#r' + r.i + '"><span class="why">' + why.map(function (l, i) { return '<span>' + c.esc(i && l.indexOf(first) === 0 ? l.slice(first.length) : l) + '</span>'; }).join('')
      + '</span><b class="name">' + c.esc(r.name) + '</b><span class="meta"><b>' + c.esc(r.t[c.opt]) + '</b>' + mark + (n ? '<span>' + c.esc(kmText(n, c.lang)) + '</span>' : '')
      + '<span class="bk"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-' + ICON[r.b] + '"/></svg><span>' + c.esc(c.T.booking[BOOK[r.b]]) + '</span></span></span></a>';
  }

  // "Show more": which rows wait behind the button, for phones and for wider screens.
  function late(i, total, few) {
    var p = few ? 4 : FIRST_PHONE, d = few ? 6 : FIRST_DESKTOP;
    return { phone: total > p + 2 && i >= p, desktop: total > d + 2 && i >= d };
  }

  function kmText(n, lang) {
    var t = n.km >= 9.95 ? String(Math.round(n.km)) : Math.max(n.km, 0.1).toFixed(1);
    return (n.at[2] ? '' : '≈ ') + (lang === 'lv' ? t.replace('.', ',') : t) + ' km';
  }
  // Latvian says "21 sniedzējs" but "22 sniedzēji"; English only "1 provider".
  function plural(n, lang) { return lang === 'lv' ? n % 10 === 1 && n % 100 !== 11 : n === 1; }
  function fill(s, v) { return s.replace(/\{(\w+)\}/g, function (_, k) { return k in v ? v[k] : '{' + k + '}'; }); }
  // Letters without marks, for searching: "Āgenskalns" is found by "agens".
  function plain(s) { return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

  // ---------- Street search ----------
  // book = { areas: ["", "Mārupe", …], streets: [[name, area, odd side, even side], …] } from
  // scripts/streets.js. A side is [number, lat, lon, number, lat, lon, …] in ten-thousandths of a degree.
  function between(side, nr) {
    for (var i = 0; i + 5 < side.length && side[i + 3] < nr; i += 3);
    var a = side.slice(i, i + 3), b = side.length > i + 3 ? side.slice(i + 3, i + 6) : a;
    var f = b[0] === a[0] ? 0 : Math.max(0, Math.min(1, (nr - a[0]) / (b[0] - a[0])));
    return { lat: 56 + (a[1] + (b[1] - a[1]) * f) / 1e4, lon: 23 + (a[2] + (b[2] - a[2]) * f) / 1e4 };
  }
  // Where a house number is; without a number, the middle of the street.
  function house(street, nr) {
    var odd = street[2], even = street[3], side = nr % 2 ? odd : even;
    if (!side.length) side = side === odd ? even : odd;
    if (nr) return between(side, nr);
    side = odd.length > even.length ? odd : even;
    var m = Math.floor(side.length / 6) * 3;
    return { lat: 56 + side[m + 1] / 1e4, lon: 23 + side[m + 2] / 1e4 };
  }
  // "brivibas 201" finds "Brīvības gatve 201". Every word must start a word of the street or its area.
  function streets(book, text, max) {
    var words = plain(text).split(/[\s,.;/-]+/).filter(function (w) { return w && !/^(lv|k|\d{4})$/.test(w); });
    if (!words.join('').match(/[a-z]{2}|\d+[a-z ]/)) return [];
    var found = [];
    book.streets.forEach(function (s) {
      var name = plain(s[0]).split(/[\s.-]+/), area = s[1] ? plain(book.areas[s[1]]).split(/\s+/) : ['riga'], nr = 0, hits = 0, whole = 0, rest = name.slice();
      for (var i = 0; i < words.length; i++) {
        var w = words[i], at = -1;
        for (var j = 0; j < rest.length && at < 0; j++) if (rest[j] === w || (!/^\d/.test(w) && rest[j].indexOf(w) === 0)) at = j;
        if (at >= 0) { if (!/^(iela|gatve|prospekts|bulvaris|dambis|cels)$/.test(w)) { hits++; if (rest[at] === w) whole = 1; } rest.splice(at, 1); } else if (/^\d+[a-z]?$/.test(w) && hits) { if (!nr) nr = w; } else if (!area.some(function (a) { return a.indexOf(w) === 0; })) return;
      }
      if (hits) found.push({ s: s, nr: nr, rank: (name[0].indexOf(words[0]) === 0 ? 0 : 1) + (rest.length > 1 ? 1 : 0) + (s[1] ? 0.5 : 0) - whole * 1.5 });
    });
    // "Brīvības 201" is on Brīvības gatve: streets that end long before the number are left out
    var last = function (s) { return Math.max(s[2][s[2].length - 3] || 0, s[3][s[3].length - 3] || 0); };
    var fits = found.filter(function (f) { return !f.nr || parseInt(f.nr, 10) <= last(f.s) + 2; });
    if (fits.length) found = fits; else found.forEach(function (f) { f.nr = 0; });
    found.sort(function (a, b) { return a.rank - b.rank || a.s[0].length - b.s[0].length || a.s[0].localeCompare(b.s[0], 'lv'); });
    return found.slice(0, max).map(function (f) {
      var p = house(f.s, parseInt(f.nr, 10) || 0);
      return { name: f.s[0] + (f.nr ? ' ' + f.nr.toUpperCase() : ''), area: book.areas[f.s[1]], lat: p.lat, lon: p.lon };
    });
  }

  return { house: house, streets: streets, km: km, nearest: nearest, price: price, comparable: comparable, stats: stats, order: order, matches: matches, level: level, fair: fair, clock: clock, status: status, hoursOf: hoursOf, hoursText: hoursText, picks: picks, pickHtml: pickHtml, late: late, kmText: kmText, plural: plural, fill: fill, plain: plain };
})();
if (typeof module !== 'undefined') module.exports = Logic;
// Page behaviour. The pages work without it; this adds sorting, filters, distances from another
// place, the map and the search on the home page. Built into app.js after src/logic.js.
(function () {
  'use strict';
  var campaign = (/[?&]utm_campaign=([a-z0-9_-]{1,40})(?=&|#|$)/i.exec(location.search) || [])[1] || ''; // read before the page tidies its address
  var tell = typeof Count === 'function' ? Count : function () { /* statistics are off, see src/count.js */ };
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
      var words = Logic.plain(q.value).split(/[^a-z0-9\u0400-\u04ff]+/).filter(Boolean);
      var hits = having(words.map(stem)), near = false;
      if (!hits.length) hits = having(words.map(root));
      // "ūdens tek zem izlietnes": no service has every word, so take those with the most of them.
      if (!hits.length && words.length > 1) {
        var long = words.filter(function (w) { return w.length > 2; });
        var score = tiles.map(function (t) { return long.filter(function (w) { return having([stem(w)]).indexOf(t) >= 0 || having([root(w)]).indexOf(t) >= 0; }).length; });
        var top = Math.max.apply(null, score);
        if (top > 0) { hits = tiles.filter(function (t, i) { return score[i] === top; }); near = true; }
      }
      var none = words.length > 0 && !hits.length;
      // "bērnu frizieris" opens the hairdressers with "Arī bērniem" already on
      tiles.forEach(function (t) {
        var on = (t.dataset.facts ? t.dataset.facts.split(';') : []).filter(function (f) {
          var p = f.split(':');
          return words.some(function (w) { return p[1].split(' ').some(function (x) { return x === w || (w.length > 4 && x.indexOf(stem(w)) === 0); }); });
        }).map(function (f) { return f.split(':')[0]; });
        t.href = t.getAttribute('href').split('?')[0] + (on.length ? '?' + [on.filter(function (x) { return x.indexOf('o=') < 0; }), on.filter(function (x) { return x.indexOf('o=') === 0; }).slice(0, 1)].filter(function (x) { return x.length; }).map(function (x) { return x[0].indexOf('o=') === 0 ? x[0] : 'f=' + x.join(','); }).join('&') : '');
      });
      tiles.forEach(function (t) { t.hidden = !none && hits.indexOf(t) < 0; });
      $('#popular').hidden = words.length > 0 && !none; // its services are in the groups below too
      $$('.group').forEach(function (g) { g.hidden = !$('.tile:not([hidden])', g); });
      $('#nomatch').hidden = !none && !near;
      if (tell.search) tell.search(q.value, none ? 'nothing' : near ? 'close' : 'yes');
      $('#nomatch').textContent = $('#nomatch').dataset[near ? 'near' : 'none'];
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
      if (hits.length === 1) location.assign(hits[0].href);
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
  var state = { opt: D.opts[0], sort: D.visit ? 'price' : 'near', place: places[0] || null, online: false, slots: false, top: false, now: false, facts: [], open: false, openBare: false, view: 'list' };
  var KEY = 'place', sorted = false, asking = false;

  // An area is kept by its id, a typed address as text and coordinates; the own location never.
  function remember(id) { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch (e) { /* storage is off */ } }
  function recalled() {
    try {
      var id = localStorage.getItem(KEY);
      if (id === 'off') return null;
      if (id && id.charAt(0) === '{') { var a = JSON.parse(id); return isFinite(a.lat) && isFinite(a.lon) && a.name ? { id: 'typed', name: String(a.name), lat: a.lat, lon: a.lon } : places[0]; }
      return places.filter(function (p) { return p.id === id; })[0] || places[0];
    } catch (e) { return places[0]; }
  }

  function placeText(r) {
    var n = Logic.nearest(r, state.place), el = li[r.i];
    if (D.visit) return;
    $('.dist', el).textContent = n ? Logic.kmText(n, D.lang) : '';
    if (r.n) $('.addr', el).textContent = n ? fill(T.branchesNear, { n: r.n, a: n.at[3] }) : fill(T.branches, { n: r.n });
  }

  // Long lists show their first rows and a "show more" button. How many depends on the screen.
  function fold(list, more, open, few) {
    var n = { phone: 0, desktop: 0 };
    list.forEach(function (r, i) {
      var l = open ? {} : Logic.late(i, list.length, few), el = li[r.i];
      el.classList.toggle('late-phone', Boolean(l.phone));
      el.classList.toggle('late-wide', Boolean(l.desktop));
      if (l.phone) n.phone++;
      if (l.desktop) n.desktop++;
    });
    more.hidden = !n.phone && !n.desktop;
    more.classList.toggle('phone-only', n.phone > 0 && !n.desktop);
    $('.on-phone', more).textContent = fill(T.showMore, { n: n.phone });
    $('.on-wide', more).textContent = fill(T.showMore, { n: n.desktop });
  }

  // "Open until 20:00", by the clock in Latvia.
  function hoursLine(r) { sayHours($('.hrs', li[r.i]), Logic.hoursOf(r, state.place)); }
  function sayHours(el, h) {
    var s = Logic.status(h, state.clock);
    if (!el) return;
    el.textContent = s ? fill(T.hours[s.k], { t: s.t, d: s.d === undefined ? '' : T.onDays[s.d] }) : '';
    el.classList.toggle('open-now', Boolean(s && s.open));
  }

  function render() {
    state.clock = Logic.clock(new Date());
    if (state.clock.holiday(0)) state.now = false; // on public holidays the usual hours prove nothing
    if (state.view === 'map') state.top = false; // Google's ratings may not be used next to a map
    var shown = Logic.order(priced, state).filter(function (r) { return Logic.matches(r, state); });
    var bareShown = bare.filter(function (r) { return Logic.matches(r, state); });
    var filtered = state.online || state.slots || state.top || state.now || state.facts.length > 0;
    rows.forEach(placeText);
    rows.forEach(hoursLine);

    // the list, with the request note kept after the fourth row
    if (listEl) {
      var ask = $('#ask');
      priced.forEach(function (r) { li[r.i].hidden = shown.indexOf(r) < 0; });
      shown.forEach(function (r, i) {
        listEl.appendChild(li[r.i]);
        if (ask && i === Math.min(3, shown.length - 1)) listEl.appendChild(ask);
      });
      fold(shown, $('#more'), state.open);
      $('#table').hidden = !shown.length;
    }
    if (bare.length) {
      Logic.order(bare, { opt: state.opt, place: state.place, sort: state.sort === 'price' ? 'near' : state.sort }).forEach(function (r) { $('#bare').appendChild(li[r.i]); });
      bare.forEach(function (r) { li[r.i].hidden = bareShown.indexOf(r) < 0; });
      fold(Logic.order(bareShown, { opt: state.opt, place: state.place, sort: state.sort === 'price' ? 'near' : state.sort }), $('#more-bare'), state.openBare, true);
      $('#none').hidden = !bareShown.length;
    }
    $('#nomatch').hidden = shown.length + bareShown.length > 0;
    var dead = shown.length + bareShown.length ? '' : ['now', 'top', 'online', 'slots'].filter(function (k) { return state[k]; }).concat(state.facts).join(', ');
    if (dead && dead !== render.dead) tell('empty', { filters: dead });
    render.dead = dead;

    // prices for the chosen option
    $$('[data-opt]').forEach(function (el) { el.classList.toggle('on', el.dataset.opt === state.opt); });
    $$('[data-set-opt]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.setOpt === state.opt)); });
    $$('[data-axis]').forEach(function (b) { b.setAttribute('aria-pressed', String(D.at[state.opt][b.dataset.axis] === b.dataset.v)); });

    // the price check belongs to one option: another option clears its answer
    if ($('#fair') && render.opt !== state.opt) {
      $('#fair').hidden = !D.typ[state.opt];
      $('#fair-out').textContent = ''; $('#fair-cheap').hidden = true;
      render.opt = state.opt;
    }

    // quick picks
    var won = Logic.picks(priced, state);
    $('#quick').hidden = !won.length || state.view === 'map';
    $('#picks').innerHTML = won.map(function (w) { return Logic.pickHtml(w, { opt: state.opt, place: state.place, lang: D.lang, T: T, esc: esc }); }).join('');

    // controls
    var withPrice = shown.filter(function (r) { return Logic.price(r, state.opt) !== null; }).length;
    $('#count').textContent = filtered ? fill(T.countShown, { n: shown.length + bareShown.length, m: rows.length }) : fill(T.countAll, { n: withPrice, m: rows.length });
    $$('[data-filter]').forEach(function (b) { b.setAttribute('aria-pressed', String(state[b.dataset.filter])); });
    if ($('[data-filter=now]')) $('[data-filter=now]').hidden = state.clock.holiday(0);
    if ($('[data-filter=top]')) $('[data-filter=top]').hidden = state.view === 'map';
    $$('[data-fact]').forEach(function (b) { b.setAttribute('aria-pressed', String(state.facts.indexOf(b.dataset.fact) >= 0)); });
    // a card always shows what the visitor filters by
    $$('.ticks li[data-f]').forEach(function (l) { l.classList.toggle('on', state.facts.indexOf(l.dataset.f) >= 0); });
    keepAddress();
    var sort = $('#sort');
    sort.value = state.sort;
    if (!D.visit) {
      var name = state.place && state.place.name;
      $('#sort option[value=near]').disabled = !state.place;
      $('.place-bar .field').classList.toggle('on', Boolean(state.place));
      $('#near').setAttribute('aria-pressed', String(Boolean(state.place && state.place.id === 'me')));
      $('#place span').textContent = name || T.placeChoose;
      $('#ask-place').hidden = !asking;
      $('#place-clear').hidden = !state.place;
      $('#dist-head').textContent = name ? T.colDistance : '';
      $$('[data-place]').forEach(function (b) { b.setAttribute('aria-pressed', String(places[b.dataset.place] === state.place)); });
      $$('[data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.view === state.view)); });
      $('#list-view').hidden = state.view !== 'list';
      $('#map-view').hidden = state.view !== 'map';
      if (state.view === 'map') MapView.draw(shown.concat(bareShown));
    }
  }
  // Filters stand in the page address, so that a link or the back button brings the same list. Never the place.
  function query(more) {
    var f = state.facts.concat(['now', 'top', 'online', 'slots'].filter(function (k) { return state[k]; })), p = [];
    if (f.length) p.push('f=' + f.join(','));
    if (state.opt !== D.opts[0]) p.push('o=' + state.opt);
    if (sorted) p.push('s=' + state.sort);
    return (more ? p.concat(more) : p).join('&');
  }
  function keepAddress() {
    var now = query();
    if (now !== location.search.slice(1)) try { history.replaceState(null, '', location.pathname + (now ? '?' + now : '') + location.hash); } catch (e) { /* a file on disk */ }
    $$('.langs a').forEach(function (a) { a.href = a.getAttribute('href').split('?')[0] + (now ? '?' + now : ''); });
  }
  function fromAddress() {
    var q = {};
    location.search.slice(1).split('&').forEach(function (x) { var i = x.indexOf('='); if (i > 0) q[x.slice(0, i)] = decodeURIComponent(x.slice(i + 1)); });
    (q.f || '').split(',').forEach(function (id) {
      if (['now', 'top', 'online', 'slots'].indexOf(id) >= 0) state[id] = Boolean($('[data-filter=' + id + ']'));
      else if (/^[a-z0-9-]+$/.test(id) && $('[data-fact="' + id + '"]')) state.facts.push(id);
    });
    if (D.opts.indexOf(q.o) >= 0) state.opt = q.o;
    if (q.s && $('#sort option[value="' + q.s.replace(/[^a-z]/g, '') + '"]')) { state.sort = q.s; sorted = true; }
    return q.p;
  }
  var slug = function (r) { return Logic.plain(r.name).replace(/[^a-z0-9]+/g, '-'); };

  // The nearest come first, unless the visitor chose another order.
  function set(change) {
    if (change.sort) sorted = true;
    for (var k in change) state[k] = change[k];
    if (!state.place && state.sort === 'near') { state.sort = 'price'; sorted = false; } else if (change.place && !sorted) state.sort = 'near';
    render();
  }

  $$('[data-set-opt]').forEach(function (b) { b.addEventListener('click', function () { set({ opt: b.dataset.setOpt }); }); });
  // Two switches make one option: "cut only" + "long hair"
  $$('[data-axis]').forEach(function (b) {
    b.addEventListener('click', function () {
      var want = D.at[state.opt].slice();
      want[b.dataset.axis] = b.dataset.v;
      set({ opt: D.opts.filter(function (o) { return D.at[o].join() === want.join(); })[0] });
    });
  });
  $$('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      var c = {}; c[b.dataset.filter] = !state[b.dataset.filter];
      set(c);
    });
  });
  $$('[data-fact]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.dataset.fact, on = state.facts.indexOf(id) >= 0;
      set({ facts: on ? state.facts.filter(function (f) { return f !== id; }) : state.facts.concat(id) });
    });
  });
  $('#sort').addEventListener('change', function () { set({ sort: this.value }); });
  $('#clear').addEventListener('click', function () { set({ online: false, slots: false, top: false, now: false, facts: [] }); });
  [['#more', '#list', 'open'], ['#more-bare', '#bare', 'openBare']].forEach(function (x) {
    if (!$(x[0])) return;
    $(x[0]).addEventListener('click', function () {
      var first = $$(x[1] + '>li:not([hidden])').filter(function (el) { return !el.offsetParent; })[0], change = {};
      change[x[2]] = true;
      set(change);
      if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); }
    });
  });

  // "Is my price fair?" The sum stays on the page: only the verdict is counted, never the amount.
  if ($('#fair')) {
    $('#fair-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = Number($('#fair-sum').value.replace(/[€\s]/g, '').replace(',', '.')), f = Logic.fair(priced, state.opt, v);
      $('#fair-out').className = 'verdict ' + (f ? f.level : '');
      $('#fair-out').innerHTML = f ? '<b>' + esc(T.fair[f.level]) + '</b> ' + esc(fill(f.cheaper ? T.fair.text : T.fair.best, { t: D.typ[state.opt], c: f.cheaper, n: f.n })) : esc(T.fair.wrong);
      $('#fair-cheap').hidden = !f || !f.cheaper;
      if (f) tell('use', { what: 'price check ' + f.level }); else $('#fair-sum').focus();
    });
    $('#fair-cheap').addEventListener('click', function () { set({ sort: 'price', view: 'list' }); $('.tools').scrollIntoView({ block: 'start' }); });
  }

  // "Find me a free place": the answers go to our own address only; statistics never see them.
  if ($('#find')) {
    var F = T.findPlace, form = $('#find-form'), out = $('#find-out');
    var pad = function (n) { return (n < 10 ? '0' : '') + n; }, day = new Date();
    var today = day.getFullYear() + '-' + pad(day.getMonth() + 1) + '-' + pad(day.getDate());
    form.elements.date.min = today;
    $('#find-open').addEventListener('click', function () {
      this.hidden = true; form.hidden = false; form.elements.date.focus();
      tell('use', { what: 'find place opened' });
    });
    var failed = function (d) {
      var lines = [[F.date, d.date], [F.children, d.children], [F.budget, d.budget], [F.wishes, d.wishes], [F.contact, d.contact]].filter(function (x) { return x[1]; }).map(function (x) { return x[0].replace(/ \(.*\)/, '') + ': ' + x[1]; });
      out.innerHTML = esc(F.failed) + ' <a href="mailto:' + esc($('#find').dataset.mail) + '?subject=' + encodeURIComponent(F.open) + '&amp;body=' + encodeURIComponent(lines.join('\n')) + '">' + esc(F.mail) + '</a>';
      tell('use', { what: 'find place failed' });
    };
    var wrong = function (d) {
      if (!d.date || d.date < today) return 'date';
      if (!/^\d+$/.test(d.children) || !Number(d.children) || Number(d.children) > 200) return 'children';
      if (d.budget && (!/^\d+$/.test(d.budget) || !Number(d.budget) || Number(d.budget) > 10000)) return 'budget';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.contact) && !/^\+?[\d\s()-]{8,20}$/.test(d.contact)) return 'contact';
      return '';
    };
    var complain = function (name) {
      out.textContent = F.wrong[name];
      form.elements[name].setAttribute('aria-invalid', 'true'); form.elements[name].focus();
    };
    form.addEventListener('input', function (e) {
      if (e.target.hasAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); out.textContent = ''; }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = { service: document.body.dataset.service, lang: document.documentElement.lang }, bad;
      ['date', 'children', 'budget', 'wishes', 'contact', 'website'].forEach(function (n) { d[n] = form.elements[n].value.trim(); form.elements[n].removeAttribute('aria-invalid'); });
      d.budget = d.budget.replace(/[€\s]/g, '');
      d.campaign = campaign;
      out.textContent = '';
      if ((bad = wrong(d))) { complain(bad); return; }
      var b = $('#find-send');
      b.disabled = true; b.textContent = F.sending;
      fetch(D.ask, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) }).then(function (r) {
        return r.json().then(function (j) { return j; }, function () { return {}; });
      }).then(function (j) {
        b.disabled = false; b.textContent = F.send;
        if (j.ok) { form.hidden = true; out.textContent = F.done; tell('contact', { kind: 'request', list: 'page' }); }
        else if (j.wrong && F.wrong[j.wrong]) complain(j.wrong);
        else failed(d);
      }).catch(function () { b.disabled = false; b.textContent = F.send; failed(d); });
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
    var send = e.target.closest('[data-share]');
    if (send) {
      var r = rows[Number(send.dataset.share)], url = location.origin + location.pathname + '?' + query(['p=' + slug(r)]);
      if (navigator.share) navigator.share({ title: r.name, url: url }).catch(function () { /* closed */ });
      else if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { send.textContent = T.shared; });
      return;
    }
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
    set({ view: 'list', open: state.open || !li[i].offsetParent, online: state.online && Logic.matches(r, { online: true }), slots: state.slots && Logic.matches(r, { slots: true }), top: state.top && Logic.matches(r, { top: true }), now: state.now && Logic.matches(r, { now: true, clock: state.clock, place: state.place }), facts: Logic.matches(r, { facts: state.facts }) ? state.facts : [] });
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
    var dlg = $('#places'), note = $('#geo-note'), find2 = $('#place-search'), book = null, asked = false, hits = [];
    // The street list (about 90 KB) is fetched from this site when the search is opened. What is typed
    // is looked up here and sent nowhere.
    var loadStreets = function () {
      if (!D.streets || asked) return;
      asked = true;
      fetch(D.streets).then(function (r) { if (!r.ok) throw r; return r.json(); }).then(function (j) { book = j; filterPlaces(); }, function () { asked = false; D.streets = ''; filterPlaces(); });
    };
    var filterPlaces = function () {
      var typed = find2.value.trim(), w = Logic.plain(typed), any = false;
      $$('[data-place]').forEach(function (b) {
        var hit = w ? Logic.plain(b.textContent).indexOf(w) >= 0 : !b.classList.contains('extra');
        b.hidden = !hit;
        any = any || hit;
      });
      hits = w && book ? Logic.streets(book, typed, 6) : [];
      $('#streets').innerHTML = hits.map(function (h, i) { return '<li><button type="button" data-street="' + i + '"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-pin"/></svg><span>' + esc(h.name) + (h.area ? '<small>' + esc(h.area) + '</small>' : '') + '</span></button></li>'; }).join('');
      var wait = Boolean(w.length > 1 && D.streets && !book);
      $('#streets-wait').hidden = !wait;
      $('#found').hidden = !hits.length && !wait;
      $('#geo-box').hidden = Boolean(w);
      dlg.classList.toggle('typing', Boolean(w));
      $('#areas-title').hidden = !any;
      $('#place-none').hidden = any || hits.length > 0 || wait;
    };
    var openPlaces = function (failed) {
      find2.value = ''; filterPlaces();
      note.textContent = failed ? T.placeFailed : T.placeGeoNote; note.classList.toggle('warn', Boolean(failed));
      if (!dlg.open) dlg.showModal();
      loadStreets();
    };
    var choose = function (p) { asking = false; tell('place', { how: p.id === 'typed' ? 'street' : 'area' }); remember(p.id === 'typed' ? JSON.stringify({ name: p.name, lat: p.lat, lon: p.lon }) : p.id); dlg.close(); set({ place: p }); };
    // Used on this page only: never sent and never stored.
    var locate = function (done, failed) {
      var no = failed;
      failed = function () { tell('place', { how: 'location refused' }); no(); };
      if (!navigator.geolocation) return failed();
      navigator.geolocation.getCurrentPosition(function (pos) {
        done({ id: 'me', name: T.placeMe, lat: pos.coords.latitude, lon: pos.coords.longitude });
      }, failed, { timeout: 10000, maximumAge: 300000 });
    };
    // Forgetting the earlier place lets the next page use the own location too, if the browser may give it.
    var useMine = function (p) { asking = false; tell('place', { how: 'own location' }); remember(''); set({ place: p }); };
    $('#place').addEventListener('click', function () { openPlaces(); });
    $('#place-clear').addEventListener('click', function () { asking = false; remember('off'); set({ place: null }); $('#place').focus(); });
    $('#near').addEventListener('click', function () {
      var near = this, text = $('span', near);
      if (near.getAttribute('aria-busy')) return;
      near.setAttribute('aria-busy', 'true'); text.textContent = T.placeWait;
      var stop = function () { near.removeAttribute('aria-busy'); text.textContent = T.placeNear; };
      locate(function (p) { stop(); useMine(p); set({ sort: 'near' }); }, function () { stop(); openPlaces(true); });
    });
    find2.addEventListener('input', filterPlaces);
    find2.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var hit = $('[data-place]:not([hidden])') || $('[data-street]');
      if (hit && find2.value.trim()) hit.click();
    });
    $$('[data-place]').forEach(function (b) { b.addEventListener('click', function () { choose(places[b.dataset.place]); }); });
    $('#streets').addEventListener('click', function (e) {
      var b = e.target.closest('[data-street]'), h = b && hits[b.dataset.street];
      if (h) choose({ id: 'typed', name: h.name + (h.area ? ', ' + h.area : ''), lat: h.lat, lon: h.lon });
    });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    $('#geo').addEventListener('click', function () {
      note.textContent = T.placeWait; note.classList.remove('warn');
      locate(function (p) { dlg.close(); useMine(p); }, function () { note.textContent = T.placeFailed; note.classList.add('warn'); });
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
      if ($('.hrs', copy)) sayHours($('.hrs', copy), d.r.h || d.at[4]);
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
        var key = JSON.stringify([state.place && [state.place.lat, state.place.lon], state.online, state.slots, state.facts]);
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

  if (!D.visit) {
    state.place = recalled();
    if (!state.place) state.sort = 'price';
    var kept = true;
    try { kept = Boolean(localStorage.getItem(KEY)); } catch (e) { kept = false; }
    asking = !kept; // no place chosen yet: ask where the visitor is
    // The browser's question only appears when the visitor presses "Near me". A location allowed earlier is used without one.
    if (!kept && navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' }).then(function (x) {
        if (x.state === 'granted') locate(function (p) { if (asking) useMine(p); }, function () { /* the question on the page stays */ });
      }, function () { /* not known: do not ask */ });
    }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) render(); }); // the hours move on
  // Coming back with the browser's Back button keeps what the page looked like only if we draw it again.
  var wanted = fromAddress();
  render();
  // a link from "Send to a friend" opens that provider
  if (wanted) rows.some(function (r) { if (slug(r) !== wanted) return false; go(r.i); var how = $('a.how', li[r.i]); if (how) toggle(how, true); return true; });
  if (/^#w\d+$/.test(location.hash)) { var a = $('a.how[href="' + location.hash + '"]'); if (a) { go(Number(location.hash.slice(2))); toggle(a, true); } }
})();
