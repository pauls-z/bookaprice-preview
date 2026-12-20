// Re-orders the provider list in place. The page is already sorted by price in the HTML.
(function () {
  var list = document.getElementById('list');
  if (!list) return;
  var buttons = document.querySelectorAll('[data-sort]');
  function apply(mode) {
    var items = Array.prototype.slice.call(list.children);
    items.sort(function (a, b) {
      if (mode === 'book' && a.dataset.booking !== b.dataset.booking) return b.dataset.booking - a.dataset.booking;
      return a.dataset.order - b.dataset.order;
    });
    items.forEach(function (li) { list.appendChild(li); });
    buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.sort === mode)); });
  }
  buttons.forEach(function (b) { b.addEventListener('click', function () { apply(b.dataset.sort); }); });
})();
